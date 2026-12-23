import { describe, expect, it } from 'vitest'
import { initialSession, type Batch, type Session, type PlanItemData } from '../../src/lib/server/problem-lpm/model'
import { reduceBatch, applyCommitted } from '../../src/lib/server/problem-lpm/reducer'
import { currentEvidence, validateEvidence, validatePlanAssessment } from '../../src/lib/server/problem-lpm/integrity'
import { batch, claim, create, local, planItem, question, quote, ref, strategy, thread, update } from '../fixtures/problemLpm'

const original = 'Nie wiem. 🙂 Pomiar jest ważny.'
function seed() {
  const s = initialSession('lpm_test', 'pl')
  s.sources.source = { id: 'source', sessionId: 'lpm_test', role: 'user', content: original, sequence: 1, replyToInteractionId: null, score: null }
  return s
}
const e = quote('source', original)
const reduce = (s: Session, b: Batch | unknown) => reduceBatch(s, b, 'command', 'hash')
const apply = (b: Batch) => reduce(seed(), b)
function ready(count = 1) {
  let s = apply(batch([create('claim', 'h', claim(e)), create('thread', 't', thread())])).session
  const h = Object.values(s.matrix.claims)[0]; h.review = 'accepted'
  const d: PlanItemData = { ...planItem(h.id), status: 'confirmed', distinctnessReason: 'Odrębny cel', importance: { mode: 'explicit_user', reason: 'Wskazane znaczenie', decision: 'important', evidence: [e] } }
  s = reduce(s, batch(Array.from({ length: count }, (_, i) => create('planItem', 'p' + i, { ...d, target: 'Cel ' + i })), 'promote')).session
  return s
}
function assessment(s: Session, route: 'simple' | 'standard' = 'simple') {
  return { route, sufficient: true, reason: 'Model ocenił wystarczalność', distinctnessReason: 'Odrębne zakresy', complexity: route === 'simple' ? { simple: true, reason: 'Ograniczona złożoność' } : null,
    selected: Object.keys(s.matrix.planItems).map(id => ref('planItem', id)), dispositions: Object.keys(s.matrix.threads).map(id => ({ target: ref('thread', id), disposition: 'deferred', reason: 'Poza zakresem planu' })) }
}
describe('LPM pure integrity/reducer (no LLM)', () => {
  it('is deterministic and does not mutate its original session', () => {
    const s = seed(), before = structuredClone(s), b = batch([create('claim', 'h', claim(e)), create('thread', 't', thread())])
    expect(reduce(s, b)).toEqual(reduce(s, b)); expect(s).toEqual(before)
  })
  it.each(['wrong', original.trim().replace('🙂 ', ''), original.replace(' ', '  ')])('rejects changed quotes: %s', quoteText => {
    expect(() => validateEvidence(seed(), { ...e, quote: quoteText })).toThrow('QUOTE_MISMATCH')
  })
  it('rejects foreign sources and UTF-16 offsets splitting an emoji', () => {
    expect(() => validateEvidence(seed(), { ...e, sourceId: 'unknown' })).toThrow('UNKNOWN_SOURCE')
    const start = original.indexOf('🙂')
    expect(() => validateEvidence(seed(), { ...e, start, end: start + 1, quote: original.slice(start, start + 1) })).toThrow('INVALID_QUOTE_RANGE')
    const s = seed(); s.sources.source.sessionId = 'lpm_foreign'; expect(() => validateEvidence(s, e)).toThrow('UNKNOWN_SOURCE')
  })
  it('infers local dependencies and atomically rejects a question with its invalid hypothesis', () => {
    const b = batch([create('claim', 'h', claim({ ...e, quote: 'invented' })), create('thread', 't', thread()), create('interaction', 'q', { ...question('t'), tests: [local('claim', 'h')] })], 'a', ['q'])
    const r = apply(b); expect(r.receipt.technicalStatus).toBe('rejected'); expect(r.receipt.facilitationStatus).toBe('needs_recovery')
    expect(Object.keys(r.session.matrix.claims)).toHaveLength(0); expect(Object.keys(r.session.matrix.threads)).toHaveLength(0)
  })
  it('does not fall back to an existing ID when a local reference has the wrong type', () => {
    const r = apply(batch([create('thread', 't', thread()), create('interaction', 'q', { ...question('t'), tests: [local('claim', 't')] })]))
    expect(r.receipt.operations[1].code).toBe('UNKNOWN_LOCAL_REFERENCE'); expect(Object.keys(r.session.interactions)).toHaveLength(0)
  })
  it('validates updates against their expected entity revision', () => {
    const first = apply(batch([create('thread', 't', thread())])); const id = first.receipt.localIds.t
    const stale = reduce(first.session, batch([update('thread', id, 0, { focus: 'Nowszy pomiar' })], 'update'))
    expect(stale.receipt.operations[0].code).toBe('ENTITY_REVISION_CONFLICT'); expect(stale.session.matrix.threads[id].data.focus).toBe(thread().focus)
  })
  it('requires outcome for closing, and explicit trigger for reopening; never decides whether closure is wise', () => {
    const first = apply(batch([create('thread', 't', { ...thread(), status: 'closed', outcome: 'Nie wiem' })])); const id = first.receipt.localIds.t
    expect(first.receipt.technicalStatus).toBe('applied')
    const r = reduce(first.session, batch([update('thread', id, 1, { status: 'active' })], 'bad'))
    expect(r.receipt.technicalStatus).toBe('rejected')
    const good = reduce(first.session, batch([update('thread', id, 1, { status: 'active', reopenReason: 'Nowe źródło', triggerEvidence: [e] })], 'good'))
    expect(good.receipt.technicalStatus).toBe('applied')
    expect(apply(batch([create('thread', 't', { ...thread(), status: 'closed' })])).receipt.technicalStatus).toBe('rejected')
  })
  it('accepts the same question wording and zero questions: semantic choice belongs to the Controller', () => {
    const r = apply(batch([create('thread', 't', thread()), create('interaction', 'q1', question('t')), create('interaction', 'q2', question('t'))]))
    expect(r.receipt.facilitationStatus).toBe('complete'); expect(Object.keys(r.session.interactions)).toHaveLength(2)
    expect(apply(batch([create('strategy', 's', strategy())])).receipt.facilitationStatus).toBe('not_requested')
  })
  it('enforces a total of three new questions per logical step including corrections', () => {
    const r = apply(batch([create('thread', 't', thread()), ...[1, 2, 3].map(i => create('interaction', 'q' + i, question('t')))]))
    const more = reduce(r.session, batch([create('interaction', 'q4', { ...question('t'), thread: ref('thread', r.receipt.localIds.t) })]))
    expect(more.receipt.operations[0].code).toBe('QUESTION_LIMIT'); expect(Object.keys(more.session.interactions)).toHaveLength(3)
    const all = apply(batch([create('thread', 't', thread()), ...[1, 2, 3, 4].map(i => create('interaction', 'q' + i, question('t')))]))
    expect(Object.keys(all.session.interactions)).toHaveLength(0)
  })
  it('rejects changed identity of an applied operation without overwriting it', () => {
    const r = apply(batch([create('thread', 't', thread())]))
    const second = reduce(r.session, batch([create('thread', 't', { ...thread(), focus: 'Changed' })]))
    expect(second.receipt.operations[0].code).toBe('APPLIED_OP_CHANGED'); expect(second.session.matrix.threads).toEqual(r.session.matrix.threads)
    expect(second.session.steps.step.pending).toEqual([])
  })
  it('rejects missing dependencies and cycles without applying an arbitrary order', () => {
    const a = { ...create('thread', 'a', thread()), dependsOn: ['b'] }, b = { ...create('thread', 'b', thread()), dependsOn: ['a'] }
    expect(apply(batch([a, b])).receipt.operations.some(o => o.code === 'DEPENDENCY_CYCLE')).toBe(true)
    expect(apply(batch([a])).receipt.operations[0].code).toBe('UNKNOWN_DEPENDENCY')
  })
  it('a malformed individual target cannot crash or discard independent operations', () => {
    const r = apply(batch([create('thread', 'good', thread()), { ...update('thread', 'missing', 1, { focus: 'x' }), target: null } as never]))
    expect(r.receipt.technicalStatus).toBe('partial'); expect(Object.keys(r.session.matrix.threads)).toHaveLength(1)
  })
  it('a malformed grouped operation blocks its entire declared group', () => {
    const r = apply(batch([create('thread', 'good', thread(), 'atomic'), { ...update('thread', 'missing', 1, { focus: 'x' }), group: 'atomic', target: null } as never]))
    expect(r.receipt.technicalStatus).toBe('rejected'); expect(Object.keys(r.session.matrix.threads)).toHaveLength(0)
  })
  it('rejects forbidden metadata changes and unsafe object keys', () => {
    const r = apply(batch([create('claim', 'h', { ...claim(e), review: 'accepted' } as never)]))
    expect(r.receipt.operations[0].code).toBe('INVALID_FIELDS')
    expect(() => apply(batch([create('thread', 'constructor', thread())]))).toThrow('INVALID_ID')
  })
  it('does not conflate input count, standard readiness and simple semantic assessment', () => {
    const s = ready(1)
    expect(() => validatePlanAssessment(s, assessment(s, 'standard'))).toThrow('STANDARD_REQUIRES_THREE_INPUTS')
    expect(() => validatePlanAssessment(s, { ...assessment(s), complexity: null })).toThrow('INVALID_OBJECT')
    expect(() => validatePlanAssessment(s, { ...assessment(s), complexity: { simple: false, reason: 'Złożone' } })).toThrow('MISSING_SIMPLE_JUDGMENT')
    expect(() => validatePlanAssessment(s, { ...assessment(s), sufficient: false })).toThrow('INSUFFICIENT_ASSESSMENT')
    expect(() => validatePlanAssessment(s, assessment(s))).not.toThrow()
    const three = ready(3); expect(() => validatePlanAssessment(three, assessment(three, 'standard'))).not.toThrow()
  })
  it('requires dispositions but allows explicitly deferred open threads', () => {
    const s = ready(); expect(() => validatePlanAssessment(s, { ...assessment(s), dispositions: [] })).toThrow('INCOMPLETE_PLAN_COVERAGE')
    expect(() => validatePlanAssessment(s, assessment(s))).not.toThrow()
  })
  it('pending user review is not something the model can skip', () => {
    const s = ready(); Object.values(s.matrix.claims)[0].review = 'pending'
    expect(() => validatePlanAssessment(s, assessment(s))).toThrow('PENDING_REVIEW')
  })
  it('a malformed correction leaves a durable promotion blocker but preserves independent history', () => {
    const s = ready(), h = Object.keys(s.matrix.claims)[0]
    const malformed = create('relation', 'r', { kind: 'replacement', endpoints: [ref('claim', h), ref('claim', 'missing')], evidence: [e, e], reason: 'Korekta', status: 'open', resolutionEvidence: [] })
    const r = reduce(s, batch([malformed, create('thread', 'independent', thread()), create('planItem', 'p', { ...Object.values(s.matrix.planItems)[0].data, target: 'Inny cel' })], 'faulty'))
    expect(r.receipt.technicalStatus).toBe('partial'); expect(r.session.steps.faulty.relationBlockers.map(b => b.opId)).toEqual(['r'])
    expect(r.receipt.operations[2].code).toBe('UNRESOLVED_INTEGRITY_BLOCKER')
    expect(() => validatePlanAssessment(r.session, assessment(r.session))).toThrow('UNRESOLVED_INTEGRITY_BLOCKER')
  })
  it('accepted source replacements make old evidence historical without mutating it', () => {
    let s = seed(); s.sources.newSource = { ...s.sources.source, id: 'newSource', content: 'Nowy pomiar', sequence: 2 }
    const newer = quote('newSource', 'Nowy pomiar')
    s = reduce(s, batch([create('claim', 'old', claim(e)), create('claim', 'new', claim(newer)), create('relation', 'replacement', { kind: 'replacement', endpoints: [local('claim', 'old'), local('claim', 'new')], evidence: [e, newer], reason: 'Użytkownik skorygował pomiar', status: 'open', resolutionEvidence: [] })])).session
    expect(currentEvidence(s, e)).toBe(false); expect(currentEvidence(s, newer)).toBe(true); expect(s.sources.source.content).toBe(original)
  })
  it('a malformed planned interaction still preserves independent valid changes and explicit recovery', () => {
    const r = apply(batch([create('thread', 'good', thread()), { opId: 'q', entity: 'interaction', type: 'create' } as never], 'partial', ['q']))
    expect(r.receipt.technicalStatus).toBe('partial'); expect(r.receipt.facilitationStatus).toBe('needs_recovery')
    expect(Object.keys(r.session.matrix.threads)).toHaveLength(1)
  })
  it('a malformed update prevents its consumers from reading stale evidence', () => {
    const s = ready(), h = Object.values(s.matrix.claims)[0]
    const badUpdate = { ...update('claim', h.id, h.revision, { statement: 'Sprostowanie' }), unknownField: true }
    const promotion = create('planItem', 'newInput', Object.values(s.matrix.planItems)[0].data)
    const r = reduce(s, batch([badUpdate, promotion], 'malformed'))
    expect(r.receipt.operations[1].status).toBe('blocked'); expect(Object.keys(r.session.matrix.planItems)).toHaveLength(1)
  })
  it('malformed relation envelopes cannot bypass the provenance quarantine', () => {
    const s = ready()
    const malformed = { opId: 'r', type: 'create', entity: 'relation' }
    const r = reduce(s, batch([create('planItem', 'p', Object.values(s.matrix.planItems)[0].data), malformed as never], 'faulty'))
    expect(r.receipt.operations[0].code).toBe('UNRESOLVED_INTEGRITY_BLOCKER')
    expect(r.session.steps.faulty.relationBlockers[0].evidence).toBeNull()
  })
  it.each(['goal', 'claim', 'thread', 'relation', 'planItem', 'strategy', 'interaction'] as const)('rejects null %s data without crashing the batch', entity => {
    const r = apply(batch([create(entity, 'bad', null as never), create('thread', 'good', thread())]))
    expect(r.receipt.operations[0].status).toBe('rejected')
    expect(Object.keys(r.session.matrix.threads)).toHaveLength(1)
  })

  it('rejects cross-session and out-of-sequence events during replay', () => {
    const result = apply(batch([create('thread', 't', thread())]))
    expect(() => applyCommitted(initialSession('lpm_another', 'pl'), result.event)).toThrow('EVENT_SESSION_MISMATCH')
    expect(() => applyCommitted(result.session, result.event)).toThrow('EVENT_SEQUENCE_CONFLICT')
  })
  it('a scoped relation error cannot block confirmed inputs based on unrelated sources', () => {
    const s = ready(), h = Object.keys(s.matrix.claims)[0]
    s.sources.other = { ...s.sources.source, id: 'other', content: 'Inne źródło', sequence: 2 }
    const other = quote('other', 'Inne źródło')
    const relation = create('relation', 'r', { kind: 'replacement', endpoints: [ref('claim', h), ref('claim', 'missing')], evidence: [other, other], reason: 'Korekta innych danych', status: 'open', resolutionEvidence: [] })
    const r = reduce(s, batch([relation, create('planItem', 'p', Object.values(s.matrix.planItems)[0].data)], 'scoped'))
    expect(r.receipt.operations[0].status).toBe('rejected'); expect(r.receipt.operations[1].status).toBe('applied')
  })

  it.each(['id', 'local'] as const)('reproduces report focus goal via %s without guessing IDs', key => {
    const goal = create('goal', 's1', { statement: 'Cel', successCriterion: 'Pomiar', evidence: [e] })
    if (goal.type !== 'create') throw new Error('fixture')
    goal.local = 'g1'
    const st = create('strategy', 's2', { ...strategy(), mode: 'PROPOSE', focus: [{ kind: 'goal', [key]: 'g1' }] } as never)
    st.dependsOn = ['s1']
    const r = apply(batch([goal, st], 'report', ['s2']))
    expect(r.receipt.expectationErrors).toMatchObject([{ code: 'INVALID_PLANNED_INTERACTION', opId: 's2' }])
    // Local resolves the new goal, but focus still requires thread; id is never a local alias.
    expect(r.receipt.operations[1].code).toBe('INVALID_ENUM')
    expect(r.session.matrix.goal).toBeNull() // genuine dependency group remains atomic
  })
  it.each(['id', 'local'] as const)('resolves same-step goal references strictly via %s', key => {
    const goal = create('goal', 'g1', { statement: 'Cel', successCriterion: 'Pomiar', evidence: [e] })
    const t = create('thread', 't', { ...thread(), linked: [{ kind: 'goal', [key]: 'g1' }] } as never)
    const r = apply(batch([goal, t]))
    if (key === 'local') {
      expect(r.receipt.technicalStatus).toBe('applied')
      expect(Object.values(r.session.matrix.threads)[0].data.linked).toEqual([ref('goal', r.receipt.localIds.g1)])
    } else {
      expect(r.receipt.operations[1].code).toBe('UNKNOWN_REFERENCE')
      expect(r.session.matrix.goal).not.toBeNull()
    }
  })
  it('preserves independent goal/strategy despite wrong expectation and retries exact operations once', () => {
    const ops = [create('goal', 'g', { statement: 'Cel', successCriterion: 'Pomiar', evidence: [e] }), create('strategy', 's', { ...strategy(), mode: 'PROPOSE' })]
    const first = apply(batch(ops, 'delivery', ['s']))
    expect(first.receipt.technicalStatus).toBe('partial')
    expect(first.receipt.operations.map(o => o.status)).toEqual(['applied', 'applied'])
    expect(first.receipt.facilitationStatus).toBe('needs_recovery')
    const n = create('interaction', 'n', { ...question('unused'), kind: 'notice', thread: null, text: 'Proponuję porównać metody pomiaru.' })
    const second = reduce(first.session, batch([...ops, n], 'delivery', ['n']))
    expect(second.receipt.operations.map(o => o.status)).toEqual(['already_applied', 'already_applied', 'applied'])
    expect(second.receipt.facilitationStatus).toBe('complete')
    expect(second.event.type === 'committed' && second.event.changes.map(c => c.kind)).toEqual(['interaction'])
  })
  it('requires an actual admitted direction for matrix_result, never a strategy or missing ID', () => {
    const ops = [create('claim', 'h', claim(e)), create('planItem', 'p', { ...planItem('unused'), basis: [local('claim', 'h')] }), create('strategy', 's', { ...strategy(), mode: 'PROPOSE' })]
    const r = apply({ ...batch(ops), expectation: { kind: 'matrix_result', opIds: ['p'] } })
    expect(r.receipt.facilitationStatus).toBe('complete'); expect(Object.keys(r.session.interactions)).toHaveLength(0)
    for (const id of ['s', 'missing']) {
      const bad = apply({ ...batch(ops), expectation: { kind: 'matrix_result', opIds: [id] } })
      expect(bad.receipt.facilitationStatus).toBe('needs_recovery')
      expect(bad.receipt.expectationErrors?.[0].code).toBe('INVALID_PLANNED_MATRIX_RESULT')
    }
  })

})
