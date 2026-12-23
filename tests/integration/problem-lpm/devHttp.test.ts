import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authenticateGuest, createGuestCredential } from '../../../src/lib/server/problem-lpm/auth'
import { SqliteLpmRepository } from '../../../src/lib/server/problem-lpm/sqliteRepository'
import { LpmCommandGateway, newSessionId } from '../../../src/lib/server/problem-lpm/gateway'
import { HistoricalLpmTestController as LpmStrategyController } from '../../fixtures/problemLpmHistoricalController'
import { OpenAIControllerProvider } from '../../../src/lib/server/problem-lpm/controllerProvider'
import { createLpmDevApi, LPM_DEV_API } from '../../../src/lib/server/problem-lpm/devHttp'
import type { LpmDevView } from '../../../src/lib/server/problem-lpm/devProjection'
import { projectLpmDev } from '../../../src/lib/server/problem-lpm/devProjection'
import { create, claim, thread, question, strategy, quote, local, planItem, update, ref } from '../../fixtures/problemLpm'

const origin = 'http://127.0.0.1:5175', config = { model: 'gpt-4.1-mini', apiKeySource: 'process', configured: true, conflictingKey: false, fixture: 'FIXTURE' }
const secret = 'test-only-api-key-do-not-return'
describe('local HTTP adapter + real Controller, Gateway, SQLite (provider HTTP stubbed)', () => {
  let dir: string, repo: SqliteLpmRepository, api: ReturnType<typeof createLpmDevApi>, cookie: string, csrf: string, id: string, view: LpmDevView, seq: number
  let responder: (body: Record<string, any>) => Response, fetcher: ReturnType<typeof vi.fn>
  function attach() {
    const gateway = new LpmCommandGateway(repo), provider = new OpenAIControllerProvider({ apiKey: secret, fetcher: fetcher as typeof fetch })
    api = createLpmDevApi({ gateway, controller: new LpmStrategyController(gateway, provider), credential: cookie.slice(14), origin, config })
  }
  const send = async (path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await api(new Request(origin + LPM_DEV_API + path, { method: body ? 'POST' : 'GET', headers: { cookie, ...(body ? { Origin: origin, 'Content-Type': 'application/json', 'X-Lpm-Csrf': csrf } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) }))
    const data = await response.json(); if (data.view) view = data.view
    return { response, data }
  }
  const command = (body: object) => send(`/sessions/${id}/commands`, { engineVersion: 'problem-lpm-v1', sessionId: id, expectedRevision: view.matrix.matrixRevision, commandId: 'cmd' + ++seq, ...body })
  const run = (resumeOf: string | null = null, commandId = 'run' + ++seq) => send(`/sessions/${id}/run`, { commandId, expectedRevision: view.matrix.matrixRevision, resumeOf })
  function normal(c: any) {
    const source = c.latestMessage
    return { operations: [create('claim', 'h', claim(quote(source.id, source.content))), create('thread', 't', thread()),
      create('planItem', 'p', { ...planItem('unused'), basis: [local('claim', 'h')] }),
      create('interaction', 'q', { ...question('t'), tests: [local('claim', 'h')] }), create('strategy', 's', strategy())], expectation: { kind: 'interaction', opIds: ['q'] } }
  }
  const providerResponse = (decision: unknown) => new Response(JSON.stringify({ model: 'gpt-4.1-mini-2025-04-14', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(decision) } }], usage: { prompt_tokens: 500, completion_tokens: 300, prompt_tokens_details: { cached_tokens: 0 } } }))
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'lpm-http-')); repo = new SqliteLpmRepository(join(dir, 'db.sqlite')); cookie = 'lpm_dev_owner=' + createGuestCredential(); seq = 0; id = newSessionId()
    responder = body => providerResponse(normal(JSON.parse(body.messages[1].content)))
    fetcher = vi.fn(async (_url, options) => responder(JSON.parse(options.body)))
    attach(); const bootstrap = await send('/bootstrap'); csrf = bootstrap.data.csrf
    const created = await send('/sessions', { sessionId: id, commandId: 'create', language: 'pl' }); expect(created.response.status).toBe(200)
  })
  afterEach(() => { repo.close(); rmSync(dir, { recursive: true, force: true }) })
  it('creates, sends literal source, receives real backend projection and links a reply to the accepted question', async () => {
    await command({ type: 'append_message', content: '  Chcę pomiaru. 🙂\n', replyToInteractionId: null, score: null })
    expect((await run()).response.status).toBe(200)
    expect(view.runs[0].status).toBe('complete'); expect(view.questionsTotal).toBe(1)
    expect(view.runs[0].attempts[0]).toMatchObject({ proposed: 5, accepted: 5, questionsApplied: 1, actualModel: 'gpt-4.1-mini-2025-04-14' })
    expect(view.runs[0].attempts[0].changes.map(x => x.kind)).toEqual(['thread', 'planItem'])
    const q = view.interactions[0]
    await command({ type: 'append_message', content: 'nie', replyToInteractionId: q.id, score: null })
    expect(view.interactions[0].answers[0].content).toBe('nie'); expect(view.sources[0].content).toBe('  Chcę pomiaru. 🙂\n')
    expect(view.questionsUnanswered).toBe(0)
  })
  it('review, user edit and anchored importance use user commands and preserve originals', async () => {
    await command({ type: 'append_message', content: 'Pomiar siły', replyToInteractionId: null, score: null }); await run()
    const h = Object.values(view.matrix.claims)[0], p = Object.values(view.matrix.planItems)[0]
    await command({ type: 'review', target: ref('claim', h.id), expectedEntityRevision: h.revision, decision: 'accepted' })
    responder = body => {
      const c = JSON.parse(body.messages[1].content)
      return providerResponse({ operations: [update('strategy', c.matrix.strategy.id, c.matrix.strategy.revision, { ...strategy(), mode: 'CONFIRM' }), create('interaction', 'scale', { ...question('t'), thread: ref('thread', Object.keys(c.matrix.threads)[0]), text: 'Jak ważny jest ten kierunek?', confirmation: { planItem: ref('planItem', p.id), anchor1: 'Może poczekać', anchor10: 'Kluczowe dla celu' } })], expectation: { kind: 'interaction', opIds: ['scale'] } })
    }
    await run(); const scale = view.interactions.find(q => q.data.confirmation)!
    await command({ type: 'append_message', content: '1', replyToInteractionId: scale.id, score: 1 })
    expect(view.sources.at(-1)).toMatchObject({ score: 1, replyToInteractionId: scale.id }); expect(view.matrix.planItems[p.id].data.importance).toBeNull()
    const edited = view.matrix.claims[h.id]
    await command({ type: 'edit_review', target: ref('claim', h.id), expectedEntityRevision: edited.revision, content: 'Mój poprawiony opis' })
    expect(view.matrix.claims[h.id]).toMatchObject({ review: 'accepted', data: { statement: 'Mój poprawiony opis' } })
    expect(view.sources[0].content).toBe('Pomiar siły')
    await command({ type: 'confirm_direction', planItemId: p.id, content: 'To może poczekać.' })
    expect(view.sources.at(-1)?.aboutPlanItemId).toBe(p.id)
  })
  it('HTTP 401 stays transport recovery; no API key or provider error body reaches the browser', async () => {
    responder = () => new Response(JSON.stringify({ error: { message: 'Incorrect API key: ' + secret } }), { status: 401 })
    await command({ type: 'append_message', content: 'Cel', replyToInteractionId: null, score: null }); await run(null, 'bad-key')
    expect(view.runs[0]).toMatchObject({ error: 'HTTP_401', failureClass: 'transport', status: 'needs_recovery', canResume: true })
    expect(view.runs[0].attempts[0].costUsd).toBeNull(); expect(fetcher).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(view)).not.toContain(secret); expect(JSON.stringify(view)).not.toContain('Authorization'); expect(JSON.stringify(view)).not.toContain('INVALID_SCHEMA')
    responder = body => providerResponse(normal(JSON.parse(body.messages[1].content)))
    await run('bad-key', 'retry-key'); expect(view.runs.at(-1)?.status).toBe('complete')
    expect(view.sources).toHaveLength(1)
  })
  it('rejects an interpretation through user review without deleting the source or calling the model', async () => {
    await command({ type: 'append_message', content: 'Oryginalny opis', replyToInteractionId: null, score: null }); await run()
    const h = Object.values(view.matrix.claims)[0]
    const rejected = await command({ type: 'review', target: ref('claim', h.id), expectedEntityRevision: h.revision, decision: 'rejected' })
    expect(rejected.response.status).toBe(200); expect(view.matrix.claims[h.id].review).toBe('rejected')
    expect(view.sources[0].content).toBe('Oryginalny opis'); expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('reloads real storage and retries an identical command/run without duplicate source, question or provider call', async () => {
    const payload = { engineVersion: 'problem-lpm-v1', sessionId: id, expectedRevision: view.matrix.matrixRevision, commandId: 'message', type: 'append_message', content: 'Cel', replyToInteractionId: null, score: null }
    await send(`/sessions/${id}/commands`, payload); await run(null, 'one')
    const snapshot = view
    repo.close(); repo = new SqliteLpmRepository(join(dir, 'db.sqlite')); attach(); csrf = (await send('/bootstrap')).data.csrf
    await send(`/sessions/${id}`); expect(view).toEqual(snapshot)
    await send(`/sessions/${id}/commands`, payload); await run(null, 'one')
    expect(view.sources).toHaveLength(1); expect(view.questionsTotal).toBe(1); expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('reports exact rejected operation codes and retained successful changes', async () => {
    responder = body => {
      const c = JSON.parse(body.messages[1].content)
      return providerResponse({ operations: c.correction ? [create('interaction', 'q', { ...question('unused'), thread: ref('thread', 'missing') })] : [create('strategy', 's', strategy()), create('interaction', 'q', { ...question('unused'), thread: ref('thread', 'missing') })], expectation: { kind: 'interaction', opIds: ['q'] } })
    }
    await command({ type: 'append_message', content: 'Cel', replyToInteractionId: null, score: null }); await run()
    expect(view.runs[0].status).toBe('needs_recovery'); expect(view.runs[0].attempts).toHaveLength(2)
    expect(view.runs[0].attempts[0].operations).toContainEqual(expect.objectContaining({ opId: 'q', status: 'rejected', code: 'UNKNOWN_REFERENCE' }))
    expect(view.matrix.strategy?.data.mode).toBe('ASK'); expect(view.questionsTotal).toBe(0)
  })
  it('denies wrong origin, CSRF, cookie and client-supplied semantic decisions before any provider call', async () => {
    expect((await send(`/sessions/${id}`, undefined, { cookie: '' })).response.status).toBe(401)
    expect((await send('/bootstrap', undefined, { Origin: 'https://evil.test' })).response.status).toBe(403)
    expect((await send('/sessions', { sessionId: id, commandId: 'x', language: 'pl' }, { 'X-Lpm-Csrf': 'wrong' })).response.status).toBe(403)
    expect((await command({ type: 'applyDecision', batch: {} })).response.status).toBe(400)
    expect((await send(`/sessions/${id}/commands`, { sessionId: 'other', type: 'append_message' })).data.error).toBe('SESSION_MISMATCH')
    expect(fetcher).not.toHaveBeenCalled()
    expect((await send('/bootstrap')).response.headers.get('Set-Cookie')).toContain('HttpOnly; SameSite=Strict')
  })
  it('does not show future diagnostics when a commit occurs between snapshot and event reads', async () => {
    await command({ type: 'append_message', content: 'Cel', replyToInteractionId: null, score: null })
    let entered!: () => void, release!: () => void
    const ready = new Promise<void>(r => { entered = r }), gate = new Promise<void>(r => { release = r })
    fetcher.mockImplementationOnce(async (_url, options) => { entered(); await gate; return responder(JSON.parse(options.body)) })
    const running = run(); await ready
    const principal = authenticateGuest(cookie.slice(14)), before = repo.read(principal, id)
    release(); await running
    const projection = projectLpmDev(before, repo.events(principal, id))
    expect(projection.runs[0].attempts[0]).toMatchObject({ accepted: 0, questionsApplied: 0, changes: [] })
    expect(view.questionsTotal).toBe(1)
  })
  it('exports a fresh complete session from SQLite, chronological user decisions and strategies, without writes or LLM calls', async () => {
    await command({ type: 'append_message', content: 'Pierwszy opis problemu', replyToInteractionId: null, score: null }); await run()
    const h = Object.values(view.matrix.claims)[0], t = Object.values(view.matrix.threads)[0], q = view.interactions[0]
    await command({ type: 'review', target: ref('claim', h.id), expectedEntityRevision: h.revision, decision: 'accepted' })
    await command({ type: 'append_message', content: 'Odpowiedź na pomiar', replyToInteractionId: q.id, score: null })
    responder = body => {
      const c = JSON.parse(body.messages[1].content)
      return providerResponse({ operations: [
        update('thread', t.id, c.matrix.threads[t.id].revision, { status: 'closed', outcome: 'Zapisany wynik eksploracji' }, 'close'),
        update('strategy', c.matrix.strategy.id, c.matrix.strategy.revision, { ...strategy(), mode: 'PROPOSE' }, 'propose'),
        create('interaction', 'notice', { ...question('unused'), kind: 'notice', thread: null, text: 'Przedstawiam kierunek.' }),
      ], expectation: { kind: 'interaction', opIds: ['notice'] } })
    }
    await run()
    const principal = authenticateGuest(cookie.slice(14))
    const before = { session: repo.read(principal, id), events: repo.events(principal, id), receipts: repo.receipts(principal, id) }
    const calls = fetcher.mock.calls.length
    const result = await send(`/sessions/${id}/report`)
    expect(result.response.status).toBe(200); expect(result.response.headers.get('cache-control')).toBe('no-store')
    const md = result.data.markdown as string
    expect(result.data.sessionId).toBe(id)
    for (const value of [id, 'problem-lpm-v1', 'Pierwszy opis problemu', q.data.text, q.id, h.id, t.id,
      'Odpowiedź na pomiar', '"review": "accepted"', 'Zapisany wynik eksploracji', '"closed"', '"planItems"',
      '"ASK"', '"PROPOSE"', 'gpt-4.1-mini-2025-04-14', '"finishReason": "stop"', '"input": 500',
      'Operation ledger', '"costUsd":', '"elapsedMs":', '"assessmentCheck": "NOT_REQUESTED"']) expect(md).toContain(value)
    // Chronology is independent of the current-state summary at the top of the report.
    const history = md.split('## Pełna chronologiczna historia')[1].split('## Operation ledger')[0]
    expect(history.indexOf('Pierwszy opis problemu')).toBeLessThan(history.indexOf(q.data.text))
    expect(history.indexOf(q.data.text)).toBeLessThan(history.indexOf('Odpowiedź na pomiar'))
    expect(history).toContain('"replyToInteractionId": "' + q.id + '"')
    expect(md).not.toContain(secret); expect(md).not.toContain(cookie.slice(14)); expect(md).not.toContain(csrf)
    expect(md).not.toContain('"request":'); expect(md).not.toContain('"messages":')
    expect(fetcher).toHaveBeenCalledTimes(calls)
    expect({ session: repo.read(principal, id), events: repo.events(principal, id), receipts: repo.receipts(principal, id) }).toEqual(before)
  })
  it('exports all transport/retry diagnostics, unknown costs and rejected operation reasons', async () => {
    responder = () => new Response('Unauthorized provider body ' + secret, { status: 401 })
    await command({ type: 'append_message', content: 'Cel eksportu', replyToInteractionId: null, score: null }); await run(null, 'failed-auth')
    let md = (await send(`/sessions/${id}/report`)).data.markdown as string
    for (const value of ['HTTP_401', '"failureClass": "transport"', 'needs_recovery', '"costUsd": null', '"resumeOf": null']) expect(md).toContain(value)
    expect(md).not.toContain('Unauthorized provider body'); expect(md).not.toContain(secret)
    responder = body => {
      const c = JSON.parse(body.messages[1].content)
      return providerResponse({ operations: [...(c.matrix.strategy ? [] : [create('strategy', 's', strategy())]),
        create('interaction', 'q', { ...question('unused'), thread: ref('thread', 'nonexistent-thread') })], expectation: { kind: 'interaction', opIds: ['q'] } })
    }
    await run('failed-auth', 'retry-export')
    md = (await send(`/sessions/${id}/report`)).data.markdown
    for (const value of ['"resumeOf": "failed-auth"', 'UNKNOWN_REFERENCE', 'nonexistent-thread', '"status": "rejected"', '"status": "applied"', '"number": 2']) expect(md).toContain(value)
    expect(fetcher).toHaveBeenCalledTimes(3)
  })
  it('protects export with cookie, same-origin and repository ownership checks', async () => {
    expect((await send(`/sessions/${id}/report`, undefined, { cookie: '' })).response.status).toBe(401)
    expect((await send(`/sessions/${id}/report`, undefined, { Origin: 'https://evil.test' })).response.status).toBe(403)
    const other = authenticateGuest(createGuestCredential()), otherId = newSessionId()
    new LpmCommandGateway(repo).createSession(other, { engineVersion: 'problem-lpm-v1', sessionId: otherId, commandId: 'other', language: 'pl' })
    const denied = await send(`/sessions/${otherId}/report`)
    expect(denied.data.error).toBe('SESSION_NOT_ACCESSIBLE'); expect(denied.data.markdown).toBeUndefined()
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('redacts active local credentials in user text without changing the original SQLite source', async () => {
    const original = `Fragment logu: ${cookie.slice(14)} oraz ${csrf}`
    await command({ type: 'append_message', content: original, replyToInteractionId: null, score: null })
    const md = (await send(`/sessions/${id}/report`)).data.markdown as string
    expect(md).not.toContain(cookie.slice(14)); expect(md).not.toContain(csrf)
    expect(md).toContain('[USUNIĘTO SEKRET]')
    await send(`/sessions/${id}`)
    expect(view.sources[0].content).toBe(original); expect(fetcher).not.toHaveBeenCalled()
  })
})
