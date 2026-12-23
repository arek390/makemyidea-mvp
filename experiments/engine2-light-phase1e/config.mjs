import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { VERSION, PROMPT_VERSION, classifierInstructions, classifierSchema } from '../../src/engine2-light/contract.mjs';

export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const fail = code => Object.assign(new Error(code), { code });
export const CASE_IDS = ['sensor-7', 'sensor-8', 'multi-3', 'v-clamp-1', 'budget-4'];
// Only these two models are executable. Downgrade needs another explicit scope.
export const MODELS = [
  { id: 'gpt-4.1-mini-2025-04-14', reasoningEffort: null,
    pricing: { input: 0.4, cached: 0.1, cacheWrite: 0.4, output: 1.6 } },
  { id: 'gpt-6-astra', reasoningEffort: 'medium',
    pricing: { input: 10, cached: 1, cacheWrite: 12.5, output: 50 } },
];
export const LIMITS = { maxContextBytes: 300000, maxResponseBytes: 250000,
  maxRequestBytes: 40000, maxOutputTokens: 25000, timeoutMs: 190000,
  transportTimeoutMs: 180000, accessTimeoutMs: 15000 };
export const DOCS = { checkedOn: '2026-10-11', sources: [
  'https://developers.openai.com/api/docs/models/gpt-6-astra',
  'https://developers.openai.com/api/docs/models/gpt-4.1-mini',
  'https://developers.openai.com/api/docs/guides/latest-model',
  'https://developers.openai.com/api/docs/guides/reasoning',
  'https://developers.openai.com/api/docs/guides/structured-outputs',
  'https://developers.openai.com/api/docs/guides/prompt-caching',
] };
export const modelConfig = id => {
  const config = MODELS.find(m => m.id === id);
  if (!config) throw fail('MODEL_NOT_IN_SCOPE');
  return config;
};
export async function cases() {
  return Promise.all(CASE_IDS.map(async id => {
    const fixture = JSON.parse(await fs.readFile(new URL(`./fixtures/${id}.json`, import.meta.url)));
    if (fixture.id !== id) throw fail('FIXTURE_ID_MISMATCH');
    const state = structuredClone(fixture.state), message = state.messages.at(-1);
    // Explicit isolated re-analysis ONLY for the user-selected post-turn multi/3.
    // The original attempt remains in the frozen fixture, never in the live run's claim slot.
    if (fixture.reanalyzeCurrentMessage) delete state.classifications[message.id];
    if (state.classifications[message.id]) throw fail('FIXTURE_ALREADY_ANALYZED');
    return { id, fixture, state, message };
  }));
}
export async function manifestFor() {
  const sources = {};
  for (const file of ['contract', 'classifier', 'memory', 'service', 'store'])
    sources[`phase1/${file}`] = digest(await fs.readFile(new URL(`../../src/engine2-light/${file}.mjs`, import.meta.url), 'utf8'));
  for (const file of ['config.mjs', 'provider.mjs', 'harness.mjs', 'cli.mjs', 'references.json'])
    sources[file] = digest(await fs.readFile(new URL(`./${file}`, import.meta.url), 'utf8'));
  const frozen = await cases();
  return { version: 'phase1e-frozen-1', phase1Version: VERSION, promptVersion: PROMPT_VERSION,
    promptHash: digest(classifierInstructions), schemaHash: digest(classifierSchema), sources,
    cases: frozen.map(c => ({ id: c.id, fixtureHash: digest(c.fixture), stateHash: digest(c.state), messageId: c.message.id })),
    models: MODELS, endpoint: 'https://api.openai.com/v1/responses', limits: LIMITS, docs: DOCS,
    maxCalls: 10, repetitions: 1, order: 'case-major; baseline then Astra',
    policy: 'independent frozen states; no retry/fallback; stop entire run on transport/protocol/budget failure' };
}
export function verifyApproval(approval, manifest, outDir) {
  if (approval?.approved !== true || approval.scopeHash !== digest(manifest)
    || digest(approval.models) !== digest(manifest.models) || approval.maxCalls !== 10
    || !Number.isFinite(approval.maxUsd) || approval.maxUsd <= 0
    || typeof approval.runDirectory !== 'string' || !path.isAbsolute(approval.runDirectory)
    || path.resolve(outDir) !== approval.runDirectory) throw fail('LIVE_BUDGET_APPROVAL_REQUIRED');
}
