import { controllerContract, resolveControllerVersions, SEMANTIC_CONTROLLER_VERSIONS, assertRequestContract } from './controllerVersions.ts'
import { reservedSemanticAttempt, finishSemanticDecision } from './semanticControllerLedger.ts'
import { recordAtomicAttempt } from './atomicDiagnostics.ts'
import { SEMANTIC_CONTRACT_VERSION } from './semanticDecision.ts'
import type { Session, Receipt, Event } from './model.ts'
import type { Commit } from './repository.ts'
import type { ControllerAction, ControllerRun } from './controllerTypes.ts'
import { repairOperationIds } from './controllerCorrection.ts'
import { applyCommitted, reduceBatch } from './reducer.ts'
import { demand, hash, identifier, IntegrityError, stableId } from './primitives.ts'

export function controllerCommit(s: Session, commandId: string, requestHash: string, action: ControllerAction): Commit {
  const runs = s.controllerRuns || {}, revision = s.matrix.matrixRevision + 1
  let run: ControllerRun
  let receipt: Receipt = { commandId, requestHash, baseRevision: s.matrix.matrixRevision, resultRevision: revision,
    technicalStatus: 'applied', facilitationStatus: 'not_requested', operations: [], localIds: {} }
  let event: Event = { type: 'committed', sessionId: s.matrix.sessionId, commandId, revision, sequence: s.matrix.lastEventSequence + 1, changes: [], step: null, receipt }
  if (action.type === 'begin') {
    identifier(action.runId); demand(!runs[action.runId], 'RUN_ALREADY_EXISTS')
    demand(!Object.values(runs).some(r => r.status === 'running' && r.deadlineAt > action.now), 'CONTROLLER_BUSY')
    demand(!Object.values(runs).some(r => r.id !== action.resumeOf && ['running', 'needs_recovery'].includes(r.status)), 'RECOVERY_REQUIRES_RESUME')
    const parent = action.resumeOf ? runs[action.resumeOf] : null
    const hasIntegrityBlocker = parent && (s.steps[parent.rootStepId]?.relationBlockers.length || 0) > 0
    if (action.resumeOf) demand(parent && (parent.status === 'needs_recovery' || (parent.status === 'superseded' && hasIntegrityBlocker) || (parent.status === 'running' && parent.deadlineAt <= action.now)), 'RUN_NOT_RESUMABLE')
    const latestSource = Math.max(0, ...Object.values(s.sources).map(x => x.sequence))
    if (parent) demand(parent.inputSequence === latestSource || hasIntegrityBlocker, 'STALE_RECOVERY')
    const versions = parent ? resolveControllerVersions(parent) : controllerContract(action.versions || SEMANTIC_CONTROLLER_VERSIONS).versions
    if (parent && action.versions) demand(hash(action.versions) === hash(versions), 'RESUME_VERSION_CONFLICT')
    run = { versions: structuredClone(versions), id: action.runId, rootStepId: parent?.rootStepId || stableId(s.matrix.sessionId, 'step', action.runId), resumeOf: action.resumeOf,
      inputSequence: latestSource, status: 'running', startedAt: action.now, startedRevision: revision, deadlineAt: action.deadlineAt, attempts: [], error: parent?.error ?? null, failureClass: parent?.failureClass ?? null }
  } else {
    demand(runs[action.runId], 'UNKNOWN_RUN'); run = structuredClone(runs[action.runId]); run.versions = structuredClone(resolveControllerVersions(run))
    if (action.type === 'reserve') {
      if (action.reservationId) identifier(action.reservationId)
      demand(run.status === 'running' && action.now < run.deadlineAt - 5000, 'RUN_NOT_ACTIVE')
      demand(run.attempts.length < 2 && run.attempts.every(a => a.result), 'ATTEMPT_LIMIT')
      const attempts = Object.values(runs).flatMap(r => r.attempts)
      demand(attempts.length < action.maxCalls, 'CALL_BUDGET_EXHAUSTED')
      demand(Number.isFinite(action.reservationUsd) && action.reservationUsd > 0, 'UNKNOWN_COST_BOUND')
      // Keep reservations for unknown/broken responses; restart must never reset spend.
      const spent = attempts.reduce((sum, a) => sum + (a.result?.costUsd ?? a.reservationUsd), 0)
      demand(spent + action.reservationUsd <= action.maxCostUsd, 'COST_BUDGET_EXHAUSTED')
      if (run.versions.contractVersion === SEMANTIC_CONTRACT_VERSION) assertRequestContract(action.request, run.versions)
      const reserved = structuredClone(s); reserved.matrix.matrixRevision = revision; reserved.matrix.lastEventSequence = s.matrix.lastEventSequence + 1
      run.attempts.push({ ...(action.reservationId ? { reservationId: action.reservationId } : {}), ...(run.versions.contractVersion === SEMANTIC_CONTRACT_VERSION ? { semantic: reservedSemanticAttempt(reserved, run) } : {}), number: run.attempts.length + 1, model: action.model, startedAt: action.now, reservedRevision: revision,
        reservationUsd: action.reservationUsd, requestHash: hash(action.request), request: action.request,
        result: null, receipt: null, proposed: 0, accepted: 0, technicalErrors: 0, proposedStrategy: null, strategyApplied: false })
    } else if (action.type === 'failure') {
      if (run.status !== 'superseded') run.status = 'needs_recovery'
      run.error = action.error; run.failureClass = action.failureClass
    } else {
      const attempt = run.attempts[action.attempt - 1]
      demand(attempt && !attempt.result, 'ATTEMPT_ALREADY_FINISHED')
      attempt.result = structuredClone(action.result)
      const stale = run.status !== 'running' || attempt.reservedRevision !== s.matrix.matrixRevision || action.now >= run.deadlineAt
      if (stale) {
        if (attempt.semantic) { attempt.semantic.state = 'superseded'; attempt.semantic.lifecycle.push('superseded') }
        run.status = 'superseded'; run.error = 'STALE_RESULT'; run.failureClass = 'concurrency'; attempt.technicalErrors = 1
      } else if (action.result.error) {
        if (attempt.semantic) { attempt.semantic.state = 'rejected'; attempt.semantic.lifecycle.push('rejected'); attempt.semantic.errors = [{ code: action.result.error, path: '/', detail: 'Provider response was not available for semantic admission' }] }
        run.error = action.result.error; run.failureClass = action.result.failureClass; run.status = 'needs_recovery'; attempt.technicalErrors = 1
      } else if (run.versions.contractVersion === SEMANTIC_CONTRACT_VERSION) {
        const reduced = finishSemanticDecision(s, run, attempt, commandId, requestHash)
        event = reduced.event; receipt = reduced.receipt
      } else {
        try {
          demand(action.decision, 'MISSING_DECISION')
          const b = { ...action.decision, rootStepId: run.rootStepId }
          attempt.proposed = b.operations.length
          const strategies = b.operations.filter(o => o.entity === 'strategy')
          const already = s.steps[run.rootStepId]?.applied || {}
          const previousStrategyApplied = Object.values(runs).filter(r => r.rootStepId === run.rootStepId).some(r => r.attempts.some(a => a.strategyApplied))
          demand(strategies.length === 1 || (strategies.length === 0 && previousStrategyApplied), 'MISSING_OR_MULTIPLE_STRATEGY')
          // Repairs may only correct failed operations or repeat exact accepted operations.
          const prior = Object.values(runs).filter(r => r.rootStepId === run.rootStepId).sort((a, b) => a.startedRevision - b.startedRevision).flatMap(r => r.attempts).filter(a => a.receipt).at(-1)
          if (prior) {
            const allowed = repairOperationIds(s, run, b.operations as unknown as Record<string, unknown>[])
            demand(b.operations.every(o => already[o.opId] || allowed.has(o.opId)), 'REPAIR_CHANGED_SCOPE')
          }
          const strategy = strategies[0]
          attempt.proposedStrategy = strategy ? String(strategy.type === 'create' ? strategy.data?.mode : strategy.changes?.mode ?? s.matrix.strategy?.data.mode) : s.matrix.strategy?.data.mode || null
          const reduced = reduceBatch(s, b, commandId, requestHash)
          event = reduced.event; receipt = reduced.receipt; attempt.receipt = receipt
          attempt.accepted = receipt.operations.filter(o => o.status === 'applied').length
          attempt.technicalErrors = receipt.operations.filter(o => ['rejected', 'blocked'].includes(o.status)).length + (receipt.expectationErrors?.length || 0)
          const changed = event.type === 'committed' ? event.changes : []
          const hasReview = changed.some(c => (c.kind === 'claim' || c.kind === 'goal') && c.value.review === 'pending')
          const strategyAccepted = !!reduced.session.matrix.strategy && (strategies.length === 0 || receipt.operations.some(o => o.opId === strategy.opId && ['applied', 'already_applied'].includes(o.status)))
          attempt.strategyApplied = strategyAccepted
          const proposalDelivered = reduced.session.matrix.strategy?.data.mode !== 'PROPOSE' || (b.expectation.kind === 'matrix_result' && !receipt.expectationErrors?.length)
          if (!attempt.technicalErrors && receipt.facilitationStatus === 'complete' && strategyAccepted && proposalDelivered) { run.status = 'complete'; run.error = null; run.failureClass = null }
          else if (!attempt.technicalErrors && hasReview && strategyAccepted && receipt.facilitationStatus !== 'needs_recovery') { run.status = 'awaiting_review'; run.error = null; run.failureClass = null }
          else { run.status = 'needs_recovery'; run.error = receipt.expectationErrors?.[0]?.code || (attempt.technicalErrors ? 'INTEGRITY_REJECTED' : !proposalDelivered ? 'MISSING_PROPOSAL_ITEMS' : 'NO_USER_INTERACTION'); run.failureClass = 'integrity' }
        } catch (e) {
          if (!(e instanceof IntegrityError)) throw e
          run.status = 'needs_recovery'; run.error = e.code; run.failureClass = 'response'; attempt.technicalErrors++
        }
      }
      if (attempt.semantic && !attempt.atomicDiagnostic) attempt.atomicDiagnostic = recordAtomicAttempt(s, run, attempt, commandId, null, null, 'not_admitted')
      if (run.status === 'needs_recovery' && run.error !== 'MODEL_REFUSAL' && ['response', 'integrity'].includes(run.failureClass || '') && run.attempts.length < 2 && action.now < run.deadlineAt - 5000) run.status = 'running'
    }
  }
  // No semantic revision bump after a successful PLAN: telemetry and delta share this commit.
  demand(event.type === 'committed', 'INVALID_EVENT')
  event.controllerRun = run
  if ((action.type === 'finish' || action.type === 'failure') && (run.status === 'needs_recovery' || run.error)) receipt.facilitationStatus = 'needs_recovery'
  if ((action.type === 'finish' || action.type === 'failure') && run.error && receipt.operations.length === 0) receipt.technicalStatus = 'rejected'
  if (event.step && run.error === 'MISSING_PROPOSAL_ITEMS') event.step.status = 'needs_recovery'
  event.receipt = receipt
  return { session: applyCommitted(s, event), event, receipt }
}
