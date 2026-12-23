// Consolidate existing OFFLINE artifacts. Does not instantiate any provider.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scenarios } from './scenarios.mjs';
import { VERSION, schemas } from './contracts.mjs';
import { faultProbes } from './faults.mjs';
import { writeJson } from './harness.mjs';
const root = path.dirname(fileURLToPath(import.meta.url));
const [baselineDir, omissionDir] = process.argv.slice(2);
if (!baselineDir || !omissionDir) throw new Error('Provide baseline and omission run directories');
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const aggregate = x => {
  if (x.live || x.summaries.some(s => s.mode !== 'controlled')) throw new Error('OFFLINE_ONLY');
  return {
    profile: x.profile, calls: x.budget.calls, caseCount: x.summaries.length,
    rows: ['A', 'B', 'C'].flatMap(variant => ['full', 'window4'].map(contextMode => {
      const selected = x.summaries.filter(s => s.variant === variant && s.contextMode === contextMode);
      const sum = key => selected.reduce((n, s) => n + s[key], 0);
      return { variant, contextMode, turns: sum('turns'), technicalErrors: selected.flatMap(s => s.errors.map(e => ({ scenario: s.scenario, ...e }))),
        fixtureFailureTurns: selected.flatMap(s => s.fixtureFailures.map(e => ({ scenario: s.scenario, ...e }))),
        requestBytes: sum('requestBytes'), fixtureOutputBytes: sum('fixtureOutputBytes'), estimatedInputTokens: sum('estimatedInputTokens'),
        conservativeReservationSumUsd: sum('reservedUpperEstimateUsd') };
    })),
  };
};
const baseline = await read(path.join(baselineDir, 'summary.json'));
const omission = await read(path.join(omissionDir, 'summary.json'));
if (baseline.profile !== 'baseline' || omission.profile !== 'omission' || JSON.stringify(baseline.manifest) !== JSON.stringify(omission.manifest)) throw new Error('INCOMPARABLE_OFFLINE_RUNS');
const out = path.join(root, 'results');
await fs.mkdir(out, { recursive: true });
await writeJson(path.join(out, 'offline-summary.json'), {
  version: VERSION, generatedAt: new Date().toISOString(), node: process.version,
  evidence: 'controlled-fixture-only; no live LLM; no measured API tokens/cost/latency',
  semanticEvaluation: 'unreviewed', cases: scenarios.map(s => ({ id: s.id, turns: s.turns.length, checkpoints: s.checkpoints })),
  baseline: aggregate(baseline), omission: aggregate(omission), faultProbes: faultProbes(),
  liveFullPreflight: await read(path.join(root, 'runs/preflight-full/preflight.json')),
  livePilotPreflight: await read(path.join(root, 'runs/preflight-pilot/preflight.json')),
});
await writeJson(path.join(out, 'contracts.json'), { version: VERSION, schemas });
console.log(JSON.stringify({ outDir: out, calls: 0, semanticEvaluation: 'unreviewed' }));
