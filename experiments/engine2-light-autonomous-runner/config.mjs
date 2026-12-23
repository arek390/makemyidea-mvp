import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { preflight as pilotPreflight, digest, fail, freshJson, readJson } from '../engine2-light-natural-e2e/config.mjs';
import { materials, POLICY } from './tester.mjs';
export { digest, fail, freshJson, readJson };
export const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_RUN = path.join(ROOT, 'data/auto-first');
export const DEFAULT_PREPARED = path.join(ROOT, 'prepared/auto-first');
export async function preflight(root = DEFAULT_RUN, mode = 'live') {
  const base = await pilotPreflight(path.resolve(root), mode), sources = {};
  for (const file of ['config.mjs', 'tester.mjs', 'runner.mjs', 'replay.mjs', 'report.mjs', 'cli.mjs'])
    sources[file] = digest(await fs.readFile(path.join(ROOT, file), 'utf8'));
  const material = await materials();
  const manifest = { version: 'natural-e2e-auto-1', base, sources,
    tester: { policy: POLICY, materialHash: digest(material) }, approval: 'one fresh directory; never self-approved' };
  return { manifest, scopeHash: digest(manifest), reservationSumUsd: base.reservationSumUsd };
}
export function template(spec) {
  const { config, dataRoot } = spec.manifest.base.manifest;
  return { version: 'natural-e2e-auto-approval-1', approved: false, scopeHash: spec.scopeHash,
    maxUsd: config.limits.totalUsd, maxCalls: config.limits.totalCalls, maxTurns: config.maxTurns, dataRoot };
}
export function checkApproval(approval, spec) {
  if (spec.manifest.base.manifest.config.mode !== 'live') throw fail('LIVE_SCOPE_REQUIRED');
  try { assert.deepEqual(approval, { ...template(spec), approved: true }); }
  catch { throw fail('APPROVAL_REQUIRED_OR_MISMATCH'); }
}
export async function verify(spec) {
  const { dataRoot, config } = spec.manifest.base.manifest;
  if (digest(spec) !== digest(await preflight(dataRoot, config.mode))) throw fail('SCOPE_CHANGED');
  return spec;
}
export async function prepare(root = DEFAULT_RUN, out = DEFAULT_PREPARED) {
  const spec = await preflight(root);
  try { await fs.lstat(root); throw fail('RUN_ALREADY_EXISTS'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  await fs.mkdir(path.dirname(path.resolve(out)), { recursive: true });
  await fs.mkdir(out, { mode: 0o700 });
  await freshJson(path.join(out, 'preflight.json'), spec);
  await freshJson(path.join(out, 'approval.NOT-APPROVED.json'), template(spec));
  return spec;
}
