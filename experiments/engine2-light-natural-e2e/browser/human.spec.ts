import { test, expect } from '@playwright/test';

test('Human Chat: arbitrary messages, both real choices, ninth-message continuation and reload through the real UI/backend', async ({ page, baseURL }) => {
  test.setTimeout(60000);
  await page.route('**/*', route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Rozpocznij DEMO' })).toBeVisible();
  const config = await (await page.request.get('/api/config')).json();
  expect(config.mode).toBe('mock'); expect(config.browserPilot.interaction).toBe('human');
  const id = config.browserPilot.sessionId;
  const input = page.getByLabel('Twoja wiadomość'), sendButton = page.getByRole('button', { name: 'Wyślij', exact: true });
  await expect(input).toBeDisabled();
  await page.getByRole('button', { name: 'Rozpocznij DEMO' }).click();
  let assistants = 0;
  const send = async (text: string) => {
    await expect(input).toBeEnabled(); await input.fill(text);
    const response = page.waitForResponse(r => new URL(r.url()).pathname === `/api/sessions/${id}/turns` && r.request().method() === 'POST');
    await sendButton.click(); expect((await response).status()).toBe(202);
    await expect(page.locator('.message.assistant')).toHaveCount(++assistants);
    await expect(page.locator('.message.user').last()).toHaveText(`Ty${text}`);
  };
  const choose = async (explore: boolean) => {
    await expect(input).toBeDisabled();
    const keep = page.getByRole('button', { name: 'Kontynuuj obecny temat' });
    const alternative = page.getByRole('button', { name: /^Zbadaj / });
    await expect(keep).toBeEnabled(); await expect(alternative).toBeEnabled();
    const response = page.waitForResponse(r => new URL(r.url()).pathname === `/api/sessions/${id}/perspective-choices` && r.request().method() === 'POST');
    await (explore ? alternative : keep).click(); expect((await response).status()).toBe(202);
    await expect(page.locator('.message.assistant')).toHaveCount(++assistants);
    await expect(input).toBeEnabled();
  };
  for (let n = 1; n <= 4; n++) await send(`Chcę poprawić pakowanie. Swobodne ustalenie ${n}.`);
  await choose(true); // Opposite of the old forced first choice.
  for (let n = 5; n <= 7; n++) await send(`Mam dodatkowe ograniczenie ${n}.`);
  await choose(false); // Opposite of the old forced second choice.
  for (let n = 8; n <= 9; n++) await send(`Mogę wykonać obserwację ${n}.`);
  await expect(input).toBeEnabled(); await expect(sendButton).toBeEnabled();
  await expect(page.locator('#pilot-status')).toContainText('Rozmowa aktywna');
  await expect(page.locator('#pilot-status')).not.toContainText('SCENARIO_COMPLETE');
  await page.reload();
  await expect(page.locator('#sessions')).toHaveValue(id);
  await expect(page.locator('.message.assistant')).toHaveCount(11);
  await expect(input).toBeEnabled();
  await send('Dziesiąta wiadomość nadal należy do tej samej rozmowy.');
  await expect(page.locator('#pilot-status')).toContainText('TURN_LIMIT');
  await expect(input).toBeDisabled();
  const diagnostics = await (await page.request.get(`/api/sessions/${id}/diagnostics`)).json();
  expect(diagnostics.session.messages.filter((m: { role: string }) => m.role === 'user')).toHaveLength(10);
  expect(diagnostics.session.phase2b.perspectives.decisions.map((d: { choice: string }) => d.choice)).toEqual(['explore', 'continue']);
  expect(diagnostics.calls).toHaveLength(22);
  expect(diagnostics.calls.every((c: { mode: string }) => c.mode === 'mock')).toBe(true);
});
