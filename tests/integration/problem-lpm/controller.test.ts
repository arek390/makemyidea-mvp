import { LEGACY_CONTROLLER_VERSIONS } from '../../../src/lib/server/problem-lpm/controllerVersions'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authenticateGuest, createGuestCredential } from '../../../src/lib/server/problem-lpm/auth'
import { ENGINE_VERSION, type Session, type Principal, type Operation } from '../../../src/lib/server/problem-lpm/model'
import { LpmCommandGateway, newSessionId } from '../../../src/lib/server/problem-lpm/gateway'
import { SqliteLpmRepository } from '../../../src/lib/server/problem-lpm/sqliteRepository'
import { HistoricalLpmTestController as LpmStrategyController } from '../../fixtures/problemLpmHistoricalController'
import { OpenAIControllerProvider, type PreparedRequest } from '../../../src/lib/server/problem-lpm/controllerProvider'
import type { ModelResult } from '../../../src/lib/server/problem-lpm/controllerTypes'
import { projectLpmDev } from '../../../src/lib/server/problem-lpm/devProjection'
import captured from '../../fixtures/problemLpmSecondLive.json'
import { replay } from '../../../src/lib/server/problem-lpm/reducer'
import { create, update, thread, claim, quote, local, question, strategy, planItem, ref } from '../../fixtures/problemLpm'

type Context = { matrix: Session['matrix']; latestMessage: Session['sources'][string]; sources: Session['sources']; correction: unknown; repliedTo: unknown }
const decision = (operations: Operation[], ids: string[] = []) => ({ operations, expectation: ids.length ? { kind: 'interaction', opIds: ids } : { kind: 'matrix_only', reason: 'Review interpretacji' } })
const result = (value: unknown): ModelResult => ({ content: typeof value === 'string' ? value : JSON.stringify(value), actualModel: 'gpt-4.1-mini-2025-04-14', elapsedMs: 9, finishReason: 'stop', usage: { input: 100, cachedInput: 0, output: 100, reasoning: null }, costUsd: 0.0002, error: null, failureClass: null })
const timeout: ModelResult = { ...result(null), content: null, actualModel: null, error: 'TIMEOUT', failureClass: 'transport', costUsd: null }
function notice(text = 'Proponuję kierunek') { return { ...question('unused'), kind: 'notice' as const, thread: null, text } }
function strategyOp(c: Context, mode = 'DEEPEN') {
  return c.matrix.strategy ? update('strategy', c.matrix.strategy.id, c.matrix.strategy.revision, { ...strategy(), mode: mode as 'PROPOSE' }, 'strategy') : create('strategy', 'strategy', { ...strategy(), mode: mode as 'PROPOSE' })
}
function providerWith(steps: ((c: Context) => unknown)[]) {
  const p = new OpenAIControllerProvider({ apiKey: 'unused-test-key' })
  const calls = vi.fn(async (request: PreparedRequest) => {
    const messages = request.body.messages as { content: string }[]
    const c = JSON.parse(messages[1].content) as Context
    const fn = steps.shift(); if (!fn) throw new Error('UNEXPECTED_PROVIDER_CALL')
    const value = fn(c)
    return value && typeof value === 'object' && 'usage' in value ? value as ModelResult : result(value)
  })
  p.generate = calls; return { p, calls }
}
describe('Controller with scripted provider + actual Gateway/SQLite (NOT model quality)', () => {
  let dir: string, file: string, repo: SqliteLpmRepository, gateway: LpmCommandGateway<SqliteLpmRepository>, owner: Principal, id: string, seq: number
  const read = () => gateway.read(owner, id)
  const command = (body: object) => gateway.execute(owner, { engineVersion: ENGINE_VERSION, sessionId: id, commandId: 'user' + ++seq, expectedRevision: read().matrix.matrixRevision, ...body })
  const say = (content: string, replyToInteractionId: string | null = null) => command({ type: 'append_message', content, replyToInteractionId, score: null })
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'lpm-controller-')); file = join(dir, 'lpm.sqlite'); repo = new SqliteLpmRepository(file); gateway = new LpmCommandGateway(repo); owner = authenticateGuest(createGuestCredential()); id = newSessionId(); seq = 0; gateway.createSession(owner, { engineVersion: ENGINE_VERSION, sessionId: id, commandId: 'create', language: 'pl' }) })
  afterEach(() => { repo.close(); rmSync(dir, { recursive: true, force: true }) })
  it('creates hypothesis/question/candidate in one real commit; model chooses PROPOSE on the first utterance', async () => {
    say('Chcę zmierzyć siłę i jest to ważne.')
    const { p, calls } = providerWith([c => ({ operations: decision([
      create('claim', 'h', claim(quote(c.latestMessage.id, c.latestMessage.content))), create('thread', 't', thread()),
      create('planItem', 'p', { ...planItem('unused'), basis: [local('claim', 'h')] }),
      create('interaction', 'q', { ...question('t'), tests: [local('claim', 'h')] }), strategyOp(c, 'PROPOSE'),
    ]).operations, expectation: { kind: 'matrix_result', opIds: ['p'] } })])
    const controller = new LpmStrategyController(gateway, p)
    const run = await controller.run(owner, id, 'first')
    expect(run.status).toBe('complete'); expect(read().matrix.strategy?.data.mode).toBe('PROPOSE')
    const h = Object.values(read().matrix.claims)[0], q = Object.values(read().interactions)[0]
    expect(q.data.tests).toEqual([ref('claim', h.id)]); expect(Object.values(read().matrix.planItems)).toHaveLength(1)
    expect(run.attempts[0]).toMatchObject({ proposed: 5, accepted: 5, technicalErrors: 0, result: { actualModel: 'gpt-4.1-mini-2025-04-14', costUsd: 0.0002 } })
    expect(await controller.run(owner, id, 'first')).toEqual(run); expect(calls).toHaveBeenCalledTimes(1)
    expect(replay(gateway.events(owner, id))).toEqual(read())
  })
  it.each(['nie wiem', 'nie', 'chcę rozwiązania'])('preserves contextual reply %s and applies the MODEL-authored outcome', async answer => {
    say('Pomiar siły')
    const { p, calls } = providerWith([c => decision([create('thread', 't', thread()), create('interaction', 'q', question('t')), strategyOp(c, 'ASK')], ['q']), c => {
      expect(c.latestMessage.content).toBe(answer); expect(c.repliedTo).not.toBeNull()
      const t = Object.values(c.matrix.threads)[0]
      return decision([update('thread', t.id, t.revision, { ...t.data, status: 'closed', outcome: `Model uwzględnił: ${answer}`, evidence: [quote(c.latestMessage.id, answer)] }), strategyOp(c), create('interaction', 'n', notice('Proponuję syntezę'))], ['n'])
    }])
    const controller = new LpmStrategyController(gateway, p)
    await controller.run(owner, id, 'one'); const q = Object.values(read().interactions)[0]
    say(answer, q.id); expect((await controller.run(owner, id, 'two')).status).toBe('complete')
    expect(Object.values(read().matrix.threads)[0].data.outcome).toContain(answer); expect(calls).toHaveBeenCalledTimes(2)
    expect(Object.values(read().interactions).filter(q => q.data.kind === 'question')).toHaveLength(1)
  })
  it('reopens a closed thread only with the model-supplied reason and new source, across database reopening', async () => {
    say('Nie mam modelu MES')
    const { p } = providerWith([c => decision([create('thread', 't', { ...thread(), status: 'closed', outcome: 'Brak MES' }), strategyOp(c), create('interaction', 'n', notice())], ['n']), c => {
      const t = Object.values(c.matrix.threads)[0]; expect(t.data.outcome).toBe('Brak MES')
      return decision([update('thread', t.id, t.revision, { ...t.data, status: 'active', reopenReason: 'Dostarczono wyniki MES', triggerEvidence: [quote(c.latestMessage.id, c.latestMessage.content)] }), strategyOp(c, 'DEEPEN'), create('interaction', 'q', { ...question('t'), thread: ref('thread', t.id), text: 'Jakie warunki brzegowe zastosowano?' })], ['q'])
    }])
    await new LpmStrategyController(gateway, p).run(owner, id, 'one')
    repo.close(); repo = new SqliteLpmRepository(file); gateway = new LpmCommandGateway(repo)
    say('Otrzymałem nowe wyniki MES'); await new LpmStrategyController(gateway, p).run(owner, id, 'two')
    expect(Object.values(read().matrix.threads)[0].data.status).toBe('active'); expect(Object.keys(read().sources)).toHaveLength(2)
  })
  it('repairs invalid JSON once, records both calls and never falls back to another model', async () => {
    say('Cel'); const { p, calls } = providerWith([() => '{broken', c => { expect(c.correction).not.toBeNull(); return decision([strategyOp(c), create('interaction', 'n', notice())], ['n']) }])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'json')
    expect(run.status).toBe('complete'); expect(run.attempts).toHaveLength(2); expect(calls).toHaveBeenCalledTimes(2)
    expect(run.attempts[0].result?.error).toBe('INVALID_JSON_OR_ENVELOPE'); expect(run.attempts.every(a => a.model === 'gpt-4.1-mini')).toBe(true)
  })
  it('partially commits valid data, repairs a bad ref without duplicating the accepted strategy/thread', async () => {
    say('Cel'); const { p } = providerWith([c => decision([create('thread', 't', thread()), strategyOp(c), create('interaction', 'q', { ...question('t'), thread: ref('thread', 'missing') })], ['q']), c => decision([create('interaction', 'q', { ...question('t'), thread: ref('thread', Object.keys(c.matrix.threads)[0]) })], ['q'])])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'refs')
    expect(run.status).toBe('complete'); expect(run.attempts[0].receipt?.technicalStatus).toBe('partial'); expect(run.attempts[0].technicalErrors).toBe(1)
    expect(Object.keys(read().matrix.threads)).toHaveLength(1); expect(Object.keys(read().interactions)).toHaveLength(1)
  })
  it('two invalid outputs remain recovery; manual resume keeps rootStep and history after reopening', async () => {
    say('Cel'); const invalid = (c: Context) => decision([strategyOp(c), create('interaction', 'q', { ...question('t'), thread: ref('thread', 'missing') })], ['q'])
    const { p } = providerWith([invalid, () => decision([create('interaction', 'q', { ...question('t'), thread: ref('thread', 'missing') })], ['q']), () => decision([create('interaction', 'q', notice('Potrzebuję doprecyzowania'))], ['q'])])
    const first = await new LpmStrategyController(gateway, p).run(owner, id, 'old')
    expect(first.status).toBe('needs_recovery'); expect(Object.keys(read().interactions)).toHaveLength(0)
    repo.close(); repo = new SqliteLpmRepository(file); gateway = new LpmCommandGateway(repo)
    const resumed = await new LpmStrategyController(gateway, p).run(owner, id, 'new', 'old')
    expect(resumed.rootStepId).toBe(first.rootStepId); expect(resumed.status).toBe('complete'); expect(read().controllerRuns?.old.status).toBe('superseded')
    expect(replay(gateway.events(owner, id))).toEqual(read())
  })
  it('timeout does not cause an automatic second paid call; unknown cost remains null and consumes reservation', async () => {
    say('Cel'); const { p, calls } = providerWith([() => timeout])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'timeout')
    expect(run.status).toBe('needs_recovery'); expect(calls).toHaveBeenCalledTimes(1); expect(run.attempts[0].result?.costUsd).toBeNull()
    expect(run.attempts[0].reservationUsd).toBeGreaterThan(0)
  })
  it('cost/call budgets are enforced before API and survive retries', async () => {
    say('Cel'); const { p, calls } = providerWith([() => timeout])
    const small = new LpmStrategyController(gateway, p, { maxCostUsd: 0.000001 })
    expect((await small.run(owner, id, 'limited')).error).toBe('COST_BUDGET_EXHAUSTED'); expect(calls).toHaveBeenCalledTimes(0)
    const controller = new LpmStrategyController(gateway, p, { maxCalls: 1 })
    await controller.run(owner, id, 'one', 'limited')
    expect((await controller.run(owner, id, 'two', 'one')).error).toBe('CALL_BUDGET_EXHAUSTED'); expect(calls).toHaveBeenCalledTimes(1)
  })
  it('does not silently accept strategy-only output without review or a delivered interaction', async () => {
    say('Cel'); const { p } = providerWith([c => decision([strategyOp(c)]), () => decision([])])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'empty')
    expect(run.status).toBe('needs_recovery'); expect(run.error).toBe('NO_USER_INTERACTION')
  })
  it('a new user message fences a late provider result and preserves its diagnostics', async () => {
    say('Cel'); const { p } = providerWith([c => { say('Nowa informacja w trakcie wywołania'); return decision([strategyOp(c), create('interaction', 'n', notice())], ['n']) }])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'late')
    expect(run.status).toBe('superseded'); expect(run.error).toBe('STALE_RESULT'); expect(Object.keys(read().interactions)).toHaveLength(0)
    expect(Object.keys(read().sources)).toHaveLength(2); expect(run.attempts[0].result?.costUsd).toBe(0.0002)
  })
  it('user edit is an immutable new source and accepted interpretation, never a forged old quote', async () => {
    const oldSource = say('Siła wynosi 5 N').sourceId!
    const { p } = providerWith([c => decision([create('claim', 'h', claim(quote(c.latestMessage.id, c.latestMessage.content))), strategyOp(c)])])
    expect((await new LpmStrategyController(gateway, p).run(owner, id, 'intake')).status).toBe('awaiting_review')
    const h = Object.values(read().matrix.claims)[0]
    const edit = command({ type: 'edit_review', target: ref('claim', h.id), expectedEntityRevision: h.revision, content: 'Siła wynosi 8 N' })
    expect(read().sources[oldSource].content).toBe('Siła wynosi 5 N'); expect(read().matrix.claims[h.id]).toMatchObject({ review: 'accepted', data: { statement: 'Siła wynosi 8 N', evidence: [{ sourceId: edit.sourceId }] } })
  })
  it.each([['simple', 1], ['standard', 3]] as const)('reaches %s handoff via candidate/review/importance/PLAN without generating a plan', async (route, count) => {
    say('Ważne są dla mnie pomiar, powtarzalność i montaż.')
    const { p } = providerWith([c => decision([create('claim', 'h', claim(quote(c.latestMessage.id, c.latestMessage.content))), ...Array.from({ length: count }, (_, i) => create('planItem', 'p' + i, { ...planItem('unused'), target: 'Cel ' + i, basis: [local('claim', 'h')] })), strategyOp(c)]), c => {
      const evidence = Object.values(c.matrix.claims)[0].data.evidence
      const ps = Object.values(c.matrix.planItems)
      return decision([...ps.map((p, i) => update('planItem', p.id, p.revision, { ...p.data, status: 'confirmed', distinctnessReason: 'Odrębny cel ' + i, importance: { mode: 'explicit_user', reason: 'Użytkownik wskazał ważność', decision: 'important', evidence } }, 'confirm' + i)), update('strategy', c.matrix.strategy!.id, c.matrix.strategy!.revision, { ...strategy(), mode: 'PLAN', assessment: { route, sufficient: true, reason: 'Wystarcza do tego zakresu', distinctnessReason: 'Odrębne cele', selected: ps.map(p => ref('planItem', p.id)), complexity: route === 'simple' ? { simple: true, reason: 'Mały zakres' } : null, dispositions: [] } }, 'strategy'), create('interaction', 'ready', notice('Kontekst do planu gotowy'))], ['ready'])
    }])
    const controller = new LpmStrategyController(gateway, p)
    expect((await controller.run(owner, id, 'intake')).status).toBe('awaiting_review')
    const h = Object.values(read().matrix.claims)[0]; command({ type: 'review', target: ref('claim', h.id), expectedEntityRevision: h.revision, decision: 'accepted' })
    const run = await controller.run(owner, id, 'plan'); expect(run.status).toBe('complete')
    if (route === 'simple') expect(() => command({ type: 'prepare_plan', route, simpleConsent: false })).toThrow('SIMPLE_CONSENT_REQUIRED')
    expect(command({ type: 'prepare_plan', route, simpleConsent: route === 'simple' }).planApproval?.inputIds).toHaveLength(count)
  })
  it('the LLM may correct a missing interaction without the backend inventing one', async () => {
    say('Cel'); const { p } = providerWith([c => decision([strategyOp(c)]), c => { expect(c.correction).toMatchObject({ error: 'NO_USER_INTERACTION' }); return decision([create('interaction', 'n', notice('Wyjaśnienie modelu'))], ['n']) }])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'missingInteraction')
    expect(run.status).toBe('complete'); expect(Object.values(read().interactions)[0].data.text).toBe('Wyjaśnienie modelu')
  })
  it('a model refusal remains explicit recovery without automatic correction', async () => {
    say('Cel'); const { p, calls } = providerWith([() => ({ ...result(null), content: null, error: 'MODEL_REFUSAL', failureClass: 'response' })])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'refusal')
    expect(run.error).toBe('MODEL_REFUSAL'); expect(run.status).toBe('needs_recovery'); expect(calls).toHaveBeenCalledTimes(1)
  })
  it('context overflow is persisted as recovery without calling the provider or dropping history', async () => {
    say('Wiadomość, której nie wolno obciąć'); const { p, calls } = providerWith([])
    const run = await new LpmStrategyController(gateway, p, { contextBytes: 10 }).run(owner, id, 'large')
    expect(run).toMatchObject({ status: 'needs_recovery', error: 'CONTEXT_LIMIT', failureClass: 'context' })
    expect(calls).toHaveBeenCalledTimes(0); expect(Object.values(read().sources)[0].content).toContain('nie wolno obciąć')
  })
  it('concurrent starts and retries cannot dispatch a duplicate provider call', async () => {
    say('Cel')
    let release!: (value: ModelResult) => void
    const p = new OpenAIControllerProvider({ apiKey: 'test' })
    const response = new Promise<ModelResult>(resolve => { release = resolve })
    let context: Context | undefined
    p.generate = vi.fn(async request => { context = JSON.parse((request.body.messages as { content: string }[])[1].content); return response })
    const controller = new LpmStrategyController(gateway, p)
    const first = controller.run(owner, id, 'inflight')
    await vi.waitFor(() => expect(p.generate).toHaveBeenCalledTimes(1))
    expect((await controller.run(owner, id, 'inflight')).status).toBe('running')
    await expect(controller.run(owner, id, 'other')).rejects.toThrow('CONTROLLER_BUSY')
    release(result(decision([strategyOp(context!), create('interaction', 'n', notice())], ['n'])))
    expect((await first).status).toBe('complete'); expect(p.generate).toHaveBeenCalledTimes(1)
  })
  it('a crash after reserving a call cannot reset its spend/call limit on restart', async () => {
    say('Cel'); const now = Date.now() - 50000
    gateway.recordController(owner, id, 'begin', read().matrix.matrixRevision, { type: 'begin', versions: LEGACY_CONTROLLER_VERSIONS, runId: 'crashed', resumeOf: null, now, deadlineAt: now + 45000 })
    gateway.recordController(owner, id, 'reserve', read().matrix.matrixRevision, { type: 'reserve', runId: 'crashed', now: now + 1, model: 'gpt-4.1-mini', reservationUsd: 0.03, request: { test: 'reserved-before-network' }, maxCalls: 1, maxCostUsd: 0.25 })
    repo.close(); repo = new SqliteLpmRepository(file); gateway = new LpmCommandGateway(repo)
    const { p, calls } = providerWith([])
    const run = await new LpmStrategyController(gateway, p, { maxCalls: 1 }).run(owner, id, 'resumed', 'crashed')
    expect(run.error).toBe('CALL_BUDGET_EXHAUSTED'); expect(calls).toHaveBeenCalledTimes(0)
    expect(read().controllerRuns?.crashed.attempts[0].result).toBeNull()
  })
  it('confirmation text is linked to a direction without automatically interpreting its importance', async () => {
    say('Mój cel'); const { p } = providerWith([c => decision([create('claim', 'h', claim(quote(c.latestMessage.id, c.latestMessage.content))), create('planItem', 'p', { ...planItem('unused'), basis: [local('claim', 'h')] }), strategyOp(c)]), c => {
      const p = Object.values(c.matrix.planItems)[0]
      expect(c.latestMessage.aboutPlanItemId).toBe(p.id)
      return decision([update('planItem', p.id, p.revision, { ...p.data, importance: { mode: 'explicit_user', evidence: [quote(c.latestMessage.id, c.latestMessage.content)], decision: 'not_now', reason: 'Model odczytał preferencję' } }), strategyOp(c, 'CONFIRM'), create('interaction', 'n', notice('Odkładamy ten kierunek'))], ['n'])
    }])
    const controller = new LpmStrategyController(gateway, p)
    await controller.run(owner, id, 'initial'); const plan = Object.values(read().matrix.planItems)[0]
    command({ type: 'confirm_direction', planItemId: plan.id, content: 'Ten kierunek nie jest teraz ważny' })
    expect(read().matrix.planItems[plan.id].data.importance).toBeNull()
    await controller.run(owner, id, 'confirm')
    expect(read().matrix.planItems[plan.id].data.importance).toMatchObject({ decision: 'not_now' })
  })

  it('a preserved relation blocker can be explicitly repaired against fresh context after a new message', async () => {
    const a = say('Osłona ma być szczelna').sourceId!, b = say('Potrzebujemy przepływu powietrza').sourceId!
    const ea = quote(a, read().sources[a].content), eb = quote(b, read().sources[b].content)
    const seeded = gateway.applyDecision(owner, { engineVersion: ENGINE_VERSION, sessionId: id, commandId: 'seed', expectedRevision: read().matrix.matrixRevision, batch: { rootStepId: 'seed', operations: [create('claim', 'a', claim(ea)), create('claim', 'b', claim(eb))], expectation: { kind: 'matrix_only', reason: 'Dane testowe' } } })
    const relation = (correct: boolean) => create('relation', 'r', { kind: 'contradiction', endpoints: [ref('claim', seeded.localIds.a), ref('claim', correct ? seeded.localIds.b : 'missing')], evidence: [ea, eb], status: 'open', reason: 'Konflikt wymagań', resolutionEvidence: [] })
    const { p } = providerWith([c => decision([strategyOp(c), relation(false)]), () => decision([relation(false)]), c => { expect(c.latestMessage.content).toBe('Oba wymagania pozostają ważne'); return decision([relation(true)]) }, () => decision([create('interaction', 'notice', notice('Zapisano konflikt wymagań'))], ['notice'])])
    const controller = new LpmStrategyController(gateway, p)
    const broken = await controller.run(owner, id, 'broken'); expect(broken.status).toBe('needs_recovery')
    say('Oba wymagania pozostają ważne')
    expect(read().controllerRuns?.broken.status).toBe('superseded')
    const repaired = await controller.run(owner, id, 'repair', 'broken')
    expect(repaired.status).toBe('complete'); expect(read().steps[broken.rootStepId].relationBlockers).toEqual([])
  })

  it('PROPOSE delivers direction cards with no question or notice through explicit matrix_result', async () => {
    say('Cel')
    const { p, calls } = providerWith([c => ({ operations: [
      create('claim', 'h', claim(quote(c.latestMessage.id, c.latestMessage.content))),
      create('planItem', 'p', { ...planItem('unused'), basis: [local('claim', 'h')] }), strategyOp(c, 'PROPOSE'),
    ], expectation: { kind: 'matrix_result', opIds: ['p'] } })])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'cards')
    expect(run.status).toBe('complete'); expect(calls).toHaveBeenCalledTimes(1)
    expect(Object.values(read().matrix.planItems)).toHaveLength(1); expect(Object.values(read().interactions)).toHaveLength(0)
    expect(replay(gateway.events(owner, id))).toEqual(read())
  })
  it('repairs expectation pointing at strategy, preserves goal/strategy and never duplicates commits', async () => {
    say('Cel')
    let acceptedOps: Operation[] = []
    const { p, calls } = providerWith([c => {
      acceptedOps = [create('goal', 'g', { statement: 'Cel', successCriterion: 'Pomiar', evidence: [quote(c.latestMessage.id, c.latestMessage.content)] }), strategyOp(c)]
      return decision(acceptedOps, ['strategy'])
    }, c => {
      expect(c.correction).toMatchObject({ error: 'INVALID_PLANNED_INTERACTION', requiredRepair: expect.arrayContaining([expect.objectContaining({ opId: 'strategy', requiredOperation: expect.stringContaining('create interaction') })]) })
      expect(c.matrix.goal).not.toBeNull(); expect(c.matrix.strategy).not.toBeNull()
      return decision([...acceptedOps, create('interaction', 'n', notice('Proponuję porównać metody pomiaru.'))], ['n'])
    }])
    const controller = new LpmStrategyController(gateway, p)
    const run = await controller.run(owner, id, 'expectationRepair')
    expect(run.status).toBe('complete'); expect(run.attempts[0].accepted).toBe(2)
    expect(run.attempts[0].receipt?.expectationErrors?.[0].code).toBe('INVALID_PLANNED_INTERACTION')
    expect(run.attempts[1].accepted).toBe(1)
    expect(run.attempts[1].receipt?.operations.map(o => o.status)).toEqual(['already_applied', 'already_applied', 'applied'])
    expect(Object.values(read().interactions)).toHaveLength(1)
    expect(await controller.run(owner, id, 'expectationRepair')).toEqual(run); expect(calls).toHaveBeenCalledTimes(2)
    expect(replay(gateway.events(owner, id))).toEqual(read())
  })
  it('missing PROPOSE output receives an explicit operation repair, with direction cards as a legal repair', async () => {
    say('Cel')
    const seeded = gateway.applyDecision(owner, { engineVersion: ENGINE_VERSION, sessionId: id, commandId: 'seedClaim', expectedRevision: read().matrix.matrixRevision,
      batch: { rootStepId: 'seedClaim', ...decision([create('claim', 'h', claim(quote(Object.keys(read().sources)[0], 'Cel')))]) } })
    const { p } = providerWith([c => decision([strategyOp(c, 'PROPOSE')]), c => {
      expect(c.correction).toMatchObject({ error: 'MISSING_PROPOSAL_ITEMS', requiredRepair: expect.arrayContaining([{ code: 'MISSING_PROPOSAL_ITEMS', requiredOperation: expect.stringContaining('candidate planItems') }]) })
      return { operations: [create('planItem', 'p', planItem(seeded.localIds.h))], expectation: { kind: 'matrix_result', opIds: ['p'] } }
    }])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'missingCards')
    expect(run.status).toBe('complete'); expect(Object.values(read().interactions)).toHaveLength(0)
  })

  it('stores exact quote-only V-Clamp evidence and displays real PROPOSE cards through SQLite projection without a question', async () => {
    const original = captured.runs[0].attempts[0].context.latestMessage!.content
    say(original)
    const { p, calls } = providerWith([c => ({ operations: [
      create('claim', 'h', claim({ sourceId: c.latestMessage.id, quote: c.latestMessage.content } as never)),
      create('planItem', 'p', { ...planItem('unused'), basis: [local('claim', 'h')] }), strategyOp(c, 'PROPOSE'),
    ], expectation: { kind: 'matrix_result', opIds: ['p'] } })])
    const controller = new LpmStrategyController(gateway, p)
    const run = await controller.run(owner, id, 'literalProposal')
    expect(run.status).toBe('complete'); expect(calls).toHaveBeenCalledTimes(1)
    const saved = read(), view = projectLpmDev(saved, gateway.events(owner, id))
    expect(Object.values(saved.matrix.claims)[0].data.evidence).toEqual([{ sourceId: Object.keys(saved.sources)[0], quote: original, start: 0, end: 808 }])
    expect(Object.values(view.matrix.planItems).map(p => p.data.target)).toEqual(['Porównać metody pomiaru'])
    expect(view.interactions).toHaveLength(0)
    expect(replay(gateway.events(owner, id))).toEqual(saved)
    expect(await controller.run(owner, id, 'literalProposal')).toEqual(run); expect(calls).toHaveBeenCalledTimes(1)
  })

})
