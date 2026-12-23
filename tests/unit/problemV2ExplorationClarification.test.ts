import { beforeEach, expect, it, vi } from 'vitest'
import { runProblemV2 } from '../../src/lib/server/makemyproblem-v2/problemV2Flow.js'
import { readProblemV2Session } from '../../src/lib/server/makemyproblem-v2/problemV2Session.js'

const { router } = vi.hoisted(() => ({ router: vi.fn() }))
vi.mock('../../llm/llmRouter.mjs', () => ({ runLlmTask: router }))

const options = { apiKey: 'test', aiSupportEnabled: true }
const questionText = 'Czy możliwe jest zaakceptowanie niewielkiej zmiany wyposażenia linii produkcyjnej klienta, jeśli skróci to czas uruchomienia produkcji?'
const request = 'czy chodzi o czas uruchomienia produkcji w naszym zakładzie czy klienta?'
const reply = 'Chodzi o czas uruchomienia produkcji u klienta. Pytanie miało ustalić, czy dopuszczasz niewielką zmianę wyposażenia jego linii w tym celu.'
const output = () => ({ contradictions: [], supersessions: [], inconsistencies: [], resolutions: [], questions: [{ text: questionText }], exploredAreas: ['tooling changes vs investment/time'] })
const substantive = { kind: 'substantive', interpretations: [{ text: 'Niewielka zmiana jest dopuszczalna.' }] }

function respond(data) {
  router.mockImplementationOnce(async (args) => {
    const content = JSON.stringify(data)
    args.onRawResponse({ content })
    return { ok: true, data: args.parseResponse(content), meta: { modelUsed: 'gpt-4.1-mini', tokens: { input: 100, output: 20 } } }
  })
}
async function initialRound() {
  respond({ kind: 'substantive', interpretations: [] }); respond(output())
  return runProblemV2({ action: 'message', language: 'pl', content: 'Chcemy szybciej uruchamiać produkcję u klientów.' }, options)
}
async function clarification(session, replyOutput = { reply }) {
  respond({ kind: 'clarification_request', interpretations: [] }); respond(replyOutput)
  return runProblemV2({ action: 'message', session, content: request, replyToQuestionId: session.currentQuestionIds[0] }, options)
}

beforeEach(() => router.mockReset())

it('migrates unversioned sessions without promoting old hypotheses', async () => {
  const first = await initialRound()
  const older = { ...first.session, schemaVersion: undefined, tensions: [{ id: 'old', sideA: 'A', sideB: 'B', reason: 'Hypothesis' }] }
  const restored = readProblemV2Session(older)
  expect(restored.schemaVersion).toBe(4)
  expect(restored.migrationNotice).toBe('UNSUPPORTED_TENSIONS_RESET')
  expect(restored.messages).toEqual(first.session.messages)
  expect(restored.contradictions).toEqual([])
  expect(restored.exploredAreas).toEqual([])
  expect(restored).not.toHaveProperty('tensions')
})

it('clarification creates only an assistant reply, leaves the selected question open and skips exploration', async () => {
  const first = await initialRound()
  const result = await clarification(first.session)
  expect(result.ok).toBe(true)
  expect(router.mock.calls.map(([args]) => args.task)).toEqual(['problem_v2_interpret', 'problem_v2_facilitate', 'problem_v2_interpret', 'problem_v2_clarify'])
  expect(result.session.interpretations).toEqual(first.session.interpretations)
  expect(result.session.questions).toEqual(first.session.questions)
  expect(result.session.contradictions).toEqual(first.session.contradictions)
  expect(result.session.contradictions).toEqual(first.session.contradictions)
  expect(result.session.questions[0].status).toBe('open')
  expect(result.session.messages.slice(0, -2)).toEqual(first.session.messages)
  expect(result.session.messages.at(-1)).toMatchObject({ role: 'assistant', content: reply, replyToQuestionId: first.session.questions[0].id })
  expect(result.session.messages.at(-1).id).toMatch(/^[a-f0-9-]{36}$/)
  expect(result.session.pendingOperation).toBeNull()
  expect(result.diagnostics).toMatchObject({ interpreterKind: 'clarification_request', facilitatorCall: null, backendResult: null, legacySemanticFunctionsCalled: [] })
  expect(result.diagnostics.clarificationCall).toMatchObject({ operation: 'problem_v2_clarify', success: true, rawOutput: JSON.stringify({ reply }) })
  const args = router.mock.calls[3][0]
  const context = JSON.parse(args.input)
  expect(context.selectedQuestion).toBe(questionText)
  expect(context.clarificationRequest).toBe(request)
  expect(context.conversation.map((m) => m.content)).toEqual([...first.session.messages.map((m) => m.content), request])
  expect(Object.keys(args.responseFormat.json_schema.schema.properties)).toEqual(['reply'])
  expect(result.session.aiUsage.totalTokens).toBe(480)
})

it('a substantive answer after clarification follows the normal confirmation flow and keeps the entire conversation', async () => {
  const first = await initialRound()
  const clarified = await clarification(first.session)
  const questionId = first.session.questions[0].id
  respond(substantive)
  const answer = await runProblemV2({ action: 'message', session: clarified.session, content: 'Tak, u klienta możemy zmienić wyposażenie.', replyToQuestionId: questionId }, options)
  expect(answer.session.questions[0].status).toBe('answered')
  expect(answer.session.interpretations[0].status).toBe('pending')
  expect(answer.diagnostics.interpreterKind).toBe('substantive')
  expect(answer.diagnostics.facilitatorCall).toBeNull()
  expect(JSON.parse(router.mock.calls.at(-1)[0].input).clarificationReplies).toEqual([reply])
  respond({ ...output(), questions: [{ text: 'Co ogranicza zakres zmiany wyposażenia?' }] })
  const confirmed = await runProblemV2({ action: 'decide', session: answer.session, interpretationId: answer.session.interpretations[0].id, decision: 'accept' }, options)
  expect(confirmed.ok).toBe(true)
  expect(confirmed.session.interpretations[0].status).toBe('confirmed')
  const conversation = confirmed.diagnostics.facilitatorCall.context.conversation
  expect(conversation.map((m) => m.content)).toEqual(answer.session.messages.map((m) => m.content))
  expect(conversation.at(-1)).toMatchObject({ content: 'Tak, u klienta możemy zmienić wyposażenie.', replyToQuestion: questionText })
  expect(conversation).toContainEqual(expect.objectContaining({ role: 'assistant', content: reply, replyToQuestion: questionText }))
  expect(confirmed.session.contradictions).toHaveLength(0)
})

it('a failed clarification resumes only clarification and never duplicates user messages or changes contradiction memory', async () => {
  const first = await initialRound()
  const failed = await clarification(first.session, { reply: '' })
  expect(failed.ok).toBe(false)
  expect(failed.session.pendingOperation).toEqual({ operation: 'clarify', messageId: failed.session.messages.at(-1).id })
  expect(failed.session.questions[0].status).toBe('open')
  expect(failed.session.messages).toHaveLength(first.session.messages.length + 1)
  respond({ reply })
  const retry = await runProblemV2({ action: 'retry', session: failed.session }, options)
  expect(retry.ok).toBe(true)
  expect(router.mock.calls.at(-1)[0].task).toBe('problem_v2_clarify')
  expect(retry.session.messages.filter((m) => m.content === request)).toHaveLength(1)
  expect(retry.session.messages.at(-1).content).toBe(reply)
  expect(retry.session.contradictions).toEqual(first.session.contradictions)
  expect(retry.diagnostics.interpreterKind).toBe('clarification_request')
})

it.each([
  { kind: 'clarification_request', interpretations: [{ text: 'Fabryka klienta.' }] },
  { kind: 'other', interpretations: [] },
])('rejects a technically invalid interpreter contract without creating facts or running a second call: %j', async (data) => {
  const first = await initialRound()
  respond(data)
  const result = await runProblemV2({ action: 'message', session: first.session, content: request, replyToQuestionId: first.session.questions[0].id }, options)
  expect(result.ok).toBe(false)
  expect(result.session.interpretations).toEqual(first.session.interpretations)
  expect(result.session.questions[0].status).toBe('open')
  expect(router).toHaveBeenCalledTimes(3)
})

it('requires a selected assistant question for clarification_request', async () => {
  respond({ kind: 'clarification_request', interpretations: [] })
  const result = await runProblemV2({ action: 'message', language: 'pl', content: 'Co to znaczy?' }, options)
  expect(result.ok).toBe(false)
  expect(result.session.interpretations).toEqual([])
  expect(router).toHaveBeenCalledTimes(1)
})
