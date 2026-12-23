import { describe, expect, it } from 'vitest'
import { compileSemanticDecision, prepareSemanticCompilation } from '../../src/lib/server/problem-lpm/semanticCompiler'
import { reduceBatch } from '../../src/lib/server/problem-lpm/reducer'
import { reduceCompiledSemanticDecision } from '../../src/lib/server/problem-lpm/semanticAdmission'
import { validatePlanAssessment, validatePlanItem } from '../../src/lib/server/problem-lpm/integrity'
import { askDecision, existingSeed, planDecision, proposeDecision, replacementDecision, semanticDecision, semanticSeed } from '../fixtures/problemLpmSemantic'
import type { Session } from '../../src/lib/server/problem-lpm/model'
const compile = (d: unknown, s: Session) => compileSemanticDecision(d, s, prepareSemanticCompilation(s, 'semantic_step'))

/** These tests expose the boundary. They use copies/pure reducer, never a repository or commit. */
describe('B1 integration contract and current pure-reducer compatibility (no commit)', () => {
  it.each(['ASK', 'PROPOSE'] as const)('compiled %s conforms to current Typed Operations and reducer ID generation on a copy', mode => {
    const s = mode === 'ASK' ? semanticSeed() : existingSeed(), before = structuredClone(s)
    const c = compile(mode === 'ASK' ? askDecision() : proposeDecision(), s)
    const dry = reduceBatch(s, c.batch, 'offline_compatibility', 'offline_hash')
    expect(dry.receipt.technicalStatus).toBe('applied')
    c.bindings.filter(b => b.local).forEach(b => expect(dry.receipt.localIds[b.local!]).toBe(b.entityId))
    expect(s).toEqual(before); expect(c.integration.commitReady).toBe(false)
  })
  it.each([['standard', 3], ['simple', 1]] as const)('uses the actual existing assessment validator for %s on a ready fixture', (route, count) => {
    const s = existingSeed(count, true), c = compile(planDecision(s, route), s), op = c.batch.operations[0]
    if (op.type !== 'create' || op.entity !== 'strategy') throw Error('fixture')
    expect(() => validatePlanAssessment(s, op.data.assessment)).not.toThrow()
    s.matrix.claims.claim_1.review = 'pending'
    expect(() => validatePlanAssessment(s, op.data.assessment)).toThrow('PENDING_REVIEW')
    // Compilation is not a waiver of this admission check and is never marked commit-ready.
    expect(c.integration.finalChecks.planAssessment).toBe(true)
  })
  it('replacement-before-confirmed produces current Integrity rejection on a copy, without downgrading the model decision', () => {
    const s = existingSeed(), d = replacementDecision(s), before = structuredClone(s), c = compile(d, s)
    const dry = reduceBatch(s, c.batch, 'offline_bad_basis', 'offline_hash')
    expect(dry.receipt.technicalStatus).toBe('rejected'); expect(dry.receipt.operations.some(op => op.code === 'INELIGIBLE_BASIS')).toBe(true)
    expect(s).toEqual(before); expect(c.batch.operations.find(op => op.entity === 'planItem')).toMatchObject({ changes: { status: 'confirmed' } })
  })
  it('documents the still-required review rule: current reducer resets status-only claim update', () => {
    const s = existingSeed(), d = semanticDecision()
    d.understanding.claims = [{ subject: { id: 'claim_1' }, content: { ...s.matrix.claims.claim_1.data, evidence: { retain: true }, status: 'weakened' } }]
    const c = compile(d, s), dry = reduceBatch(s, c.batch, 'offline_review_gap', 'offline_hash')
    expect(dry.session.matrix.claims.claim_1.review).toBe('pending')
    expect(c.integration.reviewPreservation).toEqual([{ targetId: 'claim_1', revision: 2, expectedReview: 'accepted' }])
    expect(s.matrix.claims.claim_1.review).toBe('accepted')
  })
  it('documents the final-guard gap: current reducer can invalidate an untouched confirmed input', () => {
    const s = existingSeed(1, true), d = replacementDecision(s, false), c = compile(d, s)
    const dry = reduceBatch(s, c.batch, 'offline_final_guard_gap', 'offline_hash')
    expect(dry.receipt.technicalStatus).toBe('applied')
    expect(() => validatePlanItem(dry.session, dry.session.matrix.planItems.direction_1)).toThrow('INELIGIBLE_IMPORTANCE')
    expect(c.integration.finalChecks.affectedConfirmedIds).toEqual(['direction_1'])
    expect(c.integration.required).toContain('atomic_final_integrity'); expect(c.integration.commitReady).toBe(false)
  })
  it('declares required CAS, ledger, manifest and shared projection integration for every result', () => {
    const c = compile(askDecision(), semanticSeed())
    expect(c.integration.required).toEqual(['snapshot_cas', 'atomic_final_integrity', 'review_preservation', 'ledger_slots_and_blockers', 'accepted_result_manifest', 'shared_result_projection', 'root_question_limit'])
    expect(c.presentation.orderedItems[0].version).toHaveProperty('operation')
    expect(c.presentation).not.toHaveProperty('presentationRevision')
  })
})

describe('B1 pending criteria implemented in B2: real reducer under pinned admission profile (no storage)', () => {
  it('status-only claim update must preserve accepted review', () => {
    const s = existingSeed(), d = semanticDecision()
    d.understanding.claims = [{ subject: { id: 'claim_1' }, content: { ...s.matrix.claims.claim_1.data, evidence: { retain: true }, status: 'weakened' } }]
    const result = reduceCompiledSemanticDecision(s, compile(d, s), 'b2_review', 'offline_hash')
    expect(result.receipt.technicalStatus).toBe('applied')
    expect(result.session.matrix.claims.claim_1.review).toBe('accepted')
  })
  it('final guard must reject the entire group when an untouched confirmed input becomes ineligible', () => {
    const s = existingSeed(1, true), d = replacementDecision(s, false)
    const result = reduceCompiledSemanticDecision(s, compile(d, s), 'b2_final_guard', 'offline_hash')
    expect(result.receipt.technicalStatus).toBe('rejected')
    expect(result.event.type === 'committed' ? result.event.changes : []).toEqual([])
    expect(result.session.matrix.relations).toEqual(s.matrix.relations)
  })
})
// The B1 pending Gateway/provider/ledger criteria are now exercised through real
// SQLite in semanticController.test.ts and actual requests in ControllerVersions.
// This pure suite intentionally does not claim that compilation is a commit.
// B5 historical order/version/durable reload criterion is now exercised through
// real Gateway, provider, admission and file SQLite in acceptedResults.test.ts.
