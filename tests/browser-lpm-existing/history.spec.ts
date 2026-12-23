import { test, expect } from './historyFixture'
import { orderedProposal, askThree } from '../fixtures/problemLpmHistory'
import { semanticDecision } from '../fixtures/problemLpmSemantic'
import { ref } from '../fixtures/problemLpm'

// Existing Vite assets only. Every API request is routed to a private, temporary
// real Gateway/Controller/SQLite with offline provider. No live sessions or paid API.
test('one click saves once and analyzes once; B,A survives browser reload and the model sees “ten drugi”', async ({ page, history }) => {
  const { h } = history
  h.steps.push(orderedProposal, c => {
    expect(c.latestMessage.content).toBe('ten drugi jest ważniejszy')
    expect(c.acceptedHistory.results[0].orderedItems.map(i => i.content)).toMatchObject([{ target: 'Kierunek B — oryginał' }, { target: 'Kierunek A — oryginał' }])
    const d = semanticDecision('PROPOSE'); d.response = { type: 'directions', planItems: [ref('planItem', c.acceptedHistory.results[0].orderedItems[1].id)], questions: [] }; return d
  })
  await history.open()
  await page.getByLabel('Zezwalam na wywołania OpenAI').check()
  await page.getByLabel('Twoja wypowiedź').fill('Chcę porównać dwa pomiary.')
  await page.getByRole('button', { name: 'Wyślij i analizuj', exact: true }).click()
  const first = page.locator('[data-result-id]').first()
  await expect(first.locator('h3')).toHaveText(['Kierunek B — oryginał', 'Kierunek A — oryginał'])
  expect(Object.keys(h.read().sources)).toHaveLength(1); expect(h.requests).toHaveLength(1)
  await page.reload()
  await expect(first.locator('h3')).toHaveText(['Kierunek B — oryginał', 'Kierunek A — oryginał'])
  expect(h.requests).toHaveLength(1) // reload never initiates the Controller
  await page.getByLabel('Zezwalam na wywołania OpenAI').check()
  await page.getByLabel('Twoja wypowiedź').fill('ten drugi jest ważniejszy')
  await page.getByRole('button', { name: 'Wyślij i analizuj', exact: true }).click()
  await expect(page.locator('[data-result-id]')).toHaveCount(2)
  await expect(page.locator('[data-result-id]').last().locator('h3')).toHaveText(['Kierunek A — oryginał'])
  expect(Object.keys(h.read().sources)).toHaveLength(2); expect(h.requests).toHaveLength(2)
  const jsonDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Pobierz pełny JSON', exact: true }).click()
  expect((await jsonDownload).suggestedFilename()).toContain('.json')
})

test('three registered questions display exact order; selection by text links one answer and leaves others open', async ({ page, history }) => {
  const { h } = history
  h.steps.push(askThree, c => { const d = semanticDecision('DEEPEN'); d.response = { type: 'await_user', action: { type: 'answer_existing', interactions: [ref('interaction', c.acceptedHistory.questions.find(q => q.data.text === 'Pytanie Z?')!.id)] } }; return d })
  await history.open()
  await page.getByLabel('Zezwalam na wywołania OpenAI').check()
  await page.getByLabel('Twoja wypowiedź').fill('Opis pomiaru')
  await page.getByRole('button', { name: 'Wyślij i analizuj', exact: true }).click()
  await expect(page.locator('[data-result-id]').first().locator('.presented-question p')).toHaveText(['Pytanie Z?', 'Pytanie A?', 'Pytanie M?'])
  await page.getByLabel('Odpowiadam na').selectOption({ label: 'Pytanie A?' })
  await page.getByLabel('Twoja wypowiedź').fill('Moja odpowiedź na A')
  await page.getByRole('button', { name: 'Wyślij i analizuj', exact: true }).click()
  await expect(page.locator('[data-result-id]')).toHaveCount(2)
  const original = page.locator('[data-result-id]').first()
  await expect(original.locator('.presented-question small')).toHaveText(['Stan pytania: open', 'Stan pytania: answered', 'Stan pytania: open'])
  expect(h.requests).toHaveLength(2)
  const reply = Object.values(h.read().sources).find(s => s.content === 'Moja odpowiedź na A')!
  expect(h.read().interactions[reply.replyToInteractionId!].data.text).toBe('Pytanie A?')
})
