import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { BrowserPilot, openBrowserPilot, openHumanChat, browserPreflight, browserApproval, checkBrowserApproval, BROWSER_DATA } from './browser.mjs';
import { configuration, readJson, ROOT } from './config.mjs';
import { createServer } from '../engine2-light-phase2b/server.mjs';
import { CallLedger, paidCall } from '../engine2-light-phase2b/transport.mjs';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';
import { replay } from './replay.mjs';
import { partialAdviceAdapter } from './fixtures/partial-advice.mjs';

async function setup(t, adapter, human = false) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'browser-pilot-test-'));
  const browser = await (human ? openHumanChat : openBrowserPilot)({ root: path.join(dir, 'session'), adapter });
  const handler = createServer(browser).listeners('request')[0];
  async function request(method, url, body, origin = 'http://127.0.0.1:5189') {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(req, { method, url, headers: { host: '127.0.0.1:5189', origin, 'content-type': 'application/json' } });
    const result = {};
    await handler(req, { socket: { localPort: 5189 }, writeHead(status, headers) { Object.assign(result, { status, headers }); },
      end(data) { result.text = String(data); result.body = result.headers['Content-Type'].startsWith('application/json') ? JSON.parse(result.text) : null; } });
    return result;
  }
  t.after(async () => { await browser.idle(); await fs.rm(dir, { recursive: true, force: true }); });
  const url = suffix => `/api/sessions/${browser.id}${suffix ? `/${suffix}` : ''}`;
  const scenario = browser.scenario ?? (await readJson(path.join(ROOT, 'prepared-perspectives/experiment.json'))).experiment.scenario;
  const send = async index => {
    const result = await request('POST', url('turns'), { key: randomUUID(), text: scenario.messages[index].text });
    assert.equal(result.status, 202, result.text); await browser.idle(); return browser.view(browser.id);
  };
  return { dir, browser, scenario, request, url, send };
}

test('same PilotEngine config; read-only bootstrap and start never call a model; one pinned session; server key never exposed', async t => {
  const f = await setup(t);
  assert.deepEqual(f.browser.engine.config, configuration('mock', 'v3'));
  for (let i = 0; i < 3; i++) {
    assert.equal((await f.request('GET', '/api/config')).body.browserPilot.sessionId, f.browser.id);
    assert.equal((await f.request('GET', '/api/sessions')).body.length, 1);
    assert.equal((await f.request('GET', f.url())).body.browserRun.status, 'awaiting_start');
  }
  assert.equal((await f.request('POST', f.url('turns'), { key: randomUUID(), text: f.browser.scenario.messages[0].text })).body.error, 'RUN_NOT_STARTED');
  assert.equal((await f.request('POST', '/api/sessions', { key: randomUUID() })).body.error, 'SINGLE_SESSION_ONLY');
  assert.equal((await f.request('POST', f.url('start'), { key: randomUUID() }, 'https://external.test')).status, 403);
  assert.equal((await f.request('POST', f.url('start'), { key: randomUUID(), apiKey: 'must-not-be-accepted' })).body.error, 'INVALID_BODY');
  assert.equal((await f.request('POST', f.url('start'), { key: randomUUID() })).status, 202);
  assert.equal((await f.browser.engine.ledger.all()).length, 0);
  const cfg = (await f.request('GET', '/api/config')).body;
  assert.deepEqual(cfg.models, { classifier: 'gpt-6-luna', facilitator: 'gpt-5.4-mini' });
  assert.equal(JSON.stringify(cfg).includes('apiKey'), false);
  assert.equal((await f.request('GET', '/.env.local')).status, 404);
  assert.match((await f.request('GET', '/')).text, /pilot-start/);
  assert.match((await f.request('GET', '/app.js')).text, /browserPilot.sessionId/);
});

test('full HTTP nine-message scenario, both decisions, reload and durable finish; same offline replay', async t => {
  const f = await setup(t);
  await f.request('POST', f.url('start'), { key: randomUUID() });
  assert.equal((await f.request('POST', f.url('turns'), { key: randomUUID(), text: 'Invented future fact.' })).body.error, 'SCENARIO_MESSAGE_MISMATCH');
  assert.equal((await f.browser.engine.ledger.all()).length, 0);
  for (let i = 0; i < 4; i++) await f.send(i);
  let v = (await f.request('GET', f.url())).body;
  assert.equal(v.session.messages.filter(m => m.role === 'assistant').length, 4);
  assert.deepEqual(v.continuation, { canSend: false, reason: 'PERSPECTIVE_DECISION_REQUIRED', requiredChoice: 'continue' });
  assert.equal((await f.request('POST', f.url('turns'), { key: randomUUID(), text: 'Odpowiedź przed obowiązkową decyzją.' })).body.error, 'PERSPECTIVE_DECISION_REQUIRED');
  assert.equal((await f.browser.engine.ledger.all()).length, 8);
  const choose = async choice => {
    v = (await f.request('GET', f.url())).body;
    const body = { key: randomUUID(), offerId: v.session.phase2b.perspectives.offer.id, choice };
    const r = await f.request('POST', f.url('perspective-choices'), body);
    assert.equal(r.status, 202, r.text); await f.browser.idle();
  };
  assert.equal((await f.request('POST', f.url('perspective-choices'), {
    key: randomUUID(), offerId: v.session.phase2b.perspectives.offer.id, choice: 'explore',
  })).body.error, 'CONTROL_ORDER_MISMATCH');
  await choose('continue');
  v = (await f.request('GET', f.url())).body;
  assert.equal(v.session.phase2b.perspectives.decisions[0].choice, 'continue');
  assert.equal(v.session.messages.filter(m => m.role === 'assistant').length, 5);
  assert.equal(v.calls.length, 9);
  // Reconstruct HTTP/lifecycle adapter as on a fresh page; no initialize/recovery/generation.
  const restored = new f.browser.constructor(f.browser.engine, f.browser.id, f.browser.scenario); await restored.initialize();
  assert.equal((await restored.view(f.browser.id)).browserRun.status, 'active');
  assert.equal((await restored.view(f.browser.id)).calls.length, 9);
  for (let i = 4; i < 7; i++) await f.send(i);
  await choose('explore');
  for (let i = 7; i < 9; i++) await f.send(i);
  v = (await f.request('GET', f.url())).body;
  assert.equal(v.browserRun.status, 'ended'); assert.equal(v.browserRun.endReason, 'SCENARIO_COMPLETE');
  assert.equal(v.browserRun.exportSaved, true);
  assert.equal(v.session.phase2b.turns.length, 11); assert.equal(v.calls.length, 20);
  assert.ok(v.calls.every(c => c.mode === 'mock'));
  assert.deepEqual(v.session.phase2b.perspectives.decisions.map(d => d.choice), ['continue', 'explore']);
  const out = path.join(f.browser.engine.root, 'browser-finish');
  const summary = await readJson(path.join(out, 'summary.json'));
  assert.equal(summary.turnCount, 11); assert.equal(summary.turns.filter(t => t.perspectives).length, 11);
  assert.ok(summary.turns.every(t => t.readiness));
  assert.equal(summary.usage.calls, 20); assert.equal(summary.endReason, 'SCENARIO_COMPLETE');
  assert.equal((await readJson(path.join(out, 'transcript.json'))).length, 11);
  assert.equal((await replay(f.browser.engine.root)).complete, true);
  const before = await fs.readFile(path.join(out, 'export.json'), 'utf8');
  assert.equal((await f.request('POST', f.url('finish'), { key: randomUUID() })).status, 202);
  assert.equal(await fs.readFile(path.join(out, 'export.json'), 'utf8'), before);
  assert.equal((await f.request('POST', f.url('start'), { key: randomUUID() })).body.error, 'RUN_ENDED');
  assert.equal((await f.request('POST', f.url('turns'), { key: randomUUID(), text: 'More' })).body.error, 'RUN_ENDED');
  assert.equal((await f.browser.engine.ledger.all()).length, 20);
});

test('Finish before start is durable, idempotent and costs zero; another tab cannot start again', async t => {
  const f = await setup(t);
  assert.equal((await f.request('POST', f.url('finish'), { key: randomUUID() })).status, 202);
  const restored = new f.browser.constructor(f.browser.engine, f.browser.id, f.browser.scenario); await restored.initialize();
  await assert.rejects(restored.start(f.browser.id, { key: randomUUID() }), { code: 'RUN_ENDED' });
  assert.equal((await f.browser.engine.ledger.all()).length, 0);
  assert.equal((await readJson(path.join(f.browser.engine.root, 'browser-finish/stop.json'))).endReason, 'USER_ENDED');
});

test('runtime failure closes and exports the experiment; no facilitator, retry or generation on reload', async t => {
  const f = await setup(t);
  let attempts = 0;
  f.browser.engine.adapter = { async generate() { attempts++; throw Object.assign(new Error('API_ERROR'), { code: 'API_ERROR' }); } };
  await f.request('POST', f.url('start'), { key: randomUUID() });
  await f.send(0);
  const view = (await f.request('GET', f.url())).body;
  assert.equal(view.browserRun.status, 'ended');
  assert.equal(view.browserRun.endReason, 'E2E_UNRELIABLE_STOP');
  assert.equal(view.browserRun.exportSaved, true);
  assert.equal(view.calls.length, 1); assert.equal(attempts, 1);
  assert.equal(view.session.phase2b.turns[0].facilitatorStatus, 'skipped');
  assert.equal((await f.request('POST', f.url('start'), { key: randomUUID() })).body.error, 'RUN_ENDED');
  assert.equal((await f.request('POST', f.url('turns'), { key: randomUUID(), text: f.browser.scenario.messages[1].text })).body.error, 'RUN_ENDED');
  assert.equal(attempts, 1);
});

test('browser needs its own hash-bound approval; CLI approval, changed cap and live overrides fail before API', async () => {
  const entriesBefore = await fs.readdir(BROWSER_DATA).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
  const spec = await browserPreflight();
  const old = await readJson(path.join(ROOT, 'prepared-perspectives/approval.APPROVED.json'));
  assert.throws(() => checkBrowserApproval(old, spec), { code: 'APPROVAL_REQUIRED_OR_MISMATCH' });
  assert.throws(() => checkBrowserApproval(browserApproval(spec), spec), { code: 'APPROVAL_REQUIRED_OR_MISMATCH' });
  assert.doesNotThrow(() => checkBrowserApproval(browserApproval(spec, true), spec));
  assert.throws(() => checkBrowserApproval({ ...browserApproval(spec, true), maxUsd: 2 }, spec), { code: 'APPROVAL_REQUIRED_OR_MISMATCH' });
  await assert.rejects(openBrowserPilot({ mode: 'live', approval: old, apiKey: 'never-used' }), { code: 'APPROVAL_REQUIRED_OR_MISMATCH' });
  await assert.rejects(openBrowserPilot({ mode: 'live', root: '/tmp/forbidden', adapter: {} }), { code: 'LIVE_OVERRIDE_FORBIDDEN' });
  assert.deepEqual(await fs.readdir(BROWSER_DATA).catch(e => { if (e.code === 'ENOENT') return null; throw e; }), entriesBefore);
});

test('P0 captured LIVE partial + advice without a question allows a free second message in the same session, including reload', async t => {
  const f = await setup(t, await partialAdviceAdapter(), true);
  await f.request('POST', f.url('start'), { key: randomUUID() });
  await f.send(0);
  const before = (await f.request('GET', f.url())).body;
  const turn = before.session.phase2b.turns[0];
  assert.equal(turn.classifierStatus, 'partial'); assert.equal(turn.facilitatorStatus, 'completed');
  assert.equal(turn.status, 'partial'); assert.equal(turn.error, null); assert.equal(before.busy, false);
  assert.equal(before.session.phase2b.perspectives.offer, null);
  assert.equal(before.problemReadiness.conversationReady, false);
  assert.equal(before.evaluationReliability.reliableForE2E, true);
  assert.equal(before.session.messages[1].text.includes('?'), false);
  assert.ok(before.session.phase2b.problems.admissions[turn.id].question);
  assert.deepEqual(before.continuation, { canSend: true, reason: null, requiredChoice: null });
  const reopened = new f.browser.constructor(f.browser.engine, f.browser.id, f.browser.scenario); await reopened.initialize();
  assert.equal((await reopened.view(f.browser.id)).continuation.canSend, true);
  assert.equal((await f.browser.engine.ledger.all()).length, 2);
  const text = 'Nie mogę zamieniać czujników miejscami, ponieważ są trwale zamontowane. Mogę natomiast wykonać dodatkowe pomiary.';
  const response = await f.request('POST', f.url('turns'), { key: randomUUID(), text });
  assert.equal(response.status, 202, response.text); await f.browser.idle();
  const after = (await f.request('GET', f.url())).body;
  assert.equal(after.session.id, before.session.id);
  assert.equal(after.session.messages.length, 4);
  assert.equal(after.session.messages[2].text, text);
  assert.ok(after.session.records.some(r => r.text === text));
  assert.equal(after.session.phase2b.turns[0].status, 'partial');
  assert.equal(after.calls.length, 4);
  assert.ok(after.calls.every(c => c.mode === 'mock'));
  assert.equal(after.continuation.canSend, true);
  assert.equal((await replay(f.browser.engine.root)).complete, true);
});

test('P0 partial and advice also allow continuation when question metadata is null', async t => {
  const base = await partialAdviceAdapter();
  const f = await setup(t, { async generate(body, options) {
    const result = await base.generate(body, options);
    if (options.role === 'facilitator') { const value = JSON.parse(result.content); value.question = null; result.content = JSON.stringify(value); }
    return result;
  } }, true);
  await f.request('POST', f.url('start'), { key: randomUUID() }); await f.send(0);
  assert.equal((await f.browser.view(f.browser.id)).continuation.canSend, true);
  const response = await f.request('POST', f.url('turns'), { key: randomUUID(), text: 'Mogę wykonać dodatkowe pomiary.' });
  assert.equal(response.status, 202); await f.browser.idle();
  assert.equal((await f.browser.view(f.browser.id)).session.messages.length, 4);
});

test('P0 a genuinely active request blocks another submit without duplicating model calls', async t => {
  const base = await partialAdviceAdapter();
  let release, entered;
  const gate = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  let calls = 0;
  const f = await setup(t, { async generate(body, options) { calls++; if (calls === 1) { entered(); await gate; } return base.generate(body, options); } }, true);
  try {
    await f.request('POST', f.url('start'), { key: randomUUID() });
    assert.equal((await f.request('POST', f.url('turns'), { key: randomUUID(), text: f.scenario.messages[0].text })).status, 202);
    await started;
    const busy = (await f.request('GET', f.url())).body;
    assert.equal(busy.busy, true); assert.equal(busy.continuation.canSend, false);
    assert.equal(busy.continuation.reason, 'TURN_IN_PROGRESS');
    assert.equal((await f.request('POST', f.url('turns'), { key: randomUUID(), text: 'Druga wiadomość podczas requestu.' })).body.error, 'TURN_IN_PROGRESS');
    assert.equal(calls, 1);
  } finally { release(); }
  await f.browser.idle();
  assert.equal((await f.browser.view(f.browser.id)).continuation.canSend, true);
});

test('P0 reaching the call/cost or turn cap disables continuation; ended state remains locked after reload', async t => {
  const f = await setup(t, undefined, true);
  await f.request('POST', f.url('start'), { key: randomUUID() }); await f.send(0);
  const call = (await f.browser.engine.ledger.all())[0];
  await f.browser.engine.ledger.update(call.id, { billed: { ...call.billed, usd: 1.08 } });
  let view = (await f.request('GET', f.url())).body;
  assert.equal(view.continuation.reason, 'BUDGET_LIMIT'); assert.equal(view.continuation.canSend, false);
  assert.equal((await f.request('POST', f.url('turns'), { key: randomUUID(), text: 'Po limicie.' })).body.error, 'BUDGET_LIMIT');
  assert.equal((await f.browser.engine.ledger.all()).length, 2);
  await f.browser.engine.ledger.update(call.id, { billed: call.billed });
  for (let n = 2; n < 24; n++) {
    const c = await f.browser.engine.ledger.reserve({ sessionId: f.browser.id, turnId: `cap-${n}`, role: 'classifier', request: call.request });
    await f.browser.engine.ledger.update(c.id, { status: 'completed', billed: call.billed });
  }
  assert.equal((await f.browser.view(f.browser.id)).continuation.reason, 'BUDGET_LIMIT');
  assert.equal((await f.request('POST', f.url('turns'), { key: randomUUID(), text: 'Po limicie wywołań.' })).body.error, 'BUDGET_LIMIT');
  assert.equal((await f.browser.engine.ledger.all()).length, 24);
  await f.browser.engine.store.transact(f.browser.id, state => {
    while (state.phase2b.turns.length < 12) state.phase2b.turns.push({ id: randomUUID(), key: randomUUID(), status: 'completed', error: null });
    return { state, value: null };
  });
  view = (await f.request('GET', f.url())).body;
  assert.equal(view.continuation.reason, 'TURN_LIMIT');
  assert.equal((await f.request('POST', f.url('turns'), { key: randomUUID(), text: 'Po limicie tur.' })).body.error, 'TURN_LIMIT');
  // Separate genuine session for finalization: synthetic limit turns are not exported as real turns.
  const g = await setup(t, undefined, true); await g.request('POST', g.url('finish'), { key: randomUUID() });
  const restored = new g.browser.constructor(g.browser.engine, g.browser.id, g.browser.scenario); await restored.initialize();
  assert.equal((await restored.view(g.browser.id)).continuation.reason, 'RUN_ENDED');
});

test('unchanged LIVE ledger caps are durable after refresh: 24 calls, global/session and both role budgets; adapter never invoked', async t => {
  const f = await setup(t);
  await f.request('POST', f.url('start'), { key: randomUUID() }); await f.send(0);
  const requests = (await f.browser.engine.ledger.all()).map(c => c.request);
  for (const kind of ['global', 'calls', 'classifier', 'facilitator', 'unknown']) {
    const config = configuration('live', 'v3');
    const store = new FileSessionStore(path.join(f.dir, `ledger-${kind}`));
    const ledger = new CallLedger(store, config), role = kind === 'facilitator' ? 'facilitator' : 'classifier';
    const request = requests[role === 'classifier' ? 0 : 1];
    const seed = await ledger.reserve({ sessionId: f.browser.id, turnId: 'seed', role, request });
    if (kind === 'unknown') await ledger.update(seed.id, { status: 'unknown' });
    else await ledger.update(seed.id, { status: 'completed', billed: { usd: kind === 'global' ? 1.08 : kind === 'facilitator' ? .94 : kind === 'classifier' ? .14 : 0 } });
    if (kind === 'calls') {
      for (let n = 1; n < 24; n++) {
        const c = await ledger.reserve({ sessionId: f.browser.id, turnId: `seed-${n}`, role, request });
        assert.equal(c.status, 'reserved'); await ledger.update(c.id, { status: 'completed', billed: { usd: 0 } });
      }
    }
    let invoked = false;
    const restored = new CallLedger(new FileSessionStore(store.root), config);
    await assert.rejects(paidCall({ ledger: restored, adapter: { generate() { invoked = true; throw Error('NO API'); } },
      config, sessionId: f.browser.id, turnId: 'blocked', role, request }), { code: kind === 'unknown' ? 'UNSETTLED_PREVIOUS_CALL' : 'BUDGET_LIMIT' });
    assert.equal(invoked, false);
  }
});
