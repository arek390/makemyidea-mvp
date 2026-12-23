import type { Session, Receipt, EntityKind } from './model.ts'
import type { Attempt, ControllerRun, SemanticError } from './controllerTypes.ts'
import type { CompiledSemanticDecision } from './semanticCompiler.ts'
import { reduceCompiledSemanticDecision } from './semanticAdmission.ts'
import { SEMANTIC_ADMISSION_PROFILE } from './integrity.ts'
import { hash, IntegrityError, stableId } from './primitives.ts'

export const ATOMIC_DIAGNOSTICS_VERSION = 'lpm-atomic-diagnostics-1' as const
export type AtomicClassification = 'own_error' | 'dependency_blocked' | 'atomic_collateral' | 'unknown'
export type AtomicOperationFact = {
  opId: string; slot: string; kind: EntityKind; path: string; classification: AtomicClassification
  reason: string; error?: SemanticError; blockedBy?: string[]; planStatus: 'candidate' | 'confirmed' | null
  proof?: { closure: string[]; operationHash: string; closureHash: string; snapshotHash: string; baseRevision: number; validationVersion: string }
}
export type AtomicAttemptFact = {
  version: typeof ATOMIC_DIAGNOSTICS_VERSION; sessionId: string; rootStepId: string; runId: string; attempt: number
  commandId: string; contractVersion: string; matrixRevision: number; baseRevision: number
  inputHash: string; inputBytes: number; compiledHash: string | null; graphVersion: string; validationVersion: string
  phase: 'applied' | 'atomic_rejected' | 'not_admitted'; errors: SemanticError[]
  graphComplete: boolean; dependencyGraph: NonNullable<Attempt['semantic']>['dependencyGraph']
  coverage: 'complete' | 'partial' | 'unavailable'; unknownCount: number | null; unknownReasons: string[]
  proposed: number | null; knownProposed: number; accepted: number; held: number | null
  operations: AtomicOperationFact[]; probes: number; probeOperations: number
  resultAvailable: boolean; resultId: string | null; deliveryObserved: null
}
type Budget = { maxProbes: number; maxProbeOperations: number; maxElapsedMs: number }
const defaultBudget: Budget = { maxProbes: 64, maxProbeOperations: 1024, maxElapsedMs: 40 }

/** Read-only, bounded counterfactual. The only admission evaluator is the B2 adapter.
 * A closure remains atomic under the real profile, with all guards/blockers intact.
 * matrix_only separates mutation validity from package presentation validity.
 * No snapshot from this function can be committed or sent to the correction prompt.
 */
export function classifyAtomicOperations(s: Session, c: CompiledSemanticDecision | null, a: Attempt, receipt: Receipt | null, limits: Partial<Budget> = {}) {
  const budget = { ...defaultBudget, ...limits }, started = performance.now()
  let probes = 0, probeOperations = 0
  const bindings = a.semantic?.bindings || [], edges = a.semantic?.dependencyGraph || []
  const facts = new Map<string, AtomicOperationFact>()
  const unknownReasons = new Set<string>()
  const operation = (opId: string) => c?.batch.operations.find(op => op.opId === opId)
  const complete = !!c && a.semantic?.graphComplete === true && bindings.length === c.batch.operations.length
    && bindings.every(b => operation(b.opId)) && edges.every(e => operation(e.before) && operation(e.after))
    && receipt?.dependencyGraph?.length === c.batch.operations.length
    && receipt.dependencyGraph.every(node => operation(node.opId) && [...node.dependsOn, ...node.inferredDependsOn].every(id =>
      s.steps[c.batch.rootStepId]?.applied[id] || edges.some(e => e.before === id && e.after === node.opId)))
  function base(opId: string): AtomicOperationFact {
    const b = bindings.find(b => b.opId === opId)!, op = operation(opId)
    const status = op?.entity === 'planItem' ? (op.type === 'create' ? op.data.status : op.changes.status ?? s.matrix.planItems[b.entityId]?.data.status) : null
    return { opId, slot: b.slot, kind: b.kind, path: b.semanticPath, classification: 'unknown', reason: 'NOT_PROVEN', planStatus: status === 'candidate' || status === 'confirmed' ? status : null }
  }
  function unknown(opId: string, reason: string) { unknownReasons.add(reason); facts.set(opId, { ...base(opId), reason }) }
  const pending = bindings.filter(b => !s.steps[c?.batch.rootStepId || '']?.applied[b.opId])
  if (!complete) {
    pending.forEach(b => unknown(b.opId, c ? 'INCOMPLETE_DEPENDENCY_GRAPH' : 'NO_COMPLETE_COMPILATION'))
    for (const error of a.semantic?.errors || []) {
      const targets = bindings.filter(b => error.path === b.semanticPath || error.path.startsWith(b.semanticPath + '/')).sort((a, b) => b.semanticPath.length - a.semanticPath.length)
      if (targets.length && (targets.length === 1 || targets[0].semanticPath.length > targets[1].semanticPath.length)) {
        facts.set(targets[0].opId, { ...base(targets[0].opId), classification: 'own_error', reason: 'EXACT_COMPILER_OR_SCHEMA_FIELD_ERROR', error })
      }
    }
    // Syntactic bindings do not prove that the envelope declares no further slots.
    return { operations: [...facts.values()], probes, probeOperations, coverage: 'unavailable' as const, unknownCount: null, unknownReasons: [...unknownReasons, ...(!bindings.length ? ['UNCOUNTABLE_ENVELOPE'] : [])] }
  }
  // Actual entity-level errors are proven; a final group error/expectation error is
  // never attributed to the first operation merely because its receipt is rejected.
  if (!receipt?.integrityFailure && !receipt?.expectationErrors?.length) for (const result of receipt?.operations || []) {
    if (result.status === 'rejected' && result.code && operation(result.opId)) {
      const b = base(result.opId)
      facts.set(result.opId, { ...b, classification: 'own_error', reason: 'ACTUAL_ADMISSION_ERROR', error: { code: result.code, path: b.path, detail: 'Entity-level error proved by actual admission' } })
    }
  }
  const visiting = new Set<string>()
  const closureOf = (id: string, seen = new Set<string>()): Set<string> => {
    if (seen.has(id)) return seen
    seen.add(id)
    for (const e of edges.filter(e => e.after === id)) closureOf(e.before, seen)
    // Preserve genuine declared groups. Compiler's single decision group is synthetic.
    const group = operation(id)?.group
    if (group && group !== stableId('semantic-group', s.matrix.sessionId, c!.batch.rootStepId)) for (const peer of c!.batch.operations.filter(op => op.group === group)) closureOf(peer.opId, seen)
    return seen
  }
  function evaluate(id: string) {
    if (facts.has(id) || s.steps[c!.batch.rootStepId]?.applied[id]) return
    if (visiting.has(id)) { unknown(id, 'DEPENDENCY_CYCLE'); return }
    visiting.add(id)
    const ancestors = [...closureOf(id)].filter(other => other !== id)
    for (const other of ancestors) evaluate(other)
    visiting.delete(id)
    if (facts.has(id)) return
    const bad = ancestors.filter(other => ['own_error', 'dependency_blocked'].includes(facts.get(other)?.classification || ''))
    if (bad.length) { facts.set(id, { ...base(id), classification: 'dependency_blocked', reason: 'PROVEN_ERROR_ANCESTOR', blockedBy: bad }); return }
    if (ancestors.some(other => facts.get(other)?.classification === 'unknown')) { unknown(id, 'UNPROVEN_ANCESTOR'); return }
    const closure = [...closureOf(id)].sort(), selected = c!.batch.operations.filter(op => closure.includes(op.opId))
    if (probes >= budget.maxProbes || probeOperations + selected.length > budget.maxProbeOperations || performance.now() - started > budget.maxElapsedMs) { unknown(id, 'DIAGNOSTIC_BUDGET_EXHAUSTED'); return }
    probes++; probeOperations += selected.length
    const syntheticGroup = stableId('semantic-group', s.matrix.sessionId, c!.batch.rootStepId)
    const diagnostic = { ...c!, batch: { ...c!.batch, operations: selected.map(op => ({ ...op, group: op.group === syntheticGroup ? null : op.group })), expectation: { kind: 'matrix_only' as const, reason: 'B4 mutation validity proof only; no delivery proof' } } }
    try {
      const dry = reduceCompiledSemanticDecision(structuredClone(s), diagnostic, 'atomic_diagnostic', 'atomic_diagnostic').receipt
      if (dry.technicalStatus === 'applied') {
        facts.set(id, { ...base(id), classification: 'atomic_collateral', reason: 'PREREQUISITE_CLOSURE_PASSED_REAL_ADMISSION', proof: { closure, operationHash: hash(operation(id)), closureHash: hash(diagnostic.batch), snapshotHash: c!.snapshotHash, baseRevision: c!.baseRevision, validationVersion: SEMANTIC_ADMISSION_PROFILE } })
      } else {
        const own = !dry.integrityFailure ? dry.operations.find(op => op.opId === id && op.status === 'rejected') : null
        const target = bindings.find(b => b.opId === id)!
        if (own?.code || (dry.integrityFailure && (closure.length === 1 || dry.integrityFailure.entityId === target.entityId))) {
          facts.set(id, { ...base(id), classification: 'own_error', reason: dry.integrityFailure ? 'CLOSURE_FINAL_GUARD_FAILED' : 'CLOSURE_ENTITY_VALIDATION_FAILED', error: { code: dry.integrityFailure?.code || own!.code!, path: dry.integrityFailure ? `/matrix/${dry.integrityFailure.entityKind}/${dry.integrityFailure.entityId}` : target.semanticPath, detail: 'Failure proved by the same B2 admission kernel on the prerequisite closure' } })
        } else unknown(id, 'CLOSURE_FAILURE_CAUSE_NOT_ATTRIBUTABLE')
      }
    } catch (error) { unknown(id, error instanceof IntegrityError ? `DIAGNOSTIC_ADMISSION_${error.code}` : 'DIAGNOSTIC_EVALUATION_UNAVAILABLE') }
  }
  pending.forEach(b => evaluate(b.opId))
  const operations = pending.map(b => facts.get(b.opId) || base(b.opId)), unknownCount = operations.filter(op => op.classification === 'unknown').length
  return { operations, probes, probeOperations, coverage: unknownCount ? 'partial' as const : 'complete' as const, unknownCount, unknownReasons: [...unknownReasons].sort() }
}

/** Append only to telemetry on the already decided attempt. No effect on admission. */
export function recordAtomicAttempt(s: Session, run: ControllerRun, a: Attempt, commandId: string, compiled: CompiledSemanticDecision | null, receipt: Receipt | null, phase: AtomicAttemptFact['phase']): AtomicAttemptFact {
  const raw = a.result?.content || '', errors = structuredClone(a.semantic?.errors || [])
  if (phase === 'not_admitted' && !errors.length && run.error) errors.push({ code: run.error, path: '/', detail: `Response was not admitted (${run.failureClass || 'execution'})` })
  const classification = phase === 'atomic_rejected' ? classifyAtomicOperations(s, compiled, a, receipt) : { operations: [], probes: 0, probeOperations: 0, coverage: 'complete' as const, unknownCount: 0, unknownReasons: [] }
  return { version: ATOMIC_DIAGNOSTICS_VERSION, sessionId: s.matrix.sessionId, rootStepId: run.rootStepId, runId: run.id, attempt: a.number, commandId,
    contractVersion: run.versions!.contractVersion, matrixRevision: s.matrix.matrixRevision + 1, baseRevision: s.matrix.matrixRevision,
    inputHash: hash(raw), inputBytes: Buffer.byteLength(raw), compiledHash: compiled ? hash(compiled.batch) : null,
    graphVersion: compiled?.compilerVersion || a.semantic?.compilation.compilerVersion || 'unavailable', validationVersion: SEMANTIC_ADMISSION_PROFILE,
    phase, errors, graphComplete: !!compiled && a.semantic!.graphComplete, dependencyGraph: structuredClone(a.semantic?.dependencyGraph || []),
    proposed: compiled ? compiled.batch.operations.length : null, knownProposed: a.semantic?.bindings.length || 0, accepted: a.accepted,
    held: phase === 'atomic_rejected' && compiled ? classification.operations.length : phase === 'applied' ? 0 : null,
    ...classification, resultAvailable: phase === 'applied' && !!a.semantic?.acceptedResult, resultId: a.semantic?.acceptedResult?.resultId || null, deliveryObserved: null }
}

/** One reproducible projection from durable run/attempt facts. No React counters or
 * aggregation over repeated controllerRun snapshots in the event log. */
export function projectAtomicDiagnostics(s: Session, now = Date.now()) {
  const runs = Object.values(s.controllerRuns || {}).filter(r => r.versions?.contractVersion === 'lpm-semantic-decision-1' || r.attempts.some(a => a.semantic)).sort((a, b) => a.startedRevision - b.startedRevision)
  const roots = [...new Set(runs.map(r => r.rootStepId))].map(rootStepId => {
    const family = runs.filter(r => r.rootStepId === rootStepId), latest = family.at(-1)!
    const attempts = family.flatMap(r => r.attempts.map(a => ({ runId: r.id, attempt: a.number, reservedRevision: a.reservedRevision,
      completed: !!a.result, correction: r.resumeOf !== null || a.number > 1, apiSucceeded: !!a.result && !a.result.error,
      atomicRejected: a.atomicDiagnostic?.phase === 'atomic_rejected' || (!a.atomicDiagnostic && !!a.semantic?.lifecycle.includes('rejected') && a.receipt?.admissionProfile === SEMANTIC_ADMISSION_PROFILE && a.receipt.technicalStatus === 'rejected' && !!a.result && !a.result.error),
      errors: a.atomicDiagnostic?.errors || a.semantic?.errors || [], fact: a.atomicDiagnostic || null }))).sort((a, b) => a.reservedRevision - b.reservedRevision)
    const first = attempts[0], rejected = attempts.filter(a => a.atomicRejected), accepted = attempts.find(a => a.fact?.phase === 'applied' || family.find(r => r.id === a.runId)?.attempts.find(t => t.number === a.attempt)?.semantic?.acceptedResult)
    const resumable = latest.status === 'needs_recovery' || (latest.status === 'running' && latest.deadlineAt <= now) || (latest.status === 'superseded' && !!s.steps[rootStepId]?.relationBlockers.length)
    const outcome = accepted ? (accepted === first ? 'applied_first_attempt' as const : 'applied_after_correction' as const) : resumable ? 'needs_recovery' as const : latest.status === 'running' ? null : 'failed_without_commit' as const
    const baseline = rejected[0]?.fact || null
    const collateral = (baseline?.operations || []).filter(op => op.classification === 'atomic_collateral')
    const recoveredSlots = collateral.filter(op => !!s.steps[rootStepId]?.applied[op.opId])
    const allErrors = attempts.flatMap(a => a.errors.map(error => ({ runId: a.runId, attempt: a.attempt, ...error })))
    const acceptedRun = accepted ? family.find(r => r.id === accepted.runId) : null
    return { rootStepId, outcome, atomicRejected: rejected.length > 0, firstAttemptRejected: !!first?.atomicRejected, finalFailure: !accepted && !!rejected.length && outcome !== null,
      recovered: rejected.length > 0 && !!accepted, correctionPerformed: attempts.some(a => a.correction),
      recoveryKind: rejected.length && accepted ? acceptedRun?.resumeOf ? 'manual' as const : 'automatic' as const : null,
      runStatus: latest.status, deliveryType: acceptedRun?.attempts.find(a => a.number === accepted?.attempt)?.semantic?.acceptedResult?.type || null,
      correctionResult: accepted && accepted !== first ? 'applied' : attempts.some(a => a.correction && a.completed) ? 'rejected_or_unavailable' : 'not_completed',
      firstErrors: first?.errors || [], firstAtomicErrors: rejected[0]?.errors || [], allErrors, attempts,
      executionErrors: family.filter(r => r.error).map(r => ({ runId: r.id, code: r.error, failureClass: r.failureClass })),
      collateralOperations: collateral.length, collateralCandidate: collateral.filter(op => op.planStatus === 'candidate').length, collateralConfirmed: collateral.filter(op => op.planStatus === 'confirmed').length,
      collateralRecovered: recoveredSlots.length, collateralStillUncommitted: collateral.length - recoveredSlots.length,
      coverage: baseline?.coverage || (rejected.length ? 'unavailable' : 'not_required'), unknownCount: baseline?.unknownCount ?? (rejected.length ? null : 0),
      resultAvailable: !!accepted, deliveryObserved: null }
  })
  return { version: ATOMIC_DIAGNOSTICS_VERSION, matrixRevision: s.matrix.matrixRevision, lastEventSequence: s.matrix.lastEventSequence,
    summary: { atomicDecisionsRejected: roots.filter(r => r.atomicRejected).length, firstAttemptRejected: roots.filter(r => r.firstAttemptRejected).length,
      finalFailure: roots.filter(r => r.finalFailure).length, atomicCollateralOperations: roots.reduce((n, r) => n + r.collateralOperations, 0),
      atomicCollateralPlanItems: { candidate: roots.reduce((n, r) => n + r.collateralCandidate, 0), confirmed: roots.reduce((n, r) => n + r.collateralConfirmed, 0) },
      collateralRecovered: roots.reduce((n, r) => n + r.collateralRecovered, 0), collateralStillUncommitted: roots.reduce((n, r) => n + r.collateralStillUncommitted, 0),
      atomicRecoverySucceeded: roots.filter(r => r.recovered).length, recoveredAutomatic: roots.filter(r => r.recoveryKind === 'automatic').length, recoveredManual: roots.filter(r => r.recoveryKind === 'manual').length,
      unknownDecisions: roots.filter(r => r.atomicRejected && r.coverage !== 'complete').length,
      lastDecisionStatus: roots.at(-1)?.outcome ?? null }, roots }
}
