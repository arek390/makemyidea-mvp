import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scope as baseScope } from '../engine2-light-phase2b/config.mjs';
import { MODELS, digest, fail, freshJson, readJson } from '../engine2-light-model-ab/config.mjs';
import '../engine2-light-model-ab/transport.mjs';
import { dependencyAudit, sha256 } from './audit.mjs';

export { digest, fail, freshJson, readJson };
export const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(ROOT, '../..');
export const HUMAN_DATA = path.join(ROOT, 'data/human-chat-browser');
export const HUMAN_PREPARED = path.join(ROOT, 'prepared-human-browser');
export function configuration(mode = 'live') {
  if (mode !== 'live') throw fail('HUMAN_LIVE_ONLY');
  return { version: 'human-matrix-exploration-final-1', mode, facilitatorContract: 'v3',
    models: { classifier: 'gpt-6-luna', facilitator: 'gpt-5.4-mini' },
    limits: { totalUsd: 1.24, sessionUsd: 1.24, classifierUsd: 0.14, facilitatorUsd: 1.10,
      totalCalls: 26, sessionCalls: 26, maxOutputTokens: 6000, maxRequestBytes: 64000,
      maxResponseBytes: 250000, timeoutMs: 180000, messageBytes: 16000 }, maxTurns: 12 };
}
export async function preflight() {
  const config = configuration(), base = await baseScope(config, HUMAN_DATA);
  const bounds = {};
  for (const [operation, role, outputTokens] of [
    ['classifier', 'classifier', config.limits.maxOutputTokens],
    ['facilitator', 'facilitator', config.limits.maxOutputTokens],
  ]) {
    const model = config.models[role], profile = MODELS[model], p = profile.pricing;
    const maxCalls = role === 'classifier' ? 12 : 14;
    const perCallUsd = ((config.limits.maxRequestBytes + 4096) * Math.max(p.input, p.write)
      + Math.min(outputTokens, config.limits.maxOutputTokens) * p.output) / 1e6;
    bounds[operation] = { model, profile, budgetRole: role, maxCalls,
      maxOutputTokens: Math.min(outputTokens, config.limits.maxOutputTokens), perCallUsd, totalUsd: perCallUsd * maxCalls };
  }
  const reservationSumUsd = Object.values(bounds).reduce((sum, b) => sum + b.totalUsd, 0);
  if (reservationSumUsd > config.limits.totalUsd || bounds.classifier.totalUsd > config.limits.classifierUsd
    || bounds.facilitator.totalUsd > config.limits.facilitatorUsd) throw fail('PREFLIGHT_BUDGET_TOO_SMALL');
  const graph = await dependencyAudit(path.join(ROOT, 'browser.mjs'), REPO);
  const sourceSha256 = { ...graph.sourceSha256 };
  for (const file of ['prepare.mjs', 'run-live.sh', 'TESTER-GUIDE.txt', 'public/app.js', 'public/index.html', 'public/style.css']) {
    sourceSha256[path.relative(REPO, path.join(ROOT, file))] = sha256(await fs.readFile(path.join(ROOT, file)));
  }
  const runtimeManifest = { ...base.manifest, bounds,
    reservationScenario: { userTurns: 12, controlEvents: 2, llmCalls: 26 },
    policy: { sessions: 1, retry: false, fallback: false, escalation: false,
      history: 'Current natural human conversation only; no imported LIVE history or scripted messages.',
      turnDefinition: 'maxTurns=12 limits user messages only; perspective controls are counted separately. Normal message: 2 calls; control: 1 call. Both remain subject to the 26-call and role/session/total USD limits.',
      reservationCoverage: 'Reservation scenario covers 12 user messages and 2 controls (12 classifier and 14 facilitator calls). It is not a control-event quota; additional controls share the same 26-call and USD limits and can stop the run earlier.',
      facilitation: 'Enrich the matrix; the user decides when to stop exploration. No readiness evaluation.',
      admission: 'Keep accepted changes and diagnostics; no semantic repairs or generated replacement facts.' } };
  const runtime = { manifest: runtimeManifest, scopeHash: digest(runtimeManifest), reservationSumUsd };
  const manifest = { version: 'human-chat-browser-1', runtime,
    sourceSha256: Object.fromEntries(Object.entries(sourceSha256).sort(([a], [b]) => a.localeCompare(b))),
    dependencyEdges: graph.edges,
    policy: { interaction: 'human', scenario: null, reliability: 'observational',
      launcher: 'Human LIVE only; no demo, fixtures, CLI replay or fixed-replay entry point.',
      browser: 'Safari', explicitStart: true, defaultPort: 5192,
      dataRoot: HUMAN_DATA, reuseRun: false,
      exports: ['sessions', 'control', 'wire', 'turns', 'browser', 'browser-finish'] } };
  return { manifest, scopeHash: digest(manifest) };
}
