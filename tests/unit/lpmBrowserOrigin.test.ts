import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolveLpmBrowserEntry, lpmBrowserRequestPolicy } from '../fixtures/problemLpmBrowserOrigin'

const html = readFileSync('dev/lpm-ui/index.html', 'utf8'), ui = 'http://127.0.0.1:5175'
describe('existing-server browser fixture origin — no server or browser started', () => {
  it('replays the observed 5173 → 307 → 5175 HTML chain before binding fixture API and asset origin', async () => {
    const get = vi.fn(async (url: string) => url.startsWith('http://127.0.0.1:5173/')
      ? { status: 307, location: ui + '/dev/engine2-lpm', body: '' }
      : { status: 200, contentType: 'text/html', body: html })
    const entry = await resolveLpmBrowserEntry('http://127.0.0.1:5173', get)
    expect(entry).toEqual({ origin: ui, url: ui + '/dev/engine2-lpm', redirects: [{ from: 'http://127.0.0.1:5173/dev/engine2-lpm', to: ui + '/dev/engine2-lpm', status: 307 }] })
    expect(get.mock.calls.map(([url]) => url)).toEqual(['http://127.0.0.1:5173/dev/engine2-lpm', ui + '/dev/engine2-lpm'])
    for (const path of ['/main.tsx', '/@vite/client']) expect(lpmBrowserRequestPolicy(entry.origin, { url: ui + path, method: 'GET', resourceType: 'script' })).toBe('asset')
    expect(lpmBrowserRequestPolicy(entry.origin, { url: ui + '/api/lpm-dev/bootstrap', method: 'GET', resourceType: 'fetch' })).toBe('fixture_api')
  })
  it.each([5175, 5190])('supports a direct UI or configured redirect port %s, without hardcoding 5175', async port => {
    const origin = `http://127.0.0.1:${port}`
    const get = vi.fn(async () => ({ status: 200, contentType: 'text/html; charset=utf-8', body: html }))
    expect((await resolveLpmBrowserEntry(origin, get)).origin).toBe(origin); expect(get).toHaveBeenCalledTimes(1)
  })
  it.each(['https://example.com/dev/engine2-lpm', 'http://127.0.0.1:5175/api/lpm-dev/sessions/live', 'http://127.0.0.1:5175/', 'http://user:password@127.0.0.1:5175/dev/engine2-lpm'])('rejects unsafe/unexpected redirect %s before GET', async location => {
    const get = vi.fn(async () => ({ status: 307, location, body: '' }))
    await expect(resolveLpmBrowserEntry('http://127.0.0.1:5173', get)).rejects.toThrow('UNSAFE_LPM_TEST_ENTRY')
    expect(get).toHaveBeenCalledTimes(1)
  })
  it('fails on a redirect loop instead of hiding the failure with a larger timeout', async () => {
    const get = vi.fn(async () => ({ status: 307, location: '/dev/engine2-lpm', body: '' }))
    await expect(resolveLpmBrowserEntry(ui, get)).rejects.toThrow('LPM_TEST_REDIRECT_LOOP'); expect(get).toHaveBeenCalledTimes(1)
  })
  it.each([{ status: 404, contentType: 'text/html', body: html }, { status: 200, contentType: 'application/json', body: '{}' }])('rejects non-UI HTTP response', async response => {
    await expect(resolveLpmBrowserEntry(ui, async () => response)).rejects.toThrow('LPM_TEST_DOCUMENT_FAILED')
  })
  it('rejects main SPA HTML or stale/wrong entry instead of waiting for nonexistent LPM controls', async () => {
    await expect(resolveLpmBrowserEntry(ui, async () => ({ status: 200, contentType: 'text/html', body: '<div id="root"></div><script src="/src/main.tsx"></script>' }))).rejects.toThrow('WRONG_LPM_TEST_UI')
  })
  it.each([
    ['http://api.openai.com/v1/chat/completions', 'POST', 'fetch'],
    ['http://127.0.0.1:5173/api/lpm-dev/sessions/live/run', 'POST', 'fetch'],
    [ui + '/api/coach', 'POST', 'fetch'],
    [ui + '/api/engine_2', 'GET', 'fetch'],
    [ui + '/api', 'GET', 'fetch'],
    [ui + '/main.tsx', 'POST', 'fetch'],
    [ui + '/', 'GET', 'document'],
  ])('blocks forwarding %s %s', (url, method, resourceType) => {
    expect(lpmBrowserRequestPolicy(ui, { url, method, resourceType })).toBe('block')
  })
  it.each(['GET', 'POST'])('handles LPM %s only inside the private fixture API', method => {
    expect(lpmBrowserRequestPolicy(ui, { url: ui + '/api/lpm-dev/sessions/lpm_fixture/run', method, resourceType: 'fetch' })).toBe('fixture_api')
  })
})
