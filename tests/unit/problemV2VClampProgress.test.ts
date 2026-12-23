import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createProblemV2Session, readProblemV2Session } from '../../src/lib/server/makemyproblem-v2/problemV2Session.js'
import { runProblemV2 } from '../../src/lib/server/makemyproblem-v2/problemV2Flow.js'
import { buildFacilitatorContext, buildFacilitatorSchema } from '../../src/lib/server/makemyproblem-v2/problemV2Facilitator.js'

const captured = JSON.parse(readFileSync(new URL('../fixtures/problemV2VClampProgress.json', import.meta.url), 'utf8'))
const { provider } = vi.hoisted(() => ({ provider: vi.fn() }))
vi.mock('../../src/lib/server/openaiClient.js', () => ({ callOpenAIChat: provider, buildSafeOpenAiErrorDiagnostic: () => ({ code: 'TEST_ERROR' }) }))
const options = { apiKey: 'test', aiSupportEnabled: true }
const createdAt = '2026-10-09T08:37:06Z'
const insightId = '4f6706a1-ba5e-43cc-b42a-a54dc79296c4'
const previousQuestionId = captured.context.questionHistory.at(-1).id
const review = (relation = 'follow_up', extra = {}) => ({ relation, previousQuestionId,
  reason: 'Instead of asking whether modelling was considered, establish available boundary-condition data.', ...extra })
const question = (extra = {}) => ({ text: 'Jakie warunki brzegowe kontaktu możesz zmierzyć do przyszłego modelu?', importanceConfirmation: null,
  testsInsightId: insightId, testsInsightIndex: null, novelty: review(), ...extra })
const output = (extra = {}) => ({ ...structuredClone(captured.output), problemInsights: [], questions: [], ...extra })
function state() {
  const context = captured.context
  return readProblemV2Session({ ...createProblemV2Session('pl'), pendingOperation: { operation: 'facilitate' },
    messages: context.conversation.map(({ id, role, content, kind, replyToQuestionId }) => ({ id, role, content, ...(kind ? { kind } : {}), replyToQuestionId, createdAt })),
    questions: context.questionHistory.map((q) => ({ ...q, createdAt })),
    interpretations: context.interpretationContext,
    problemInsights: context.problemInsights.map(({ evidenceCurrent, evidenceEligibility, testQuestionIds, ...insight }) => insight),
    exploredAreas: context.exploredAreas,
  })
}
function respond(data) { provider.mockResolvedValueOnce({ content: JSON.stringify(data), usage: { prompt_tokens: 150, completion_tokens: 50 } }) }
async function replay(data, session = state()) {
  respond(data)
  return runProblemV2({ action: 'retry', session }, options)
}
beforeEach(() => { provider.mockReset(); vi.stubEnv('PROBLEM_V2_FACILITATOR_MODEL', '') })
afterEach(() => vi.unstubAllEnvs())

it('reproduces the captured dual reference despite successful insight_updated and exposes the masked exact duplicate', async () => {
  const result = await replay(captured.output)
  expect(result.diagnostics.backendResult.problemInsights).toEqual(captured.backendResult.problemInsights)
  expect(result.diagnostics.backendResult.rejectedQuestions).toEqual(captured.backendResult.rejectedQuestions)
  const fixedReference = structuredClone(captured.output)
  fixedReference.questions[0].testsInsightIndex = null
  const duplicate = await replay(fixedReference)
  expect(duplicate.diagnostics.backendResult.rejectedQuestions[0].reason).toBe('EXACT_QUESTION_ALREADY_ASKED')
  expect(duplicate.session.questions).toEqual(state().questions)
})

it.each([false, true])('admits an existing-insight question (updated in this call=%s)', async (updated) => {
  const session = state(), original = session.problemInsights.find(({ id }) => id === insightId)
  const result = await replay(output({ problemInsights: updated ? [captured.output.problemInsights[2]] : [], questions: [question()] }), session)
  expect(result.ok).toBe(true)
  expect(result.session.questions.at(-1).testsInsightId).toBe(insightId)
  expect(result.session.problemInsights.find(({ id }) => id === insightId)).toEqual(original)
  expect(result.diagnostics.backendResult.questionsApplied).toBe(1)
  expect(result.session.pendingOperation).toBeNull()
})

it('links by original proposal index alone after updating that insight', async () => {
  const result = await replay(output({ problemInsights: captured.output.problemInsights, questions: [question({ testsInsightId: null, testsInsightIndex: 2 })] }))
  expect(result.ok).toBe(true)
  expect(result.session.questions.at(-1).testsInsightId).toBe(insightId)
})

it.each([
  [{ testsInsightId: 'missing', testsInsightIndex: null }, 'UNKNOWN_TEST_INSIGHT'],
  [{ testsInsightId: insightId, testsInsightIndex: 2 }, 'INVALID_TEST_INSIGHT_REFERENCE'],
  [{ testsInsightId: insightId, testsInsightIndex: 0 }, 'INVALID_TEST_INSIGHT_REFERENCE'],
  [{ testsInsightId: null, testsInsightIndex: 99 }, 'UNKNOWN_TEST_INSIGHT'],
])('rejects unknown and ambiguous references without silently choosing a side (%j)', async (ref, reason) => {
  const result = await replay(output({ problemInsights: captured.output.problemInsights, questions: [question(ref)] }))
  expect(result.diagnostics.backendResult.rejectedQuestions[0].reason).toBe(reason)
  expect(result.diagnostics.backendResult.questionsApplied).toBe(0)
})

it('requires one reference form in every provider schema branch, including an updated insight', () => {
  const branches = buildFacilitatorSchema(state()).properties.questions.items.anyOf
  expect(branches).toHaveLength(2)
  expect(branches[0].properties.testsInsightId).toEqual({ type: 'null' })
  expect(branches[1].properties.testsInsightIndex).toEqual({ type: 'null' })
  expect(branches[1].properties.testsInsightId.enum).toContain(insightId)
  for (const schema of branches) {
    expect(schema.additionalProperties).toBe(false)
    expect(schema.required).toEqual(Object.keys(schema.properties))
    expect(schema.required).toContain('novelty')
    expect(schema.properties.novelty.properties.previousQuestionId.anyOf[0].enum).toContain(previousQuestionId)
  }
})

it('rejects an LLM-identified semantic paraphrase but preserves the history and retry path', async () => {
  const session = state()
  const text = 'Czy myślałeś o symulacji matematycznej, żeby odtworzyć rozkład nacisku z trzech odczytów?'
  expect(session.questions.every((q) => q.text !== text)).toBe(true)
  const result = await replay(output({ questions: [question({ text, novelty: review('repeat', { reason: 'Both ask whether modelling has been considered; the user already answered no.' }) })] }), session)
  expect(result.diagnostics.backendResult.rejectedQuestions[0].reason).toBe('SEMANTIC_QUESTION_ALREADY_ASKED')
  expect(result.error).toBe('FACILITATION_CONTINUITY_REQUIRED')
  expect(result.session.questions).toEqual(session.questions)
  expect(result.session.messages).toEqual(session.messages)
  const retry = await replay(output({ questions: [question()] }), result.session)
  expect(retry.ok).toBe(true)
  expect(retry.diagnostics.facilitatorCall.context.facilitationRecovery.rejectedQuestions[0].reason).toBe('SEMANTIC_QUESTION_ALREADY_ASKED')
  expect(retry.session.questions).toHaveLength(session.questions.length + 1)
  expect(retry.session.messages).toHaveLength(session.messages.length + 1)
  expect(retry.session.questions.slice(0, session.questions.length)).toEqual(session.questions)
})

it.each([
  review('follow_up', { previousQuestionId: 'missing' }),
  review('repeat', { previousQuestionId: null }),
  review('new'),
  review('follow_up', { reason: '' }),
  null,
])('rejects malformed novelty reviews rather than treating them as permission to repeat (%j)', async (novelty) => {
  const result = await replay(output({ questions: [question({ novelty })] }))
  expect(result.diagnostics.backendResult.questionsApplied).toBe(0)
  expect(result.diagnostics.backendResult.rejectedQuestions[0].reason).toMatch(/^INVALID_QUESTION_NOVELTY/)
})

it('keeps literal linked negatives visible without promoting old no_information messages into evidence', () => {
  const session = state(), before = structuredClone(session)
  const context = buildFacilitatorContext(session)
  const answered = context.questionHistory.filter(({ answers }) => answers.some(({ content }) => content === 'nie'))
  expect(answered).toHaveLength(2)
  expect(answered.every(({ answers }) => answers[0].kind === 'no_information')).toBe(true)
  expect(context.conversation.map(({ content }) => content)).toEqual(session.messages.map(({ content }) => content))
  expect(session).toEqual(before)
})

// Provider results are scripted: these tests verify runtime classification
// handling, not that a live model always classifies the utterance correctly.
it.each([
  ['nie wiem', 'no_information', []],
  ['nie', 'substantive', [{ text: 'Nie rozważałeś modelowania lub symulacji.' }]],
  ['chcę rozwiązania', 'substantive', [{ text: 'Chcesz przejść do szukania rozwiązania.' }]],
])('handles "%s" with its question context without inventing domain evidence', async (content, kind, interpretations) => {
  const session = state()
  session.pendingOperation = null
  const q = session.questions.at(-1)
  q.status = 'open'; session.currentQuestionIds = [q.id]
  const next = content === 'chcę rozwiązania' ? output({ facilitationDecision: { activity: 'CAPTURE', reason: 'Capture the already stated work target in response to the request to move forward.' },
    actionPlan: plan([direction({ status: 'confirmed', importanceEvidence: contextEvidence, decisionReason: 'Importance comes from the original explicit goal, not the generic request for a solution.' })], [input()]) }) : output({ questions: [question()] })
  respond({ kind, interpretations })
  if (kind === 'no_information') respond(next)
  let result = await runProblemV2({ action: 'message', session, content, replyToQuestionId: q.id }, options)
  expect(result.session.messages.findLast((m) => m.role === 'user').kind).toBe(kind)
  expect(result.session.questions.find(({ id }) => id === q.id).status).toBe('answered')
  expect(provider.mock.calls[0][0].messages.map(({ content }) => content).join('\n')).toContain('A bare "nie" / "no"')
  if (kind === 'substantive') {
    expect(provider).toHaveBeenCalledTimes(1)
    expect(result.session.interpretations.at(-1).status).toBe('pending')
    respond(next)
    result = await runProblemV2({ action: 'decide', session: result.session, interpretationId: result.session.interpretations.at(-1).id, decision: 'accept' }, options)
  } else expect(result.session.interpretations).toEqual(session.interpretations)
  expect(result.ok).toBe(true)
  expect(result.session.actionPlanInputs).toHaveLength(content === 'chcę rozwiązania' ? 1 : 0)
  expect(provider).toHaveBeenCalledTimes(2)
})

const contextEvidence = [captured.output.problemInsights[1].evidence[0]]
const direction = (extra = {}) => ({ directionId: null, statement: 'Uwiarygodnić pomiar rzeczywistego rozkładu siły osiowej na obwodzie.',
  contextEvidence, importanceEvidence: [], status: 'candidate', decisionReason: null, ...extra })
const input = (sourceId = null) => ({ inputId: null, statement: direction().statement,
  sources: [{ kind: 'confirmed_direction', sourceId, proposalIndex: sourceId ? null : 0 }] })
const plan = (directions, inputs = []) => ({ directions, inputs, collection: { status: 'collecting', reason: null } })

it('can capture a direction and input from the original explicit goal without proving hypotheses or counting turns', async () => {
  const session = state()
  const result = await replay(output({ facilitationDecision: { activity: 'CAPTURE', reason: 'User explicitly values knowing the real distribution; capture the validation work target.' },
    actionPlan: plan([direction({ status: 'confirmed', importanceEvidence: contextEvidence, decisionReason: 'The user explicitly says this exact work target matters.' })], [input()]) }), session)
  expect(result.ok).toBe(true)
  expect(result.diagnostics.backendResult.actionPlan.errors).toEqual([])
  expect(result.diagnostics.actionPlan.currentDistinctInputCount).toBe(1)
  expect(result.session.problemInsights).toEqual(session.problemInsights)
  expect(result.session.questions).toEqual(session.questions)
  expect(result.session.messages).toEqual(session.messages)
  expect(result.session.inputCollection.status).toBe('collecting')
  expect(provider).toHaveBeenCalledTimes(1)
})

it('reaches candidate, importance confirmation and input capture through normal message/decision flow', async () => {
  const first = await replay(output({ facilitationDecision: { activity: 'SYNTHESIZE', reason: 'Identify the work target and check its significance.' },
    actionPlan: plan([direction()]), questions: [question({ text: 'Na ile ustalenie rzeczywistego rozkładu siły pomoże Ci podjąć decyzję?',
      testsInsightId: null, novelty: review('new', { previousQuestionId: null, reason: 'Assess significance of the work target, not prior use of modelling.' }),
      importanceConfirmation: { directionId: null, directionIndex: 0, anchor1: 'nie wpłynie na decyzję', anchor10: 'będzie kluczowe dla decyzji' } })] }))
  expect(first.ok).toBe(true)
  expect(first.session.actionPlanDirections[0].status).toBe('candidate')
  expect(first.session.actionPlanInputs).toEqual([])
  const q = first.session.questions.at(-1), d = first.session.actionPlanDirections[0]
  respond({ kind: 'substantive', interpretations: [{ text: 'Ustalenie rozkładu jest kluczowe dla Twojej decyzji.' }] })
  const answer = await runProblemV2({ action: 'message', session: first.session, content: '8', replyToQuestionId: q.id }, options)
  const m = answer.session.messages.at(-1)
  respond(output({ facilitationDecision: { activity: 'CAPTURE', reason: 'The linked answer supports importance.' },
    actionPlan: plan([direction({ directionId: d.id, status: 'confirmed', importanceEvidence: [{ messageId: m.id, quote: '8' }], decisionReason: 'The linked answer establishes significance in context.' })], [input(d.id)]) }))
  const capturedResult = await runProblemV2({ action: 'decide', session: answer.session, interpretationId: answer.session.interpretations.at(-1).id, decision: 'accept' }, options)
  expect(capturedResult.ok).toBe(true)
  expect(capturedResult.session.actionPlanInputs).toHaveLength(1)
  expect(capturedResult.session.actionPlanDirections[0]).toMatchObject({ id: d.id, status: 'confirmed' })
  expect(capturedResult.session.pendingOperation).toBeNull()
  expect(capturedResult.session.questions.slice(0, 4)).toEqual(state().questions)
  expect(provider).toHaveBeenCalledTimes(3)
})
