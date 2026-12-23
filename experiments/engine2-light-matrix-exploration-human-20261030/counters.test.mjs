import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { VERSION } from '../../src/engine2-light/contract.mjs';
import { ChatEngine } from '../engine2-light-phase2b/engine.mjs';
import { VERSION_2B, PROFILES } from '../engine2-light-phase2b/config.mjs';
import { interactionCounts, humanLimitReason } from '../engine2-light-phase2b/accounting.mjs';
import { emptyProblems } from '../engine2-light-phase2b/problems.mjs';
import { emptyPerspectives, applyPerspectiveChoice } from '../engine2-light-phase2b/perspectives.mjs';
import { buildFacilitatorRequest } from '../engine2-light-phase2b/facilitator.mjs';
import { CallLedger } from '../engine2-light-phase2b/transport.mjs';
import { HumanBrowserSession } from './browser.mjs';
import { configuration } from './config.mjs';
import { sessionSummary } from './report.mjs';

// Counter, storage, reservation and rendering fixtures only. No model conversation or browser runs.
globalThis.fetch = () => { throw new Error('NETWORK_FORBIDDEN_IN_COUNTER_TESTS'); };
const pendingQuestion = 'Jakie ograniczenie pozostaje do wyjaśnienia?';
function seed(n = 1, controls = 2, config = configuration()) {
  const messages = Array.from({ length: n }, (_, i) => ({ id: `u${i + 1}`, role: 'user', seq: i + 1, text: `Zapisany wpis ${i + 1}.` }));
  messages.push({ id: 'pending-question', role: 'assistant', seq: n + 1, text: pendingQuestion });
  const turns = [...messages.filter(m => m.role === 'user').map(m => ({ id: `turn-${m.id}`, key: `saved-key-${m.id}`,
    messageId: m.id, status: 'completed' })), ...Array.from({ length: controls }, (_, i) => ({
    id: `saved-control-${i}`, key: `saved-control-key-${i}`, kind: 'perspective_choice', choice: 'continue', status: 'completed' }))];
  const s = { id: `light_${'c'.repeat(64)}`, ownerId: 'phase2b-local', version: VERSION, messages, records: [],
    changes: [], tensions: [], messageKeys: {},
    classifications: Object.fromEntries(messages.filter(m => m.role === 'user').map(m => [m.id,
      { messageId: m.id, status: 'completed', diagnostics: { errors: [], rejected: [] } }])),
    memoryDiagnostics: { current: true },
    phase2b: { version: VERSION_2B, facilitatorContract: 'v3', config, turns, problems: emptyProblems(), perspectives: emptyPerspectives() } };
  Object.assign(s.phase2b.perspectives, { items: [{ id: 'old', name: 'Obecny cel', purpose: 'Poznać warunki obserwacji.' },
    { id: 'new', name: 'Nowy cel', purpose: 'Poznać ograniczenia zastosowania.' }], activeId: 'old',
    offer: { id: 'offer', fromId: 'old', targetId: 'new', name: 'Nowy cel' } });
  return s;
}
const call = (overrides = {}) => ({ status: 'completed', role: 'facilitator', billed: { usd: 0.001 }, reservationUsd: 0.01, ...overrides });
async function viewFor(s, calls = []) {
  const engine = Object.create(ChatEngine.prototype);
  engine.state = async () => s; engine.ledger = { all: async () => calls.map(c => ({ sessionId: s.id, ...c })) };
  return engine.view(s.id);
}
const human = config => Object.assign(Object.create(HumanBrowserSession.prototype), { engine: { config } });
async function stored(t, s) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'human-counters-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const engine = new ChatEngine({ root, config: s.phase2b.config,
    adapter: { generate() { throw new Error('MODEL_ADAPTER_MUST_NOT_BE_CALLED'); } } });
  await engine.store.transact(s.id, () => ({ state: s, value: null }));
  return engine;
}

test('messages, controls and occupied LLM call slots have independent derived counters', () => {
  const s = seed(), before = structuredClone(s);
  assert.deepEqual(interactionCounts(s, [call(), call({ status: 'unknown', billed: null }),
    call({ status: 'reserved', billed: null }), call({ status: 'blocked', billed: null, reservationUsd: 0 })]),
  { userTurns: 1, controlEvents: 2, llmCalls: 3 });
  assert.deepEqual(s, before);
});

test('12th user message is accepted despite control history; duplicate acknowledgement and 13th message do not consume more slots', async t => {
  const config = configuration(); config.limits.classifierUsd = Number.MIN_VALUE;
  const s = seed(11, 2, config), engine = await stored(t, s), body = { key: 'twelfth-user-key', text: 'Dwunasta wiadomość.' };
  // Only the actual reservation path executes; a deliberately exhausted role budget forbids generation.
  await engine.submit(s.id, body); await engine.idle();
  await engine.submit(s.id, body); await engine.idle();
  const view = await engine.view(s.id);
  assert.deepEqual(view.counters, { userTurns: 12, controlEvents: 2, llmCalls: 0 });
  assert.equal(view.session.phase2b.turns.length, 14);
  assert.equal(view.session.messages.filter(m => m.text === body.text).length, 1);
  assert.equal(view.calls.length, 1); assert.equal(view.calls[0].status, 'blocked');
  assert.equal(view.calls[0].role, 'classifier');
  await assert.rejects(engine.submit(s.id, { key: 'thirteenth-user-key', text: 'Następna wiadomość.' }), /TURN_LIMIT/);
  assert.equal((await engine.view(s.id)).calls.length, 1);
  assert.equal(view.session.messages.find(m => m.id === 'pending-question').text, pendingQuestion);
});

for (const choice of ['explore', 'continue']) test(`${choice} preserves user turns, unanswered history and idempotency after reopening`, async t => {
  const config = configuration(); config.limits.facilitatorUsd = Number.MIN_VALUE;
  const s = seed(11, 2, config), engine = await stored(t, s), body = { key: 'new-control-key', offerId: 'offer', choice };
  await engine.choosePerspective(s.id, body); await engine.idle();
  const reopened = new ChatEngine({ root: engine.root, config });
  await reopened.choosePerspective(s.id, body); await reopened.idle();
  const boundary = Object.assign(Object.create(HumanBrowserSession.prototype), { engine: reopened, id: s.id,
    runState: async () => ({ status: 'ended', endReason: 'BUDGET_LIMIT', exportSaved: true }) });
  const acknowledged = await boundary.choosePerspective(s.id, body);
  assert.equal(acknowledged.browserRun.endReason, 'BUDGET_LIMIT');
  await assert.rejects(boundary.choosePerspective(s.id, { ...body, choice: choice === 'explore' ? 'continue' : 'explore' }), /IDEMPOTENCY_CONFLICT/);
  await assert.rejects(boundary.choosePerspective(s.id, { ...body, key: 'different-after-end-key' }), /RUN_ENDED/);
  const view = await reopened.view(s.id);
  assert.deepEqual(view.counters, { userTurns: 11, controlEvents: 3, llmCalls: 0 });
  assert.deepEqual(view.session.messages, s.messages);
  assert.deepEqual(view.session.classifications, s.classifications);
  assert.deepEqual(view.session.records, s.records);
  assert.equal(view.session.phase2b.perspectives.decisions.length, 1);
  assert.equal(view.calls.length, 1); assert.equal(view.calls[0].role, 'facilitator');
  assert.equal(view.calls[0].status, 'blocked');
  const request = JSON.parse(view.calls[0].request.messages[1].content);
  assert.equal(request.currentMessageId, null); assert.equal(request.control.answersPreviousQuestion, false);
  assert.equal(view.session.phase2b.perspectives.activeId, choice === 'explore' ? 'new' : 'old');
});

test('Human limits distinguish user exhaustion from call exhaustion and ignore control count', async () => {
  for (const [n, controls, calls, expected] of [[1, 20, [], null], [12, 2, [], 'TURN_LIMIT'],
    [11, 2, Array.from({ length: 24 }, () => call()), 'LLM_CALL_LIMIT']]) {
    const s = seed(n, controls), view = await viewFor(s, calls), adapter = human(s.phase2b.config);
    assert.equal(adapter.completionReason(view), expected);
    assert.equal(adapter.availability(view, { status: 'active' }).reason, expected);
    assert.equal(adapter.availability(view, { status: 'active' }).canSend, expected === null);
  }
});

test('known costs, unknown reservations and role budgets independently stop Human execution', async () => {
  for (const calls of [
    [call({ billed: { usd: 0.8 } }), call({ status: 'unknown', billed: null, reservationUsd: 0.28 })],
    [call({ role: 'classifier', billed: { usd: 0.07 } }), call({ role: 'classifier', status: 'unknown', billed: null, reservationUsd: 0.07 })],
  ]) {
    const s = seed(), view = await viewFor(s, calls), adapter = human(s.phase2b.config);
    assert.equal(adapter.availability(view, { status: 'active' }).reason, 'BUDGET_LIMIT');
    assert.equal(adapter.completionReason(view), 'BUDGET_LIMIT');
  }
  const s = seed(); s.phase2b.turns.at(-1).error = 'BUDGET_LIMIT';
  const view = await viewFor(s, [call({ status: 'blocked', billed: null, reservationUsd: 0 })]);
  assert.equal(humanLimitReason(view, s.phase2b.config), 'BUDGET_LIMIT');
  assert.equal(view.counters.llmCalls, 0);
});

test('the real ledger blocks a 25th request even when controls do not consume maxTurns', async () => {
  const config = configuration(), s = seed(11, 2, config);
  const turn = { id: 'new-control', kind: 'perspective_choice', offerId: 'offer', choice: 'explore' };
  const decision = applyPerspectiveChoice(s, turn);
  const source = s.messages.filter(m => m.role === 'user').at(-1);
  const request = buildFacilitatorRequest(s, source, { status: 'skipped_control', diagnostics: null }, decision);
  const store = { value: { calls: Array.from({ length: 24 }, (_, i) => call({ id: `call-${i}`, turnId: `turn-${i}`, sessionId: s.id })) },
    async transact(_id, update) { const out = update(structuredClone(this.value)); this.value = out.state; return structuredClone(out.value); } };
  const ledger = new CallLedger(store, config);
  const blocked = await ledger.reserve({ sessionId: s.id, turnId: turn.id, role: 'facilitator', request });
  assert.equal(blocked.status, 'blocked'); assert.equal(blocked.error, 'BUDGET_LIMIT');
  assert.equal(blocked.reservationUsd, 0);
  assert.equal(interactionCounts(s, store.value.calls).llmCalls, 24);
});

test('conservative reservations compare 12+0 and 12+2 without changing the approved configuration', () => {
  const config = configuration(), before = structuredClone(config);
  const perCall = role => {
    const p = PROFILES[config.models[role]].pricing;
    return ((config.limits.maxRequestBytes + 4096) * Math.max(p.input, p.write) + config.limits.maxOutputTokens * p.output) / 1e6;
  };
  const classifier = 12 * perCall('classifier'), facilitator = 12 * perCall('facilitator');
  assert(Math.abs(classifier - 0.138144) < 1e-12);
  assert(Math.abs(facilitator - 0.936864) < 1e-12);
  assert(Math.abs(classifier + facilitator - 1.075008) < 1e-12);
  const withControls = classifier + facilitator + 2 * perCall('facilitator');
  assert(Math.abs(withControls - 1.231152) < 1e-12);
  assert(Math.abs(facilitator + 2 * perCall('facilitator') - 1.093008) < 1e-12);
  assert.equal(2 * 12 + 0, config.limits.totalCalls);
  assert.equal(2 * 12 + 2, 26);
  assert(withControls > config.limits.totalUsd);
  assert(facilitator + 2 * perCall('facilitator') > config.limits.facilitatorUsd);
  assert.deepEqual(config, before);
  assert.equal(config.limits.totalUsd, 1.08); assert.equal(config.limits.totalCalls, 24);
});

test('diagnostic export and session summary preserve separate counters and financial totals after reopening', async t => {
  const s = seed(11, 2), engine = await stored(t, s), reopened = new ChatEngine({ root: engine.root, config: s.phase2b.config });
  const exported = JSON.parse(JSON.stringify(await reopened.diagnostics(s.id)));
  assert.deepEqual(exported.counters, { userTurns: 11, controlEvents: 2, llmCalls: 0 });
  const summary = await sessionSummary(reopened, s.id);
  assert.deepEqual(summary.counters, exported.counters);
  assert.equal(summary.turnCount, 13);
  assert.equal(summary.knownUsd, exported.totals.knownUsd);
  assert.equal(summary.reservedUnknownUsd, exported.totals.reservedUnknownUsd);
  assert.deepEqual(exported.session.messages, s.messages);
});

test('Human UI displays independent counters and the persisted technical stop reason without resolving a question', async () => {
  class Element {
    constructor() { this.children = []; this.className = ''; this.textContent = ''; this.value = ''; }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    insertBefore(child, previous) { this.children.splice(this.children.indexOf(previous), 0, child); }
    querySelectorAll() { return this.children.filter(c => c.className.split(' ').includes('message')); }
    addEventListener() {} setAttribute() {}
  }
  const source = await fs.readFile(new URL('./public/app.js', import.meta.url), 'utf8');
  const renderSource = source.slice(0, source.indexOf('async function sessionList()'));
  for (const reason of ['TURN_LIMIT', 'LLM_CALL_LIMIT', 'BUDGET_LIMIT']) {
    const s = seed(11, 2), view = await viewFor(s, Array.from({ length: 24 }, () => call())), before = structuredClone(view.session);
    view.browserRun = { status: 'ended', endReason: reason, exportSaved: true };
    view.continuation = { canSend: false, reason: 'RUN_ENDED' };
    const elements = new Map(), element = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
    vm.runInNewContext(`${renderSource}\nrender(__view);`, { __view: view,
      document: { getElementById: element, createElement: () => new Element() }, localStorage: { getItem: () => null }, crypto: {} });
    const status = element('pilot-status').textContent;
    assert.match(status, /Eksperyment zatrzymany/);
    assert.match(status, /otwarte pytania pozostają nierozstrzygnięte/);
    assert.match(status, /Wiadomości użytkownika 11\/12/);
    assert.match(status, /Wybory Explore\/Continue 2/);
    assert.match(status, /Wywołania LLM 24\/24/);
    assert.equal(element('send').disabled, true);
    assert(element('generation').textContent.startsWith('Eksperyment zatrzymany:'));
    assert.deepEqual(view.session, before);
  }
});
