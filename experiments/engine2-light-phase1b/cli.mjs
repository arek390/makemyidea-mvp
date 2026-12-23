import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { preflight, replay, runExperiment } from './harness.mjs';

export async function main(args = process.argv.slice(2)) {
  const [command, ...rest] = args;
  if (!['preflight', 'offline', 'live', 'replay'].includes(command)) throw Error('COMMAND_REQUIRED: preflight | offline | live | replay');
  const flags = {};
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i]?.replace(/^--/, '');
    if (!['scope', 'out', 'approval'].includes(key) || flags[key] !== undefined || !rest[i + 1] || rest[i + 1].startsWith('--')) throw Error('INVALID_ARGUMENTS');
    flags[key] = rest[i + 1];
  }
  if (!flags.out) throw Error('OUT_DIRECTORY_REQUIRED');
  if (command === 'replay') {
    if (flags.scope || flags.approval) throw Error('INVALID_REPLAY_ARGUMENTS');
    const result = await replay(flags.out); console.log(JSON.stringify(result, null, 2));
    return result.mismatches.length || result.incomplete.length ? 1 : 0;
  }
  if (!['pilot', 'full', 'phase1c-smoke'].includes(flags.scope)) throw Error('EXPLICIT_SCOPE_REQUIRED: pilot | full | phase1c-smoke');
  if (command !== 'live' && flags.approval) throw Error('APPROVAL_ONLY_FOR_LIVE');
  if (command === 'preflight') {
    const result = await preflight(flags.scope, flags.out);
    console.log(JSON.stringify({ calls: result.calls, scopeHash: result.scopeHash, estimatedUsd: result.estimatedUsd,
      expectedRangeUsd: result.expectedRangeUsd, reservationSumForFixtureRequestsUsd: result.reservationSumForFixtureRequestsUsd,
      configuredWorstCaseUsd: result.configuredWorstCaseUsd }, null, 2));
    return 0;
  }
  const approval = command === 'live' && flags.approval ? JSON.parse(await fs.readFile(flags.approval, 'utf8')) : null;
  const result = await runExperiment({ scope: flags.scope, outDir: flags.out, mode: command,
    approval, apiKey: command === 'live' ? process.env.OPENAI_API_KEY : undefined });
  console.log(JSON.stringify(result, null, 2));
  return result.status === 'completed' ? 0 : 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(code => { process.exitCode = code; }).catch(error => {
    // CLI arguments/FS errors can contain arbitrary paths, never dump env or stack/request objects.
    const safe = /^[A-Z_]+(?::[ a-z|]+)?$/.test(error.message) ? error.message : (error.code || 'EXPERIMENT_FAILED');
    console.error(safe); process.exitCode = 1;
  });
}
