import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** Same OpenAI key precedence/quotes as server.mjs; only local LPM configuration. */
export function loadLpmEnvironment(cwd: string, env: NodeJS.ProcessEnv = process.env) {
  let apiKeySource = env.OPENAI_API_KEY != null ? 'process' : 'missing'
  let conflictingKey = false
  if (!env.VERCEL) for (const file of ['.env', '.env.local']) {
    const path = resolve(cwd, file)
    if (!existsSync(path)) continue
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const raw = line.trim(), index = raw.indexOf('=')
      if (!raw || raw.startsWith('#') || index <= 0) continue
      const key = raw.slice(0, index).trim()
      // A downloaded .env.local can contain VERCEL=1: never import deployment
      // flags, browser VITE_* values or unrelated product secrets into this process.
      if (!['OPENAI_API_KEY', 'LPM_MODEL', 'LPM_MAX_CALLS', 'LPM_MAX_COST_USD', 'LPM_DEV_PORT', 'LPM_DEV_DB', 'LPM_DEV_IDENTITY', 'LPM_CYCLE_MS', 'LPM_ATTEMPT_MS', 'LPM_CORRECTION_MS'].includes(key)) continue
      let value = raw.slice(index + 1).trim()
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1)
      if (key === 'OPENAI_API_KEY' && env[key] != null && value !== env[key]) conflictingKey = true
      if (!key || env[key] != null) continue
      env[key] = value
      if (key === 'OPENAI_API_KEY') apiKeySource = file
    }
  }
  return { apiKeySource, configured: !!env.OPENAI_API_KEY, conflictingKey }
}

/** One non-generative authorization probe. Never return the provider's error message. */
export async function checkLpmAuthorization(apiKey: string, fetcher: typeof fetch = fetch) {
  if (!apiKey) return { status: null, code: 'MISSING_API_KEY', elapsedMs: 0 }
  const started = Date.now()
  try {
    const response = await fetcher('https://api.openai.com/v1/models/gpt-4.1-mini', {
      headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10000),
    })
    // Do not log response bodies: authentication errors can echo credential fragments.
    await response.body?.cancel()
    return { status: response.status, code: response.ok ? 'AUTH_OK' : `HTTP_${response.status}`, elapsedMs: Date.now() - started }
  } catch {
    return { status: null, code: 'NETWORK_OR_TIMEOUT', elapsedMs: Date.now() - started }
  }
}
