import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { ChatEngine } from './engine.mjs';
import { configuration, ROOT, fail, scope, checkApproval } from './config.mjs';
import { DemoAdapter, ResponsesAdapter } from './transport.mjs';

const PUBLIC = new Map([['/', ['index.html', 'text/html']], ['/app.js', ['app.js', 'text/javascript']], ['/style.css', ['style.css', 'text/css']]]);
const publicErrors = new Set(['INVALID_MESSAGE', 'INVALID_KEY', 'INVALID_SESSION_ID', 'SESSION_NOT_FOUND', 'FOREIGN_SESSION',
  'TURN_IN_PROGRESS', 'IDEMPOTENCY_CONFLICT', 'MESSAGE_SAVE_FAILED', 'BODY_LIMIT', 'INVALID_BODY', 'ORIGIN_REJECTED']);
export function createServer(engine) {
  return http.createServer(async (req, res) => {
    const send = (status, value, type = 'application/json') => {
      res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'" });
      res.end(type === 'application/json' ? JSON.stringify(value) : value);
    };
    try {
      const origin = `http://127.0.0.1:${res.socket.localPort}`;
      if (req.headers.host !== new URL(origin).host || (req.headers.origin && req.headers.origin !== origin)
        || req.headers['sec-fetch-site'] === 'cross-site' || (req.method === 'POST' && req.headers.origin !== origin)) throw fail('ORIGIN_REJECTED');
      const url = new URL(req.url, origin);
      if (req.method === 'GET' && PUBLIC.has(url.pathname)) {
        const [file, type] = PUBLIC.get(url.pathname);
        send(200, await fs.readFile(path.join(ROOT, 'public', file)), type); return;
      }
      if (req.method === 'GET' && url.pathname === '/api/config') {
        send(200, { ...engine.config, title: 'Engine 2 Light · Phase 2A' }); return;
      }
      if (req.method === 'GET' && url.pathname === '/api/sessions') {
        const sessions = [];
        for (const file of await fs.readdir(engine.store.root)) if (/^light_[a-f0-9]{64}\.json$/.test(file)) {
          const s = await engine.state(file.slice(0, -5));
          sessions.push({ id: s.id, createdAt: s.createdAt, title: s.messages.find(m => m.role === 'user')?.text.slice(0, 65) || 'Nowa rozmowa' });
        }
        send(200, sessions.sort((a, b) => b.createdAt.localeCompare(a.createdAt))); return;
      }
      const match = /^\/api\/sessions\/(light_[a-f0-9]{64})(?:\/(turns|diagnostics))?$/.exec(url.pathname);
      if (req.method === 'GET' && match) {
        send(200, match[2] === 'diagnostics' ? await engine.diagnostics(match[1]) : await engine.view(match[1])); return;
      }
      if (req.method === 'POST' && (url.pathname === '/api/sessions' || match?.[2] === 'turns')) {
        if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw fail('INVALID_BODY');
        const chunks = []; let size = 0;
        for await (const chunk of req) { size += chunk.length; if (size > 20000) throw fail('BODY_LIMIT'); chunks.push(chunk); }
        let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw fail('INVALID_BODY'); }
        if (!body || typeof body !== 'object' || Object.keys(body).some(k => !['key', 'text'].includes(k))) throw fail('INVALID_BODY');
        send(202, match ? await engine.submit(match[1], body) : await engine.create(body.key)); return;
      }
      send(404, { error: 'NOT_FOUND' });
    } catch (error) {
      const code = publicErrors.has(error?.code) ? error.code : 'LOCAL_SERVER_ERROR';
      send(code === 'ORIGIN_REJECTED' ? 403 : code === 'TURN_IN_PROGRESS' || code === 'IDEMPOTENCY_CONFLICT' ? 409 : 400, { error: code });
    }
  });
}

async function main() {
  const args = process.argv.slice(2), live = args.includes('--live') || args.includes('--prepare-live');
  const config = configuration({ ...process.env, LIGHT_MODE: live ? 'live' : 'mock' });
  const dataName = process.env.LIGHT_DATA_NAME || (live ? 'live-first' : 'demo');
  if (!/^[a-zA-Z0-9_-]{1,70}$/.test(dataName)) throw fail('INVALID_DATA_NAME');
  const ephemeral = args.includes('--ephemeral');
  if (ephemeral && live) throw fail('LIVE_REQUIRES_DURABLE_ROOT');
  const dataRoot = ephemeral ? await fs.mkdtemp(path.join(os.tmpdir(), 'light-phase2a-')) : path.join(ROOT, 'data', dataName);
  const prepared = await scope(config, dataRoot);
  if (args.includes('--prepare-live')) {
    const file = path.join(ROOT, 'approval.NOT-APPROVED.json');
    await fs.writeFile(file, JSON.stringify({ approved: false, scopeHash: prepared.scopeHash, dataRoot,
      maxUsd: config.limits.totalUsd, maxCalls: config.limits.totalCalls, manifest: prepared.manifest }, null, 2), { flag: 'wx', mode: 0o600 });
    process.stdout.write(`Preflight bez API. Szablon zgody: ${file}\nLimit wszystkich sesji: ${config.limits.totalUsd} USD. scopeHash: ${prepared.scopeHash}\n`); return;
  }
  if (live) {
    const i = args.indexOf('--approval');
    if (i < 0 || !args[i + 1]) throw fail('APPROVAL_REQUIRED_OR_MISMATCH');
    checkApproval(JSON.parse(await fs.readFile(args[i + 1], 'utf8')), prepared);
  }
  const adapter = live ? new ResponsesAdapter({ apiKey: process.env.OPENAI_API_KEY, config }) : new DemoAdapter();
  await fs.mkdir(dataRoot, { recursive: true, mode: 0o700 });
  // One process owns the data directory, also during startup recovery. Never steal stale locks.
  const lock = path.join(dataRoot, 'server.lock');
  await fs.mkdir(lock, { mode: 0o700 }).catch(() => { throw fail('DATA_DIRECTORY_IN_USE'); });
  let server;
  try {
    const engine = new ChatEngine({ root: dataRoot, config, adapter }); await engine.initialize();
    server = createServer(engine);
    const portIndex = args.indexOf('--port'), port = Number(portIndex < 0 ? 5187 : args[portIndex + 1]);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw fail('INVALID_PORT');
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
    process.stdout.write(`Engine 2 Light Phase 2A (${config.mode}) — http://127.0.0.1:${port}\nDane: ${dataRoot}\n`);
    let closing = false;
    const close = async () => {
      if (closing) return; closing = true;
      server.close(); server.closeIdleConnections();
      await engine.idle(); await fs.rmdir(lock);
      if (ephemeral) await fs.rm(dataRoot, { recursive: true, force: true });
      process.exit(0);
    };
    process.once('SIGINT', close); process.once('SIGTERM', close);
  } catch (e) { server?.close(); await fs.rmdir(lock); throw e; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { process.stderr.write(`Phase 2A: ${/^[A-Z_]+$/.test(error?.code || '') ? error.code : 'START_FAILED'}\n`); process.exitCode = 1; });
}
