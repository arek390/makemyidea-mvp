import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { builtinModules } from 'node:module';
import { MODELS } from '../engine2-light-model-ab/config.mjs';
import '../engine2-light-model-ab/transport.mjs';
import { DISCOVERY_FACILITATOR_CONTRACT, DISCOVERY_FACILITATOR_PROMPT_VERSION,
  DISCOVERY_FACILITATOR_SCHEMA_VERSION, DISCOVERY_FACILITATOR_SCHEMA_NAME } from '../engine2-light-phase2b/discovery-facilitator.mjs';
import { DISCOVERY_VERSION } from '../engine2-light-phase2b/discovery.mjs';
import { PROMPT_VERSION } from '../../src/engine2-light/contract.mjs';

export const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(ROOT, '../..');
export const HUMAN_DATA = path.join(ROOT, 'data/human-chat');
export const DEFAULT_PORT = 5193;
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const fail = code => Object.assign(new Error(code), { code });
export const versions = Object.freeze({ configuration: 'human-perspective-discovery-1', memory: DISCOVERY_VERSION,
  contract: DISCOVERY_FACILITATOR_CONTRACT, classifierPrompt: PROMPT_VERSION,
  facilitatorPrompt: DISCOVERY_FACILITATOR_PROMPT_VERSION, facilitatorSchema: DISCOVERY_FACILITATOR_SCHEMA_VERSION,
  schemaName: DISCOVERY_FACILITATOR_SCHEMA_NAME });
export function configuration() {
  // These are experiment safeguards, never Discovery/product completeness rules.
  return { version: versions.configuration, mode: 'live', facilitatorContract: DISCOVERY_FACILITATOR_CONTRACT,
    models: { classifier: 'gpt-6-luna', facilitator: 'gpt-5.4-mini' }, maxTurns: 12,
    limits: { totalUsd: 1.24, sessionUsd: 1.24, classifierUsd: 0.14, facilitatorUsd: 1.10,
      totalCalls: 26, sessionCalls: 26, maxOutputTokens: 6000, maxRequestBytes: 64000,
      maxResponseBytes: 250000, timeoutMs: 180000, messageBytes: 16000 } };
}
export function reservationBounds(config = configuration()) {
  const roles = Object.fromEntries([['classifier', 12], ['facilitator', 14]].map(([role, count]) => {
    const p = MODELS[config.models[role]].pricing;
    const perCallUsd = ((config.limits.maxRequestBytes + 4096) * Math.max(p.input, p.write)
      + config.limits.maxOutputTokens * p.output) / 1e6;
    return [role, { count, perCallUsd, totalUsd: count * perCallUsd }];
  }));
  return { roles, totalUsd: roles.classifier.totalUsd + roles.facilitator.totalUsd };
}
export async function freshJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const handle = await fs.open(file, 'wx', 0o600);
  try { await handle.writeFile(JSON.stringify(value, null, 2) + '\n'); await handle.sync(); }
  finally { await handle.close(); }
}
// Used only by a future explicitly approved launch; does not create an approval or preflight file.
export async function authorizationScope() {
  const sources = {}, builtins = new Set(builtinModules);
  async function visit(file) {
    const actual = await fs.realpath(file), relative = path.relative(REPO, actual);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw fail('DEPENDENCY_OUTSIDE_REPOSITORY');
    if (sources[relative]) return;
    const source = await fs.readFile(actual, 'utf8'); sources[relative] = digest(source);
    if (/\bimport\s*\(/.test(source)) throw fail('UNAUDITED_DYNAMIC_DEPENDENCY');
    for (const [, spec] of source.matchAll(/^\s*(?:import\s+(?:[^;'"`]+?\s+from\s+)?|export\s+(?:\*|\{[^}]*\})\s+from\s+)['"]([^'"]+)['"]/gm)) {
      if (spec.startsWith('node:') || builtins.has(spec)) continue;
      if (!spec.startsWith('.')) throw fail('UNAUDITED_EXTERNAL_DEPENDENCY');
      await visit(path.resolve(path.dirname(actual), spec));
    }
  }
  await visit(path.join(ROOT, 'browser.mjs'));
  for (const file of ['public/index.html', 'public/style.css', 'public/app.js', 'public/ui-state.mjs', 'public/ui.mjs']) {
    sources[path.relative(REPO, path.join(ROOT, file))] = digest(await fs.readFile(path.join(ROOT, file), 'utf8'));
  }
  const manifest = { versions, config: configuration(), dataRoot: HUMAN_DATA, pricing: MODELS,
    policy: { interaction: 'human', sessions: 1, explicitStart: true, automaticMessages: false,
      retryModels: false, readiness: false, credits: 'not implemented', maxTurnsAppliesTo: 'user messages only' },
    sources: Object.fromEntries(Object.entries(sources).sort(([a], [b]) => a.localeCompare(b))) };
  return { manifest, scopeHash: digest(manifest) };
}
