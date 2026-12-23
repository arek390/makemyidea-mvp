import { test as base, expect } from '@playwright/test'
import { historyHarness, type HistoryHarness } from '../fixtures/problemLpmHistory'
import { resolveLpmBrowserEntry, lpmBrowserRequestPolicy } from '../fixtures/problemLpmBrowserOrigin'
import { createLpmDevApi } from '../../src/lib/server/problem-lpm/devHttp'

type Fixture = { history: { h: HistoryHarness; open: () => Promise<void> } }

/** A fresh Playwright context, private credential/database/provider per test.
 * Resolve the entry's actual origin BEFORE installing routes or creating API. */
export const test = base.extend<Fixture>({
  history: async ({ page, request, baseURL }, use, testInfo) => {
    const entry = await resolveLpmBrowserEntry(baseURL!, async url => {
      const response = await request.get(url, { maxRedirects: 0, failOnStatusCode: false })
      return { status: response.status(), location: response.headers().location, contentType: response.headers()['content-type'], body: await response.text() }
    })
    await testInfo.attach('resolved-lpm-entry', { body: JSON.stringify(entry, null, 2), contentType: 'application/json' })
    const h = historyHarness(), pageErrors: string[] = [], failedAssets: string[] = [], apiCalls: { method: string; path: string; status: number }[] = [], blocked: string[] = []
    const api = createLpmDevApi({ gateway: h.gateway, controller: h.controller(), credential: h.credential, origin: entry.origin,
      config: { model: 'gpt-4.1-mini', apiKeySource: 'offline browser fixture', configured: true, conflictingKey: false, fixture: '' } })
    page.on('pageerror', error => pageErrors.push(error.message))
    page.on('requestfailed', r => { if (lpmBrowserRequestPolicy(entry.origin, { url: r.url(), method: r.method(), resourceType: r.resourceType() }) === 'asset') failedAssets.push(`${r.url()}: ${r.failure()?.errorText}`) })
    try {
      // Only test-owned state; a fresh context has no user browser storage.
      await page.addInitScript(({ id, origin }) => { if (location.origin === origin) localStorage.setItem('lpm-dev-session', id) }, { id: h.id, origin: entry.origin })
      await page.route('**/*', async route => {
        const r = route.request(), policy = lpmBrowserRequestPolicy(entry.origin, { url: r.url(), method: r.method(), resourceType: r.resourceType() })
        if (policy === 'block') { blocked.push(`${r.method()} ${new URL(r.url()).origin}${new URL(r.url()).pathname}`); return route.abort('blockedbyclient') }
        if (policy === 'asset') return route.continue()
        const response = await api(new Request(r.url(), { method: r.method(), headers: await r.allHeaders(), ...(r.method() === 'POST' ? { body: r.postData() || '' } : {}) }))
        apiCalls.push({ method: r.method(), path: new URL(r.url()).pathname, status: response.status })
        return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
      })
      await use({ h, open: async () => {
        const bootstrap = page.waitForResponse(r => r.url() === entry.origin + '/api/lpm-dev/bootstrap')
        const snapshot = page.waitForResponse(r => r.url() === `${entry.origin}/api/lpm-dev/sessions/${h.id}`)
        const [response, bootResponse, sessionResponse] = await Promise.all([page.goto(entry.url), bootstrap, snapshot])
        expect(response?.ok(), 'LPM document').toBe(true)
        expect(bootResponse.status(), 'fixture bootstrap on resolved origin').toBe(200)
        expect(sessionResponse.status(), 'private fixture session read').toBe(200)
        await expect(page).toHaveURL(entry.url)
        await expect(page.getByRole('heading', { name: 'Rozmowa LPM', exact: true })).toBeVisible()
        await expect(page.getByLabel('ID sesji', { exact: true })).toHaveValue(h.id)
        await expect(page.getByLabel('Zezwalam na wywołania OpenAI')).toBeEnabled()
        expect(h.requests).toHaveLength(0)
      } })
      expect(pageErrors, 'React runtime errors').toEqual([])
      expect(failedAssets, 'UI assets failed to load').toEqual([])
      expect(apiCalls.filter(call => call.status !== 200), 'fixture API failures').toEqual([])
    } finally {
      // Diagnostics omit headers, CSRF and credentials, even on a failed test.
      await testInfo.attach('offline-lpm-fixture', { body: JSON.stringify({ entry, apiCalls, blocked, pageErrors, failedAssets, modelCalls: h.requests.length }, null, 2), contentType: 'application/json' })
      try { await page.unrouteAll({ behavior: 'wait' }) } finally { h.dispose() }
    }
  },
})
export { expect }
