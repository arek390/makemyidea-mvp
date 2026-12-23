import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { openHumanChat, openBrowserPilot, HumanBrowserSession, humanBrowserPreflight,
  humanBrowserApproval, browserApproval, browserPreflight } from './browser.mjs';
import { HumanChatEngine } from './human.mjs';
import { PilotEngine, liveAdapter } from './pilot.mjs';
import { ChatEngine } from '../engine2-light-phase2b/engine.mjs';
import { DemoAdapter } from '../engine2-light-phase2b/transport.mjs';
import { createServer } from '../engine2-light-phase2b/server.mjs';
import { replay } from './replay.mjs';
import { knownHistoricalReplay } from './replay-compatibility.mjs';
import { readJson, ROOT, digest } from './config.mjs';

async function setup(t, transform, fixed = false) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'light-human-test-'));
  const demo = new DemoAdapter();
  let calls = 0;
  const adapter = { async generate(body, options) {
    calls++;
    const result = await demo.generate(body, options);
    return transform ? transform(result, options) : result;
  } };
  const browser = await (fixed ? openBrowserPilot : openHumanChat)({ root: path.join(dir, 'session'), adapter });
  const handler = createServer(browser).listeners('request')[0];
  const url = suffix => `/api/sessions/${browser.id}${suffix ? `/${suffix}` : ''}`;
  async function request(method, suffix, body) {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(req, { method, url: url(suffix), headers: { host: '127.0.0.1:5189', origin: 'http://127.0.0.1:5189', 'content-type': 'application/json' } });
    const result = {};
    await handler(req, { socket: { localPort: 5189 }, writeHead(status) { result.status = status; }, end(data) { result.body = JSON.parse(data); } });
    return result;
  }
  const send = async text => {
    const result = await request('POST', 'turns', { key: randomUUID(), text });
    assert.equal(result.status, 202, JSON.stringify(result));
    await browser.idle(); return browser.view(browser.id);
  };
  t.after(async () => { await browser.idle(); await fs.rm(dir, { recursive: true, force: true }); });
  await request('POST', 'start', { key: randomUUID() });
  return { browser, dir, request, send, calls: () => calls };
}
const change = (result, edit) => { const value = JSON.parse(result.content); edit(value); return { ...result, content: JSON.stringify(value) }; };

test('Human accepts arbitrary opening and follow-ups; shares ChatEngine and restores the same durable session without generation', async t => {
  const f = await setup(t);
  assert.ok(f.browser.engine instanceof ChatEngine);
  assert.ok(f.browser.engine instanceof HumanChatEngine);
  assert.equal(f.browser.engine instanceof PilotEngine, false);
  assert.equal(f.browser.scenario, null);
  assert.equal(f.browser.config.browserPilot.interaction, 'human');
  // A former fixed run's browser pending/draft must not lock a Human session.
  const fixed = await setup(t, undefined, true);
  assert.notEqual(f.browser.id, fixed.browser.id);
  await f.send('Chcę poprawić proces pakowania, bez związku z V-Clamp.');
  const view = await f.send('Nie mam możliwości zmiany opakowania.');
  assert.equal(view.session.messages.length, 4);
  assert.ok(view.session.records.some(r => r.text === 'Nie mam możliwości zmiany opakowania.'));
  assert.equal(view.session.phase2b.perspectives.items.length, 1);
  assert.equal(view.problemReadiness.status, 'Pogłębianie');
  const engine = new HumanChatEngine({ root: f.browser.engine.root, config: f.browser.engine.config,
    adapter: { generate() { throw Error('Restore must not generate'); } } });
  await engine.initialize();
  const restored = new HumanBrowserSession(engine, f.browser.id); await restored.initialize();
  const after = await restored.view(f.browser.id);
  assert.deepEqual(after.session, view.session);
  assert.equal(after.browserRun.status, 'active'); assert.equal(after.continuation.canSend, true);
  assert.equal(f.calls(), 4);
  assert.equal((await replay(engine.root)).complete, true);
});

test('Human continues after unclassified partial, no question, invalid question diagnostics and safely rejected source data', async t => {
  let first = true;
  const f = await setup(t, (result, options) => {
    if (options.role === 'classifier') return change(result, value => {
      value.items.push({ kind: 'unclassified', text: 'Proszę o poradę.', reason: 'Polecenie rozmowy.' });
      value.items.push({ kind: 'withdraw', targetId: 'missing-record', reason: 'Niepoprawna referencja ma zostać odrzucona.' });
    });
    return change(result, value => {
      value.reply = 'Możesz wykonać dodatkową obserwację.'; value.question = { invalid: true };
      if (first) { first = false; value.changes[0].readiness = 'ready'; value.changes[0].missing = []; }
      else value.changes = [{ op: 'withdraw', targetId: 'missing-problem', sourceMessageIds: ['invented-user-id'], reason: 'Niepoprawne źródło.' }];
    });
  });
  const firstView = await f.send('Proszę o poradę w sprawie opakowań.');
  assert.equal(firstView.session.phase2b.turns[0].status, 'partial');
  assert.equal(firstView.evaluationReliability.reliableForE2E, false);
  assert.equal(firstView.session.messages[1].text.includes('?'), false);
  assert.equal(firstView.problemReadiness.conversationReady, true);
  assert.equal(firstView.continuation.canSend, true);
  const initialProblem = structuredClone(firstView.session.phase2b.problems.items);
  const after = await f.send('Mogę przeprowadzić obserwację jutro.');
  assert.equal(after.browserRun.status, 'active'); assert.equal(after.continuation.canSend, true);
  assert.equal(after.calls.length, 4);
  assert.deepEqual(after.session.phase2b.problems.items, initialProblem);
  assert.equal(after.session.records.length, 2); // Invalid withdrawals never apply.
  const receipt = Object.values(after.session.phase2b.problems.admissions).at(-1);
  assert.equal(receipt.rejected[0].code, 'INVALID_USER_SOURCE');
  assert.ok(receipt.errors.some(e => e.code === 'INVALID_QUESTION_DIAGNOSTIC'));
  assert.equal((await f.request('GET')).body.continuation.canSend, true);
});

test('Human permits explore first and continue second; an offer still requires a decision', async t => {
  const f = await setup(t);
  let view;
  for (let n = 0; n < 4; n++) view = await f.send(`Nowe ustalenie ${n}.`);
  assert.equal(view.continuation.reason, 'PERSPECTIVE_DECISION_REQUIRED');
  assert.equal(view.continuation.requiredChoice, 'any');
  const before = f.calls();
  assert.equal((await f.request('POST', 'turns', { key: randomUUID(), text: 'Przed decyzją.' })).body.error, 'PERSPECTIVE_DECISION_REQUIRED');
  assert.equal((await f.request('POST', 'perspective-choices', { key: randomUUID(), offerId: 'stale', choice: 'continue' })).body.error, 'STALE_PERSPECTIVE_OFFER');
  assert.equal(f.calls(), before);
  for (const [index, choice] of ['explore', 'continue'].entries()) {
    if (index) for (let n = 0; n < 3; n++) view = await f.send(`Runda ${index}: ustalenie ${n}.`);
    const offer = view.session.phase2b.perspectives.offer;
    assert.ok(offer);
    const body = { key: randomUUID(), offerId: offer.id, choice };
    assert.equal((await f.request('POST', 'perspective-choices', body)).status, 202);
    await f.browser.idle(); view = await f.browser.view(f.browser.id);
    assert.equal(view.session.phase2b.perspectives.decisions.at(-1).choice, choice);
    if (index < 2) assert.equal(view.continuation.canSend, true);
    // Acknowledgement retries do not invoke the facilitator again.
    if (index === 0) {
      const count = f.calls();
      assert.equal((await f.request('POST', 'perspective-choices', body)).status, 202);
      await f.browser.idle(); assert.equal(f.calls(), count);
    }
  }
});

test('Human accepts a tenth user message and stops only at the unchanged 12-turn session ceiling', async t => {
  const f = await setup(t, (result, options) => options.role === 'facilitator'
    ? change(result, value => { value.perspective.alternative = null; value.question = null; value.reply = 'Zapisano ustalenie.'; }) : result);
  let view;
  for (let n = 1; n <= 12; n++) {
    view = await f.send(`Swobodna wiadomość ${n}.`);
    if (n < 12) { assert.equal(view.browserRun.status, 'active'); assert.equal(view.continuation.canSend, true); }
  }
  assert.equal(view.session.messages.length, 24);
  assert.equal(view.calls.length, 24);
  assert.equal(view.browserRun.endReason, 'TURN_LIMIT');
  assert.equal((await f.request('POST', 'turns', { key: randomUUID(), text: 'Trzynasta.' })).body.error, 'RUN_ENDED');
  assert.equal(f.calls(), 24);
});

test('Fixed Replay checks every message and prescribed decisions while using the same ChatEngine core', async t => {
  const f = await setup(t, undefined, true);
  assert.ok(f.browser.engine instanceof ChatEngine); assert.ok(f.browser.engine instanceof PilotEngine);
  assert.equal((await f.request('POST', 'turns', { key: randomUUID(), text: 'Dowolne otwarcie.' })).body.error, 'SCENARIO_MESSAGE_MISMATCH');
  assert.equal(f.calls(), 0);
  await f.send(f.browser.scenario.messages[0].text);
  assert.equal((await f.request('POST', 'turns', { key: randomUUID(), text: 'Dowolna druga wypowiedź.' })).body.error, 'SCENARIO_MESSAGE_MISMATCH');
  assert.equal(f.calls(), 2);
  for (let n = 1; n < 4; n++) await f.send(f.browser.scenario.messages[n].text);
  const view = await f.browser.view(f.browser.id);
  assert.equal((await f.request('POST', 'perspective-choices', { key: randomUUID(),
    offerId: view.session.phase2b.perspectives.offer.id, choice: 'explore' })).body.error, 'CONTROL_ORDER_MISMATCH');
  assert.equal(f.calls(), 8);
});

test('Failed optional snapshots and export writes preserve Human answers, diagnostics and continuation', async t => {
  const f = await setup(t);
  // Real filesystem failure limited to optional evidence, not to session or ledger storage.
  await fs.writeFile(path.join(f.browser.engine.root, 'turns'), 'Not a directory');
  let view = await f.send('Pierwszy opis mimo awarii snapshotu.');
  assert.equal(view.session.messages.length, 2); assert.equal(view.continuation.canSend, true);
  assert.equal(view.session.phase2b.turns[0].status, 'completed');
  assert.ok(view.observationFailures.some(e => e.operation === 'snapshot:before'));
  view = await f.send('Druga swobodna wiadomość.');
  assert.equal(view.session.messages.length, 4); assert.equal(view.browserRun.status, 'active');
  assert.equal((await f.request('GET', 'diagnostics')).body.observationFailures.length > 0, true);
  await fs.writeFile(path.join(f.browser.engine.root, 'browser-finish'), 'Not a directory');
  assert.equal((await f.request('POST', 'finish', { key: randomUUID() })).status, 202);
  view = await f.browser.view(f.browser.id);
  assert.equal(view.browserRun.endReason, 'USER_ENDED'); assert.equal(view.browserRun.exportSaved, false);
  assert.equal(view.session.messages.length, 4); assert.equal(f.calls(), 4);
});

test('Human critical runtime and persistence failures stop subsequent turns without model calls', async t => {
  for (const failure of ['runtime', 'storage']) {
    const f = await setup(t);
    if (failure === 'runtime') f.browser.engine.adapter = { generate() { throw Object.assign(Error('Failed'), { code: 'API_ERROR' }); } };
    else f.browser.engine.memory.appendMessage = async () => { throw Object.assign(Error('Disk failed'), { code: 'EIO' }); };
    const result = await f.request('POST', 'turns', { key: randomUUID(), text: 'Nieudana tura.' });
    assert.equal(result.status, failure === 'runtime' ? 202 : 400);
    await f.browser.idle();
    const view = await f.browser.view(f.browser.id);
    assert.equal(view.continuation.canSend, false);
    const before = f.calls();
    assert.ok(['RUN_ENDED', 'CRITICAL_RUNTIME_STOP'].includes((await f.request('POST', 'turns', { key: randomUUID(), text: 'Nie uruchamiaj modelu.' })).body.error));
    await assert.rejects(f.browser.engine.submit(f.browser.id, { key: randomUUID(), text: 'Bezpośrednie wywołanie.' }), { code: 'CRITICAL_RUNTIME_STOP' });
    assert.equal(f.calls(), before);
  }
});

test('Human budget, unsettled ledger, idempotency and invalid mandatory decision state remain authoritative', async t => {
  const f = await setup(t);
  await f.send('Opis zasilania.');
  const original = (await f.browser.engine.ledger.all())[0];
  for (const [patch, reason] of [
    [{ billed: { usd: 1.08 } }, 'BUDGET_LIMIT'],
    [{ status: 'unknown', billed: null }, 'UNSETTLED_PREVIOUS_CALL'],
  ]) {
    await f.browser.engine.ledger.update(original.id, patch);
    assert.equal((await f.request('GET')).body.continuation.reason, reason);
    const before = f.calls();
    assert.equal((await f.request('POST', 'turns', { key: randomUUID(), text: 'Zablokowana wiadomość.' })).body.error, reason);
    assert.equal(f.calls(), before);
    await f.browser.engine.ledger.update(original.id, original);
  }
  const turn = (await f.browser.engine.state(f.browser.id)).phase2b.turns[0];
  assert.equal((await f.request('POST', 'turns', { key: turn.key, text: 'Zmieniona treść pod tym samym kluczem.' })).body.error, 'IDEMPOTENCY_CONFLICT');
  assert.equal(f.calls(), 2);
  for (let n = 0; n < 3; n++) await f.send(`Uzupełnienie ${n}.`);
  await f.browser.engine.store.transact(f.browser.id, state => {
    state.phase2b.perspectives.offer.fromId = 'corrupted-active-id'; return { state, value: null };
  });
  const view = await f.browser.view(f.browser.id), before = f.calls();
  assert.equal(view.continuation.reason, 'INVALID_PERSPECTIVE_STATE');
  assert.equal((await f.request('POST', 'perspective-choices', { key: randomUUID(), offerId: view.session.phase2b.perspectives.offer.id, choice: 'continue' })).body.error, 'INVALID_PERSPECTIVE_STATE');
  assert.equal(f.calls(), before);
});

test('Human and Fixed Replay approvals are distinct and old approvals cannot authorize Human', async () => {
  const human = await humanBrowserPreflight(), fixed = await browserPreflight();
  assert.notEqual(human.scopeHash, fixed.scopeHash);
  assert.notDeepEqual(humanBrowserApproval(human, true), browserApproval(fixed, true));
  assert.equal(human.manifest.policy.scenario, null);
  // Pure comparison only: no LIVE launcher, directory creation, credentials or transport.
});

test('Preserved browser LIVE replays read-only; altered historical manifests do not gain replay compatibility', async () => {
  const root = path.join(ROOT, 'data/live-perspectives-browser');
  const manifest = await readJson(path.join(root, 'manifest.json'));
  assert.equal(knownHistoricalReplay(manifest), true);
  const altered = structuredClone(manifest);
  altered.manifest.config.limits.totalUsd += 1;
  altered.scopeHash = digest(altered.manifest);
  assert.equal(knownHistoricalReplay(altered), false);
  const result = await replay(root);
  assert.equal(result.complete, true); assert.equal(result.turns, 1); assert.equal(result.calls, 2);
});

test('Optional wire capture failure does not discard a returned answer or its ledger accounting', async t => {
  const f = await setup(t);
  const demo = new DemoAdapter();
  let sent = 0;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    sent++;
    const body = JSON.parse(options.body), role = sent === 1 ? 'classifier' : 'facilitator';
    const request = { messages: body.input, version: role === 'classifier' ? 'engine2-light-classifier-2' : 'engine2-light-facilitator-prompt-3' };
    const response = await demo.generate(body, { role, request });
    return new Response(JSON.stringify({ model: body.model, service_tier: 'default', status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: response.content }] }],
      usage: { input_tokens: 100, output_tokens: 30, total_tokens: 130, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } }), { status: 200 });
  });
  await fs.rmdir(path.join(f.browser.engine.root, 'wire'));
  await fs.writeFile(path.join(f.browser.engine.root, 'wire'), 'Not a directory');
  f.browser.engine.adapter = liveAdapter(f.browser.engine, 'unused-stub-key', f.browser.engine.observe.bind(f.browser.engine));
  const view = await f.send('Opis obsłużony przez lokalny stub transportu.');
  assert.equal(sent, 2); assert.equal(view.session.messages.length, 2);
  assert.ok(view.calls.every(c => c.status === 'completed' && c.billed));
  assert.equal(view.continuation.canSend, true);
  assert.equal(view.observationFailures.filter(e => e.operation === 'wire').length, 2);
});
