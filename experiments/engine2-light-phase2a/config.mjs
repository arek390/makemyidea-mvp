import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION, classifierInstructions, classifierSchema } from '../../src/engine2-light/contract.mjs';
import { facilitatorInstructions, FACILITATOR_VERSION } from './facilitator.mjs';

export const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const VERSION_2A = 'engine2-light-natural-chat-1';
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const fail = code => Object.assign(new Error(code), { code });
export const PROFILES = {
  'gpt-6-astra': { reasoning: 'medium', pricing: { input: 10, cached: 1, write: 12.5, output: 50 } },
  'gpt-4.1-mini-2025-04-14': { reasoning: null, pricing: { input: .4, cached: .1, write: .4, output: 1.6 } },
};
export function configuration(env = {}) {
  const numeric = (name, fallback) => {
    const value = Number(env[name] ?? fallback);
    if (!Number.isFinite(value) || value <= 0) throw fail('INVALID_LIMIT');
    return value;
  };
  const model = role => {
    const name = env[`LIGHT_${role}_MODEL`] || 'gpt-6-astra';
    if (!Object.hasOwn(PROFILES, name)) throw fail('UNSUPPORTED_MODEL');
    return name;
  };
  const config = { version: VERSION_2A, mode: env.LIGHT_MODE || 'mock',
    models: { classifier: model('CLASSIFIER'), facilitator: model('FACILITATOR') },
    limits: { sessionUsd: numeric('LIGHT_SESSION_USD', 5), classifierUsd: numeric('LIGHT_CLASSIFIER_USD', 3),
      facilitatorUsd: numeric('LIGHT_FACILITATOR_USD', 3), totalUsd: numeric('LIGHT_TOTAL_USD', 10),
      sessionCalls: 40, totalCalls: 80, maxOutputTokens: 6000, maxRequestBytes: 64000,
      maxResponseBytes: 250000, timeoutMs: 180000, messageBytes: 16000 },
  };
  if (!['mock', 'live'].includes(config.mode)) throw fail('INVALID_MODE');
  return config;
}
export async function scope(config, dataRoot) {
  const sources = {};
  for (const file of ['config.mjs', 'facilitator.mjs', 'transport.mjs', 'engine.mjs', 'server.mjs',
    '../../src/engine2-light/contract.mjs', '../../src/engine2-light/classifier.mjs',
    '../../src/engine2-light/memory.mjs', '../../src/engine2-light/service.mjs', '../../src/engine2-light/store.mjs']) {
    sources[file] = digest(await fs.readFile(path.join(ROOT, file), 'utf8'));
  }
  const manifest = { config, dataRoot: path.resolve(dataRoot), profiles: PROFILES, sources,
    classifierVersion: VERSION, classifierPromptHash: digest(classifierInstructions), schemaHash: digest(classifierSchema),
    facilitatorVersion: FACILITATOR_VERSION, facilitatorPromptHash: digest(facilitatorInstructions) };
  return { manifest, scopeHash: digest(manifest) };
}
export function checkApproval(approval, prepared) {
  if (approval?.approved !== true || approval.scopeHash !== prepared.scopeHash
    || approval.maxUsd !== prepared.manifest.config.limits.totalUsd
    || approval.maxCalls !== prepared.manifest.config.limits.totalCalls
    || approval.dataRoot !== prepared.manifest.dataRoot) throw fail('APPROVAL_REQUIRED_OR_MISMATCH');
}
