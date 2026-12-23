import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { ENGINE_VERSION, type EntityKind, type Principal, type Ref, type Session } from '../../../src/lib/server/problem-lpm/model'
import { authenticateGuest, createGuestCredential } from '../../../src/lib/server/problem-lpm/auth'
import { SqliteLpmRepository } from '../../../src/lib/server/problem-lpm/sqliteRepository'
import { LpmCommandGateway, newSessionId } from '../../../src/lib/server/problem-lpm/gateway'
import { compileSemanticDecision, prepareSemanticCompilation, type CompiledSemanticDecision } from '../../../src/lib/server/problem-lpm/semanticCompiler'
import { reduceCompiledSemanticDecision } from '../../../src/lib/server/problem-lpm/semanticAdmission'
import { replay } from '../../../src/lib/server/problem-lpm/reducer'
import { hash } from '../../../src/lib/server/problem-lpm/primitives'
import { SEMANTIC_ADMISSION_PROFILE, validatePlanItem } from '../../../src/lib/server/problem-lpm/integrity'
import type { SemanticDecision } from '../../../src/lib/server/problem-lpm/semanticDecision'
import { questionItem, semanticDecision } from '../../fixtures/problemLpmSemantic'
import { batch, claim, create, planItem, quote, ref, thread } from '../../fixtures/problemLpm'
const existingRefs = <K extends EntityKind>(refs: Ref<K>[]) => refs.map(ref => { if (!('id' in ref)) throw Error('Unresolved fixture reference'); return ref })
const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')

describe('B2 compiler + reducer + Integrity in existing real file SQLite transactions (isolated, no active Controller)', () => {
  let dir: string, filename: string, repository: SqliteLpmRepository, gateway: LpmCommandGateway<SqliteLpmRepository>, owner: Principal, sessionId: string, n: number
  let a: string, other: string, t: string, p: string, originalId: string, importantId: string, newerId: string
  const read = () => repository.read(owner, sessionId)
  const envelope = () => ({ engineVersion: ENGINE_VERSION, sessionId, commandId: `setup_${++n}`, expectedRevision: read().matrix.matrixRevision })
  const append = (content: string) => gateway.execute(owner, { ...envelope(), type: 'append_message', content, replyToInteractionId: null, score: null }).sourceId!
  const compile = (d: SemanticDecision, root: string, s = read()) => compileSemanticDecision(d, s, prepareSemanticCompilation(s, root))
  const execute = (c: CompiledSemanticDecision, commandId: string) => repository.execute(owner, sessionId, commandId, hash(c), c.baseRevision, s => reduceCompiledSemanticDecision(s, c, commandId, hash(c)))
  const reopen = () => { repository.close(); repository = new SqliteLpmRepository(filename); gateway = new LpmCommandGateway(repository) }
  const claimStatus = () => {
    const d = semanticDecision(); d.understanding.claims = [{ subject: { id: a }, content: { ...read().matrix.claims[a].data, evidence: { retain: true }, status: 'weakened' } }]
    d.response = { type: 'questions', questions: [questionItem(ref('thread', t))] }
    return d
  }
  const replacement = (): SemanticDecision => {
    const d = semanticDecision('PROPOSE')
    d.understanding.goal = { subject: { new: 'cel' }, content: { statement: 'Zmiana celu', successCriterion: 'Pomiar', evidence: [{ sourceId: originalId, quote: null }] } }
    d.understanding.claims = [{ subject: { new: 'B' }, content: { kind: 'hypothesis', statement: 'Nowsza interpretacja', status: 'proposed', evidence: [{ sourceId: newerId, quote: null }] } }]
    d.understanding.relations = [{ subject: { new: 'replacement' }, content: { kind: 'replacement', endpoints: [ref('claim', a), { kind: 'claim', new: 'B' }], evidence: [{ sourceId: originalId, quote: null }, { sourceId: newerId, quote: null }], reason: 'Zmiana danych', status: 'open', resolutionEvidence: [] } }]
    d.understanding.threads = [{ subject: { id: t }, content: { ...read().matrix.threads[t].data, linked: existingRefs(read().matrix.threads[t].data.linked), focus: 'Nowy opis wątku', evidence: { retain: true }, triggerEvidence: { retain: true } } }]
    d.response = { type: 'directions', planItems: [ref('planItem', p)], questions: [questionItem(ref('thread', t))] }
    return d
  }
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'lpm-b2-')); filename = join(dir, 'lpm.sqlite')
    repository = new SqliteLpmRepository(filename); gateway = new LpmCommandGateway(repository); owner = authenticateGuest(createGuestCredential()); sessionId = newSessionId(); n = 0
    gateway.createSession(owner, { engineVersion: ENGINE_VERSION, sessionId, commandId: 'create', language: 'pl' })
    originalId = append('A A'); importantId = append('Kierunek jest ważny.'); newerId = append('B')
    const e = { sourceId: originalId, start: 2, end: 3, quote: 'A' }
    const r = gateway.applyDecision(owner, { ...envelope(), batch: batch([create('claim', 'a', claim(e)), create('claim', 'other', { ...claim(e), statement: 'Druga interpretacja' }), create('thread', 'thread', { ...thread(), evidence: [e], triggerEvidence: [e] })], 'setup') })
    a = r.localIds.a; other = r.localIds.other; t = r.localIds.thread
    for (const id of [a, other]) gateway.execute(owner, { ...envelope(), type: 'review', target: ref('claim', id), expectedEntityRevision: read().matrix.claims[id].revision, decision: 'accepted' })
    const direction = gateway.applyDecision(owner, { ...envelope(), batch: batch([create('planItem', 'p', { ...planItem(a), status: 'confirmed', distinctnessReason: 'Jeden zakres', importance: { mode: 'explicit_user', evidence: [quote(importantId, read().sources[importantId].content)], decision: 'important', reason: 'Wyraźne potwierdzenie użytkownika' } })], 'direction') })
    p = direction.localIds.p
    expect(direction.technicalStatus).toBe('applied'); expect(() => validatePlanItem(read(), read().matrix.planItems[p])).not.toThrow()
  })
  afterEach(() => { repository.close(); rmSync(dir, { recursive: true, force: true }) })

  it('persists exact second-A evidence and accepted review, then genuinely changed content requires review', () => {
    const before = read(), c = compile(claimStatus(), 'status')
    expect(execute(c, 'status_command').technicalStatus).toBe('applied')
    reopen()
    expect(read().matrix.claims[a].review).toBe('accepted')
    expect(read().matrix.claims[a].data.evidence).toEqual(before.matrix.claims[a].data.evidence)
    expect(read().matrix.threads[t].data.evidence).toEqual(before.matrix.threads[t].data.evidence)
    const d = claimStatus(); d.understanding.claims[0].content.statement = 'Nowa interpretacja'
    // The model explicitly demotes the direction; retaining confirmed on a now pending basis would be rejected.
    d.understanding.planItems = [{ subject: { id: p }, content: { ...read().matrix.planItems[p].data, basis: existingRefs(read().matrix.planItems[p].data.basis), threads: existingRefs(read().matrix.planItems[p].data.threads), mergedInto: null, status: 'candidate', importance: null } }]
    expect(execute(compile(d, 'interpretation'), 'interpretation_command').technicalStatus).toBe('applied')
    expect(read().matrix.claims[a].review).toBe('pending')
    expect(replay(repository.events(owner, sessionId))).toEqual(read())
  })
  it('relation reason update preserves ambiguous historical quotes/endpoints, including across reopen/replay', () => {
    const e = read().matrix.claims[a].data.evidence[0]
    const initial = gateway.applyDecision(owner, { ...envelope(), batch: batch([create('relation', 'r', { kind: 'contradiction', endpoints: [ref('claim', a), ref('claim', other)], evidence: [e, e], reason: 'Pierwotny powód', status: 'open', resolutionEvidence: [] })], 'relation_seed') })
    const id = initial.localIds.r, original = structuredClone(read().matrix.relations[id].data)
    const d = semanticDecision()
    d.understanding.relations = [{ subject: { id }, content: { ...original, endpoints: existingRefs(original.endpoints), reason: 'Nowy powód', evidence: { retain: true }, resolutionEvidence: { retain: true } } }]
    d.response = { type: 'questions', questions: [questionItem(ref('thread', t))] }
    expect(execute(compile(d, 'reason'), 'reason_command').technicalStatus).toBe('applied')
    reopen(); expect(read().matrix.relations[id].data).toEqual({ ...original, reason: 'Nowy powód' })
    expect(read().matrix.claims[a].review).toBe('accepted')
    expect(replay(repository.events(owner, sessionId))).toEqual(read())
  })
  it('final guard persists rejection/recovery only: no goal, claim, relation, thread edit, strategy or question leaks', () => {
    const before = read(), count = repository.events(owner, sessionId).length
    const c = compile(replacement(), 'rejected'), receipt = execute(c, 'rejected_command')
    expect(receipt.technicalStatus).toBe('rejected')
    expect(receipt.integrityFailure).toEqual({ phase: 'final', entityKind: 'planItem', entityId: p, code: 'INELIGIBLE_BASIS' })
    reopen()
    const after = read(), event = repository.events(owner, sessionId).at(-1)!
    expect(after.matrix).toEqual({ ...before.matrix, matrixRevision: before.matrix.matrixRevision + 1, lastEventSequence: before.matrix.lastEventSequence + 1 })
    expect(after.sources).toEqual(before.sources); expect(after.interactions).toEqual(before.interactions)
    expect(event.type === 'committed' && event.changes).toEqual([])
    expect(after.steps.rejected.applied).toEqual({}); expect(after.steps.rejected.questionCount).toBe(0)
    expect(after.steps.rejected.deliveredInteractions).toEqual([]); expect(after.steps.rejected.relationBlockers).toHaveLength(1)
    expect(repository.events(owner, sessionId)).toHaveLength(count + 1)
    expect(repository.receipts(owner, sessionId).at(-1)).toEqual(receipt)
    expect(replay(repository.events(owner, sessionId))).toEqual(after)
  })
  it('retry after rejected commit and lost response returns stored receipt without executing stale compiled work', () => {
    const c = compile(replacement(), 'rejected'), receipt = execute(c, 'lost_rejected'), after = read(), events = repository.events(owner, sessionId)
    reopen()
    const callback = vi.fn((_s: Session) => { throw Error('MUST_NOT_REDUCE_AGAIN') })
    const retry = repository.execute(owner, sessionId, 'lost_rejected', hash(c), c.baseRevision, callback)
    expect(retry).toEqual(receipt); expect(callback).not.toHaveBeenCalled()
    expect(read()).toEqual(after); expect(repository.events(owner, sessionId)).toEqual(events)
    expect(() => repository.execute(owner, sessionId, 'lost_rejected', 'different_hash', c.baseRevision, callback)).toThrow('COMMAND_ID_CONFLICT')
  })
  it('explicit repair commits whole decision; replay and accepted retry preserve exact LPM and one question', () => {
    const d = replacement()
    d.understanding.planItems = [{ subject: { id: p }, content: { ...read().matrix.planItems[p].data, basis: existingRefs(read().matrix.planItems[p].data.basis), threads: existingRefs(read().matrix.planItems[p].data.threads), mergedInto: null, status: 'candidate', importance: null } }]
    const c = compile(d, 'successful'), receipt = execute(c, 'lost_accepted'), after = read(), events = repository.events(owner, sessionId)
    expect(receipt.technicalStatus).toBe('applied'); expect(receipt.admissionProfile).toBe(SEMANTIC_ADMISSION_PROFILE)
    expect(after.matrix.goal).not.toBeNull(); expect(after.matrix.strategy?.data.mode).toBe('PROPOSE')
    expect(Object.keys(after.matrix.claims)).toHaveLength(3); expect(Object.keys(after.matrix.relations)).toHaveLength(1)
    expect(Object.keys(after.interactions)).toHaveLength(1); expect(after.steps.successful.questionCount).toBe(1)
    reopen(); expect(execute(c, 'lost_accepted')).toEqual(receipt)
    expect(read()).toEqual(after); expect(repository.events(owner, sessionId)).toEqual(events)
    expect(replay(events)).toEqual(after)
  })
  it('a separately supplied explicit repair can reuse the rejected root and clear only its exact blocker', () => {
    const rejected = compile(replacement(), 'same_root'), first = execute(rejected, 'first_attempt')
    expect(first.technicalStatus).toBe('rejected')
    reopen()
    // No automatic correction builder/provider here: this is a new, complete
    // model decision fixture with an explicit status change, on the new snapshot.
    const d = replacement()
    d.understanding.planItems = [{ subject: { id: p }, content: { ...read().matrix.planItems[p].data, basis: existingRefs(read().matrix.planItems[p].data.basis), threads: existingRefs(read().matrix.planItems[p].data.threads), mergedInto: null, status: 'candidate', importance: null } }]
    const repaired = compile(d, 'same_root'), second = execute(repaired, 'explicit_repair')
    expect(second.technicalStatus).toBe('applied')
    for (const binding of rejected.bindings.filter(b => b.local)) expect(second.localIds[binding.local!]).toBe(first.localIds[binding.local!])
    expect(read().steps.same_root.relationBlockers).toEqual([])
    expect(read().steps.same_root.pending).toEqual([])
    expect(Object.keys(read().matrix.claims)).toHaveLength(3)
    expect(Object.keys(read().interactions)).toHaveLength(1)
    expect(replay(repository.events(owner, sessionId))).toEqual(read())
  })
  it('snapshot CAS rejects a stale decision before any LPM write', () => {
    const c = compile(claimStatus(), 'stale'); append('Nowa wypowiedź')
    const before = read(), events = repository.events(owner, sessionId)
    expect(() => execute(c, 'stale_command')).toThrow('VERSION_CONFLICT')
    expect(read()).toEqual(before); expect(repository.events(owner, sessionId)).toEqual(events)
  })
  it('native SQL failure rolls back even successfully guarded candidate, event and receipt; retry can commit once', () => {
    const c = compile(claimStatus(), 'sql_failure'), before = read(), events = repository.events(owner, sessionId)
    const db = new Database(filename)
    try {
      db.exec("CREATE TRIGGER fail_b2 BEFORE INSERT ON lpm_commands WHEN NEW.command_id='sql_failure_command' BEGIN SELECT RAISE(ABORT,'INJECTED_B2_SQL_FAILURE'); END;")
      expect(() => execute(c, 'sql_failure_command')).toThrow('INJECTED_B2_SQL_FAILURE')
      expect(read()).toEqual(before); expect(repository.events(owner, sessionId)).toEqual(events)
      expect(repository.receipts(owner, sessionId).some(r => r.commandId === 'sql_failure_command')).toBe(false)
      db.exec('DROP TRIGGER fail_b2')
    } finally { db.close() }
    expect(execute(c, 'sql_failure_command').technicalStatus).toBe('applied')
    expect(Object.keys(read().interactions)).toHaveLength(1)
    expect(replay(repository.events(owner, sessionId))).toEqual(read())
  })
})
