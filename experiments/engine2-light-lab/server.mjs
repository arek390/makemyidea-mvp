import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT, versions, configuration, fail } from './config.mjs';

const shared = path.resolve(ROOT, '../engine2-light-perspective-discovery/public');
const assets = new Map([['/', [path.join(ROOT, 'public/index.html'), 'text/html']],
  ['/app.js', [path.join(ROOT, 'public/app.js'), 'text/javascript']],
  ['/lab.css', [path.join(ROOT, 'public/lab.css'), 'text/css']],
  ['/style.css', [path.join(shared, 'style.css'), 'text/css']],
  ['/ui.mjs', [path.join(shared, 'ui.mjs'), 'text/javascript']],
  ['/ui-state.mjs', [path.join(shared, 'ui-state.mjs'), 'text/javascript']]]);
const allowedErrors = new Set(['ORIGIN_REJECTED', 'INVALID_BODY', 'BODY_LIMIT', 'INVALID_KEY', 'INVALID_MESSAGE',
  'SESSION_NOT_FOUND', 'SESSION_NOT_OWNED', 'INVALID_SESSION_ID', 'RUN_NOT_STARTED', 'RUN_ENDED', 'TURN_IN_PROGRESS',
  'IDEMPOTENCY_CONFLICT', 'TURN_LIMIT', 'LLM_CALL_LIMIT', 'BUDGET_LIMIT', 'UNSETTLED_PREVIOUS_CALL',
  'DISCOVERY_STOPPED', 'DISCOVERY_INVALID_CONTROL', 'DISCOVERY_UNKNOWN_PERSPECTIVE', 'LAB_COST_LEDGER_MISSING', 'STORE_BUSY']);
export function checkOrigin(req, port) {
  const origin = `http://127.0.0.1:${port}`;
  if (req.headers.host !== new URL(origin).host || (req.headers.origin && req.headers.origin !== origin)
    || req.headers['sec-fetch-site'] === 'cross-site' || (req.method === 'POST' && req.headers.origin !== origin)) throw fail('ORIGIN_REJECTED');
  return origin;
}
export async function jsonBody(req, fields) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw fail('INVALID_BODY');
  const chunks = []; let bytes = 0;
  for await (const chunk of req) { bytes += chunk.length; if (bytes > 20000) throw fail('BODY_LIMIT'); chunks.push(chunk); }
  let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw fail('INVALID_BODY'); }
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !fields.includes(k))) throw fail('INVALID_BODY');
  return body;
}
export function createServer(lab) {
  return http.createServer(async (req, res) => {
    const send = (status, value, type = 'application/json') => {
      res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'" });
      res.end(type === 'application/json' ? JSON.stringify(value) : value);
    };
    try {
      const origin = checkOrigin(req, res.socket.localPort), url = new URL(req.url, origin);
      if (req.method === 'GET' && assets.has(url.pathname)) {
        const [file, type] = assets.get(url.pathname); return send(200, await fs.readFile(file, 'utf8'), type);
      }
      if (req.method === 'GET' && url.pathname === '/api/config') return send(200, { ...configuration(), title: 'Engine 2 Light Lab', versions });
      if (req.method === 'GET' && url.pathname === '/api/lab') return send(200, { sessions: await lab.list(), budget: await lab.budget(), versions });
      if (req.method === 'POST' && url.pathname === '/api/sessions') return send(201, await lab.create(await jsonBody(req, ['key'])));
      const match = /^\/api\/sessions\/(light_[a-f0-9]{64})(?:\/(turns|discovery-controls|start|finish|diagnostics))?$/.exec(url.pathname);
      if (req.method === 'GET' && match && (!match[2] || match[2] === 'diagnostics')) {
        return send(200, await lab.perform(match[1], match[2] ? 'diagnostics' : 'view'));
      }
      if (req.method === 'POST' && match && ['turns', 'discovery-controls', 'start', 'finish'].includes(match[2])) {
        const fields = match[2] === 'turns' ? ['key', 'text'] : match[2] === 'discovery-controls' ? ['key', 'action', 'perspectiveId'] : ['key'];
        const methods = { turns: 'submit', 'discovery-controls': 'controlDiscovery', start: 'start', finish: 'finish' };
        return send(202, await lab.perform(match[1], methods[match[2]], await jsonBody(req, fields)));
      }
      send(404, { error: 'NOT_FOUND' });
    } catch (e) {
      const code = allowedErrors.has(e.code) ? e.code : 'LOCAL_SERVER_ERROR';
      send(code === 'ORIGIN_REJECTED' ? 403 : ['TURN_IN_PROGRESS', 'IDEMPOTENCY_CONFLICT'].includes(code) ? 409 : 400, { error: code });
    }
  });
}
