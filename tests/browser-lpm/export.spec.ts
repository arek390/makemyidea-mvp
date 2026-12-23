import { test, expect } from '@playwright/test'

test('copy loads backend Markdown; clipboard denial shows error and permits file download', async ({ page }) => {
  // Exercise the real UI and HTTP/SQLite backend; deterministically control the browser permission outcome.
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    writeText: async (text: string) => {
      if (sessionStorage.getItem('test-deny-clipboard')) throw new DOMException('Denied', 'NotAllowedError')
      sessionStorage.setItem('test-copied-report', text)
    },
  } }))
  await page.goto('/dev/engine2-lpm')
  await page.getByRole('button', { name: 'Nowa sesja', exact: true }).click()
  await page.getByLabel('Zezwalam na wywołania OpenAI').check()
  await page.getByLabel('Twoja wypowiedź').fill('Historia do eksportu sesji.')
  await page.getByRole('button', { name: 'Wyślij i analizuj', exact: true }).click()
  await expect(page.locator('.history')).toContainText('Historia do eksportu')
  await expect(page.locator('.history')).toContainText('Jak ważny jest kierunek testowy?')
  const writes: string[] = []
  page.on('request', request => { if (request.method() !== 'GET') writes.push(request.url()) })
  const fetched = page.waitForResponse(response => response.url().endsWith('/report'))
  await page.getByRole('button', { name: 'Kopiuj sesję', exact: true }).click()
  const backend = await (await fetched).json()
  await expect(page.getByRole('status')).toHaveText('Skopiowano sesję')
  expect(await page.evaluate(() => sessionStorage.getItem('test-copied-report'))).toBe(backend.markdown)
  expect(backend.markdown).toContain('Historia do eksportu sesji.')
  await page.evaluate(() => sessionStorage.setItem('test-deny-clipboard', '1'))
  await page.getByRole('button', { name: 'Kopiuj sesję', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Nie udało się skopiować sesji')
  await expect(page.getByText('Skopiowano sesję', { exact: true })).toHaveCount(0)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Pobierz raport .md', exact: false }).click()
  expect((await download).suggestedFilename()).toBe(backend.sessionId + '.md')
  expect(writes).toEqual([])
})
