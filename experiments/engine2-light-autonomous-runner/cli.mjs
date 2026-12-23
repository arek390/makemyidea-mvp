import path from 'node:path';
import { prepare, verify, readJson, checkApproval, DEFAULT_PREPARED, DEFAULT_RUN, fail } from './config.mjs';
import { run } from './runner.mjs';
import { replay } from './replay.mjs';

const [command, ...args] = process.argv.slice(2);
function option(name) { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; }
async function main() {
  if (command === 'preflight') {
    const spec = await prepare(option('--run') ?? DEFAULT_RUN, option('--out') ?? DEFAULT_PREPARED);
    console.log(JSON.stringify({ scopeHash: spec.scopeHash, reservationSumUsd: spec.reservationSumUsd,
      limits: spec.manifest.base.manifest.config.limits, approved: false }, null, 2)); return;
  }
  if (command === 'replay') {
    if (!option('--run')) throw fail('RUN_PATH_REQUIRED');
    const result = await replay(path.resolve(option('--run')));
    console.log(JSON.stringify(result, null, 2)); if (!result.complete) process.exitCode = 1; return;
  }
  if (!['verify', 'auto-test'].includes(command)) throw fail('USE_PREFLIGHT_VERIFY_AUTO_TEST_OR_REPLAY');
  const mode = option('--mode') ?? 'mock';
  let spec, approval;
  if (command === 'verify' || mode === 'live') {
    const prepared = option('--prepared') ?? DEFAULT_PREPARED;
    spec = await verify(await readJson(path.join(prepared, 'preflight.json')));
    if (option('--approval')) { approval = await readJson(option('--approval')); checkApproval(approval, spec); }
  }
  if (command === 'verify') { console.log(JSON.stringify({ scopeHash: spec.scopeHash, approvalValid: Boolean(approval) })); return; }
  const root = mode === 'live' ? spec.manifest.base.manifest.dataRoot : option('--run');
  if (!root) throw fail('RUN_PATH_REQUIRED');
  if (mode === 'live' && option('--run') && path.resolve(option('--run')) !== root) throw fail('SCOPE_CHANGED');
  const abort = new AbortController(), interrupt = () => abort.abort();
  process.on('SIGINT', interrupt); process.on('SIGTERM', interrupt);
  try {
    console.log(`START auto-test ${mode}; ${root}; no retry / fallback / resume.`);
    const result = await run({ root, mode, spec, approval, apiKey: mode === 'live' ? process.env.OPENAI_API_KEY : undefined,
      signal: abort.signal, onProgress: row => console.log(JSON.stringify(row)) });
    console.log(JSON.stringify({ end: result.stop, usage: result.summary.usage, report: path.join(root, 'report.md') }, null, 2));
    if (!['MODEL_READY', 'TESTER_FACT_QUEUE_EXHAUSTED', 'TESTER_UNKNOWN_LIMIT', 'TESTER_REPETITION_LIMIT', 'TURN_LIMIT'].includes(result.stop.reason)) process.exitCode = 1;
  } finally { process.removeListener('SIGINT', interrupt); process.removeListener('SIGTERM', interrupt); }
}
await main().catch(e => { console.error(/^[A-Z_]+$/.test(e.code ?? '') ? e.code : 'AUTO_RUNNER_ERROR'); process.exitCode = 1; });
