import { resolveControllerVersions, SEMANTIC_CONTROLLER_VERSIONS } from './controllerVersions.ts'
import { SEMANTIC_CONTRACT_VERSION } from './semanticDecision.ts'
import { randomUUID } from 'node:crypto'
import type { Principal } from './model.ts'
import type { LpmRepository } from './repository.ts'
import { LpmCommandGateway } from './gateway.ts'
import type { ControllerProvider } from './controllerProvider.ts'
import type { ControllerAction, ControllerDecision, ControllerRun, FailureClass } from './controllerTypes.ts'
import { buildControllerContext } from './controllerContext.ts'
import { demand, identifier, IntegrityError, keys, list, record as requireRecord, stableId } from './primitives.ts'
export type ControllerLimits = { maxCalls: number; maxCostUsd: number; cycleMs: number; attemptMs: number; correctionMs: number; contextBytes: number }
export const DEFAULT_CONTROLLER_LIMITS: ControllerLimits = { maxCalls: 6, maxCostUsd: 0.25, cycleMs: 45000, attemptMs: 25000, correctionMs: 15000, contextBytes: 64000 }
/** Provider calls happen outside database transactions. Only the Gateway writes. */
export class LpmStrategyController {
  private gateway: LpmCommandGateway<LpmRepository>
  private provider: ControllerProvider
  readonly limits: ControllerLimits
  constructor(gateway: LpmCommandGateway<LpmRepository>, provider: ControllerProvider, limits: Partial<ControllerLimits> = {}) {
    this.gateway = gateway; this.provider = provider; this.limits = { ...DEFAULT_CONTROLLER_LIMITS, ...limits }
    demand(Object.values(this.limits).every(n => Number.isFinite(n) && n > 0) && Number.isSafeInteger(this.limits.maxCalls) && this.limits.cycleMs > 5000, 'INVALID_CONTROLLER_LIMITS')
  }
  async run(owner: Principal, sessionId: string, commandId: string, resumeOf: string | null = null): Promise<ControllerRun> {
    identifier(commandId)
    let s = await this.gateway.read(owner, sessionId)
    const cached = s.controllerRuns?.[commandId]
    if (cached) {
      demand(cached.resumeOf === resumeOf, 'COMMAND_ID_CONFLICT')
      // A persisted begin without a reservation can safely restart on this ID.
      if (cached.status !== 'running' || cached.attempts.length !== 0) return cached
      resolveControllerVersions(cached)
    }
    const record = async (suffix: string, action: ControllerAction) => {
      const current = await this.gateway.read(owner, sessionId)
      return this.gateway.recordController(owner, sessionId, stableId(commandId, suffix), current.matrix.matrixRevision, action)
    }
    const now = Date.now()
    if (!cached) {
      try { await record('begin', { type: 'begin', runId: commandId, resumeOf, now, deadlineAt: now + this.limits.cycleMs, ...(resumeOf ? {} : { versions: SEMANTIC_CONTROLLER_VERSIONS }) }) }
      catch (error) {
        if (error instanceof IntegrityError && ['COMMAND_ID_CONFLICT', 'RUN_ALREADY_EXISTS', 'VERSION_CONFLICT'].includes(error.code)) { const existing = (await this.gateway.read(owner, sessionId)).controllerRuns?.[commandId]; if (existing && existing.resumeOf === resumeOf) return existing }
        throw error
      }
    }
    for (let i = 0; i < 2; i++) {
      s = await this.gateway.read(owner, sessionId)
      const run = s.controllerRuns![commandId]
      if (run.status !== 'running') return run
      try {
        const context = buildControllerContext(s, run, this.limits.contextBytes, await this.gateway.events(owner, sessionId))
        const versions = resolveControllerVersions(run)
        const request = this.provider.prepare(context.messages, versions)
        const timeoutMs = Math.min(i === 0 ? this.limits.attemptMs : this.limits.correctionMs, run.deadlineAt - Date.now() - 5000)
        demand(timeoutMs > 0, 'TIME_BUDGET_EXHAUSTED')
        // Reserve before network I/O; a process crash consumes this attempt and its spend reservation.
        // Use the revision actually projected to the provider, not a later re-read.
        // The command ID is stable, but each execution has a unique reservation
        // owner. Otherwise a cached identical reserve could authorize two API calls.
        const reservationId = randomUUID()
        try {
          await this.gateway.recordController(owner, sessionId, stableId(commandId, 'reserve', String(i)), s.matrix.matrixRevision,
            { type: 'reserve', runId: commandId, now: Date.now(), model: this.provider.model, request, reservationUsd: request.reservationUsd, maxCalls: this.limits.maxCalls, maxCostUsd: this.limits.maxCostUsd, reservationId })
        } catch (error) {
          if (error instanceof IntegrityError && ['VERSION_CONFLICT', 'ATTEMPT_LIMIT', 'COMMAND_ID_CONFLICT'].includes(error.code)) {
            const existing = (await this.gateway.read(owner, sessionId)).controllerRuns![commandId]
            if (existing.attempts[i]) return existing
          }
          throw error
        }
        const result = await this.provider.generate(request, timeoutMs)
        let decision: ControllerDecision | null = null
        if (!result.error && versions.contractVersion !== SEMANTIC_CONTRACT_VERSION) {
          try {
            const parsed: unknown = JSON.parse(result.content || '')
            keys(parsed, ['operations', 'expectation']); list(parsed.operations); parsed.operations.forEach(requireRecord)
            decision = parsed as unknown as NonNullable<typeof decision>
          } catch { result.error = 'INVALID_JSON_OR_ENVELOPE'; result.failureClass = 'response' }
        }
        await record('finish' + i, { type: 'finish', runId: commandId, attempt: i + 1, now: Date.now(), result, decision })
      } catch (e) {
        const code = e instanceof IntegrityError ? e.code : 'CONTROLLER_EXECUTION_ERROR'
        if (['VERSION_CONFLICT', 'ATTEMPT_LIMIT'].includes(code)) return (await this.gateway.read(owner, sessionId)).controllerRuns![commandId]
        const failureClass: FailureClass = ['CONTEXT_LIMIT', 'ACCEPTED_RESULT_HISTORY_UNAVAILABLE'].includes(code) ? 'context' : code === 'VERSION_CONFLICT' ? 'concurrency' : code === 'CONTROLLER_EXECUTION_ERROR' ? 'execution' : 'budget'
        await record('failure' + i, { type: 'failure', runId: commandId, error: code, failureClass })
        break
      }
    }
    return (await this.gateway.read(owner, sessionId)).controllerRuns![commandId]
  }
}
