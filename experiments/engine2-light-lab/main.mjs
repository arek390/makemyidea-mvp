import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DATA, PORT, scope, fail } from './config.mjs';
import { prepare, authorize, readAuthorization, acquire } from './authorization.mjs';
import { Lab } from './lab.mjs';
import { createServer } from './server.mjs';

export function options(args) {
  const [command, ...rest] = args;
  if (!['prepare', 'authorize', 'serve'].includes(command)) throw fail('USE_PREPARE_AUTHORIZE_OR_SERVE');
  const fields = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (command !== 'authorize' || !['--scope', '--budget'].includes(rest[i]) || !rest[i + 1]
      || fields[rest[i]] !== undefined) throw fail('INVALID_ARGUMENT');
    fields[rest[i]] = rest[i + 1];
  }
  if (command === 'authorize' && (!fields['--scope'] || !fields['--budget'])) throw fail('EXPLICIT_SCOPE_AND_BUDGET_REQUIRED');
  return { command, scopeHash: fields['--scope'], budget: fields['--budget'] };
}
export async function main(args = process.argv.slice(2)) {
  const opts = options(args), spec = await scope();
  if (opts.command === 'prepare') {
    const file = await prepare(spec); console.log(JSON.stringify({ file, scopeHash: spec.scopeHash, initialBudgetUsd: 1.24 }, null, 2)); return;
  }
  if (opts.command === 'authorize') {
    const auth = await authorize(spec, opts); console.log(`Lab access authorized: ${auth.scopeHash}; global ceiling ${(auth.budgetCents / 100).toFixed(2)} USD.`); return;
  }
  // Authorization is Lab-wide, remains valid across conversations and restarts, and is never inherited from Human LIVE.
  const release = await acquire(); let lab, server;
  try {
    const auth = await readAuthorization(spec);
    if (!process.env.OPENAI_API_KEY?.trim()) throw fail('OPENAI_API_KEY_REQUIRED');
    lab = new Lab({ root: DATA, budgetCents: auth.budgetCents, scopeHash: spec.scopeHash, apiKey: process.env.OPENAI_API_KEY });
    await lab.initialize(); server = createServer(lab);
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(PORT, '127.0.0.1', resolve); });
  } catch (e) { await release(); throw e; }
  console.log(`Engine 2 Light Lab: http://127.0.0.1:${PORT}/ — API calls only after a manual message or perspective selection.`);
  let closing = false;
  const close = async () => {
    if (closing) return; closing = true; server.close(); server.closeIdleConnections();
    try { await lab.close(); } catch { process.exitCode = 1; }
    finally { await release(); }
  };
  process.once('SIGINT', close); process.once('SIGTERM', close);
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(e => { console.error(/^[A-Z_0-9]+$/.test(e.code ?? '') ? e.code : 'LAB_START_FAILED'); process.exitCode = 1; });
}
