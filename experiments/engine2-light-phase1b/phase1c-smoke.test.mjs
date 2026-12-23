import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { scopeCases, referenceStates } from './scenarios.mjs';
import { runExperiment, replay } from './harness.mjs';
import { manifestFor, digest, verifyApproval, MODEL } from './config.mjs';
import { VERSION, classifierSchema, classifierInstructions } from '../../src/engine2-light/contract.mjs';

const scope = 'phase1c-smoke';
async function directory(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'phase1c-smoke-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true })); return dir;
}
const approvedFixture = (manifest, out) => ({ approved: true, scopeHash: digest(manifest), model: MODEL,
  maxCalls: 18, maxUsd: 1, runDirectory: out });
const json = async file => JSON.parse(await fs.readFile(file, 'utf8'));

test('smoke is exactly 18 turns; pilot/full user sequences, annotations AND references unchanged', () => {
  const cases = scopeCases(scope);
  assert.deepEqual(cases.map(s => [s.id, s.turns.length]), [['sensor-count', 8], ['budget-correction', 6], ['multi-statement', 3], ['v-clamp-single', 1]]);
  for (const id of ['sensor-count', 'multi-statement']) assert.deepEqual(cases.find(s => s.id === id).turns.map(t => t.user), scopeCases('full').find(s => s.id === id).turns.map(t => t.user));
  // Baselines captured before adding this scope. Includes all annotations, not only text/counts.
  for (const [oldScope, casesHash, refsHash] of [
    ['pilot', '7fe1124e464924fc7068b67612a9fb0e025fb634b70c8f5ae22b0507c4863287', 'e9a7720e65de27b53a0796afbb072ec499913caa476823c4f2b43b0d8498f695'],
    ['full', '84ca1d5c603de6d7596dcff2ec75c52ff80907ddac378151555de005f5d64862', '44d99b29807ef77af4a1625a5a32694f786954993d75968f6caca053fc772248'],
  ]) {
    assert.equal(digest(scopeCases(oldScope)), casesHash);
    assert.equal(digest(scopeCases(oldScope).map(referenceStates)), refsHash);
  }
  const sensor = referenceStates(cases[0]);
  assert.ok(!sensor[4].matrix.shouldBe.some(r => r.context.includes('niezmontowany')));
  assert.ok(sensor[5].matrix.asIs.some(r => r.text.includes('nie jest zmontowany')));
  const budget = referenceStates(cases[1]);
  assert.deepEqual(budget.map(r => r.matrix.shouldBe.find(x => x.text.includes('Budżet')).text), [
    ...Array(3).fill('Budżet na usprawnienie stanowiska 2500 zł.'), ...Array(3).fill('Budżet na usprawnienie stanowiska 2800 zł.'),
  ]);
  assert.ok(budget[4].matrix.shouldBe[0].context.includes('wszystkich nowych wydatków'));
  assert.ok(budget[3].reviewNotes.some(n => n.includes('N/A')));
});

test('18-turn offline service/storage run replays exactly and preserves reference semantics in authored fixture', async t => {
  const out = path.join(await directory(t), 'run');
  const result = await runExperiment({ scope, outDir: out });
  assert.equal(result.status, 'completed'); assert.equal(result.processedTurns, 18);
  assert.equal(result.plannedCalls, 18); assert.equal(result.budget.calls, 0);
  assert.deepEqual(result.admissionErrors, []);
  assert.deepEqual(await replay(out), { turns: 18, mismatches: [], incomplete: [], semanticQuality: 'not-evaluated-by-replay' });
  for (const scenario of scopeCases(scope)) for (const ref of referenceStates(scenario)) {
    const saved = await json(path.join(out, scenario.id, `${String(ref.turn).padStart(3, '0')}.json`));
    assert.equal(saved.user.text, ref.user); assert.equal(saved.attempt.version, VERSION);
    assert.equal(saved.attempt.request.messages[0].content, classifierInstructions);
    assert.deepEqual(saved.attempt.request.response_format.json_schema.schema, classifierSchema);
    const context = JSON.parse(saved.attempt.request.messages[1].content);
    assert.deepEqual(Object.keys(context).sort(), ['currentMessageId', 'messages', 'records', 'tensions']);
    assert.equal(context.messages.length, ref.turn);
    for (const [category, facts] of Object.entries(ref.matrix)) for (const fact of facts) {
      assert.ok(saved.activeMatrix[category].some(r => r.text === fact.text), `${scenario.id}/${ref.turn}: ${fact.text}`);
    }
    if (scenario.id === 'sensor-count' && ref.turn >= 5) {
      assert.equal(Object.values(saved.unresolved).flat().length, 0);
      assert.equal(Object.values(saved.activeMatrix).flat().length, Object.values(ref.matrix).flat().length);
    }
  }
  const last = await json(path.join(out, 'budget-correction', '006.json'));
  assert.ok(!Object.values(last.activeMatrix).flat().some(r => r.text.includes('2500')));
  assert.ok(last.activeMatrix.shouldBe.some(r => r.text.includes('wtorek')));
  assert.equal(last.appliedOperations.length, 0); assert.equal(last.unclassified.length, 1);
  assert.equal((await json(path.join(out, 'budget-correction', '002.json'))).appliedOperations.length, 0);
  await assert.rejects(runExperiment({ scope, outDir: out }), /EEXIST/);
});

test('CLI preflight binds current v2, all 18 references and denied budget; no key needed', async t => {
  const out = path.join(await directory(t), 'prepared');
  const env = { ...process.env }; delete env.OPENAI_API_KEY;
  const { stdout } = await promisify(execFile)(process.execPath, ['experiments/engine2-light-phase1b/cli.mjs', 'preflight', '--scope', scope, '--out', out], { env });
  assert.equal(JSON.parse(stdout).calls, 18);
  const p = await json(path.join(out, 'preflight.json'));
  assert.equal(p.manifest.phase1Version, 'engine2-light-classifier-2');
  assert.equal(p.manifest.model, MODEL); assert.equal(p.manifest.maxCalls, 18);
  assert.equal(p.scopeHash, digest(await manifestFor(scope)));
  assert.equal(p.manifest.promptHash, digest(classifierInstructions));
  assert.equal(p.manifest.schemaHash, digest(classifierSchema));
  assert.equal(p.rows.length, 18); assert.ok(p.estimatedUsd > 0);
  const refs = await json(path.join(out, 'references.json'));
  assert.equal(Object.values(refs).flat().length, 18);
  assert.deepEqual(refs, Object.fromEntries(scopeCases(scope).map(s => [s.id, referenceStates(s)])));
  const a = await json(path.join(out, 'approval.NOT-APPROVED.json'));
  assert.equal(a.approved, false); assert.equal(a.maxUsd, null); assert.equal(a.runDirectory, null);
  assert.equal(a.maxCalls, 18); assert.equal(a.scopeHash, p.scopeHash);
  assert.throws(() => verifyApproval(a, p.manifest), /APPROVAL/);
});

test('old Phase1B approval and approval for current pilot cannot authorize smoke, even with edited call count', async t => {
  const out = path.join(await directory(t), 'never-created'), manifest = await manifestFor(scope);
  let calls = 0;
  for (const oldHash of ['6db53ffa8dd95538fb729332cfc792bdb3b1744ed4376ac3facc754404ab9e01', digest(await manifestFor('pilot'))]) {
    const approval = { ...approvedFixture(manifest, out), scopeHash: oldHash };
    await assert.rejects(runExperiment({ scope, mode: 'live', outDir: out, apiKey: 'test-only', approval,
      fetchImpl: () => { calls++; assert.fail('no network'); } }), /APPROVAL/);
  }
  const current = approvedFixture(manifest, out);
  verifyApproval(current, manifest, out);
  assert.throws(() => verifyApproval({ ...current, maxCalls: 45 }, manifest, out), /APPROVAL/);
  assert.throws(() => verifyApproval(current, manifest, out + '-another'), /APPROVAL/);
  assert.equal(calls, 0); await assert.rejects(fs.access(out), /ENOENT/);
});

// Stubbed fetch exercises the real adapter; it never opens a network connection.
function apiResponse() {
  return { ok: true, status: 200, headers: new Headers({ 'x-request-id': 'fixture' }), async json() {
    return { model: MODEL, usage: { prompt_tokens: 100, completion_tokens: 10 },
      choices: [{ finish_reason: 'stop', message: { content: '{"items":[],"tensions":[]}' } }] };
  } };
}
test('live-shaped smoke uses exactly 18 fetches with raw/before/after/cost/time artifacts and no retry', async t => {
  const out = path.join(await directory(t), 'stub-live'), manifest = await manifestFor(scope);
  let calls = 0;
  const result = await runExperiment({ scope, mode: 'live', outDir: out, apiKey: 'stub-secret', approval: approvedFixture(manifest, out),
    fetchImpl: async (_, opts) => { calls++; const body = JSON.parse(opts.body);
      assert.equal(body.model, MODEL); assert.deepEqual(body.response_format.json_schema.schema, classifierSchema);
      return apiResponse();
    } });
  assert.equal(calls, 18); assert.equal(result.providerSuccesses, 18); assert.equal(result.status, 'completed');
  assert.ok(result.knownCostUsd > 0); assert.equal(result.latencyMs.length, 18);
  for (const s of scopeCases(scope)) for (let turn = 1; turn <= s.turns.length; turn++) {
    const base = path.join(out, s.id, String(turn).padStart(3, '0'));
    const saved = await json(base + '.json');
    assert.equal(saved.raw, '{"items":[],"tensions":[]}'); assert.ok(Array.isArray(saved.appliedOperations));
    assert.equal(saved.transport.sent, true); assert.ok(saved.transport.billed.usd > 0);
    assert.equal(typeof saved.transport.elapsedMs, 'number');
    assert.ok(!JSON.stringify(saved).includes('stub-secret'));
    for (const suffix of ['.before.json', '.after.json', '.transport.json']) await fs.access(base + suffix);
  }
  assert.deepEqual((await replay(out)).mismatches, []);
});

test('first transport failure stops smoke including subsequent scenarios; no fallback or retry', async t => {
  const out = path.join(await directory(t), 'stub-failure'), manifest = await manifestFor(scope);
  let calls = 0;
  const result = await runExperiment({ scope, mode: 'live', outDir: out, apiKey: 'stub-only', approval: approvedFixture(manifest, out),
    fetchImpl: async () => { calls++; if (calls === 4) throw Error('simulated network failure'); return apiResponse(); } });
  assert.equal(calls, 4); assert.equal(result.status, 'stopped'); assert.equal(result.stopReason, 'NETWORK_ERROR');
  assert.equal(result.processedTurns, 4); assert.equal(result.unprocessedTurns, 14); assert.equal(result.cases.length, 1);
  assert.deepEqual((await replay(out)).mismatches, []);
});
