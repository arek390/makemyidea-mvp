import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT, fail } from './config.mjs';

const PUBLIC = new Map([['/', ['index.html', 'text/html']], ['/app.js', ['app.js', 'text/javascript']], ['/style.css', ['style.css', 'text/css']]]);
const publicErrors = new Set(['INVALID_MESSAGE', 'INVALID_KEY', 'INVALID_SESSION_ID', 'SESSION_NOT_FOUND', 'FOREIGN_SESSION',
  'TURN_IN_PROGRESS', 'IDEMPOTENCY_CONFLICT', 'MESSAGE_SAVE_FAILED', 'BODY_LIMIT', 'INVALID_BODY', 'ORIGIN_REJECTED', 'STALE_PERSPECTIVE_OFFER', 'PERSPECTIVES_NOT_ENABLED', 'INVALID_PERSPECTIVE_CHOICE', 'TURN_LIMIT',
  'RUN_NOT_STARTED', 'RUN_ENDED', 'SINGLE_SESSION_ONLY', 'SCENARIO_MESSAGE_MISMATCH', 'SCENARIO_COMPLETE', 'CONTROL_ORDER_MISMATCH', 'E2E_UNRELIABLE_STOP', 'PERSPECTIVE_DECISION_REQUIRED', 'BUDGET_LIMIT',
  'CRITICAL_RUNTIME_STOP', 'UNSETTLED_PREVIOUS_CALL', 'INVALID_PERSPECTIVE_STATE', 'LLM_CALL_LIMIT']);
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
        send(200, { ...engine.config, title: 'Engine 2 Light · Phase 2B' }); return;
      }
      if (req.method === 'GET' && url.pathname === '/api/sessions') {
        const sessions = [];
        for (const file of await fs.readdir(engine.store.root)) if (/^light_[a-f0-9]{64}\.json$/.test(file)) {
          const s = await engine.state(file.slice(0, -5));
          sessions.push({ id: s.id, createdAt: s.createdAt, title: s.messages.find(m => m.role === 'user')?.text.slice(0, 65) || 'Nowa rozmowa' });
        }
        send(200, sessions.sort((a, b) => b.createdAt.localeCompare(a.createdAt))); return;
      }
      const match = /^\/api\/sessions\/(light_[a-f0-9]{64})(?:\/(turns|diagnostics|perspective-choices|start|finish))?$/.exec(url.pathname);
      if (req.method === 'GET' && match) {
        if (['start', 'finish', 'turns', 'perspective-choices'].includes(match[2])) { send(404, { error: 'NOT_FOUND' }); return; }
        send(200, match[2] === 'diagnostics' ? await engine.diagnostics(match[1]) : await engine.view(match[1])); return;
      }
      if (req.method === 'POST' && (url.pathname === '/api/sessions' || ['turns', 'perspective-choices', 'start', 'finish'].includes(match?.[2]))) {
        const lifecycle = ['start', 'finish'].includes(match?.[2]) ? match[2] : null;
        if (lifecycle && typeof engine[lifecycle] !== 'function') { send(404, { error: 'NOT_FOUND' }); return; }
        if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw fail('INVALID_BODY');
        const chunks = []; let size = 0;
        for await (const chunk of req) { size += chunk.length; if (size > 20000) throw fail('BODY_LIMIT'); chunks.push(chunk); }
        let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw fail('INVALID_BODY'); }
        const choice = match?.[2] === 'perspective-choices';
        if (!body || typeof body !== 'object' || Object.keys(body).some(k => !(lifecycle ? ['key'] : choice ? ['key', 'offerId', 'choice'] : ['key', 'text']).includes(k))) throw fail('INVALID_BODY');
        send(202, lifecycle ? await engine[lifecycle](match[1], body) : choice ? await engine.choosePerspective(match[1], body) : match ? await engine.submit(match[1], body) : await engine.create(body.key)); return;
      }
      send(404, { error: 'NOT_FOUND' });
    } catch (error) {
      const code = publicErrors.has(error?.code) ? error.code : 'LOCAL_SERVER_ERROR';
      send(code === 'ORIGIN_REJECTED' ? 403 : code === 'TURN_IN_PROGRESS' || code === 'IDEMPOTENCY_CONFLICT' ? 409 : 400, { error: code });
    }
  });
}

