import { describe, expect, it } from 'vitest'
import { readLpmDevLimits } from '../../scripts/lpmDevLimits'
import { DEFAULT_CONTROLLER_LIMITS } from '../../src/lib/server/problem-lpm/controller'
import { lpmRequestTimeoutMs } from '../../dev/lpm-ui/requestTimeout'
import { loadLpmEnvironment } from '../../src/lib/server/problem-lpm/localEnvironment'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

describe('local LPM transport limits', () => {
  it('keeps global defaults intact and opts into a single-call 60 s trial explicitly', () => {
    expect(readLpmDevLimits({})).toEqual(DEFAULT_CONTROLLER_LIMITS)
    expect(readLpmDevLimits({ LPM_MODEL: 'gpt-4.1-mini', LPM_MAX_CALLS: '1', LPM_ATTEMPT_MS: '60000', LPM_CYCLE_MS: '85000', LPM_CORRECTION_MS: '15000' })).toEqual({ ...DEFAULT_CONTROLLER_LIMITS, maxCalls: 1, attemptMs: 60000, cycleMs: 85000 })
    expect(DEFAULT_CONTROLLER_LIMITS).toMatchObject({ maxCalls: 6, attemptMs: 25000, cycleMs: 45000 })
  })
  it.each([{ NODE_ENV: 'production' }, { VERCEL: '1' }])('refuses overrides outside local development', env => {
    expect(() => readLpmDevLimits(env)).toThrow('LOCAL_DEVELOPMENT_ONLY')
  })
  it.each(['', '0', '-1', 'NaN', 'Infinity', '1.5'])('fails explicitly on invalid millisecond setting %s', value => {
    expect(() => readLpmDevLimits({ LPM_ATTEMPT_MS: value })).toThrow('INVALID_LPM_ATTEMPT_MS')
  })
  it('rejects a longer attempt without enough cycle budget and a timer overflow', () => {
    expect(() => readLpmDevLimits({ LPM_ATTEMPT_MS: '60000' })).toThrow('LPM_ATTEMPT_MS_EXCEEDS_CYCLE')
    expect(() => readLpmDevLimits({ LPM_CYCLE_MS: '2147483647' })).toThrow('INVALID_LPM_CYCLE_MS')
    expect(() => readLpmDevLimits({ LPM_CORRECTION_MS: '45000' })).toThrow('LPM_CORRECTION_MS_EXCEEDS_CYCLE')
  })
  it('the local UI waits past the cycle only for Controller requests', () => {
    const path = '/api/lpm-dev/sessions/lpm_test/run'
    expect(lpmRequestTimeoutMs(path, 85000)).toBe(95000)
    expect(lpmRequestTimeoutMs(path, 45000)).toBe(65000)
    expect(lpmRequestTimeoutMs(path)).toBe(65000)
    expect(lpmRequestTimeoutMs(path, Infinity)).toBe(65000)
    expect(lpmRequestTimeoutMs('/api/lpm-dev/sessions/lpm_test/commands', 85000)).toBe(65000)
    expect(lpmRequestTimeoutMs('/api/lpm-dev/bootstrap', 85000)).toBe(65000)
  })
  it('loads local timeout settings from dotenv but keeps explicit process precedence', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lpm-timeout-env-'))
    try {
      writeFileSync(join(dir, '.env.local'), 'LPM_ATTEMPT_MS=60000\nLPM_CYCLE_MS=85000\nLPM_CORRECTION_MS=15000\nUNRELATED_TIMEOUT=100000\n')
      const env: NodeJS.ProcessEnv = { LPM_ATTEMPT_MS: '50000' }
      loadLpmEnvironment(dir, env)
      expect(readLpmDevLimits(env)).toMatchObject({ attemptMs: 50000, cycleMs: 85000, correctionMs: 15000 })
      expect(env).not.toHaveProperty('UNRELATED_TIMEOUT')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
