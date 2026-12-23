import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { schemas, validate, VARIANTS, emptySignals, emptyMatrix } from './contracts.mjs';
import { initialMemory, applyResponse, publicMemory, selector } from './memory.mjs';
import { scenarios, referenceTimeline, referenceCheckpoints } from './scenarios.mjs';
import { ControlledProvider, OpenAIProvider, buildRequest, cost, LIMITS } from './providers.mjs';
import { runCase, runSuite, replayCase, digest, manifestFor, verifyApproval, billedUsage } from './harness.mjs';
import { compareFixture, reviewSheet } from './evaluation.mjs';
import { faultProbes } from './faults.mjs';

const record = (text = 'Trzy czujniki.', sources = [1], context = 'Aktualny układ.') => ({ text, context, sourceTurns: sources });
const common = () => ({ assistantMessage: 'Której konfiguracji dotyczy liczba?', signals: emptySignals(), planReadiness: { recommendation: 'continue', reason: 'Nieustalona konfiguracja.', risks: [] } });
const envelope = (variant, change = {}) => ({ ...common(), ...(variant === 'A' ? { snapshot: emptyMatrix() } : variant === 'B' ? { operations: [] } : { additions: [], corrections: [] }), ...change });
const apply = (state, variant, value, turn = 1) => applyResponse(state, variant, JSON.stringify(value), turn);
const add = (variant, r = record()) => envelope(variant, variant === 'A' ? { snapshot: { ...emptyMatrix(), asIs: [r] } } : variant === 'B' ? { operations: [{ type: 'add', column: 'asIs', record: r }] } : { additions: [{ column: 'asIs', record: r }] });
const temp = async t => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'light-memory-test-')); t.after(() => fs.rm(dir, { recursive: true, force: true })); return dir; };
const budget = calls => ({ calls: 0, committedUsd: 0, maxCalls: calls, maxUsd: 0 });

test('closed versioned schemas accept each fixture shape, reject technical fields and wrong variants', () => {
  for (const v of VARIANTS) {
    assert.deepEqual(validate(add(v), schemas[v]), []);
    assert.ok(validate({ ...add(v), revision: 12 }, schemas[v]).length);
    assert.ok(validate(add(v), schemas[VARIANTS[(VARIANTS.indexOf(v) + 1) % 3]]).length);
  }
});
test('reference corpus has six scenarios, 82 turns, late correction after turn 20, no changing user script', () => {
  assert.equal(scenarios.length, 6);
  assert.equal(scenarios.reduce((n, s) => n + s.turns.length, 0), 82);
  const late = referenceTimeline(scenarios.find(s => s.id === 'late-correction'));
  assert.equal(late[22].matrix.shouldBe[0].text, 'Budżet do 2500 zł.');
  assert.equal(late[23].matrix.shouldBe[0].text, 'Budżet do 2800 zł.');
  assert.deepEqual(late[23].matrix.shouldBe[0].sourceTurns, [1, 24]);
  assert.equal(late[25].matrix.shouldBe[1].text, 'Zakończenie próby we wtorek.');
});
test('independent checkpoints preserve numeric scope, real tension and simple-case absence of tension', () => {
  const sensors = referenceTimeline(scenarios.find(s => s.id === 'sensor-count'));
  assert.equal(sensors[2].matrix.asIs[0].text, 'Stanowisko A ma trzy czujniki.');
  assert.equal(sensors[2].signals.suspectedMistakes.length, 1);
  assert.equal(sensors[4].signals.suspectedMistakes.length, 0);
  assert.ok(sensors[4].matrix.shouldBe.some(r => r.text.includes('cztery')));
  const precision = referenceTimeline(scenarios.find(s => s.id === 'precision')).at(-1);
  assert.ok(precision.matrix.asIs.some(r => r.text === 'Odczyt P1: 988,6 N.'));
  assert.ok(precision.matrix.asIs.some(r => r.text === 'Średnia P2: 1002 N.'));
  assert.ok(!precision.matrix.asIs.some(r => r.text.includes('998,6')));
  assert.equal(referenceTimeline(scenarios.find(s => s.id === 'light-stable')).at(-1).signals.problemContradictions.length, 1);
  assert.equal(referenceTimeline(scenarios.find(s => s.id === 'simple')).at(-1).signals.problemContradictions.length, 0);
});
for (const scenario of scenarios) for (const variant of VARIANTS) for (const contextMode of ['full', 'window4']) {
  test(`controlled replay ${scenario.id}/${variant}/${contextMode} (plumbing, not LLM quality)`, async t => {
    const dir = await temp(t), provider = new ControlledProvider({ scenario, variant });
    const outDir = path.join(dir, 'case');
    const result = await runCase({ scenario, variant, contextMode, provider, outDir, budget: budget(scenario.turns.length) });
    assert.deepEqual(result.summary.errors, []);
    assert.deepEqual(result.summary.fixtureFailures, []);
    assert.equal(provider.calls, scenario.turns.length);
    assert.deepEqual(result.transcript.filter(m => m.role === 'user').map(m => m.text), scenario.turns.map(t => t.user));
    assert.equal(result.checkpoints.length, scenario.checkpoints.length);
    assert.equal(JSON.parse(await fs.readFile(path.join(outDir, 'review-all-turns.json'), 'utf8')).length, scenario.turns.length);
    assert.deepEqual((await replayCase(outDir, variant)).mismatches, []);
    assert.equal(result.summary.measuredUsage, null);
    assert.equal(result.summary.semanticEvaluation, 'unreviewed');
    await assert.rejects(runCase({ scenario, variant, contextMode, provider, outDir, budget: budget(100) }), /EEXIST/);
    assert.equal(provider.calls, scenario.turns.length);
  });
}
test('omission is destructive in A, no-op in B/C; no semantic repair restores omitted facts', () => {
  for (const v of VARIANTS) {
    const previous = apply(initialMemory(), v, add(v)).state;
    const next = apply(previous, v, envelope(v), 2);
    assert.equal(next.state.matrix.asIs.length, v === 'A' ? 0 : 1);
    assert.equal(previous.matrix.asIs.length, 1);
  }
});
test('B keeps a valid independent add and reports unknown update, no guessing of ID', () => {
  const result = apply(initialMemory(), 'B', envelope('B', { operations: [
    { type: 'add', column: 'asIs', record: record() },
    { type: 'update', id: 'r999', column: 'asIs', record: record('Cztery czujniki.') },
  ] }));
  assert.equal(result.state.matrix.asIs.length, 1);
  assert.equal(result.state.matrix.asIs[0].text, 'Trzy czujniki.');
  assert.equal(result.errors[0].code, 'UNKNOWN_RECORD_ID');
});
test('B update/delete retains original text in journal', () => {
  let state = apply(initialMemory(), 'B', add('B')).state;
  state = apply(state, 'B', envelope('B', { operations: [{ type: 'update', id: 'r1', column: 'asIs', record: record('Cztery czujniki.', [1, 2]) }] }), 2).state;
  assert.equal(state.journal[1].before.text, 'Trzy czujniki.');
  state = apply(state, 'B', envelope('B', { operations: [{ type: 'remove', id: 'r1', reason: 'Wycofane przez użytkownika.', sourceTurns: [3] }] }), 3).state;
  assert.equal(state.matrix.asIs.length, 0);
  assert.equal(state.journal[2].before.text, 'Cztery czujniki.');
});
test('C pending correction changes nothing; explicit later clarification resolves exactly', () => {
  let state = apply(initialMemory(), 'C', add('C')).state;
  const c = { description: 'Czy liczba jest błędna?', target: selector('asIs', record()), replacement: record('Cztery czujniki.', [1, 3]), resolution: 'pending', clarificationTurn: null };
  state = apply(state, 'C', envelope('C', { corrections: [c] }), 2).state;
  assert.equal(state.matrix.asIs[0].text, 'Trzy czujniki.');
  assert.equal(state.pending.length, 1);
  const rejected = apply(state, 'C', envelope('C', { corrections: [{ ...c, resolution: 'confirmed', clarificationTurn: 2 }] }), 3);
  assert.ok(rejected.errors.some(e => e.code === 'MISSING_LATER_CLARIFICATION'));
  const resolved = apply(state, 'C', envelope('C', { corrections: [{ ...c, resolution: 'confirmed', clarificationTurn: 3 }] }), 3);
  assert.deepEqual(resolved.errors, []);
  assert.equal(resolved.state.matrix.asIs[0].text, 'Cztery czujniki.');
  assert.equal(resolved.state.pending.length, 0);
});
test('C exact selection is property-order independent; duplicate targets remain unresolved', () => {
  let state = apply(initialMemory(), 'C', add('C')).state;
  const c = { description: 'Korekta.', target: { context: record().context, text: record().text, column: 'asIs' }, replacement: null, resolution: 'confirmed', clarificationTurn: 2 };
  assert.deepEqual(apply(state, 'C', envelope('C', { corrections: [c] }), 2).errors, []);
  state = apply(state, 'C', add('C'), 2).state;
  const result = apply(state, 'C', envelope('C', { corrections: [{ ...c, clarificationTurn: 3 }] }), 3);
  assert.equal(result.state.matrix.asIs.length, 2);
  assert.equal(result.errors[0].code, 'AMBIGUOUS_TARGET');
  assert.equal(result.state.pending.length, 1);
});
test('C does not fuzzy-match a paraphrased target and does not silently clear it', () => {
  const state = apply(initialMemory(), 'C', add('C')).state;
  const c = { description: 'Korekta.', target: selector('asIs', record('Układ ma 3 sensory.')), replacement: null, resolution: 'confirmed', clarificationTurn: 2 };
  const result = apply(state, 'C', envelope('C', { corrections: [c] }), 2);
  assert.equal(result.errors[0].code, 'UNKNOWN_TARGET');
  assert.equal(result.state.matrix.asIs.length, 1);
  assert.equal(result.state.pending.length, 1);
});
test('all variants record missing sources and malformed components while keeping assistant text', () => {
  for (const v of VARIANTS) {
    const previous = apply(initialMemory(), v, add(v)).state;
    const next = apply(previous, v, add(v, record('Błędne źródło.', [99])), 2);
    assert.ok(next.errors.some(e => e.code === 'UNKNOWN_SOURCE_TURN'));
    assert.equal(next.state.matrix.asIs[0].text, 'Trzy czujniki.');
    assert.equal(next.assistantMessage, common().assistantMessage);
    const malformed = applyResponse(previous, v, '{', 2);
    assert.equal(malformed.errors[0].code, 'INVALID_JSON');
    assert.deepEqual(malformed.state, previous);
    assert.equal(malformed.assistantMessage, null);
  }
});
test('syntactically valid hallucination is admitted and flagged by fixture evaluation, never backend semantics', () => {
  const reference = { matrix: emptyMatrix(), signals: emptySignals() };
  for (const v of VARIANTS) {
    const result = apply(initialMemory(), v, add(v, record('Kalibracja została wykonana.')));
    assert.deepEqual(result.errors, []);
    assert.equal(compareFixture(result.state, reference).extra.length, 1);
  }
});
test('windowed requests contain no future disclosures, gold or full raw journal; original transcript unchanged', () => {
  const transcript = Array.from({ length: 25 }, (_, i) => ({ role: 'user', turn: i + 1, text: `Wypowiedź ${i + 1}` }));
  const originalHash = digest(transcript), state = initialMemory();
  state.journal.push({ secretOldDetail: 'not_in_projection' });
  for (const v of VARIANTS) {
    const request = buildRequest({ variant: v, state, transcript, turn: 25, contextMode: 'window4' });
    const content = JSON.parse(request.body.messages[1].content);
    assert.deepEqual(content.transcript.map(m => m.turn), [22, 23, 24, 25]);
    assert.ok(!JSON.stringify(request).includes('not_in_projection'));
    assert.ok(!('reference' in content) && !('annotations' in content) && !('rubric' in content));
  }
  assert.equal(digest(transcript), originalHash);
});
test('cost approval binds full scope and refuses default/not-approved configurations', () => {
  const manifest = manifestFor({ scenarios, variants: VARIANTS, contextModes: ['full', 'window4'] });
  assert.equal(manifest.maxCalls, 492);
  assert.throws(() => verifyApproval(null, manifest), /LIVE_COST_APPROVAL_REQUIRED/);
  assert.throws(() => verifyApproval({ approved: false, maxUsd: 10, maxCalls: 492, scopeHash: digest(manifest) }, manifest));
  const approved = { approved: true, maxUsd: 10, maxCalls: 492, scopeHash: digest(manifest) };
  verifyApproval(approved, manifest);
  assert.throws(() => verifyApproval(approved, { ...manifest, model: 'different' }));
});
test('transport performs one POST, strict schema, no key in request diagnostics, captures usage', async () => {
  let calls = 0;
  const provider = new OpenAIProvider({ apiKey: 'fixture-not-a-secret', fetchImpl: async (url, options) => {
    calls++; assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    const body = JSON.parse(options.body);
    assert.equal(body.store, false); assert.equal(body.stream, false);
    assert.equal(body.response_format.json_schema.strict, true);
    assert.equal(body.model, 'gpt-4.1-mini-2025-04-14');
    return { ok: true, headers: new Headers({ 'x-request-id': 'fixture-request' }), json: async () => ({ choices: [{ message: { content: JSON.stringify(add('A')) }, finish_reason: 'stop' }], usage: { prompt_tokens: 1000, completion_tokens: 100 } }) };
  } });
  const request = buildRequest({ variant: 'A', state: initialMemory(), transcript: [], turn: 1, contextMode: 'full' });
  assert.ok(!JSON.stringify(request).includes('fixture-not-a-secret'));
  const result = await provider.generate(request);
  assert.equal(calls, 1); assert.equal(result.requestId, 'fixture-request');
  assert.equal(billedUsage(result.usage).usd, cost(1000, 100));
});
test('transport timeout aborts once, without retry', async () => {
  let calls = 0, aborted = false;
  const provider = new OpenAIProvider({ apiKey: 'fixture', timeoutMs: 10, fetchImpl: async (_, options) => {
    calls++; options.signal.addEventListener('abort', () => { aborted = true; });
    return new Promise(() => {});
  } });
  await assert.rejects(provider.generate({ body: {} }), /TIMEOUT/);
  assert.equal(calls, 1); assert.equal(aborted, true);
});
test('API error/refusal/truncation are distinguished, no retry', async () => {
  for (const mode of ['api', 'refusal', 'length']) {
    let calls = 0;
    const provider = new OpenAIProvider({ apiKey: 'fixture', fetchImpl: async () => {
      calls++;
      return { ok: mode !== 'api', status: 429, headers: new Headers(), json: async () => ({ choices: [{ finish_reason: mode === 'length' ? 'length' : 'stop', message: mode === 'refusal' ? { refusal: 'fixture' } : { content: '{}' } }] }) };
    } });
    if (mode === 'api') await assert.rejects(provider.generate({ body: {} }), /API_ERROR/);
    else assert.equal((await provider.generate({ body: {} })).error, mode === 'refusal' ? 'MODEL_REFUSAL' : 'INCOMPLETE_RESPONSE');
    assert.equal(calls, 1);
  }
});
test('budget/context errors save all original disclosures without provider calls', async t => {
  const dir = await temp(t), scenario = scenarios.at(-1);
  for (const mode of ['budget', 'context']) {
    const provider = new ControlledProvider({ scenario, variant: 'A' });
    const result = await runCase({ scenario, variant: 'A', contextMode: 'full', provider, outDir: path.join(dir, mode),
      budget: budget(mode === 'budget' ? 0 : 100), limits: mode === 'context' ? { ...LIMITS, maxRequestBytes: 1 } : LIMITS });
    assert.equal(provider.calls, 0);
    assert.equal(result.transcript.length, scenario.turns.length);
    assert.equal(result.summary.errors.length, scenario.turns.length);
  }
});
test('intermediate failure preserves history, reports all errors, next turn has no automatic retry', async t => {
  const dir = await temp(t), scenario = scenarios.at(-1), fixture = new ControlledProvider({ scenario, variant: 'A' });
  let calls = 0;
  const provider = { generate: async (request, input) => { calls++; if (input.turn === 3) return { content: '{', usage: null }; return fixture.generate(request, input); } };
  const result = await runCase({ scenario, variant: 'A', contextMode: 'full', provider, outDir: path.join(dir, 'case'), budget: budget(6) });
  assert.equal(calls, 6); assert.equal(result.summary.errors[0].code, 'INVALID_JSON');
  assert.equal(result.transcript.filter(m => m.role === 'user').length, 6);
  assert.equal(result.transcript.filter(m => m.role === 'assistant').length, 5);
  assert.deepEqual((await replayCase(path.join(dir, 'case'), 'A')).mismatches, []);
});
test('human scores remain explicitly unreviewed even when exact fixture passes', () => {
  const scenario = scenarios.at(-1), reference = referenceCheckpoints(scenario)[0];
  const sheet = reviewSheet(scenario, reference, reference, []);
  assert.equal(sheet.semanticReview.status, 'unreviewed');
  assert.equal(sheet.facilitationReview.relevantQuestion, null);
  assert.equal(sheet.actionPlanReview.materialSufficient, null);
});
test('fault probes retain nonblocking diagnostics and detect omissions/invented facts offline', () => {
  const probes = faultProbes();
  assert.equal(probes.length, 8);
  assert.equal(probes.find(p => p.probe === 'omit_old_fact' && p.variant === 'A').exactFixture.missing.length, 1);
  assert.ok(probes.filter(p => p.probe === 'unsupported_fact_with_existing_source_number').every(p => !p.technicalErrors.length && p.exactFixture.extra.length === 1));
  assert.equal(probes.find(p => p.probe === 'unknown_id_with_independent_add').independentAddRetained, true);
  assert.equal(probes.find(p => p.probe === 'ambiguous_content_selector').technicalErrors[0].code, 'AMBIGUOUS_TARGET');
});
test('cached usage accounting and invalid usage never manufacture known costs', () => {
  const billed = billedUsage({ prompt_tokens: 1000, completion_tokens: 200, prompt_tokens_details: { cached_tokens: 800 } });
  assert.equal(billed.usd, cost(1000, 200, 800));
  assert.equal(billedUsage(null), null);
  assert.equal(billedUsage({ prompt_tokens: -1, completion_tokens: 0 }), null);
  assert.equal(billedUsage({ prompt_tokens: 1, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 2 } }), null);
});
test('live budget reservations are shared, settled on usage and retained when usage is unknown', async t => {
  const dir = await temp(t), scenario = { ...scenarios.at(-1), checkpoints: [], turns: scenarios.at(-1).turns.slice(0, 2) };
  const fixture = new ControlledProvider({ scenario, variant: 'A' });
  const shared = { calls: 0, committedUsd: 0, maxCalls: 2, maxUsd: 1 };
  let calls = 0;
  const provider = { generate: async (request, input) => {
    calls++; const result = await fixture.generate(request, input);
    return { ...result, usage: input.turn === 1 ? { prompt_tokens: 1000, completion_tokens: 100 } : null };
  } };
  const result = await runCase({ scenario, variant: 'A', contextMode: 'full', provider, outDir: path.join(dir, 'live-simulation'), budget: shared, live: true });
  assert.equal(calls, 2);
  assert.ok(result.summary.errors.some(e => e.code === 'USAGE_UNKNOWN_RESERVATION_RETAINED'));
  assert.equal(shared.committedUsd, cost(1000, 100) + result.attempts[1].request.reservationUsd);
  assert.equal(result.summary.measuredUsage.unknownUsageCalls, 1);
  assert.equal(result.summary.fixtureFailures, null);
  assert.equal(result.summary.semanticEvaluation, 'unreviewed');
});
test('interrupted reservations cannot be replayed as completed or automatically reissued', async t => {
  const dir = await temp(t);
  await fs.writeFile(path.join(dir, '001.json'), JSON.stringify({ lifecycle: 'reserved' }));
  await assert.rejects(replayCase(dir, 'A'), /INCOMPLETE_RUN_REQUIRES_REVIEW_NO_REISSUE/);
});
test('live transport failure stops immediately and preserves safe cause plus reservation', async t => {
  const dir = await temp(t), scenario = scenarios.at(-1);
  let calls = 0;
  const provider = { generate: async () => { calls++; throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }); } };
  const shared = { calls: 0, committedUsd: 0, maxCalls: 6, maxUsd: 2 };
  const result = await runCase({ scenario, variant: 'A', contextMode: 'window4', provider, outDir: path.join(dir, 'case'), budget: shared, live: true });
  assert.equal(calls, 1); assert.equal(result.summary.turns, 1); assert.equal(result.summary.unprocessedTurns, 5);
  assert.equal(result.summary.stopReason, 'PROVIDER_ERROR');
  assert.equal(result.summary.errors[0].causeCode, 'ENOTFOUND');
  assert.ok(shared.committedUsd > 0);
  assert.equal(result.transcript.length, 1);
});
test('live budget exhaustion stops before a call instead of advancing to later turns', async t => {
  const dir = await temp(t), scenario = scenarios.at(-1);
  const provider = new ControlledProvider({ scenario, variant: 'A' });
  const result = await runCase({ scenario, variant: 'A', contextMode: 'window4', provider, outDir: path.join(dir, 'case'), budget: budget(6), live: true });
  assert.equal(provider.calls, 0); assert.equal(result.summary.turns, 1);
  assert.equal(result.summary.stopReason, 'BUDGET_LIMIT');
});
test('one live API failure stops the entire suite before B and C (mock transport only)', async t => {
  const dir = await temp(t), scope = { scenarios: [scenarios.at(-1)], variants: VARIANTS, contextModes: ['window4'], repetitions: 1 };
  const manifest = manifestFor(scope), oldFetch = globalThis.fetch, oldKey = process.env.OPENAI_API_KEY;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { ok: false, status: 429, headers: new Headers() }; };
  process.env.OPENAI_API_KEY = 'offline-fixture-not-a-real-key';
  try {
    const result = await runSuite({ ...scope, outDir: path.join(dir, 'suite'), live: true,
      approval: { approved: true, scopeHash: digest(manifest), maxCalls: manifest.maxCalls, maxUsd: 2 } });
    assert.equal(calls, 1); assert.equal(result.summaries.length, 1);
    assert.equal(result.stopReason, 'API_ERROR'); assert.equal(result.status, 'stopped');
    assert.equal(result.unattemptedCalls, 17);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = oldKey;
  }
});
