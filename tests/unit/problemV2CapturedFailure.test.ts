import { readFileSync } from 'node:fs'
import { beforeEach, expect, it, vi } from 'vitest'
import { runProblemV2 } from '../../src/lib/server/makemyproblem-v2/problemV2Flow.js'
import { createProblemV2Session, readProblemV2Session } from '../../src/lib/server/makemyproblem-v2/problemV2Session.js'
import { problemV2Phase11Scenario } from '../fixtures/problemV2Semantics.mjs'

// Replay the user's actual raw output through the real shared router. Only the
// provider transport is stubbed; JSON parsing/admission/application are real.
const trace = JSON.parse(readFileSync(new URL('../../docs/debug/problem-v2-phase1.1-invalid-facilitator-output.json', import.meta.url), 'utf8'))
const payload = () => JSON.parse(trace.facilitatorCall.rawOutput)
const { provider } = vi.hoisted(() => ({ provider: vi.fn() }))
vi.mock('../../src/lib/server/openaiClient.js', () => ({
  callOpenAIChat: provider,
  buildSafeOpenAiErrorDiagnostic: () => ({ errorCategory: 'PROVIDER_ERROR' }),
}))
const options = { apiKey: 'test', aiSupportEnabled: true }
function capturedSession() {
  const context = trace.facilitatorCall.context
  const createdAt = '2026-09-26T10:00:00Z' // Export omits timestamps; not evidence.
  return {
    ...createProblemV2Session('pl'), id: trace.session.sessionId,
    messages: context.conversation.map(({ kind, ...message }) => ({ ...message, ...(kind ? { kind } : {}), createdAt })),
    interpretations: context.interpretationContext,
    questions: [...context.questionHistory, ...context.currentQuestions].map((q) => ({ ...q, createdAt })),
    currentQuestionIds: context.currentQuestions.map(({ id }) => id),
    exploredAreas: context.exploredAreas,
    pendingOperation: { operation: 'facilitate' },
  }
}
function respond(data) {
  provider.mockResolvedValueOnce({ content: typeof data === 'string' ? data : JSON.stringify(data), usage: { prompt_tokens: 10, completion_tokens: 10 } })
}
async function replay(data = trace.facilitatorCall.rawOutput, session = capturedSession()) {
  respond(data)
  return runProblemV2({ action: 'retry', session }, options)
}
beforeEach(() => provider.mockReset())

it('admits the captured contradiction despite both exact duplicate questions, and accepts the next user turn', async () => {
  const session = capturedSession()
  expect(session.messages.filter(({ role }) => role === 'user').map(({ content }) => content)).toEqual(problemV2Phase11Scenario.messages.slice(0, 3))
  const result = await replay(trace.facilitatorCall.rawOutput, session)
  expect(result.ok).toBe(true)
  expect(result.error).toBeNull()
  expect(result.diagnostics.facilitatorCall).toMatchObject({ success: true, error: null, rawOutput: trace.facilitatorCall.rawOutput })
  expect(result.diagnostics.backendResult).toMatchObject({ questionsGenerated: 2, questionsApplied: 0, contradictionsAdmitted: 1, rejectedContradictions: [], relationErrors: [], validationErrors: [] })
  expect(result.diagnostics.backendResult.contradictionCandidates).toEqual(payload().contradictions)
  expect(result.diagnostics.backendResult.rejectedQuestions).toEqual(trace.backendResult.rejectedQuestions)
  expect(result.session.contradictions[0]).toMatchObject({ ...payload().contradictions[0], current: true })
  expect(result.diagnostics.backendResult.admittedIds).toEqual([result.session.contradictions[0].id])
  expect(result.session.currentQuestionIds).toEqual(session.currentQuestionIds)
  expect(result.session.questions).toEqual(session.questions)
  expect(result.session.messages).toHaveLength(5) // No empty or repeated assistant message.
  expect(result.diagnostics.session.questionsOpen).toBe(2)
  expect(result.session.pendingOperation).toBeNull()
  expect(provider).toHaveBeenCalledTimes(1)
  expect(() => readProblemV2Session(result.session)).not.toThrow()
  respond({ kind: 'substantive', interpretations: [{ text: problemV2Phase11Scenario.messages[3] }] })
  const next = await runProblemV2({ action: 'message', session: result.session, content: problemV2Phase11Scenario.messages[3] }, options)
  expect(next.ok).toBe(true)
  expect(next.session.interpretations.at(-1).status).toBe('pending')
  expect(next.session.contradictions[0].id).toBe(result.session.contradictions[0].id)
  expect(provider).toHaveBeenCalledTimes(2)
})

it('admits the contradiction and a new question while retiring replaced unselected questions', async () => {
  const data = payload()
  data.questions[1] = { text: 'Co obecnie uniemożliwia zgłoszenie przed zakończeniem operacji?' }
  const result = await replay(data)
  expect(result.ok).toBe(true)
  expect(result.session.contradictions).toHaveLength(1)
  expect(result.diagnostics.backendResult.questionsApplied).toBe(1)
  expect(result.diagnostics.backendResult.rejectedQuestions.map(({ reason }) => reason)).toEqual(['EXACT_QUESTION_ALREADY_ASKED'])
  expect(result.session.questions.slice(0, 4).every(({ status }) => status === 'retired')).toBe(true)
  expect(result.session.questions.at(-1)).toMatchObject({ text: data.questions[1].text, status: 'open' })
  expect(result.diagnostics.session.questionsOpen).toBe(1)
})

it('rejects an invalid contradiction locally and applies an independent useful question', async () => {
  const data = payload()
  data.contradictions[0].evidenceForSideB[0].quote = 'Invented evidence.'
  data.questions = [{ text: 'Co można zmienić w kolejności operacji?' }]
  const result = await replay(data)
  expect(result.ok).toBe(true)
  expect(result.session.contradictions).toEqual([])
  expect(result.diagnostics.backendResult.rejectedContradictions[0].reason).toBe('SOURCE_QUOTE_NOT_FOUND')
  expect(result.diagnostics.backendResult.questionsApplied).toBe(1)
})

it.each([[], [{ text: '' }], [null], [{ text: 42 }]].map((questions) => ({ questions })))('admits a valid contradiction with empty/locally invalid questions: $questions', async ({ questions }) => {
  const data = { ...payload(), questions }
  const result = await replay(data)
  expect(result.ok).toBe(true)
  expect(result.session.contradictions).toHaveLength(1)
  expect(result.session.currentQuestionIds).toEqual(capturedSession().currentQuestionIds)
  expect(result.diagnostics.backendResult.questionsApplied).toBe(0)
  expect(result.diagnostics.backendResult.rejectedQuestions).toHaveLength(questions.length)
  expect(result.session.pendingOperation).toBeNull()
})

it('treats duplicate-only output with no semantic changes as a successful no-op', async () => {
  const result = await replay({ ...payload(), contradictions: [] })
  expect(result.ok).toBe(true)
  expect(result.session.questions).toEqual(capturedSession().questions)
  expect(result.session.contradictions).toEqual([])
  expect(result.session.messages).toHaveLength(5)
  expect(result.diagnostics.session.questionsOpen).toBe(2)
  expect(result.session.pendingOperation).toBeNull()
  expect(provider).toHaveBeenCalledTimes(1)
})

it('recognizes an already admitted captured contradiction without changing its identity', async () => {
  const first = await replay()
  const second = await replay(trace.facilitatorCall.rawOutput, { ...first.session, pendingOperation: { operation: 'facilitate' } })
  expect(second.ok).toBe(true)
  expect(second.session.contradictions).toEqual(first.session.contradictions)
  expect(second.diagnostics.backendResult.admittedIds).toEqual([])
  expect(second.diagnostics.backendResult.contradictionsAdmitted).toBe(0)
})

it('keeps an existing verification and optional question together when there is no new panel', async () => {
  const data = payload()
  data.contradictions = []
  data.inconsistencies = [{ sources: payload().contradictions.flatMap((c) => [...c.evidenceForSideA, ...c.evidenceForSideB]), question: 'Których warunków dotyczą te dwa opisy?' }]
  data.questions = [{ text: 'Co można zmienić w kolejności operacji?' }]
  const first = await replay(data)
  expect(first.session.currentQuestionIds).toHaveLength(2)
  const second = await replay({ ...payload(), contradictions: [], questions: [] }, { ...first.session, pendingOperation: { operation: 'facilitate' } })
  expect(second.ok).toBe(true)
  expect(second.session.questions).toEqual(first.session.questions)
  expect(second.session.currentQuestionIds).toEqual(first.session.currentQuestionIds)
  expect(second.session.messages).toEqual(first.session.messages)
  expect(second.diagnostics.backendResult.questionsApplied).toBe(0)
  expect(second.diagnostics.questionState.surfacedVerifications).toHaveLength(1)
})

it('applies a valid supersession without new questions while preserving evidence currentness', async () => {
  const first = await replay()
  const session = { ...first.session, pendingOperation: { operation: 'facilitate' } }
  const content = 'Poprawka: operator może zgłosić problem przed zakończeniem operacji.'
  session.messages.push({ id: 'correction', role: 'user', kind: 'substantive', content, replyToQuestionId: null, createdAt: '2026-09-26T11:00:00Z' })
  const data = { ...payload(), contradictions: [], questions: [], supersessions: [{ oldSource: payload().contradictions[0].evidenceForSideB[0], newSource: { messageId: 'correction', quote: content } }] }
  const next = await replay(data, session)
  expect(next.ok).toBe(true)
  expect(next.session.supersessions).toHaveLength(1)
  expect(next.session.contradictions[0]).toMatchObject({ id: first.session.contradictions[0].id, current: false })
  expect(next.session.questions).toEqual(first.session.questions)
  expect(next.session.pendingOperation).toBeNull()
})

it.each([
  { questions: [] },
  { ...payload(), questions: 'not an array' },
  { ...payload(), supersessions: null },
  { ...payload(), exploredAreas: 'not an array' },
  { ...payload(), extraTopLevelField: true },
  { ...payload(), questions: Array.from({ length: 4 }, () => ({ text: 'Question?' })) },
])('retains structural failure and commits nothing for malformed top-level output: %j', async (data) => {
  const result = await replay(data)
  expect(result.ok).toBe(false)
  expect(result.error).toBe('INVALID_FACILITATOR_OUTPUT')
  expect(result.session.contradictions).toEqual([])
  expect(result.session.questions).toEqual(capturedSession().questions)
  expect(result.diagnostics.backendResult.validationErrors.length).toBeGreaterThan(0)
  expect(result.diagnostics.backendResult.admittedIds).toEqual([])
  expect(result.session.pendingOperation).toEqual({ operation: 'facilitate' })
})

it('keeps dependent relation updates atomic even when question rejection is only local', async () => {
  const session = capturedSession()
  const data = payload()
  const oldSource = data.contradictions[0].evidenceForSideB[0]
  const content = 'Operator może zgłosić problem. Zgłoszenie nie jest już wymagane.'
  session.messages.push({ id: 'correction', role: 'user', kind: 'substantive', content, createdAt: '2026-09-26T11:00:00Z', replyToQuestionId: null })
  data.supersessions = [
    { oldSource, newSource: { messageId: 'correction', quote: 'Operator może zgłosić problem.' } },
    { oldSource, newSource: { messageId: 'correction', quote: 'Zgłoszenie nie jest już wymagane.' } },
  ]
  const result = await replay(data, session)
  expect(result.ok).toBe(true)
  expect(result.session.supersessions).toEqual([])
  expect(result.session.contradictions).toEqual([])
  expect(result.diagnostics.backendResult.relationErrors[0].reason).toBe('CONFLICTING_SUPERSESSION')
  expect(result.diagnostics.backendResult.rejectedContradictions[0].reason).toBe('UNSAFE_SEMANTIC_UPDATES')
  expect(result.diagnostics.backendResult.rejectedQuestions).toHaveLength(2)
  expect(result.session.pendingOperation).toBeNull()
})

it('delivers the zero-minimum schema and explicit no-regeneration instructions in the existing call', async () => {
  await replay({ ...payload(), questions: [] })
  const args = provider.mock.calls[0][0]
  expect(args.responseFormat.json_schema.schema.properties.questions).toMatchObject({ minItems: 0, maxItems: 3 })
  expect(args.messages[0].content).toContain('Existing currentQuestions are already available to the user: DO NOT return them again')
  expect(args.messages[0].content).toContain('Returning questions: [] is valid even when admitting contradictions')
  expect(provider).toHaveBeenCalledTimes(1)
})
