import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authenticateGuest, createGuestCredential } from '../../../src/lib/server/problem-lpm/auth'
import { ENGINE_VERSION, type Principal } from '../../../src/lib/server/problem-lpm/model'
import { LpmCommandGateway, newSessionId } from '../../../src/lib/server/problem-lpm/gateway'
import { SqliteLpmRepository } from '../../../src/lib/server/problem-lpm/sqliteRepository'
import { LpmStrategyController } from '../../../src/lib/server/problem-lpm/controller'
import { OpenAIControllerProvider } from '../../../src/lib/server/problem-lpm/controllerProvider'
import { askDecision, semanticDecision, questionItem } from '../../fixtures/problemLpmSemantic'
import { projectAtomicDiagnostics } from '../../../src/lib/server/problem-lpm/atomicDiagnostics'
import { buildLpmSessionExport, renderLpmSessionMarkdown } from '../../../src/lib/server/problem-lpm/devSessionReport'
import { projectLpmDev } from '../../../src/lib/server/problem-lpm/devProjection'
import { createLpmDevApi } from '../../../src/lib/server/problem-lpm/devHttp'
import { buildSemanticCorrection } from '../../../src/lib/server/problem-lpm/semanticControllerCorrection'
import { batch, claim, create, quote, ref, thread } from '../../fixtures/problemLpm'
import { replay } from '../../../src/lib/server/problem-lpm/reducer'

describe('B4 durable diagnostics through Controller → existing Gateway → file SQLite (offline provider)', () => {
  let dir: string, file: string, repo: SqliteLpmRepository, gateway: LpmCommandGateway<SqliteLpmRepository>, owner: Principal, id: string, n: number
  const read = () => gateway.read(owner, id)
  const envelope = () => ({ engineVersion: ENGINE_VERSION, sessionId: id, commandId: `user_${++n}`, expectedRevision: read().matrix.matrixRevision })
  const say = (text = 'Chcę zmierzyć siłę.') => gateway.execute(owner, { ...envelope(), type: 'append_message', content: text, replyToInteractionId: null, score: null })
  const reopen = () => { repo.close(); repo = new SqliteLpmRepository(file); gateway = new LpmCommandGateway(repo) }
  function provider(values: unknown[]) {
    const fetcher = vi.fn(async (_url: unknown, options: any) => {
      const content = values.shift(), body = JSON.parse(String(options.body)), packet = JSON.parse(body.messages[1].content)
      const result = typeof content === 'function' ? content(packet) : content
      if (result instanceof Response) return result
      return new Response(JSON.stringify({ model: 'gpt-4.1-mini-2025-04-14', choices: [{ finish_reason: 'stop', message: { content: typeof result === 'string' ? result : JSON.stringify(result) } }], usage: { prompt_tokens: 500, completion_tokens: 300 } }))
    })
    return { controller: new LpmStrategyController(gateway, new OpenAIControllerProvider({ apiKey: 'offline-test-key', fetcher: fetcher as typeof fetch })), fetcher }
  }
  const ask = (packet: any) => { const d = askDecision(); d.understanding.goal!.content.evidence = [{ sourceId: packet.latestMessage.id, quote: null }]; return d }
  function seededProposal() {
    const source = say(), e = quote(source.sourceId!, read().sources[source.sourceId!].content)
    const seed = gateway.applyDecision(owner, { ...envelope(), batch: batch([create('claim', 'basis', claim(e)), create('thread', 'thread', thread())], 'seed') })
    const d = semanticDecision('PROPOSE')
    d.understanding.planItems = [{ subject: { new: 'kierunek' }, content: { target: 'Zmierzyć siłę', basis: [ref('claim', seed.localIds.basis)], threads: [], status: 'candidate', importance: null, distinctnessReason: null, mergedInto: null } }]
    d.response = { type: 'directions', planItems: [{ kind: 'planItem', new: 'kierunek' }], questions: [] }
    const bad = structuredClone(d)
    if (bad.response.type !== 'directions') throw Error('fixture')
    bad.response.questions = [{ ...questionItem(ref('thread', seed.localIds.thread)), tests: [ref('claim', seed.localIds.basis), ref('claim', seed.localIds.basis)] }]
    return { good: d, bad }
  }
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'lpm-b4-')); file = join(dir, 'db.sqlite'); repo = new SqliteLpmRepository(file); gateway = new LpmCommandGateway(repo); owner = authenticateGuest(createGuestCredential()); id = newSessionId(); n = 0; gateway.createSession(owner, { engineVersion: ENGINE_VERSION, sessionId: id, commandId: 'create', language: 'pl' }) })
  afterEach(() => { repo.close(); rmSync(dir, { recursive: true, force: true }) })

  it('valid first decision is applied_first_attempt; rejected operations never appear as accepted interaction', async () => {
    say(); const { controller, fetcher } = provider([ask])
    const run = await controller.run(owner, id, 'first'), projection = projectAtomicDiagnostics(read())
    expect(run.status).toBe('complete'); expect(fetcher).toHaveBeenCalledTimes(1)
    expect(projection.summary).toMatchObject({ atomicDecisionsRejected: 0, atomicRecoverySucceeded: 0, lastDecisionStatus: 'applied_first_attempt' })
    expect(projection.roots[0]).toMatchObject({ resultAvailable: true, deliveryObserved: null })
    const event = gateway.events(owner, id).at(-1)!
    expect(event.type === 'committed' && event.controllerRun!.attempts[0].atomicDiagnostic?.matrixRevision).toBe(read().matrix.matrixRevision)
    expect(replay(gateway.events(owner, id))).toEqual(read())
  })
  it('bad optional question holds valid candidate; correction recovers same root, one candidate, no rejected question', async () => {
    const { good, bad } = seededProposal(), { controller, fetcher } = provider([bad, good])
    const run = await controller.run(owner, id, 'recover'), p = projectAtomicDiagnostics(read())
    expect(fetcher).toHaveBeenCalledTimes(2); expect(run.status).toBe('complete')
    expect(run.attempts[0].accepted).toBe(0); expect(run.attempts[1].accepted).toBe(2)
    expect(p.summary).toMatchObject({ atomicDecisionsRejected: 1, firstAttemptRejected: 1, finalFailure: 0, atomicRecoverySucceeded: 1, recoveredAutomatic: 1, atomicCollateralOperations: 2, atomicCollateralPlanItems: { candidate: 1, confirmed: 0 }, lastDecisionStatus: 'applied_after_correction' })
    expect(p.roots[0]).toMatchObject({ correctionPerformed: true, correctionResult: 'applied', collateralCandidate: 1, collateralStillUncommitted: 0 })
    expect(Object.values(read().matrix.planItems)).toHaveLength(1); expect(Object.values(read().interactions)).toHaveLength(0)
    const rejected = gateway.events(owner, id).find(e => e.type === 'committed' && e.controllerRun?.attempts.at(-1)?.atomicDiagnostic?.phase === 'atomic_rejected')!
    expect(rejected.type === 'committed' && rejected.changes).toEqual([])
    expect(replay(gateway.events(owner, id))).toEqual(read())
  })
  it('two failed attempts count one rejection; cached run retry does not change aggregates or ledger', async () => {
    const { bad } = seededProposal(), { controller, fetcher } = provider([bad, bad])
    const run = await controller.run(owner, id, 'failed'), p = projectAtomicDiagnostics(read()), events = gateway.events(owner, id), receipts = gateway.receipts(owner, id)
    expect(run.status).toBe('needs_recovery'); expect(fetcher).toHaveBeenCalledTimes(2)
    expect(p.summary).toMatchObject({ atomicDecisionsRejected: 1, finalFailure: 1, atomicRecoverySucceeded: 0, atomicCollateralPlanItems: { candidate: 1, confirmed: 0 }, lastDecisionStatus: 'needs_recovery' })
    expect(p.roots[0].allErrors).toHaveLength(2)
    expect(p.roots[0].attempts.every(a => a.apiSucceeded)).toBe(true); expect(p.roots[0].resultAvailable).toBe(false)
    await controller.run(owner, id, 'failed')
    expect(fetcher).toHaveBeenCalledTimes(2); expect(projectAtomicDiagnostics(read())).toEqual(p)
    expect(gateway.events(owner, id)).toEqual(events); expect(gateway.receipts(owner, id)).toEqual(receipts)
  })
  it('technically valid confirmed planItem held by an independent question is counted separately from candidate', async () => {
    const { good, bad } = seededProposal(), basis = Object.values(read().matrix.claims)[0], source = Object.values(read().sources)[0]
    gateway.execute(owner, { ...envelope(), type: 'review', target: ref('claim', basis.id), expectedEntityRevision: basis.revision, decision: 'accepted' })
    for (const d of [good, bad]) d.understanding.planItems[0].content = { ...d.understanding.planItems[0].content, status: 'confirmed', distinctnessReason: 'Zakres pomiaru', importance: { mode: 'explicit_user', evidence: [{ sourceId: source.id, quote: null }], decision: 'important', reason: 'Ważne na podstawie wypowiedzi' } }
    const { controller } = provider([bad, good]); await controller.run(owner, id, 'confirmed')
    expect(projectAtomicDiagnostics(read()).summary).toMatchObject({ atomicRecoverySucceeded: 1, atomicCollateralPlanItems: { candidate: 0, confirmed: 1 }, collateralStillUncommitted: 0 })
    expect(Object.values(read().matrix.planItems)[0].data.status).toBe('confirmed')
  })
  it('SQLite restart preserves exact facts and aggregates; manual recovery does not create another decision', async () => {
    const { good, bad } = seededProposal(), initial = provider([bad, bad])
    await initial.controller.run(owner, id, 'failed')
    const before = projectAtomicDiagnostics(read()), facts = before.roots[0].attempts.map(a => a.fact)
    reopen(); expect(projectAtomicDiagnostics(read())).toEqual(before)
    const next = provider([good]); await next.controller.run(owner, id, 'manual', 'failed')
    const p = projectAtomicDiagnostics(read())
    expect(p.roots).toHaveLength(1); expect(p.summary).toMatchObject({ atomicDecisionsRejected: 1, atomicRecoverySucceeded: 1, recoveredManual: 1, finalFailure: 0, lastDecisionStatus: 'applied_after_correction' })
    expect(p.roots[0].attempts.slice(0, 2).map(a => a.fact)).toEqual(facts)
    reopen(); expect(projectAtomicDiagnostics(read())).toEqual(p); expect(replay(gateway.events(owner, id))).toEqual(read())
  })
  it('retry of the actual finish commandId returns cached receipt before CAS, never evaluating diagnostics again', async () => {
    const { bad } = seededProposal(), { controller } = provider([bad, bad]); await controller.run(owner, id, 'failed')
    const s = read(), fact = s.controllerRuns!.failed.attempts[0].atomicDiagnostic!, receipt = gateway.receipts(owner, id).find(r => r.commandId === fact.commandId)!, events = gateway.events(owner, id)
    const callback = vi.fn(() => { throw Error('RETRY_MUST_NOT_EVALUATE') })
    expect(repo.execute(owner, id, fact.commandId, receipt.requestHash, receipt.baseRevision, callback)).toEqual(receipt)
    expect(callback).not.toHaveBeenCalled(); expect(read()).toEqual(s); expect(gateway.events(owner, id)).toEqual(events)
  })
  it('pre-B4 historical rejection is observable with unavailable coverage, never backfilled from a later successful correction', async () => {
    const { bad } = seededProposal(), { controller } = provider([bad, bad]); await controller.run(owner, id, 'failed')
    const fixture = read()
    delete fixture.controllerRuns!.failed.attempts[0].atomicDiagnostic
    const p = projectAtomicDiagnostics(fixture)
    expect(p.summary).toMatchObject({ atomicDecisionsRejected: 1, atomicCollateralOperations: 0, unknownDecisions: 1 })
    expect(p.roots[0]).toMatchObject({ coverage: 'unavailable', unknownCount: null })
  })
  it('malformed envelope and missing source do not fabricate collateral; proof coverage survives restart', async () => {
    say(); const { controller } = provider(['{"wrong":true}', (packet: any) => { const d = ask(packet); d.understanding.goal!.content.evidence = [{ sourceId: 'missing_source', quote: null }]; return d }])
    const run = await controller.run(owner, id, 'malformed'), p = projectAtomicDiagnostics(read())
    expect(run.status).toBe('needs_recovery'); expect(p.summary).toMatchObject({ atomicDecisionsRejected: 1, atomicCollateralOperations: 0, unknownDecisions: 1 })
    expect(p.roots[0].coverage).toBe('unavailable'); expect(p.roots[0].unknownCount).toBeNull()
    expect(run.attempts[1].atomicDiagnostic!.operations.find(op => op.kind === 'goal')).toMatchObject({ classification: 'own_error', error: { code: 'UNKNOWN_SOURCE' } })
    expect(Object.values(read().interactions)).toHaveLength(0); reopen(); expect(projectAtomicDiagnostics(read())).toEqual(p)
  })
  it('transport timeout/manual retry yields applied_after_correction without atomic rejection or recovered counters', async () => {
    say(); const first = provider([new Response('invalid API key must not export', { status: 401 })])
    await first.controller.run(owner, id, 'transport'); const second = provider([ask]); await second.controller.run(owner, id, 'retry', 'transport')
    expect(projectAtomicDiagnostics(read()).summary).toMatchObject({ atomicDecisionsRejected: 0, atomicRecoverySucceeded: 0, lastDecisionStatus: 'applied_after_correction' })
  })
  it('diagnostic annotations do not change actual correction or context supplied to model', async () => {
    const { bad } = seededProposal(), { controller, fetcher } = provider([bad, bad]); await controller.run(owner, id, 'failed')
    const original = read(), run = original.controllerRuns!.failed, correction = buildSemanticCorrection(original, run)
    const stripped = structuredClone(original)
    stripped.controllerRuns!.failed.attempts.forEach(a => { delete a.atomicDiagnostic })
    expect(buildSemanticCorrection(stripped, stripped.controllerRuns!.failed)).toEqual(correction)
    const secondPacket = JSON.parse(JSON.parse(String(fetcher.mock.calls[1][1].body)).messages[1].content)
    expect(JSON.stringify(secondPacket)).not.toContain('atomicDiagnostic'); expect(JSON.stringify(secondPacket)).not.toContain('atomic_collateral')
    expect(Object.keys(read().matrix.planItems)).toHaveLength(0)
  })
  it('DEV API, Markdown and full JSON share the same bounded projection and redact credentials', async () => {
    const { bad } = seededProposal(), { controller } = provider([bad, bad]); await controller.run(owner, id, 'failed')
    const snapshot = read(), p = projectAtomicDiagnostics(snapshot), exportData = buildLpmSessionExport(snapshot, gateway.events(owner, id), gateway.receipts(owner, id), { exportedAt: 'fixed', secrets: ['opaque-test-secret'] })
    expect(exportData.atomicDiagnostics).toEqual(p); expect(projectLpmDev(snapshot, gateway.events(owner, id)).atomicDiagnostics).toEqual(p)
    const markdown = renderLpmSessionMarkdown(exportData)
    expect(markdown).toContain(JSON.stringify(exportData.atomicDiagnostics, null, 2))
    expect(JSON.stringify(exportData)).not.toContain('offline-test-key'); expect(JSON.stringify(exportData)).not.toContain('messages'); expect(markdown).not.toContain('response_format')
    // Authenticate the same existing local report route; bootstrap establishes cookie only.
    const credential = createGuestCredential(), localOwner = authenticateGuest(credential), localId = newSessionId()
    gateway.createSession(localOwner, { engineVersion: ENGINE_VERSION, sessionId: localId, commandId: 'local_create', language: 'pl' })
    const api = createLpmDevApi({ gateway, controller, credential, origin: 'http://127.0.0.1:5173', config: { model: 'offline', apiKeySource: 'test', configured: true, conflictingKey: false, fixture: 'test' } })
    gateway.execute(localOwner, { engineVersion: ENGINE_VERSION, sessionId: localId, expectedRevision: 0, commandId: 'local_say', type: 'append_message', content: `Opaque ${credential}\nAuthorization: Bearer secret-bearer\nCookie: session=secret-cookie`, replyToInteractionId: null, score: null })
    const response = await api(new Request(`http://127.0.0.1:5173/api/lpm-dev/sessions/${localId}/report`, { headers: { cookie: `lpm_dev_owner=${credential}` } }))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.markdown).toBe(renderLpmSessionMarkdown(body.json)); expect(body.json.metadata.sessionId).toBe(localId)
    for (const secret of [credential, 'secret-bearer', 'secret-cookie', 'offline-test-key']) expect(JSON.stringify(body)).not.toContain(secret)
    const unauthenticated = await api(new Request(`http://127.0.0.1:5173/api/lpm-dev/sessions/${localId}/report`))
    expect(unauthenticated.status).toBe(401)
  })
})
