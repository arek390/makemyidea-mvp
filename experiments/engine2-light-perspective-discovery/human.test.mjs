import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { HumanDiscoveryEngine, HumanDiscoverySession } from './human.mjs';
import { configuration, reservationBounds, versions } from './config.mjs';
import { openHumanChat, expectedApproval, verifyApproval, launchOptions } from './browser.mjs';
import { createServer } from './server.mjs';
import { applyDiscoveryOperation } from '../engine2-light-phase2b/discovery.mjs';
import { VERSION } from '../../src/engine2-light/contract.mjs';
import { configuration as oldHumanConfiguration } from '../engine2-light-matrix-exploration-human-final-20261030/config.mjs';

// Authored JSON responses and seeded state operations only; no conversation runner or API.
globalThis.fetch = () => { throw new Error('NETWORK_FORBIDDEN_IN_HUMAN_DISCOVERY_TESTS'); };
const question = { scope: 'exploration', rephraseOf: null, text: 'Jakiego wyniku oczekujesz?', purpose: 'Rozpoznać oczekiwania.', expectedImpact: 'Zapisać odrębne wymaganie.' };
const mini = fields => ({ reply: 'Zapisana reakcja.', perspectiveChanges: [], answeredQuestionId: null, userDirection: null, question: null, ...fields });
const proposal = { op: 'add', name: 'Oczekiwany wynik', purpose: 'Rozpoznać oczekiwania.', sourceMessageIds: ['$current'], rationale: null };
function adapter({ luna = { items: [], tensions: [] }, facilitator = mini({ question }), failRole } = {}) {
  return { calls: [], async generate(body, { role, request }) {
    this.calls.push({ role, body, request });
    if (role === failRole) throw Object.assign(new Error('Fixture failure'), { code: 'API_ERROR' });
    const result = structuredClone(role === 'classifier' ? luna : facilitator);
    if (role === 'facilitator') for (const change of result.perspectiveChanges ?? []) {
      change.sourceMessageIds = change.sourceMessageIds.map(id => id === '$current' ? JSON.parse(request.messages[1].content).currentMessageId : id);
    }
    return { model: body.model, content: JSON.stringify(result), usage: { input_tokens: 100, output_tokens: 10, total_tokens: 110,
      input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } };
  } };
}
async function setup(t, { catalog = true, active = false, questions = 0, start = true, config, transport = adapter() } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'human-discovery-stage4-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  config ??= { ...configuration(), mode: 'mock' };
  const engine = new HumanDiscoveryEngine({ root, config, adapter: transport }); await engine.initialize();
  const initial = await engine.create('human-discovery-test'), id = initial.session.id;
  if (catalog) {
    const user = await engine.memory.appendMessage({ sessionId: id, ownerId: 'phase2b-local', key: 'seed-user', role: 'user', text: 'Opis problemu.' });
    await engine.store.transact(id, state => {
      state.classifications[user.id] = { version: VERSION, status: 'completed', raw: '{"items":[],"tensions":[]}', admittedAdds: [], diagnostics: {} };
      state.records.push({ id: 'r0', category: 'asIs', text: 'Zapisany stan.', context: 'Opis.', status: 'active', sourceMessageId: user.id });
      for (let i = 1; i <= 2; i++) state.phase2b.discovery = applyDiscoveryOperation(state.phase2b.discovery,
        { key: `seed-p${i}`, type: 'add_perspective', name: `Cel ${i}`, purpose: `Odrębny cel ${i}.`, sourceMessageIds: [user.id] },
        { messages: state.messages, id: () => `p${i}` }).memory;
      if (active) state.phase2b.discovery = applyDiscoveryOperation(state.phase2b.discovery,
        { key: 'seed-cycle', type: 'start_cycle', perspectiveId: 'p1' }, { messages: state.messages, id: () => 'c1' }).memory;
      return { state, value: null };
    });
    for (let i = 1; i <= questions; i++) {
      const text = `Zapisane pytanie ${i}?`, assistant = await engine.memory.appendMessage({ sessionId: id, ownerId: 'phase2b-local',
        key: `seed-question-${i}`, role: 'assistant', text });
      await engine.store.transact(id, state => ({ state: { ...state, phase2b: { ...state.phase2b,
        discovery: applyDiscoveryOperation(state.phase2b.discovery, { key: `seed-q${i}`, type: 'record_question',
          cycleId: 'c1', assistantMessageId: assistant.id, text }, { messages: state.messages, id: () => `q${i}` }).memory } }, value: null }));
    }
  }
  const session = new HumanDiscoverySession(engine, id); await session.initialize();
  if (start) await session.start(id, { key: 'start-fixture' });
  return { engine, session, id, transport, root, config };
}
async function control(f, input = { key: 'select-fixture', action: 'select_perspective', perspectiveId: 'p2' }) {
  await f.session.controlDiscovery(f.id, input); await f.session.idle(); return f.session.view(f.id);
}
async function closeCycle(f) {
  const user = await f.engine.memory.appendMessage({ sessionId: f.id, ownerId: 'phase2b-local', key: 'seed-answer', role: 'user', text: 'Odpowiedź.' });
  await f.engine.store.transact(f.id, state => {
    state.classifications[user.id] = { version: VERSION, status: 'completed', admittedAdds: [], diagnostics: {} };
    for (const op of [
      { key: 'seed-cycle-user', type: 'record_user_message', cycleId: 'c1', messageId: user.id },
      { key: 'seed-cycle-add', type: 'record_admission', cycleId: 'c1', sourceMessageId: user.id, kind: 'add', category: 'shouldBe', accepted: true },
    ]) state.phase2b.discovery = applyDiscoveryOperation(state.phase2b.discovery, op, { messages: state.messages }).memory;
    return { state, value: null };
  });
}
async function request(f, method, endpoint, body, extraHeaders = {}) {
  const handler = createServer(f.session).listeners('request')[0];
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  Object.assign(req, { method, url: endpoint, headers: { host: '127.0.0.1:5193', origin: 'http://127.0.0.1:5193',
    'content-type': 'application/json', ...extraHeaders } });
  const result = {};
  await handler(req, { socket: { localPort: 5193 }, writeHead(status, headers) { result.status = status; result.headers = headers; },
    end(body) { result.text = String(body); if (result.headers['Content-Type'].startsWith('application/json')) result.body = JSON.parse(result.text); } });
  return result;
}

test('explicit Discovery config retains Human LIVE models, role budgets, call/message ceilings and reservation formula', () => {
  const config = configuration(), old = oldHumanConfiguration(), bounds = reservationBounds();
  assert.deepEqual(config.models, old.models); assert.deepEqual(config.limits, old.limits); assert.equal(config.maxTurns, old.maxTurns);
  assert.equal(config.facilitatorContract, 'perspective-discovery-facilitator-1');
  assert.equal(versions.classifierPrompt, 'engine2-light-classifier-prompt-5');
  assert.equal(versions.facilitatorPrompt, 'engine2-light-facilitator-prompt-discovery-7');
  assert.equal(versions.schemaName, 'engine2_light_discovery_facilitator_v3');
  assert.equal(bounds.roles.classifier.count, 12); assert.equal(bounds.roles.facilitator.count, 14);
  assert(Math.abs(bounds.totalUsd - 1.231152) < 1e-12);
  assert(bounds.totalUsd < config.limits.totalUsd); assert(bounds.roles.classifier.totalUsd < config.limits.classifierUsd);
  assert(bounds.roles.facilitator.totalUsd < config.limits.facilitatorUsd);
});

test('launcher requires a separate exact approval; a missing approval cannot create or start a LIVE session', async () => {
  const spec = { scopeHash: 'fixture-hash' }, approval = expectedApproval(spec);
  assert.doesNotThrow(() => verifyApproval(approval, spec));
  for (const patch of [{ approved: false }, { scopeHash: 'old' }, { maxUsd: 2 }, { maxCalls: 27 }, { maxTurns: 13 }, { facilitatorUsd: 2 }]) {
    assert.throws(() => verifyApproval({ ...approval, ...patch }, spec), /APPROVAL_REQUIRED_OR_MISMATCH/);
  }
  await assert.rejects(openHumanChat(), /APPROVAL_REQUIRED_OR_MISMATCH/);
  assert.throws(() => launchOptions(['live']), /APPROVAL_REQUIRED_OR_MISMATCH/);
  assert.throws(() => launchOptions(['prepare']), /USE_LIVE_AFTER_SEPARATE_APPROVAL/);
  assert.throws(() => launchOptions(['live', '--approval', 'future.json', '--port', '22']), /INVALID_PORT/);
  assert.equal(launchOptions(['live', '--approval', 'future.json']).port, 5193);
});

test('start, GETs and page reopening do not invoke an adapter or automatically choose a perspective', async t => {
  const f = await setup(t, { start: false });
  const before = await f.session.view(f.id); assert.equal(before.continuation.canSend, false);
  await assert.rejects(f.session.submit(f.id, { key: 'before-start', text: 'Opis.' }), /RUN_NOT_STARTED/);
  await f.session.start(f.id, { key: 'manual-start' }); await f.session.start(f.id, { key: 'manual-start' });
  await request(f, 'GET', `/api/sessions/${f.id}`); await request(f, 'GET', `/api/sessions/${f.id}/diagnostics`);
  const reopened = new HumanDiscoverySession(f.engine, f.id); await reopened.initialize();
  const view = await reopened.view(f.id);
  assert.equal(view.browserRun.status, 'active'); assert.equal(view.discovery.activeId, null); assert.equal(f.transport.calls.length, 0);
  await assert.rejects(reopened.create(), /SINGLE_SESSION_ONLY/);
});

test('one initial human message uses Luna then Mini, saves all snapshots and leaves the generated list unselected', async t => {
  const f = await setup(t, { catalog: false, transport: adapter({ luna: { items: [{ kind: 'add', category: 'asIs', text: 'Obecny stan.', context: 'Opis.' }], tensions: [] },
    facilitator: mini({ perspectiveChanges: [proposal, { ...proposal, name: 'Inny cel', purpose: 'Inny cel analityczny.' }] }) }) });
  await f.session.submit(f.id, { key: 'first-human-text', text: 'Opis problemu.' }); await f.session.idle();
  const view = await f.session.view(f.id), turn = view.session.phase2b.turns[0];
  assert.deepEqual(f.transport.calls.map(c => c.role), ['classifier', 'facilitator']);
  assert.equal(view.discovery.items.length, 2); assert.equal(view.discovery.activeId, null); assert.equal(view.discovery.questions.length, 0);
  for (const file of ['before', 'classified', 'after', 'diagnostics']) {
    const saved = JSON.parse(await fs.readFile(path.join(f.root, 'turns', turn.id, `${file}.json`), 'utf8'));
    assert(saved);
  }
  const report = await f.session.diagnostics(f.id);
  assert.equal(report.versions.contract, configuration().facilitatorContract); assert.equal(report.classificationOperations.length, 1);
  assert.equal(report.calls.length, 2); assert.equal(report.calls[1].promptVersion, versions.facilitatorPrompt);
  assert.equal(view.browserRun.status, 'active'); // No automatic next turn/cycle.
});

test('a selection clarification is visible in the canonical message without starting an exploration cycle', async t => {
  const f = await setup(t, { catalog: false, transport: adapter({ facilitator: mini({ question: { ...question, scope: 'selection' } }) }) });
  await f.session.submit(f.id, { key: 'selection-text', text: 'Opis.' }); await f.session.idle();
  const view = await f.session.view(f.id);
  assert.equal(view.session.messages.at(-1).text, `Zapisana reakcja.\n\n${question.text}`);
  assert.equal(view.discovery.questions.length, 0); assert.equal(view.discovery.cycles.length, 0);
});

test('HTTP perspective selection uses Mini only; duplicate acknowledgement and current active selection consume no extra call', async t => {
  const f = await setup(t);
  const body = { key: 'http-select-key', action: 'select_perspective', perspectiveId: 'p2' };
  assert.equal((await request(f, 'POST', `/api/sessions/${f.id}/discovery-controls`, body)).status, 202); await f.session.idle();
  await control(f, body); const view = await control(f, { ...body, key: 'active-again-key' });
  assert.deepEqual(f.transport.calls.map(c => c.role), ['facilitator']); assert.equal(view.counters.userTurns, 1);
  assert.equal(view.counters.controlEvents, 2); assert.equal(view.counters.llmCalls, 1);
  assert.equal(view.discovery.cycles.length, 1); assert.equal(view.discovery.questions.length, 1);
  assert.equal(JSON.parse(f.transport.calls[0].request.messages[1].content).control.selectedPerspective.id, 'p2');
  assert.equal(view.session.messages.at(-1).text.split(question.text).length - 1, 1);
});

test('accepted finding closes the cycle before Mini; answer and full diagnostics remain reconstructible', async t => {
  const f = await setup(t, { active: true, questions: 1, transport: adapter({
    luna: { items: [{ kind: 'add', category: 'shouldBe', text: 'Wymagany rezultat.', context: 'Odpowiedź.' }], tensions: [] },
    facilitator: mini({ answeredQuestionId: 'q1' }) }) });
  await f.session.submit(f.id, { key: 'finding-message', text: 'Oczekiwany rezultat.' }); await f.session.idle();
  const view = await f.session.view(f.id);
  assert.equal(view.discovery.phase, 'awaiting_cycle_decision'); assert.equal(view.discovery.cycles[0].endReason, 'finding');
  assert.equal(view.discovery.questions[0].answerState, 'answered'); assert.equal(view.discovery.cycles.length, 1);
  assert.equal(JSON.parse(f.transport.calls[1].request.messages[1].content).mode, 'cycle_closed');
  const reopened = new HumanDiscoveryEngine({ root: f.root, config: f.config, adapter: { generate() { throw new Error('NO_RETRY'); } } });
  await reopened.initialize(); const second = new HumanDiscoverySession(reopened, f.id); await second.initialize();
  const report = await second.diagnostics(f.id);
  assert.deepEqual(report.discovery, view.discovery); assert.deepEqual(report.session.messages, view.session.messages);
  assert.equal(report.classificationOperations[1].applied.length, 1); assert.equal(report.calls.length, 2);
});

test('the third answer closes without a finding or automatic fourth question', async t => {
  const f = await setup(t, { active: true, questions: 3, transport: adapter({ facilitator: mini({ answeredQuestionId: 'q3' }) }) });
  await f.session.submit(f.id, { key: 'third-answer-key', text: 'Nie wiem.' }); await f.session.idle();
  const view = await f.session.view(f.id);
  assert.equal(view.discovery.cycles[0].endReason, 'question_limit'); assert.equal(view.discovery.questions.length, 3);
  assert.equal(view.discovery.questions[2].answerState, 'answered'); assert.equal(view.discovery.phase, 'awaiting_cycle_decision');
  assert.equal(f.transport.calls.length, 2);
});

for (const action of ['continue_cycle', 'select_perspective']) test(`${action} of an explored perspective starts one fresh cycle and preserves previous pending questions`, async t => {
  const f = await setup(t, { active: true, questions: 1 }); await closeCycle(f);
  const view = await control(f, { key: 'return-to-thread', action, perspectiveId: 'p1' });
  assert.equal(view.discovery.cycles.length, 2); assert.equal(view.discovery.cycles[1].number, 2);
  assert.equal(view.discovery.cycles[1].questionIds.length, 1); assert.equal(view.discovery.questions[0].answerState, 'pending');
  assert.deepEqual(f.transport.calls.map(c => c.role), ['facilitator']);
});

test('a different selection interrupts the pending old cycle without fabricating an answer', async t => {
  const f = await setup(t, { active: true, questions: 1 }), view = await control(f);
  assert.equal(view.discovery.cycles[0].status, 'interrupted'); assert.equal(view.discovery.cycles[0].endReason, 'perspective_changed');
  assert.equal(view.discovery.questions[0].answerState, 'pending'); assert.equal(view.discovery.activeId, 'p2');
});

test('choose_perspective is a free control, clears selection and retains history', async t => {
  const f = await setup(t, { active: true, questions: 1 });
  const view = await control(f, { key: 'choose-another-thread', action: 'choose_perspective', perspectiveId: null });
  assert.equal(view.discovery.activeId, null); assert.equal(view.discovery.phase, 'awaiting_selection');
  assert.equal(view.discovery.questions[0].answerState, 'pending'); assert.equal(f.transport.calls.length, 0);
});

test('12 user messages block only further messages; controls still use remaining request and financial allowances', async t => {
  const f = await setup(t);
  for (let i = 1; i < 12; i++) {
    const user = await f.engine.memory.appendMessage({ sessionId: f.id, ownerId: 'phase2b-local', key: `seed-extra-user-${i}`, role: 'user', text: 'Zapisany tekst.' });
    await f.engine.store.transact(f.id, state => { state.classifications[user.id] = { status: 'completed', diagnostics: {} }; return { state, value: null }; });
  }
  const before = await f.session.view(f.id); assert.equal(before.continuation.reason, 'TURN_LIMIT'); assert.equal(before.continuation.canControl, true);
  await assert.rejects(f.session.submit(f.id, { key: 'over-message-limit', text: 'Dodatkowy tekst.' }), /TURN_LIMIT/);
  const after = await control(f); assert.equal(after.counters.userTurns, 12); assert.equal(after.counters.llmCalls, 1);
});

for (const field of ['facilitatorUsd', 'sessionUsd', 'totalUsd', 'sessionCalls', 'totalCalls']) test(`${field} stops the experiment before any blocked model call and exports the reason`, async t => {
  const config = configuration(); config.limits[field] = field.endsWith('Calls') ? 0 : Number.MIN_VALUE;
  const f = await setup(t, { config, transport: { generate() { throw new Error('BLOCKED_ADAPTER_MUST_NOT_RUN'); } } });
  if (field.endsWith('Calls')) await assert.rejects(control(f), /LLM_CALL_LIMIT/);
  else await control(f);
  const view = await f.session.view(f.id);
  assert.equal(view.browserRun.status, 'ended'); assert.equal(view.counters.llmCalls, 0);
  assert.equal(view.browserRun.endReason, field.endsWith('Calls') ? 'LLM_CALL_LIMIT' : 'BUDGET_LIMIT');
  assert.equal(view.discovery.items.find(p => p.id === 'p2').status, 'available');
  assert.equal(view.browserRun.exportSaved, true);
});

for (const bad of ['API', 'SCHEMA']) test(`Mini ${bad} failure preserves Luna state, surfaces the error and does not mark the cycle explored`, async t => {
  const f = await setup(t, { active: true, questions: 1, transport: adapter({
    luna: { items: [{ kind: 'add', category: 'asIs', text: 'Nowa obserwacja.', context: 'Wiadomość.' }], tensions: [] },
    ...(bad === 'API' ? { failRole: 'facilitator' } : { facilitator: { ...mini(), readiness: 'ready' } }) }) });
  await f.session.submit(f.id, { key: 'failed-mini-key', text: 'Nowa obserwacja.' }); await f.session.idle();
  const view = await f.session.view(f.id), turn = view.session.phase2b.turns.at(-1);
  assert.equal(turn.facilitatorStatus, 'failed'); assert(turn.error);
  assert.equal(view.session.records.length, 2); assert.equal(view.discovery.cycles[0].status, 'open');
  assert.equal(view.discovery.questions[0].answerState, 'pending');
  assert.equal(view.session.messages.at(-1).role, 'user'); assert.equal(f.transport.calls.length, 2);
});

test('lost receipt acknowledgement finishes the same saved response without another Mini call', async t => {
  const f = await setup(t), append = f.engine.memory.appendMessage.bind(f.engine.memory); let fault = true;
  f.engine.memory.appendMessage = input => {
    if (fault && input.role === 'assistant') { fault = false; throw new Error('INJECTED_APPEND_FAILURE'); }
    return append(input);
  };
  const interrupted = await control(f); assert.equal(interrupted.session.phase2b.turns.at(-1).error, 'STORAGE_OR_PROCESS_ERROR');
  const done = await control(f); assert.equal(done.discovery.questions.length, 1); assert.equal(done.discovery.cycles.length, 1);
  assert.equal(done.session.phase2b.turns.at(-1).status, 'completed'); assert.equal(f.transport.calls.length, 1);
});

test('finish/export is idempotent, includes full Discovery history and survives reopening without calling models', async t => {
  const f = await setup(t, { active: true, questions: 1 });
  await f.session.finish(f.id, { key: 'manual-finish' });
  const file = path.join(f.root, 'browser-finish', 'export.json'), bytes = await fs.readFile(file, 'utf8');
  await f.session.finish(f.id, { key: 'manual-finish' }); assert.equal(await fs.readFile(file, 'utf8'), bytes);
  const exported = JSON.parse(bytes);
  assert.equal(exported.versions.memory, 'perspective-discovery-1'); assert.equal(exported.configuration.limits.totalCalls, 26);
  assert(exported.discovery.history.length); assert.equal(exported.discovery.cycles[0].status, 'stopped');
  assert.equal(exported.discovery.questions[0].answerState, 'pending'); assert.equal(exported.browserRun.endReason, 'USER_ENDED');
  for (const field of ['counters', 'totals', 'roleTotals', 'classificationOperations', 'controlEvents']) assert(Object.hasOwn(exported, field));
  const reopened = new HumanDiscoverySession(f.engine, f.id); await reopened.initialize();
  assert.equal((await reopened.view(f.id)).browserRun.exportSaved, true); assert.equal(f.transport.calls.length, 0);
});

test('HTTP handlers serve only isolated assets and actual Discovery actions, with origin/body safeguards and zero GET calls', async t => {
  const f = await setup(t);
  for (const url of ['/', '/app.js', '/ui-state.mjs', '/ui.mjs', '/style.css', '/api/config']) assert.equal((await request(f, 'GET', url)).status, 200);
  assert.equal((await request(f, 'GET', '/.env.local')).status, 404);
  assert.equal((await request(f, 'GET', `/api/sessions/${f.id}`)).status, 200); assert.equal(f.transport.calls.length, 0);
  assert.equal((await request(f, 'POST', `/api/sessions/${f.id}/discovery-controls`, { key: 'bad-control', choice: 'explore' })).status, 400);
  assert.equal((await request(f, 'POST', `/api/sessions/${f.id}/start`, { key: 'bad-origin' }, { origin: 'https://outside.test' })).status, 403);
  assert.equal((await request(f, 'POST', `/api/sessions/${f.id}/perspective-choices`, { key: 'old-contract' })).status, 404);
});
