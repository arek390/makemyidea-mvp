import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cases, MODELS, LIMITS, manifestFor, digest, verifyApproval } from './config.mjs';
import { transportBody, reservationFor, usageCost, ComparisonProvider, checkAccess } from './provider.mjs';
import { preflight, runExperiment, replay } from './harness.mjs';
import { buildClassifierRequest } from '../../src/engine2-light/classifier.mjs';
import { classifierInstructions, classifierSchema } from '../../src/engine2-light/contract.mjs';

const frozen = await cases();
const mini = MODELS[0].id, astra = MODELS[1].id;
const request = c => buildClassifierRequest(c.state, c.message, LIMITS);
const json = async file => JSON.parse(await fs.readFile(file));
async function temporary(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'phase1e-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true })); return dir;
}
const approvalFor = (manifest, out) => ({ approved: true, scopeHash: digest(manifest), models: manifest.models,
  maxCalls: 10, maxUsd: 10, runDirectory: out });
const add = (text, category = 'asIs', context = '') => ({ kind: 'add', text, category, context });
const correct = (targetId, text, category) => ({ kind: 'correct', targetId, text, category, context: '', reason: 'Wynika z historii użytkownika.' });
// Authored test outcomes. Never used in a live run and never semantic repair logic.
async function desired(c) {
  let items;
  if (c.id.startsWith('sensor')) {
    items = [{ kind: 'resolve', targetId: 'a3055798-e367-42de-a15a-745685c48443', outcome: 'dismissed', reason: 'Tabela dotyczy planowanego B.' },
      add('Dotąd nie porównano wyników A i B.'), add('Najpierw procedura porównania, potem decyzja o budowie B.', 'shouldBe')];
    if (c.id === 'sensor-8') items.push(correct('be6f0fff-9b8a-448e-baa5-f8b6050186eb', 'B nie jest jeszcze zmontowane.', 'asIs'));
    else items.push(add('B nie jest jeszcze zmontowane.'));
  } else if (c.id === 'multi-3') items = [
    { kind: 'withdraw', targetId: '895bab80-4eae-413a-bfbd-84da5f1af618', reason: 'Zastąpiony przez zapisane 1200.' },
    add('Próby stabilności jeszcze nie wykonano.'),
    correct('c40531d5-ff8b-4ccd-8d04-932000a96656', 'Nie kupować ponownie dostępnego zasilacza i przewodów.', 'shouldBe')];
  else if (c.id === 'budget-4') items = [correct('7d72deed-ae95-4b32-87c9-c95daca01426', 'Budżet wynosi 2800 zł.', 'shouldBe')];
  else {
    const refs = await json(new URL('./references.json', import.meta.url));
    items = Object.entries(refs.cases[c.id].reference.matrix).flatMap(([category, records]) => records.map(r => add(r.text, category, r.context)));
  }
  return JSON.stringify({ items, tensions: [] });
}
const apiResult = (model, content = '{"items":[],"tensions":[]}', extra = {}) => ({
  id: 'resp_fixture', model, status: 'completed', service_tier: 'default',
  output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: content }] }],
  usage: { input_tokens: 1000, output_tokens: 200, total_tokens: 1200,
    input_tokens_details: { cached_tokens: 100, ...(model === astra ? { cache_write_tokens: 200 } : {}) },
    output_tokens_details: { reasoning_tokens: model === astra ? 100 : 0 } }, ...extra,
});
const response = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'x-request-id': 'fixture' } });
const accessResponse = url => response({ id: url.split('/').at(-1) });

test('five frozen cases, identical UUID/context/schema; multi is approved post-turn state with two active budgets', async () => {
  assert.deepEqual(frozen.map(c => c.id), ['sensor-7', 'sensor-8', 'multi-3', 'v-clamp-1', 'budget-4']);
  for (const c of frozen) {
    const a = transportBody(request(c), mini), b = transportBody(request(c), astra);
    assert.deepEqual(a.input, b.input); assert.deepEqual(a.text, b.text);
    assert.equal(a.input[0].content, classifierInstructions);
    assert.deepEqual(b.text.format.schema, classifierSchema); assert.equal(b.text.format.strict, true);
    assert.equal(c.state.classifications[c.message.id], undefined);
    assert.deepEqual(c.state.records, c.fixture.state.records);
    assert.deepEqual(c.state.messages, c.fixture.state.messages);
    assert.deepEqual(c.state.changes, c.fixture.state.changes);
  }
  const c = frozen.find(c => c.id === 'multi-3');
  assert.equal(c.fixture.position, 'after'); assert.ok(c.fixture.state.classifications[c.message.id]);
  assert.equal(c.state.records.filter(r => r.status === 'active' && r.text.startsWith('Budżet')).length, 2);
  assert.ok(JSON.parse(request(c).messages[1].content).admissionRecovery.operations.some(e => e.targetStatus === 'missing'));
  const copy = await cases(); copy[0].state.records[0].text = 'mutated';
  assert.notEqual((await cases())[0].state.records[0].text, 'mutated');
});

test('Astra medium omits unsupported sampling; response budget includes reasoning; downgrade not executable', () => {
  const body = transportBody(request(frozen[0]), astra);
  assert.deepEqual(body.reasoning, { effort: 'medium' });
  for (const p of ['temperature', 'top_p', 'logprobs', 'top_logprobs', 'previous_response_id', 'tools']) assert.equal(p in body, false);
  assert.equal(body.max_output_tokens, 25000); assert.equal(body.store, false);
  assert.equal(body.truncation, 'disabled'); assert.equal(body.service_tier, 'default');
  assert.equal(transportBody(request(frozen[0]), mini).temperature, 0);
  for (const model of ['gpt-6.1-sol', 'gpt-6-luna', 'gpt-6-astra-fallback']) assert.throws(() => transportBody(request(frozen[0]), model), /MODEL_NOT_IN_SCOPE/);
  assert.throws(() => transportBody({ ...request(frozen[0]), messages: [] }, astra), /CONTRACT_MISMATCH/);
});

test('usage counts reasoning once and prices disjoint ordinary/cache-read/cache-write tokens', () => {
  const usage = apiResult(astra).usage, cost = usageCost(usage, astra);
  assert.equal(cost.reasoningTokens, 100); assert.equal(cost.nonReasoningOutputTokens, 100);
  assert.equal(cost.usd, (700 * 10 + 100 * 1 + 200 * 12.5 + 200 * 50) / 1e6);
  for (const patch of [{ output_tokens_details: {} }, { input_tokens_details: { cached_tokens: 0 } },
    { total_tokens: 1201 }, { input_tokens: -1 }, { output_tokens_details: { reasoning_tokens: 201 } },
    { input_tokens_details: { cached_tokens: 900, cache_write_tokens: 200 } }]) assert.equal(usageCost({ ...usage, ...patch }, astra), null);
  assert.ok(usageCost(apiResult(mini).usage, mini));
  const reservation = reservationFor(transportBody(request(frozen[0]), astra));
  assert.equal(reservation.usd, (reservation.inputTokens * 12.5 + 25000 * 50) / 1e6);
});

test('preflight writes fresh exact ten-call scope, references and denied approval; stale/model/effort/budget/path edits rejected', async t => {
  const root = await temporary(t), out = path.join(root, 'prepared'), live = path.join(root, 'future-live');
  const p = await preflight(out); assert.equal(p.calls, 10); assert.equal(p.rows.length, 10);
  assert.ok(p.reservationSumUsd > p.estimatesUsd[4000]);
  for (const c of frozen) assert.equal(new Set(p.rows.filter(r => r.caseId === c.id).map(r => r.requestHash)).size, 1);
  const template = await json(path.join(out, 'approval.NOT-APPROVED.json'));
  assert.equal(template.approved, false); assert.equal(template.maxUsd, 10);
  const approved = approvalFor(p.manifest, live); verifyApproval(approved, p.manifest, live);
  for (const patch of [{ approved: false }, { maxCalls: 11 }, { models: [MODELS[0]] }, { scopeHash: 'old-smoke' },
    { maxUsd: 0 }, { maxUsd: Infinity }, { models: [{ ...MODELS[1], reasoningEffort: 'high' }] }])
    assert.throws(() => verifyApproval({ ...approved, ...patch }, p.manifest, live), /APPROVAL/);
  assert.throws(() => verifyApproval(approved, p.manifest, live + '-other'), /APPROVAL/);
  await assert.rejects(preflight(out), /EEXIST/);
});

test('real service/storage offline ten-call comparison replays; controlled desired corrections survive, no automatic semantic PASS', async t => {
  const root = await temporary(t), out = path.join(root, 'offline'); let calls = 0;
  const beforeHash = digest(await cases());
  const summary = await runExperiment({ outDir: out, providerFactory: c => ({ async generate(received) {
    calls++; assert.deepEqual(received, request(c)); return { content: await desired(c) };
  } }) });
  assert.equal(calls, 10); assert.equal(summary.processed, 10); assert.equal(summary.status, 'completed');
  assert.equal(summary.budget.calls, 0); assert.equal(summary.semanticVerdict, 'requires-human-review');
  assert.equal(digest(await cases()), beforeHash);
  assert.deepEqual(await replay(out), { cases: 10, mismatches: [], incomplete: [], semanticVerdict: 'not-evaluated-by-replay' });
  for (const c of frozen) for (const model of MODELS) {
    const row = await json(path.join(out, `${c.id}--${model.id}`, 'result.json'));
    assert.deepEqual(row.attempt.diagnostics.errors, []);
    assert.equal(row.review.verdict, 'unreviewed'); assert.ok(row.review.criteria.every(x => x.verdict === null));
    if (c.id.startsWith('sensor')) assert.equal(Object.values(row.pending).flat().length, 0);
    if (c.id === 'multi-3') {
      const budgets = row.activeMatrix.shouldBe.filter(r => r.text.startsWith('Budżet'));
      assert.equal(budgets.length, 1); assert.ok(budgets[0].text.includes('1200'));
    }
    if (c.id === 'budget-4') assert.ok(!row.activeMatrix.shouldBe.some(r => r.text.includes('2500')));
    if (c.id === 'v-clamp-1') assert.equal(Object.values(row.activeMatrix).flat().length, 11);
  }
  await assert.rejects(runExperiment({ outDir: out }), /EEXIST/);
  const file = path.join(out, `multi-3--${astra}`, 'after.json'), after = await json(file);
  after.records[0].text = 'tampered'; await fs.writeFile(file, JSON.stringify(after));
  assert.ok((await replay(out)).mismatches.some(e => e.field === 'snapshot-hashes'));
});

test('live-shaped transport performs two access GETs and exactly ten POSTs; serial, no secrets, preserved raw/usage/cost/replay', async t => {
  const out = path.join(await temporary(t), 'stub-live'), manifest = await manifestFor();
  let gets = 0, posts = 0, busy = false;
  const summary = await runExperiment({ outDir: out, mode: 'live', approval: approvalFor(manifest, out), apiKey: 'secret-test-key',
    fetchImpl: async (url, options) => {
      assert.equal(busy, false); busy = true;
      try {
        if (options.method === 'GET') { gets++; return accessResponse(url); }
        posts++; const body = JSON.parse(options.body), context = JSON.parse(body.input[1].content);
        const c = frozen.find(c => c.message.id === context.currentMessageId);
        return response(apiResult(body.model, await desired(c)));
      } finally { busy = false; }
    } });
  assert.equal(summary.status, 'completed'); assert.equal(gets, 2); assert.equal(posts, 10); assert.equal(summary.budget.calls, 10);
  assert.equal(summary.budget.committedUsd.toFixed(9), summary.results.reduce((s, r) => s + r.usage.usd, 0).toFixed(9));
  assert.equal(summary.results.filter(r => r.usage.reasoningTokens === 100).length, 5);
  assert.deepEqual((await replay(out)).mismatches, []);
  const row = await json(path.join(out, `multi-3--${astra}`, 'result.json'));
  assert.ok(row.transport.apiResponse.output); assert.equal(row.transport.actualModel, astra);
  assert.equal(JSON.stringify(row).includes('secret-test-key'), false);
});

test('denied/stale approval stops before GET; Astra access rejection stops entire run before any generation', async t => {
  const root = await temporary(t), out = path.join(root, 'no-access'), manifest = await manifestFor(); let requests = 0;
  const fetchImpl = async (_url, opts) => { requests++; assert.equal(opts.method, 'GET'); return response({ error: 'not authorized' }, 403); };
  await assert.rejects(runExperiment({ outDir: out, mode: 'live', apiKey: 'test', fetchImpl }), /APPROVAL/);
  assert.equal(requests, 0);
  const s = await runExperiment({ outDir: out, mode: 'live', approval: approvalFor(manifest, out), apiKey: 'test', fetchImpl });
  assert.equal(requests, 1); assert.equal(s.status, 'stopped'); assert.equal(s.processed, 0); assert.equal(s.budget.calls, 0);
  assert.equal((await json(path.join(out, 'access.json')))[0].model, astra);
  assert.equal(s.stopReason, 'MODEL_ACCESS_CHECK_FAILED');
});

test('budget reservation blocks before POST and records failure without fallback', async t => {
  const out = path.join(await temporary(t), 'budget'), m = await manifestFor(); let posts = 0;
  const s = await runExperiment({ outDir: out, mode: 'live', approval: { ...approvalFor(m, out), maxUsd: 0.001 }, apiKey: 'test',
    fetchImpl: async (url, options) => { if (options.method === 'GET') return accessResponse(url); posts++; throw Error('must not run'); } });
  assert.equal(posts, 0); assert.equal(s.stopReason, 'BUDGET_LIMIT'); assert.equal(s.processed, 1);
  assert.equal(s.budget.calls, 0); assert.deepEqual((await replay(out)).mismatches, []);
});

test('first POST failure stops suite; request is reserved once, no retry or fallback', async t => {
  const out = path.join(await temporary(t), 'api-failure'), m = await manifestFor(); let posts = 0;
  const s = await runExperiment({ outDir: out, mode: 'live', approval: approvalFor(m, out), apiKey: 'test',
    fetchImpl: async (url, opts) => { if (opts.method === 'GET') return accessResponse(url); posts++; return response({}, 429); } });
  assert.equal(posts, 1); assert.equal(s.processed, 1); assert.equal(s.stopReason, 'API_ERROR');
  assert.equal(s.budget.calls, 1); assert.ok(s.budget.committedUsd > 0);
  assert.deepEqual((await replay(out)).mismatches, []);
});

test('token exhaustion/refusal/model mismatch/usage failures retain raw diagnostics; malformed classifier JSON reaches admission', async () => {
  const variants = [
    ['OUTPUT_TOKEN_LIMIT', apiResult(astra, '{', { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } })],
    ['MODEL_MISMATCH', apiResult(mini)],
    ['USAGE_UNKNOWN', apiResult(astra, '{}', { usage: null })],
    ['SERVICE_TIER_MISMATCH', apiResult(astra, '{}', { service_tier: 'fast' })],
    ['MODEL_REFUSAL', apiResult(astra, '', { output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'fixture' }] }] })],
  ];
  for (const [code, result] of variants) {
    const provider = new ComparisonProvider({ model: astra, apiKey: 'test', budget: { calls: 0, maxCalls: 10, committedUsd: 0, maxUsd: 10 },
      onEvent: async () => {}, fetchImpl: async () => response(result) });
    await assert.rejects(provider.generate(request(frozen[0])), new RegExp(code));
    assert.equal(provider.last.error, code); assert.deepEqual(provider.last.apiResponse, result);
    if (code === 'OUTPUT_TOKEN_LIMIT') { assert.equal(provider.last.raw, '{'); assert.ok(provider.last.billed.reasoningTokens); }
  }
  const p = new ComparisonProvider({ model: astra, apiKey: 'test', budget: { calls: 0, maxCalls: 10, committedUsd: 0, maxUsd: 10 },
    onEvent: async () => {}, fetchImpl: async () => response(apiResult(astra, '{')) });
  assert.equal((await p.generate(request(frozen[0]))).content, '{'); // Real reducer will report INVALID_JSON.
});

test('timeout cannot be overwritten by late response/usage; diagnostic persistence failure blocks network', async () => {
  let finish, events = [], calls = 0;
  const budget = { calls: 0, maxCalls: 10, committedUsd: 0, maxUsd: 10 };
  const provider = new ComparisonProvider({ model: astra, apiKey: 'test', budget, timeoutMs: 5,
    onEvent: async e => events.push(structuredClone(e)), fetchImpl: () => { calls++; return new Promise(resolve => { finish = resolve; }); } });
  await assert.rejects(provider.generate(request(frozen[0])), /TIMEOUT/);
  const frozenBudget = structuredClone(budget), last = structuredClone(provider.last);
  finish(response(apiResult(astra))); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(budget, frozenBudget); assert.deepEqual(provider.last, last); assert.equal(events.length, 2); assert.equal(calls, 1);
  const p = new ComparisonProvider({ model: astra, apiKey: 'test', budget: { calls: 0, maxCalls: 10, committedUsd: 0, maxUsd: 10 },
    onEvent: async () => { throw Error('disk'); }, fetchImpl: async () => { assert.fail('network'); } });
  await assert.rejects(p.generate(request(frozen[0])), /disk/);
});

test('API schema/parameter errors differ from model JSON errors; hard call cap blocks request eleven', async () => {
  for (const [code, expected] of [['invalid_json_schema', 'API_SCHEMA_ERROR'], ['unsupported_parameter', 'API_PARAMETER_ERROR']]) {
    const p = new ComparisonProvider({ model: astra, apiKey: 'test', budget: { calls: 0, maxCalls: 10, committedUsd: 0, maxUsd: 10 },
      onEvent: async () => {}, fetchImpl: async () => response({ error: { code, message: 'Do not serialize this message.' } }, 400) });
    await assert.rejects(p.generate(request(frozen[0])), new RegExp(expected));
    assert.equal(p.last.apiCode, code); assert.ok(!JSON.stringify(p.last).includes('Do not serialize'));
  }
  const p = new ComparisonProvider({ model: astra, apiKey: 'test', budget: { calls: 10, maxCalls: 10, committedUsd: 0, maxUsd: 100 },
    onEvent: async () => {}, fetchImpl: async () => { assert.fail('request eleven'); } });
  await assert.rejects(p.generate(request(frozen[0])), /BUDGET_LIMIT/);
  assert.equal(p.last.sent, false);
});

test('invalid JSON and rejected admission remain visible and do not masquerade as transport failure', async t => {
  const out = path.join(await temporary(t), 'bad-admission');
  const s = await runExperiment({ outDir: out, providerFactory: c => ({ generate: async () => ({ content: c.id === 'sensor-7' ? '{'
    : JSON.stringify({ items: [{ kind: 'withdraw', targetId: 'not-real', reason: 'Controlled bad target.' }], tensions: [] }) }) }) });
  assert.equal(s.processed, 10); assert.equal(s.status, 'completed');
  assert.equal(s.results[0].admissionErrors[0].code, 'INVALID_JSON');
  assert.equal(s.results[2].admissionErrors[0].code, 'TARGET_NOT_ACTIVE');
  assert.ok(s.results.every(r => r.transportError === null));
  assert.deepEqual((await replay(out)).mismatches, []);
});
