import { describe, expect, it } from 'vitest'
import { compileSemanticDecision, prepareSemanticCompilation } from '../../src/lib/server/problem-lpm/semanticCompiler'
import { reduceCompiledSemanticDecision } from '../../src/lib/server/problem-lpm/semanticAdmission'
import { SEMANTIC_ADMISSION_PROFILE, validatePlanItem } from '../../src/lib/server/problem-lpm/integrity'
import { reduceBatch } from '../../src/lib/server/problem-lpm/reducer'
import type { EntityKind, Evidence, Operation, Ref, Session } from '../../src/lib/server/problem-lpm/model'
import { askDecision, confirmDecision, existingSeed, planDecision, questionItem, replacementDecision, semanticDecision } from '../fixtures/problemLpmSemantic'

const existingRefs = <K extends EntityKind>(refs: Ref<K>[]) => refs.map(ref => { if (!('id' in ref)) throw Error('Unresolved fixture reference'); return ref })
const compile = (s: Session, d: unknown, root = 'b2_step') => compileSemanticDecision(d, s, prepareSemanticCompilation(s, root))
const admit = (s: Session, d: unknown) => reduceCompiledSemanticDecision(s, compile(s, d), 'b2_command', 'offline_hash')
function permutations<T>(values: T[]): T[][] {
  if (!values.length) return [[]]
  return values.flatMap((value, i) => permutations(values.filter((_, j) => i !== j)).map(rest => [value, ...rest]))
}
function claimUpdate(s: Session) {
  const d = semanticDecision()
  d.understanding.claims = [{ subject: { id: 'claim_1' }, content: { ...s.matrix.claims.claim_1.data, evidence: { retain: true }, status: 'weakened' } }]
  return d
}
function repeatedSeed() {
  const s = existingSeed()
  s.sources.source_1.content = 'A A'
  const e: Evidence = { sourceId: 'source_1', start: 2, end: 3, quote: 'A' }
  s.matrix.claims.claim_1.data.evidence = [e]
  s.matrix.claims.claim_2 = { ...structuredClone(s.matrix.claims.claim_1), id: 'claim_2' }
  s.matrix.goal = { id: 'goal_1', revision: 2, eventSequence: 2, review: 'accepted', data: { statement: 'Cel', successCriterion: 'Kryterium', evidence: [e] } }
  s.matrix.threads.thread_1.data.evidence = [e]
  s.matrix.threads.thread_1.data.triggerEvidence = [e]
  s.sources.source_2 = { ...s.sources.source_1, id: 'source_2', sequence: 2, content: '  🙂\r\nRozstrzygnięto.\t ' }
  const resolution = { sourceId: 'source_2', start: 2, end: s.sources.source_2.content.length, quote: s.sources.source_2.content.slice(2) }
  s.matrix.relations.relation_1 = { id: 'relation_1', revision: 2, eventSequence: 2, data: { kind: 'contradiction', endpoints: [{ kind: 'claim', id: 'claim_1' }, { kind: 'claim', id: 'claim_2' }], evidence: [e, e], reason: 'Pierwotny powód', status: 'resolved', resolutionEvidence: [resolution] } }
  s.matrix.planItems.direction_1.data.importance = { mode: 'explicit_user', evidence: [e], decision: 'important', reason: 'Istotne' }
  return s
}
function explicitRepair(s: Session) {
  const d = replacementDecision(s, false)
  d.understanding.planItems = [{ subject: { id: 'direction_1' }, content: { ...s.matrix.planItems.direction_1.data, basis: existingRefs(s.matrix.planItems.direction_1.data.basis), threads: existingRefs(s.matrix.planItems.direction_1.data.threads), mergedInto: null, status: 'candidate', importance: null } }]
  return d
}

describe('B2 real compiler → pinned reducer → existing Integrity (pure admission, not SQL commit)', () => {
  it('retains every supported evidence field, including second A of A A and literal Unicode/whitespace', () => {
    const s = repeatedSeed(), before = structuredClone(s), d = claimUpdate(s)
    d.understanding.goal = { subject: { id: 'goal_1' }, content: { ...s.matrix.goal!.data, successCriterion: 'Nowe kryterium', evidence: { retain: true } } }
    d.understanding.threads = [{ subject: { id: 'thread_1' }, content: { ...s.matrix.threads.thread_1.data, linked: existingRefs(s.matrix.threads.thread_1.data.linked), focus: 'Nowe uzasadnienie wątku', evidence: { retain: true }, triggerEvidence: { retain: true } } }]
    d.understanding.relations = [{ subject: { id: 'relation_1' }, content: { ...s.matrix.relations.relation_1.data, endpoints: existingRefs(s.matrix.relations.relation_1.data.endpoints), reason: 'Nowy powód', evidence: { retain: true }, resolutionEvidence: { retain: true } } }]
    d.understanding.planItems = [{ subject: { id: 'direction_1' }, content: { ...s.matrix.planItems.direction_1.data, basis: existingRefs(s.matrix.planItems.direction_1.data.basis), threads: existingRefs(s.matrix.planItems.direction_1.data.threads), mergedInto: null, target: 'Nowy opis kierunku', importance: { mode: 'explicit_user', evidence: { retain: true }, decision: 'important', reason: 'Istotne' } } }]
    const c = compile(s, d), result = reduceCompiledSemanticDecision(s, c, 'retained', 'offline_hash')
    expect(result.receipt.technicalStatus).toBe('applied')
    const next = result.session
    expect(next.matrix.claims.claim_1.data.evidence).toEqual(before.matrix.claims.claim_1.data.evidence)
    expect(next.matrix.claims.claim_1.review).toBe('accepted')
    expect(next.matrix.goal!.data.evidence).toEqual(before.matrix.goal!.data.evidence)
    expect(next.matrix.goal!.review).toBe('pending')
    expect(next.matrix.threads.thread_1.data.evidence).toEqual(before.matrix.threads.thread_1.data.evidence)
    expect(next.matrix.threads.thread_1.data.triggerEvidence).toEqual(before.matrix.threads.thread_1.data.triggerEvidence)
    expect(next.matrix.relations.relation_1.data).toEqual({ ...before.matrix.relations.relation_1.data, reason: 'Nowy powód' })
    expect(next.matrix.planItems.direction_1.data.importance).toEqual(before.matrix.planItems.direction_1.data.importance)
    expect(s).toEqual(before)
  })
  it('retains anchored importance evidence and its exact confirmation/reply/score links', () => {
    const s = existingSeed(), d = semanticDecision(), p = s.matrix.planItems.direction_1
    const q = questionItem(); const { name: _name, ...data } = q
    s.interactions.confirmation_1 = { id: 'confirmation_1', revision: 2, eventSequence: 2, data: { ...data, thread: { kind: 'thread', id: 'thread_1' }, tests: [], kind: 'question', confirmation: { planItem: { kind: 'planItem', id: p.id }, anchor1: 'Mały wpływ', anchor10: 'Duży wpływ' } } }
    s.sources.score_1 = { ...s.sources.source_1, id: 'score_1', sequence: 3, content: '1', score: 1, replyToInteractionId: 'confirmation_1' }
    p.data.importance = { mode: 'anchored_answer', evidence: [{ sourceId: 'score_1', start: 0, end: 1, quote: '1' }], score: 1, interaction: { kind: 'interaction', id: 'confirmation_1' }, decision: 'important', reason: 'Ocena użytkownika' }
    d.understanding.planItems = [{ subject: { id: p.id }, content: { ...p.data, basis: existingRefs(p.data.basis), threads: existingRefs(p.data.threads), mergedInto: null, importance: { ...p.data.importance, interaction: { kind: 'interaction', id: 'confirmation_1' }, evidence: { retain: true } }, target: 'Nowy opis' } }]
    const r = admit(s, d)
    expect(r.receipt.technicalStatus).toBe('applied')
    expect(r.session.matrix.planItems[p.id].data.importance).toEqual(p.data.importance)
    expect(r.session.interactions.confirmation_1).toEqual(s.interactions.confirmation_1)
    expect(r.session.sources).toEqual(s.sources)
  })
  it.each(['accepted', 'rejected', 'pending'] as const)('status-only claim preserves %s review without granting basis eligibility', review => {
    const s = existingSeed(); s.matrix.claims.claim_1.review = review
    const r = admit(s, claimUpdate(s))
    expect(r.receipt.technicalStatus).toBe('applied'); expect(r.session.matrix.claims.claim_1.review).toBe(review)
    const next = confirmDecision(r.session)
    const confirmed = reduceCompiledSemanticDecision(r.session, compile(r.session, next, 'confirm_next'), 'next', 'hash')
    expect(confirmed.receipt.technicalStatus).toBe(review === 'accepted' ? 'applied' : 'rejected')
  })
  it.each(['statement', 'evidence'] as const)('changed claim %s resets review to pending', field => {
    const s = repeatedSeed(), d = claimUpdate(s)
    if (field === 'statement') d.understanding.claims[0].content.statement = 'Nowa interpretacja'
    else d.understanding.claims[0].content.evidence = [{ sourceId: 'source_1', quote: null }]
    const r = admit(s, d)
    expect(r.receipt.technicalStatus).toBe('applied'); expect(r.session.matrix.claims.claim_1.review).toBe('pending')
  })
  it('retain is bound to exact snapshot, target revision and field, not re-resolved from quote', () => {
    const s = repeatedSeed(), d = claimUpdate(s), context = prepareSemanticCompilation(s, 'b2_step')
    context.retainBindings.find(binding => binding.targetId === 'claim_1' && binding.fieldPath === 'evidence')!.targetRevision++
    expect(() => compileSemanticDecision(d, s, context)).toThrow('STALE_RETAIN_BINDING')
    const c = compile(s, d); const changed = structuredClone(s); changed.matrix.claims.claim_1.revision++
    expect(() => reduceCompiledSemanticDecision(changed, c, 'stale', 'hash')).toThrow('STALE_COMPILATION_SNAPSHOT')
    d.understanding.claims[0].content.evidence = [{ sourceId: 'source_1', quote: 'A' }]
    expect(() => compile(s, d)).toThrow('AMBIGUOUS_QUOTE')
  })
  it('does not bypass malformed historical evidence through retain', () => {
    const s = repeatedSeed(); s.matrix.claims.claim_1.data.evidence[0].end = 2
    expect(() => admit(s, claimUpdate(s))).toThrow('INVALID_QUOTE_RANGE')
  })
  it.each(['UNKNOWN_SOURCE', 'QUOTE_NOT_FOUND'] as const)('new evidence receives strict validation: %s', code => {
    const s = existingSeed(), d = claimUpdate(s)
    d.understanding.claims[0].content.evidence = [{ sourceId: code === 'UNKNOWN_SOURCE' ? 'missing' : 'source_1', quote: 'Brak cytatu' }]
    expect(() => admit(s, d)).toThrow(code)
  })
  it.each(['replacement', 'data_conflict'] as const)('%s + promotion on old basis rejects in all 24 operation permutations', kind => {
    const s = existingSeed(), d = replacementDecision(s)
    d.understanding.relations[0].content.kind = kind
    if (kind === 'data_conflict') {
      s.sources.source_3 = { ...s.sources.source_2, id: 'source_3', sequence: 3, content: 'Kierunek nadal jest ważny.' }
      const importance = d.understanding.planItems[0].content.importance
      if (importance && importance.mode !== 'contradiction') importance.evidence = [{ sourceId: 'source_3', quote: null }]
    }
    const c = compile(s, d), snapshot = structuredClone(s)
    expect(c.dependencyGraph.some(edge => edge.reason === 'source_currentness' && c.bindings.find(b => b.opId === edge.after)?.kind === 'planItem')).toBe(true)
    for (const operations of permutations(c.batch.operations)) {
      const r = reduceCompiledSemanticDecision(s, { ...c, batch: { ...c.batch, operations } }, 'permutation', 'hash')
      expect(r.receipt.technicalStatus).toBe('rejected')
      expect(r.receipt.operations.some(op => op.code === 'INELIGIBLE_BASIS')).toBe(true)
      expect(r.event.type === 'committed' && r.event.changes).toEqual([])
      expect(r.session.matrix.planItems).toEqual(s.matrix.planItems)
      expect(r.session.matrix.claims).toEqual(s.matrix.claims)
      expect(r.session.matrix.relations).toEqual(s.matrix.relations)
      expect(r.session.interactions).toEqual(s.interactions)
    }
    expect(s).toEqual(snapshot)
  })
  it('semantic declaration order and alpha-renaming do not alter rejection or normalized provenance graph', () => {
    const normalized: unknown[] = []
    for (const [claimName, relationName] of [['B', 'R'], ['inne B', 'inna R']]) {
      const s = existingSeed(), d = replacementDecision(s)
      d.understanding.claims[0].subject = { new: claimName }; d.understanding.relations[0].subject = { new: relationName }
      d.understanding.relations[0].content.endpoints[1] = { kind: 'claim', new: claimName }
      const c = compile(s, d), r = reduceCompiledSemanticDecision(s, c, 'alpha', 'hash')
      expect(r.receipt.technicalStatus).toBe('rejected')
      normalized.push(c.dependencyGraph.map(edge => [c.bindings.find(b => b.opId === edge.before)!.kind, c.bindings.find(b => b.opId === edge.after)!.kind, edge.reason]).sort())
    }
    expect(normalized[0]).toEqual(normalized[1])
  })
  it('final guard catches untouched confirmed basis, rolls back goal/thread/questions too, and names the target', () => {
    const s = existingSeed(1, true), d = replacementDecision(s, false)
    // Importance remains current; the failure is specifically the unchanged old basis.
    s.matrix.planItems.direction_1.data.importance = { mode: 'explicit_user', evidence: [{ sourceId: 'source_2', start: 0, end: s.sources.source_2.content.length, quote: s.sources.source_2.content }], decision: 'important', reason: 'Nowa wypowiedź' }
    d.understanding.goal = askDecision().understanding.goal
    d.response = { type: 'directions', planItems: [{ kind: 'planItem', id: 'direction_1' }], questions: [questionItem()] }
    const c = compile(s, d), r = reduceCompiledSemanticDecision(s, c, 'guard', 'hash')
    expect(r.receipt.integrityFailure).toEqual({ phase: 'final', entityKind: 'planItem', entityId: 'direction_1', code: 'INELIGIBLE_BASIS' })
    expect(r.receipt.technicalStatus).toBe('rejected'); expect(r.receipt.admissionProfile).toBe(SEMANTIC_ADMISSION_PROFILE)
    expect(r.event.type === 'committed' && r.event.changes).toEqual([])
    expect(r.session.matrix.goal).toBeNull(); expect(r.session.matrix.strategy).toBeNull()
    expect(r.session.interactions).toEqual(s.interactions)
    expect(r.session.steps.b2_step.applied).toEqual({}); expect(r.session.steps.b2_step.questionCount).toBe(0)
    expect(r.session.steps.b2_step.relationBlockers).toHaveLength(1)
  })
  it('final guard is independent of ordering edges: corrupted currentness edge cannot admit a stale promotion', () => {
    const s = existingSeed(), d = replacementDecision(s)
    // Fault injection after a real compile: choose an opaque relation slot whose
    // technical key sorts after the plan, then remove just the currentness edge.
    let c = compile(s, d)
    for (let i = 0; i < 64; i++) {
      d.understanding.relations[0].subject = { new: `replacement_${i}` }
      c = compile(s, d)
      if (c.bindings.find(b => b.kind === 'planItem')!.opId < c.bindings.find(b => b.kind === 'relation')!.opId) break
    }
    const plan = c.bindings.find(b => b.kind === 'planItem')!, relation = c.bindings.find(b => b.kind === 'relation')!
    expect(plan.opId < relation.opId).toBe(true)
    expect(c.batch.operations.find(op => op.opId === plan.opId)!.dependsOn).toContain(relation.opId)
    c.batch.operations.find(op => op.opId === plan.opId)!.dependsOn = []
    const r = reduceCompiledSemanticDecision(s, c, 'edge_fault', 'hash')
    expect(r.receipt.integrityFailure).toEqual({ phase: 'final', entityKind: 'planItem', entityId: plan.entityId, code: 'INELIGIBLE_BASIS' })
    expect(r.event.type === 'committed' && r.event.changes).toEqual([])
  })
  it('data_conflict invalidating an untouched confirmed is caught on the final candidate', () => {
    const s = existingSeed(1, true), d = replacementDecision(s, false)
    d.understanding.relations[0].content.kind = 'data_conflict'
    s.sources.source_3 = { ...s.sources.source_2, id: 'source_3', sequence: 3, content: 'Kierunek jest ważny.' }
    s.matrix.planItems.direction_1.data.importance = { mode: 'explicit_user', evidence: [{ sourceId: 'source_3', start: 0, end: s.sources.source_3.content.length, quote: s.sources.source_3.content }], decision: 'important', reason: 'Ważność' }
    const r = admit(s, d)
    expect(r.receipt.integrityFailure?.code).toBe('INELIGIBLE_BASIS')
    expect(r.receipt.technicalStatus).toBe('rejected')
  })
  it('an untouched confirmed with contradiction basis is protected when an endpoint loses review', () => {
    const s = repeatedSeed()
    s.matrix.planItems.direction_1.data = { ...s.matrix.planItems.direction_1.data, status: 'confirmed', distinctnessReason: 'Sprzeczność pomiarów', basis: [{ kind: 'relation', id: 'relation_1' }], importance: { mode: 'contradiction', relation: { kind: 'relation', id: 'relation_1' }, reason: 'Istotna sprzeczność' } }
    expect(() => validatePlanItem(s, s.matrix.planItems.direction_1)).not.toThrow()
    const d = claimUpdate(s); d.understanding.claims[0].content.statement = 'Zmieniona interpretacja'
    const r = admit(s, d)
    expect(r.receipt.integrityFailure?.code).toBe('INELIGIBLE_CONTRADICTION')
    expect(r.session.matrix.claims).toEqual(s.matrix.claims)
  })
  it.each(['replacement', 'data_conflict'] as const)('explicit status repair under %s produces identical legal state in all 24 permutations', kind => {
    const s = existingSeed(1, true), d = explicitRepair(s)
    d.understanding.relations[0].content.kind = kind
    const c = compile(s, d), results = permutations(c.batch.operations).map(operations => reduceCompiledSemanticDecision(s, { ...c, batch: { ...c.batch, operations } }, 'repair', 'hash'))
    results.forEach(r => { expect(r.receipt.technicalStatus).toBe('applied'); expect(r.session).toEqual(results[0].session); expect(r.session.matrix.planItems.direction_1.data.status).toBe('candidate') })
  })
  it('explicit basis repair to already reviewed B is accepted, never chosen automatically', () => {
    const s = existingSeed(1, true), d = replacementDecision(s)
    s.matrix.claims.claim_2 = { ...structuredClone(s.matrix.claims.claim_1), id: 'claim_2', data: { ...s.matrix.claims.claim_1.data, evidence: [{ sourceId: 'source_2', start: 0, end: s.sources.source_2.content.length, quote: s.sources.source_2.content }] } }
    d.understanding.claims = []
    d.understanding.relations[0].content.endpoints[1] = { kind: 'claim', id: 'claim_2' }
    d.understanding.planItems[0].content.basis = [{ kind: 'claim', id: 'claim_2' }]
    const c = compile(s, d)
    for (const operations of permutations(c.batch.operations)) {
      const r = reduceCompiledSemanticDecision(s, { ...c, batch: { ...c.batch, operations } }, 'basis', 'hash')
      expect(r.receipt.technicalStatus).toBe('applied'); expect(() => validatePlanItem(r.session, r.session.matrix.planItems.direction_1)).not.toThrow()
    }
  })
  it('claim status change cannot silently invalidate an untouched confirmed', () => {
    const s = existingSeed(1, true), d = claimUpdate(s); d.understanding.claims[0].content.status = 'rejected'
    const r = admit(s, d)
    expect(r.receipt.integrityFailure?.code).toBe('INELIGIBLE_BASIS'); expect(r.receipt.technicalStatus).toBe('rejected')
    expect(r.session.matrix.claims.claim_1).toEqual(s.matrix.claims.claim_1)
  })
  it('already ineligible untouched historical confirmed may remain history, but cannot be newly promoted', () => {
    const s = existingSeed(1, true); s.matrix.claims.claim_1.review = 'rejected'
    const r = admit(s, semanticDecision())
    expect(r.receipt.technicalStatus).toBe('applied'); expect(r.session.matrix.planItems).toEqual(s.matrix.planItems)
    const promotion = confirmDecision(s)
    const importance = promotion.understanding.planItems[0].content.importance
    if (importance) importance.reason = 'Ponowne jawne potwierdzenie'
    expect(admit(s, promotion).receipt.technicalStatus).toBe('rejected')
  })
  it.each([null, 'known'] as const)('promotion respects an existing %s-range blocker; exact same-root relation repair precedes it', scope => {
    const s = existingSeed(), d = confirmDecision(s)
    const source = structuredClone(s.matrix.claims.claim_1.data.evidence)
    s.matrix.claims.claim_2 = { ...structuredClone(s.matrix.claims.claim_1), id: 'claim_2' }
    d.understanding.relations = [{ subject: { new: 'naprawa' }, content: { kind: 'contradiction', endpoints: [{ kind: 'claim', id: 'claim_1' }, { kind: 'claim', id: 'claim_2' }], evidence: [{ sourceId: 'source_1', quote: null }, { sourceId: 'source_1', quote: null }], reason: 'Sprzeczność', status: 'open', resolutionEvidence: [] } }]
    const relationOpId = compile(s, d).bindings.find(b => b.kind === 'relation')!.opId
    s.steps.b2_step = { id: 'b2_step', applied: {}, requiredInteractions: [], deliveredInteractions: [], pending: [relationOpId], questionCount: 0, relationBlockers: [{ opId: relationOpId, evidence: scope === null ? null : source }], status: 'needs_recovery' }
    expect(admit(s, confirmDecision(s)).receipt.operations.some(op => op.code === 'UNRESOLVED_INTEGRITY_BLOCKER')).toBe(true)
    const c = compile(s, d)
    expect(c.dependencyGraph).toContainEqual(expect.objectContaining({ before: relationOpId, after: c.bindings.find(b => b.kind === 'planItem')!.opId, reason: 'source_currentness' }))
    for (const operations of permutations(c.batch.operations)) {
      const r = reduceCompiledSemanticDecision(s, { ...c, batch: { ...c.batch, operations } }, 'blocker', 'hash')
      expect(r.receipt.technicalStatus).toBe('applied'); expect(r.session.steps.b2_step.relationBlockers).toEqual([])
    }
    d.understanding.relations[0].subject = { new: 'inna naprawa' }
    expect(admit(s, d).receipt.technicalStatus).toBe('rejected')
  })
  it.each([['simple', 1], ['standard', 3]] as const)('PLAN %s continues to use existing readiness and pending-review gate', (route, count) => {
    const s = existingSeed(count, true)
    expect(admit(s, planDecision(s, route)).receipt.technicalStatus).toBe('applied')
    s.matrix.claims.claim_1.review = 'pending'
    expect(admit(s, planDecision(s, route)).receipt.operations.some(op => op.code === 'PENDING_REVIEW')).toBe(true)
  })
  it('keeps the legacy four-argument API and leaves its former behavior isolated', () => {
    const s = existingSeed(), c = compile(s, claimUpdate(s))
    const old = reduceBatch(s, c.batch, 'old', 'hash')
    const next = reduceCompiledSemanticDecision(s, c, 'new', 'hash')
    expect(old.session.matrix.claims.claim_1.review).toBe('pending')
    expect(old.receipt).not.toHaveProperty('admissionProfile')
    expect(next.session.matrix.claims.claim_1.review).toBe('accepted')
    expect(() => reduceBatch(s, c.batch, 'bad', 'hash', 'guess' as typeof SEMANTIC_ADMISSION_PROFILE)).toThrow('UNSUPPORTED_ADMISSION_PROFILE')
  })
  it('new policy preserves whole-decision atomicity even if operation group labels are omitted', () => {
    const s = existingSeed(), c = compile(s, semanticDecision())
    const bad: Operation = { type: 'update', entity: 'thread', target: { kind: 'thread', id: 'thread_1' }, expectedRevision: 2, changes: { status: 'closed', outcome: null }, group: null, opId: 'invalid_close', dependsOn: [] }
    c.batch.operations = [...c.batch.operations.map(op => ({ ...op, group: null })), bad]
    const r = reduceCompiledSemanticDecision(s, c, 'atomic', 'hash')
    expect(r.receipt.technicalStatus).toBe('rejected'); expect(r.event.type === 'committed' && r.event.changes).toEqual([])
  })
})
