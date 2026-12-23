import { test, expect } from '@playwright/test'

for (const host of ['127.0.0.1', 'localhost']) {
  test(`DEV entry on ${host} opens LPM instead of the MakeMyIdea landing`, async ({ page, request }) => {
    const url = `http://${host}:5177/dev/engine2-lpm`
    const first = await request.get(url, { maxRedirects: 0 })
    expect(first.status()).toBe(307)
    expect(first.headers().location).toBe('http://127.0.0.1:5176/dev/engine2-lpm')
    const calls: string[] = []
    page.on('request', r => calls.push(r.url()))
    await page.goto(url)
    await expect(page).toHaveURL('http://127.0.0.1:5176/dev/engine2-lpm')
    await expect(page.getByRole('heading', { name: 'Rozmowa LPM', exact: true })).toBeVisible()
    expect(calls.some(u => /\/src\/App|\/api\/(engine2|problem_v2)/.test(u))).toBe(false)
    for (const path of ['/', '/engine_2', '/en']) {
      const response = await request.get(`http://${host}:5177${path}`, { maxRedirects: 0 })
      expect(response.status()).toBe(200)
      expect(response.headers().location).toBeUndefined()
    }
  })
}
