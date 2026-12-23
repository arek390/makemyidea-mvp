import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scope as baseScope } from '../engine2-light-phase2b/config.mjs';
import { MODELS, digest, fail, freshJson, readJson } from '../engine2-light-model-ab/config.mjs';
import '../engine2-light-model-ab/transport.mjs'; // Stable isolated profile registry for every entry point.
export { digest, fail, freshJson, readJson };
export const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const DATA = path.join(ROOT, 'data/live-second');
export const DATA_V3 = path.join(ROOT, 'data/live-perspectives');
export const SESSION_KEY = 'natural-vclamp-one-session';
export function configuration(mode = 'live', contract = 'v2') {
  if (!['live', 'mock'].includes(mode)) throw fail('INVALID_MODE');
  if (!['v2', 'v3'].includes(contract)) throw fail('INVALID_FACILITATOR_CONTRACT');
  return { version: 'natural-e2e-pilot-1', mode, ...(contract === 'v3' ? { facilitatorContract: 'v3' } : {}),
    models: { classifier: 'gpt-6-luna', facilitator: 'gpt-5.4-mini' },
    limits: { totalUsd: 1.08, sessionUsd: 1.08, classifierUsd: .14, facilitatorUsd: .94,
      totalCalls: 24, sessionCalls: 24, maxOutputTokens: 6000, maxRequestBytes: 64000,
      maxResponseBytes: 250000, timeoutMs: 180000, messageBytes: 16000 }, maxTurns: 12 };
}
export async function preflight(dataRoot = DATA, mode = 'live', contract = 'v2') {
  const config = configuration(mode, contract), base = await baseScope(config, dataRoot), sources = {};
  for (const f of ['replay-compatibility.mjs', 'config.mjs', 'pilot.mjs', 'cli.mjs', 'replay.mjs',
    '../engine2-light-model-ab/config.mjs', '../engine2-light-model-ab/transport.mjs',
    '../engine2-light-model-ab/admission.mjs', '../engine2-light-model-ab/evaluation.mjs'])
    sources[f] = digest(await fs.readFile(path.join(ROOT, f), 'utf8'));
  const bounds = Object.fromEntries(Object.entries(config.models).map(([role, model]) => {
    const p = MODELS[model].pricing;
    const perCall = ((config.limits.maxRequestBytes + 4096) * Math.max(p.input, p.write)
      + config.limits.maxOutputTokens * p.output) / 1e6;
    return [role, { model, profile: MODELS[model], perCallUsd: perCall, maxCalls: 12, totalUsd: perCall * 12 }];
  }));
  const testerMaterials = {};
  for (const file of ['TESTER-GUIDE.md', 'first-message.txt']) testerMaterials[file] = digest(await fs.readFile(path.join(ROOT,file),'utf8'));
  const manifest = { ...base.manifest, version: 'natural-e2e-pilot-1', sources: { ...base.manifest.sources, pilot: sources }, testerMaterials,
    maxTurns: 12, sessionKey: SESSION_KEY, bounds,
    policy: { sessions: 1, retry: false, fallback: false, escalation: false,
      admissionFailure: 'stop and mark E2E unreliable; no semantic repairs',
      history: 'current session only; no fixture imports in live', manualScores: 'unfilled' } };
  return { manifest, scopeHash: digest(manifest), reservationSumUsd: Object.values(bounds).reduce((sum, b) => sum + b.totalUsd, 0) };
}
export function checkApproval(approval, spec) {
  if (approval?.approved !== true || approval.scopeHash !== spec.scopeHash || approval.maxUsd !== 1.08
    || approval.maxCalls !== 24 || approval.dataRoot !== (spec.manifest.config.facilitatorContract === 'v3' ? DATA_V3 : DATA)) throw fail('APPROVAL_REQUIRED_OR_MISMATCH');
}
export async function prepare(contract = 'v2') {
  const spec = await preflight(contract === 'v3' ? DATA_V3 : DATA, 'live', contract), dir = path.join(ROOT, contract === 'v3' ? 'prepared-perspectives' : 'prepared-second');
  await fs.mkdir(dir);
  await freshJson(path.join(dir, 'preflight.json'), spec);
  await freshJson(path.join(dir, 'approval.NOT-APPROVED.json'), { approved: false, scopeHash: spec.scopeHash,
    maxUsd: 1.08, maxCalls: 24, dataRoot: spec.manifest.dataRoot });
  return spec;
}
