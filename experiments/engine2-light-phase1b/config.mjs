import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { classifierSchema, classifierInstructions, VERSION } from '../../src/engine2-light/contract.mjs';
import { scopeCases, referenceStates } from './scenarios.mjs';
export const MODEL = 'gpt-4.1-mini-2025-04-14';
export const PRICING = { input: 0.40, cached: 0.10, output: 1.60, perTokens: 1000000,
  checkedOn: '2026-10-11', source: 'https://developers.openai.com/api/docs/models/gpt-4.1-mini' };
export const LIMITS = { maxContextBytes: 300000, maxResponseBytes: 200000, timeoutMs: 60000,
  transportTimeoutMs: 55000, maxOutputTokens: 6000, maxRequestBytes: 300000 };
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const usd = (input, output, cached = 0) => ((input - cached) * PRICING.input + cached * PRICING.cached + output * PRICING.output) / PRICING.perTokens;
export function usageCost(usage) {
  const input = usage?.prompt_tokens, output = usage?.completion_tokens, cached = usage?.prompt_tokens_details?.cached_tokens ?? 0;
  if (![input, output, cached].every(x => Number.isSafeInteger(x) && x >= 0) || cached > input) return null;
  return { inputTokens: input, outputTokens: output, cachedTokens: cached, usd: usd(input, output, cached) };
}
export async function manifestFor(scope) {
  const cases = scopeCases(scope), sources = {};
  for (const file of ['contract', 'classifier', 'memory', 'service', 'store']) {
    sources[`phase1/${file}.mjs`] = digest(await fs.readFile(new URL(`../../src/engine2-light/${file}.mjs`, import.meta.url), 'utf8'));
  }
  for (const file of ['config', 'scenarios', 'provider', 'harness', 'cli']) {
    sources[`experiment/${file}.mjs`] = digest(await fs.readFile(new URL(`./${file}.mjs`, import.meta.url), 'utf8'));
  }
  return { version: 'phase1b-live-1', phase1Version: VERSION, scope, model: MODEL, limits: LIMITS, pricing: PRICING,
    maxCalls: cases.reduce((n, s) => n + s.turns.length, 0), repetitions: 1, context: 'phase1-full-history',
    cases: cases.map(s => ({ id: s.id, turns: s.turns.length, usersHash: digest(s.turns.map(t => t.user)), referenceHash: digest(referenceStates(s)) })),
    schemaHash: digest(classifierSchema), promptHash: digest(classifierInstructions), sources,
    policy: 'stop-suite-on-transport-api-protocol-usage-or-budget-failure; continue-admission-errors-without-retry' };
}
export function verifyApproval(approval, manifest, outDir = approval?.runDirectory) {
  if (approval?.approved !== true || approval.scopeHash !== digest(manifest) || approval.maxCalls !== manifest.maxCalls
    || typeof approval.runDirectory !== 'string' || !path.isAbsolute(approval.runDirectory)
    || typeof outDir !== 'string' || path.resolve(outDir) !== path.resolve(approval.runDirectory)
    || !Number.isFinite(approval.maxUsd) || approval.maxUsd <= 0 || approval.model !== MODEL) throw Error('LIVE_BUDGET_APPROVAL_REQUIRED');
}
