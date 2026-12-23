import { describe, expect, it } from 'vitest'
import { classifyAtomicOperations, recordAtomicAttempt, projectAtomicDiagnostics } from '../../src/lib/server/problem-lpm/atomicDiagnostics'
import { compileSemanticDecision, prepareSemanticCompilation, type CompiledSemanticDecision } from '../../src/lib/server/problem-lpm/semanticCompiler'
import { reduceCompiledSemanticDecision } from '../../src/lib/server/problem-lpm/semanticAdmission'
import type { Attempt, ControllerRun } from '../../src/lib/server/problem-lpm/controllerTypes'
import type { Session } from '../../src/lib/server/problem-lpm/model'
import { SEMANTIC_CONTROLLER_VERSIONS } from '../../src/lib/server/problem-lpm/controllerVersions'
import { askDecision, existingSeed, proposeDecision, questionItem, replacementDecision, semanticSeed } from '../fixtures/problemLpmSemantic'
import { hash, stableId } from '../../src/lib/server/problem-lpm/primitives'

function compile(s: Session, d: unknown) { return compileSemanticDecision(d, s, prepareSemanticCompilation(s, 'root')) }
function attempt(c: CompiledSemanticDecision): Attempt {
  return { number: 1, model: 'offline', startedAt: 0, reservedRevision: c.baseRevision, reservationUsd: 1, request: {}, requestHash: 'request', result: null, receipt: null, proposed: c.batch.operations.length, accepted: 0, technicalErrors: 1, proposedStrategy: 'PROPOSE', strategyApplied: false,
    semantic: { lifecycle: ['rejected'], state: 'rejected', compilation: { contractVersion: c.contractVersion, compilerVersion: c.compilerVersion, rootStepId: 'root', baseRevision: c.baseRevision, snapshotHash: c.snapshotHash, retainBindings: [], aliases: [] }, bindings: c.bindings, dependencyGraph: c.dependencyGraph, graphComplete: true, errors: [], slots: [] } }
}
function invalidQuestion(s: Session) {
  const d = proposeDecision()
  if (d.response.type !== 'directions') throw Error('fixture')
  d.response.questions = [{ ...questionItem(), tests: [{ kind: 'claim', id: 'claim_1' }, { kind: 'claim', id: 'claim_1' }] }]
  return compile(s, d)
}
function classify(s: Session, c: CompiledSemanticDecision) {
  const actual = reduceCompiledSemanticDecision(s, c, 'actual', 'hash')
  const before = hash({ s, c, actual })
  const result = classifyAtomicOperations(s, c, attempt(c), actual.receipt, { maxElapsedMs: 1000 })
  expect(hash({ s, c, actual })).toBe(before)
  expect(reduceCompiledSemanticDecision(s, c, 'actual', 'hash')).toEqual(actual)
  return { ...result, actual }
}

describe('B4 isolated same-kernel atomic classification; no commit claim', () => {
  it('valid candidate + invalid optional question: proves collateral rather than trusting model text', () => {
    const s = existingSeed(), c = invalidQuestion(s), r = classify(s, c)
    expect(r.actual.receipt.technicalStatus).toBe('rejected'); expect(r.actual.event.type === 'committed' && r.actual.event.changes).toEqual([])
    expect(r.operations.find(op => op.kind === 'interaction')).toMatchObject({ classification: 'own_error', error: { code: 'DUPLICATE_REFERENCE' } })
    const candidate = r.operations.find(op => op.kind === 'planItem')!
    expect(candidate).toMatchObject({ classification: 'atomic_collateral', planStatus: 'candidate', proof: { baseRevision: s.matrix.matrixRevision } })
    const closure = { ...c, batch: { ...c.batch, operations: c.batch.operations.filter(op => candidate.proof!.closure.includes(op.opId)).map(op => ({ ...op, group: op.group === stableId('semantic-group', s.matrix.sessionId, c.batch.rootStepId) ? null : op.group })), expectation: { kind: 'matrix_only' as const, reason: 'B4 mutation validity proof only; no delivery proof' } } }
    expect(candidate.proof!.closureHash).toBe(hash(closure.batch))
    expect(reduceCompiledSemanticDecision(s, closure, 'parity', 'hash').receipt.technicalStatus).toBe('applied')
    expect(Object.keys(s.matrix.planItems)).not.toContain(candidate.opId)
  })
  it('valid goal + invalid dependent claim uses an explicit technical edge, never an invented canonical claim→goal ref', () => {
    const s = semanticSeed(), d = askDecision()
    d.understanding.claims = [{ subject: { new: 'bad' }, content: { kind: 'hypothesis', statement: 'Bad', status: 'proposed', evidence: [{ sourceId: 'source_1', quote: null }] } }]
    const c = compile(s, d), goal = c.bindings.find(b => b.kind === 'goal')!, claim = c.bindings.find(b => b.kind === 'claim')!
    // Trusted technical graph fixture exercises reducer grouping, not LLM contract expansion.
    c.dependencyGraph.push({ before: goal.opId, after: claim.opId, reason: 'reference', path: claim.semanticPath })
    const op = c.batch.operations.find(op => op.opId === claim.opId)!
    op.dependsOn.push(goal.opId)
    if (op.type !== 'create' || op.entity !== 'claim') throw Error('fixture')
    op.data.status = 'asserted' // illegal for hypothesis; goal itself remains valid
    const r = classify(s, c)
    expect(r.operations.find(op => op.opId === goal.opId)?.classification).toBe('atomic_collateral')
    expect(r.operations.find(op => op.opId === claim.opId)?.classification).toBe('own_error')
  })
  it('an invalid producer reference blocks dependent planItem; dependency is not collateral', () => {
    const s = existingSeed(), d = proposeDecision()
    d.understanding.claims = [{ subject: { new: 'basis' }, content: { kind: 'hypothesis', statement: 'Basis', status: 'proposed', evidence: [{ sourceId: 'source_1', quote: null }] } }]
    d.understanding.planItems[0].content.basis = [{ kind: 'claim', new: 'basis' }]
    const c = compile(s, d), producer = c.batch.operations.find(op => op.entity === 'claim')!
    if (producer.type !== 'create' || producer.entity !== 'claim') throw Error('fixture')
    producer.data.evidence[0].sourceId = 'missing_source' // typed kernel fixture: compiler normally fails earlier
    const r = classify(s, c)
    expect(r.operations.find(op => op.kind === 'claim')).toMatchObject({ classification: 'own_error', error: { code: 'UNKNOWN_SOURCE' } })
    expect(r.operations.find(op => op.kind === 'planItem')?.classification).toBe('dependency_blocked')
  })
  it('uncompiled/malformed envelope preserves unknown coverage, not fabricated zero unknown operations', () => {
    const s = existingSeed(), a = attempt(invalidQuestion(s)); a.semantic!.graphComplete = false
    const r = classifyAtomicOperations(s, null, a, null)
    expect(r.coverage).toBe('unavailable'); expect(r.unknownCount).toBeNull()
    expect(r.operations.every(op => op.classification === 'unknown')).toBe(true)
    a.semantic!.bindings = []
    expect(classifyAtomicOperations(s, null, a, null).unknownReasons).toContain('UNCOUNTABLE_ENVELOPE')
  })
  it('incomplete dependency graph cannot prove collateral by reading a stale basis', () => {
    const s = existingSeed(), c = invalidQuestion(s), a = attempt(c)
    a.semantic!.graphComplete = false
    const actual = reduceCompiledSemanticDecision(s, c, 'actual', 'hash')
    expect(classifyAtomicOperations(s, c, a, actual.receipt).operations.every(op => op.classification === 'unknown')).toBe(true)
  })
  it('independent update failing its own final guard is an own error, never collateral', () => {
    const s = existingSeed(1, true), d = proposeDecision()
    d.understanding.claims = [{ subject: { id: 'claim_1' }, content: { ...s.matrix.claims.claim_1.data, status: 'rejected', evidence: { retain: true } } }]
    const c = compile(s, d), r = classify(s, c)
    expect(r.actual.receipt.integrityFailure).toMatchObject({ code: 'INELIGIBLE_BASIS', entityId: 'direction_1' })
    expect(r.operations.find(op => op.kind === 'claim')).toMatchObject({ classification: 'own_error', reason: 'CLOSURE_FINAL_GUARD_FAILED' })
    expect(r.operations.find(op => op.kind === 'planItem')?.classification).toBe('dependency_blocked')
  })
  it('confirmed planItem with superseded basis cannot be collateral even when optional question is wrong', () => {
    const s = existingSeed(), d = replacementDecision(s), c = compile(s, d), r = classify(s, c)
    expect(r.actual.receipt.technicalStatus).toBe('rejected')
    expect(r.operations.filter(op => op.planStatus === 'confirmed').every(op => op.classification !== 'atomic_collateral')).toBe(true)
    expect(r.operations.find(op => op.kind === 'planItem')?.classification).toBe('own_error')
  })
  it('probe budget exhaustion is unknown and cannot change real admission', () => {
    const s = existingSeed(), c = invalidQuestion(s), actual = reduceCompiledSemanticDecision(s, c, 'actual', 'hash')
    const r = classifyAtomicOperations(s, c, attempt(c), actual.receipt, { maxProbes: 0 })
    expect(r.probes).toBe(0); expect(r.operations.find(op => op.kind === 'planItem')?.classification).toBe('unknown')
    expect(r.unknownReasons).toContain('DIAGNOSTIC_BUDGET_EXHAUSTED')
    expect(reduceCompiledSemanticDecision(s, c, 'actual', 'hash')).toEqual(actual)
  })
  it('global envelope rejection lacking an admission graph cannot be repackaged into successful dry closures', () => {
    const s = existingSeed(), c = invalidQuestion(s), actual = reduceCompiledSemanticDecision(s, c, 'actual', 'hash')
    delete actual.receipt.dependencyGraph
    const r = classifyAtomicOperations(s, c, attempt(c), actual.receipt)
    expect(r.operations.every(op => op.classification === 'unknown')).toBe(true)
  })
  it('proof cannot clear global relation blocker to promote a confirmed planItem', () => {
    const s = existingSeed(); s.steps.blocked = { id: 'blocked', applied: {}, pending: ['missing_relation'], deliveredInteractions: [], requiredInteractions: [], questionCount: 0, relationBlockers: [{ opId: 'missing_relation', evidence: null }], status: 'needs_recovery' }
    const d = proposeDecision(); d.understanding.planItems[0].content = { ...d.understanding.planItems[0].content, status: 'confirmed', distinctnessReason: 'Scope', importance: { mode: 'explicit_user', evidence: [{ sourceId: 'source_1', quote: null }], decision: 'important', reason: 'Important' } }
    const r = classify(s, compile(s, d))
    expect(r.operations.find(op => op.kind === 'planItem')).toMatchObject({ classification: 'own_error', error: { code: 'UNRESOLVED_INTEGRITY_BLOCKER' } })
  })
  it('does not change historical immutable facts when lifecycle becomes superseded', () => {
    const s = existingSeed(), c = invalidQuestion(s), a = attempt(c), actual = reduceCompiledSemanticDecision(s, c, 'actual', 'hash')
    const run: ControllerRun = { id: 'run', rootStepId: 'root', versions: SEMANTIC_CONTROLLER_VERSIONS, resumeOf: null, inputSequence: 1, status: 'needs_recovery', startedAt: 0, startedRevision: 1, deadlineAt: 100, attempts: [a], error: 'DUPLICATE_REFERENCE', failureClass: 'integrity' }
    a.atomicDiagnostic = recordAtomicAttempt(s, run, a, 'actual', c, actual.receipt, 'atomic_rejected')
    const before = hash(a.atomicDiagnostic); s.controllerRuns = { run }; run.status = 'superseded'
    expect(projectAtomicDiagnostics(s, 200).roots[0].outcome).toBe('failed_without_commit')
    expect(hash(a.atomicDiagnostic)).toBe(before)
  })
})
