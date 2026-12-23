import { DEFAULT_CONTROLLER_LIMITS, type ControllerLimits } from '../src/lib/server/problem-lpm/controller.ts'
import { localDevOnly } from '../src/lib/server/problem-lpm/devHttp.ts'
import { demand } from '../src/lib/server/problem-lpm/primitives.ts'

/** Only the local LPM launcher reads these overrides. No global transport defaults. */
export function readLpmDevLimits(env: NodeJS.ProcessEnv): ControllerLimits {
  localDevOnly(env)
  const limits = { ...DEFAULT_CONTROLLER_LIMITS }
  const fields = { maxCalls: 'LPM_MAX_CALLS', maxCostUsd: 'LPM_MAX_COST_USD', cycleMs: 'LPM_CYCLE_MS', attemptMs: 'LPM_ATTEMPT_MS', correctionMs: 'LPM_CORRECTION_MS' } as const
  for (const [field, name] of Object.entries(fields)) {
    const key = field as keyof typeof fields
    if (env[name] === undefined) continue
    const value = Number(env[name])
    demand(Number.isFinite(value) && value > 0 && (key === 'maxCostUsd' || Number.isSafeInteger(value)), `INVALID_${name}`)
    limits[key] = value
  }
  // Leave room for the Controller's existing finish reserve and the HTTP client.
  demand(limits.cycleMs > 5000 && limits.cycleMs <= 2_147_473_647, 'INVALID_LPM_CYCLE_MS')
  demand(limits.attemptMs <= limits.cycleMs - 5000, 'LPM_ATTEMPT_MS_EXCEEDS_CYCLE')
  demand(limits.correctionMs <= limits.cycleMs - 5000, 'LPM_CORRECTION_MS_EXCEEDS_CYCLE')
  return limits
}
