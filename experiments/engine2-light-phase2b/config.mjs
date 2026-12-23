import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION, classifierInstructions, classifierSchema } from '../../src/engine2-light/contract.mjs';
import { facilitatorSchemaV3 } from './perspectives.mjs';
import { facilitatorSchema, PROBLEM_VERSION } from './problems.mjs';
import { facilitatorInstructions, FACILITATOR_VERSION, facilitatorInstructionsV3, FACILITATOR_VERSION_V3 } from './facilitator.mjs';
import { DISCOVERY_FACILITATOR_CONTRACT, DISCOVERY_FACILITATOR_PROMPT_VERSION,
  discoveryFacilitatorSchema, discoveryFacilitatorInstructions } from './discovery-facilitator.mjs';

export const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const VERSION_2B = 'engine2-light-natural-chat-2';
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
  const config = { version: VERSION_2B, mode: env.LIGHT_MODE || 'mock',
    models: { classifier: model('CLASSIFIER'), facilitator: model('FACILITATOR') },
    limits: { sessionUsd: numeric('LIGHT_SESSION_USD', 3), classifierUsd: numeric('LIGHT_CLASSIFIER_USD', 1.5),
      facilitatorUsd: numeric('LIGHT_FACILITATOR_USD', 1.5), totalUsd: numeric('LIGHT_TOTAL_USD', 3),
      sessionCalls: 40, totalCalls: 80, maxOutputTokens: 6000, maxRequestBytes: 64000,
      maxResponseBytes: 250000, timeoutMs: 180000, messageBytes: 16000 },
  };
  if (env.LIGHT_FACILITATOR_CONTRACT && !['v2', 'v3', DISCOVERY_FACILITATOR_CONTRACT].includes(env.LIGHT_FACILITATOR_CONTRACT)) throw fail('INVALID_FACILITATOR_CONTRACT');
  if (env.LIGHT_FACILITATOR_CONTRACT === 'v3') config.facilitatorContract = 'v3';
  if (env.LIGHT_FACILITATOR_CONTRACT === DISCOVERY_FACILITATOR_CONTRACT) config.facilitatorContract = DISCOVERY_FACILITATOR_CONTRACT;
  if (!['mock', 'live'].includes(config.mode)) throw fail('INVALID_MODE');
  return config;
}
export async function scope(config, dataRoot) {
  const sources = {};
  for (const file of ['perspectives.mjs', 'config.mjs', 'problems.mjs', 'facilitator.mjs', 'transport.mjs', 'engine.mjs', 'accounting.mjs', 'server.mjs',
    ...(config.facilitatorContract === DISCOVERY_FACILITATOR_CONTRACT ? ['discovery.mjs', 'discovery-facilitator.mjs', 'discovery-runtime.mjs'] : []),
    '../../src/engine2-light/contract.mjs', '../../src/engine2-light/classifier.mjs',
    '../../src/engine2-light/memory.mjs', '../../src/engine2-light/service.mjs', '../../src/engine2-light/store.mjs']) {
    sources[file] = digest(await fs.readFile(path.join(ROOT, file), 'utf8'));
  }
  const v3 = config.facilitatorContract === 'v3';
  const discovery = config.facilitatorContract === DISCOVERY_FACILITATOR_CONTRACT;
  const manifest = { config, dataRoot: path.resolve(dataRoot), profiles: PROFILES, sources,
    classifierVersion: VERSION, classifierPromptHash: digest(classifierInstructions), schemaHash: digest(classifierSchema),
    problemVersion: PROBLEM_VERSION,
    facilitatorSchemaHash: digest(discovery ? discoveryFacilitatorSchema : v3 ? facilitatorSchemaV3 : facilitatorSchema),
    facilitatorVersion: discovery ? DISCOVERY_FACILITATOR_PROMPT_VERSION : v3 ? FACILITATOR_VERSION_V3 : FACILITATOR_VERSION,
    facilitatorPromptHash: digest(discovery ? discoveryFacilitatorInstructions : v3 ? facilitatorInstructionsV3 : facilitatorInstructions) };
  return { manifest, scopeHash: digest(manifest) };
}
export function checkApproval(approval, prepared) {
  if (approval?.approved !== true || approval.scopeHash !== prepared.scopeHash
    || approval.maxUsd !== prepared.manifest.config.limits.totalUsd
    || approval.maxCalls !== prepared.manifest.config.limits.totalCalls
    || approval.dataRoot !== prepared.manifest.dataRoot) throw fail('APPROVAL_REQUIRED_OR_MISMATCH');
}
