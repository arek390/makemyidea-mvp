import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createProblemV2Session, readProblemV2Session } from '../../src/lib/server/makemyproblem-v2/problemV2Session.js'
import { runProblemV2 } from '../../src/lib/server/makemyproblem-v2/problemV2Flow.js'
import { buildFacilitatorContext, buildFacilitatorSchema, facilitatorSchema } from '../../src/lib/server/makemyproblem-v2/problemV2Facilitator.js'

const { provider } = vi.hoisted(() => ({ provider: vi.fn() }))
vi.mock('../../src/lib/server/openaiClient.js', () => ({ callOpenAIChat: provider, buildSafeOpenAiErrorDiagnostic: () => ({ code: 'TEST_ERROR' }) }))
const options = { apiKey: 'test', aiSupportEnabled: true }
const createdAt = '2026-10-09T10:00:00Z'
const evidence = [{ messageId: 'u1', quote: 'The axial force reading drops after tightening.' }]
const hypothesis = (extra = {}) => ({ insightId: null, type: 'hypothesis', statement: 'Contact may change under tightening.', evidence, status: 'active', ...extra })
const question = (extra = {}) => ({ text: 'Does the reading return when tightening is reversed?', importanceConfirmation: null, testsInsightId: null, testsInsightIndex: 0, ...extra })
const output = (extra = {}) => ({ contradictions: [], supersessions: [], inconsistencies: [], resolutions: [], exploredAreas: [],
  problemInsights: [], questions: [], questionDisposition: { retain: [], retire: [] },
  facilitationDecision: { activity: 'EXPLORE', reason: 'Investigate the possible change in contact.' },
  actionPlan: { directions: [], inputs: [], collection: { status: 'collecting', reason: null } }, ...extra })
function state() {
  const session = createProblemV2Session('en')
  session.questions = [1, 2, 3].map((n) => ({ id: `q${n}`, text: `Earlier question ${n}?`, status: 'answered', createdAt }))
  session.currentQuestionIds = session.questions.map(({ id }) => id)
  session.messages = [{ id: 'a0', role: 'assistant', content: session.questions[0].text, replyToQuestionId: null, createdAt },
    { id: 'u1', role: 'user', kind: 'substantive', content: evidence[0].quote, replyToQuestionId: 'q1', createdAt }]
  session.interpretations = [{ id: 'i1', text: 'Reading drops.', status: 'confirmed', sourceMessageId: 'u1' }]
  session.pendingOperation = { operation: 'facilitate' }
  return session
}
function respond(data) {
  provider.mockResolvedValueOnce({ content: JSON.stringify(data), usage: { prompt_tokens: 150, completion_tokens: 50 }, providerDiagnostics: { responseModel: 'gpt-6-astra' } })
}
async function replay(data, session = state()) {
  respond(data)
  return runProblemV2({ action: 'retry', session }, options)
}
beforeEach(() => { provider.mockReset(); vi.stubEnv('PROBLEM_V2_FACILITATOR_MODEL', '') })
afterEach(() => vi.unstubAllEnvs())

it('reconstructs the reported rejection codes and surfaces a resumable continuity failure', async () => {
  // Reconstruction of validator conditions, not a captured production payload.
  const initial = state()
  const result = await replay(output({ problemInsights: [hypothesis({ insightId: 'invented-id' })],
    questions: [question({ testsInsightId: 'invented-id' })], questionDisposition: { retain: initial.currentQuestionIds, retire: [] } }), initial)
  expect(result.diagnostics.backendResult).toMatchObject({ questionsGenerated: 1, questionsApplied: 0,
    problemInsights: { errors: [{ index: 0, reason: 'UNKNOWN_INSIGHT' }] },
    rejectedQuestions: [{ reason: 'INVALID_TEST_INSIGHT_REFERENCE' }] })
  expect(result.diagnostics.backendResult.questionDispositions).toEqual(initial.currentQuestionIds.map((questionId) => ({ type: 'rejected', questionId, reason: 'QUESTION_NOT_CURRENT_OPEN' })))
  expect(result.diagnostics.facilitatorCall).toMatchObject({ success: true, validation: { structure: 'passed', semantic: 'with_rejections' } })
  expect(result).toMatchObject({ ok: false, error: 'FACILITATION_CONTINUITY_REQUIRED' })
  expect(result.diagnostics.session.questionsOpen).toBe(0)
  expect(result.diagnostics.actionPlan.currentDistinctInputCount).toBe(0)
  expect(result.session.inputCollection.status).toBe('collecting')
  expect(result.session.messages).toEqual(initial.messages)
  expect(result.session.questions).toEqual(initial.questions)
  expect(result.session.interpretations).toEqual(initial.interpretations)
  expect(result.session.problemInsights).toEqual([])
  expect(readProblemV2Session(result.session).pendingOperation).toEqual(result.session.pendingOperation)
  expect(result.diagnostics.backendResult.continuity).toEqual(result.session.pendingOperation.recovery)
  expect(provider).toHaveBeenCalledTimes(1)
})

it('creates a hypothesis and links its question deterministically in the same response', async () => {
  const result = await replay(output({ problemInsights: [hypothesis()], questions: [question()] }))
  expect(result.ok).toBe(true)
  const insight = result.session.problemInsights[0], q = result.session.questions.at(-1)
  expect(insight.id).toMatch(/^[a-f0-9-]{36}$/)
  expect(q.testsInsightId).toBe(insight.id)
  expect(result.diagnostics.backendResult).toMatchObject({ questionsGenerated: 1, questionsApplied: 1, rejectedQuestions: [] })
  expect(readProblemV2Session(result.session).questions.at(-1)).toEqual(q)
  expect(result.session.pendingOperation).toBeNull()
})

it('uses original proposal indices even when an earlier insight is rejected', async () => {
  const result = await replay(output({ problemInsights: [hypothesis({ insightId: 'unknown' }), hypothesis()],
    questions: [question(), question({ text: 'What changes when contact is restored?', testsInsightIndex: 1 })] }))
  expect(result.ok).toBe(true)
  expect(result.session.problemInsights).toHaveLength(1)
  expect(result.session.questions.at(-1).testsInsightId).toBe(result.session.problemInsights[0].id)
  expect(result.diagnostics.backendResult.rejectedQuestions).toEqual([{ index: 0, text: question().text, reason: 'UNKNOWN_TEST_INSIGHT' }])
  expect(result.diagnostics.backendResult.questionsApplied).toBe(1)
})

it('updates an existing insight under its original identity before linking a new question', async () => {
  const first = await replay(output({ problemInsights: [hypothesis()] }))
  const original = first.session.problemInsights[0]
  first.session.pendingOperation = { operation: 'facilitate' }
  const result = await replay(output({ problemInsights: [hypothesis({ insightId: original.id, status: 'weakened', statement: 'Contact change remains uncertain.' })],
    questions: [question({ testsInsightId: original.id, testsInsightIndex: null })] }), first.session)
  expect(result.ok).toBe(true)
  expect(result.session.problemInsights).toEqual([expect.objectContaining({ id: original.id, createdAt: original.createdAt, status: 'weakened', statement: 'Contact change remains uncertain.' })])
  expect(result.session.questions.at(-1).testsInsightId).toBe(original.id)
})

it.each([
  [{ testsInsightId: 'nonexistent', testsInsightIndex: null }, 'UNKNOWN_TEST_INSIGHT'],
  [{ testsInsightId: 'nonexistent', testsInsightIndex: 0 }, 'INVALID_TEST_INSIGHT_REFERENCE'],
  [{ testsInsightId: null, testsInsightIndex: 10 }, 'UNKNOWN_TEST_INSIGHT'],
  [{ testsInsightId: null, testsInsightIndex: -1 }, 'INVALID_TEST_INSIGHT_REFERENCE'],
])('rejects dangling or ambiguous insight references (%j)', async (ref, reason) => {
  const result = await replay(output({ questions: [question(ref)] }))
  expect(result.diagnostics.backendResult.rejectedQuestions[0].reason).toBe(reason)
  expect(result.diagnostics.backendResult.questionsApplied).toBe(0)
  expect(result.error).toBe('FACILITATION_CONTINUITY_REQUIRED')
})

it('exposes only current open questions as disposition targets while preserving all history', () => {
  const session = state()
  session.questions[1].status = 'open'
  session.questions.push({ id: 'retired', text: 'Old question?', status: 'retired', createdAt })
  const before = structuredClone(session)
  const context = buildFacilitatorContext(session), schema = buildFacilitatorSchema(session)
  expect(context.currentQuestions.map(({ id }) => id)).toEqual(['q2'])
  expect(context.questionHistory.map(({ id }) => id)).toEqual(['q1', 'q3', 'retired'])
  expect(context.conversation[1]).toMatchObject({ content: evidence[0].quote, replyToQuestion: 'Earlier question 1?' })
  for (const op of ['retain', 'retire']) expect(schema.properties.questionDisposition.properties[op].items.enum).toEqual(['q2'])
  expect(schema.properties.problemInsights.items.properties.insightId.type).toBe('null')
  expect(schema.properties.questions.items.anyOf[0].properties.testsInsightId.type).toBe('null')
  expect(buildFacilitatorSchema(state()).properties.questionDisposition.properties.retain.maxItems).toBe(0)
  expect(facilitatorSchema.properties.questionDisposition.properties.retain).not.toHaveProperty('maxItems')
  expect(session).toEqual(before)
})

it('bounds persistent references to saved insight IDs without mutating the base schema', async () => {
  const first = await replay(output({ problemInsights: [hypothesis()] }))
  const schema = buildFacilitatorSchema(first.session)
  expect(schema.properties.problemInsights.items.properties.insightId.anyOf).toEqual([{ type: 'string', enum: [first.session.problemInsights[0].id] }, { type: 'null' }])
  expect(schema.properties.questions.items.anyOf[1].properties.testsInsightId).toEqual({ type: 'string', enum: [first.session.problemInsights[0].id] })
  expect(schema.properties.questions.items.anyOf[1].properties.testsInsightIndex.type).toBe('null')
  expect(facilitatorSchema.properties.problemInsights.items.properties.insightId.anyOf[0]).not.toHaveProperty('enum')
})

it('retains only current open questions, rejects historical/unknown retain and retire, and does not reopen history', async () => {
  const initial = state()
  initial.questions[1].status = 'open'
  initial.questions[2].status = 'open'
  initial.questions.push({ id: 'retired', text: 'Older?', status: 'retired', createdAt })
  const result = await replay(output({ questionDisposition: { retain: ['q1', 'q2', 'retired', 'unknown'], retire: ['q3', 'q1'] } }), initial)
  expect(result.ok).toBe(true)
  expect(result.session.questions.map(({ id, status }) => ({ id, status }))).toEqual([
    { id: 'q1', status: 'answered' }, { id: 'q2', status: 'open' }, { id: 'q3', status: 'retired' }, { id: 'retired', status: 'retired' },
  ])
  expect(result.diagnostics.backendResult.questionDispositions).toContainEqual({ type: 'retained', questionId: 'q2' })
  expect(result.diagnostics.backendResult.questionDispositions).toContainEqual({ type: 'retired', questionId: 'q3' })
  expect(result.diagnostics.backendResult.questionDispositions.filter(({ type }) => type === 'rejected')).toHaveLength(4)
  expect(result.diagnostics.facilitatorCall.validation.semantic).toBe('with_rejections')
  expect(result.session.messages).toEqual(initial.messages)
})

it.each(['EXPLORE', 'TEST'])('recovers %s via one explicit LLM retry with feedback, without duplicating state or rerunning interpretation', async (activity) => {
  const initial = state()
  const bad = output({ facilitationDecision: { activity, reason: 'Test contact.' }, problemInsights: [hypothesis()], questions: [question({ testsInsightId: 'invented' })] })
  const failed = await replay(bad, initial)
  expect(failed.error).toBe('FACILITATION_CONTINUITY_REQUIRED')
  const repeat = await replay(bad, readProblemV2Session(failed.session))
  expect(repeat.session.problemInsights).toEqual(failed.session.problemInsights)
  expect(repeat.session.questions).toEqual(initial.questions)
  expect(repeat.session.messages).toEqual(initial.messages)
  const repaired = await replay(output({ questions: [question({ testsInsightId: repeat.session.problemInsights[0].id, testsInsightIndex: null })] }), readProblemV2Session(repeat.session))
  expect(repaired.ok).toBe(true)
  expect(repaired.diagnostics.facilitatorCall.context.facilitationRecovery).toEqual(repeat.session.pendingOperation.recovery)
  expect(repaired.session.pendingOperation).toBeNull()
  expect(repaired.session.problemInsights).toEqual(failed.session.problemInsights)
  expect(repaired.session.interpretations).toEqual(initial.interpretations)
  expect(repaired.session.questions.slice(0, 3)).toEqual(initial.questions)
  expect(repaired.session.questions).toHaveLength(4)
  expect(repaired.session.messages).toHaveLength(initial.messages.length + 1)
  expect(repaired.session.messages.slice(0, initial.messages.length)).toEqual(initial.messages)
  expect(repaired.session.messages.at(-1).content).toBe(question().text)
  expect(repaired.diagnostics.legacySemanticFunctionsCalled).toEqual([])
  const extra = await runProblemV2({ action: 'retry', session: repaired.session }, options)
  expect(extra.error).toBe('NOTHING_TO_RETRY')
  expect(extra.session).toEqual(repaired.session)
  expect(provider).toHaveBeenCalledTimes(3)
  expect(repaired.session.aiUsage.calls.every(({ operation }) => operation === 'problem_v2_facilitate')).toBe(true)
})

it('keeps recovery feedback and valid state when the subsequent LLM call fails', async () => {
  const failed = await replay(output({ problemInsights: [hypothesis()], questions: [question({ testsInsightIndex: 5 })] }))
  provider.mockRejectedValueOnce(new Error('OPENAI_HTTP_503'))
  const again = await runProblemV2({ action: 'retry', session: failed.session }, options)
  expect(again.ok).toBe(false)
  expect(readProblemV2Session(again.session).pendingOperation).toEqual(failed.session.pendingOperation)
  for (const field of ['messages', 'interpretations', 'questions', 'problemInsights']) expect(again.session[field]).toEqual(failed.session[field])
  expect(provider).toHaveBeenCalledTimes(2)
})

it('keeps a surviving open question without requiring recovery when all new proposals are rejected', async () => {
  const initial = state()
  initial.questions[0].status = 'open'
  const result = await replay(output({ questions: [question({ testsInsightId: 'unknown', testsInsightIndex: null })],
    questionDisposition: { retain: ['q1'], retire: [] } }), initial)
  expect(result.ok).toBe(true)
  expect(result.diagnostics.backendResult).toMatchObject({ questionsGenerated: 1, questionsApplied: 0 })
  expect(result.diagnostics.session.questionsOpen).toBe(1)
  expect(result.session.pendingOperation).toBeNull()
  expect(result.session.questions).toEqual(initial.questions)
  expect(result.session.messages).toEqual(initial.messages)
})

it('persists recovery for structurally rejected question items without creating a blank assistant message', async () => {
  const initial = state()
  const result = await replay(output({ questions: [null] }), initial)
  expect(result.error).toBe('FACILITATION_CONTINUITY_REQUIRED')
  expect(result.session.messages).toEqual(initial.messages)
  expect(readProblemV2Session(result.session).pendingOperation.recovery.rejectedQuestions).toEqual([{ text: '', reason: 'INVALID_QUESTION' }])
})

it.each(['EXPLORE', 'TEST', 'SYNTHESIZE', 'CAPTURE', 'MOVE_ON'])('does not force questions for a valid empty %s delta', async (activity) => {
  const initial = state()
  const result = await replay(output({ facilitationDecision: { activity, reason: 'No new question is needed in this step.' } }), initial)
  expect(result.ok).toBe(true)
  expect(result.session.pendingOperation).toBeNull()
  expect(result.session.messages).toEqual(initial.messages)
  expect(result.diagnostics.backendResult.questionsApplied).toBe(0)
  expect(provider).toHaveBeenCalledTimes(1)
})

it('allows an LLM recovery to finish exploration without a question or input-count quota', async () => {
  const failed = await replay(output({ questions: [question({ testsInsightId: 'unknown', testsInsightIndex: null })] }))
  const result = await replay(output({ facilitationDecision: { activity: 'MOVE_ON', reason: 'The simple problem can now be addressed.' },
    actionPlan: { directions: [], inputs: [], collection: { status: 'sufficient_for_plan', reason: 'Further questions would not improve this simple plan.' } } }), failed.session)
  expect(result.ok).toBe(true)
  expect(result.session.inputCollection.status).toBe('sufficient_for_plan')
  expect(result.session.pendingOperation).toBeNull()
  expect(result.diagnostics.actionPlan.currentDistinctInputCount).toBe(0)
  expect(result.diagnostics.backendResult.questionsApplied).toBe(0)
  expect(result.session.messages).toEqual(failed.session.messages)
  expect(provider).toHaveBeenCalledTimes(2)
})
