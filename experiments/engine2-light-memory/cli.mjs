import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scenarios, referenceCheckpoints, publicScenario } from './scenarios.mjs';
import { VARIANTS } from './contracts.mjs';
import { manifestFor, digest, replayCase, runSuite, writeJson } from './harness.mjs';
import { cost, LIMITS } from './providers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
function argumentsOf(argv) {
  const [command = 'offline', ...args] = argv;
  const result = { command };
  for (let i = 0; i < args.length; i += 2) {
    if (!args[i].startsWith('--') || !args[i + 1] || args[i + 1].startsWith('--')) throw new Error('Expected --option value');
    const key = args[i].slice(2);
    if (!['out', 'scenarios', 'variants', 'contexts', 'repetitions', 'approval', 'profile', 'variant'].includes(key) || key in result) throw new Error('UNKNOWN_OR_DUPLICATE_OPTION');
    result[key] = args[i + 1];
  }
  return result;
}
const select = (text, allowed) => {
  const values = text ? text.split(',') : allowed;
  if (!values.length || new Set(values).size !== values.length || values.some(v => !allowed.includes(v))) throw new Error('INVALID_SELECTION');
  return values;
};
const options = argumentsOf(process.argv.slice(2));
if (!['offline', 'preflight', 'live', 'replay', 'export'].includes(options.command)) throw new Error('UNKNOWN_COMMAND');
const selected = select(options.scenarios, scenarios.map(s => s.id)).map(id => scenarios.find(s => s.id === id));
const variants = select(options.variants, VARIANTS), contextModes = select(options.contexts, ['full', 'window4']);
const repetitions = Number(options.repetitions || 1);
if (!Number.isSafeInteger(repetitions) || repetitions < 1 || repetitions > 10) throw new Error('INVALID_REPETITIONS');
const profile = options.profile || 'baseline';
if (!['baseline', 'omission'].includes(profile) || (options.command === 'live' && profile !== 'baseline')) throw new Error('INVALID_PROFILE');
const scope = { scenarios: selected, variants, contextModes, repetitions };
const manifest = manifestFor(scope);
const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
const outDir = path.resolve(options.out || path.join(here, 'runs', `${options.command}-${profile}-${stamp}`));
await fs.mkdir(path.dirname(outDir), { recursive: true });

if (options.command === 'replay') {
  if (!options.out || !VARIANTS.includes(options.variant)) throw new Error('REPLAY_REQUIRES_OUT_AND_VARIANT');
  const replay = await replayCase(outDir, options.variant);
  console.log(JSON.stringify(replay, null, 2));
  if (replay.mismatches.length) process.exitCode = 1;
} else if (options.command === 'export') {
  await fs.mkdir(outDir);
  for (const scenario of selected) await writeJson(path.join(outDir, `${scenario.id}.json`), {
    ...publicScenario(scenario), checkpoints: referenceCheckpoints(scenario), rubric: scenario.rubric,
  });
  console.log(JSON.stringify({ outDir, scenarios: selected.length, calls: 0 }));
} else if (options.command === 'preflight') {
  await fs.mkdir(outDir);
  const maxPerCall = cost(LIMITS.maxRequestBytes + 4096, LIMITS.maxOutputTokens);
  await writeJson(path.join(outDir, 'preflight.json'), {
    manifest, scopeHash: digest(manifest), calls: 0,
    planningRangeUsd: [cost(4000, 800), cost(12000, 3500)].map(perCall => perCall * manifest.maxCalls),
    operationalReservationCeilingUsd: maxPerCall * manifest.maxCalls,
    note: 'Planning range is an assumption, not measured tokens. Price/caching/account availability require recheck before live.',
  });
  await writeJson(path.join(outDir, 'approval.NOT-APPROVED.json'), { approved: false, scopeHash: digest(manifest), maxUsd: null, maxCalls: manifest.maxCalls });
  console.log(JSON.stringify({ outDir, calls: 0, proposedLiveCalls: manifest.maxCalls, approval: 'not_granted' }));
} else {
  const approval = options.approval ? JSON.parse(await fs.readFile(options.approval, 'utf8')) : null;
  const summary = await runSuite({ ...scope, outDir, live: options.command === 'live', approval, profile });
  console.log(JSON.stringify({ outDir, mode: summary.live ? 'live' : 'controlled', calls: summary.budget.calls,
    status: summary.status, stopReason: summary.stopReason, unattemptedCalls: summary.unattemptedCalls,
    technicalErrors: summary.summaries.reduce((n, s) => n + s.errors.length, 0),
    fixtureFailureTurns: summary.summaries.reduce((n, s) => n + (s.fixtureFailures?.length || 0), 0),
    semanticEvaluation: 'unreviewed' }, null, 2));
  if (summary.stopReason) process.exitCode = 1;
}
