import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { run } from './runner.mjs';
import { replay } from './replay.mjs';
import { choose, materials, POLICY } from './tester.mjs';
import { preflight, prepare, template, checkApproval, verify, readJson, digest, ROOT } from './config.mjs';
import { configuration } from '../engine2-light-natural-e2e/config.mjs';
import { CallLedger, paidCall } from '../engine2-light-phase2b/transport.mjs';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';

const add = text => ({ kind: 'add', category: 'asIs', text, context: 'Fixture: exact user text.' });
const problem = (c, ready = false) => ({ ...(c.problems.length ? { op: 'update', targetId: c.problems[0].id } : { op: 'add' }),
  kind: 'problem', description: 'Wiarygodność pomiaru', sourceMessageIds: [c.currentMessageId],
  readiness: ready ? 'ready' : 'needs_exploration', missing: ready ? [] : ['Potrzebne obserwacje'], rationale: 'Kontrolowana odpowiedź offline.' });
const replies = ['Czy cała siła przechodzi przez czujniki?', 'Czy wykonano obrót obejmy?', 'Czy efekt zerowania zależy od średnicy?'];
function provider(handler) {
  const seen = []; let fac = 0;
  return { seen, async generate(body, options) {
    const c = JSON.parse(options.request.messages[1].content); seen.push({ body, ...options, c });
    if (options.role === 'facilitator') fac++;
    const result = handler ? await handler(options.role, c, fac) : options.role === 'classifier'
      ? { items: [add(c.messages.at(-1).text)], tensions: [] }
      : { reply: replies[fac - 1] ?? 'Możemy zaplanować kolejne działania.', changes: [problem(c, fac === 4)], question: null };
    return { model: body.model, content: JSON.stringify(result) };
  } };
}
async function temp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'auto-runner-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true })); return dir;
}
async function files(root) {
  const result = {};
  async function visit(dir) { for (const f of await fs.readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, f.name); if (f.isDirectory()) await visit(file);
    else result[path.relative(root, file)] = digest(await fs.readFile(file, 'utf8'));
  } }
  await visit(root); return result;
}
// A test-level network tripwire: mock-only code must not call fetch, even with an env key.
const fetchBefore = globalThis.fetch;
test.before(() => { globalThis.fetch = async () => { throw new Error('NETWORK_FORBIDDEN_IN_TEST'); }; });
test.after(() => { globalThis.fetch = fetchBefore; });

test('four-turn question-led pipeline, ready stop, raw/report/replay, no future guide in requests', async t => {
  const root = path.join(await temp(t), 'run'), adapter = provider();
  const result = await run({ root, adapter });
  assert.equal(result.stop.reason, 'MODEL_READY'); assert.equal(result.rows.length, 4); assert.equal(adapter.seen.length, 8);
  assert.deepEqual(adapter.seen.map(x => x.body.model), Array.from({ length: 4 }, () => ['gpt-6-luna', 'gpt-5.4-mini']).flat());
  assert.equal(result.rows[0].user, (await materials()).first);
  assert.deepEqual(result.rows.map(x => x.tester.decision.factIds), [[], ['load-path'], ['rotation'], ['diameter']]);
  for (const call of adapter.seen) assert.ok(!JSON.stringify(call.body).includes('TESTER-GUIDE'));
  assert.ok(!JSON.stringify(adapter.seen.slice(0, 2)).includes('Fuji'));
  assert.ok(!JSON.stringify(adapter.seen.slice(0, 2)).includes('240°'));
  assert.ok(!JSON.stringify(adapter.seen.slice(0, 6)).includes('90 mm'));
  assert.ok(JSON.stringify(adapter.seen[6].body).includes('90 mm'));
  assert.equal(result.qualitative.solJustified, null); assert.equal(result.qualitative.reviewer, null);
  assert.equal(result.qualitative.firstSufficientFactsTurn, null); assert.equal(result.measured.firstModelReadyTurn, 4);
  const before = await files(root); const checked = await replay(root);
  assert.equal(checked.complete, true); assert.equal(checked.testerVerified, 4);
  assert.deepEqual(await files(root), before); assert.equal((await fs.readdir(path.join(root, 'wire'))).length, 0);
  await assert.rejects(run({ root, adapter }), { code: 'EEXIST' }); assert.equal(adapter.seen.length, 8);
});
test('different Mini questions select different facts; unknown data not invented; prose ignored', async () => {
  const m = await materials(), first = choose(m, []);
  assert.deepEqual(choose(m, [first], replies[0]).factIds, ['load-path']);
  assert.deepEqual(choose(m, [first], replies[1]).factIds, ['rotation']);
  const u = choose(m, [first], 'Jaki jest moment dokręcania w Nm?');
  assert.equal(u.reason, 'NO_KNOWN_ANSWER'); assert.deepEqual(u.factIds, []); assert.ok(!/\d/.test(u.text));
  assert.deepEqual(choose(m, [first], 'Ile Nm wynosi moment obrotowy?').factIds, []);
  const mixed = choose(m, [first], 'Czy wykonano obrót obejmy? Jaki jest moment w Nm?');
  assert.deepEqual(mixed.factIds, ['rotation']); assert.equal(mixed.unknown.length, 1);
  assert.ok(mixed.text.includes('Nie mam dodatkowych danych'));
  assert.deepEqual(choose(m, [first], 'Rozważmy obrót obejmy. Jaki jest moment w Nm?').factIds, []);
  assert.equal(choose(m, [first], 'Dziękuję.').reason, 'QUEUED_GUIDE_FACT');
});
test('all routed facts are exact sourced guide excerpts, bounded disclosure, stops on tester decisions', async () => {
  const m = await materials(), first = choose(m, []);
  const prompts = [replies[0], 'Jakie były wyniki Fuji?', 'Czy skaner zmienia kolor papieru?',
    'Czy uszczelka była nowa w każdej próbie?', replies[1], replies[2], 'Czy czujniki przesunięto na zewnątrz?'];
  for (const [i, prompt] of prompts.entries()) assert.ok(choose(m, [first], prompt).factIds.includes(m.facts[i].id));
  const many = choose(m, [first], prompts.join(' ')); assert.equal(many.factIds.length, 2); assert.ok(many.deferredFactIds.length);
  const u = choose(m, [first], 'Jaka temperatura?');
  assert.equal(choose(m, [first, u, u], 'Jaka wilgotność?').reason, 'TESTER_UNKNOWN_LIMIT');
  const r = choose(m, [first], replies[0]);
  assert.equal(choose(m, [first, r, r], replies[0]).reason, 'TESTER_REPETITION_LIMIT');
  assert.equal(choose(m, Array(12).fill(first), replies[0]).reason, 'TURN_LIMIT');
});
test('runner stops at first ready even with a question; no fabricated plan', async t => {
  const adapter = provider((role, c) => role === 'classifier' ? { items: [], tensions: [] }
    : { reply: replies[1], changes: [problem(c, true)], question: null });
  const r = await run({ root: path.join(await temp(t), 'run'), adapter });
  assert.equal(r.stop.reason, 'MODEL_READY'); assert.equal(adapter.seen.length, 2);
});
test('no known answer / repeated questions end tester run without forced readiness', async t => {
  const adapter = provider((role, c) => role === 'classifier' ? { items: [], tensions: [] }
    : { reply: 'Jaki jest moment w Nm?', changes: c.problems.length ? [] : [problem(c)], question: null });
  const r = await run({ root: path.join(await temp(t), 'run'), adapter });
  assert.equal(r.stop.reason, 'TESTER_UNKNOWN_LIMIT'); assert.equal(r.rows.length, 3);
  assert.equal(r.measured.firstModelReadyTurn, null); assert.equal(r.measured.exactRepeatedQuestionCount, 2);
});
test('invalid classifier UUID is preserved and stops before Mini', async t => {
  const adapter = provider(() => ({ items: [add('Fakt'), { kind: 'withdraw', targetId: 'bad-uuid', reason: 'fixture' }], tensions: [] }));
  const r = await run({ root: path.join(await temp(t), 'run'), adapter });
  assert.equal(adapter.seen.length, 1); assert.equal(r.stop.reason, 'E2E_UNRELIABLE_STOP');
  assert.ok(r.rows[0].classifier.diagnostics.rejected.length); assert.equal(r.rows[0].reply, null);
  assert.equal(r.replay.complete, true);
});
test('invalid user source rejects problem update even when reply sounds successful', async t => {
  const adapter = provider((role, c) => role === 'classifier' ? { items: [], tensions: [] }
    : { reply: 'Zapisałem zmianę. Czy wykonano obrót obejmy?', changes: [{ ...problem(c), sourceMessageIds: ['bad-uuid'] }], question: null });
  const r = await run({ root: path.join(await temp(t), 'run'), adapter });
  assert.equal(adapter.seen.length, 2); assert.equal(r.stop.reason, 'E2E_UNRELIABLE_STOP');
  assert.equal(r.rows[0].facilitator.rejected[0].code, 'INVALID_USER_SOURCE'); assert.equal(r.rows[0].problems.length, 0);
});
test('transport fails closed with no retry, preserves message and safe error', async t => {
  const adapter = provider(() => { throw new Error('SECRET_TEST_VALUE'); });
  const r = await run({ root: path.join(await temp(t), 'run'), adapter });
  assert.equal(adapter.seen.length, 1); assert.equal(r.stop.reason, 'E2E_UNRELIABLE_STOP');
  assert.equal(r.rows[0].calls[0].error, 'TRANSPORT_ERROR'); assert.equal(r.history.length, 1);
  assert.ok(!JSON.stringify(r).includes('SECRET_TEST_VALUE'));
});
test('budget and unknown-usage error codes stop the orchestrator, never trigger another role or turn', async t => {
  for (const code of ['BUDGET_LIMIT', 'USAGE_UNKNOWN', 'TIMEOUT']) {
    const adapter = provider(() => { throw Object.assign(new Error(code), { code }); });
    const r = await run({ root: path.join(await temp(t), 'run'), adapter });
    assert.equal(adapter.seen.length, 1); assert.equal(r.stop.reason, 'E2E_UNRELIABLE_STOP');
    assert.equal(r.rows[0].calls[0].error, code); assert.equal(r.rows[0].turn.facilitatorStatus, 'skipped');
  }
});
test('existing ledger blocks total/role/call limits before mocked POST; unknown usage blocks next reservation', async t => {
  const fixture = await run({ root: path.join(await temp(t), 'fixture'), adapter: provider() });
  const request = fixture.rows[0].calls[0].request;
  for (const field of ['totalUsd', 'sessionUsd', 'classifierUsd', 'totalCalls', 'sessionCalls']) {
    const cfg = configuration('live'); cfg.limits[field] = field.endsWith('Calls') ? 0 : .00000001;
    const ledger = new CallLedger(new FileSessionStore(path.join(await temp(t), 'ledger')), cfg); let posts = 0;
    await assert.rejects(paidCall({ ledger, adapter: { generate: async () => { posts++; } }, config: cfg,
      sessionId: 's', turnId: 't', role: 'classifier', request }), { code: 'BUDGET_LIMIT' }); assert.equal(posts, 0);
  }
  const cfg = configuration('live'), ledger = new CallLedger(new FileSessionStore(path.join(await temp(t), 'ledger')), cfg); let calls = 0;
  const adapter = { generate: async body => { calls++; return { model: body.model, content: '{}', usage: null }; } };
  await assert.rejects(paidCall({ ledger, adapter, config: cfg, sessionId: 's', turnId: 'u1', role: 'classifier', request }), { code: 'USAGE_UNKNOWN' });
  await assert.rejects(paidCall({ ledger, adapter, config: cfg, sessionId: 's', turnId: 'u2', role: 'classifier', request }), { code: 'UNSETTLED_PREVIOUS_CALL' });
  assert.equal(calls, 1); assert.equal((await ledger.all())[0].status, 'unknown'); assert.ok((await ledger.all())[0].reservationUsd > 0);
});
test('preflight and false template; old/missing approval, changed scope and mode rejected before creation', async t => {
  const dir = await temp(t), root = path.join(dir, 'live'), prepared = path.join(dir, 'prepared');
  const spec = await prepare(root, prepared), a = await readJson(path.join(prepared, 'approval.NOT-APPROVED.json'));
  assert.equal(a.approved, false); assert.equal(a.maxUsd, 1.08); assert.equal(a.maxCalls, 24);
  assert.ok(Math.abs(spec.reservationSumUsd - 1.075008) < 1e-12);
  assert.throws(() => checkApproval(undefined, spec), /APPROVAL/); assert.throws(() => checkApproval(a, spec), /APPROVAL/);
  const inMemoryApproval = { ...template(spec), approved: true }; checkApproval(inMemoryApproval, spec); // Never written.
  for (const change of [{ scopeHash: 'old' }, { dataRoot: root + '2' }, { maxUsd: 10 }, { maxCalls: 25 }, { maxTurns: 13 }])
    assert.throws(() => checkApproval({ ...inMemoryApproval, ...change }, spec), /APPROVAL/);
  await assert.rejects(run({ root, mode: 'live', spec, approval: a }), /APPROVAL/);
  await assert.rejects(run({ root, mode: 'live', spec, approval: inMemoryApproval, adapter: provider() }), /LIVE_OVERRIDE_FORBIDDEN/);
  await assert.rejects(fs.stat(root), { code: 'ENOENT' });
  const altered = structuredClone(spec); altered.manifest.tester.policy.maxTurns = 13;
  await assert.rejects(verify(altered), /SCOPE_CHANGED/);
  assert.notEqual(spec.scopeHash, (await preflight(root + '2')).scopeHash);
  await assert.rejects(prepare(root, prepared), { code: 'EEXIST' });
});
test('replay detects tester decisions and history tampering; never modifies artifacts', async t => {
  const root = path.join(await temp(t), 'run'); await run({ root, adapter: provider() });
  const file = path.join(root, 'tester', '002.json'), entry = await readJson(file);
  entry.decision.factIds = ['diameter']; await fs.writeFile(file, JSON.stringify(entry));
  const before = await files(root); await assert.rejects(replay(root)); assert.deepEqual(await files(root), before);
});
test('runner detects loss of continuity before another call', async t => {
  const root = path.join(await temp(t), 'run'); let n = 0;
  const adapter = provider(async (role, c, fac) => {
    if (role === 'classifier') return { items: [], tensions: [] };
    if (++n === 2) {
      // Deliberately damage an older snapshot in a private fixture only.
      const dirs = await fs.readdir(path.join(root, 'turns'));
      for (const dir of dirs) {
        const file = path.join(root, 'turns', dir, 'after.json');
        try { const s = await readJson(file); s.messages[0].text = 'tampered'; await fs.writeFile(file, JSON.stringify(s)); }
        catch (e) { if (e.code !== 'ENOENT') throw e; }
      }
    }
    return { reply: replies[fac - 1], changes: c.problems.length ? [] : [problem(c)], question: null };
  });
  const r = await run({ root, adapter }); assert.equal(adapter.seen.length, 4);
  assert.equal(r.stop.reason, 'CONTINUITY_FAILED'); assert.equal(r.replay.complete, false);
});
test('noninteractive CLI mock starts, reports, replays and refuses reuse without stdin or API', async t => {
  const root = path.join(await temp(t), 'run');
  const execute = args => spawnSync(process.execPath, [path.join(ROOT, 'cli.mjs'), ...args],
    { encoding: 'utf8', env: { ...process.env, OPENAI_API_KEY: '' }, timeout: 20000 });
  const first = execute(['auto-test', '--mode', 'mock', '--run', root]); assert.equal(first.status, 0, first.stderr);
  assert.ok(first.stdout.includes('START auto-test')); assert.ok(first.stdout.includes('TESTER_UNKNOWN_LIMIT'));
  assert.equal(execute(['replay', '--run', root]).status, 0);
  const before = await files(root); const again = execute(['auto-test', '--mode', 'mock', '--run', root]);
  assert.equal(again.status, 1); assert.ok(again.stderr.includes('EEXIST')); assert.deepEqual(await files(root), before);
});
test('cancellation stops between turns and still writes report without another provider call', async t => {
  const abort = new AbortController(), adapter = provider();
  const r = await run({ root: path.join(await temp(t), 'run'), adapter, signal: abort.signal, onProgress: () => abort.abort() });
  assert.equal(r.stop.reason, 'RUN_CANCELLED'); assert.equal(adapter.seen.length, 2); assert.equal(r.replay.complete, true);
});
test('recorded auto-first turn 2 now continues with a sourced queued fact, without inventing a question', async () => {
  const fixture = await readJson(path.join(ROOT, 'fixtures/no-explicit-question.json')), m = await materials();
  assert.equal(fixture.originalStop, 'TESTER_NO_EXPLICIT_QUESTION'); assert.equal(fixture.previous.length, 2);
  const next = choose(m, fixture.previous, fixture.reply, fixture.ready);
  assert.equal(next.action, 'send'); assert.equal(next.reason, 'QUEUED_GUIDE_FACT');
  assert.equal(next.facilitatorObservation.explicitQuestionDetected, false); assert.equal(next.facilitatorObservation.quality, 'not_scored');
  assert.deepEqual(next.questions, []); assert.deepEqual(next.matches, []);
  assert.deepEqual(next.factIds, ['load-path']); assert.equal(next.text, m.facts[0].text);
  assert.equal(next.queue.source, m.facts[0].source); assert.equal(next.queue.line, m.facts[0].line);
  assert.deepEqual(next.queue.remainingBefore, POLICY.factQueue);
  assert.deepEqual(next.queue.remainingAfter, POLICY.factQueue.slice(1));
});
test('fact queue is deterministic, skips facts already disclosed through questions, and ends without repetition', async () => {
  const m = await materials(), previous = [choose(m, [])];
  previous.push(choose(m, previous, replies[1])); // rotation disclosed before queue begins
  const queued = [];
  while (true) {
    const next = choose(m, previous, 'Warto zweryfikować stanowisko.');
    if (next.action === 'stop') { assert.equal(next.reason, 'TESTER_FACT_QUEUE_EXHAUSTED'); assert.deepEqual(next.queue.remainingBefore, []); break; }
    assert.equal(next.reason, 'QUEUED_GUIDE_FACT'); assert.equal(next.factIds.length, 1);
    const fact = m.facts.find(f => f.id === next.factIds[0]); assert.equal(next.text, fact.text);
    assert.ok(!previous.some(d => d.factIds.includes(fact.id))); queued.push(fact.id); previous.push(next);
  }
  assert.deepEqual(queued, POLICY.factQueue.filter(id => id !== 'rotation'));
  assert.equal(choose(m, previous, 'Bez pytania.', true).reason, 'MODEL_READY');
  assert.equal(choose(m, Array(12).fill(previous[0]), 'Bez pytania.').reason, 'TURN_LIMIT');
  const truncated = { ...m, facts: m.facts.slice(1) };
  assert.throws(() => choose(truncated, [previous[0]], 'Bez pytania.'), { code: 'TESTER_SOURCE_MISMATCH' });
});
test('actual first two Mini replies lead to turn 3; quality detection and tester continuation remain separate', async t => {
  const fixture = await readJson(path.join(ROOT, 'fixtures/no-explicit-question.json'));
  const adapter = provider((role, c, fac) => role === 'classifier' ? { items: [], tensions: [] }
    : { reply: fac === 1 ? fixture.previous[1].reply : fixture.reply,
      changes: fac === 1 || fac === 3 ? [problem(c, fac === 3)] : [], question: null });
  const r = await run({ root: path.join(await temp(t), 'run'), adapter });
  assert.equal(r.rows.length, 3); assert.equal(adapter.seen.length, 6); assert.equal(r.stop.reason, 'MODEL_READY');
  assert.equal(r.rows[1].user, fixture.previous[1].text); assert.equal(r.rows[2].user, (await materials()).facts[0].text);
  assert.equal(r.rows[1].facilitatorObservation.explicitQuestionDetected, false);
  assert.equal(r.rows[1].facilitatorObservation.quality, 'requires_review');
  assert.equal(r.rows[1].testerContinuation.reason, 'QUEUED_GUIDE_FACT');
  assert.equal(r.rows[2].testerContinuation.reason, 'MODEL_READY');
  assert.deepEqual(r.measured.turnsWithoutDetectedQuestion, [2, 3]);
  assert.equal(r.measured.queuedFactContinuations.length, 1); assert.equal(r.measured.queuedFactContinuations[0].afterTurn, 2);
  assert.equal(r.qualitative.questionQuality, null); assert.equal(r.qualitative.reviewer, null);
  assert.equal(r.replay.complete, true); assert.equal(r.replay.testerVerified, 3);
});
test('no-question conversation consumes queue once then stops; replay and future fact isolation remain intact', async t => {
  const adapter = provider((role, c) => role === 'classifier' ? { items: [add(c.messages.at(-1).text)], tensions: [] }
    : { reply: 'Warto kontynuować analizę.', changes: c.problems.length ? [] : [problem(c)], question: null });
  const root = path.join(await temp(t), 'run'), r = await run({ root, adapter });
  assert.equal(r.stop.reason, 'TESTER_FACT_QUEUE_EXHAUSTED'); assert.equal(r.rows.length, 8); assert.equal(adapter.seen.length, 16);
  assert.deepEqual(r.rows.slice(1).flatMap(row => row.tester.decision.factIds), POLICY.factQueue);
  assert.equal(r.measured.queuedFactContinuations.length, 7); assert.equal(r.measured.firstModelReadyTurn, null);
  assert.ok(!JSON.stringify(adapter.seen.slice(0, 4)).includes('Fuji'));
  assert.ok(JSON.stringify(adapter.seen[4].body).includes('Fuji'));
  assert.ok(!JSON.stringify(adapter.seen.slice(0, 10)).includes('240°'));
  assert.ok(JSON.stringify(adapter.seen[10].body).includes('240°'));
  const before = await files(root); assert.equal((await replay(root)).complete, true); assert.deepEqual(await files(root), before);
  assert.deepEqual((await readJson(path.join(root, 'configuration.json'))), configuration('mock'));
});
test('queued facts cannot bypass failed admission or readiness stop', async t => {
  for (const invalid of [false, true]) {
    const adapter = provider((role, c) => role === 'classifier' ? { items: [], tensions: [] }
      : { reply: 'Warto sprawdzić pomiar.', changes: [{ ...problem(c, true),
        sourceMessageIds: [invalid ? 'bad-uuid' : c.currentMessageId] }], question: null });
    const r = await run({ root: path.join(await temp(t), 'run'), adapter });
    assert.equal(r.rows.length, 1); assert.equal(adapter.seen.length, 2);
    assert.equal(r.stop.reason, invalid ? 'E2E_UNRELIABLE_STOP' : 'MODEL_READY');
    assert.equal(r.measured.queuedFactContinuations.length, 0);
  }
});
