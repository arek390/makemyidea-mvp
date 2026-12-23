import { beforeEach, expect, it, vi } from 'vitest'
import { createProblemV2Session, readProblemV2Session } from '../../src/lib/server/makemyproblem-v2/problemV2Session.js'
import { runProblemV2 } from '../../src/lib/server/makemyproblem-v2/problemV2Flow.js'
import { actionPlanState } from '../../src/lib/server/makemyproblem-v2/problemV2ActionPlanInputs.js'
import { buildFacilitatorContext, facilitatorPrompt, facilitatorSchema } from '../../src/lib/server/makemyproblem-v2/problemV2Facilitator.js'

const { provider } = vi.hoisted(() => ({ provider: vi.fn() }))
vi.mock('../../src/lib/server/openaiClient.js', () => ({ callOpenAIChat: provider, buildSafeOpenAiErrorDiagnostic: () => ({ errorCategory: 'PROVIDER_ERROR' }) }))
const options = { apiKey: 'test', aiSupportEnabled: true }
const createdAt = '2026-09-26T12:00:00Z'
const ref = (messageId, quote) => ({ messageId, quote })
const message = (id, content, replyToQuestionId = null, kind = 'substantive') => ({ id, content, replyToQuestionId, kind, role: 'user', createdAt })
const question = (id, text) => ({ id, text, status: 'open', createdAt })
function session() {
  return { ...createProblemV2Session('pl'), messages: [message('u1', 'I need to choose a project head. Assessing work with engineers matters to me.')], pendingOperation: { operation: 'facilitate' } }
}
const contextRef = ref('u1', 'I need to choose a project head.')
const importanceRef = ref('u1', 'Assessing work with engineers matters to me.')
function direction(extra = {}) {
  return { directionId: null, statement: 'Assess candidate interaction with engineers before hiring', contextEvidence: [contextRef], importanceEvidence: [], status: 'candidate', decisionReason: null, ...extra }
}
const confirmed = (extra = {}) => direction({ status: 'confirmed', importanceEvidence: [importanceRef], decisionReason: 'The user explicitly values this assessment.', ...extra })
const source = (kind = 'confirmed_direction', sourceId = null, proposalIndex = 0) => ({ kind, sourceId, proposalIndex })
const input = (sources = [source()], extra = {}) => ({ inputId: null, statement: 'Assess candidate interaction before hiring', sources, ...extra })
const importanceQuestion = (extra = {}) => ({ text: 'Na ile ta ocena pomoże Ci wybrać kandydata?', importanceConfirmation: { directionId: null, directionIndex: 0, anchor1: 'nie zmieni mojego wyboru', anchor10: 'będzie kluczowa dla mojego wyboru', ...extra } })
function output(extra = {}) {
  return { contradictions: [], supersessions: [], inconsistencies: [], resolutions: [], questions: [], exploredAreas: [], questionDisposition: { retain: [], retire: [] }, actionPlan: { directions: [], inputs: [], collection: { status: 'collecting', reason: null } }, ...extra }
}
function plan(directions = [], inputs = [], collection = { status: 'collecting', reason: null }) { return { directions, inputs, collection } }
function respond(data) { provider.mockResolvedValueOnce({ content: JSON.stringify(data), usage: { prompt_tokens: 10, completion_tokens: 10 }, providerDiagnostics: { responseModel: 'gpt-6-astra' } }) }
async function replay(data, state = session()) {
  respond(data)
  return runProblemV2({ action: 'retry', session: { ...state, pendingOperation: { operation: 'facilitate' } } }, options)
}
function contradictionState() {
  return { ...session(), messages: [message('u1', 'Reporting is required.'), message('u2', 'Reporting is impossible during operation.')] }
}
const contradiction = () => ({ sideA: 'Reporting is required.', sideB: 'Reporting is impossible during operation.', reason: 'Required reporting is unavailable during operation.', evidenceForSideA: [ref('u1', 'Reporting is required.')], evidenceForSideB: [ref('u2', 'Reporting is impossible during operation.')] })
beforeEach(() => provider.mockReset())

it('admits a current contradiction and its input in one call without importance questions or copied evidence', async () => {
  const result = await replay(output({ contradictions: [contradiction()], actionPlan: plan([], [input([source('contradiction')])]) }), contradictionState())
  expect(result.ok).toBe(true)
  expect(result.session.actionPlanInputs[0].sources).toEqual([{ kind: 'contradiction', sourceId: result.session.contradictions[0].id }])
  expect(Object.keys(result.session.actionPlanInputs[0]).sort()).toEqual(['createdAt', 'id', 'sources', 'statement'])
  expect(result.session.questions).toEqual([])
  expect(result.diagnostics.actionPlan).toMatchObject({ currentDistinctInputCount: 1, countFinal: true })
  expect(provider).toHaveBeenCalledTimes(1)
})

it('retains a valid contradiction when an independent grouping proposal fails, exposing unorganized eligibility', async () => {
  const result = await replay(output({ contradictions: [contradiction()], actionPlan: plan([], [input([source('contradiction', null, 99)])]) }), contradictionState())
  expect(result.ok).toBe(true)
  expect(result.session.contradictions).toHaveLength(1)
  expect(result.session.actionPlanInputs).toEqual([])
  expect(result.diagnostics.actionPlan).toMatchObject({ currentDistinctInputCount: 0, countFinal: false })
  expect(result.diagnostics.actionPlan.unorganizedSources[0].sourceId).toBe(result.session.contradictions[0].id)
})

it('persists a candidate and anchored question coherently, supplies full anchors to interpreter and facilitator', async () => {
  const first = await replay(output({ actionPlan: plan([direction()]), questions: [importanceQuestion()] }))
  const q = first.session.questions[0]
  expect(q.importanceConfirmation).toEqual({ directionId: first.session.actionPlanDirections[0].id, anchor1: 'nie zmieni mojego wyboru', anchor10: 'będzie kluczowa dla mojego wyboru' })
  expect(q.text).toContain('1 = nie zmieni mojego wyboru')
  expect(q.text).toContain('10 = będzie kluczowa dla mojego wyboru')
  expect(first.session.messages.at(-1).content).toBe(q.text)
  expect(buildFacilitatorContext(first.session).currentQuestions[0].importanceConfirmation).toEqual(q.importanceConfirmation)
  expect(readProblemV2Session(first.session).questions[0]).toEqual(q)
  respond({ kind: 'substantive', interpretations: [{ text: 'This assessment matters.' }] })
  const next = await runProblemV2({ action: 'message', session: first.session, content: '8', replyToQuestionId: q.id }, options)
  const interpreterRequest = provider.mock.calls.at(-1)[0]
  expect(JSON.stringify(interpreterRequest.messages)).toContain('10 = będzie kluczowa')
  expect(next.session.questions[0].status).toBe('answered')
  expect(next.session.actionPlanDirections[0].status).toBe('candidate') // answering alone never confirms
})

it.each(['anchor1', 'anchor10'])('rejects a missing %s locally and rolls back its orphan candidate', async (anchor) => {
  const q = importanceQuestion(); delete q.importanceConfirmation[anchor]
  const result = await replay(output({ actionPlan: plan([direction()]), questions: [q, { text: 'What else matters?', importanceConfirmation: null }] }))
  expect(result.ok).toBe(true)
  expect(result.session.actionPlanDirections).toEqual([])
  expect(result.session.questions).toHaveLength(1)
  expect(result.session.questions[0].text).toBe('What else matters?')
  expect(result.diagnostics.backendResult.rejectedQuestions[0].reason).toBe('INVALID_IMPORTANCE_ANCHORS')
})

it('rejects a candidate with fabricated evidence and never shows its dangling importance question', async () => {
  const result = await replay(output({ actionPlan: plan([direction({ contextEvidence: [ref('u1', 'invented')] })]), questions: [importanceQuestion()] }))
  expect(result.session.actionPlanDirections).toEqual([])
  expect(result.session.questions).toEqual([])
  expect(result.diagnostics.backendResult.actionPlan.errors[0].reason).toBe('SOURCE_QUOTE_NOT_FOUND')
})

it.each(['8', 'to jest dla mnie bardzo ważne'])('confirms linked user importance %s with exact question provenance', async (answer) => {
  const first = await replay(output({ actionPlan: plan([direction()]), questions: [importanceQuestion()] }))
  const d = first.session.actionPlanDirections[0], q = first.session.questions[0]
  const state = { ...first.session, messages: [...first.session.messages, message('answer', answer, q.id)], questions: [{ ...q, status: 'answered' }] }
  const result = await replay(output({ actionPlan: plan([confirmed({ directionId: d.id, importanceEvidence: [ref('answer', answer)] })], [input([source('confirmed_direction', d.id, null)])]) }), state)
  expect(result.session.actionPlanDirections[0].status).toBe('confirmed')
  expect(result.session.actionPlanInputs).toHaveLength(1)
  expect(result.diagnostics.actionPlan.currentDistinctInputCount).toBe(1)
  expect(result.diagnostics.backendResult.actionPlan.events).toContainEqual(expect.objectContaining({ type: 'importance_answer_received', directionId: d.id }))
  expect(() => readProblemV2Session(result.session)).not.toThrow()
})

it('rejects unlinked numeric significance without guessing a candidate', async () => {
  const state = session(); state.messages.push(message('answer', '8'))
  const result = await replay(output({ actionPlan: plan([confirmed({ importanceEvidence: [ref('answer', '8')] })], [input()]) }), state)
  expect(result.session.actionPlanDirections).toEqual([])
  expect(result.session.actionPlanInputs).toEqual([])
  expect(result.diagnostics.backendResult.actionPlan.errors[0].reason).toBe('UNLINKED_NUMERIC_IMPORTANCE')
})

it('rejects an importance reply linked to a different candidate', async () => {
  const first = await replay(output({ actionPlan: plan([direction()]), questions: [importanceQuestion()] }))
  const state = first.session
  state.messages.push(message('answer', 'very important', state.questions[0].id))
  const result = await replay(output({ actionPlan: plan([confirmed({ statement: 'A different aspect', importanceEvidence: [ref('answer', 'very important')] })]) }), state)
  expect(result.session.actionPlanDirections).toHaveLength(1)
  expect(result.session.actionPlanDirections[0].status).toBe('candidate')
  expect(result.diagnostics.backendResult.actionPlan.errors[0].reason).toBe('IMPORTANCE_DIRECTION_MISMATCH')
})

it('captures spontaneous importance in one turn with no extra question or empty assistant message', async () => {
  const result = await replay(output({ actionPlan: plan([confirmed()], [input()]) }))
  expect(result.session.actionPlanInputs).toHaveLength(1)
  expect(result.session.questions).toEqual([])
  expect(result.session.messages).toHaveLength(1)
  expect(provider).toHaveBeenCalledTimes(1)
})

it('applies semantic low-importance deprioritization without turning it into an input', async () => {
  const state = session(); state.messages.push(message('low', 'It will not affect my choice.'))
  const result = await replay(output({ actionPlan: plan([direction({ status: 'deprioritized', importanceEvidence: [ref('low', 'It will not affect my choice.')], decisionReason: 'The user sees no effect on the choice.' })], [input()]), questions: [{ text: 'Which start-date constraints matter?', importanceConfirmation: null }] }), state)
  expect(result.session.actionPlanDirections[0].status).toBe('deprioritized')
  expect(result.session.actionPlanInputs).toEqual([])
  expect(result.session.questions[0].text).toBe('Which start-date constraints matter?')
})

it.each(['confirmed', 'deprioritized'])('no_information cannot supply evidence for %s', async (status) => {
  const first = await replay(output({ actionPlan: plan([direction()]), questions: [importanceQuestion()] }))
  const state = first.session
  state.messages.push(message('unknown', "I don't know", state.questions[0].id, 'no_information'))
  state.questions[0].status = 'answered'
  const result = await replay(output({ actionPlan: plan([direction({ directionId: state.actionPlanDirections[0].id, status, decisionReason: 'Invalid decision', importanceEvidence: [ref('unknown', "I don't know")] })]) }), state)
  expect(result.session.actionPlanDirections[0].status).toBe('candidate')
  expect(result.diagnostics.backendResult.actionPlan.errors[0].reason).toBe('SOURCE_NOT_SUBSTANTIVE')
})

it('reuses the same canonical input for semantically overlapping sources, preserving all identities', async () => {
  const state = session(); state.messages.push(...contradictionState().messages.map((m) => ({ ...m, id: `c${m.id}` })))
  const first = await replay(output({ actionPlan: plan([confirmed()], [input()]) }), state)
  const c = contradiction(); c.evidenceForSideA[0].messageId = 'cu1'; c.evidenceForSideB[0].messageId = 'cu2'
  const second = await replay(output({ contradictions: [c], actionPlan: plan([], [input([source('contradiction')], { inputId: first.session.actionPlanInputs[0].id })]) }), first.session)
  expect(second.session.actionPlanInputs).toHaveLength(1)
  expect(second.session.actionPlanInputs[0].id).toBe(first.session.actionPlanInputs[0].id)
  expect(second.session.actionPlanInputs[0].sources).toHaveLength(2)
  expect(second.diagnostics.actionPlan.currentDistinctInputCount).toBe(1)
  expect(second.session.actionPlanDirections[0].id).toBe(first.session.actionPlanDirections[0].id)
})

it('honors semantic reuse for three paraphrases instead of counting source records', async () => {
  let state = (await replay(output({ actionPlan: plan([confirmed()], [input()]) }))).session
  const id = state.actionPlanInputs[0].id
  for (const statement of ['Technical credibility with engineers', 'Earning engineers respect through technical knowledge']) {
    state = (await replay(output({ actionPlan: plan([confirmed({ statement })], [input([source()], { inputId: id })]) }), state)).session
  }
  expect(state.actionPlanDirections).toHaveLength(3)
  expect(state.actionPlanInputs).toHaveLength(1)
  expect(actionPlanState(state).currentDistinctInputCount).toBe(1)
})

it('counts three semantically admitted distinct work targets without a solutions quota', async () => {
  const state = session()
  state.messages.push(message('u2', 'Start date matters.'), message('u3', 'Mentoring capacity matters.'))
  const dirs = [confirmed(), confirmed({ statement: 'Start date', contextEvidence: [ref('u2', 'Start date matters.')], importanceEvidence: [ref('u2', 'Start date matters.')] }), confirmed({ statement: 'Mentoring capacity', contextEvidence: [ref('u3', 'Mentoring capacity matters.')], importanceEvidence: [ref('u3', 'Mentoring capacity matters.')] })]
  const result = await replay(output({ actionPlan: plan(dirs, dirs.map((d, index) => input([source('confirmed_direction', null, index)], { statement: d.statement }))) }), state)
  expect(result.diagnostics.actionPlan).toMatchObject({ currentDistinctInputCount: 3, countFinal: true })
  expect(result.session.actionPlanInputs.every((i) => !Object.hasOwn(i, 'solutions'))).toBe(true)
})

it('retains an unrelated question, explicitly retires an obsolete question and commits capture with no new questions', async () => {
  const state = session(); state.questions = [question('q1', 'How else could you assess candidates?'), question('q2', 'What start date matters?')]; state.currentQuestionIds = ['q1', 'q2']
  const result = await replay(output({ actionPlan: plan([confirmed()], [input()]), questionDisposition: { retain: ['q2'], retire: ['q1'] } }), state)
  expect(result.session.questions.map((q) => [q.id, q.status])).toEqual([['q1', 'retired'], ['q2', 'open']])
  expect(result.session.currentQuestionIds).toEqual(['q2'])
  expect(result.session.messages).toHaveLength(1)
  expect(result.session.actionPlanInputs).toHaveLength(1)
})

it('retains IDs while adding new questions, without reprinting retained question text', async () => {
  const state = session(); state.questions = [question('q', 'Existing useful question?')]; state.currentQuestionIds = ['q']
  const result = await replay(output({ questions: [{ text: 'A new useful question?', importanceConfirmation: null }], questionDisposition: { retain: ['q'], retire: [] } }), state)
  expect(result.session.currentQuestionIds[0]).toBe('q')
  expect(result.session.messages.at(-1).content).toBe('A new useful question?')
})

it('derives loss of contradiction currentness without changing input source history', async () => {
  const first = await replay(output({ contradictions: [contradiction()], actionPlan: plan([], [input([source('contradiction')])]) }), contradictionState())
  const state = first.session; state.messages.push(message('u3', 'Correction: reporting is now possible during operation.'))
  const result = await replay(output({ supersessions: [{ oldSource: contradiction().evidenceForSideB[0], newSource: ref('u3', 'Correction: reporting is now possible during operation.') }] }), state)
  expect(result.session.actionPlanInputs).toEqual(first.session.actionPlanInputs)
  expect(result.diagnostics.actionPlan.inputs[0].current).toBe(false)
  expect(result.diagnostics.actionPlan.currentDistinctInputCount).toBe(0)
})

it('keeps a mixed-source input eligible when only its contradiction becomes non-current', async () => {
  const state = session(); const c = contradiction()
  state.messages.push(message('c1', c.sideA), message('c2', c.sideB))
  c.evidenceForSideA = [ref('c1', c.sideA)]; c.evidenceForSideB = [ref('c2', c.sideB)]
  const first = await replay(output({ contradictions: [c], actionPlan: plan([confirmed()], [input([source('contradiction'), source()])]) }), state)
  first.session.messages.push(message('c3', 'Correction: reporting is possible.'))
  const result = await replay(output({ supersessions: [{ oldSource: ref('c2', c.sideB), newSource: ref('c3', 'Correction: reporting is possible.') }] }), first.session)
  expect(result.diagnostics.actionPlan.inputs[0]).toMatchObject({ current: true })
  expect(result.diagnostics.actionPlan.inputs[0].sources.map((s) => s.eligible)).toEqual([false, true])
})

it('makes confirmed-direction evidence disputes ineligible using the existing evidence authority', async () => {
  const first = await replay(output({ actionPlan: plan([confirmed()], [input()]) }))
  first.session.messages.push(message('u2', 'Assessing work with engineers does not matter.'))
  const result = await replay(output({ inconsistencies: [{ sources: [importanceRef, ref('u2', 'Assessing work with engineers does not matter.')], question: 'Which assessment priority applies?' }] }), first.session)
  expect(result.diagnostics.actionPlan.inputs[0].current).toBe(false)
  expect(result.session.actionPlanDirections[0].status).toBe('confirmed') // historical decision; eligibility derived
})

it('replays create/attach proposals idempotently', async () => {
  const data = output({ actionPlan: plan([confirmed()], [input()]) })
  const first = await replay(data)
  const second = await replay(data, first.session)
  expect(second.session.actionPlanDirections).toEqual(first.session.actionPlanDirections)
  expect(second.session.actionPlanInputs).toEqual(first.session.actionPlanInputs)
  expect(second.session.messages).toEqual(first.session.messages)
})

it('replays candidate plus importance question without new IDs or duplicate questions', async () => {
  const data = output({ actionPlan: plan([direction()]), questions: [importanceQuestion()] })
  const first = await replay(data)
  const second = await replay(data, first.session)
  expect(second.session.actionPlanDirections).toEqual(first.session.actionPlanDirections)
  expect(second.session.questions).toEqual(first.session.questions)
  expect(second.session.messages).toEqual(first.session.messages)
})

it('prevents the same source belonging to two canonical inputs', async () => {
  const result = await replay(output({ actionPlan: plan([confirmed()], [input(), input([source()], { statement: 'Duplicate source with different wording' })]) }))
  expect(result.session.actionPlanInputs).toHaveLength(1)
  expect(result.diagnostics.backendResult.actionPlan.errors).toContainEqual(expect.objectContaining({ reason: 'SOURCE_ALREADY_ASSIGNED' }))
})

it('migrates version 2 without promoting explored areas or fabricating inputs from contradictions', async () => {
  const first = await replay(output({ contradictions: [contradiction()] }), contradictionState())
  const old = { ...first.session, schemaVersion: 2, exploredAreas: ['Credibility', 'Respect', 'Knowledge'] }
  delete old.actionPlanDirections; delete old.actionPlanInputs; delete old.inputCollection
  const next = readProblemV2Session(old)
  expect(next.schemaVersion).toBe(4)
  expect(next.contradictions).toEqual(first.session.contradictions)
  expect(next.messages).toEqual(first.session.messages)
  expect(next.actionPlanDirections).toEqual([])
  expect(next.actionPlanInputs).toEqual([])
  expect(actionPlanState(next).unorganizedSources).toHaveLength(1)
  const organized = await replay(output({ actionPlan: plan([], [input([source('contradiction', next.contradictions[0].id, null)])]) }), next)
  expect(organized.diagnostics.actionPlan.countFinal).toBe(true)
})

it.each(['missingSource', 'duplicateSource', 'danglingQuestion', 'assistantEvidence'])('rejects corrupted persisted input state: %s', async (corruption) => {
  const result = await replay(output({ actionPlan: plan([confirmed()], [input()]) }))
  const state = structuredClone(result.session)
  if (corruption === 'missingSource') state.actionPlanInputs[0].sources[0].sourceId = 'absent'
  if (corruption === 'duplicateSource') state.actionPlanInputs.push({ ...state.actionPlanInputs[0], id: 'other' })
  if (corruption === 'danglingQuestion') state.questions.push({ ...question('q', 'Importance?'), importanceConfirmation: { directionId: 'absent', anchor1: 'low impact', anchor10: 'high impact' } })
  if (corruption === 'assistantEvidence') state.messages[0].role = 'assistant'
  expect(() => readProblemV2Session(state)).toThrow('INVALID_SESSION')
})

it.each(['collecting', 'sufficient_simple_problem'])('stores explicit semantic status %s, never deriving it from the same input/message count', async (status) => {
  const result = await replay(output({ actionPlan: plan([confirmed()], [input()], { status, reason: status === 'collecting' ? 'Other important areas remain unresolved.' : 'One narrow assessment decision covers the stated problem; more targets would be filler.' }) }))
  expect(result.session.inputCollection.status).toBe(status)
  expect(result.diagnostics.actionPlan.currentDistinctInputCount).toBe(1)
})

it('rejects a simple-problem declaration unsupported by any captured input', async () => {
  const result = await replay(output({ actionPlan: plan([], [], { status: 'sufficient_simple_problem', reason: 'No inputs' }) }))
  expect(result.session.inputCollection.status).toBe('collecting')
  expect(result.diagnostics.backendResult.actionPlan.errors[0].reason).toBe('UNSUPPORTED_SIMPLE_PROBLEM_STATUS')
})

it('continues normal exploration without actionable aspects or fabricated collection status', async () => {
  const result = await replay(output({ questions: [{ text: 'What is currently difficult?', importanceConfirmation: null }] }))
  expect(result.session.actionPlanInputs).toEqual([])
  expect(result.session.inputCollection.status).toBe('collecting')
  expect(result.session.questions).toHaveLength(1)
})

it('uses a strict metadata contract and soft depth instructions, with no additional call', async () => {
  await replay(output())
  expect(provider).toHaveBeenCalledTimes(1)
  expect(facilitatorSchema.properties.questions.items.properties.importanceConfirmation.anyOf[0].required).toEqual(['directionId', 'directionIndex', 'anchor1', 'anchor10'])
  expect(facilitatorPrompt).toContain('soft guidance, never a count rule')
  expect(facilitatorPrompt).toContain('Use collecting when another question can materially improve the plan')
  expect(facilitatorPrompt).toContain('There is NO importance threshold')
})

it('marks an existing ordinary question as verification and preserves its priority despite explicit retirement', async () => {
  const state = contradictionState()
  state.questions = [question('verify', 'Which reporting description is current?')]; state.currentQuestionIds = ['verify']
  const result = await replay(output({ inconsistencies: [{ sources: [contradiction().evidenceForSideA[0], contradiction().evidenceForSideB[0]], question: state.questions[0].text }], questionDisposition: { retain: [], retire: ['verify'] } }), state)
  expect(result.session.questions[0]).toMatchObject({ id: 'verify', status: 'open', inconsistencyId: result.session.inconsistencies[0].id })
  expect(result.session.currentQuestionIds).toEqual(['verify'])
})

it('preserves valid independent semantics when no panel slot exists for a new candidate question', async () => {
  const state = session()
  state.questions = ['q1', 'q2', 'q3'].map((id) => question(id, `Useful question ${id}?`)); state.currentQuestionIds = ['q1', 'q2', 'q3']
  const result = await replay(output({ actionPlan: plan([direction()]), questions: [importanceQuestion()] }), state)
  expect(result.ok).toBe(true)
  expect(result.session.actionPlanDirections).toEqual([])
  expect(result.session.questions).toEqual(state.questions)
  expect(result.diagnostics.backendResult.actionPlan.errors).toContainEqual(expect.objectContaining({ reason: 'NO_ADMITTED_IMPORTANCE_QUESTION' }))
})

it('does not admit input updates against a conflicting relation batch', async () => {
  const state = session()
  state.messages.push(message('replacement', 'The assessment does not matter. It is essential.'))
  const result = await replay(output({ supersessions: [
    { oldSource: importanceRef, newSource: ref('replacement', 'The assessment does not matter.') },
    { oldSource: importanceRef, newSource: ref('replacement', 'It is essential.') },
  ], actionPlan: plan([confirmed()], [input()]) }), state)
  expect(result.session.actionPlanDirections).toEqual([])
  expect(result.session.actionPlanInputs).toEqual([])
  expect(result.diagnostics.backendResult.actionPlan.errors).toContainEqual(expect.objectContaining({ reason: 'UNSAFE_SEMANTIC_UPDATES' }))
})

it('preserves pending operation and commits no candidate or input on provider failure; retry succeeds once', async () => {
  const state = session()
  provider.mockRejectedValueOnce(new Error('Provider unavailable'))
  const failed = await runProblemV2({ action: 'retry', session: state }, options)
  expect(failed.ok).toBe(false)
  expect(failed.session.pendingOperation).toEqual({ operation: 'facilitate' })
  expect(failed.session.actionPlanDirections).toEqual([])
  expect(provider).toHaveBeenCalledTimes(1)
  const recovered = await replay(output({ actionPlan: plan([confirmed()], [input()]) }), failed.session)
  expect(recovered.ok).toBe(true)
  expect(recovered.session.actionPlanInputs).toHaveLength(1)
  expect(provider).toHaveBeenCalledTimes(2)
})

it('does not infer simplicity from two admitted inputs, even across many user messages', async () => {
  const state = session()
  state.messages.push(message('u2', 'Mentoring is important.'))
  for (let index = 0; index < 8; index++) state.messages.push(message(`history${index}`, 'We still have unresolved contractual responsibilities.'))
  const dirs = [confirmed(), confirmed({ statement: 'Mentoring capacity', contextEvidence: [ref('u2', 'Mentoring is important.')], importanceEvidence: [ref('u2', 'Mentoring is important.')] })]
  for (const status of ['collecting', 'sufficient_simple_problem']) {
    const result = await replay(output({ actionPlan: plan(dirs, dirs.map((d, index) => input([source('confirmed_direction', null, index)], { statement: d.statement })), { status, reason: 'Explicit model judgment; backend checks structure only.' }) }), state)
    expect(result.session.inputCollection.status).toBe(status)
    expect(result.diagnostics.actionPlan.currentDistinctInputCount).toBe(2)
  }
})

it('validates every executable semantic fixture session without assigning it a semantic verdict', async () => {
  const { problemV2ActionPlanSemanticCases } = await import('../fixtures/problemV2ActionPlanSemantics.mjs')
  for (const fixture of problemV2ActionPlanSemanticCases) {
    const state = { ...createProblemV2Session('en'), ...(fixture.session || {}) }
    expect(() => readProblemV2Session(state), fixture.name).not.toThrow()
    expect(fixture.expected.length).toBeGreaterThan(0)
  }
})

it('carries a numeric reply through interpreter confirmation cards and the single facilitator call', async () => {
  const first = await replay(output({ actionPlan: plan([direction()]), questions: [importanceQuestion()] }))
  const q = first.session.questions[0], d = first.session.actionPlanDirections[0]
  respond({ kind: 'substantive', interpretations: [{ text: 'Assessment matters to the hiring decision.' }] })
  const review = await runProblemV2({ action: 'message', session: first.session, content: '8', replyToQuestionId: q.id }, options)
  expect(review.session.interpretations[0].status).toBe('pending')
  expect(review.session.actionPlanDirections[0].status).toBe('candidate')
  expect(provider).toHaveBeenCalledTimes(2)
  const answer = review.session.messages.at(-1)
  respond(output({ actionPlan: plan([confirmed({ directionId: d.id, importanceEvidence: [ref(answer.id, '8')] })], [input([source('confirmed_direction', d.id, null)])]) }))
  const captured = await runProblemV2({ action: 'decide', session: review.session, interpretationId: review.session.interpretations[0].id, decision: 'accept' }, options)
  expect(captured.session.actionPlanInputs).toHaveLength(1)
  expect(captured.session.interpretations[0].status).toBe('confirmed')
  expect(captured.session.actionPlanDirections[0].importanceEvidence).toEqual([ref(answer.id, '8')])
  expect(provider.mock.calls.map(([args]) => args.model)).toEqual(['gpt-6-astra', 'gpt-4.1-mini', 'gpt-6-astra'])
  expect(provider).toHaveBeenCalledTimes(3)
})
