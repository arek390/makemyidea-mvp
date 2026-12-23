import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { configuration, scope, checkApproval, fail, ROOT } from './config.mjs';
import { ChatEngine } from './engine.mjs';
import { ResponsesAdapter, bodyFor, costFor } from './transport.mjs';
import { buildClassifierRequest } from '../../src/engine2-light/classifier.mjs';
import { classifierInstructions, classifierSchema } from '../../src/engine2-light/contract.mjs';
import { buildFacilitatorRequest } from './facilitator.mjs';

const add = text => ({ kind: 'add', text, category: 'asIs', context: 'Ustalenie użytkownika.' });
async function setup(t, handler, env = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'phase2b-test-'));
  const config = configuration(env), seen = [];
  const adapter = { generate: async (body, options) => {
    seen.push({ body, ...options });
    const response = handler ? await handler(body, options) : { model: body.model, content: options.role === 'classifier'
      ? JSON.stringify({ items: [add('Zasilacz 24 V jest dostępny.')], tensions: [] }) : 'Co utrudnia uzyskanie stabilnego odczytu?' };
    if (options.role === 'facilitator') response.content = JSON.stringify({ reply: response.content, changes: [], question: null });
    return response;
  } };
  const engine = new ChatEngine({ root, config, adapter }); await engine.initialize();
  t.after(async () => { await engine.idle(); await fs.rm(root, { recursive: true, force: true }); });
  const view = await engine.create(randomUUID());
  return { engine, root, config, adapter, id: view.session.id, seen };
}
async function turn(f, text = 'Mam zasilacz 24 V.', key = randomUUID()) {
  await f.engine.submit(f.id, { key, text }); await f.engine.idle(); return f.engine.view(f.id);
}

test('durable user → real classifier/admission → facilitator → assistant; replayed reads do not call models', async t => {
  const f = await setup(t, async (body, { role, request }) => {
    const saved = await f.engine.store.read(f.id);
    assert.equal(saved.messages[0].text, 'Mam zasilacz 24 V.');
    if (role === 'classifier') {
      assert.equal(request.messages[0].content, classifierInstructions);
      assert.deepEqual(request.response_format.json_schema.schema, classifierSchema);
      return { model: body.model, content: JSON.stringify({ items: [add('Zasilacz 24 V jest dostępny.')], tensions: [] }) };
    }
    const context = JSON.parse(request.messages[1].content);
    assert.equal(context.activeMatrix.asIs[0].text, 'Zasilacz 24 V jest dostępny.');
    assert.equal(context.history[0].role, 'user');
    return { model: body.model, content: 'Proponuję nowy kierunek. Jaki jest problem z pomiarem?' };
  });
  const v = await turn(f);
  assert.deepEqual(v.session.messages.map(m => m.role), ['user', 'assistant']);
  assert.equal(v.session.records.length, 1); // Assistant suggestion never admitted as a user fact.
  assert.deepEqual(v.calls.map(c => c.role), ['classifier', 'facilitator']);
  assert.equal(v.session.phase2b.turns[0].status, 'completed');
  const restart = new ChatEngine(f); await restart.initialize();
  assert.deepEqual((await restart.view(f.id)).session.messages, v.session.messages);
  assert.equal(f.seen.length, 2);
  const exportData = await restart.diagnostics(f.id);
  assert.equal(exportData.calls[1].request.version, 'engine2-light-facilitator-prompt-2');
  assert.equal(exportData.classificationOperations[0].applied.length, 1);
});

test('double click, lost acknowledgement, duplicate key after restart and competing tab cannot duplicate calls/messages', async t => {
  let release;
  const gate = new Promise(r => { release = r; });
  const f = await setup(t, async (body, { role }) => {
    if (role === 'classifier') await gate;
    return { model: body.model, content: role === 'classifier' ? '{"items":[],"tensions":[]}' : 'Jedna odpowiedź.' };
  });
  const body = { key: randomUUID(), text: 'Jedna wiadomość.' };
  await Promise.all([f.engine.submit(f.id, body), f.engine.submit(f.id, body)]);
  await assert.rejects(f.engine.submit(f.id, { key: randomUUID(), text: 'Druga karta.' }), { code: 'TURN_IN_PROGRESS' });
  await assert.rejects(f.engine.submit(f.id, { ...body, text: 'Inny tekst.' }), { code: 'IDEMPOTENCY_CONFLICT' });
  release(); await f.engine.idle();
  const restart = new ChatEngine(f); await restart.initialize(); await restart.submit(f.id, body); await restart.idle();
  assert.equal((await restart.view(f.id)).session.messages.length, 2); assert.equal(f.seen.length, 2);
});

test('classifier transport failure preserves message, skips facilitator and never retries; error secrets are not persisted', async t => {
  const secret = 'sk-private-test-NEVER-EXPORT';
  const f = await setup(t, async () => { throw new Error(`Authorization Bearer ${secret}`); });
  const body = { key: randomUUID(), text: 'Nie trać tej wiadomości.' };
  await f.engine.submit(f.id, body); await f.engine.idle();
  const v = await f.engine.view(f.id);
  assert.equal(v.session.messages[0].text, body.text); assert.equal(v.session.phase2b.turns[0].facilitatorStatus, 'skipped');
  await f.engine.submit(f.id, body); await f.engine.idle(); assert.equal(f.seen.length, 1);
  const exported = JSON.stringify(await f.engine.diagnostics(f.id));
  assert.ok(!exported.includes(secret)); assert.ok(!exported.includes('Authorization'));
  assert.equal(v.calls[0].error, 'TRANSPORT_ERROR');
});

test('facilitator failure preserves admitted matrix and user history, with independent failure status', async t => {
  const f = await setup(t, async (body, { role }) => {
    if (role === 'facilitator') throw fail('MODEL_ACCESS_ERROR');
    return { model: body.model, content: JSON.stringify({ items: [add('24 V')], tensions: [] }) };
  });
  const v = await turn(f);
  assert.equal(v.session.records.length, 1); assert.equal(v.session.messages.length, 1);
  assert.equal(v.session.phase2b.turns[0].classifierStatus, 'completed');
  assert.equal(v.session.phase2b.turns[0].facilitatorStatus, 'failed'); assert.equal(v.calls[1].error, 'MODEL_ACCESS_ERROR');
});

test('partial admission and unclassified are explicit in facilitator context and reloadable diagnostic export', async t => {
  const f = await setup(t, async (body, { role, request }) => {
    if (role === 'classifier') return { model: body.model, content: JSON.stringify({ items: [add('Nowy fakt'),
      { kind: 'withdraw', targetId: 'unknown-id', reason: 'Próba wycofania.' },
      { kind: 'unclassified', text: 'Podsumuj', reason: 'Polecenie rozmowy.' }], tensions: [{ text: 'Lekkość a stabilność', reason: 'Konflikt wymagań użytkownika.' }] }) };
    const c = JSON.parse(request.messages[1].content);
    assert.equal(c.classifier.status, 'partial'); assert.equal(c.classifier.diagnostics.errors[0].code, 'TARGET_NOT_ACTIVE');
    assert.equal(c.admissionRecovery.operations[0].targetStatus, 'missing'); assert.equal(c.activeMatrix.asIs.length, 1);
    assert.equal(c.problemContradictions.length, 1);
    return { model: body.model, content: 'W pamięci pozostała niepewność.' };
  });
  const v = await turn(f); assert.equal(v.session.phase2b.turns[0].status, 'partial');
  const d = await f.engine.diagnostics(f.id);
  assert.equal(d.classificationOperations[0].rejected.length, 1); assert.equal(d.classificationOperations[0].applied.length, 1);
  assert.equal(d.session.tensions.length, 1); assert.equal(d.admissionRecovery.operations[0].applied, false);
});

test('next classifier gets persisted assistant question but no new record is inferred automatically', async t => {
  const f = await setup(t); await turn(f);
  await turn(f, 'Ten drugi.');
  const context = JSON.parse(f.seen[2].request.messages[1].content);
  assert.deepEqual(context.messages.map(m => m.role), ['user', 'assistant', 'user']);
  assert.equal(context.messages[1].text, 'Co utrudnia uzyskanie stabilnego odczytu?');
  assert.equal((await f.engine.view(f.id)).session.records.length, 1);
});

test('invalid classifier JSON does not lose raw or message; no facilitator call', async t => {
  const f = await setup(t, async body => ({ model: body.model, content: '{broken' }));
  const v = await turn(f);
  assert.equal(v.calls.length, 1); assert.equal(v.calls[0].raw, '{broken');
  assert.equal(v.session.phase2b.turns[0].error, 'INVALID_JSON'); assert.equal(v.session.messages.length, 1);
});

test('budget gate is durable, per role/session/global, and refusal precedes transport', async t => {
  for (const limit of ['LIGHT_CLASSIFIER_USD', 'LIGHT_SESSION_USD', 'LIGHT_TOTAL_USD']) {
    const f = await setup(t, () => { throw new Error('Must never call'); }, { LIGHT_MODE: 'live', [limit]: '0.000001' });
    const v = await turn(f); assert.equal(f.seen.length, 0);
    assert.equal(v.calls[0].status, 'blocked'); assert.equal(v.calls[0].error, 'BUDGET_LIMIT');
    assert.equal(v.session.messages.length, 1);
  }
});

test('real transport body separates classifier and facilitator strict schemas, preserves independent model settings', async t => {
  const f = await setup(t);
  const user = await f.engine.memory.appendMessage({ sessionId: f.id, ownerId: 'phase2b-local', key: 'prepare-request', role: 'user', text: 'Test' });
  const state = await f.engine.state(f.id);
  const classifier = buildClassifierRequest(state, user);
  const facilitator = buildFacilitatorRequest(state, user, { status: 'partial', diagnostics: {} });
  const c = configuration({ LIGHT_CLASSIFIER_MODEL: 'gpt-4.1-mini-2025-04-14' });
  const b1 = bodyFor(classifier, 'classifier', c), b2 = bodyFor(facilitator, 'facilitator', c);
  assert.equal(b1.model, 'gpt-4.1-mini-2025-04-14'); assert.equal(b1.text.format.strict, true);
  assert.equal(b1.temperature, 0); assert.equal(b2.model, 'gpt-6-astra'); assert.equal(b2.temperature, undefined);
  assert.deepEqual(b2.reasoning, { effort: 'medium' }); assert.equal(b2.text.format.type, 'json_schema');
  assert.throws(() => bodyFor({ ...classifier, version: 'other' }, 'classifier', c), { code: 'CONTRACT_MISMATCH' });
});

test('Responses adapter logs only safe fields; output token limit is not invalid JSON; no retries or fallback', async () => {
  let calls = 0;
  const config = configuration({ LIGHT_MODE: 'live' });
  const usage = { input_tokens: 100, output_tokens: 20, total_tokens: 120,
    input_tokens_details: { cached_tokens: 10, cache_write_tokens: 30 }, output_tokens_details: { reasoning_tokens: 5 } };
  const adapter = new ResponsesAdapter({ apiKey: 'SECRET_API_KEY', config, fetchImpl: async (url, options) => {
    calls++; assert.equal(url, 'https://api.openai.com/v1/responses'); assert.equal(options.headers.Authorization, 'Bearer SECRET_API_KEY');
    return new Response(JSON.stringify({ id: 'resp_fixture', model: 'gpt-6-astra', service_tier: 'default', status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' }, usage, output: [{ type: 'message', content: [{ type: 'output_text', text: '{half' }] }],
      untrustedExtra: { headers: { Authorization: 'SECRET_API_KEY' } } }), { status: 200 });
  } });
  const r = await adapter.generate({ model: 'gpt-6-astra' }, { signal: new AbortController().signal });
  assert.equal(calls, 1); assert.equal(r.error, 'OUTPUT_TOKEN_LIMIT'); assert.equal(r.content, '{half');
  assert.ok(!JSON.stringify(r).includes('SECRET_API_KEY'));
  const cost = costFor(usage, 'gpt-6-astra'); assert.equal(cost.reasoningTokens, 5); assert.equal(cost.nonReasoningOutputTokens, 15);
  assert.equal(cost.usd, (60 * 10 + 10 + 30 * 12.5 + 20 * 50) / 1e6);
  assert.equal(costFor({ ...usage, total_tokens: 1 }, 'gpt-6-astra'), null);
});

test('unknown-cost timeout holds reservation, blocks following paid calls and ignores late response', async t => {
  const f = await setup(t, async body => { await new Promise(r => setTimeout(r, 60)); return { model: body.model, content: '{"items":[],"tensions":[]}' }; }, { LIGHT_MODE: 'live' });
  f.config.limits.timeoutMs = 10;
  const v = await turn(f);
  assert.equal(v.calls[0].error, 'TIMEOUT'); assert.equal(v.calls[0].status, 'unknown'); assert.ok(v.totals.reservedUnknownUsd > 0);
  await new Promise(r => setTimeout(r, 80)); assert.equal((await f.engine.view(f.id)).calls[0].raw, null);
  const second = await turn(f, 'Kolejna wiadomość.'); assert.equal(f.seen.length, 1);
  assert.equal(second.calls[1].error, 'UNSETTLED_PREVIOUS_CALL');
});

test('cost approval binds both models, prompts, schema, limits and data directory; default is offline', async t => {
  const f = await setup(t); assert.equal(f.config.mode, 'mock');
  const config = configuration({ LIGHT_MODE: 'live' }), prepared = await scope(config, f.root);
  const approval = { approved: true, scopeHash: prepared.scopeHash, dataRoot: f.root, maxUsd: 3, maxCalls: 80 };
  checkApproval(approval, prepared);
  assert.throws(() => checkApproval({ ...approval, approved: false }, prepared));
  const changed = await scope({ ...config, models: { ...config.models, facilitator: 'gpt-4.1-mini-2025-04-14' } }, f.root);
  assert.throws(() => checkApproval(approval, changed));
  assert.throws(() => checkApproval({ ...approval, maxUsd: 100 }, prepared));
});

test('restart recovers persisted facilitator output once without calling a provider', async t => {
  const f = await setup(t); const v = await turn(f); const turnId = v.session.phase2b.turns[0].id;
  // Simulate crash after durable model response but before assistant append.
  await f.engine.store.transact(f.id, state => {
    const assistant = state.messages.pop();
    for (const [key, value] of Object.entries(state.messageKeys)) if (value.messageId === assistant.id) delete state.messageKeys[key];
    state.phase2b.turns[0].status = 'facilitating'; return { state, value: null };
  });
  const restart = new ChatEngine(f); await restart.initialize();
  await restart.initialize();
  assert.equal((await restart.view(f.id)).session.messages.length, 2); assert.equal(f.seen.length, 2);
  assert.equal((await restart.view(f.id)).session.phase2b.turns[0].id, turnId);
});

test('prototype has no imports from legacy engines, LPM, routing, billing or production databases', async () => {
  for (const name of ['config.mjs', 'engine.mjs', 'facilitator.mjs', 'transport.mjs', 'server.mjs']) {
    const text = await fs.readFile(path.join(ROOT, name), 'utf8');
    const imports = [...text.matchAll(/from ['"]([^'"]+)/g)].map(m => m[1]);
    assert.ok(imports.every(p => p.startsWith('node:') || p.startsWith('./') || p.startsWith('../../src/engine2-light/')), name);
  }
  const html = await fs.readFile(path.join(ROOT, 'public/index.html'), 'utf8');
  assert.ok(html.includes('Kopiuj diagnostykę')); assert.ok(!html.includes('OPENAI_API_KEY'));
});

test('facilitator has its own budget; successful classifier usage remains billed even when next call is blocked', async t => {
  const f = await setup(t, async body => ({ model: body.model, content: '{"items":[],"tensions":[]}',
    usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120,
      input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } }),
  { LIGHT_MODE: 'live', LIGHT_CLASSIFIER_MODEL: 'gpt-4.1-mini-2025-04-14', LIGHT_FACILITATOR_USD: '0.000001' });
  const v = await turn(f);
  assert.equal(f.seen.length, 1); assert.equal(v.calls[0].status, 'completed');
  assert.ok(v.roleTotals.classifier.knownUsd > 0); assert.equal(v.calls[1].status, 'blocked');
  assert.equal(v.session.phase2b.turns[0].classifierStatus, 'completed');
  assert.equal(v.session.phase2b.turns[0].facilitatorStatus, 'failed');
  const restart = new ChatEngine(f); await restart.initialize();
  assert.equal((await restart.view(f.id)).totals.knownUsd, v.totals.knownUsd);
});

test('a process interrupted before append recovers the original message without automatic model calls', async t => {
  const f = await setup(t);
  await f.engine.store.transact(f.id, state => {
    state.phase2b.turns.push({ id: randomUUID(), key: randomUUID(), text: 'Tekst utrwalony przed awarią.', status: 'saving',
      classifierStatus: 'not_started', facilitatorStatus: 'not_started' });
    return { state, value: null };
  });
  const restart = new ChatEngine(f); await restart.initialize();
  const v = await restart.view(f.id);
  assert.equal(v.session.messages[0].text, 'Tekst utrwalony przed awarią.');
  assert.equal(v.session.phase2b.turns[0].status, 'interrupted'); assert.equal(f.seen.length, 0);
  await restart.submit(f.id, { key: randomUUID(), text: 'Kontynuuję.' }); await restart.idle();
  assert.equal((await restart.view(f.id)).session.messages.length, 3);
});

test('HTTP handlers exercise actual session persistence, diagnostics and origin checks without opening a sandbox port', async t => {
  const { createServer } = await import('./server.mjs');
  const { Readable } = await import('node:stream');
  const f = await setup(t), server = createServer(f.engine);
  const handler = server.listeners('request')[0];
  async function request(method, url, body, origin = 'http://127.0.0.1:5189') {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(req, { method, url, headers: { host: '127.0.0.1:5189', origin, 'content-type': 'application/json' } });
    const result = { status: 0, body: null };
    await handler(req, { socket: { localPort: 5189 }, writeHead(status) { result.status = status; },
      end(data) { result.body = JSON.parse(String(data)); } });
    return result;
  }
  const rejected = await request('POST', '/api/sessions', { key: randomUUID() }, 'https://outside.test');
  assert.equal(rejected.status, 403);
  const response = await request('POST', `/api/sessions/${f.id}/turns`, { key: randomUUID(), text: 'HTTP wiadomość.' });
  assert.equal(response.status, 202); await f.engine.idle();
  const diagnostic = await request('GET', `/api/sessions/${f.id}/diagnostics`);
  assert.equal(diagnostic.body.session.messages.length, 2); assert.equal(diagnostic.body.calls.length, 2);
  assert.ok(diagnostic.body.classificationOperations[0].raw);
  assert.equal((await request('GET', '/.env.local')).status, 404);
});
