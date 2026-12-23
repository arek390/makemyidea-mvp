import { test, expect } from '@playwright/test';

test('Human UI continues after partial without a question and invalid auxiliary question metadata', async ({ page, baseURL }) => {
  await page.route('**/*', route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  await page.goto('/');
  const config = await (await page.request.get('/api/config')).json(), id = config.browserPilot.sessionId;
  expect(config.mode).toBe('mock'); expect(config.browserPilot.interaction).toBe('human');
  await page.getByRole('button', { name: 'Rozpocznij DEMO' }).click();
  const input = page.getByLabel('Twoja wiadomość');
  for (let n = 1; n <= 3; n++) {
    await expect(input).toBeEnabled(); await input.fill(`Swobodna wiadomość ${n}.`);
    const response = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/turns') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Wyślij', exact: true }).click(); expect((await response).status()).toBe(202);
    await expect(page.locator('.message.assistant')).toHaveCount(n);
    await expect(input).toBeEnabled();
    await page.reload(); await expect(page.locator('#sessions')).toHaveValue(id);
    await expect(input).toBeEnabled();
  }
  const view = await (await page.request.get(`/api/sessions/${id}`)).json();
  expect(view.evaluationReliability.reliableForE2E).toBe(false);
  expect(view.browserRun.status).toBe('active'); expect(view.continuation.canSend).toBe(true);
  expect(view.session.messages[1].text).not.toContain('?');
  expect(Object.values(view.session.phase2b.problems.admissions).every((a: any) => a.errors.some((e: { code: string }) => e.code === 'INVALID_QUESTION_DIAGNOSTIC'))).toBe(true);
});
