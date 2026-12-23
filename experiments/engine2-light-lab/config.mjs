import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { configuration as humanConfiguration, versions } from '../engine2-light-perspective-discovery/config.mjs';

export { versions };
export const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const DATA = path.join(ROOT, 'data');
export const PORT = 5194;
export const DEFAULT_BUDGET = 1.24;
export const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const fail = code => Object.assign(new Error(code), { code });
export function configuration() {
  const config = humanConfiguration();
  // USD is global; messages, role USD and calls remain capped per conversation.
  // A global call quota would make an otherwise funded multi-session Lab unusable.
  config.limits.totalCalls = Number.MAX_SAFE_INTEGER;
  return config;
}
export async function scope() {
  const sources = {};
  async function visit(file) {
    file = await fs.realpath(file);
    const key = path.relative(path.resolve(ROOT, '../..'), file);
    if (key.startsWith('..') || path.isAbsolute(key)) throw fail('DEPENDENCY_OUTSIDE_REPOSITORY');
    if (sources[key]) return;
    const content = await fs.readFile(file, 'utf8'); sources[key] = hash(content);
    if (/\bimport\s*\(/.test(content)) throw fail('UNAUDITED_DYNAMIC_DEPENDENCY');
    for (const [, spec] of content.matchAll(/^\s*(?:import\s+(?:[^;'"`]+?\s+from\s+)?|export\s+(?:\*|\{[^}]*\})\s+from\s+)['"]([^'"]+)['"]/gm)) {
      if (spec.startsWith('node:')) continue;
      if (file === path.join(ROOT, 'public/app.js') && ['/ui.mjs', '/ui-state.mjs'].includes(spec)) {
        await visit(path.join(ROOT, '../engine2-light-perspective-discovery/public', spec.slice(1))); continue;
      }
      if (!spec.startsWith('.')) throw fail('UNAUDITED_EXTERNAL_DEPENDENCY');
      await visit(path.resolve(path.dirname(file), spec));
    }
  }
  await visit(path.join(ROOT, 'main.mjs'));
  for (const file of ['public/app.js', 'public/index.html', 'public/lab.css', '../engine2-light-perspective-discovery/public/style.css',
    '../engine2-light-perspective-discovery/public/ui.mjs', '../engine2-light-perspective-discovery/public/ui-state.mjs']) await visit(path.join(ROOT, file));
  const manifest = { version: 'engine2-light-lab-1', versions, config: configuration(), dataRoot: DATA, port: PORT,
    policy: { interaction: 'human', automaticMessages: false, retryModels: false, readiness: false,
      authorization: 'persistent Lab access; explicit CLI budget increases', initialMaxUsd: DEFAULT_BUDGET,
      sessionCalls: 26, sessionUserMessages: 12, globalCallQuota: null },
    sources: Object.fromEntries(Object.entries(sources).sort(([a], [b]) => a.localeCompare(b))) };
  return { manifest, scopeHash: hash(manifest) };
}
