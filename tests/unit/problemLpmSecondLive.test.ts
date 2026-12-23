import { LEGACY_CONTROLLER_VERSIONS } from '../../src/lib/server/problem-lpm/controllerVersions'
import { describe, expect, it } from 'vitest'
import captured from '../fixtures/problemLpmSecondLive.json'
import { initialSession, type Batch, type Operation, type Session } from '../../src/lib/server/problem-lpm/model'
import { reduceBatch } from '../../src/lib/server/problem-lpm/reducer'
import { controllerCommit } from '../../src/lib/server/problem-lpm/controllerLedger'
import { buildControllerContext } from '../../src/lib/server/problem-lpm/controllerContext'
import { resolveQuotedEvidence } from '../../src/lib/server/problem-lpm/controllerEvidence'
import { validateEvidence } from '../../src/lib/server/problem-lpm/integrity'
import { projectLpmDev } from '../../src/lib/server/problem-lpm/devProjection'
import { CONTROLLER_SCHEMA } from '../../src/lib/server/problem-lpm/controllerSchema'
import type { ControllerAction, ModelResult } from '../../src/lib/server/problem-lpm/controllerTypes'
import { claim, create, local, planItem, question, strategy } from '../fixtures/problemLpm'

const history = captured.runs[0], first = history.attempts[0], second = history.attempts[1]
const source = first.context.latestMessage!
const initialDecision = first.decision as unknown as Omit<Batch, 'rootStepId'>
const correctionDecision = second.decision as unknown as Omit<Batch, 'rootStepId'>
function seed() {
  const s = initialSession(captured.sessionId, 'pl')
  s.sources[source.id] = { ...structuredClone(source), role: 'user' }
  s.matrix.matrixRevision = 1; s.matrix.lastEventSequence = 1
  return s
}
const quoteInput = { sourceId: source.id, quote: source.content }
const reduce = (s: Session, decision = initialDecision) => reduceBatch(s, { ...decision, rootStepId: history.rootStepId }, 'admission', 'requestHash')
function newInput(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(newInput)
  if (!value || typeof value !== 'object') return value
  const object = value as Record<string, unknown>
  if ('sourceId' in object && 'quote' in object) return { sourceId: object.sourceId, quote: object.quote }
  return Object.fromEntries(Object.entries(object).map(([key, item]) => [key, newInput(item)]))
}
function fixedDecision() {
  const b = newInput(initialDecision) as typeof initialDecision
  for (const op of b.operations) if (op.opId !== 's1') op.dependsOn = ['s1']
  return b
}
function proposedCorrection() {
  const b = fixedDecision()
  const h = create('claim', 'h1', claim(quoteInput as never))
  const p = create('planItem', 'p1', { ...planItem('unused'), target: 'Zweryfikować rozkład siły osiowej niezależnym pomiarem.', basis: [local('claim', 'h1')] })
  const notice = structuredClone(correctionDecision.operations[0])
  if (notice.type !== 'create' || notice.entity !== 'interaction') throw new Error('fixture')
  notice.data.text = 'Proponuję zweryfikować rozkład siły osiowej niezależnym pomiarem.'
  notice.dependsOn.push('p1')
  return { operations: [...b.operations, h, p, notice], expectation: { kind: 'matrix_result' as const, opIds: ['p1'] } }
}
function harness() {
  let s = seed(), number = 0
  const record = (action: ControllerAction) => { s = controllerCommit(s, 'command' + ++number, 'hash', action).session }
  record({ type: 'begin', versions: LEGACY_CONTROLLER_VERSIONS, runId: history.id, resumeOf: null, now: 100, deadlineAt: 45100 })
  const finish = (decision: typeof initialDecision, result?: ModelResult) => {
    const n = (s.controllerRuns![history.id].attempts.length || 0) + 1
    record({ type: 'reserve', runId: history.id, now: 100 + n, model: 'gpt-4.1-mini', reservationUsd: 0.01, request: {}, maxCalls: 6, maxCostUsd: 0.25 })
    record({ type: 'finish', runId: history.id, attempt: n, now: 200 + n, result: result || { ...(first.result as ModelResult), content: JSON.stringify(decision) }, decision })
    return s.controllerRuns![history.id]
  }
  return { finish, session: () => s, context: () => buildControllerContext(s, s.controllerRuns![history.id]).packet.correction }
}

describe('second live session: exact recorded outputs, no provider calls', () => {
  it('replays first response with the original three rejection codes and missing n1', () => {
    const r = reduce(seed())
    expect(r.receipt.operations).toEqual(first.receipt!.operations)
    expect(r.receipt.expectationErrors).toEqual(first.receipt!.expectationErrors)
    expect(r.receipt.technicalStatus).toBe('rejected')
    expect(r.session.matrix.goal).toBeNull(); expect(r.session.matrix.strategy).toBeNull(); expect(r.session.matrix.threads).toEqual({})
    expect(r.session.steps[history.rootStepId].pending).toEqual(['s1', 's2', 't1'])
    const directSecond = reduce(r.session, correctionDecision)
    expect(directSecond.receipt.operations[0].code).toBe('UNKNOWN_DEPENDENCY')
  })
  it('replays both original Controller responses; the second lacks strategy and is not admitted', () => {
    const h = harness()
    const one = h.finish(initialDecision, first.result as ModelResult)
    expect(one.attempts[0].accepted).toBe(0)
    expect(one.attempts[0].receipt?.operations).toEqual(first.receipt!.operations)
    const two = h.finish(correctionDecision, second.result as ModelResult)
    expect(two.status).toBe('needs_recovery'); expect(two.error).toBe('MISSING_OR_MULTIPLE_STRATEGY')
    expect(two.attempts.map(a => a.accepted)).toEqual([0, 0]); expect(two.attempts[1].receipt).toBeNull()
    expect(h.session().matrix.goal).toBeNull(); expect(h.session().interactions).toEqual({})
  })
  it('resolves the entire literal 808-character V-Clamp source without model offsets', () => {
    expect(source.content.length).toBe(808)
    expect(resolveQuotedEvidence(seed(), quoteInput)).toEqual({ ...quoteInput, start: 0, end: 808 })
    expect(() => validateEvidence(seed(), { ...quoteInput, start: 0, end: 494 })).toThrow('QUOTE_MISMATCH')
    const defs = CONTROLLER_SCHEMA.$defs as Record<string, { required: string[] }>
    expect(defs.evidence.required).toEqual(['sourceId', 'quote'])
  })
  it('does not translate g1 in dependsOn to s1, even after quote input is fixed', () => {
    const r = reduce(seed(), newInput(initialDecision) as typeof initialDecision)
    expect(r.receipt.operations.map(o => [o.opId, o.status, o.code])).toEqual([
      ['s1', 'applied', null], ['s2', 'rejected', 'UNKNOWN_DEPENDENCY'], ['t1', 'rejected', 'UNKNOWN_DEPENDENCY'],
    ])
    expect(r.receipt.technicalStatus).toBe('partial')
    expect(r.session.matrix.goal?.data.evidence).toEqual([{ ...quoteInput, start: 0, end: 808 }])
  })
  it('describes all failed operations, rejected local IDs, dependencies and required complete strategy', () => {
    const h = harness(); h.finish(initialDecision)
    const c = h.context()!
    expect(c.operationResults.map(o => [o.opId, o.status, o.code])).toEqual(first.receipt!.operations.map(o => [o.opId, o.status, o.code]))
    expect(c.acceptedLocalIds).toEqual({})
    expect(c.localSymbols.every(o => o.acceptedId === null)).toBe(true)
    expect(c.requiredOpIds).toEqual(['s1', 's2', 't1'])
    expect(c.strategyRequirement).toMatchObject({ required: true, opIds: ['s2'] })
    expect(c.completeResponseRequired).toBe(true)
    expect(c.dependencyGraph.find(o => o.opId === 's2')).toMatchObject({ dependsOn: ['g1'], inferredDependsOn: ['t1'], unknownDependencies: [{ id: 'g1', localProducerOpId: 's1' }] })
    expect(c.requiredRepair.map(e => e.code)).toEqual(expect.arrayContaining(['QUOTE_MISMATCH', 'UNKNOWN_DEPENDENCY', 'INVALID_PLANNED_INTERACTION', 'MISSING_OR_MULTIPLE_STRATEGY']))
  })
  it('repairs the fully rejected group with literal quotes, exact dependencies and real PROPOSE cards without a question', () => {
    const h = harness(); h.finish(initialDecision)
    const run = h.finish(proposedCorrection())
    expect(run.status).toBe('complete'); expect(run.attempts.map(a => a.accepted)).toEqual([0, 6])
    expect(run.attempts).toHaveLength(2)
    const s = h.session(), view = projectLpmDev(s, [])
    expect(s.matrix.goal?.data.evidence[0]).toEqual({ ...quoteInput, start: 0, end: 808 })
    expect(view.matrix.strategy?.data.mode).toBe('PROPOSE')
    expect(Object.values(view.matrix.planItems).map(p => p.data.target)).toEqual(['Zweryfikować rozkład siły osiowej niezależnym pomiarem.'])
    expect(view.interactions.map(i => i.data.kind)).toEqual(['notice'])
    expect(s.steps[run.rootStepId].pending).toEqual([])
    expect(run.attempts[1].receipt?.atomicGroups).toEqual([['s1', 's2', 't1', 'h1', 'p1', 'n1']])
    expect(reduce(s, proposedCorrection()).receipt.operations.every(o => o.status === 'already_applied')).toBe(true)
  })
  it('partial repair uses only accepted local IDs and restores rejected dependent producers', () => {
    const h = harness(); h.finish(newInput(initialDecision) as typeof initialDecision)
    const c = h.context()!
    expect(c.acceptedLocalIds).toEqual({ g1: h.session().matrix.goal!.id })
    expect(c.requiredOpIds).toEqual(['s2', 't1']); expect(c.strategyRequirement.required).toBe(true)
    const repaired = proposedCorrection(); repaired.operations = repaired.operations.filter(o => o.opId !== 's1')
    const run = h.finish(repaired)
    expect(run.status).toBe('complete'); expect(run.attempts.map(a => a.accepted)).toEqual([1, 5])
    expect(h.session().matrix.goal!.revision).toBe(4)
    expect(h.session().steps[run.rootStepId].pending).toEqual([])
  })
  it('does not hide a rejected rewrite or expose its changed local symbol as an accepted ID', () => {
    const h = harness(); h.finish(fixedDecision())
    const changed = fixedDecision()
    const goal = changed.operations[0]
    if (goal.type !== 'create') throw new Error('fixture')
    goal.local = 'forgedAlias'
    h.finish(changed)
    const c = h.context()!
    expect(c.acceptedLocalIds).toHaveProperty('g1'); expect(c.acceptedLocalIds).not.toHaveProperty('forgedAlias')
    expect(c.requiredRepair.some(r => r.code === 'APPLIED_OP_CHANGED')).toBe(true)
    expect(c.operationHistory.filter(o => o.opId === 's1').map(o => o.status)).toEqual(['applied', 'rejected'])
  })
  it('ASK remains legal when the model cannot yet ground candidate directions', () => {
    const h = harness(); h.finish(initialDecision)
    const repaired = fixedDecision()
    const st = repaired.operations.find(o => o.entity === 'strategy')!
    if (st.type !== 'create' || st.entity !== 'strategy') throw new Error('fixture')
    st.data.mode = 'ASK'
    const notice = structuredClone(correctionDecision.operations[0])
    if (notice.type !== 'create' || notice.entity !== 'interaction') throw new Error('fixture')
    notice.data.kind = 'question'; notice.data.text = 'Jak sprawdzasz wskazania czujników przed pomiarem?'
    repaired.operations.push(notice)
    const run = h.finish(repaired)
    expect(run.status).toBe('complete'); expect(Object.values(h.session().matrix.planItems)).toHaveLength(0)
    expect(h.session().matrix.strategy?.data.mode).toBe('ASK')
  })
  it('does not allow unrelated new operations outside a delivery dependency group', () => {
    const h = harness(); h.finish(initialDecision)
    const repaired = proposedCorrection()
    repaired.operations.push(create('goal', 'unrelated', { statement: 'Inny cel', successCriterion: 'Inny wynik', evidence: [quoteInput as never] }))
    const run = h.finish(repaired)
    expect(run.error).toBe('REPAIR_CHANGED_SCOPE'); expect(h.session().matrix.goal).toBeNull()
  })
  it('a complete valid dependency group may be saved while the missing interaction remains explicit', () => {
    const h = harness(); const run = h.finish(fixedDecision())
    expect(run.attempts[0].accepted).toBe(3)
    expect(run.error).toBe('INVALID_PLANNED_INTERACTION')
    const c = h.context()!
    expect(c.strategyRequirement.required).toBe(false); expect(Object.keys(c.acceptedLocalIds)).toEqual(['g1', 'str1', 't1'])
    expect(c.requiredRepair.some(e => 'opId' in e && e.opId === 'n1')).toBe(true)
  })
  it('a notice promising future proposals does not complete PROPOSE and is not semantically rewritten or rejected', () => {
    const h = harness()
    const ops: Operation[] = [create('strategy', 's', { ...strategy(), mode: 'PROPOSE' }), create('interaction', 'n', { ...question('unused'), kind: 'notice', thread: null, text: 'Mogę zaproponować metody.' })]
    const d = { operations: ops, expectation: { kind: 'interaction' as const, opIds: ['n'] } }
    h.finish(d); const run = h.finish({ operations: [], expectation: { kind: 'matrix_only', reason: 'Nie utworzono kierunków' } })
    expect(run.status).toBe('needs_recovery'); expect(run.error).toBe('MISSING_PROPOSAL_ITEMS')
    expect(run.attempts[0].accepted).toBe(2)
    expect(h.session().steps[run.rootStepId].status).toBe('needs_recovery')
    expect(Object.values(h.session().interactions)[0].data.text).toBe('Mogę zaproponować metody.')
  })
})

describe('literal quote resolver integrity', () => {
  it.each(['aaaa', 'raz raz'])('rejects repeated and overlapping matches in %s', content => {
    const s = seed(); s.sources[source.id].content = content
    expect(() => resolveQuotedEvidence(s, { sourceId: source.id, quote: content === 'aaaa' ? 'aa' : 'raz' })).toThrow('AMBIGUOUS_QUOTE')
  })
  it('preserves whitespace, newlines, emoji and UTF-16 offsets exactly', () => {
    const s = seed(); s.sources[source.id].content = '  🙂\n A\tB  '
    expect(resolveQuotedEvidence(s, { sourceId: source.id, quote: '🙂\n A\t' })).toMatchObject({ start: 2, end: 8, quote: '🙂\n A\t' })
    expect(() => resolveQuotedEvidence(s, { sourceId: source.id, quote: '🙂 A B' })).toThrow('QUOTE_NOT_FOUND')
    expect(() => resolveQuotedEvidence(s, { sourceId: source.id, quote: '\ud83d' })).toThrow('INVALID_QUOTE_RANGE')
  })
  it('rejects unknown/foreign sources and Unicode normalization changes', () => {
    const s = seed(); s.sources[source.id].content = 'e\u0301'
    expect(() => resolveQuotedEvidence(s, { sourceId: 'missing', quote: 'e\u0301' })).toThrow('UNKNOWN_SOURCE')
    expect(() => resolveQuotedEvidence(s, { sourceId: source.id, quote: 'é' })).toThrow('QUOTE_NOT_FOUND')
    s.sources[source.id].sessionId = 'lpm_foreign'
    expect(() => resolveQuotedEvidence(s, { sourceId: source.id, quote: 'e\u0301' })).toThrow('UNKNOWN_SOURCE')
  })
  it('rejects missing or ambiguous quote operations without discarding unrelated operations', () => {
    const s = seed(); s.sources[source.id].content = 'cel cel'
    const r = reduce(s, { operations: [create('goal', 'g', { statement: 'Cel', successCriterion: 'Pomiar', evidence: [{ sourceId: source.id, quote: 'cel' } as never] }), create('strategy', 's', strategy())], expectation: { kind: 'matrix_only', reason: 'Przygotowanie' } })
    expect(r.receipt.operations[0].code).toBe('AMBIGUOUS_QUOTE'); expect(r.receipt.operations[1].status).toBe('applied')
    expect(r.session.matrix.goal).toBeNull()
  })
})
