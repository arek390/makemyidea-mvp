import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createProblemV2Session, readProblemV2Session } from '../../src/lib/server/makemyproblem-v2/problemV2Session.js'
import { runProblemV2 } from '../../src/lib/server/makemyproblem-v2/problemV2Flow.js'
import { admitProblemInsights, problemInsightState } from '../../src/lib/server/makemyproblem-v2/problemV2Insights.js'
import { buildFacilitatorContext, facilitatorSchema, facilitatorPrompt } from '../../src/lib/server/makemyproblem-v2/problemV2Facilitator.js'
import { createVClampFixtureSession } from '../fixtures/problemV2ProblemModel.mjs'
import { contextComparison } from '../../scripts/eval-problem-v2-semantics.mjs'

const { provider } = vi.hoisted(() => ({ provider: vi.fn() }))
vi.mock('../../src/lib/server/openaiClient.js', () => ({ callOpenAIChat: provider, buildSafeOpenAiErrorDiagnostic: () => ({ code: 'TEST_ERROR' }) }))
const options = { apiKey: 'test', aiSupportEnabled: true }
const at = '2026-09-27T00:00:00Z'
const state = () => ({ ...createProblemV2Session('en'), messages: [{ id: 'u1', role: 'user', kind: 'substantive', content: 'The reading drops after tightening. Understanding this matters to me.', replyToQuestionId: null, createdAt: at }] })
const evidence = [{ messageId: 'u1', quote: 'The reading drops after tightening.' }]
const hypothesis = (extra = {}) => ({ insightId: null, type: 'hypothesis', statement: 'Contact may change under tightening.', evidence, status: 'active', ...extra })
const q = (extra = {}) => ({ text: 'Does the reading return when tightening is reversed?', importanceConfirmation: null, testsInsightId: null, testsInsightIndex: 0, ...extra })
const output = (extra = {}) => ({ contradictions: [], supersessions: [], inconsistencies: [], resolutions: [], questions: [], exploredAreas: [],
  questionDisposition: { retain: [], retire: [] }, actionPlan: { directions: [], inputs: [], collection: { status: 'collecting', reason: null } },
  problemInsights: [], facilitationDecision: { activity: 'SYNTHESIZE', reason: 'Relate the observed sequence to a tentative explanation.' }, ...extra })
const readyOutput = (extra = {}) => output({ actionPlan: { directions: [], inputs: [], collection: { status: 'sufficient_for_plan', reason: 'Further answers would not materially improve the plan; verification belongs in future work.' } }, ...extra })
function respond(data) { provider.mockResolvedValueOnce({ content: JSON.stringify(data), usage: { prompt_tokens: 150, completion_tokens: 50 }, providerDiagnostics: { responseModel: 'gpt-6-astra' } }) }
async function replay(data, session = state()) {
  respond(data)
  return runProblemV2({ action: 'retry', session: { ...session, pendingOperation: { operation: 'facilitate' } } }, options)
}
beforeEach(() => { provider.mockReset(); vi.stubEnv('PROBLEM_V2_FACILITATOR_MODEL', '') })
afterEach(() => vi.unstubAllEnvs())

it('persists observation and hypothesis with backend IDs, without treating inference as a user fact', async () => {
  const initial = state()
  const result = await replay(output({ problemInsights: [hypothesis({ type: 'observation', statement: 'The reading varies during tightening.' }), hypothesis()] }), initial)
  expect(result.ok).toBe(true)
  expect(result.session.problemInsights).toHaveLength(2)
  expect(result.session.messages).toEqual(initial.messages)
  expect(result.session.interpretations).toEqual([])
  expect(result.session.actionPlanDirections).toEqual([])
  expect(result.session.actionPlanInputs).toEqual([])
  expect(result.session.problemInsights[1].statement).not.toBe(evidence[0].quote)
  expect(readProblemV2Session(result.session).problemInsights).toEqual(result.session.problemInsights)
  expect(result.diagnostics.problemInsights[1]).toMatchObject({ type: 'hypothesis', status: 'active', evidenceCurrent: true })
  expect(result.session).not.toHaveProperty('facilitationPhase')
  expect(result.session).not.toHaveProperty('facilitationDecision')
  expect(provider).toHaveBeenCalledTimes(1)
})

it('rejects fabricated inference-as-quote and dangling questions locally, retaining valid observations', async () => {
  const result = await replay(output({ problemInsights: [hypothesis({ evidence: [{ messageId: 'u1', quote: 'Contact may change under tightening.' }] }), hypothesis({ type: 'observation' })], questions: [q()] }))
  expect(result.ok).toBe(true)
  expect(result.session.problemInsights).toHaveLength(1)
  expect(result.diagnostics.backendResult.problemInsights.errors).toContainEqual({ index: 0, reason: 'SOURCE_QUOTE_NOT_FOUND' })
  expect(result.diagnostics.backendResult.rejectedQuestions[0].reason).toBe('UNKNOWN_TEST_INSIGHT')
})

it('rejects assistant evidence, unknown references, empty evidence and invalid status', () => {
  const session = state()
  session.messages.push({ ...session.messages[0], id: 'assistant', role: 'assistant' })
  for (const proposal of [hypothesis({ evidence: [{ messageId: 'assistant', quote: evidence[0].quote }] }),
    hypothesis({ evidence: [{ messageId: 'missing', quote: evidence[0].quote }] }), hypothesis({ evidence: [] }), hypothesis({ status: 'proven' })]) {
    const result = admitProblemInsights(session, [proposal])
    expect(result.insights).toEqual([])
    expect(result.errors).toHaveLength(1)
  }
})

it('supports model-assigned transitions and revision under the same identity without confidence heuristics', async () => {
  let result = await replay(output({ problemInsights: [hypothesis()] }))
  const original = result.session.problemInsights[0]
  for (const status of ['supported', 'weakened', 'retired', 'active']) {
    result = await replay(output({ problemInsights: [hypothesis({ insightId: original.id, status, statement: `Revised working explanation (${status}).` })] }), result.session)
    expect(result.session.problemInsights[0]).toMatchObject({ id: original.id, createdAt: original.createdAt, status })
    expect(result.session.problemInsights[0]).not.toHaveProperty('confidence')
  }
  const unchanged = await replay(output(), result.session)
  expect(unchanged.session.problemInsights).toEqual(result.session.problemInsights)
})

it('preserves question IDs and links across retain, answered and retire without requiring a thread entity', async () => {
  const first = await replay(output({ problemInsights: [hypothesis()], questions: [q()] }))
  const question = first.session.questions[0], insight = first.session.problemInsights[0]
  expect(question.testsInsightId).toBe(insight.id)
  expect(readProblemV2Session(first.session).questions[0]).toEqual(question)
  expect(buildFacilitatorContext(first.session).currentQuestions[0].testsInsightId).toBe(insight.id)
  const retained = await replay(output({ questionDisposition: { retain: [question.id], retire: [] } }), first.session)
  expect(retained.session.questions[0]).toEqual(question)
  respond({ kind: 'substantive', interpretations: [] }); respond(output())
  const answered = await runProblemV2({ action: 'message', session: retained.session, content: 'It returns.', replyToQuestionId: question.id }, options)
  expect(answered.session.questions[0]).toMatchObject({ id: question.id, status: 'answered', testsInsightId: insight.id })
  const retired = await replay(readyOutput({ questionDisposition: { retain: [], retire: [question.id] } }), first.session)
  expect(retired.session.questions[0]).toMatchObject({ id: question.id, status: 'retired', testsInsightId: insight.id })
  expect(retired.session.inputCollection.status).toBe('sufficient_for_plan')
})

it('accepts an existing insight reference and rejects ambiguous or retired targets', async () => {
  const first = await replay(output({ problemInsights: [hypothesis()] }))
  const id = first.session.problemInsights[0].id
  const linked = await replay(output({ questions: [q({ testsInsightId: id, testsInsightIndex: null })] }), first.session)
  expect(linked.session.questions[0].testsInsightId).toBe(id)
  const invalid = await replay(output({ questions: [q({ testsInsightId: id })] }), first.session)
  expect(invalid.session.questions).toEqual([])
  const retired = await replay(output({ problemInsights: [hypothesis({ insightId: id, status: 'retired' })], questions: [q({ testsInsightId: id, testsInsightIndex: null })] }), first.session)
  expect(retired.diagnostics.backendResult.rejectedQuestions[0].reason).toBe('RETIRED_TEST_INSIGHT')
})

it('derives stale evidence separately from status and permits weakening after correction', async () => {
  const first = await replay(output({ problemInsights: [hypothesis()] }))
  first.session.messages.push({ id: 'u2', role: 'user', kind: 'substantive', content: 'I was wrong: the reading stays constant.', replyToQuestionId: null, createdAt: at })
  const correction = { oldSource: evidence[0], newSource: { messageId: 'u2', quote: 'I was wrong: the reading stays constant.' } }
  const next = await replay(output({ supersessions: [correction] }), first.session)
  expect(problemInsightState(next.session)[0]).toMatchObject({ status: 'active', evidenceCurrent: false })
  const invalid = await replay(output({ problemInsights: [hypothesis({ insightId: next.session.problemInsights[0].id, status: 'supported' })] }), next.session)
  expect(invalid.diagnostics.backendResult.problemInsights.errors[0].reason).toBe('INELIGIBLE_INSIGHT_EVIDENCE')
  const weakened = await replay(output({ problemInsights: [hypothesis({ insightId: next.session.problemInsights[0].id, status: 'weakened' })] }), next.session)
  expect(weakened.session.problemInsights[0].status).toBe('weakened')
})

it.each([0, 1, 4])('does not impose an input-count readiness quota (%i existing inputs)', async (count) => {
  const session = state()
  for (let i = 0; i < count; i++) {
    session.actionPlanDirections.push({ id: `d${i}`, statement: `Work target ${i}`, contextEvidence: evidence, importanceEvidence: [{ messageId: 'u1', quote: 'Understanding this matters to me.' }], status: 'confirmed', decisionReason: 'User-backed importance', createdAt: at })
    session.actionPlanInputs.push({ id: `input${i}`, statement: `Work target ${i}`, sources: [{ kind: 'confirmed_direction', sourceId: `d${i}` }], createdAt: at })
  }
  const result = await replay(readyOutput({ problemInsights: [hypothesis()] }), session)
  expect(result.session.inputCollection.status).toBe('sufficient_for_plan')
  expect(result.session.problemInsights[0].status).toBe('active')
  expect(result.session.actionPlanDirections).toEqual(session.actionPlanDirections)
  expect(result.session.actionPlanInputs).toEqual(session.actionPlanInputs)
})

it('does not surface readiness if needed questions remain or a proposed insight was rejected', async () => {
  const first = await replay(output({ questions: [q({ testsInsightIndex: null })] }))
  const stillOpen = await replay(readyOutput(), first.session)
  expect(stillOpen.session.inputCollection.status).toBe('collecting')
  expect(stillOpen.diagnostics.backendResult.actionPlan.errors[0].reason).toBe('OPEN_QUESTIONS_FOR_PLAN')
  const invalid = await replay(readyOutput({ problemInsights: [hypothesis({ evidence: [] })] }))
  expect(invalid.session.inputCollection.status).toBe('collecting')
  expect(invalid.diagnostics.backendResult.actionPlan.errors[0].reason).toBe('REJECTED_PROPOSALS_FOR_PLAN')
})

it.each([true, false])('runs additional information through interpreter/cards then semantically reassesses readiness (material=%s)', async (material) => {
  const ready = await replay(readyOutput())
  const content = material ? 'The changed operating condition invalidates the earlier result.' : 'Nothing else changes.'
  respond({ kind: 'substantive', interpretations: [{ text: content }] })
  const pending = await runProblemV2({ action: 'message', session: ready.session, content, replyToQuestionId: null }, options)
  expect(pending.session.inputCollection.status).toBe('collecting')
  expect(pending.session.interpretations[0].status).toBe('pending')
  const before = provider.mock.calls.length
  const latest = pending.session.messages.at(-1)
  respond(material ? output({ problemInsights: [hypothesis({ evidence: [{ messageId: latest.id, quote: content }] })], questions: [q()] }) : readyOutput())
  const result = await runProblemV2({ action: 'decide', session: pending.session, interpretationId: pending.session.interpretations[0].id, decision: 'accept' }, options)
  expect(provider).toHaveBeenCalledTimes(before + 1)
  expect(result.session.inputCollection.status).toBe(material ? 'collecting' : 'sufficient_for_plan')
  expect(result.session.questions).toHaveLength(material ? 1 : 0)
  expect(result.diagnostics.facilitatorCall.context.conversation.at(-1).content).toBe(content)
})

it('provides a future plan handoff only on user request, without generating a plan or another LLM call', async () => {
  const ready = await replay(readyOutput({ problemInsights: [hypothesis()] }))
  const count = provider.mock.calls.length
  expect(ready).not.toHaveProperty('planPreparation')
  const result = await runProblemV2({ action: 'prepare_plan', session: ready.session }, options)
  expect(result.planPreparation.status).toBe('generator_not_implemented')
  expect(result.planPreparation.input.unresolvedHypotheses).toHaveLength(1)
  expect(result.planPreparation.input.evidenceMessages[0].content).toBe(state().messages[0].content)
  expect(result.planPreparation.input).toHaveProperty('actionPlanState')
  expect(provider).toHaveBeenCalledTimes(count)
  expect((await runProblemV2({ action: 'prepare_plan', session: state() }, options)).error).toBe('PLAN_NOT_READY')
})

it('migrates version 3 without converting directions into hypotheses or manufacturing historical usage', () => {
  const session = { ...state(), schemaVersion: 3, aiUsage: { inputTokens: 200000, outputTokens: 29438, totalTokens: 229438, totalCostUsd: 0.0073, unpricedCalls: 19 } }
  delete session.problemInsights
  const restored = readProblemV2Session(session)
  expect(restored.schemaVersion).toBe(4)
  expect(restored.problemInsights).toEqual([])
  expect(restored.aiUsage.calls).toEqual([])
  expect(restored.aiUsage.costComplete).toBe(false)
  expect(restored.aiUsage.legacyUsage).toEqual(session.aiUsage)
  expect(restored.messages).toEqual(session.messages)
})

it('removes only identical direction/input copies and retains question history and exact evidence', () => {
  const session = createVClampFixtureSession()
  const context = buildFacilitatorContext(session)
  expect(context).not.toHaveProperty('actionPlanDirections')
  expect(context).not.toHaveProperty('actionPlanInputs')
  for (const direction of session.actionPlanDirections) expect(context.actionPlanState.directions).toContainEqual(expect.objectContaining(direction))
  for (const input of session.actionPlanInputs) {
    const actual = context.actionPlanState.inputs.find(({ id }) => id === input.id)
    expect(actual.statement).toBe(input.statement)
    expect(actual.sources.map(({ kind, sourceId }) => ({ kind, sourceId }))).toEqual(input.sources)
  }
  expect(context.conversation.map(({ content }) => content)).toEqual(session.messages.map(({ content }) => content))
  expect(contextComparison(session).savedChars).toBeGreaterThan(0)
})

it('publishes a strict inference/decision/test contract without a phase or input quota', () => {
  expect(facilitatorSchema.required).toContain('problemInsights')
  expect(facilitatorSchema.properties.problemInsights.items.additionalProperties).toBe(false)
  expect(facilitatorSchema.properties.questions.items.required).toContain('testsInsightIndex')
  expect(facilitatorSchema.properties.actionPlan.properties.collection.properties.status.enum).toEqual(['collecting', 'sufficient_for_plan'])
  expect(facilitatorPrompt).not.toContain('Normally collect at least 3')
  expect(facilitatorPrompt).toContain('confirmed direction still means importance, NOT truth')
})
