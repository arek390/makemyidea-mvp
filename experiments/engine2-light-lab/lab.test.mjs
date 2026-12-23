import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { Lab } from './lab.mjs';
import { configuration, versions, scope, hash, PORT } from './config.mjs';
import { authorize, readAuthorization, acquire } from './authorization.mjs';
import { createServer, checkOrigin } from './server.mjs';
import { options } from './main.mjs';
import { buildClassifierRequest } from '../../src/engine2-light/classifier.mjs';
import { paidCall } from '../engine2-light-phase2b/transport.mjs';
import { buildDiscoveryFacilitatorRequest, DISCOVERY_FACILITATOR_CONTRACT } from '../engine2-light-phase2b/discovery-facilitator.mjs';
import { applyDiscoveryOperation } from '../engine2-light-phase2b/discovery.mjs';

// Technical state/transport fixtures only. No model, scenario runner, browser or network.
globalThis.fetch = () => { throw new Error('NETWORK_FORBIDDEN_IN_LAB_TESTS'); };
const noCall = { generate() { throw new Error('MODEL_MUST_NOT_BE_CALLED'); } };
async function fixture(t, budgetCents = 124, adapter = noCall) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'engine2-light-lab-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const lab = new Lab({ root, budgetCents, scopeHash: 'fixture-scope', adapter }); await lab.initialize();
  return lab;
}
async function conversation(lab, key = 'new-conversation-1') {
  return (await lab.create({ key })).session.id;
}
async function request(lab, id, text = 'x') {
  const message = await lab.engine.memory.appendMessage({ sessionId: id, ownerId: 'phase2b-local', key: 'fixture-user-1', role: 'user', text });
  return buildClassifierRequest(await lab.engine.state(id), message);
}
function reserve(lab, id, body, turnId = `fixture-turn-${id}`) {
  return lab.engine.ledger.reserve({ sessionId: id, turnId, role: 'classifier', request: body });
}
async function completed(lab, call, usd) {
  await lab.engine.ledger.update(call.id, { status: 'completed', billed: { usd }, raw: '{}', usage: {} });
}

test('Lab changes only global call quota; prompts, models and per-conversation safeguards stay intact', () => {
  const c = configuration();
  assert.deepEqual(c.models, { classifier: 'gpt-6-luna', facilitator: 'gpt-5.4-mini' });
  assert.equal(versions.classifierPrompt, 'engine2-light-classifier-prompt-5');
  assert.equal(versions.facilitatorPrompt, 'engine2-light-facilitator-prompt-discovery-7');
  assert.equal(versions.schemaName, 'engine2_light_discovery_facilitator_v3');
  assert.equal(c.maxTurns, 12); assert.equal(c.limits.sessionCalls, 26);
  assert.equal(c.limits.sessionUsd, 1.24); assert.equal(c.limits.classifierUsd, .14); assert.equal(c.limits.facilitatorUsd, 1.10);
  assert.equal(c.limits.totalCalls, Number.MAX_SAFE_INTEGER); assert.equal(PORT, 5194);
});
test('creation is idempotent; different keys create empty, independent memories and lifecycle state', async t => {
  const lab = await fixture(t), a = await conversation(lab), b = await conversation(lab, 'new-conversation-2');
  assert.notEqual(a, b); assert.equal(await conversation(lab), a);
  await lab.perform(a, 'start', { key: 'start-fixture-1' });
  await request(lab, a);
  const view = await lab.perform(b, 'view');
  assert.equal(view.session.messages.length, 0); assert.equal(view.session.records.length, 0);
  assert.equal(view.discovery.items.length, 0); assert.equal(view.discovery.cycles.length, 0);
  assert.equal(view.browserRun.status, 'awaiting_start');
  assert.equal((await lab.perform(a, 'view')).browserRun.status, 'active');
  assert.equal((await lab.list()).length, 2); assert.equal((await lab.budget()).llmCalls, 0);
});
test('session and full global costs survive restart and new conversation does not reset them', async t => {
  const lab = await fixture(t), a = await conversation(lab), body = await request(lab, a);
  const call = await reserve(lab, a, body); await completed(lab, call, .002);
  const before = await lab.budget();
  const restarted = new Lab({ root: lab.root, budgetCents: 124, scopeHash: 'fixture-scope', adapter: noCall }); await restarted.initialize();
  const b = await conversation(restarted, 'new-conversation-2');
  assert.deepEqual(await restarted.budget(), before);
  assert.equal((await restarted.perform(a, 'view')).totals.knownUsd, .002);
  assert.equal((await restarted.perform(b, 'view')).totals.knownUsd, 0);
  assert.equal((await restarted.list()).length, 2);
});
test('global financial ceiling is checked across sessions before any adapter call', async t => {
  const lab = await fixture(t, 1), a = await conversation(lab), body = await request(lab, a);
  await completed(lab, await reserve(lab, a, body), .009);
  const b = await conversation(lab, 'new-conversation-2'), second = await request(lab, b);
  await assert.rejects(paidCall({ ledger: lab.engine.ledger, adapter: noCall, config: lab.engine.config,
    sessionId: b, turnId: 'blocked-turn', role: 'classifier', request: second }), { code: 'BUDGET_LIMIT' });
  assert.equal((await lab.budget()).knownUsd, .009); assert.equal((await lab.budget()).llmCalls, 1);
});
test('atomic concurrent reservations across two sessions cannot overspend the shared ceiling', async t => {
  const lab = await fixture(t, 1), a = await conversation(lab), b = await conversation(lab, 'new-conversation-2');
  const r1 = await request(lab, a, 'x'.repeat(25000)), r2 = await request(lab, b, 'y'.repeat(25000));
  const calls = await Promise.all([reserve(lab, a, r1), reserve(lab, b, r2)]);
  assert.equal(calls.filter(c => c.status === 'reserved').length, 1);
  assert.equal(calls.filter(c => c.error === 'BUDGET_LIMIT').length, 1);
  assert((await lab.budget()).committedUsd <= .01);
});
test('a reserved call survives restart as interrupted with its full financial reservation', async t => {
  const lab = await fixture(t), a = await conversation(lab), r = await request(lab, a);
  const call = await reserve(lab, a, r);
  const restart = new Lab({ root: lab.root, budgetCents: 124, scopeHash: 'fixture-scope', adapter: noCall }); await restart.initialize();
  assert.equal((await restart.engine.ledger.all())[0].status, 'interrupted');
  const b = await restart.budget(); assert.equal(b.reservedUnknownUsd, call.reservationUsd);
  assert.equal(b.blocked, 'UNSETTLED_PREVIOUS_CALL');
  const other = await conversation(restart, 'new-conversation-2');
  await assert.rejects(restart.perform(other, 'submit', { key: 'user-fixture-1', text: 'x' }), { code: 'UNSETTLED_PREVIOUS_CALL' });
});
test('unknown usage retains reservation and blocks new paid requests, including in a new session', async t => {
  const lab = await fixture(t), a = await conversation(lab), r = await request(lab, a);
  const call = await reserve(lab, a, r); await lab.engine.ledger.update(call.id, { status: 'unknown', billed: null });
  const b = await conversation(lab, 'new-conversation-2'), view = await lab.perform(b, 'view');
  assert.equal(view.continuation.canSend, false); assert.equal(view.continuation.reason, 'UNSETTLED_PREVIOUS_CALL');
  assert.equal((await lab.budget()).reservedUnknownUsd, call.reservationUsd);
});
test('removing an initialized cost ledger fails closed both while running and on restart', async t => {
  const lab = await fixture(t), file = lab.engine.ledger.store.paths(`light_${hash('phase2b-call-ledger')}`).file;
  await fs.unlink(file);
  await assert.rejects(lab.budget(), { code: 'LAB_COST_LEDGER_MISSING' });
  const restart = new Lab({ root: lab.root, budgetCents: 124, scopeHash: 'fixture-scope', adapter: noCall });
  await assert.rejects(restart.initialize(), { code: 'LAB_COST_LEDGER_MISSING' });
});
test('diagnostic write failures remain visible after restart instead of disappearing with process memory', async t => {
  const lab = await fixture(t), a = await conversation(lab);
  await lab.engine.observe('fixture-write', () => { throw Object.assign(new Error('not serialized'), { code: 'FIXTURE_WRITE_FAILED' }); });
  const restarted = new Lab({ root: lab.root, budgetCents: 124, scopeHash: 'fixture-scope', adapter: noCall }); await restarted.initialize();
  assert.deepEqual((await restarted.perform(a, 'view')).observationFailures, [{ operation: 'fixture-write', code: 'FIXTURE_WRITE_FAILED' }]);
});
test('session 26-call cap is preserved while a different funded conversation can reserve a call', async t => {
  const lab = await fixture(t), a = await conversation(lab), r = await request(lab, a);
  for (let i = 0; i < 26; i++) await completed(lab, await reserve(lab, a, r, `turn-${i}`), .000001);
  assert.equal((await reserve(lab, a, r, 'turn-27')).error, 'BUDGET_LIMIT');
  const b = await conversation(lab, 'new-conversation-2');
  assert.equal((await reserve(lab, b, await request(lab, b))).status, 'reserved');
});
test('per-session classifier and total USD ceilings remain enforced even with a larger authorized global budget', async t => {
  for (const cost of [.139, 1.24]) {
    const lab = await fixture(t, 500), a = await conversation(lab), r = await request(lab, a);
    await completed(lab, await reserve(lab, a, r), cost);
    assert.equal((await reserve(lab, a, r, 'second-turn')).error, 'BUDGET_LIMIT');
    const b = await conversation(lab, 'new-conversation-2');
    assert.equal((await reserve(lab, b, await request(lab, b))).status, 'reserved');
  }
});
test('facilitator role ceiling remains 1.10 USD per session after a conscious global budget increase', async t => {
  const lab = await fixture(t, 500), a = await conversation(lab); await request(lab, a);
  const miniRequest = buildDiscoveryFacilitatorRequest({ contract: DISCOVERY_FACILITATOR_CONTRACT,
    state: await lab.engine.state(a), event: { kind: 'user_message', messageId: (await lab.engine.state(a)).messages[0].id } });
  const first = await lab.engine.ledger.reserve({ sessionId: a, turnId: 'mini-one', role: 'facilitator', request: miniRequest });
  await completed(lab, first, 1.099);
  const second = await lab.engine.ledger.reserve({ sessionId: a, turnId: 'mini-two', role: 'facilitator', request: miniRequest });
  assert.equal(second.error, 'BUDGET_LIMIT'); assert.equal((await lab.budget()).limitUsd, 5);
});
test('transport failure makes only one mock attempt and permanently retains the unknown reservation', async t => {
  const lab = await fixture(t), a = await conversation(lab), r = await request(lab, a); let attempts = 0;
  const broken = { async generate() { attempts++; throw Object.assign(new Error('fixture'), { code: 'API_ERROR' }); } };
  await assert.rejects(paidCall({ ledger: lab.engine.ledger, adapter: broken, config: lab.engine.config,
    sessionId: a, turnId: 'failed-transport', role: 'classifier', request: r }), { code: 'API_ERROR' });
  assert.equal(attempts, 1); const budget = await lab.budget();
  assert(budget.reservedUnknownUsd > 0); assert.equal(budget.blocked, 'UNSETTLED_PREVIOUS_CALL');
});
test('12 user messages block further messages without consuming control-event allowance or invoking models', async t => {
  const lab = await fixture(t), a = await conversation(lab); await lab.perform(a, 'start', { key: 'start-fixture-1' });
  for (let i = 0; i < 12; i++) await lab.engine.memory.appendMessage({ sessionId: a, ownerId: 'phase2b-local', key: `fixture-user-${i}`, role: 'user', text: 'x' });
  const view = await lab.perform(a, 'view');
  assert.equal(view.counters.userTurns, 12); assert.equal(view.counters.controlEvents, 0);
  assert.equal(view.continuation.reason, 'TURN_LIMIT'); assert.equal(view.continuation.canControl, true);
  await assert.rejects(lab.perform(a, 'submit', { key: 'user-thirteen', text: 'x' }), { code: 'TURN_LIMIT' });
  assert.equal((await lab.budget()).llmCalls, 0);
});
test('export and reopening preserve pending logical question ID, original wording, revised wording and cycle count', async t => {
  const lab = await fixture(t), a = await conversation(lab); await request(lab, a);
  await lab.engine.store.transact(a, state => {
    const operations = [
      { key: 'fixture-perspective', type: 'add_perspective', name: 'Cel', purpose: 'Ustalić wymaganie.', sourceMessageIds: [state.messages[0].id] },
    ];
    for (const op of operations) state.phase2b.discovery = applyDiscoveryOperation(state.phase2b.discovery, op,
      { messages: state.messages, id: () => 'p1' }).memory;
    state.phase2b.discovery = applyDiscoveryOperation(state.phase2b.discovery,
      { key: 'fixture-cycle', type: 'start_cycle', perspectiveId: 'p1' }, { messages: state.messages, id: () => 'c1' }).memory;
    return { state, value: null };
  });
  // Persist a minimal historical question version fixture without asking a model.
  await lab.engine.store.transact(a, state => {
    state.phase2b.discovery.questions.push({ id: 'q1', cycleId: 'c1', number: 1, text: 'Oryginał?',
      answerState: 'pending', answerMessageIds: [], versions: [{ text: 'Oryginał?' }, { text: 'Jaśniejsze pytanie?' }] });
    state.phase2b.discovery.cycles[0].questionIds.push('q1');
    return { state, value: null };
  });
  const before = (await lab.perform(a, 'diagnostics')).discovery;
  const restart = new Lab({ root: lab.root, budgetCents: 124, scopeHash: 'fixture-scope', adapter: noCall }); await restart.initialize();
  assert.deepEqual((await restart.perform(a, 'diagnostics')).discovery, before);
  assert.equal(before.questions[0].versions.length, 2); assert.equal(before.cycles[0].questionIds.length, 1);
  assert.equal(before.questions[0].answerState, 'pending');
});
test('one-character message uses the unchanged classifier/facilitator transport, canonical question and durable export', async t => {
  const calls = [];
  const adapter = { async generate(body, { role }) {
    calls.push(role);
    const result = role === 'classifier' ? { items: [], tensions: [] }
      : { reply: 'Doprecyzujmy.', perspectiveChanges: [], answeredQuestionId: null, userDirection: null,
        question: { scope: 'selection', rephraseOf: null, text: 'Co chcesz zmienić?', purpose: 'Ustalić temat.', expectedImpact: 'Poznać problem.' } };
    return { model: body.model, content: JSON.stringify(result), usage: { input_tokens: 100, output_tokens: 20,
      total_tokens: 120, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } };
  } };
  const lab = await fixture(t, 124, adapter), a = await conversation(lab);
  await lab.perform(a, 'start', { key: 'start-fixture-1' });
  const body = { key: 'user-fixture-1', text: 'x' };
  await lab.perform(a, 'submit', body); await lab.close();
  assert.deepEqual(calls, ['classifier', 'facilitator']);
  let view = await lab.perform(a, 'view');
  assert.equal(view.session.messages[0].text, 'x');
  assert.equal(view.session.messages[1].text, 'Doprecyzujmy.\n\nCo chcesz zmienić?');
  await lab.perform(a, 'submit', body); await lab.close(); assert.equal(calls.length, 2);
  const b = await conversation(lab, 'new-conversation-2');
  await lab.perform(a, 'finish', { key: 'finish-fixture-1' });
  assert.equal((await lab.perform(b, 'view')).browserRun.status, 'awaiting_start');
  const report = JSON.parse(await fs.readFile(path.join(lab.root, 'exports', a, 'export.json'), 'utf8'));
  assert.equal(report.browserRun.endReason, 'USER_ENDED'); assert.equal(report.calls.length, 2);
  assert(report.calls.every(c => c.request && c.body && c.raw && c.usage && c.billed));
  assert.equal(report.versions.classifierPrompt, versions.classifierPrompt);
  const restart = new Lab({ root: lab.root, budgetCents: 124, scopeHash: 'fixture-scope', adapter: noCall }); await restart.initialize();
  view = await restart.perform(a, 'view'); assert.equal(view.browserRun.endReason, 'USER_ENDED');
  assert.equal(view.session.messages[1].text, 'Doprecyzujmy.\n\nCo chcesz zmienić?');
});
test('global operation guard prevents simultaneous paid turns in separate sessions', async t => {
  const lab = await fixture(t), a = await conversation(lab), b = await conversation(lab, 'new-conversation-2');
  await lab.perform(b, 'start', { key: 'start-fixture-2' }); lab.active = a;
  await assert.rejects(lab.perform(b, 'submit', { key: 'user-fixture-2', text: 'x' }), { code: 'TURN_IN_PROGRESS' });
  assert.equal((await lab.engine.state(b)).messages.length, 0);
});
test('authorization is new, Lab-wide, persistent and tied to the current scope and data root', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lab-access-test-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const spec = { scopeHash: 'fixture-scope' };
  await assert.rejects(readAuthorization(spec, root), { code: 'LAB_AUTHORIZATION_REQUIRED' });
  await assert.rejects(authorize(spec, { scopeHash: 'wrong', budget: '1.24' }, root), { code: 'EXPLICIT_SCOPE_AND_BUDGET_REQUIRED' });
  await assert.rejects(authorize(spec, { scopeHash: spec.scopeHash, budget: '2.00' }, root), { code: 'INITIAL_BUDGET_EXCEEDS_1_24' });
  const auth = await authorize(spec, { scopeHash: spec.scopeHash, budget: '1.24' }, root);
  assert.equal(auth.budgetCents, 124); assert.equal((await readAuthorization(spec, root)).approved, true);
  await assert.rejects(readAuthorization({ scopeHash: 'changed-code' }, root), { code: 'LAB_AUTHORIZATION_REQUIRED' });
  const increased = await authorize(spec, { scopeHash: spec.scopeHash, budget: '2.00' }, root);
  assert.equal(increased.budgetCents, 200); assert.equal(increased.history.length, 2);
  await assert.rejects(authorize(spec, { scopeHash: spec.scopeHash, budget: '1.24' }, root), { code: 'BUDGET_DECREASE_NOT_SUPPORTED' });
});
test('exclusive Lab lock prevents a second process or changing the ceiling while the server is active', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lab-lock-test-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const release = await acquire(root);
  await assert.rejects(acquire(root), { code: 'LAB_ALREADY_RUNNING_OR_UNCLEAN_SHUTDOWN' });
  await assert.rejects(authorize({ scopeHash: 'fixture' }, { scopeHash: 'fixture', budget: '1.24' }, root), { code: 'LAB_ALREADY_RUNNING_OR_UNCLEAN_SHUTDOWN' });
  await release(); const second = await acquire(root); await second();
});
test('CLI has no reset, API, arbitrary root, model, limit or budget flags on serve', () => {
  assert.equal(options(['serve']).command, 'serve');
  for (const args of [['reset'], ['serve', '--budget', '2.00'], ['serve', '--root', '/tmp'], ['authorize'], ['authorize', '--scope', 'x']]) assert.throws(() => options(args));
});
test('origin guard rejects external sites, Host spoofing, localhost aliases and missing POST origin', () => {
  const good = { method: 'POST', headers: { host: '127.0.0.1:5194', origin: 'http://127.0.0.1:5194' } };
  assert.equal(checkOrigin(good, 5194), 'http://127.0.0.1:5194');
  for (const headers of [{ host: 'evil.example:5194' }, { origin: 'https://evil.example' }, { origin: undefined }, { 'sec-fetch-site': 'cross-site' }, { host: 'localhost:5194' }]) {
    assert.throws(() => checkOrigin({ ...good, headers: { ...good.headers, ...headers } }, 5194), { code: 'ORIGIN_REJECTED' });
  }
});
async function http(server, method, url, body, headers = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  Object.assign(req, { method, url, headers: { host: '127.0.0.1:5194', ...(method === 'POST' ? { origin: 'http://127.0.0.1:5194', 'content-type': 'application/json' } : {}), ...headers } });
  return new Promise(resolve => server.emit('request', req, { socket: { localPort: 5194 },
    writeHead(status, responseHeaders) { this.status = status; this.headers = responseHeaders; },
    end(text) { resolve({ status: this.status, headers: this.headers, text, value: this.headers['Content-Type'].startsWith('application/json') ? JSON.parse(text) : null }); } }));
}
test('HTTP mock routes create/list/read/export sessions without calls and never expose a budget reset endpoint', async t => {
  const lab = await fixture(t), server = createServer(lab);
  assert.equal((await http(server, 'GET', '/api/lab')).value.sessions.length, 0);
  const response = await http(server, 'POST', '/api/sessions', { key: 'new-conversation-1' }); assert.equal(response.status, 201);
  const id = response.value.session.id;
  assert.equal((await http(server, 'GET', '/api/lab')).value.sessions.length, 1);
  assert.equal((await http(server, 'GET', `/api/sessions/${id}/diagnostics`)).value.session.id, id);
  assert.equal((await http(server, 'GET', '/')).status, 200);
  assert.equal((await http(server, 'GET', '/ui.mjs')).status, 200);
  assert.equal((await http(server, 'POST', '/api/budget', { limit: 200 })).status, 404);
  assert.equal((await http(server, 'POST', '/api/sessions', { key: 'new-conversation-2', budget: 999 })).status, 400);
  assert.equal((await http(server, 'GET', '/api/lab', undefined, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await lab.budget()).llmCalls, 0);
});
test('scope pins current prompts and Lab/UI/shared implementation without using old LIVE data or approvals', async () => {
  const spec = await scope();
  assert.equal(spec.scopeHash, hash(spec.manifest));
  assert.equal(spec.manifest.versions.facilitatorPrompt, versions.facilitatorPrompt);
  assert(Object.keys(spec.manifest.sources).includes('src/engine2-light/contract.mjs'));
  assert(Object.keys(spec.manifest.sources).includes('experiments/engine2-light-lab/lab.mjs'));
  assert(Object.keys(spec.manifest.sources).every(p => !p.includes('/data/') && !p.includes('APPROVED.json')));
});
