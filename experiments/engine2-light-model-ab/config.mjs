import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
export { digest, fail } from '../engine2-light-phase2b/config.mjs';
export const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(ROOT, '../..');
export const MODELS = {
  'gpt-6-astra': { reasoning: 'medium', pricing: { input: 10, cached: 1, write: 12.5, output: 50 } },
  'gpt-6.1-sol': { reasoning: 'medium', pricing: { input: 2, cached: .1, write: 2.5, output: 10 } },
  'gpt-6-luna': { reasoning: 'medium', pricing: { input: .1, cached: .01, write: .125, output: .5 } },
  'gpt-5.4-mini': { reasoning: 'medium', pricing: { input: .75, cached: .075, write: .75, output: 4.5 } },
};
export const VARIANTS = { A: ['gpt-6-astra', 'gpt-6-astra'], B: ['gpt-6-luna', 'gpt-6.1-sol'],
  C: ['gpt-6-luna', 'gpt-5.4-mini'], D: ['gpt-6-luna', 'gpt-6-luna'] };
export const LIMITS = { maxOutputTokens: 6000, maxRequestBytes: 64000, maxResponseBytes: 250000, timeoutMs: 180000 };
export const SOURCE = 'experiments/engine2-light-phase2b/data/live-first';
export const EXPECTED = { calls: 14, userTurns: 7, usd: 1.4735745, classifierUsd: .5784855,
  facilitatorUsd: .895089, inputTokens: 100523, outputTokens: 10114, reasoningTokens: 1312 };
export const DOCS = { checkedOn: '2026-10-12', sources: [
  'https://developers.openai.com/api/docs/pricing',
  'https://developers.openai.com/api/docs/models/gpt-6.1-sol',
  'https://developers.openai.com/api/docs/models/gpt-6-luna',
  'https://developers.openai.com/api/docs/models/gpt-5.4-mini',
  'https://developers.openai.com/api/docs/guides/prompt-caching',
], miniCacheWrite: 'No additional write charge; missing write count normalized to zero for accounting only; reported usage retained.',
  miniReturnedModels: ['gpt-5.4-mini', 'gpt-5.4-mini-2026-03-17'] };
export const readJson = async file => JSON.parse(await fs.readFile(file, 'utf8'));
// New artifact only. Existing directories/runs are never reused for a paid execution.
export async function freshJson(file, value) {
  const handle = await fs.open(file, 'wx', 0o600);
  try { await handle.writeFile(JSON.stringify(value, null, 2) + '\n'); await handle.sync(); } finally { await handle.close(); }
  const directory = await fs.open(path.dirname(file), 'r');
  try { await directory.sync(); } finally { await directory.close(); }
}
