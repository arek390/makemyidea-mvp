import { describe, it, expect, vi } from 'vitest'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadLpmEnvironment, checkLpmAuthorization } from '../../src/lib/server/problem-lpm/localEnvironment'
import { localDevOnly, createLpmDevApi } from '../../src/lib/server/problem-lpm/devHttp'

describe('LPM local configuration and isolation', () => {
  it('loads the same precedence as the old server without overwriting inherited credentials', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lpm-env-'))
    try {
      writeFileSync(join(dir, '.env'), 'OPENAI_API_KEY="test-env"\n')
      writeFileSync(join(dir, '.env.local'), "OPENAI_API_KEY='test-local'\nVERCEL=1\nNODE_ENV=production\nVITE_SECRET=do-not-load\n")
      const inherited = { OPENAI_API_KEY: 'test-process' }
      expect(loadLpmEnvironment(dir, inherited)).toEqual({ apiKeySource: 'process', configured: true, conflictingKey: true })
      expect(inherited.OPENAI_API_KEY).toBe('test-process')
      const fresh: NodeJS.ProcessEnv = {}; expect(loadLpmEnvironment(dir, fresh).apiKeySource).toBe('.env'); expect(fresh.OPENAI_API_KEY).toBe('test-env')
      rmSync(join(dir, '.env')); const local: NodeJS.ProcessEnv = {}; expect(loadLpmEnvironment(dir, local).apiKeySource).toBe('.env.local'); expect(local.OPENAI_API_KEY).toBe('test-local')
      expect(JSON.stringify(loadLpmEnvironment(dir, local))).not.toContain('test-local')
      expect(local).not.toHaveProperty('VERCEL'); expect(local).not.toHaveProperty('NODE_ENV'); expect(local).not.toHaveProperty('VITE_SECRET')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('a single authorization probe never exposes an error body or retries 401', async () => {
    const fetcher = vi.fn(async () => new Response('{"error":"rejected sensitive-key"}', { status: 401 }))
    const result = await checkLpmAuthorization('sensitive-key', fetcher)
    expect(result).toMatchObject({ status: 401, code: 'HTTP_401' }); expect(JSON.stringify(result)).not.toContain('sensitive-key')
    expect(fetcher).toHaveBeenCalledTimes(1); expect(fetcher.mock.calls[0][0]).toBe('https://api.openai.com/v1/models/gpt-4.1-mini')
  })
  it('distinguishes missing credentials and network failure from a confirmed authentication rejection', async () => {
    const fetcher = vi.fn(async () => { throw new Error('contains-sensitive-key') })
    expect(await checkLpmAuthorization('', fetcher)).toMatchObject({ status: null, code: 'MISSING_API_KEY' }); expect(fetcher).not.toHaveBeenCalled()
    expect(await checkLpmAuthorization('test', fetcher)).toMatchObject({ status: null, code: 'NETWORK_OR_TIMEOUT' })
  })
  it('refuses production/Vercel and has no route or runtime import in the production app', () => {
    expect(() => localDevOnly({ VERCEL: '1' })).toThrow('LOCAL_DEVELOPMENT_ONLY')
    expect(() => localDevOnly({ NODE_ENV: 'production' })).toThrow('LOCAL_DEVELOPMENT_ONLY')
    for (const file of ['src/App.tsx', 'src/main.tsx', 'vite.config.ts', 'vercel.json']) expect(readFileSync(file, 'utf8')).not.toMatch(/engine2-lpm|lpmBrowserServer|lpm-ui|lpm-dev/)
    const ui = readFileSync('dev/lpm-ui/main.tsx', 'utf8')
    expect(ui).not.toMatch(/import\.meta\.env|process\.env|applyDecision|recordController|reduceBatch|authenticateGuest/)
    expect(readFileSync('scripts/lpmBrowserServer.ts', 'utf8')).toContain("server.listen(port, '127.0.0.1'")
    expect(createLpmDevApi).toBeTypeOf('function')
  })
})
