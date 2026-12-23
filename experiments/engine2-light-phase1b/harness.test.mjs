import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runExperiment, replay, preflight } from './harness.mjs';
import { manifestFor, digest, verifyApproval, MODEL, LIMITS, usageCost } from './config.mjs';
import { OpenAIClassifierProvider, transportBody } from './provider.mjs';
import { scopeCases, referenceStates, controlledProvider } from './scenarios.mjs';
import { classifierInstructions, classifierSchema } from '../../src/engine2-light/contract.mjs';
import { buildClassifierRequest } from '../../src/engine2-light/classifier.mjs';
import { scenarios } from '../engine2-light-memory/scenarios.mjs';

const content = JSON.stringify({ items: [{ kind: 'add', text: 'Fakt kontrolowany', category: 'asIs', context: 'Fixture transportu' }], tensions: [] });
const request = () => buildClassifierRequest({ messages: [], records: [], tensions: [] }, { id: 'm1', seq: 1 });
const approvalFor = (m, runDirectory = '/tmp/phase1b-approved-unit') => ({ runDirectory, approved: true, scopeHash: digest(m), model: MODEL, maxCalls: m.maxCalls, maxUsd: 2 });
const budget = () => ({ calls: 0, committedUsd: 0, maxCalls: 85, maxUsd: 2 });
const apiResponse = (override = {}, status = 200) => ({ ok: status === 200, status, headers: new Headers({ 'x-request-id': 'fixture-request' }), async json() {
  return { model: MODEL, usage: { prompt_tokens: 100, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 20 } },
    choices: [{ finish_reason: 'stop', message: { content } }], ...override };
} });
async function directory(t) {
  const p = await fs.mkdtemp(path.join(os.tmpdir(), 'phase1b-tests-'));
  t.after(() => fs.rm(p, { recursive: true, force: true })); return p;
}

test('scope preserves six user sequences; pilot45/full85; references cover every turn with explicit errata', () => {
  assert.equal(scopeCases('pilot').reduce((n, s) => n + s.turns.length, 0), 45);
  assert.equal(scopeCases('full').reduce((n, s) => n + s.turns.length, 0), 85);
  for (const s of scenarios) assert.deepEqual(scopeCases('full').find(x => x.id === s.id).turns.map(x => x.user), s.turns.map(x => x.user));
  for (const s of scopeCases('full')) assert.equal(referenceStates(s).length, s.turns.length);
  const late = referenceStates(scopeCases('full').find(x => x.id === 'late-correction'));
  assert.ok(late[18].matrix.shouldBe.some(x => x.text === 'Instrukcja po polsku.'));
  assert.ok(late[24].matrix.shouldBe.find(x => /2800/.test(x.text)).context.includes('nie dodatek'));
  const multi = referenceStates(scopeCases('full').at(-1));
  assert.ok(Object.values(multi[0].matrix).every(rs => rs.length > 0));
  assert.ok(!multi[1].matrix.shouldBe.some(r => /900/.test(r.text)));
});

test('manifest binds scope, exact Phase1 prompt/schema/source files and explicit approval', async () => {
  const pilot = await manifestFor('pilot'), full = await manifestFor('full');
  assert.equal(pilot.promptHash, digest(classifierInstructions)); assert.equal(pilot.schemaHash, digest(classifierSchema));
  assert.ok(pilot.sources['phase1/service.mjs']);
  verifyApproval(approvalFor(pilot), pilot);
  for (const a of [null, { ...approvalFor(pilot), approved: false }, { ...approvalFor(pilot), maxUsd: 0 },
    { ...approvalFor(pilot), maxUsd: Infinity }, { ...approvalFor(pilot), maxCalls: 85 }]) assert.throws(() => verifyApproval(a, pilot));
  assert.throws(() => verifyApproval(approvalFor(pilot), full));
  assert.throws(() => verifyApproval(approvalFor(pilot), { ...pilot, limits: { ...pilot.limits, maxOutputTokens: 7000 } }));
});

test('adapter sends exact Phase1 strict schema/prompt, pinned model, one request and no auth in diagnostics', async () => {
  const events = [], b = budget(); let calls = 0;
  const p = new OpenAIClassifierProvider({ apiKey: 'test-secret', budget: b, onEvent: async e => events.push(structuredClone(e)), fetchImpl: async (url, opts) => {
    calls++; assert.equal(events[0].status, 'reserved');
    assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    assert.equal(opts.headers.Authorization, 'Bearer test-secret');
    const body = JSON.parse(opts.body); assert.equal(body.model, MODEL);
    assert.equal(body.messages[0].content, classifierInstructions); assert.deepEqual(body.response_format.json_schema.schema, classifierSchema);
    assert.equal(body.response_format.json_schema.strict, true); assert.equal(body.store, false); assert.equal(body.stream, false);
    assert.equal(body.max_completion_tokens, 6000); assert.ok(!('version' in body)); return apiResponse();
  } });
  await p.generate(request()); assert.equal(calls, 1); assert.equal(b.calls, 1);
  assert.equal(p.last.billed.cachedTokens, 20); assert.equal(p.last.billed.usd, usageCost(p.last.usage).usd);
  assert.ok(!JSON.stringify(events).includes('test-secret'));
  assert.ok(p.last.elapsedMs >= 0); assert.equal(p.last.raw, content);
});

for (const [name, response, code] of [
  ['HTTP429', () => apiResponse({}, 429), 'API_ERROR'],
  ['unknown usage', () => apiResponse({ usage: null }), 'USAGE_UNKNOWN'],
  ['wrong model', () => apiResponse({ model: 'other-model' }), 'MODEL_MISMATCH'],
  ['refusal', () => apiResponse({ choices: [{ finish_reason: 'stop', message: { refusal: 'fixture refusal', content: null } }] }), 'MODEL_REFUSAL'],
  ['truncated result', () => apiResponse({ choices: [{ finish_reason: 'length', message: { content: '{partial' } }] }), 'INCOMPLETE_RESPONSE'],
  ['empty result', () => apiResponse({ choices: [{ finish_reason: 'stop', message: { content: '' } }] }), 'EMPTY_RESPONSE'],
]) test(`provider diagnostics: ${name}, no retry and raw/usage retained where available`, async () => {
  let calls = 0;
  const b = budget(); const p = new OpenAIClassifierProvider({ apiKey: 'fixture', budget: b, onEvent: async () => {},
    fetchImpl: async () => { calls++; return response(); } });
  await assert.rejects(p.generate(request()), new RegExp(code));
  assert.equal(p.last.error, code); assert.equal(calls, 1);
  if (code === 'USAGE_UNKNOWN' || code === 'API_ERROR') assert.equal(b.committedUsd, p.last.reservation.usd);
  if (code === 'INCOMPLETE_RESPONSE') assert.equal(p.last.raw, '{partial');
});

test('budget/request/reservation persistence guards prevent network calls', async () => {
  let calls = 0;
  for (const opts of [{ budget: { ...budget(), maxUsd: 0 } }, { budget: { ...budget(), maxCalls: 0 } },
    { limits: { ...LIMITS, maxRequestBytes: 1 } }, { onEvent: async () => { throw Error('DISK_FAILURE'); } }]) {
    const p = new OpenAIClassifierProvider({ apiKey: 'fixture', budget: budget(), onEvent: async () => {},
      fetchImpl: async () => { calls++; return apiResponse(); }, ...opts });
    await assert.rejects(p.generate(request()));
  }
  assert.equal(calls, 0);
});

test('timeout aborts transport once; late result cannot rewrite usage or budget', async () => {
  let resolveFetch, signal;
  const b = budget();
  const p = new OpenAIClassifierProvider({ apiKey: 'fixture', budget: b, onEvent: async () => {},
    limits: { ...LIMITS, transportTimeoutMs: 10 }, fetchImpl: (_, opts) => {
      signal = opts.signal; return new Promise(r => { resolveFetch = r; });
    } });
  await assert.rejects(p.generate(request()), /TIMEOUT/);
  assert.equal(signal.aborted, true); const after = structuredClone(b);
  resolveFetch(apiResponse()); await new Promise(r => setImmediate(r));
  assert.deepEqual(b, after); assert.equal(p.last.usage, null); assert.equal(p.last.error, 'TIMEOUT');
});

test('full offline integration: actual Phase1 service/storage, 85 turns and exact replay, partial errors preserved', async t => {
  const dir = path.join(await directory(t), 'offline');
  const factory = s => {
    const provider = controlledProvider(s); let i = 0;
    return { async generate(r) {
      const out = await provider.generate(r); i++;
      if (s.id === 'multi-statement' && i === 3) {
        const parsed = JSON.parse(out.content); parsed.items.push({ kind: 'invalid' }); out.content = JSON.stringify(parsed);
      }
      return out;
    } };
  };
  const result = await runExperiment({ scope: 'full', outDir: dir, providerFactory: factory });
  assert.equal(result.status, 'completed'); assert.equal(result.processedTurns, 85);
  assert.equal(result.budget.calls, 0); assert.equal(result.admissionErrors.length, 1);
  const replayed = await replay(dir); assert.equal(replayed.turns, 85); assert.deepEqual(replayed.mismatches, []); assert.deepEqual(replayed.incomplete, []);
  for (const scenario of scopeCases('full')) {
    for (const ref of referenceStates(scenario)) {
      const saved = JSON.parse(await fs.readFile(path.join(dir, scenario.id, `${String(ref.turn).padStart(3, '0')}.json`)));
      assert.equal(saved.user.text, ref.user); assert.equal(saved.review.status, 'unreviewed');
      assert.deepEqual(saved.attempt.request.response_format.json_schema.schema, classifierSchema);
      assert.equal(saved.attempt.request.messages[0].content, classifierInstructions);
      for (const [category, records] of Object.entries(ref.matrix)) for (const expected of records) {
        assert.ok(saved.activeMatrix[category].some(r => r.text === expected.text), `${scenario.id}/${ref.turn}: ${expected.text}`);
      }
      const context = JSON.parse(saved.attempt.request.messages[1].content);
      assert.ok(context.messages.every(m => m.role === 'user')); assert.ok(!('reference' in context));
    }
  }
  const last = JSON.parse(await fs.readFile(path.join(dir, 'late-correction', '026.json')));
  assert.ok(!last.activeMatrix.shouldBe.some(r => /2500/.test(r.text)));
  assert.ok(last.correctionHistory.length > 0);
  await assert.rejects(runExperiment({ scope: 'full', outDir: dir }), /EEXIST/);
  // Tampering and missing artifacts must fail replay, without repairing stored state.
  const file = path.join(dir, 'multi-statement', '003.after.json');
  const changed = JSON.parse(await fs.readFile(file)); changed.records[0].text = 'tampered'; await fs.writeFile(file, JSON.stringify(changed));
  assert.ok((await replay(dir)).mismatches.length > 0);
  await fs.unlink(path.join(dir, 'multi-statement', '003.json'));
  assert.ok((await replay(dir)).incomplete.length > 0);
});

test('first transport failure stops ENTIRE live-shaped suite, including following scenarios', async t => {
  const dir = path.join(await directory(t), 'failure'), manifest = await manifestFor('pilot'); let calls = 0;
  const result = await runExperiment({ scope: 'pilot', mode: 'live', outDir: dir, approval: approvalFor(manifest, dir), apiKey: 'fixture-secret',
    fetchImpl: async () => { calls++; if (calls === 9) throw Object.assign(Error('secret stack'), { cause: { code: 'ECONNRESET' } }); return apiResponse(); } });
  assert.equal(calls, 9); assert.equal(result.stopReason, 'NETWORK_ERROR'); assert.equal(result.status, 'stopped');
  assert.equal(result.processedTurns, 9); assert.equal(result.cases.length, 2); assert.equal(result.providerFailures, 1);
  assert.equal(result.unprocessedTurns, 36); assert.equal(result.unknownUsageCalls, 1);
  const failed = JSON.parse(await fs.readFile(path.join(dir, 'late-correction', '001.json')));
  assert.equal(failed.user.text, scopeCases('pilot')[1].turns[0].user);
  assert.equal(failed.transport.causeCode, 'ECONNRESET'); assert.ok(!JSON.stringify(failed).includes('fixture-secret'));
  assert.ok(!JSON.stringify(failed).includes('secret stack'));
  assert.deepEqual((await replay(dir)).mismatches, []);
});

test('live without approval or key cannot create a run or call fetch', async t => {
  const dir = await directory(t); let calls = 0; const fetchImpl = () => { calls++; throw Error('forbidden'); };
  const m = await manifestFor('pilot');
  await assert.rejects(runExperiment({ scope: 'pilot', mode: 'live', outDir: path.join(dir, 'no'), fetchImpl }), /APPROVAL/);
  await assert.rejects(runExperiment({ scope: 'pilot', mode: 'live', outDir: path.join(dir, 'key'), approval: approvalFor(m, path.join(dir, 'key')), fetchImpl }), /KEY_REQUIRED/);
  assert.equal(calls, 0); assert.deepEqual(await fs.readdir(dir), []);
});

test('preflight is offline, prepares denied approval + every reference and costs on real Phase1 context', async t => {
  const dir = path.join(await directory(t), 'preflight');
  const p = await preflight('pilot', dir);
  assert.equal(p.calls, 45); assert.equal(p.rows.length, 45); assert.ok(p.estimatedUsd > 0);
  assert.ok(p.reservationSumForFixtureRequestsUsd > p.estimatedUsd);
  const denied = JSON.parse(await fs.readFile(path.join(dir, 'approval.NOT-APPROVED.json')));
  assert.equal(denied.approved, false); assert.equal(denied.maxUsd, null); assert.equal(denied.scopeHash, p.scopeHash);
  assert.throws(() => verifyApproval(denied, p.manifest));
});


test('an approval is bound to one exclusive output directory, never a second paid run', async t => {
  const root = await directory(t), m = await manifestFor('pilot');
  const approved = path.join(root, 'approved'), a = approvalFor(m, approved);
  verifyApproval(a, m, approved);
  assert.throws(() => verifyApproval(a, m, path.join(root, 'second')), /APPROVAL/);
  let calls = 0;
  await assert.rejects(runExperiment({ scope: 'pilot', mode: 'live', outDir: path.join(root, 'second'), approval: a, apiKey: 'fixture',
    fetchImpl: async () => { calls++; return apiResponse(); } }), /APPROVAL/);
  await fs.mkdir(approved);
  await assert.rejects(runExperiment({ scope: 'pilot', mode: 'live', outDir: approved, approval: a, apiKey: 'fixture',
    fetchImpl: async () => { calls++; return apiResponse(); } }), /EEXIST/);
  assert.equal(calls, 0);
});

test('whole run stops before HTTP when budget cannot cover first reservation', async t => {
  const dir = path.join(await directory(t), 'budget'), m = await manifestFor('pilot'); let calls = 0;
  const result = await runExperiment({ scope: 'pilot', mode: 'live', outDir: dir,
    approval: { ...approvalFor(m, dir), maxUsd: 0.000001 }, apiKey: 'fixture',
    fetchImpl: async () => { calls++; return apiResponse(); } });
  assert.equal(calls, 0); assert.equal(result.stopReason, 'BUDGET_LIMIT'); assert.equal(result.processedTurns, 1);
  assert.equal(result.unprocessedTurns, 44); assert.equal(result.budget.calls, 0);
  assert.deepEqual((await replay(dir)).mismatches, []);
});
