import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs/promises';

const diagnostics = new WeakMap<Page, unknown[]>();
test.beforeEach(async ({ page }) => {
  const events: unknown[] = []; diagnostics.set(page, events);
  page.on('pageerror', error => events.push({ type: 'pageerror', message: error.message }));
  page.on('console', message => { if (message.type() === 'error') events.push({ type: 'console', message: message.text() }); });
  page.on('requestfailed', request => events.push({ type: 'requestfailed', url: request.url(), error: request.failure() }));
  page.on('response', response => {
    if (new URL(response.url()).pathname.startsWith('/api/')) events.push({
      type: 'response', method: response.request().method(), url: response.url(), status: response.status(),
    });
  });
});
test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus) return;
  const events = diagnostics.get(page) ?? [];
  try {
    const id = await page.locator('#sessions').inputValue();
    if (/^light_[a-f0-9]{64}$/.test(id)) {
      const response = await page.request.get(`/api/sessions/${id}/diagnostics`);
      events.push({ type: 'backend-diagnostics', status: response.status(), body: await response.json() });
    }
    events.push({ type: 'ui', notice: await page.locator('#notice').textContent(),
      failure: await page.locator('#failure').textContent(), draft: await page.locator('#message').inputValue() });
  } catch (error) { events.push({ type: 'diagnostics-error', message: String(error) }); }
  await testInfo.attach('chat-diagnostics', { body: JSON.stringify(events, null, 2), contentType: 'application/json' });
});

async function openFreshChat(page: Page) {
  await page.goto('/');
  // Existing options belong to other tests: they do not mean startup is complete.
  // newSession sets this notice only after loadSession and the final sessionList.
  await expect(page.locator('#notice')).toHaveText('Nowa sesja. Poprzednie rozmowy pozostają zapisane.');
  await expect(page.getByText('DEMO · bez API')).toBeVisible();
  await expect(page.locator('#sessions')).toHaveValue(/^light_[a-f0-9]{64}$/);
  await expect(page.locator('.message')).toHaveCount(0);
  await expect(page.getByLabel('Twoja wiadomość')).toBeEnabled();
}

async function reloadChat(page: Page, id: string) {
  const history = await page.locator('.message').allTextContents();
  await page.reload();
  await expect(page.locator('#sessions')).toHaveValue(id);
  await expect(page.locator('.message')).toHaveText(history);
  await expect(page.getByLabel('Twoja wiadomość')).toBeEnabled();
}

async function submitAndWait(page: Page, id: string, endpoint: 'turns' | 'perspective-choices', action: () => Promise<unknown>, count: number) {
  expect(id).toMatch(/^light_[a-f0-9]{64}$/);
  await expect(page.locator('#sessions')).toHaveValue(id);
  const pathname = `/api/sessions/${id}/${endpoint}`;
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === pathname && r.request().method() === 'POST'),
    action(),
  ]);
  const accepted = await response.json();
  expect(response.status(), JSON.stringify(accepted)).toBe(202);
  await expect.poll(async () => {
    const stateResponse = await page.request.get(`/api/sessions/${id}`);
    const view = await stateResponse.json();
    expect(stateResponse.status(), JSON.stringify(view)).toBe(200);
    const turn = view.session.phase2b.turns.at(-1);
    if (turn?.error || ['failed', 'interrupted'].includes(turn?.status)) throw new Error(JSON.stringify({ turn, calls: view.calls }));
    return { busy: view.busy, assistants: view.session.messages.filter((m: { role: string }) => m.role === 'assistant').length };
  }, { message: `Backend completion: ${pathname}` }).toEqual({ busy: false, assistants: count });
  await expect(page.locator('.message.assistant')).toHaveCount(count);
  await expect(page.getByRole('button', { name: 'Wyślij', exact: true })).toBeEnabled();
}

test('real UI + local backend: one turn, double click, reload, clipboard and JSON export, mobile panel', async ({ page }, testInfo) => {
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await openFreshChat(page);
  await page.getByLabel('Twoja wiadomość').fill('Mam zasilacz 24 V i przewody po 2 m.');
  await page.getByRole('button', { name: 'Wyślij', exact: true }).click();
  await page.locator('#composer').evaluate(form => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await expect(page.locator('.message.assistant')).toContainText('Jaki rezultat');
  await expect(page.locator('.message.user')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Problemy do rozwiązania' })).toBeVisible();
  await expect(page.locator('#conversation-status')).toHaveText('Pogłębianie');
  await expect(page.locator('#problems article')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Przejdź do Action Planu' })).toBeDisabled();
  await expect(page.locator('#matrix')).toContainText('24 V');
  const id = await page.locator('#sessions').inputValue();
  const before = await page.evaluate(async id => (await fetch(`/api/sessions/${id}/diagnostics`)).json(), id);
  expect(before.calls.map((c: any) => c.role)).toEqual(['classifier', 'facilitator']);
  expect(before.session.messages).toHaveLength(2);
  expect(before.classificationOperations[0].applied).toHaveLength(1);
  await page.reload();
  await expect(page.locator('.message.assistant')).toContainText('Jaki rezultat');
  await expect(page.locator('#sessions')).toHaveValue(id);
  await page.getByRole('button', { name: 'Kopiuj diagnostykę', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Diagnostyka skopiowana' })).toBeVisible();
  const copied = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  expect(copied.session.messages).toEqual(before.session.messages);
  expect(copied.problemMemory).toEqual(before.problemMemory);
  expect(copied.problemMemory.history).toHaveLength(1);
  expect(copied.calls).toHaveLength(2); expect(copied.calls[1].request.messages).toHaveLength(2);
  expect(copied.calls.every((c: any) => c.mode === 'mock')).toBeTruthy();
  expect(JSON.stringify(copied)).not.toContain('Authorization');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Eksport JSON' }).click();
  const file = await (await download).path();
  const exported = JSON.parse(await fs.readFile(file!, 'utf8'));
  expect(exported.session.messages).toEqual(before.session.messages);
  await page.screenshot({ path: testInfo.outputPath('desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 }); await page.reload();
  await expect(page.locator('#memory-panel')).not.toHaveAttribute('open', '');
  await expect(page.getByRole('heading', { name: 'Problemy do rozwiązania' })).toBeVisible();
  await page.getByText('Pamięć i diagnostyka').click();
  await expect(page.locator('#matrix')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await page.screenshot({ path: testInfo.outputPath('mobile.png'), fullPage: true });
  await page.getByRole('button', { name: 'Nowa sesja' }).click();
  await expect(page.locator('.message')).toHaveCount(0);
  await page.locator('#sessions').selectOption(id);
  await expect(page.locator('.message')).toHaveCount(2);
});

test('local API rejects cross-origin writes and path traversal', async ({ request }) => {
  const response = await request.post('/api/sessions', { data: { key: 'unsafe-test-key' }, headers: { Origin: 'https://example.com' } });
  expect(response.status()).toBe(403);
  expect(await response.json()).toEqual({ error: 'ORIGIN_REJECTED' });
  expect((await request.get('/api/sessions/../../.env.local')).status()).toBe(404);
});

test('perspective buttons: three answers, Mini-only choice, mobile reload, continue and explore', async ({ page }) => {
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.setViewportSize({ width: 390, height: 844 });
  await openFreshChat(page);
  const id = await page.locator('#sessions').inputValue();
  const send = async (text: string, count: number) => {
    await page.getByLabel('Twoja wiadomość').fill(text);
    await expect(page.getByLabel('Twoja wiadomość')).toHaveValue(text);
    await submitAndWait(page, id, 'turns', () => page.getByRole('button', { name: 'Wyślij', exact: true }).click(), count);
  };
  const view = () => page.evaluate(async id => {
    return (await fetch(`/api/sessions/${id}`)).json();
  }, id);
  await send('Opis otwierający: stanowisko V-Clamp.', 1);
  await send('Pierwsza odpowiedź.', 2);
  await send('Druga odpowiedź.', 3);
  await expect(page.getByRole('button', { name: 'Kontynuuj obecny temat' })).toHaveCount(0);
  await send('Trzecia odpowiedź.', 4);
  await expect(page.getByRole('button', { name: 'Kontynuuj obecny temat' })).toBeVisible();
  await reloadChat(page, id);
  await submitAndWait(page, id, 'perspective-choices', () => page.getByRole('button', { name: 'Kontynuuj obecny temat' }).click(), 5);
  await expect(page.locator('.message.user')).toHaveCount(4);
  let v = await view();
  expect(v.session.id).toBe(id);
  expect(v.session.phase2b.perspectives.decisions.at(-1).choice).toBe('continue');
  expect(v.calls).toHaveLength(9);
  expect(v.session.phase2b.perspectives.round.answerIds).toHaveLength(0);
  await send('Czwarta odpowiedź.', 6);
  await send('Piąta odpowiedź.', 7);
  await send('Szósta odpowiedź.', 8);
  const target = (await view()).session.phase2b.perspectives.offer.targetId;
  await submitAndWait(page, id, 'perspective-choices', () => page.getByRole('button', { name: /^Zbadaj / }).click(), 9);
  await reloadChat(page, id);
  await expect(page.locator('.control-event')).toHaveCount(2);
  v = await view();
  expect(v.session.phase2b.perspectives.activeId).toBe(target);
  expect(v.calls.filter((c: any) => c.role === 'classifier')).toHaveLength(7);
  expect(v.calls.filter((c: any) => c.role === 'facilitator')).toHaveLength(9);
  expect(v.calls.every((c: any) => c.mode === 'mock')).toBeTruthy();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});
