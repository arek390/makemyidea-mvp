import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { authenticateGuest, createGuestCredential } from '../../../src/lib/server/problem-lpm/auth'
import { ENGINE_VERSION, type Principal, type Session } from '../../../src/lib/server/problem-lpm/model'
import { LpmCommandGateway, newSessionId } from '../../../src/lib/server/problem-lpm/gateway'
import { SqliteLpmRepository } from '../../../src/lib/server/problem-lpm/sqliteRepository'
import { LpmStrategyController } from '../../../src/lib/server/problem-lpm/controller'
import { OpenAIControllerProvider } from '../../../src/lib/server/problem-lpm/controllerProvider'
import { LEGACY_CONTROLLER_VERSIONS, SEMANTIC_CONTROLLER_VERSIONS } from '../../../src/lib/server/problem-lpm/controllerVersions'
import { CONTROLLER_SCHEMA } from '../../../src/lib/server/problem-lpm/controllerSchema'
import { SEMANTIC_DECISION_SCHEMA, type SemanticDecision } from '../../../src/lib/server/problem-lpm/semanticDecision'
import { applyCommitted, replay } from '../../../src/lib/server/problem-lpm/reducer'
import { buildControllerContext } from '../../../src/lib/server/problem-lpm/controllerContext'
import type { ControllerRun } from '../../../src/lib/server/problem-lpm/controllerTypes'
import { askDecision, semanticDecision, questionItem } from '../../fixtures/problemLpmSemantic'
import { batch, claim, create, planItem, question, quote, ref, strategy, thread } from '../../fixtures/problemLpm'
import captured from '../../fixtures/problemLpmSecondLive.json'
import assessmentLive from '../../fixtures/problemLpmLiveAssessment.json'
import { readLpmDevLimits } from '../../../scripts/lpmDevLimits'

type Packet = { matrix: Session['matrix']; latestMessage: Session['sources'][string]; sources: Session['sources']; contractVersion: string; promptVersion: string; correction: any }
const require = createRequire(import.meta.url), Database = require('better-sqlite3')
function ask(c: Packet) { const d = askDecision(); d.understanding.goal!.content.evidence = [{ sourceId: c.latestMessage.id, quote: null }]; return d }
function proposal(c: Packet): SemanticDecision {
  const d = semanticDecision('PROPOSE')
  d.understanding.claims = [{ subject: { new: 'podstawa' }, content: { kind: 'hypothesis', statement: 'Model proponuje sprawdzenie pomiaru', status: 'proposed', evidence: [{ sourceId: c.latestMessage.id, quote: null }] } }]
  d.understanding.planItems = [{ subject: { new: 'kierunek' }, content: { target: 'Zweryfikować pomiar', basis: [{ kind: 'claim', new: 'podstawa' }], threads: [], status: 'candidate', importance: null, distinctnessReason: null, mergedInto: null } }]
  d.response = { type: 'directions', planItems: [{ kind: 'planItem', new: 'kierunek' }], questions: [] }
  return d
}
describe('B3 real OpenAI adapter (HTTP stub), Controller → Compiler/B2 → Gateway/file SQLite; no model-quality claim', () => {
  let dir: string, file: string, repo: SqliteLpmRepository, gateway: LpmCommandGateway<SqliteLpmRepository>, owner: Principal, id: string, n: number, callbackErrors: unknown[]
  const read = () => gateway.read(owner, id)
  const envelope = (commandId = `user_${++n}`) => ({ engineVersion: ENGINE_VERSION, sessionId: id, commandId, expectedRevision: read().matrix.matrixRevision })
  const say = (content: string, replyToInteractionId: string | null = null, score: number | null = null) => gateway.execute(owner, { ...envelope(), type: 'append_message', content, replyToInteractionId, score })
  const reopen = () => { repo.close(); repo = new SqliteLpmRepository(file); gateway = new LpmCommandGateway(repo) }
  function provider(steps: ((packet: Packet, body: any) => unknown)[]) {
    const fetcher = vi.fn(async (_url, options) => {
      const body = JSON.parse(String(options?.body)), c = JSON.parse(body.messages[1].content) as Packet
      let value: unknown
      try { const step = steps.shift(); if (!step) throw Error('UNEXPECTED_API_CALL'); value = step(c, body) }
      catch (error) { callbackErrors.push(error); throw error }
      return value instanceof Response ? value : new Response(JSON.stringify({ model: 'gpt-4.1-mini-2025-04-14', choices: [{ finish_reason: 'stop', message: { content: typeof value === 'string' ? value : JSON.stringify(value) } }], usage: { prompt_tokens: 500, completion_tokens: 300, prompt_tokens_details: { cached_tokens: 0 } } }))
    }) as unknown as typeof fetch
    return { p: new OpenAIControllerProvider({ apiKey: 'offline-test-key', fetcher }), fetcher: vi.mocked(fetcher) }
  }
  function seed(count = 1, confirmed = false) {
    const sourceId = say('Ważny jest pomiar siły.').sourceId!, e = quote(sourceId, read().sources[sourceId].content)
    const seeded = gateway.applyDecision(owner, { ...envelope(), batch: batch([create('claim', 'basis', claim(e)), create('thread', 'thread', thread())], 'seed') })
    gateway.execute(owner, { ...envelope(), type: 'review', target: ref('claim', seeded.localIds.basis), expectedEntityRevision: read().matrix.claims[seeded.localIds.basis].revision, decision: 'accepted' })
    const directions = gateway.applyDecision(owner, { ...envelope(), batch: batch(Array.from({ length: count }, (_, i) => create('planItem', `p_${i}`, { ...planItem(seeded.localIds.basis), target: `Cel ${i}`, ...(confirmed ? { status: 'confirmed', distinctnessReason: `Zakres ${i}`, importance: { mode: 'explicit_user', evidence: [e], decision: 'important', reason: 'Ważny pomiar' } } : {}) })), 'directions') })
    return { claimId: seeded.localIds.basis, threadId: seeded.localIds.thread, planIds: Object.values(directions.localIds) }
  }
  function relation(c: Packet, name = 'rozbieżność', invalid = false): SemanticDecision {
    const d = ask(c)
    d.understanding.claims = ['pierwszy', 'drugi'].map(name => ({ subject: { new: name }, content: { kind: 'hypothesis', statement: name, status: 'proposed', evidence: [{ sourceId: c.latestMessage.id, quote: null }] } }))
    d.understanding.relations = [{ subject: { new: name }, content: { kind: 'data_conflict', endpoints: [{ kind: 'claim', new: 'pierwszy' }, invalid ? ref('claim', 'missing') : { kind: 'claim', new: 'drugi' }], evidence: [{ sourceId: c.latestMessage.id, quote: null }, { sourceId: c.latestMessage.id, quote: null }], reason: 'Dwie różne hipotezy', status: 'open', resolutionEvidence: [] } }]
    return d
  }
  function historicalRun(knownRequest: boolean) {
    const s = read(), now = Date.now(), run: ControllerRun = { id: 'metadata_free', rootStepId: 'historical_root', resumeOf: null, inputSequence: Math.max(...Object.values(s.sources).map(source => source.sequence)), status: 'needs_recovery', startedAt: now, startedRevision: s.matrix.matrixRevision + 1, deadlineAt: now + 45000, attempts: [], error: 'TIMEOUT', failureClass: 'transport' }
    const p = new OpenAIControllerProvider({ apiKey: 'offline' })
    const request = knownRequest ? p.prepare(buildControllerContext(s, { ...run, versions: LEGACY_CONTROLLER_VERSIONS }).messages, LEGACY_CONTROLLER_VERSIONS) : {}
    run.attempts = [{ number: 1, model: p.model, startedAt: now, reservedRevision: s.matrix.matrixRevision, reservationUsd: 0.01, requestHash: 'historical_request', request, result: { content: null, actualModel: null, elapsedMs: 1, finishReason: null, usage: { input: null, cachedInput: null, output: null, reasoning: null }, costUsd: null, error: 'TIMEOUT', failureClass: 'transport' }, receipt: null, proposed: 0, accepted: 0, technicalErrors: 1, proposedStrategy: null, strategyApplied: false }]
    // Trusted historical event fixture through the actual repository, not a migration.
    repo.execute(owner, id, 'historical_fixture', 'historical_hash', s.matrix.matrixRevision, snapshot => {
      const revision = snapshot.matrix.matrixRevision + 1, receipt = { commandId: 'historical_fixture', requestHash: 'historical_hash', baseRevision: snapshot.matrix.matrixRevision, resultRevision: revision, technicalStatus: 'applied' as const, facilitationStatus: 'not_requested' as const, operations: [], localIds: {} }
      const event = { type: 'committed' as const, sessionId: id, commandId: receipt.commandId, revision, sequence: snapshot.matrix.lastEventSequence + 1, changes: [], step: null, receipt, controllerRun: run }
      return { session: applyCommitted(snapshot, event), event, receipt }
    })
    return run
  }
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'lpm-b3-')); file = join(dir, 'db.sqlite'); repo = new SqliteLpmRepository(file); gateway = new LpmCommandGateway(repo); owner = authenticateGuest(createGuestCredential()); id = newSessionId(); n = 0; callbackErrors = []; gateway.createSession(owner, { engineVersion: ENGINE_VERSION, sessionId: id, commandId: 'create', language: 'pl' }) })
  afterEach(() => { repo.close(); rmSync(dir, { recursive: true, force: true }); if (callbackErrors.length) throw callbackErrors[0] })

  it.each(['success', 'timeout'] as const)('DEV 60 s single-call trial: %s preserves transport/admission distinction and never retries', async outcome => {
    say('Cel')
    vi.useFakeTimers()
    try {
      let markStarted!: () => void
      const started = new Promise<void>(resolve => { markStarted = resolve })
      const fetcher = vi.fn(async (_url, options) => {
        markStarted()
        if (outcome === 'timeout') return new Promise<Response>(() => {})
        const body = JSON.parse(String(options?.body)), packet = JSON.parse(body.messages[1].content) as Packet
        await new Promise(resolve => setTimeout(resolve, 30000))
        return new Response(JSON.stringify({ model: 'gpt-4.1-mini', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(ask(packet)) } }] }))
      }) as unknown as typeof fetch
      const p = new OpenAIControllerProvider({ apiKey: 'offline-test-key', fetcher })
      const controller = new LpmStrategyController(gateway, p, readLpmDevLimits({ LPM_MAX_CALLS: '1', LPM_ATTEMPT_MS: '60000', LPM_CYCLE_MS: '85000' }))
      const running = controller.run(owner, id, 'long_trial')
      await started
      await vi.advanceTimersByTimeAsync(25001)
      expect(read().controllerRuns!.long_trial.attempts[0].result).toBeNull()
      await vi.advanceTimersByTimeAsync(outcome === 'timeout' ? 34999 : 4999)
      const run = await running
      expect(fetcher).toHaveBeenCalledTimes(1)
      expect(run.attempts).toHaveLength(1)
      expect(run.attempts[0].result!.elapsedMs).toBe(outcome === 'timeout' ? 60000 : 30000)
      if (outcome === 'timeout') {
        expect(run).toMatchObject({ status: 'needs_recovery', error: 'TIMEOUT', failureClass: 'transport' })
        expect(run.attempts[0]).toMatchObject({ proposed: 0, accepted: 0, receipt: null, semantic: { state: 'rejected', bindings: [], dependencyGraph: [], graphComplete: false }, result: { content: null, costUsd: null } })
        expect(read().matrix.goal).toBeNull()
        expect(vi.mocked(fetcher).mock.calls[0][1]?.signal?.aborted).toBe(true)
      } else {
        expect(run.status).toBe('complete')
        expect(run.attempts[0].accepted).toBe(4)
      }
      expect(await controller.run(owner, id, 'long_trial')).toEqual(run)
      expect(fetcher).toHaveBeenCalledTimes(1)
    } finally { vi.useRealTimers() }
  })

  it('persists new-run versions before API, sends real strict schema/prompt and commits ASK goal/thread/question atomically', async () => {
    const original = '  Chcę pomiaru. 🙂\r\n\t'; say(original)
    const { p, fetcher } = provider([(c, body) => {
      expect(read().controllerRuns!.ask.versions).toEqual(SEMANTIC_CONTROLLER_VERSIONS)
      expect(c.contractVersion).toBe('lpm-semantic-decision-1')
      expect(body.response_format).toEqual({ type: 'json_schema', json_schema: { name: 'lpm_semantic_decision_1', strict: true, schema: SEMANTIC_DECISION_SCHEMA } })
      expect(body.messages[0].content).toContain('understanding, decision, response')
      expect(c.latestMessage.content).toBe(original); return ask(c)
    }])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'ask')
    expect(run.status).toBe('complete'); expect(fetcher).toHaveBeenCalledTimes(1)
    expect(run.attempts[0]).toMatchObject({ proposed: 4, accepted: 4, semantic: { state: 'applied', lifecycle: ['reserved', 'applied'], acceptedResult: { admission: 'accepted', type: 'questions' } }, receipt: { admissionProfile: 'lpm-semantic-admission-1' } })
    expect(read().matrix.goal!.data.evidence[0]).toMatchObject({ start: 0, end: original.length, quote: original })
    expect(Object.values(read().interactions)[0].data.text).toBe('Jak obecnie mierzysz siłę?')
    const event = gateway.events(owner, id).at(-1)!; expect(event.type === 'committed' && event.changes).toHaveLength(4)
    expect(replay(gateway.events(owner, id))).toEqual(read())
  })
  it('restarts after durable begin before first reservation/API without changing versions or duplicating the run', async () => {
    say('Cel'); const now = Date.now()
    gateway.recordController(owner, id, 'durable_begin', read().matrix.matrixRevision, { type: 'begin', runId: 'restart', resumeOf: null, now, deadlineAt: now + 45000 })
    reopen(); const { p, fetcher } = provider([ask])
    expect((await new LpmStrategyController(gateway, p).run(owner, id, 'restart')).status).toBe('complete')
    expect(read().controllerRuns!.restart.versions).toEqual(SEMANTIC_CONTROLLER_VERSIONS); expect(fetcher).toHaveBeenCalledTimes(1)
    expect(gateway.events(owner, id).filter(e => e.type === 'committed' && e.controllerRun?.id === 'restart' && !e.controllerRun.attempts.length)).toHaveLength(1)
  })
  it('resumes an explicitly pinned historical run using its old prompt/parser/schema after restart', async () => {
    say('Cel'); const now = Date.now()
    gateway.recordController(owner, id, 'old_begin', read().matrix.matrixRevision, { type: 'begin', runId: 'old', resumeOf: null, now, deadlineAt: now + 45000, versions: LEGACY_CONTROLLER_VERSIONS })
    gateway.recordController(owner, id, 'old_failure', read().matrix.matrixRevision, { type: 'failure', runId: 'old', error: 'TIMEOUT', failureClass: 'transport' })
    reopen()
    const { p } = provider([(_c, body) => {
      expect(body.response_format.json_schema.schema).toEqual(CONTROLLER_SCHEMA)
      expect(body.messages[0].content).toContain('Return incremental operations')
      return { operations: [create('thread', 't', thread()), create('strategy', 's', strategy()), create('interaction', 'q', question('t'))], expectation: { kind: 'interaction', opIds: ['q'] } }
    }])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'resume_old', 'old')
    expect(run.versions).toEqual(LEGACY_CONTROLLER_VERSIONS); expect(run.status).toBe('complete')
    expect(run.attempts[0]).not.toHaveProperty('semantic')
  })
  it.each([true, false])('metadata-free historical restart uses exact preserved request evidence only (known=%s)', async known => {
    say('Cel'); historicalRun(known); reopen(); const events = gateway.events(owner, id)
    const { p, fetcher } = provider([(_c, body) => {
      expect(body.response_format.json_schema.schema).toEqual(CONTROLLER_SCHEMA)
      return { operations: [create('thread', 't', thread()), create('strategy', 's', strategy()), create('interaction', 'q', question('t'))], expectation: { kind: 'interaction', opIds: ['q'] } }
    }])
    if (known) {
      const run = await new LpmStrategyController(gateway, p).run(owner, id, 'historical_resume', 'metadata_free')
      expect(run.status).toBe('complete'); expect(run.versions).toEqual(LEGACY_CONTROLLER_VERSIONS); expect(fetcher).toHaveBeenCalledTimes(1)
    } else {
      await expect(new LpmStrategyController(gateway, p).run(owner, id, 'historical_resume', 'metadata_free')).rejects.toThrow('HISTORICAL_CONTRACT_NOT_IDENTIFIABLE')
      expect(fetcher).not.toHaveBeenCalled(); expect(gateway.events(owner, id)).toEqual(events)
    }
    expect(replay(gateway.events(owner, id))).toEqual(read())
  })
  it('DEEPEN updates an existing thread and persists exactly the model question', async () => {
    const seeded = seed(), { p } = provider([() => {
      const d = semanticDecision(); d.decision.focus = [ref('thread', seeded.threadId)]
      d.understanding.threads = [{ subject: { id: seeded.threadId }, content: { ...thread(), linked: [], focus: 'Doprecyzować metodę', evidence: { retain: true }, triggerEvidence: { retain: true } } }]
      d.response = { type: 'questions', questions: [{ ...questionItem(ref('thread', seeded.threadId)), text: 'Dokładny tekst modelu?' }] }; return d
    }])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'deepen')
    expect(run.status).toBe('complete'); expect(read().matrix.threads[seeded.threadId].data.focus).toBe('Doprecyzować metodę')
    expect(Object.values(read().interactions)[0].data.text).toBe('Dokładny tekst modelu?')
  })
  it('PROPOSE commits genuine direction cards with zero question/notice and a durable ordered manifest', async () => {
    say('Cel'); const { p } = provider([proposal])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'propose')
    expect(run.status).toBe('complete'); expect(read().interactions).toEqual({}); expect(Object.keys(read().matrix.planItems)).toHaveLength(1)
    const result = run.attempts[0].semantic!.acceptedResult!
    expect(result.type).toBe('directions'); expect(result.orderedItems[0].id).toBe(Object.keys(read().matrix.planItems)[0])
    expect(result.presentationRevision).toBe(read().matrix.matrixRevision)
    expect(read().matrix.strategy!.revision).toBe(read().matrix.matrixRevision)
    expect(replay(gateway.events(owner, id))).toEqual(read())
  })
  it('CONFIRM uses a formal question with actual planItem links and scale anchors', async () => {
    const seeded = seed(), { p } = provider([() => {
      const d = semanticDecision('CONFIRM'), q = questionItem(ref('thread', seeded.threadId))
      q.confirmation = { planItem: ref('planItem', seeded.planIds[0]), anchor1: 'Może poczekać', anchor10: 'Kluczowe dla decyzji' }
      d.response = { type: 'confirmation', planItems: [ref('planItem', seeded.planIds[0])], questions: [q] }; return d
    }])
    expect((await new LpmStrategyController(gateway, p).run(owner, id, 'scale')).status).toBe('complete')
    expect(Object.values(read().interactions)[0].data.confirmation).toEqual({ planItem: ref('planItem', seeded.planIds[0]), anchor1: 'Może poczekać', anchor10: 'Kluczowe dla decyzji' })
  })
  it.each([['standard', 3], ['simple', 1]] as const)('PLAN %s passes existing Integrity and keeps assessment/manifest in the same transaction', async (route, count) => {
    const seeded = seed(count, true), { p } = provider([() => {
      const d = semanticDecision('PLAN')
      d.decision.assessment = { route, sufficient: true, reason: 'Gotowość modelu', distinctnessReason: 'Odrębne cele', selected: seeded.planIds.map(id => ref('planItem', id)), complexity: route === 'simple' ? { simple: true, reason: 'Ograniczony zakres' } : null, dispositions: [{ target: ref('thread', seeded.threadId), disposition: 'deferred', reason: 'Poza zakresem' }] }
      d.response = { type: 'await_user', action: { type: 'prepare_plan' } }; return d
    }])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'plan')
    expect(run.status).toBe('complete'); expect(read().matrix.strategy!.revision).toBe(read().matrix.matrixRevision)
    expect(gateway.execute(owner, { ...envelope(), type: 'prepare_plan', route, simpleConsent: route === 'simple' }).planApproval!.inputIds).toEqual(seeded.planIds)
  })
  it('bad reference gets exact field correction, preserves raw proposal, and commits a complete corrected decision', async () => {
    say('Cel'); let bad: unknown
    const { p, fetcher } = provider([c => { const d = ask(c); d.response = { type: 'questions', questions: [questionItem(ref('thread', 'missing'))] }; bad = d; return d }, c => {
      expect(c.correction.completeSemanticDecisionRequired).toBe(true)
      expect(c.correction.errors[0]).toMatchObject({ code: 'UNKNOWN_REFERENCE', path: '/response/questions/0/thread' })
      expect(JSON.parse(c.correction.rejectedResponse)).toEqual(bad); expect(read().matrix.goal).toBeNull(); return ask(c)
    }])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'correct')
    expect(run.status).toBe('complete'); expect(fetcher).toHaveBeenCalledTimes(2)
    expect(run.attempts[0].result!.content).toBe(JSON.stringify(bad)); expect(run.attempts[0].accepted).toBe(0)
    expect(run.attempts[1].semantic!.lifecycle).toEqual(['reserved', 'corrected', 'applied'])
    expect(Object.keys(read().interactions)).toHaveLength(1); expect(replay(gateway.events(owner, id))).toEqual(read())
  })
  it('one complete assessment-only correction commits a genuine PROPOSE without changing substantive content or adding questions', async () => {
    say('Cel'); let bad!: SemanticDecision
    const { p, fetcher } = provider([c => {
      expect(c.promptVersion).toBe('lpm-semantic-strategy-2')
      bad = proposal(c)
      bad.decision.assessment = JSON.parse(assessmentLive.rawResponse).decision.assessment
      return bad
    }, c => {
      expect(c.correction.completeSemanticDecisionRequired).toBe(true)
      expect(c.correction.errors[0]).toMatchObject({ code: 'UNEXPECTED_PLAN_ASSESSMENT', path: '/decision/assessment' })
      expect(c.correction.errors[0].detail).toContain('For PROPOSE, set /decision/assessment to null')
      expect(c.correction.errors[0].detail).toContain('Do not switch to PLAN')
      const fixed = JSON.parse(c.correction.rejectedResponse) as SemanticDecision
      expect(fixed).toEqual(bad)
      fixed.decision.assessment = null
      return fixed
    }])
    const controller = new LpmStrategyController(gateway, p, { maxCalls: 2 })
    const run = await controller.run(owner, id, 'assessment_only_correction')
    expect(run.status).toBe('complete'); expect(fetcher).toHaveBeenCalledTimes(2)
    expect(run.attempts[0].accepted).toBe(0)
    expect(JSON.parse(run.attempts[1].result!.content!)).toEqual({ ...bad, decision: { ...bad.decision, assessment: null } })
    expect(read().matrix.strategy!.data).toMatchObject({ mode: 'PROPOSE', assessment: null })
    expect(Object.values(read().matrix.planItems)).toHaveLength(1)
    expect(read().interactions).toEqual({})
    expect(run.attempts[1].semantic!.acceptedResult?.type).toBe('directions')
    expect(await controller.run(owner, id, run.id)).toEqual(run); expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it.each([1, 2])('exact live response with maxCalls=%s retains assessment rejection and exposes further errors only after explicit correction', async maxCalls => {
    id = assessmentLive.sessionId
    gateway.createSession(owner, { engineVersion: ENGINE_VERSION, sessionId: id, commandId: 'create_live_fixture', language: 'pl' })
    const source = assessmentLive.sources[0]
    const saved = gateway.execute(owner, { ...envelope(assessmentLive.appendCommandId), type: 'append_message', content: source.content, replyToInteractionId: null, score: null })
    expect(saved.sourceId).toBe(source.id)
    const now = Date.now()
    gateway.recordController(owner, id, 'begin_assessment_fixture', read().matrix.matrixRevision, { type: 'begin', runId: 'live_assessment_replay', resumeOf: null, now, deadlineAt: now + 85000, versions: assessmentLive.versions })
    const { p, fetcher } = provider([() => assessmentLive.rawResponse, c => {
      expect(c.correction.errors[0]).toMatchObject({ code: 'UNEXPECTED_PLAN_ASSESSMENT', path: '/decision/assessment' })
      expect(c.correction.errors[0].detail).toContain('set /decision/assessment to null')
      expect(c.correction.rejectedResponse).toBe(assessmentLive.rawResponse)
      const fixed = JSON.parse(c.correction.rejectedResponse) as SemanticDecision
      fixed.decision.assessment = null
      return fixed
    }])
    const controller = new LpmStrategyController(gateway, p, { maxCalls, cycleMs: 85000 })
    const run = await controller.run(owner, id, 'live_assessment_replay')
    expect(run.status).toBe('needs_recovery')
    expect(run.attempts[0].result!.content).toBe(assessmentLive.rawResponse)
    expect(run.attempts[0].semantic!.errors[0]).toMatchObject({ code: assessmentLive.error.code, path: assessmentLive.error.path })
    expect(run.error).toBe(maxCalls === 1 ? 'CALL_BUDGET_EXHAUSTED' : 'QUOTE_NOT_FOUND')
    if (maxCalls === 2) {
      expect(run.attempts[1].semantic!.errors[0]).toMatchObject({ code: 'QUOTE_NOT_FOUND', path: '/understanding/claims/1/content/evidence/0' })
      expect(JSON.parse(run.attempts[1].result!.content!).decision.strategy).toBe('PROPOSE')
    }
    expect(fetcher).toHaveBeenCalledTimes(maxCalls)
    expect(read().matrix.strategy).toBeNull(); expect(read().matrix.planItems).toEqual({})
    expect(run.attempts.every(a => a.accepted === 0)).toBe(true)
    expect(await controller.run(owner, id, run.id)).toEqual(run); expect(fetcher).toHaveBeenCalledTimes(maxCalls)
  })
  it('failed correction ends recovery with empty LPM and original user source; there is no third generation', async () => {
    const source = say('Oryginał'), { p, fetcher } = provider([c => { const d = ask(c); d.understanding.goal!.content.evidence = [{ sourceId: 'missing', quote: null }]; return d }, c => { const d = ask(c); d.understanding.goal!.content.evidence = [{ sourceId: 'still_missing', quote: null }]; return d }])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'fail')
    expect(run.status).toBe('needs_recovery'); expect(run.error).toBe('UNKNOWN_SOURCE'); expect(fetcher).toHaveBeenCalledTimes(2)
    expect(read().matrix.goal).toBeNull(); expect(read().matrix.strategy).toBeNull(); expect(read().interactions).toEqual({})
    expect(read().sources[source.sourceId!].content).toBe('Oryginał'); expect(run.attempts.every(a => a.accepted === 0)).toBe(true)
  })
  it('malformed correction retains the earlier unaccepted understanding for manual recovery', async () => {
    say('Cel'); let original: SemanticDecision
    const failed = provider([c => { original = ask(c); original.understanding.goal!.content.evidence = [{ sourceId: 'missing', quote: null }]; return original }, () => '{malformed'])
    const first = await new LpmStrategyController(gateway, failed.p).run(owner, id, 'malformed_correction')
    expect(first.error).toBe('MALFORMED_JSON'); reopen()
    const repair = provider([c => {
      expect(JSON.parse(c.correction.requiredUnderstanding.originalResponse)).toEqual(original!)
      expect(c.correction.requiredUnderstanding.bindings.some((b: any) => b.kind === 'goal')).toBe(true)
      const d = ask(c); d.understanding.goal = null; d.understanding.threads[0].content.linked = []; return d
    }, c => {
      expect(c.correction.errors[0]).toMatchObject({ code: 'INCOMPLETE_SEMANTIC_CORRECTION', path: '/understanding/goal' }); return ask(c)
    }])
    const run = await new LpmStrategyController(gateway, repair.p).run(owner, id, 'malformed_repair', first.id)
    expect(run.status).toBe('complete'); expect(Object.keys(read().interactions)).toHaveLength(1)
    expect(read().steps[run.rootStepId]).toMatchObject({ pending: [], questionCount: 1 })
  })
  it('shared deadline can end after first rejection without starting automatic correction', async () => {
    say('Cel'); let time = Date.now(), clock = vi.spyOn(Date, 'now').mockImplementation(() => time)
    const { p, fetcher } = provider([c => { const d = ask(c); d.understanding.goal!.content.evidence = [{ sourceId: 'missing', quote: null }]; time += 41000; return d }])
    try {
      const run = await new LpmStrategyController(gateway, p).run(owner, id, 'deadline')
      expect(run.status).toBe('needs_recovery'); expect(run.error).toBe('UNKNOWN_SOURCE'); expect(run.attempts).toHaveLength(1)
      expect(fetcher).toHaveBeenCalledTimes(1); expect(read().matrix.goal).toBeNull()
    } finally { clock.mockRestore() }
  })
  it('PROPOSE review is explicitly preparation awaiting review, never completed directions', async () => {
    say('Cel'); const { p } = provider([c => {
      const d = proposal(c); d.understanding.planItems = []; d.response = { type: 'await_user', action: { type: 'review_interpretations', targets: [{ kind: 'claim', new: 'podstawa' }] } }; return d
    }])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'preparation')
    expect(run.status).toBe('awaiting_review'); expect(run.attempts[0].semantic!.acceptedResult!.type).toBe('await_user')
    expect(read().matrix.planItems).toEqual({}); expect(read().interactions).toEqual({})
  })
  it('nonready PLAN is rejected by current Integrity twice, without backend strategy fallback', async () => {
    const seeded = seed(3, true), plan = () => {
      const d = semanticDecision('PLAN'); d.decision.assessment = { route: 'standard', sufficient: true, reason: 'Ocena modelu', distinctnessReason: 'Odrębne cele', selected: seeded.planIds.map(id => ref('planItem', id)), complexity: null, dispositions: [{ target: ref('thread', seeded.threadId), disposition: 'deferred', reason: 'Poza zakresem' }] }
      d.understanding.claims = [{ subject: { new: 'oczekująca_interpretacja' }, content: { kind: 'hypothesis', statement: 'Nowa interpretacja wymaga decyzji użytkownika', status: 'proposed', evidence: [{ sourceId: Object.keys(read().sources)[0], quote: null }] } }]
      d.response = { type: 'await_user', action: { type: 'prepare_plan' } }; return d
    }, { p, fetcher } = provider([plan, c => { expect(c.correction.errors[0]).toMatchObject({ code: 'PENDING_REVIEW', path: '/decision' }); return plan() }])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'invalid_plan')
    expect(run.status).toBe('needs_recovery'); expect(run.error).toBe('PENDING_REVIEW')
    expect(fetcher).toHaveBeenCalledTimes(2); expect(read().matrix.strategy).toBeNull()
    expect(run.attempts.every(a => a.proposedStrategy === 'PLAN' && a.accepted === 0)).toBe(true)
  })
  it('correction can retire a rejected optional question, preserving understanding and real proposal without ghost pending', async () => {
    say('Cel'); const { p } = provider([c => {
      const d = proposal(c); d.response = { ...d.response as Extract<SemanticDecision['response'], { type: 'directions' }>, questions: [questionItem(ref('thread', 'missing'))] }; return d
    }, proposal])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'retire')
    expect(run.status).toBe('complete'); expect(read().interactions).toEqual({})
    expect(read().steps[run.rootStepId]).toMatchObject({ pending: [], requiredInteractions: [], deliveredInteractions: [], questionCount: 0, status: 'complete' })
    expect(run.attempts[1].semantic!.slots.some(slot => slot.kind === 'interaction' && slot.status === 'superseded')).toBe(true)
    expect(Object.keys(read().matrix.planItems)).toHaveLength(1)
  })
  it('exact retry after lost HTTP response/reopen returns run and receipt without any API or new event', async () => {
    say('Cel'); const { p, fetcher } = provider([ask]), controller = new LpmStrategyController(gateway, p)
    const run = await controller.run(owner, id, 'lost'), snapshot = read(), events = gateway.events(owner, id), receipt = gateway.receipts(owner, id).at(-1)
    reopen(); expect(await new LpmStrategyController(gateway, p).run(owner, id, 'lost')).toEqual(run)
    expect(fetcher).toHaveBeenCalledTimes(1); expect(read()).toEqual(snapshot); expect(gateway.events(owner, id)).toEqual(events); expect(gateway.receipts(owner, id).at(-1)).toEqual(receipt)
  })
  it('next turn after non-question result receives B5 accepted history before API', async () => {
    say('Cel'); const { p, fetcher } = provider([proposal, (c: any) => {
      expect(c.acceptedHistory.results[0].orderedItems[0].content.target).toBe('Zweryfikować pomiar')
      const d = semanticDecision('PROPOSE')
      d.response = { type: 'directions', planItems: Object.keys(c.matrix.planItems).map(id => ref('planItem', id)), questions: [] }
      return d
    }]), controller = new LpmStrategyController(gateway, p)
    await controller.run(owner, id, 'one'); say('Ten drugi jest ważny')
    const run = await controller.run(owner, id, 'two')
    expect(run.status).toBe('complete')
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('SQL failure cannot publish acceptedResult or partial LPM; later manual resume succeeds once', async () => {
    say('Cel'); const db = new Database(file)
    db.exec("CREATE TRIGGER fail_semantic_finish BEFORE INSERT ON lpm_events WHEN json_array_length(json_extract(NEW.payload,'$.changes'))>0 AND json_extract(NEW.payload,'$.controllerRun.id')='sql_failure' BEGIN SELECT RAISE(ABORT,'B3_SQL_FAILURE'); END;")
    const { p } = provider([ask]), run = await new LpmStrategyController(gateway, p).run(owner, id, 'sql_failure')
    expect(run.status).toBe('needs_recovery'); expect(read().matrix.goal).toBeNull(); expect(read().interactions).toEqual({})
    expect(read().controllerRuns!.sql_failure.attempts[0].semantic!.acceptedResult).toBeUndefined()
    db.exec('DROP TRIGGER fail_semantic_finish'); db.close()
    const repaired = provider([ask]); expect((await new LpmStrategyController(gateway, repaired.p).run(owner, id, 'manual', 'sql_failure')).status).toBe('complete')
    expect(Object.keys(read().interactions)).toHaveLength(1)
  })
  it('relation blocker survives omitted correction, reload and new source; explicit unique field repair/rename retains its slot', async () => {
    const original = say('Pierwotne źródło'); let blockedOp: string
    const { p } = provider([c => relation(c, 'rozbieżność', true), c => {
      expect(c.correction.errors[0]).toMatchObject({ code: 'UNKNOWN_REFERENCE', path: '/understanding/relations/0/content/endpoints/1' })
      expect(c.correction.blockers).toHaveLength(1); blockedOp = c.correction.blockers[0].opId
      const d = relation(c); d.understanding.relations = []; return d
    }])
    const failed = await new LpmStrategyController(gateway, p).run(owner, id, 'relation_fail')
    expect(failed.error).toBe('AMBIGUOUS_RELATION_SLOT_RENAME'); expect(failed.status).toBe('needs_recovery')
    expect(read().steps[failed.rootStepId].relationBlockers).toEqual([{ opId: blockedOp!, evidence: null }])
    reopen(); for (let i = 0; i < 10; i++) say(`Nowe oryginalne źródło ${i}`)
    expect(read().controllerRuns!.relation_fail.attempts[0].semantic!.state).toBe('superseded')
    const repair = provider([c => { expect(c.correction.blockers[0].opId).toBe(blockedOp); expect(c.sources[original.sourceId!].content).toBe('Pierwotne źródło'); return relation(c, 'poprawiona_nazwa') }])
    const run = await new LpmStrategyController(gateway, repair.p).run(owner, id, 'relation_repair', 'relation_fail')
    expect(run.status).toBe('complete'); expect(run.rootStepId).toBe(failed.rootStepId)
    const binding = run.attempts[0].semantic!.bindings.find(b => b.kind === 'relation')!
    expect(binding.opId).toBe(blockedOp!); expect(binding.subject).toEqual({ new: 'poprawiona_nazwa' })
    expect(read().steps[run.rootStepId]).toMatchObject({ pending: [], relationBlockers: [], questionCount: 1 })
    expect(Object.keys(read().matrix.relations)).toHaveLength(1); expect(replay(gateway.events(owner, id))).toEqual(read())
  })
  it('relation schema failure reserves only explicit identities, no graph, and corrected rename repairs the same blocker', async () => {
    say('Cel'); let blocked: string
    const { p } = provider([c => { const d = relation(c); d.understanding.relations[0].content.endpoints.pop(); return d }, c => {
      expect(c.correction.errors[0]).toMatchObject({ code: 'INVALID_LIST_LENGTH', path: '/understanding/relations/0/content/endpoints' })
      expect(c.correction.graphComplete).toBe(false); expect(c.correction.dependencyGraph).toEqual([])
      expect(c.correction.blockers).toHaveLength(1); blocked = c.correction.blockers[0].opId
      expect(c.correction.blockers[0].evidence).toBeNull(); return relation(c, 'poprawiona')
    }])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'schema_relation')
    expect(run.status).toBe('complete'); expect(run.attempts[0].accepted).toBe(0)
    expect(run.attempts[1].semantic!.bindings.find(b => b.kind === 'relation')!.opId).toBe(blocked!)
    expect(read().steps[run.rootStepId]).toMatchObject({ pending: [], relationBlockers: [], questionCount: 1 })
  })
  it('four rejected QuestionItems can be corrected to three; only admitted questions consume delivery/count', async () => {
    say('Cel'); const { p } = provider([c => { const d = ask(c); d.response = { type: 'questions', questions: Array.from({ length: 4 }, (_, i) => questionItem({ kind: 'thread', new: 'pomiar' }, `q${i}`)) }; return d }, c => {
      expect(c.correction.errors[0]).toMatchObject({ code: 'INVALID_LIST_LENGTH', path: '/response/questions' })
      const d = ask(c); d.response = { type: 'questions', questions: Array.from({ length: 3 }, (_, i) => questionItem({ kind: 'thread', new: 'pomiar' }, `q${i}`)) }; return d
    }])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'three')
    expect(run.status).toBe('complete'); expect(Object.keys(read().interactions)).toHaveLength(3)
    expect(read().steps[run.rootStepId]).toMatchObject({ pending: [], questionCount: 3 })
    expect(run.attempts[0].accepted).toBe(0)
    const retired = run.attempts[0].semantic!.bindings.find(b => b.kind === 'interaction' && 'new' in b.subject && b.subject.new === 'q3')!
    expect(run.attempts[1].semantic!.slots.find(b => b.opId === retired.opId)?.status).toBe('superseded')
    expect(read().steps[run.rootStepId].pending).not.toContain(retired.opId)
  })
  it('failed correction retires the omitted optional question while keeping live understanding pending', async () => {
    say('Cel'); const { p } = provider([c => { const d = proposal(c); d.response = { ...d.response as Extract<SemanticDecision['response'], { type: 'directions' }>, questions: [questionItem(ref('thread', 'missing'))] }; return d }, c => {
      const d = proposal(c); d.understanding.claims[0].content.evidence = [{ sourceId: 'missing_source', quote: null }]; return d
    }])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'retire_failed')
    const q = run.attempts[0].semantic!.bindings.find(b => b.kind === 'interaction')!
    expect(run.status).toBe('needs_recovery'); expect(read().steps[run.rootStepId].pending).not.toContain(q.opId)
    expect(read().steps[run.rootStepId].pending.length).toBeGreaterThan(0); expect(read().steps[run.rootStepId].questionCount).toBe(0)
    expect(read().interactions).toEqual({})
  })
  it('parallel retries of one command share one reserved API and one atomic result', async () => {
    say('Cel'); let release!: () => void, entered!: () => void
    const gate = new Promise<void>(resolve => { release = resolve }), started = new Promise<void>(resolve => { entered = resolve })
    const { p, fetcher } = provider([ask]), generate = p.generate.bind(p)
    p.generate = async (...args) => { entered(); await gate; return generate(...args) }
    const controller = new LpmStrategyController(gateway, p), first = controller.run(owner, id, 'parallel')
    await started
    expect((await controller.run(owner, id, 'parallel')).status).toBe('running')
    release(); expect((await first).status).toBe('complete')
    expect(fetcher).toHaveBeenCalledTimes(1); expect(read().controllerRuns!.parallel.attempts).toHaveLength(1)
    expect(Object.keys(read().interactions)).toHaveLength(1)
  })
  it('concurrent restarts from begin cannot reserve two attempts or overwrite the winning result', async () => {
    say('Cel'); const now = Date.now()
    gateway.recordController(owner, id, 'begin_parallel', read().matrix.matrixRevision, { type: 'begin', runId: 'begin_race', resumeOf: null, now, deadlineAt: now + 45000 })
    const { p, fetcher } = provider([ask]), controller = new LpmStrategyController(gateway, p)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    try { await Promise.all([controller.run(owner, id, 'begin_race'), controller.run(owner, id, 'begin_race')]) } finally { clock.mockRestore() }
    expect(read().controllerRuns!.begin_race.status).toBe('complete'); expect(fetcher).toHaveBeenCalledTimes(1)
    expect(read().controllerRuns!.begin_race.attempts).toHaveLength(1)
  })
  it('foreign owner is rejected before begin/reserve/API', async () => {
    say('Cel'); const { p, fetcher } = provider([ask])
    await expect(new LpmStrategyController(gateway, p).run(authenticateGuest(createGuestCredential()), id, 'foreign')).rejects.toThrow()
    expect(fetcher).not.toHaveBeenCalled(); expect(read().controllerRuns || {}).toEqual({})
  })
  it('single-question history safely supports a user answer and DEEPEN; no fabricated historical projection', async () => {
    say('Cel'); const { p, fetcher } = provider([ask, c => {
      const t = Object.keys(c.matrix.threads)[0], d = semanticDecision('DEEPEN')
      d.decision.focus = [ref('thread', t)]; d.response = { type: 'questions', questions: [{ ...questionItem(ref('thread', t), 'kolejne'), text: 'Jaka jest rozdzielczość pomiaru?' }] }; return d
    }]), controller = new LpmStrategyController(gateway, p)
    await controller.run(owner, id, 'first_question'); const q = Object.keys(read().interactions)[0]
    const answer = say('Dynamometrem', q)
    expect((await controller.run(owner, id, 'next_question')).status).toBe('complete')
    expect(fetcher).toHaveBeenCalledTimes(2); expect(Object.keys(read().interactions)).toHaveLength(2)
    expect(read().sources[answer.sourceId!].replyToInteractionId).toBe(q)
  })
  it('refusal and exhausted session call/cost budgets stop before another API reservation', async () => {
    say('Cel'); const refused = provider([() => new Response(JSON.stringify({ choices: [{ message: { refusal: 'Refusal' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }))])
    const run = await new LpmStrategyController(gateway, refused.p).run(owner, id, 'refused')
    expect(run.error).toBe('MODEL_REFUSAL'); expect(refused.fetcher).toHaveBeenCalledTimes(1)
    const limited = provider([ask])
    const next = await new LpmStrategyController(gateway, limited.p, { maxCalls: 1 }).run(owner, id, 'budget_resume', 'refused')
    expect(next.error).toBe('CALL_BUDGET_EXHAUSTED'); expect(limited.fetcher).not.toHaveBeenCalled()
    const cost = await new LpmStrategyController(gateway, limited.p, { maxCostUsd: 0.000001 }).run(owner, id, 'cost_resume', 'budget_resume')
    expect(cost.error).toBe('COST_BUDGET_EXHAUSTED'); expect(limited.fetcher).not.toHaveBeenCalled()
  })
  // Authored semantic reconstructions of reported failure families, not fresh LLM responses.
  // Raw second-live responses are separately replayed unchanged by problemLpmSecondLive.test.ts.
  it('V-Clamp INVALID_PLANNED_INTERACTION family: strategy alone has no proposal; correction supplies actual directions without expectation', async () => {
    say(captured.runs[0].attempts[0].context.latestMessage.content)
    const { p, fetcher } = provider([c => { const d = ask(c); d.decision.strategy = 'PROPOSE'; return d }, c => {
      expect(c.correction.errors[0]).toMatchObject({ code: 'MISSING_PROPOSE_DIRECTIONS', path: '/response' })
      const d = proposal(c), a = ask(c); d.understanding.goal = a.understanding.goal; d.understanding.threads = a.understanding.threads; return d
    }])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'vclamp_expectation')
    expect(run.status).toBe('complete'); expect(fetcher).toHaveBeenCalledTimes(2); expect(run.attempts[0].accepted).toBe(0)
    expect(run.attempts[1].result!.content).not.toContain('expectation'); expect(Object.keys(read().matrix.planItems)).toHaveLength(1)
    expect(read().matrix.goal).not.toBeNull(); expect(Object.keys(read().matrix.threads)).toHaveLength(1)
    expect(read().interactions).toEqual({}); expect(replay(gateway.events(owner, id))).toEqual(read())
  })
  it('V-Clamp quote/dependency family: exact quote rejection, incomplete response-only correction, complete manual recovery', async () => {
    const original = captured.runs[0].attempts[0].context.latestMessage.content; say(original)
    const { p, fetcher } = provider([c => { const d = ask(c); d.understanding.goal!.content.evidence = [{ sourceId: c.latestMessage.id, quote: 'Tekst nieobecny w oryginale' }]; return d }, c => {
      expect(c.correction.errors[0]).toMatchObject({ code: 'QUOTE_NOT_FOUND', path: '/understanding/goal/content/evidence/0' })
      return { understanding: ask(c).understanding, response: ask(c).response }
    }])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'vclamp_evidence')
    expect(run.status).toBe('needs_recovery'); expect(run.error).toBe('MISSING_FIELD')
    expect(run.attempts[1].semantic!.errors[0].path).toBe('/decision'); expect(fetcher).toHaveBeenCalledTimes(2)
    expect(read().matrix.goal).toBeNull(); expect(read().matrix.strategy).toBeNull(); expect(read().interactions).toEqual({})
    expect(Object.values(read().sources)[0].content).toBe(original)
    const repair = provider([ask]); expect((await new LpmStrategyController(gateway, repair.p).run(owner, id, 'vclamp_complete', run.id)).status).toBe('complete')
    expect(read().matrix.goal!.data.evidence[0]).toEqual({ sourceId: Object.keys(read().sources)[0], start: 0, end: 808, quote: original })
    expect(Object.keys(read().interactions)).toHaveLength(1); expect(replay(gateway.events(owner, id))).toEqual(read())
  })
  it('V-Clamp saved-without-call family: one existing user source then explicit Controller call produces one accepted result', async () => {
    say(captured.runs[0].attempts[0].context.latestMessage.content)
    expect(read().matrix.goal).toBeNull(); expect(read().controllerRuns || {}).toEqual({})
    const { p, fetcher } = provider([ask])
    const run = await new LpmStrategyController(gateway, p).run(owner, id, 'vclamp')
    expect(run.status).toBe('complete'); expect(fetcher).toHaveBeenCalledTimes(1)
    expect(Object.keys(read().sources)).toHaveLength(1); expect(Object.keys(read().interactions)).toHaveLength(1)
    expect(replay(gateway.events(owner, id))).toEqual(read())
  })
})
