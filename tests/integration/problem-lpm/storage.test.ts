import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { ENGINE_VERSION, type Batch, type Principal } from '../../../src/lib/server/problem-lpm/model'
import { authenticateGuest, createGuestCredential } from '../../../src/lib/server/problem-lpm/auth'
import { SqliteLpmRepository } from '../../../src/lib/server/problem-lpm/sqliteRepository'
import { LpmCommandGateway, newSessionId } from '../../../src/lib/server/problem-lpm/gateway'
import { replay } from '../../../src/lib/server/problem-lpm/reducer'
import { batch, claim, create, local, planItem, question, quote, ref, strategy, thread, update } from '../../fixtures/problemLpm'
import { runProblemV2 } from '../../../src/lib/server/makemyproblem-v2/problemV2Flow.js'
import { createProblemV2Session, readProblemV2Session } from '../../../src/lib/server/makemyproblem-v2/problemV2Session.js'
const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')

describe('LPM Gateway + real file SQLite', () => {
  let dir: string, filename: string, repository: SqliteLpmRepository, gateway: LpmCommandGateway<SqliteLpmRepository>, owner: Principal, sessionId: string, n: number, credential: string
  const envelope = (commandId = 'c' + ++n) => ({ engineVersion: ENGINE_VERSION, sessionId, commandId, expectedRevision: gateway.read(owner, sessionId).matrix.matrixRevision })
  const read = () => gateway.read(owner, sessionId)
  const apply = (b: Batch) => gateway.applyDecision(owner, { ...envelope(), batch: b })
  const message = (content = 'Siła osiowa V-Clampy jest dla mnie ważna.') => gateway.execute(owner, { ...envelope(), type: 'append_message', content, replyToInteractionId: null, score: null })
  const seed = () => { const content = 'Siła osiowa V-Clampy jest dla mnie ważna.'; const sourceId = message(content).sourceId!; const e = quote(sourceId, content); const r = apply(batch([create('claim', 'h', claim(e)), create('thread', 't', thread())], 'seed')); return { e, h: r.localIds.h, t: r.localIds.t } }
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'lpm-storage-')); filename = join(dir, 'lpm.sqlite'); repository = new SqliteLpmRepository(filename); gateway = new LpmCommandGateway(repository)
    credential = createGuestCredential(); owner = authenticateGuest(credential); sessionId = newSessionId(); n = 0
    gateway.createSession(owner, { engineVersion: ENGINE_VERSION, sessionId, commandId: 'create', language: 'pl' })
  })
  afterEach(() => { repository.close(); rmSync(dir, { recursive: true, force: true }) })
  it('creates an isolated session, persists verbatim originals, creates claim/thread and closes with outcome', () => {
    expect(read().engineVersion).toBe(ENGINE_VERSION)
    const original = '  Nie wiem.\n🙂  '; const sourceId = message(original).sourceId!
    expect(read().sources[sourceId].content).toBe(original)
    const { h, t } = seed(); expect(read().matrix.claims[h].review).toBe('pending')
    const r = apply(batch([update('thread', t, read().matrix.threads[t].revision, { status: 'closed', outcome: 'Użytkownik nie ma dalszych informacji.' })], 'close'))
    expect(r.technicalStatus).toBe('applied'); expect(read().matrix.threads[t].data.outcome).toContain('nie ma')
    expect(read().sources[sourceId].content).toBe(original)
  })
  it('creates a candidate planItem without a prior importance question', () => {
    const { h } = seed(); const r = apply(batch([create('planItem', 'p', planItem(h))], 'candidate'))
    expect(r.technicalStatus).toBe('applied'); expect(read().matrix.planItems[r.localIds.p].data.status).toBe('candidate')
  })
  it('resolves a same-step hypothesis and thread even when the question is first', () => {
    const e = quote(message('Pomiar siły').sourceId!, 'Pomiar siły')
    const q = { ...question('t'), tests: [local('claim', 'h')] }
    const r = apply(batch([create('interaction', 'q', q), create('claim', 'h', claim(e)), create('thread', 't', thread())], 'ask', ['q']))
    expect(r.facilitationStatus).toBe('complete'); expect(read().interactions[r.localIds.q].data.tests).toEqual([ref('claim', r.localIds.h)])
  })
  it('rejects a nonexistent ref and commits an independent group with explicit recovery', () => {
    const q = { ...question('missing'), thread: ref('thread', 'missing') }
    const r = apply(batch([create('thread', 'good', thread()), create('interaction', 'q', q)], 'partial', ['q']))
    expect(r.technicalStatus).toBe('partial'); expect(r.facilitationStatus).toBe('needs_recovery')
    expect(r.operations.find(o => o.opId === 'q')?.code).toBe('UNKNOWN_REFERENCE')
    expect(Object.keys(read().matrix.threads)).toHaveLength(1); expect(Object.keys(read().interactions)).toHaveLength(0)
    expect(gateway.events(owner, sessionId).at(-1)).toMatchObject({ proposedBatch: { operations: [{ opId: 'good' }, { opId: 'q' }] } })
  })
  it('retries the exact command after losing its response and reopening the database', () => {
    const command = { ...envelope('lost'), type: 'append_message', content: '  oryginał  ', replyToInteractionId: null, score: null }
    const receipt = gateway.execute(owner, command); const before = read(); const count = gateway.events(owner, sessionId).length
    repository.close(); repository = new SqliteLpmRepository(filename); gateway = new LpmCommandGateway(repository); owner = authenticateGuest(credential)
    expect(gateway.execute(owner, command)).toEqual(receipt); expect(read()).toEqual(before); expect(gateway.events(owner, sessionId)).toHaveLength(count)
    expect(replay(gateway.events(owner, sessionId))).toEqual(read())
  })
  it('corrects only the rejected question; retrying accepted operations cannot duplicate them', () => {
    const good = create('thread', 't', thread())
    const bad = create('interaction', 'q', { ...question('t'), tests: [ref('claim', 'missing')] })
    // No dependency on the independent thread operation, use an existing thread.
    const t = apply(batch([good], 'initial')).localIds.t
    const data = { ...question('t'), thread: ref('thread', t), tests: [ref('claim', 'missing')] }
    const fact = create('thread', 'another', thread())
    const first = apply(batch([fact, { ...bad, data }], 'repair', ['q']))
    expect(first.technicalStatus).toBe('partial')
    const result = apply(batch([fact, create('interaction', 'q', { ...data, tests: [] })], 'repair', ['q']))
    expect(result.operations[0].status).toBe('already_applied'); expect(result.facilitationStatus).toBe('complete')
    expect(Object.keys(read().matrix.threads)).toHaveLength(2); expect(Object.keys(read().interactions)).toHaveLength(1)
    expect(replay(gateway.events(owner, sessionId))).toEqual(read())
  })
  it('rejects reused command identity with different payload and stale revisions', () => {
    const command = { ...envelope('same'), type: 'append_message', content: 'a', replyToInteractionId: null, score: null }
    gateway.execute(owner, command)
    expect(() => gateway.execute(owner, { ...command, content: 'b' })).toThrow('COMMAND_ID_CONFLICT')
    expect(() => gateway.execute(owner, { ...command, commandId: 'stale' })).toThrow('VERSION_CONFLICT')
    expect(Object.keys(read().sources)).toHaveLength(1)
  })
  it('competing connections cannot overwrite a revision read before another writer commits', () => {
    const second = new SqliteLpmRepository(filename), other = new LpmCommandGateway(second)
    try {
      const command = { ...envelope(), type: 'append_message', content: 'pierwsza', replyToInteractionId: null, score: null }
      expect(other.read(owner, sessionId).matrix.matrixRevision).toBe(command.expectedRevision)
      gateway.execute(owner, command)
      expect(() => other.execute(owner, { ...command, commandId: 'second' })).toThrow('VERSION_CONFLICT')
      expect(other.read(owner, sessionId)).toEqual(read())
    } finally { second.close() }
  })
  it('rolls back snapshot, original and event if the final ledger insert fails', () => {
    const db = new Database(filename)
    db.exec("CREATE TRIGGER fail_commit BEFORE INSERT ON lpm_commands WHEN NEW.command_id='crash' BEGIN SELECT RAISE(ABORT,'INJECTED_STORAGE_FAILURE'); END;")
    const before = read(), events = gateway.events(owner, sessionId)
    const command = { ...envelope('crash'), type: 'append_message', content: 'must rollback', replyToInteractionId: null, score: null }
    expect(() => gateway.execute(owner, command)).toThrow('INJECTED_STORAGE_FAILURE')
    expect(read()).toEqual(before); expect(gateway.events(owner, sessionId)).toEqual(events)
    expect(db.prepare('SELECT count(*) n FROM lpm_sources').get().n).toBe(0)
    db.exec('DROP TRIGGER fail_commit'); db.close()
    expect(gateway.execute(owner, command).technicalStatus).toBe('applied')
  })
  it('enforces owner on read/write/ledger, rejects a forged principal and preserves source immutability in SQL', () => {
    const foreign = authenticateGuest(createGuestCredential())
    expect(() => gateway.read(foreign, sessionId)).toThrow('SESSION_NOT_ACCESSIBLE')
    expect(() => gateway.receipts(foreign, sessionId)).toThrow('SESSION_NOT_ACCESSIBLE')
    expect(() => gateway.events(foreign, sessionId)).toThrow('SESSION_NOT_ACCESSIBLE')
    expect(() => gateway.read({ ...owner }, sessionId)).toThrow('UNAUTHENTICATED')
    expect(() => gateway.execute(foreign, { ...envelope(), type: 'append_message', content: 'attack', replyToInteractionId: null, score: null })).toThrow('SESSION_NOT_ACCESSIBLE')
    message(); const db = new Database(filename)
    expect(() => db.exec("UPDATE lpm_sources SET payload='{}'")).toThrow('IMMUTABLE_SOURCE')
    expect(() => db.exec('DELETE FROM lpm_sources')).toThrow('IMMUTABLE_SOURCE'); db.close()
  })
  it('prevents the old runtime and reader from accepting new sessions or their identifiers', async () => {
    const before = read()
    await expect(runProblemV2({ operation: 'start', engineVersion: ENGINE_VERSION })).rejects.toThrow('ENGINE_VERSION_MISMATCH')
    await expect(runProblemV2({ operation: 'message', session: before, content: 'test' })).rejects.toThrow('ENGINE_VERSION_MISMATCH')
    expect(() => readProblemV2Session({ ...createProblemV2Session(), id: sessionId })).toThrow('ENGINE_VERSION_MISMATCH')
    expect(read()).toEqual(before)
    expect(() => gateway.createSession(owner, { engineVersion: 'legacy', sessionId: newSessionId(), commandId: 'old', language: 'pl' })).toThrow('ENGINE_VERSION_MISMATCH')
  })
  it('requires user review, accepts direct importance AD-01, and separately requires simple assessment and consent', () => {
    const { h, e, t } = seed()
    gateway.execute(owner, { ...envelope(), type: 'review', target: ref('claim', h), expectedEntityRevision: read().matrix.claims[h].revision, decision: 'accepted' })
    const p = { ...planItem(h), status: 'confirmed' as const, distinctnessReason: 'Jeden cel: metoda pomiaru', importance: { mode: 'explicit_user' as const, decision: 'important' as const, reason: 'Użytkownik wskazał znaczenie', evidence: [e] } }
    const pr = apply(batch([create('planItem', 'p', p)], 'promote')); expect(pr.technicalStatus).toBe('applied')
    const assessment = { route: 'simple' as const, sufficient: true, reason: 'Zakres pojedynczego pomiaru', distinctnessReason: 'Jeden odrębny cel', selected: [ref('planItem', pr.localIds.p)], complexity: { simple: true, reason: 'Model ocenił mały zakres i wystarczalność' }, dispositions: [{ target: ref('thread', t), disposition: 'deferred' as const, reason: 'Niepotrzebne do tego planu' }] }
    const sr = apply(batch([create('strategy', 's', { ...strategy(), mode: 'PLAN', assessment })], 'plan')); expect(sr.technicalStatus).toBe('applied')
    const command = { ...envelope(), type: 'prepare_plan', route: 'simple', simpleConsent: false }
    expect(() => gateway.execute(owner, command)).toThrow('SIMPLE_CONSENT_REQUIRED')
    const approved = gateway.execute(owner, { ...command, simpleConsent: true }); expect(approved.planApproval?.inputIds).toEqual([pr.localIds.p])
    expect(Object.keys(read().interactions)).toHaveLength(0)
  })
  it('persists recovery and rejected-operation diagnostics across reopening and does not let a no-op erase them', () => {
    const r = apply(batch([create('thread', 'ok', thread()), create('interaction', 'q', { ...question('bad'), thread: ref('thread', 'missing') })], 'recover', ['q']))
    repository.close(); repository = new SqliteLpmRepository(filename); gateway = new LpmCommandGateway(repository)
    expect(read().steps.recover.status).toBe('needs_recovery')
    expect(gateway.receipts(owner, sessionId).at(-1)).toEqual(r)
    const retry = apply(batch([], 'recover'))
    expect(retry.facilitationStatus).toBe('needs_recovery'); expect(Object.keys(read().matrix.threads)).toHaveLength(1)
  })
  it('links a question to a claim updated in the same commit and preserves earlier question history', () => {
    const { h, t } = seed()
    const prior = apply(batch([create('interaction', 'prior', { ...question('t'), thread: ref('thread', t), tests: [ref('claim', h)] })], 'prior'))
    const r = apply(batch([create('interaction', 'new', { ...question('t'), thread: ref('thread', t), tests: [ref('claim', h)], previousInteractions: [ref('interaction', prior.localIds.prior)] }), update('claim', h, read().matrix.claims[h].revision, { statement: 'Uściślona hipoteza' })], 'updated'))
    expect(r.facilitationStatus).toBe('complete'); expect(Object.keys(read().interactions)).toHaveLength(2)
    expect(read().interactions[r.localIds.new].data.tests).toEqual([ref('claim', h)])
    expect(read().matrix.claims[h].data.statement).toBe('Uściślona hipoteza')
  })
  it('treats anchored score 1 as evidence without a backend threshold and rejects the wrong confirmation target', () => {
    const { h, t } = seed()
    gateway.execute(owner, { ...envelope(), type: 'review', target: ref('claim', h), expectedEntityRevision: read().matrix.claims[h].revision, decision: 'accepted' })
    const p = apply(batch([create('planItem', 'p', planItem(h)), create('planItem', 'other', { ...planItem(h), target: 'Drugi kierunek' })], 'candidates'))
    const q = apply(batch([create('interaction', 'score', { ...question('t'), thread: ref('thread', t), confirmation: { planItem: ref('planItem', p.localIds.p), anchor1: 'Nie wpływa na decyzję', anchor10: 'Bez tego nie mogę podjąć decyzji' } })], 'confirm'))
    const answer = gateway.execute(owner, { ...envelope(), type: 'append_message', content: '1', replyToInteractionId: q.localIds.score, score: 1 })
    const importance = { mode: 'anchored_answer' as const, decision: 'important' as const, reason: 'Interpretacja modelu, bez progu backendu', evidence: [quote(answer.sourceId!, '1')], score: 1, interaction: ref('interaction', q.localIds.score) }
    const r = apply(batch([update('planItem', p.localIds.p, read().matrix.planItems[p.localIds.p].revision, { status: 'confirmed', importance, distinctnessReason: 'Metoda pomiaru' }, 'promote'), update('planItem', p.localIds.other, read().matrix.planItems[p.localIds.other].revision, { importance }, 'wrong')], 'importance'))
    expect(r.operations[0].status).toBe('applied'); expect(r.operations[1].code).toBe('IMPORTANCE_TARGET_MISMATCH')
  })
  it('a new original invalidates an earlier plan assessment until the Controller reassesses', () => {
    const { h, t, e } = seed()
    gateway.execute(owner, { ...envelope(), type: 'review', target: ref('claim', h), expectedEntityRevision: read().matrix.claims[h].revision, decision: 'accepted' })
    const p = apply(batch([create('planItem', 'p', { ...planItem(h), status: 'confirmed', distinctnessReason: 'Cel pomiaru', importance: { mode: 'explicit_user', decision: 'important', reason: 'Ważne dla użytkownika', evidence: [e] } })], 'p'))
    const assessment = { route: 'simple' as const, sufficient: true, reason: 'Wystarczy', distinctnessReason: 'Jeden zakres', selected: [ref('planItem', p.localIds.p)], complexity: { simple: true, reason: 'Ograniczony zakres' }, dispositions: [{ target: ref('thread', t), disposition: 'deferred' as const, reason: 'Poza planem' }] }
    expect(apply(batch([create('strategy', 's', { ...strategy(), mode: 'PLAN', assessment })], 's')).technicalStatus).toBe('applied')
    message('Mam nowe ograniczenie')
    expect(() => gateway.execute(owner, { ...envelope(), type: 'prepare_plan', route: 'simple', simpleConsent: true })).toThrow('STALE_OR_MISSING_ASSESSMENT')
  })

  it('persists relation provenance and repairs a durable rejected-relation blocker', () => {
    const { h, e } = seed()
    gateway.execute(owner, { ...envelope(), type: 'review', target: ref('claim', h), expectedEntityRevision: read().matrix.claims[h].revision, decision: 'accepted' })
    const next = quote(message('Nowa wartość siły').sourceId!, 'Nowa wartość siły')
    const h2 = apply(batch([create('claim', 'new', claim(next))], 'newClaim')).localIds.new
    const relation = { kind: 'data_conflict' as const, endpoints: [ref('claim', h), ref('claim', h2)], evidence: [e, next], reason: 'Dwa sprzeczne pomiary', status: 'open' as const, resolutionEvidence: [] }
    const r = apply(batch([create('relation', 'r', relation)], 'relation'))
    expect(r.technicalStatus).toBe('applied')
    const id = r.localIds.r
    const u = apply(batch([update('relation', id, read().matrix.relations[id].revision, { reason: 'Doprecyzowany opis', endpoints: relation.endpoints, evidence: relation.evidence })], 'relationUpdate'))
    expect(u.technicalStatus).toBe('applied')
    const bad = { ...relation, endpoints: [ref('claim', h), ref('claim', 'unknown')] }
    expect(apply(batch([create('relation', 'bad', bad)], 'fix')).technicalStatus).toBe('rejected')
    repository.close(); repository = new SqliteLpmRepository(filename); gateway = new LpmCommandGateway(repository)
    expect(read().steps.fix.relationBlockers[0].opId).toBe('bad')
    expect(apply(batch([create('relation', 'bad', { ...relation, kind: 'contradiction' })], 'fix')).technicalStatus).toBe('applied')
    expect(read().steps.fix.relationBlockers).toEqual([])
    expect(replay(gateway.events(owner, sessionId))).toEqual(read())
  })

})
