import { createServer as createHttpServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { createServer as createViteServer } from 'vite'
import { createGuestCredential } from '../src/lib/server/problem-lpm/auth.ts'
import { SqliteLpmRepository } from '../src/lib/server/problem-lpm/sqliteRepository.ts'
import { LpmCommandGateway } from '../src/lib/server/problem-lpm/gateway.ts'
import { LpmStrategyController } from '../src/lib/server/problem-lpm/controller.ts'
import { OpenAIControllerProvider, type ControllerProvider } from '../src/lib/server/problem-lpm/controllerProvider.ts'
import { createLpmDevApi, localDevOnly, LPM_DEV_API } from '../src/lib/server/problem-lpm/devHttp.ts'
import { checkLpmAuthorization, loadLpmEnvironment } from '../src/lib/server/problem-lpm/localEnvironment.ts'
import { LIVE_SCENARIOS } from './lpmScenarios.ts'
import { readLpmDevLimits } from './lpmDevLimits.ts'

/** Single local server, shared HTTP origin, no production route or legacy imports. */
export async function startLpmBrowser(options: { root?: string; port?: number; db?: string; identity?: string; provider?: ControllerProvider } = {}) {
  localDevOnly()
  const root = resolve(options.root || process.cwd()), environment = loadLpmEnvironment(root)
  localDevOnly()
  const limits = readLpmDevLimits(process.env)
  const port = options.port ?? Number(process.env.LPM_DEV_PORT || 5175)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('INVALID_LOCAL_PORT')
  const origin = `http://127.0.0.1:${port}`
  const filename = resolve(options.db || process.env.LPM_DEV_DB || 'data/problem-lpm.sqlite')
  const identity = resolve(options.identity || process.env.LPM_DEV_IDENTITY || 'data/problem-lpm-identity.local')
  for (const path of [filename, identity]) mkdirSync(dirname(path), { recursive: true })
  if (!existsSync(identity)) writeFileSync(identity, createGuestCredential(), { mode: 0o600, flag: 'wx' })
  if ((statSync(identity).mode & 0o077) !== 0) throw new Error('IDENTITY_REQUIRES_0600')
  if (!existsSync(filename)) writeFileSync(filename, '', { mode: 0o600, flag: 'wx' })
  const repository = new SqliteLpmRepository(filename), gateway = new LpmCommandGateway(repository)
  const provider = options.provider || new OpenAIControllerProvider({ apiKey: process.env.OPENAI_API_KEY || '', model: process.env.LPM_MODEL || 'gpt-4.1-mini' })
  const controller = new LpmStrategyController(gateway, provider, limits)
  const api = createLpmDevApi({ gateway, controller, credential: readFileSync(identity, 'utf8').trim(), origin,
    config: { model: provider.model, ...environment, fixture: LIVE_SCENARIOS.vclamp.message } })
  const uiRoot = resolve(root, 'dev/lpm-ui')
  let vite: Awaited<ReturnType<typeof createViteServer>> | undefined
  const server = createHttpServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    if (req.headers.host !== `127.0.0.1:${port}` || !['127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '')) {
      res.writeHead(403); res.end('LOCAL_ONLY'); return
    }
    if (req.headers.origin && req.headers.origin !== origin) { res.writeHead(403); res.end('CROSS_ORIGIN_DENIED'); return }
    try {
      const url = new URL(req.url || '/', origin)
      if (url.pathname.startsWith(LPM_DEV_API)) {
        const chunks: Buffer[] = []; let size = 0
        for await (const chunk of req) {
          size += chunk.length
          if (size > 64000) { res.writeHead(413); res.end('{"error":"BODY_TOO_LARGE"}'); return }
          chunks.push(Buffer.from(chunk))
        }
        const headers = new Headers()
        for (const [key, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join('; ') : value)
        const response = await api(new Request(url, { method: req.method, headers, ...(!['GET', 'HEAD'].includes(req.method || 'GET') ? { body: Buffer.concat(chunks).toString('utf8') } : {}) }))
        const responseHeaders: Record<string, string> = {}
        response.headers.forEach((value, key) => { responseHeaders[key] = value })
        res.writeHead(response.status, responseHeaders); res.end(await response.text()); return
      }
      if (url.pathname.startsWith('/api/')) { res.writeHead(404); res.end('NOT_FOUND'); return }
      if (url.pathname === '/') { res.writeHead(302, { Location: '/dev/engine2-lpm' }); res.end(); return }
      // No repository/config source files served through the Vite filesystem escape hatch.
      if (/\.env|\.sqlite|\.local|\/src\/lib\/server\//i.test(decodeURIComponent(url.pathname))) { res.writeHead(404); res.end('NOT_FOUND'); return }
      vite!.middlewares(req, res, () => { res.writeHead(404); res.end('NOT_FOUND') })
    } catch { if (!res.headersSent) res.writeHead(500); res.end('{"error":"INTERNAL_ERROR"}') }
  })
  try {
    vite = await createViteServer({ configFile: false, root: uiRoot, envDir: false, envPrefix: 'LPM_PUBLIC_', publicDir: false,
    server: { middlewareMode: true, hmr: { server, host: '127.0.0.1' }, watch: null, cors: false,
      fs: { strict: true, allow: [uiRoot, resolve(root, 'node_modules')], deny: ['**/.env*', '**/*.sqlite*', '**/*.local', '**/*.pem', '**/*.key'] } },
    appType: 'spa', logLevel: 'error',
  })
    await new Promise<void>((ok, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', () => { server.off('error', fail); ok() }) })
  } catch (e) { await vite?.close(); repository.close(); throw e }
  console.log(`LPM local: ${origin}/dev/engine2-lpm`)
  console.log('OpenAI configuration:', environment, '| model:', provider.model, '| limits:', controller.limits)
  return { close: async () => { await new Promise<void>(done => server.close(() => done())); await vite?.close(); repository.close() } }
}
export async function browserMain(argv: string[]) {
  localDevOnly()
  if (argv.includes('--diagnose')) {
    const configuration = loadLpmEnvironment(process.cwd())
    console.log({ configuration, authorization: await checkLpmAuthorization(process.env.OPENAI_API_KEY || '') }); return
  }
  if (argv.length) throw new Error('Use environment LPM_DEV_PORT, LPM_DEV_DB, LPM_DEV_IDENTITY, LPM_MODEL, LPM_MAX_CALLS, LPM_MAX_COST_USD, LPM_CYCLE_MS, LPM_ATTEMPT_MS, LPM_CORRECTION_MS, or --diagnose.')
  const app = await startLpmBrowser()
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void app.close().then(() => process.exit(0)) })
}
