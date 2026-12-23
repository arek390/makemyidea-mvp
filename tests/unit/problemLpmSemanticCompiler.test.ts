import { describe, expect, it } from 'vitest'
import { compileSemanticDecision, prepareSemanticCompilation, SemanticCompilationError, type CompiledSemanticDecision } from '../../src/lib/server/problem-lpm/semanticCompiler'
import { SemanticContractError } from '../../src/lib/server/problem-lpm/semanticDecision'
import { type Session, type EntityKind } from '../../src/lib/server/problem-lpm/model'
import { quote } from '../fixtures/problemLpm'
import { askDecision, candidateContent, confirmDecision, existingSeed, planDecision, proposeDecision, questionItem, replacementDecision, semanticDecision, semanticSeed, semanticThreadContent as thread } from '../fixtures/problemLpmSemantic'
const compile = (d: unknown, s = semanticSeed()) => compileSemanticDecision(d, s, prepareSemanticCompilation(s, 'semantic_step'))
const binding = (c: CompiledSemanticDecision, kind: EntityKind) => c.bindings.find(b => b.kind === kind)!

function expectTechnicalError(d: unknown, s: Session, code: string, path: string) {
  try { compile(d, s); throw Error('Expected compiler error') } catch (error) { expect(error).toBeInstanceOf(SemanticContractError); expect(error).toMatchObject({ code, path }) }
}
describe('Semantic Compiler: deterministic translation only, not a commit test', () => {
  it('ASK emits goal, thread, strategy and one question with exact refs, dependencies and a single group', () => {
    const s = semanticSeed(), d = askDecision(), beforeS = structuredClone(s), beforeD = structuredClone(d), c = compile(d, s)
    expect(c.batch.operations).toHaveLength(4)
    const goal = binding(c, 'goal'), t = binding(c, 'thread'), q = binding(c, 'interaction'), strategy = binding(c, 'strategy')
    expect(c.batch.operations.find(op => op.opId === t.opId)).toMatchObject({ dependsOn: [goal.opId], data: { linked: [{ kind: 'goal', id: goal.entityId }] } })
    expect(c.batch.operations.find(op => op.opId === q.opId)).toMatchObject({ data: { kind: 'question', text: 'Jak obecnie mierzysz siłę?', thread: { kind: 'thread', id: t.entityId } }, dependsOn: [t.opId] })
    expect(c.batch.operations.find(op => op.opId === strategy.opId)).toMatchObject({ data: { mode: 'ASK', focus: [{ kind: 'thread', id: t.entityId }] } })
    expect(new Set(c.batch.operations.map(op => op.group)).size).toBe(1)
    expect(c.batch.expectation).toEqual({ kind: 'interaction', opIds: [q.opId] })
    expect(c.integration.commitReady).toBe(false); expect(c.presentation.admission).toBe('not_evaluated')
    expect(s).toEqual(beforeS); expect(d).toEqual(beforeD); expect(compile(d, s)).toEqual(c)
  })
  it('DEEPEN uses the existing thread without recreating or closing it', () => {
    const c = compile(semanticDecision(), existingSeed())
    expect(c.batch.operations.map(op => op.entity).sort()).toEqual(['interaction', 'strategy'])
    expect(c.batch.operations.find(op => op.entity === 'interaction')).toMatchObject({ data: { thread: { kind: 'thread', id: 'thread_1' } } })
  })
  it('PROPOSE creates a candidate without a question, with a result intent awaiting admission', () => {
    const c = compile(proposeDecision(), existingSeed()), p = binding(c, 'planItem')
    expect(c.batch.operations).toHaveLength(2)
    expect(c.batch.expectation).toEqual({ kind: 'matrix_result', opIds: [p.opId] })
    expect(c.presentation.orderedItems).toEqual([{ kind: 'planItem', id: p.entityId, version: { operation: p.opId } }])
    expect(c.presentation.nextAction).toEqual({ type: 'confirm_direction', targetIds: [p.entityId] })
  })
  it('CONFIRM maps explicit importance on exact user evidence and preserves model reason', () => {
    const s = existingSeed(), c = compile(confirmDecision(s), s)
    expect(c.batch.operations.find(op => op.entity === 'planItem')).toMatchObject({ type: 'update', expectedRevision: 2, target: { kind: 'planItem', id: 'direction_1' }, changes: { status: 'confirmed', importance: { mode: 'explicit_user', evidence: [quote('source_1', s.sources.source_1.content)], reason: 'Użytkownik potwierdził znaczenie' } } })
    expect(c.batch.operations.some(op => op.entity === 'interaction')).toBe(false)
  })
  it.each([['standard', 3], ['simple', 1]] as const)('PLAN %s carries assessment once and declares final assessment validation', (route, count) => {
    const s = existingSeed(count, true), c = compile(planDecision(s, route), s)
    expect(c.batch.operations).toHaveLength(1); expect(c.batch.operations[0]).toMatchObject({ entity: 'strategy', data: { mode: 'PLAN', assessment: { route, selected: Object.keys(s.matrix.planItems).map(id => ({ kind: 'planItem', id })) } } })
    expect(c.presentation.nextAction).toEqual({ type: 'prepare_plan', route, targetIds: Object.keys(s.matrix.planItems) })
    expect(c.integration.finalChecks.planAssessment).toBe(true)
    expect(c.integration.commitReady).toBe(false)
  })
  it('connects new claims, candidates, thread and question tests even with identical cross-kind Unicode names', () => {
    const d = askDecision()
    d.understanding.claims = [{ subject: { new: 'pomiar' }, content: { kind: 'hypothesis', statement: 'Zbadać tarcie', status: 'proposed', evidence: [{ sourceId: 'source_1', quote: 'siłę zacisku' }] } }]
    d.understanding.planItems = [{ subject: { new: 'pomiar' }, content: { ...candidateContent(), basis: [{ kind: 'claim', new: 'pomiar' }] } }]
    if (d.response.type !== 'questions') throw Error('fixture'); d.response.questions[0].tests = [{ kind: 'claim', new: 'pomiar' }]
    const c = compile(d), claim = binding(c, 'claim')
    expect(c.batch.operations.find(op => op.entity === 'planItem')).toMatchObject({ dependsOn: [claim.opId], data: { basis: [{ kind: 'claim', id: claim.entityId }] } })
    expect(c.batch.operations.find(op => op.entity === 'interaction')!.dependsOn).toContain(claim.opId)
  })
  it('never guesses an id from a new symbol, another kind or a missing existing ID', () => {
    const d = askDecision(); d.decision.focus = [{ kind: 'thread', id: 'pomiar' }]
    expectTechnicalError(d, semanticSeed(), 'UNKNOWN_REFERENCE', '/decision/focus/0')
    d.decision.focus = [{ kind: 'thread', new: 'absent' }]
    expectTechnicalError(d, semanticSeed(), 'UNKNOWN_NEW_REFERENCE', '/decision/focus/0')
    d.decision.focus = [{ kind: 'thread', id: 'claim_1' }]
    expectTechnicalError(d, existingSeed(), 'UNKNOWN_REFERENCE', '/decision/focus/0')
  })
  it('reports missing targets and wrong-kind IDs, duplicate declarations/writers and cycles', () => {
    const s = existingSeed(), d = semanticDecision(); d.decision.focus = [{ kind: 'thread', id: 'claim_1' }]
    expectTechnicalError(d, s, 'UNKNOWN_REFERENCE', '/decision/focus/0')
    d.decision.focus = []; d.understanding.threads = [{ subject: { id: 'missing' }, content: thread() }]
    expectTechnicalError(d, s, 'UNKNOWN_TARGET', '/understanding/threads/0/subject/id')
    const duplicate = askDecision(); duplicate.understanding.threads.push(structuredClone(duplicate.understanding.threads[0])); expect(() => compile(duplicate)).toThrow('MULTIPLE_WRITES')
    const cycle = askDecision(); cycle.understanding.threads.push({ subject: { new: 'other' }, content: { ...thread(), linked: [{ kind: 'thread', new: 'pomiar' }] } }); cycle.understanding.threads[0].content.linked = [{ kind: 'thread', new: 'other' }]
    expect(() => compile(cycle)).toThrow('DEPENDENCY_CYCLE')
  })
  it('materializes source-only and exact whitespace/Unicode without normalization and rejects ambiguous or changed quotes', () => {
    const s = semanticSeed(); s.sources.source_1.content = '🙂 A A\r\n\tó  ą'
    const d = askDecision(); if (!d.understanding.goal) throw Error('fixture')
    const c = compile(d, s)
    expect(c.batch.operations.find(op => op.entity === 'goal')).toMatchObject({ data: { evidence: [quote('source_1', s.sources.source_1.content)] } })
    d.understanding.goal.content.evidence = [{ sourceId: 'source_1', quote: '\r\n\tó  ą' }]
    expect(compile(d, s).batch.operations.find(op => op.entity === 'goal')).toMatchObject({ data: { evidence: [{ start: 6, end: s.sources.source_1.content.length, quote: '\r\n\tó  ą' }] } })
    d.understanding.goal.content.evidence = [{ sourceId: 'source_1', quote: 'A' }]; expect(() => compile(d, s)).toThrow('AMBIGUOUS_QUOTE')
    d.understanding.goal.content.evidence = [{ sourceId: 'source_1', quote: 'A...' }]; expect(() => compile(d, s)).toThrow('QUOTE_NOT_FOUND')
    d.understanding.goal.content.evidence = [{ sourceId: 'source_1', quote: s.sources.source_1.content.slice(0, 1) }]; expect(() => compile(d, s)).toThrow('INVALID_QUOTE_RANGE')
    d.understanding.goal.content.evidence = [{ sourceId: 'missing', quote: null }]; expect(() => compile(d, s)).toThrow('UNKNOWN_SOURCE')
  })
  it('retains the exact first A in A A and declares review preservation instead of resetting user review', () => {
    const s = existingSeed(); s.sources.source_1.content = 'A A'; s.matrix.claims.claim_1.data.evidence = [{ sourceId: 'source_1', start: 0, end: 1, quote: 'A' }]
    const d = semanticDecision(); d.understanding.claims = [{ subject: { id: 'claim_1' }, content: { ...s.matrix.claims.claim_1.data, evidence: { retain: true }, status: 'weakened' } }]
    const before = structuredClone(s), c = compile(d, s)
    expect(c.batch.operations.find(op => op.entity === 'claim')).toMatchObject({ changes: { evidence: [{ sourceId: 'source_1', start: 0, end: 1, quote: 'A' }] }, expectedRevision: 2 })
    expect(c.integration.reviewPreservation).toEqual([{ targetId: 'claim_1', revision: 2, expectedReview: 'accepted' }]); expect(s).toEqual(before)
    const context = prepareSemanticCompilation(s, 'semantic_step'); context.retainBindings[0].targetRevision++
    expect(() => compileSemanticDecision(d, s, context)).toThrow('STALE_RETAIN_BINDING')
    const stale = prepareSemanticCompilation(s, 'semantic_step'); s.matrix.claims.claim_1.revision++
    expect(() => compileSemanticDecision(d, s, stale)).toThrow('STALE_COMPILATION_SNAPSHOT')
  })
  it('retains thread triggers, relation/resolution and importance evidence and rejects absent old fields', () => {
    const s = existingSeed(1, true), e = quote('source_1', s.sources.source_1.content)
    s.matrix.claims.claim_2 = { ...structuredClone(s.matrix.claims.claim_1), id: 'claim_2' }
    s.matrix.relations.relation_1 = { id: 'relation_1', revision: 2, eventSequence: 2, data: { kind: 'contradiction', endpoints: [{ kind: 'claim', id: 'claim_1' }, { kind: 'claim', id: 'claim_2' }], evidence: [e, e], status: 'open', reason: 'Sprzeczność', resolutionEvidence: [] } }
    const d = semanticDecision()
    d.understanding.threads = [{ subject: { id: 'thread_1' }, content: { ...thread(), evidence: { retain: true }, triggerEvidence: { retain: true } } }]
    d.understanding.relations = [{ subject: { id: 'relation_1' }, content: { ...s.matrix.relations.relation_1.data, endpoints: [{ kind: 'claim', id: 'claim_1' }, { kind: 'claim', id: 'claim_2' }], evidence: { retain: true }, resolutionEvidence: { retain: true }, reason: 'Nowe uzasadnienie' } }]
    d.understanding.planItems = confirmDecision(s).understanding.planItems
    const p = d.understanding.planItems[0].content; if (!p.importance || p.importance.mode === 'contradiction') throw Error('fixture'); p.importance.evidence = { retain: true }
    const c = compile(d, s)
    expect(c.batch.operations.find(op => op.entity === 'relation')).toMatchObject({ changes: { evidence: [e, e], resolutionEvidence: [], reason: 'Nowe uzasadnienie' } })
    expect(c.batch.operations.find(op => op.entity === 'planItem')).toMatchObject({ changes: { importance: { evidence: [e] } } })
    s.matrix.planItems.direction_1.data.importance = null; expect(() => compile(d, s)).toThrow('RETAIN_FIELD_MISSING')
  })
  it('orders replacement before dependent confirmed and records affected existing confirmed inputs', () => {
    const s = existingSeed(), d = replacementDecision(s), c = compile(d, s), relation = binding(c, 'relation'), p = binding(c, 'planItem')
    expect(c.dependencyGraph).toContainEqual({ before: relation.opId, after: p.opId, reason: 'source_currentness', path: '/understanding/planItems/0' })
    expect(c.batch.operations.findIndex(op => op.opId === relation.opId)).toBeLessThan(c.batch.operations.findIndex(op => op.opId === p.opId))
    const confirmed = existingSeed(2, true), onlyReplacement = replacementDecision(confirmed, false), future = compile(onlyReplacement, confirmed)
    expect(future.integration.finalChecks.affectedConfirmedIds).toEqual(['direction_1', 'direction_2'])
  })
  it('keeps compiled operations independent of declaration permutation and enforces relation-before-confirmed under symbol renaming', () => {
    const s = existingSeed(), d = replacementDecision(s)
    d.understanding.claims.push({ subject: { new: 'niezależny' }, content: { kind: 'fact', statement: 'Dodatkowy fakt', status: 'asserted', evidence: [{ sourceId: 'source_2', quote: null }] } })
    const first = compile(d, s); d.understanding.claims.reverse(); expect(compile(d, s).batch).toEqual(first.batch)
    d.understanding.relations[0].subject = { new: 'ZZZ inna nazwa' }
    const renamed = compile(d, s), r = binding(renamed, 'relation'), p = binding(renamed, 'planItem')
    expect(renamed.batch.operations.find(op => op.opId === p.opId)!.dependsOn).toContain(r.opId)
  })
  it('includes transitive contradiction endpoint writers, unchanged preimage references and PLAN coverage', () => {
    const s = existingSeed(1, true), e = quote('source_1', s.sources.source_1.content)
    s.matrix.claims.claim_2 = { ...structuredClone(s.matrix.claims.claim_1), id: 'claim_2' }
    s.matrix.relations.relation_1 = { id: 'relation_1', revision: 2, eventSequence: 2, data: { kind: 'contradiction', endpoints: [{ kind: 'claim', id: 'claim_1' }, { kind: 'claim', id: 'claim_2' }], evidence: [e, e], status: 'open', reason: 'Sprzeczność', resolutionEvidence: [] } }
    s.matrix.planItems.direction_1.data.basis = [{ kind: 'relation', id: 'relation_1' }]
    const d = confirmDecision(s); d.understanding.planItems[0].content.basis = [{ kind: 'relation', id: 'relation_1' }]
    d.decision.strategy = 'PROPOSE'; d.response = { type: 'directions', planItems: [{ kind: 'planItem', id: 'direction_1' }], questions: [] }
    d.understanding.claims = [{ subject: { id: 'claim_2' }, content: { ...s.matrix.claims.claim_2.data, evidence: { retain: true }, status: 'weakened' } }]
    const c = compile(d, s); expect(c.batch.operations.find(op => op.entity === 'planItem')!.dependsOn).toContain(binding(c, 'claim').opId)
    expect(c.integration.finalChecks.affectedConfirmedIds).toContain('direction_1')
    const plan = planDecision(existingSeed(1, true), 'simple'); plan.understanding.threads = [{ subject: { id: 'thread_1' }, content: { ...thread(), status: 'deferred' } }]
    const pc = compile(plan, existingSeed(1, true)); expect(pc.dependencyGraph.some(edge => edge.reason === 'plan_coverage')).toBe(true)
  })
  it('preserves result order and historical version refs without artificial updates or a delivered flag', () => {
    const s = existingSeed(2), d = proposeDecision(); d.understanding.planItems = []; d.response = { type: 'directions', planItems: [{ kind: 'planItem', id: 'direction_2' }, { kind: 'planItem', id: 'direction_1' }], questions: [] }
    const c = compile(d, s)
    expect(c.batch.operations.map(op => op.entity)).toEqual(['strategy'])
    expect(c.presentation.orderedItems.map(t => t.id)).toEqual(['direction_2', 'direction_1'])
    expect(c.presentation.orderedItems[1].version).toEqual({ revision: 2, eventSequence: 2 }); expect(c.batch.expectation.kind).toBe('matrix_only')
    expect(c.presentation).not.toHaveProperty('deliveryAccepted')
  })
  it('keeps IDs stable when question content changes or order changes, and accepts identical question wording', () => {
    const d = askDecision(); if (d.response.type !== 'questions') throw Error('fixture')
    d.response.questions.push({ ...structuredClone(d.response.questions[0]), name: 'drugi' })
    const first = compile(d); d.response.questions.reverse(); d.response.questions[0].text = 'Inna treść wybrana przez LLM'
    expect(compile(d).bindings.filter(b => b.kind === 'interaction').map(b => b.entityId)).toEqual(first.bindings.filter(b => b.kind === 'interaction').map(b => b.entityId))
  })
  it('supports explicit server-owned alias bindings, never infers a rename', () => {
    const s = semanticSeed(), d = askDecision(), first = compile(d, s), context = prepareSemanticCompilation(s, 'semantic_step', [{ kind: 'thread', name: 'nowa nazwa', slot: binding(first, 'thread').slot }])
    d.understanding.threads[0].subject = { new: 'nowa nazwa' }; d.decision.focus = [{ kind: 'thread', new: 'nowa nazwa' }]
    if (d.response.type !== 'questions') throw Error('fixture'); d.response.questions[0].thread = { kind: 'thread', new: 'nowa nazwa' }
    expect(binding(compileSemanticDecision(d, s, context), 'thread').entityId).toBe(binding(first, 'thread').entityId)
    expect(binding(compile(d, s), 'thread').entityId).not.toBe(binding(first, 'thread').entityId)
  })
  it('respects root question budget and operation limit without discarding questions or directions', () => {
    const s = semanticSeed(); s.steps.semantic_step = { id: 'semantic_step', questionCount: 3, pending: [], applied: {}, requiredInteractions: [], deliveredInteractions: [], relationBlockers: [], status: 'complete' }
    expect(() => compile(askDecision(), s)).toThrow('QUESTION_LIMIT')
    const d = askDecision(); d.understanding.threads = Array.from({ length: 63 }, (_, i) => ({ subject: { new: i ? `thread_${i}` : 'pomiar' }, content: thread() }))
    expect(() => compile(d)).toThrow('OPERATION_LIMIT')
  })
  it('rejects a CONFIRM without a question or importance update and accepts a formal anchored question', () => {
    const s = existingSeed(), d = semanticDecision('CONFIRM'); d.response = { type: 'confirmation', planItems: [{ kind: 'planItem', id: 'direction_1' }], questions: [] }
    expect(() => compile(d, s)).toThrow('MISSING_CONFIRMATION_RESULT')
    d.response.questions = [{ ...questionItem(), confirmation: { planItem: { kind: 'planItem', id: 'direction_1' }, anchor1: 'Nieważny', anchor10: 'Bardzo ważny' } }]
    expect(compile(d, s).batch.operations.find(op => op.entity === 'interaction')).toMatchObject({ data: { kind: 'question', confirmation: { anchor1: 'Nieważny', anchor10: 'Bardzo ważny' } } })
  })
  it('retains goal evidence and updates an existing strategy using server-owned revisions', () => {
    const s = existingSeed(), evidence = [quote('source_1', s.sources.source_1.content)]
    s.matrix.goal = { id: 'goal_1', revision: 2, eventSequence: 2, review: 'accepted', data: { statement: 'Cel', successCriterion: 'Pomiar', evidence } }
    s.matrix.strategy = { id: 'strategy_1', revision: 3, eventSequence: 3, data: { mode: 'ASK', focus: [], reason: 'Powód', expectedProgress: 'Postęp', observedProgress: 'Stan', unresolvedNeeds: [], assessment: null } }
    const d = semanticDecision(); d.understanding.goal = { subject: { id: 'goal_1' }, content: { ...s.matrix.goal.data, evidence: { retain: true } } }
    const c = compile(d, s)
    expect(c.batch.operations.find(op => op.entity === 'goal')).toMatchObject({ type: 'update', expectedRevision: 2, changes: { evidence } })
    expect(c.batch.operations.find(op => op.entity === 'strategy')).toMatchObject({ type: 'update', expectedRevision: 3, target: { kind: 'strategy', id: 'strategy_1' }, changes: { mode: 'DEEPEN' } })
  })
  it('await_user points to an existing formal unanswered question and never creates a substitute', () => {
    const s = existingSeed(), d = semanticDecision()
    const { name: _name, ...q } = questionItem()
    s.interactions.question_1 = { id: 'question_1', revision: 2, eventSequence: 2, data: { ...q, kind: 'question', thread: { kind: 'thread', id: 'thread_1' }, tests: [], previousInteractions: [], confirmation: null } }
    d.response = { type: 'await_user', action: { type: 'answer_existing', interactions: [{ kind: 'interaction', id: 'question_1' }] } }
    const c = compile(d, s); expect(c.batch.operations.map(op => op.entity)).toEqual(['strategy']); expect(c.presentation.nextAction.targetIds).toEqual(['question_1'])
    s.sources.answer = { ...s.sources.source_1, id: 'answer', sequence: 2, replyToInteractionId: 'question_1' }
    expect(() => compile(d, s)).toThrow('INVALID_EXISTING_QUESTION')
  })
  it('PROPOSE awaiting actual pending review is preparation and produces no directions or questions', () => {
    const s = existingSeed(), d = semanticDecision('PROPOSE'); s.matrix.claims.claim_1.review = 'pending'
    d.response = { type: 'await_user', action: { type: 'review_interpretations', targets: [{ kind: 'claim', id: 'claim_1' }] } }
    const c = compile(d, s); expect(c.presentation.type).toBe('await_user'); expect(c.presentation.nextAction.type).toBe('review_interpretations'); expect(c.batch.operations.map(op => op.entity)).toEqual(['strategy'])
    s.matrix.claims.claim_1.review = 'accepted'; expect(() => compile(d, s)).toThrow('NO_PENDING_REVIEW')
  })
  it('data_conflict also precedes dependent promotion without clearing existing relation blockers', () => {
    const s = existingSeed(), d = replacementDecision(s); d.understanding.relations[0].content.kind = 'data_conflict'
    s.steps.prior_step = { id: 'prior_step', applied: {}, pending: ['blocked_relation'], requiredInteractions: [], deliveredInteractions: [], questionCount: 0, relationBlockers: [{ opId: 'blocked_relation', evidence: null }], status: 'needs_recovery' }
    const original = structuredClone(s.steps), c = compile(d, s), r = binding(c, 'relation'), p = binding(c, 'planItem')
    expect(c.batch.operations.find(op => op.opId === p.opId)!.dependsOn).toContain(r.opId); expect(s.steps).toEqual(original)
    expect(c.integration.required).toContain('ledger_slots_and_blockers')
  })
  it('exposes partial slot bindings for correction/quarantine without claiming a complete graph or accepted operations', () => {
    const s = existingSeed(), d = replacementDecision(s)
    d.understanding.relations[0].content.evidence = [{ sourceId: 'source_1', quote: 'invented' }, { sourceId: 'source_2', quote: null }]
    try { compile(d, s); throw Error('Expected error') } catch (error) {
      expect(error).toBeInstanceOf(SemanticCompilationError)
      const failure = error as SemanticCompilationError
      expect(failure.code).toBe('QUOTE_NOT_FOUND'); expect(failure.trace.graphComplete).toBe(false)
      expect(failure.trace.bindings.find(b => b.kind === 'relation')).toMatchObject({ subject: { new: 'zastąpienie' } })
      expect(failure.trace).not.toHaveProperty('accepted'); expect(failure).not.toHaveProperty('batch')
    }
    try { compile('{', s); throw Error('Expected error') } catch (error) {
      expect((error as SemanticCompilationError).trace).toEqual({ bindings: [], dependencyGraph: [], graphComplete: false })
    }
  })
})
