import { beforeEach, expect, it, vi } from 'vitest'
import { runProblemV2 } from '../../src/lib/server/makemyproblem-v2/problemV2Flow.js'
import { createProblemV2Session, readProblemV2Session } from '../../src/lib/server/makemyproblem-v2/problemV2Session.js'

const { router } = vi.hoisted(() => ({ router: vi.fn() }))
vi.mock('../../llm/llmRouter.mjs', () => ({ runLlmTask: router }))

const options = { apiKey: 'test', aiSupportEnabled: true }
const createdAt = '2026-09-13T10:00:00Z'
const output = (exploredAreas = ['cost vs reliability', 'tooling changes vs investment/time']) => ({
  contradictions: [], supersessions: [], inconsistencies: [], resolutions: [], questions: [{ text: 'Który element musi pozostać kompatybilny?' }], exploredAreas,
})
const sessionFixture = () => ({
  ...createProblemV2Session('pl'),
  messages: [
    { id: 'u1', role: 'user', content: 'Lista wymagań: niezawodność, niska masa, skalowalność i zgodność interfejsu.', createdAt },
    { id: 'a1', role: 'assistant', content: 'Jakie są ograniczenia masy?', createdAt },
    { id: 'u2', role: 'user', content: 'Poniżej 10 kg.', replyToQuestionId: 'q1', createdAt },
    { id: 'a2', role: 'assistant', content: 'Co utrudnia wdrożenie?', createdAt },
    { id: 'u3', role: 'user', content: 'Dostępność wyposażenia.', replyToQuestionId: 'q2', createdAt },
    { id: 'a3', role: 'assistant', content: 'Ile kosztuje zmiana wyposażenia?', createdAt },
  ],
  questions: [
    { id: 'q1', text: 'Jakie są ograniczenia masy?', status: 'answered', createdAt },
    { id: 'q2', text: 'Co utrudnia wdrożenie?', status: 'answered', createdAt },
    { id: 'q3', text: 'Ile kosztuje zmiana wyposażenia?', status: 'open', createdAt },
  ],
  currentQuestionIds: ['q3'],
  exploredAreas: ['cost vs reliability'],
  tensionHistory: Array.from({ length: 20 }, () => ({
    sideA: 'RAW_HISTORY_SIDE_A', sideB: 'RAW_HISTORY_SIDE_B', reason: 'RAW_HISTORY_REASON', createdAt,
  })),
})
function respond(data) {
  router.mockImplementationOnce(async (args) => {
    const content = JSON.stringify(data)
    args.onRawResponse({ content })
    return { ok: true, data: args.parseResponse(content), meta: { modelUsed: 'gpt-4.1-mini', tokens: { input: 10, output: 10 } } }
  })
}
beforeEach(() => router.mockReset())

it('clarification receives the entire session conversation including requirements from the first turn', async () => {
  const session = sessionFixture()
  const request = 'Czy uwzględniasz wymagania z początku rozmowy?'
  respond({ kind: 'clarification_request', interpretations: [] })
  respond({ reply: 'Tak, lista obejmuje niezawodność, masę, skalowalność i zgodność interfejsu.' })
  const result = await runProblemV2({ action: 'message', session, content: request, replyToQuestionId: 'q3' }, options)
  expect(result.ok).toBe(true)
  const context = result.diagnostics.clarificationCall.context
  expect(context.conversation.map((m) => m.content)).toEqual([...session.messages.map((m) => m.content), request])
  expect(context.conversation).toHaveLength(7)
  expect(context.conversation[2].replyToQuestion).toBe('Jakie są ograniczenia masy?')
  const args = router.mock.calls[1][0]
  expect(args.task).toBe('problem_v2_clarify')
  expect(JSON.parse(args.input)).toEqual(context)
  expect(args.maxInputChars).toBe(args.input.length)
})

it.each(['nie wiem', 'nie mam takich danych', 'nie potrafię powiedzieć'])('routes an interpreter no_information result for "%s" directly to normal exploration', async (content) => {
  const session = sessionFixture()
  // Classification itself belongs to the LLM; this regression verifies the returned kind's flow.
  respond({ kind: 'no_information', interpretations: [] }); respond(output())
  const result = await runProblemV2({ action: 'message', session, content, replyToQuestionId: 'q3' }, options)
  expect(result.ok).toBe(true)
  expect(router.mock.calls.map(([args]) => args.task)).toEqual(['problem_v2_interpret', 'problem_v2_facilitate'])
  expect(JSON.parse(router.mock.calls[0][0].input)).toMatchObject({ message: content, replyToQuestion: session.questions[2].text })
  expect(router.mock.calls[0][0].responseFormat.json_schema.schema.properties.kind.enum).toEqual(['substantive', 'clarification_request', 'no_information'])
  expect(result.diagnostics.interpreterKind).toBe('no_information')
  expect(result.session.interpretations).toEqual([])
  expect(result.session.pendingOperation).toBeNull()
  expect(result.diagnostics.clarificationCall).toBeNull()
  expect(result.session.questions[2].status).toBe('answered')
  expect(result.diagnostics.facilitatorCall.context.conversation.at(-1)).toMatchObject({ role: 'user', content, replyToQuestion: session.questions[2].text })
})

it('passes exploredAreas, replaces them with the latest list and omits all raw tension history from facilitator input', async () => {
  const session = sessionFixture()
  respond({ kind: 'substantive', interpretations: [] }); respond(output())
  const result = await runProblemV2({ action: 'message', session, content: 'Możemy zmienić wyposażenie.' }, options)
  const context = result.diagnostics.facilitatorCall.context
  expect(context.exploredAreas).toEqual(session.exploredAreas)
  expect(result.session.exploredAreas).toEqual(output().exploredAreas)
  expect(result.diagnostics.session.exploredAreasCount).toBe(2)
  expect(context).not.toHaveProperty('previousTensions')
  expect(context).not.toHaveProperty('tensionHistory')
  expect(router.mock.calls[1][0].input).not.toContain('RAW_HISTORY_')
  expect(result.session).not.toHaveProperty('tensionHistory')
})

it('caps session memory at ten entries in model order without deduplication or blocking questions', async () => {
  const session = sessionFixture()
  const areas = ['cost vs reliability', 'cost vs reliability', ...Array.from({ length: 10 }, (_, i) => `area ${i}`)]
  respond({ kind: 'substantive', interpretations: [] }); respond(output(areas))
  const result = await runProblemV2({ action: 'message', session, content: 'Dalszy opis.' }, options)
  expect(result.ok).toBe(true)
  expect(result.session.exploredAreas).toEqual(areas.slice(0, 10))
  expect(result.diagnostics.session.exploredAreasCount).toBe(10)
  expect(result.diagnostics.backendResult.questionsApplied).toBe(1)
  expect(router.mock.calls[1][0].responseFormat.json_schema.schema.properties.exploredAreas.maxItems).toBe(10)
  expect(readProblemV2Session({ ...session, exploredAreas: areas }).exploredAreas).toEqual(areas.slice(0, 10))
})

it('retains prior exploration memory on structural failure and accepts a repaired response on retry', async () => {
  const session = sessionFixture()
  respond({ kind: 'substantive', interpretations: [] }); respond({ ...output(['replacement']), exploredAreas: 'not an array' })
  const failed = await runProblemV2({ action: 'message', session, content: 'Dalszy opis.' }, options)
  expect(failed.ok).toBe(false)
  expect(failed.session.exploredAreas).toEqual(session.exploredAreas)
  respond(output(session.exploredAreas))
  const retried = await runProblemV2({ action: 'retry', session: failed.session }, options)
  expect(retried.ok).toBe(true)
  expect(retried.session.exploredAreas).toEqual(session.exploredAreas)
  expect(retried.diagnostics.backendResult.questionsApplied).toBe(1)
})

it('does not reinterpret raw history when loading a session without exploredAreas', () => {
  const session = sessionFixture()
  delete session.exploredAreas
  delete session.schemaVersion
  const restored = readProblemV2Session(session)
  expect(restored.exploredAreas).toEqual([])
  expect(restored).not.toHaveProperty('tensionHistory')
})
