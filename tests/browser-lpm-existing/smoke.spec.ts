import { test, expect } from '@playwright/test'

// Read-only smoke against the existing live server; no session writes or paid LLM calls.
test('existing LPM server renders the developer UI without starting another server', async ({ page }) => {
  const writes: string[] = [], errors: string[] = []
  page.on('request', request => { if (request.method() === 'POST') writes.push(request.url()) })
  page.on('pageerror', error => errors.push(error.message))
  const response = await page.goto('/dev/engine2-lpm')
  expect(response?.ok()).toBe(true)
  await expect(page).toHaveURL(/\/dev\/engine2-lpm$/)
  await expect(page.getByRole('heading', { name: 'Rozmowa LPM', exact: true })).toBeVisible()
  await expect(page.getByLabel('Twoja wypowiedź')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Wyślij i analizuj', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Kontynuuj z LLM', exact: true })).toBeVisible()
  await expect(page.getByLabel('Zezwalam na wywołania OpenAI')).not.toBeChecked()
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})
