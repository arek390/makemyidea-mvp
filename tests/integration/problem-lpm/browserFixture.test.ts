import { afterEach, describe, expect, it } from 'vitest'
import { historyHarness, orderedProposal, type HistoryHarness } from '../../fixtures/problemLpmHistory'
import { resolveLpmBrowserEntry, lpmBrowserRequestPolicy } from '../../fixtures/problemLpmBrowserOrigin'
import { createLpmDevApi } from '../../../src/lib/server/problem-lpm/devHttp'

describe('B5 private browser fixture API on resolved origin; real Gateway/Controller/SQLite, no socket or paid API', () => {
  const fixtures: HistoryHarness[] = []
  const harness = () => { const h = historyHarness(); fixtures.push(h); return h }
  afterEach(() => { for (const h of fixtures.splice(0)) h.dispose() })
  const apiFor = (h: HistoryHarness, origin: string) => createLpmDevApi({ gateway: h.gateway, controller: h.controller(), credential: h.credential, origin,
    config: { model: 'gpt-4.1-mini', apiKeySource: 'offline browser fixture', configured: true, conflictingKey: false, fixture: '' } })

  it('bootstrap/cookie/CSRF/session/save/analyze work on 5175 after resolving 5173 redirect, with one controlled model call', async () => {
    const origin = (await resolveLpmBrowserEntry('http://127.0.0.1:5173', async url => url.includes(':5173/')
      ? { status: 307, location: 'http://127.0.0.1:5175/dev/engine2-lpm', body: '' }
      : { status: 200, contentType: 'text/html', body: '<title>LPM — lokalne testy rozmowy</title><div id="root"></div><script src="/main.tsx"></script>' })).origin
    const h = harness(), api = apiFor(h, origin), bootstrap = await api(new Request(origin + '/api/lpm-dev/bootstrap'))
    expect(bootstrap.status).toBe(200)
    const csrf = (await bootstrap.json()).csrf, cookie = bootstrap.headers.get('set-cookie')!.split(';')[0]
    const read = await api(new Request(`${origin}/api/lpm-dev/sessions/${h.id}`, { headers: { Cookie: cookie } }))
    expect(read.status).toBe(200); expect((await read.json()).view.matrix.sessionId).toBe(h.id)
    const post = async (path: string, body: unknown) => {
      const url = `${origin}/api/lpm-dev/sessions/${h.id}/${path}`
      expect(lpmBrowserRequestPolicy(origin, { url, method: 'POST', resourceType: 'fetch' })).toBe('fixture_api')
      const response = await api(new Request(url, { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'X-Lpm-Csrf': csrf, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))
      expect(response.status).toBe(200); return response.json()
    }
    const body = { ...h.envelope('saved'), type: 'append_message', content: 'Fixture, nie dane użytkownika', replyToInteractionId: null, score: null }
    await post('commands', body); expect(h.requests).toHaveLength(0)
    h.steps.push(orderedProposal)
    const view = (await post('run', { commandId: 'analysis', expectedRevision: h.read().matrix.matrixRevision, resumeOf: null })).view
    expect(view.acceptedHistory.results[0].orderedItems.map((i: any) => i.content.target)).toEqual(['Kierunek B — oryginał', 'Kierunek A — oryginał'])
    expect(h.requests).toHaveLength(1); expect(Object.keys(h.read().sources)).toHaveLength(1)
    await post('commands', body) // lost-save-response retry through the same private API
    await post('run', { commandId: 'analysis', expectedRevision: 1, resumeOf: null })
    expect(h.requests).toHaveLength(1); expect(Object.keys(h.read().sources)).toHaveLength(1)
  })
  it('each test owns another credential, database and session; no shared browser or user data', async () => {
    const first = harness(), second = harness(), origin = 'http://127.0.0.1:5175'
    expect(first.id).not.toBe(second.id); expect(first.file).not.toBe(second.file); expect(first.credential).not.toBe(second.credential)
    first.say('Pierwsza izolowana sesja')
    expect(second.read().sources).toEqual({}); expect(second.requests).toEqual([])
    const api = apiFor(second, origin)
    expect((await api(new Request(`${origin}/api/lpm-dev/sessions/${first.id}`, { headers: { Cookie: `lpm_dev_owner=${first.credential}` } }))).status).toBe(401)
    const wrongSession = await api(new Request(`${origin}/api/lpm-dev/sessions/${first.id}`, { headers: { Cookie: `lpm_dev_owner=${second.credential}` } }))
    expect(wrongSession.status).toBe(400); expect((await wrongSession.json()).error).toBe('SESSION_NOT_ACCESSIBLE')
  })
})
