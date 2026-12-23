import { randomBytes, timingSafeEqual } from 'node:crypto'
import { authenticateGuest } from './auth.ts'
import { ENGINE_VERSION } from './model.ts'
import { LpmCommandGateway } from './gateway.ts'
import type { LpmRepository } from './repository.ts'
import type { LpmStrategyController } from './controller.ts'
import { projectLpmDev } from './devProjection.ts'
import { buildLpmSessionExport, renderLpmSessionMarkdown, reportEnvironmentSecrets } from './devSessionReport.ts'
import { demand, identifier, keys, integer, IntegrityError } from './primitives.ts'

export const LPM_DEV_API = '/api/lpm-dev'
export function localDevOnly(env: NodeJS.ProcessEnv = process.env) {
  demand(!env.VERCEL && env.NODE_ENV !== 'production', 'LOCAL_DEVELOPMENT_ONLY')
}
export function createLpmDevApi(options: {
  gateway: LpmCommandGateway<LpmRepository>; controller: LpmStrategyController; credential: string; origin: string;
  config: { model: string; apiKeySource: string; configured: boolean; conflictingKey: boolean; fixture: string }
}) {
  localDevOnly()
  const { gateway, controller, origin, credential } = options
  demand(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin), 'LOCAL_ORIGIN_REQUIRED')
  const owner = authenticateGuest(credential), csrf = randomBytes(32).toString('hex')
  const same = (a: string, b: string) => Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b))
  const view = async (id: string) => projectLpmDev(await gateway.read(owner, id), await gateway.events(owner, id))
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin', ...headers },
  })
  return async (request: Request): Promise<Response> => {
    try {
      localDevOnly()
      const url = new URL(request.url)
      demand(url.origin === origin, 'LOCAL_ORIGIN_REQUIRED')
      demand(!request.headers.get('origin') || request.headers.get('origin') === origin, 'CROSS_ORIGIN_DENIED')
      demand(!['cross-site', 'same-site'].includes(request.headers.get('sec-fetch-site') || ''), 'CROSS_ORIGIN_DENIED')
      if (url.pathname === `${LPM_DEV_API}/bootstrap` && request.method === 'GET') {
        return json({ config: { ...options.config, limits: controller.limits }, csrf }, 200, {
          'Set-Cookie': `lpm_dev_owner=${credential}; HttpOnly; SameSite=Strict; Path=${LPM_DEV_API}; Max-Age=31536000`,
        })
      }
      const cookie = request.headers.get('cookie')?.split(';').map(x => x.trim()).find(x => x.startsWith('lpm_dev_owner='))?.slice(14) || ''
      demand(same(cookie, credential), 'UNAUTHENTICATED')
      const match = url.pathname.match(/^\/api\/lpm-dev\/sessions\/(lpm_[\w-]+)(?:\/(commands|run|report))?$/)
      if (request.method === 'GET' && match && !match[2]) return json({ view: await view(match[1]) })
      if (request.method === 'GET' && match?.[2] === 'report') {
        const session = await gateway.read(owner, match[1])
        // Events and receipts are append-only. Export is bounded by this snapshot's revision,
        // even if a Controller commits between the three authenticated reads.
        const events = await gateway.events(owner, match[1])
        const receipts = await gateway.receipts(owner, match[1])
        const data = buildLpmSessionExport(session, events, receipts, {
          secrets: [credential, csrf, ...reportEnvironmentSecrets(process.env)],
        })
        return json({ sessionId: session.matrix.sessionId, markdown: renderLpmSessionMarkdown(data), json: data })
      }
      demand(request.method === 'POST', 'METHOD_NOT_ALLOWED')
      demand(request.headers.get('origin') === origin && same(request.headers.get('x-lpm-csrf') || '', csrf), 'CSRF_DENIED')
      demand(request.headers.get('content-type')?.split(';')[0] === 'application/json', 'JSON_REQUIRED')
      const raw = await request.text()
      demand(Buffer.byteLength(raw) <= 64_000, 'BODY_TOO_LARGE')
      let body: unknown
      try { body = JSON.parse(raw) } catch { throw new IntegrityError('INVALID_JSON') }
      if (url.pathname === `${LPM_DEV_API}/sessions`) {
        keys(body, ['sessionId', 'commandId', 'language'])
        const receipt = await gateway.createSession(owner, { ...body, engineVersion: ENGINE_VERSION })
        return json({ view: await view(body.sessionId as string), receipt })
      }
      demand(match, 'NOT_FOUND')
      const id = match[1]
      if (match[2] === 'commands') {
        // Only user commands. Never expose applyDecision or recordController over HTTP.
        demand(body && typeof body === 'object' && 'sessionId' in body && body.sessionId === id, 'SESSION_MISMATCH')
        const receipt = await gateway.execute(owner, body)
        return json({ view: await view(id), receipt })
      }
      demand(match[2] === 'run', 'NOT_FOUND')
      keys(body, ['commandId', 'expectedRevision', 'resumeOf']); identifier(body.commandId); integer(body.expectedRevision)
      if (body.resumeOf !== null) identifier(body.resumeOf)
      const current = await gateway.read(owner, id)
      if (!current.controllerRuns?.[body.commandId]) demand(current.matrix.matrixRevision === body.expectedRevision, 'VERSION_CONFLICT')
      await controller.run(owner, id, body.commandId, body.resumeOf as string | null)
      return json({ view: await view(id) })
    } catch (e) {
      const code = e instanceof IntegrityError ? e.code : 'INTERNAL_ERROR'
      const status = code === 'UNAUTHENTICATED' ? 401 : /DENIED|LOCAL_/.test(code) ? 403 : /CONFLICT|BUSY/.test(code) ? 409 : code === 'INTERNAL_ERROR' ? 500 : 400
      return json({ error: code }, status)
    }
  }
}
