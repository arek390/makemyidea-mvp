import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { VERSION } from './contracts.mjs';
import { applyResponse, initialMemory, publicMemory } from './memory.mjs';
import { buildRequest, cost, MODEL, LIMITS, PRICING, ControlledProvider, OpenAIProvider } from './providers.mjs';
import { referenceTimeline, referenceCheckpoints, publicScenario } from './scenarios.mjs';
import { compareFixture, reviewSheet } from './evaluation.mjs';

export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export async function writeJson(file, value) {
  const temporary = file + '.tmp';
  await fs.writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  await fs.rename(temporary, file);
}
export function manifestFor({ scenarios, variants, contextModes, repetitions = 1 }) {
  return { version: VERSION, model: MODEL, pricing: PRICING, limits: LIMITS, variants, contextModes, repetitions,
    liveFailurePolicy: 'stop-entire-suite-on-first-error',
    scenarioHashes: Object.fromEntries(scenarios.map(s => [s.id, digest(publicScenario(s))])),
    rubricHashes: Object.fromEntries(scenarios.map(s => [s.id, digest({ references: referenceCheckpoints(s), rubric: s.rubric })])),
    maxCalls: scenarios.reduce((n, s) => n + s.turns.length, 0) * variants.length * contextModes.length * repetitions,
    promptHashes: Object.fromEntries(variants.map(v => [v, digest(buildRequest({ variant: v, state: initialMemory(), transcript: [], turn: 1, contextMode: 'full' }).body)])),
  };
}
export function verifyApproval(approval, manifest) {
  if (approval?.approved !== true || approval.scopeHash !== digest(manifest) || !Number.isFinite(approval.maxUsd) || approval.maxUsd <= 0 || approval.maxCalls !== manifest.maxCalls) throw new Error('LIVE_COST_APPROVAL_REQUIRED');
}
export function billedUsage(usage) {
  if (!usage || !Number.isSafeInteger(usage.prompt_tokens) || !Number.isSafeInteger(usage.completion_tokens) || usage.prompt_tokens < 0 || usage.completion_tokens < 0) return null;
  const cached = usage.prompt_tokens_details?.cached_tokens ?? 0;
  if (!Number.isSafeInteger(cached) || cached < 0 || cached > usage.prompt_tokens) return null;
  return { inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens, cachedTokens: cached, usd: cost(usage.prompt_tokens, usage.completion_tokens, cached) };
}

export async function runCase({ scenario, variant, contextMode, provider, outDir, budget, live = false, limits = LIMITS }) {
  await fs.mkdir(outDir); // Exclusive creation: never overwrite or reissue an old paid run.
  let state = initialMemory();
  const transcript = [], attempts = [], checkpoints = [], turnReviews = [], timeline = referenceTimeline(scenario);
  for (let index = 0; index < scenario.turns.length; index++) {
    const turn = index + 1;
    transcript.push({ role: 'user', turn, text: scenario.turns[index].user });
    const request = buildRequest({ variant, state, transcript, turn, contextMode, limits });
    const attempt = { turn, inputHash: digest(transcript), inputStateHash: digest(state), request, lifecycle: 'prepared', errors: [], raw: null };
    const file = path.join(outDir, `${String(turn).padStart(3, '0')}.json`);
    if (request.requestBytes > limits.maxRequestBytes) attempt.errors.push({ code: 'CONTEXT_LIMIT', path: '' });
    else if (budget.calls >= budget.maxCalls || (live && budget.committedUsd + request.reservationUsd > budget.maxUsd)) attempt.errors.push({ code: 'BUDGET_LIMIT', path: '' });
    if (!attempt.errors.length) {
      budget.calls++;
      if (live) budget.committedUsd += request.reservationUsd;
      attempt.lifecycle = 'reserved';
      // Durable reservation + source text before any network I/O; no automatic resume after crash.
      await writeJson(file, { ...attempt, transcript, state, budget });
      const started = performance.now();
      try {
        const result = await provider.generate(request, { turn, state: structuredClone(state) });
        attempt.raw = result.content; attempt.usage = result.usage; attempt.model = result.model;
        attempt.providerRequestId = result.requestId; attempt.finishReason = result.finishReason;
        attempt.billed = billedUsage(result.usage);
        if (live && attempt.billed) budget.committedUsd += attempt.billed.usd - request.reservationUsd;
        if (live && !attempt.billed) attempt.errors.push({ code: 'USAGE_UNKNOWN_RESERVATION_RETAINED', path: '' });
        if (result.error) attempt.errors.push({ code: result.error, path: '' });
        else {
          const applied = applyResponse(state, variant, result.content, turn);
          state = applied.state; attempt.errors.push(...applied.errors); attempt.planReadiness = applied.planReadiness || null;
          if (applied.assistantMessage) transcript.push({ role: 'assistant', turn, text: applied.assistantMessage });
        }
      } catch (error) {
        const known = ['API_ERROR', 'TIMEOUT'];
        const safeCauseCodes = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPERM', 'EACCES'];
        const causeCode = safeCauseCodes.includes(error.cause?.code) ? error.cause.code : null;
        attempt.errors.push({ code: known.includes(error.message) ? error.message : 'PROVIDER_ERROR', path: '', ...(error.diagnostic || {}), ...(causeCode ? { causeCode } : {}) });
      }
      attempt.elapsedMs = Math.round((performance.now() - started) * 100) / 100;
    }
    attempt.lifecycle = 'finished';
    attempt.outputStateHash = digest(state); attempt.exactFixture = live ? null : compareFixture(state, timeline[index]);
    await writeJson(file, { ...attempt, transcript, state, budget });
    attempts.push(attempt);
    turnReviews.push({ ...reviewSheet(scenario, timeline[index], publicMemory(state, variant), transcript.filter(m => m.role === 'assistant' && m.turn === turn)),
      artifact: path.basename(file), planReadiness: attempt.planReadiness || null, technicalErrors: attempt.errors });
    if (scenario.checkpoints.includes(turn)) {
      const review = reviewSheet(scenario, timeline[index], publicMemory(state, variant), transcript.filter(m => m.role === 'assistant'));
      review.planReadiness = attempt.planReadiness || null;
      checkpoints.push(review); await writeJson(path.join(outDir, `review-${turn}.json`), review);
    }
    // A paid pilot must stop on failure, including partial admission and unknown usage.
    // Offline fault probes deliberately continue to observe propagation without API cost.
    if (live && attempt.errors.length) break;
  }
  await writeJson(path.join(outDir, 'review-all-turns.json'), turnReviews);
  const summary = { scenario: scenario.id, variant, contextMode, mode: live ? 'live' : 'controlled',
    turns: attempts.length, plannedTurns: scenario.turns.length, unprocessedTurns: scenario.turns.length - attempts.length,
    stopReason: live && attempts.at(-1)?.errors.length ? attempts.at(-1).errors[0].code : null,
    calls: attempts.filter(a => a.elapsedMs !== undefined).length,
    errors: attempts.flatMap(a => a.errors.map(e => ({ turn: a.turn, ...e }))),
    fixtureFailures: live ? null : attempts.filter(a => !a.exactFixture.passed).map(a => ({ turn: a.turn, ...a.exactFixture })),
    semanticEvaluation: 'unreviewed', requestBytes: attempts.reduce((n, a) => n + a.request.requestBytes, 0),
    estimatedInputTokens: attempts.reduce((n, a) => n + a.request.estimatedInputTokens, 0),
    fixtureOutputBytes: live ? null : attempts.reduce((n, a) => n + Buffer.byteLength(a.raw || ''), 0),
    reservedUpperEstimateUsd: attempts.reduce((n, a) => n + a.request.reservationUsd, 0),
    measuredUsage: live ? { inputTokens: attempts.reduce((n, a) => n + (a.billed?.inputTokens || 0), 0), outputTokens: attempts.reduce((n, a) => n + (a.billed?.outputTokens || 0), 0),
      knownCostUsd: attempts.reduce((n, a) => n + (a.billed?.usd || 0), 0), unknownUsageCalls: attempts.filter(a => a.elapsedMs !== undefined && !a.billed).length } : null,
    latencyMs: live ? attempts.filter(a => a.elapsedMs !== undefined).map(a => a.elapsedMs) : null,
    transcriptHash: digest(transcript), stateHash: digest(state), referenceHash: digest(referenceCheckpoints(scenario)) };
  await writeJson(path.join(outDir, 'summary.json'), summary);
  return { summary, state, transcript, attempts, checkpoints };
}

export async function replayCase(outDir, variant) {
  let state = initialMemory();
  const files = (await fs.readdir(outDir)).filter(f => /^\d{3}\.json$/.test(f)).sort();
  const mismatches = [];
  for (const file of files) {
    const saved = JSON.parse(await fs.readFile(path.join(outDir, file), 'utf8'));
    if (saved.lifecycle !== 'finished') throw new Error('INCOMPLETE_RUN_REQUIRES_REVIEW_NO_REISSUE');
    if (digest(state) !== saved.inputStateHash) mismatches.push({ file, phase: 'input' });
    if (saved.raw !== null && !saved.errors.some(e => ['MODEL_REFUSAL', 'INCOMPLETE_RESPONSE', 'EMPTY_RESPONSE'].includes(e.code))) state = applyResponse(state, variant, saved.raw, saved.turn).state;
    if (digest(state) !== saved.outputStateHash) mismatches.push({ file, phase: 'output' });
  }
  return { turns: files.length, mismatches, stateHash: digest(state) };
}

export async function runSuite({ scenarios, variants = ['A', 'B', 'C'], contextModes = ['full', 'window4'], repetitions = 1, outDir, live = false, approval = null, profile = 'baseline' }) {
  const manifest = manifestFor({ scenarios, variants, contextModes, repetitions });
  if (live) verifyApproval(approval, manifest);
  const provider = live ? new OpenAIProvider({ apiKey: process.env.OPENAI_API_KEY }) : null;
  await fs.mkdir(outDir); // New directory required; caller creates parent only.
  await writeJson(path.join(outDir, 'manifest.json'), { ...manifest, live, profile, scopeHash: digest(manifest), approval: live ? approval : null });
  const budget = { calls: 0, committedUsd: 0, maxCalls: manifest.maxCalls, maxUsd: live ? approval.maxUsd : 0 };
  const summaries = [];
  suite: for (let repetition = 0; repetition < repetitions; repetition++) for (const scenario of scenarios) for (const contextMode of contextModes) {
    // Rotate ordering between repetitions to reduce fixed provider/time order bias.
    const order = variants.map((_, i) => variants[(i + repetition) % variants.length]);
    for (const variant of order) {
      const result = await runCase({ scenario, variant, contextMode, provider: provider || new ControlledProvider({ scenario, variant, profile }),
        outDir: path.join(outDir, `${scenario.id}-${variant}-${contextMode}-${repetition + 1}`), budget, live });
      summaries.push(result.summary);
      if (live && result.summary.stopReason) break suite;
    }
  }
  const stopReason = summaries.find(s => s.stopReason)?.stopReason || null;
  const result = { manifest, live, profile, budget, summaries, stopReason,
    status: stopReason ? 'stopped' : 'completed', unattemptedCalls: manifest.maxCalls - budget.calls };
  await writeJson(path.join(outDir, 'summary.json'), result);
  return result;
}
