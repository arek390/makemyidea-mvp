import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { preflight, runExperiment, replay } from './harness.mjs';

export async function main(args = process.argv.slice(2)) {
  const [command, ...rest] = args, flags = {};
  if (!['preflight', 'offline', 'live', 'replay'].includes(command)) throw Error('INVALID_COMMAND');
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i];
    if (!['--out', '--approval'].includes(key) || flags[key] || !rest[i + 1] || rest[i + 1].startsWith('--')) throw Error('INVALID_ARGUMENTS');
    flags[key] = rest[i + 1];
  }
  if (!flags['--out'] || (command !== 'live' && flags['--approval'])) throw Error('INVALID_ARGUMENTS');
  let result;
  if (command === 'preflight') result = await preflight(flags['--out']);
  else if (command === 'replay') result = await replay(flags['--out']);
  else result = await runExperiment({ outDir: flags['--out'], mode: command,
    approval: flags['--approval'] ? JSON.parse(await fs.readFile(flags['--approval'])) : null,
    apiKey: command === 'live' ? process.env.OPENAI_API_KEY : undefined });
  console.log(JSON.stringify(result, null, 2));
  return result.status === 'stopped' || result.mismatches?.length || result.incomplete?.length ? 1 : 0;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
  .then(code => { process.exitCode = code; }).catch(error => {
    console.error(/^[A-Z_]+$/.test(error.message) ? error.message : error.code ?? 'EXPERIMENT_FAILED'); process.exitCode = 1;
  });
