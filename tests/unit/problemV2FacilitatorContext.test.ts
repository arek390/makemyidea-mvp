import { beforeEach, expect, it, vi } from 'vitest'
import { buildFacilitatorContext, facilitateProblemV2 } from '../../src/lib/server/makemyproblem-v2/problemV2Facilitator.js'

const { router } = vi.hoisted(() => ({ router: vi.fn() }))
vi.mock('../../llm/llmRouter.mjs', () => ({ runLlmTask: router }))

const sessionFixture = () => ({
  language: 'pl',
  messages: [
    { id: 'm1', role: 'user', content: 'Potrzebujemy niezawodności i łatwego serwisu.' },
    { id: 'm2', role: 'assistant', content: 'Kto wykonuje naprawy?' },
    { id: 'm3', role: 'user', content: 'Technik na miejscu.', replyToQuestionId: 'old-answered' },
    { id: 'm4', role: 'assistant', content: 'Które części można wymieniać osobno?' },
    { id: 'm5', role: 'user', content: 'Moduł zasilania.', replyToQuestionId: 'current-answered' },
    { id: 'm6', role: 'user', content: 'Produkt będzie też używany na zewnątrz.', replyToQuestionId: null },
  ],
  interpretations: [
    { id: 'i1', text: 'Produkt ma być łatwy w serwisie.', status: 'confirmed' },
    { id: 'i2', text: 'Naprawia go użytkownik.', status: 'rejected' },
  ],
  questions: [
    { id: 'old-answered', text: 'Kto wykonuje naprawy?', status: 'answered' },
    { id: 'old-open', text: 'Jak długi przestój jest dopuszczalny?', status: 'open' },
    { id: 'current-answered', text: 'Które części można wymieniać osobno?', status: 'answered' },
    { id: 'current-open', text: 'Jakie połączenia muszą pozostać szczelne?', status: 'open' },
  ],
  currentQuestionIds: ['current-answered', 'current-open'],
  tensions: [{ id: 't1', sideA: 'Szczelna obudowa', sideB: 'Łatwy dostęp serwisowy', reason: 'Uszczelnienie może utrudniać otwieranie.' }],
  tensionHistory: [
    { sideA: 'Niezawodność', sideB: 'Niski koszt', reason: 'Zapasowe części zwiększają koszt.', createdAt: '2026-09-13T10:00:00Z' },
    { sideA: 'Szczelna obudowa', sideB: 'Łatwy dostęp serwisowy', reason: 'Uszczelnienie może utrudniać otwieranie.', createdAt: '2026-09-13T10:01:00Z' },
  ],
  exploredAreas: ['cost vs reliability', 'sealing vs service access'],
})

beforeEach(() => router.mockReset())

it('passes compact exploration memory without raw tension history', () => {
  const context = buildFacilitatorContext(sessionFixture())
  expect(context.exploredAreas).toEqual(['cost vs reliability', 'sealing vs service access'])
  expect(context).not.toHaveProperty('previousTensions')
  expect(context).not.toHaveProperty('tensionHistory')
  expect(JSON.stringify(context)).not.toContain('Zapasowe części zwiększają koszt.')
})

it('separates current open questions from history including answered cards still displayed', () => {
  const session = sessionFixture()
  const before = structuredClone(session)
  const context = buildFacilitatorContext(session)
  expect(context.currentQuestions.map(({ text, status }) => ({ text, status }))).toEqual([
    { text: 'Jakie połączenia muszą pozostać szczelne?', status: 'open' },
  ])
  expect(context.questionHistory.map(({ text, status }) => ({ text, status }))).toEqual([
    { text: 'Kto wykonuje naprawy?', status: 'answered' },
    { text: 'Jak długi przestój jest dopuszczalny?', status: 'open' },
    { text: 'Które części można wymieniać osobno?', status: 'answered' },
  ])
  expect(context).not.toHaveProperty('previousQuestions')
  expect(session).toEqual(before)
})

it('keeps answered questions in history when the next panel replaces them', () => {
  const session = sessionFixture()
  session.questions.push({ id: 'next', text: 'Co zmienia praca na zewnątrz?', status: 'open' })
  session.currentQuestionIds = ['next']
  const context = buildFacilitatorContext(session)
  expect(context.currentQuestions.map(({ text, status }) => ({ text, status }))).toEqual([{ text: 'Co zmienia praca na zewnątrz?', status: 'open' }])
  expect(context.questionHistory).toHaveLength(4)
  expect(context.questionHistory.map(({ text, status }) => ({ text, status }))).toContainEqual({ text: 'Kto wykonuje naprawy?', status: 'answered' })
  expect(context.questionHistory.map(({ text, status }) => ({ text, status }))).toContainEqual({ text: 'Które części można wymieniać osobno?', status: 'answered' })
})

it('preserves the full chronological conversation, linked answers and independent messages', () => {
  const context = buildFacilitatorContext(sessionFixture())
  expect(context.conversation.map(({ role, content, replyToQuestion }) => ({ role, content, replyToQuestion }))).toEqual([
    { role: 'user', content: 'Potrzebujemy niezawodności i łatwego serwisu.', replyToQuestion: null },
    { role: 'assistant', content: 'Kto wykonuje naprawy?', replyToQuestion: null },
    { role: 'user', content: 'Technik na miejscu.', replyToQuestion: 'Kto wykonuje naprawy?' },
    { role: 'assistant', content: 'Które części można wymieniać osobno?', replyToQuestion: null },
    { role: 'user', content: 'Moduł zasilania.', replyToQuestion: 'Które części można wymieniać osobno?' },
    { role: 'user', content: 'Produkt będzie też używany na zewnątrz.', replyToQuestion: null },
  ])
  expect(context.interpretationContext).toEqual([expect.objectContaining({ id: 'i1', status: 'confirmed' }), expect.objectContaining({ id: 'i2', status: 'rejected' })])
  expect(context.conversation.map(({ id }) => id)).toEqual(sessionFixture().messages.map(({ id }) => id))
})

it('records exactly the context sent to the facilitator in existing diagnostics', async () => {
  const output = { contradictions: [], supersessions: [], inconsistencies: [], resolutions: [], questions: [{ text: 'Co zmienia praca na zewnątrz?' }], exploredAreas: [] }
  router.mockImplementationOnce(async ({ onRawResponse }) => {
    onRawResponse({ content: JSON.stringify(output) })
    return { ok: true, data: output, meta: {} }
  })
  const session = sessionFixture()
  const result = await facilitateProblemV2(session, { apiKey: 'test', aiSupportEnabled: true })
  const input = JSON.parse(router.mock.calls[0][0].input)
  expect(input).toEqual(buildFacilitatorContext(session))
  expect(result.call.context).toEqual(input)
})
