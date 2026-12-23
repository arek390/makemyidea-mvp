import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest'
import { createServer, type ViteDevServer } from 'vite'
import { createServer as createHttpServer, IncomingMessage, ServerResponse } from 'node:http'
import { Duplex } from 'node:stream'
import { resolve } from 'node:path'
import { lpmDevRoutePlugin } from '../../dev/lpmRoute'

// Real Vite middleware and Node HTTP serialization, without a listening socket.
// This is not a browser E2E or proof of port availability.
describe('local LPM entry before the main SPA fallback', () => {
  let vite: ViteDevServer
  beforeAll(async () => {
    vi.stubEnv('LPM_DEV_PORT', '5175')
    vite = await createServer({ configFile: resolve('vite.config.ts'), logLevel: 'silent',
      server: { middlewareMode: true, hmr: { server: createHttpServer() }, watch: null, preTransformRequests: false },
    })
  })
  afterAll(async () => { await vite?.close(); vi.unstubAllEnvs() })
  async function request(host: string, path: string, method = 'GET') {
    const chunks: Buffer[] = []
    const socket = new Duplex({ read() {}, write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done() } })
    const req = new IncomingMessage(socket as never)
    req.method = method; req.url = path; req.headers = { host, accept: 'text/html' }; req.push(null)
    const res = new ServerResponse(req); res.assignSocket(socket as never)
    await new Promise<void>((done, fail) => {
      res.on('finish', done); res.on('error', fail)
      vite.middlewares(req, res, () => { res.statusCode = 404; res.end() })
    })
    const result = { status: res.statusCode, location: res.getHeader('Location'), cache: res.getHeader('Cache-Control'), wire: Buffer.concat(chunks).toString() }
    socket.destroy(); return result
  }
  it.each(['127.0.0.1:5173', 'localhost:5173'])('opens LPM from %s, never landing / or main React entry', async host => {
    const response = await request(host, '/dev/engine2-lpm')
    expect(response.status).toBe(307)
    expect(response.location).toBe('http://127.0.0.1:5175/dev/engine2-lpm')
    expect(new URL(String(response.location)).pathname).not.toBe('/')
    expect(response.wire).toMatch(/^HTTP\/1\.1 307/)
    expect(response.wire).not.toContain('/src/main.tsx')
    expect(response.cache).toBe('no-store')
  })
  it('handles trailing slash, query and HEAD without broadening the route match', async () => {
    const response = await request('localhost:5173', '/dev/engine2-lpm/?check=1', 'HEAD')
    expect(response.status).toBe(307); expect(response.location).toBe('http://127.0.0.1:5175/dev/engine2-lpm?check=1')
    expect((await request('localhost:5173', '/dev/engine2-lpm-extra')).location).toBeUndefined()
  })
  it.each(['/', '/engine', '/engine_2', '/login', '/report', '/en', '/dev/unknown'])('keeps the previous SPA response for %s', async path => {
    const response = await request('127.0.0.1:5173', path)
    expect(response.status).toBe(200); expect(response.location).toBeUndefined(); expect(response.wire).toContain('/src/main.tsx')
  })
  it.each(['makemyidea.localhost:5173', 'makemyproblem.localhost:5173'])('preserves public host-aware redirects for %s', async host => {
    const response = await request(host, '/')
    expect(response.status).toBe(308); expect(response.location).toBe('/en')
    expect((await request(host, '/dev/engine2-lpm')).location).toBeUndefined()
  })
  it('cannot activate in build, preview, production mode or Vercel', () => {
    const apply = lpmDevRoutePlugin().apply
    if (typeof apply !== 'function') throw new Error('Expected explicit DEV apply guard')
    expect(apply({}, { command: 'build', mode: 'development' })).toBe(false)
    expect(apply({}, { command: 'serve', mode: 'production' })).toBe(false)
    expect(apply({}, { command: 'serve', mode: 'development', isPreview: true })).toBe(false)
    vi.stubEnv('VERCEL', '1')
    expect(apply({}, { command: 'serve', mode: 'development' })).toBe(false)
    vi.unstubAllEnvs()
    vi.stubEnv('NODE_ENV', 'production')
    expect(apply({}, { command: 'serve', mode: 'development' })).toBe(false)
  })
})
