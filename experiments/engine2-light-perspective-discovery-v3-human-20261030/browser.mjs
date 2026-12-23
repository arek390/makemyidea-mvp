import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { HUMAN_DATA, DEFAULT_PORT, configuration, authorizationScope, versions, freshJson, fail } from './config.mjs';
import { HumanDiscoveryEngine, HumanDiscoverySession, liveAdapter } from './human.mjs';
import { createServer } from './server.mjs';

export function expectedApproval(spec) {
  return { version: 'human-discovery-approval-1', approved: true, scopeHash: spec.scopeHash,
    maxUsd: 1.24, maxCalls: 26, maxTurns: 12, classifierUsd: 0.14, facilitatorUsd: 1.10, dataRoot: HUMAN_DATA };
}
export function verifyApproval(approval, spec) {
  try { assert.deepEqual(approval, expectedApproval(spec)); }
  catch { throw fail('APPROVAL_REQUIRED_OR_MISMATCH'); }
}
export async function openHumanChat({ approval, apiKey } = {}) {
  if (approval?.approved !== true) throw fail('APPROVAL_REQUIRED_OR_MISMATCH');
  const spec = await authorizationScope(); verifyApproval(approval, spec);
  if (!apiKey?.trim()) throw fail('OPENAI_API_KEY_REQUIRED');
  await fs.mkdir(HUMAN_DATA, { recursive: true, mode: 0o700 });
  const lock = path.join(HUMAN_DATA, 'server.lock');
  try { await fs.mkdir(lock, { mode: 0o700 }); } catch { throw fail('DATA_DIRECTORY_IN_USE'); }
  try {
    const manifest = path.join(HUMAN_DATA, 'human-manifest.json');
    try { await freshJson(manifest, spec); }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { assert.deepEqual(JSON.parse(await fs.readFile(manifest, 'utf8')), spec); }
      catch { throw fail('DATA_CONFIG_MISMATCH'); }
    }
    const approvalFile = path.join(HUMAN_DATA, 'approval.json');
    try { await freshJson(approvalFile, approval); }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      verifyApproval(JSON.parse(await fs.readFile(approvalFile, 'utf8')), spec);
    }
    const engine = new HumanDiscoveryEngine({ root: HUMAN_DATA, config: configuration() });
    engine.authorizationScopeHash = spec.scopeHash;
    engine.adapter = liveAdapter(engine, apiKey);
    await engine.initialize();
    const view = await engine.create(`human-discovery-${spec.scopeHash}`);
    const session = new HumanDiscoverySession(engine, view.session.id); await session.initialize();
    session.release = () => fs.rmdir(lock);
    return session;
  } catch (e) { await fs.rmdir(lock); throw e; }
}
export function launchOptions(args) {
  if (args[0] !== 'live') throw fail('USE_LIVE_AFTER_SEPARATE_APPROVAL');
  const values = {};
  for (let i = 1; i < args.length; i += 2) {
    if (!['--approval', '--port'].includes(args[i]) || !args[i + 1] || values[args[i]] !== undefined) throw fail('INVALID_ARGUMENT');
    values[args[i]] = args[i + 1];
  }
  if (!values['--approval']) throw fail('APPROVAL_REQUIRED_OR_MISMATCH');
  const port = Number(values['--port'] ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw fail('INVALID_PORT');
  return { approvalFile: values['--approval'], port };
}
async function main() {
  const options = launchOptions(process.argv.slice(2));
  let approval;
  try { approval = JSON.parse(await fs.readFile(options.approvalFile, 'utf8')); }
  catch { throw fail('APPROVAL_REQUIRED_OR_MISMATCH'); }
  const session = await openHumanChat({ approval, apiKey: process.env.OPENAI_API_KEY });
  const server = createServer(session); let closing = false;
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(options.port, '127.0.0.1', resolve); });
  } catch (e) { await session.release(); throw e; }
  console.log(`Perspective Discovery Human LIVE: http://127.0.0.1:${options.port}/\n${versions.facilitatorPrompt}\nWywołania dopiero po rozpoczęciu i ręcznej wiadomości lub wyborze wątku.`);
  const close = async () => {
    if (closing) return; closing = true; server.close(); server.closeIdleConnections();
    try { await session.finish(session.id, { key: 'server-stop' }, 'SERVER_STOPPED'); await session.idle(); }
    catch { process.exitCode = 1; console.error('HUMAN_FINALIZATION_FAILED'); }
    finally { await session.release(); }
  };
  process.once('SIGINT', close); process.once('SIGTERM', close);
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(e => { console.error(/^[A-Z_]+$/.test(e.code ?? '') ? e.code : 'HUMAN_START_FAILED'); process.exitCode = 1; });
}
