import { beforeEach, expect, it, vi } from 'vitest'
import { runProblemV2 } from '../../src/lib/server/makemyproblem-v2/problemV2Flow.js'
import { createProblemV2Session, readProblemV2Session, summarizeProblemV2Session } from '../../src/lib/server/makemyproblem-v2/problemV2Session.js'
import { admitSemanticOutput, evidenceEligibility } from '../../src/lib/server/makemyproblem-v2/problemV2Evidence.js'
import { buildFacilitatorContext, facilitatorPrompt } from '../../src/lib/server/makemyproblem-v2/problemV2Facilitator.js'
import { problemV2Phase11Scenario } from '../fixtures/problemV2Semantics.mjs'

const { router } = vi.hoisted(() => ({ router: vi.fn() }))
vi.mock('../../llm/llmRouter.mjs', () => ({ runLlmTask: router }))
const options = { apiKey: 'test', aiSupportEnabled: true }
const createdAt = '2026-09-26T10:00:00Z'
const source = (message) => ({ messageId: message.id, quote: message.content })
const output = (extra = {}) => ({ contradictions: [], supersessions: [], inconsistencies: [], resolutions: [], questions: [{ text: 'What can change?' }], exploredAreas: [], ...extra })
const sessionWith = (...texts) => ({ ...createProblemV2Session('pl'), messages: texts.map((content, i) => ({ id: `u${i}`, content, role: 'user', kind: 'substantive', replyToQuestionId: null, createdAt })) })
function respond(data) {
  router.mockImplementationOnce(async (args) => {
    const content = JSON.stringify(typeof data === 'function' ? data(JSON.parse(args.input)) : data)
    args.onRawResponse({ content })
    return { ok: true, data: args.parseResponse(content), meta: { tokens: { input: 10, output: 10 } } }
  })
}
async function turn(session, questions, content = 'Additional information.', replyToQuestionId = null, extra = {}, kind = 'substantive') {
  respond({ kind, interpretations: [] })
  respond(output({ ...extra, questions: questions.map((text) => ({ text })) }))
  return runProblemV2({ action: 'message', session, content, replyToQuestionId }, options)
}
beforeEach(() => router.mockReset())

// Controlled proposals test state admission, NOT live semantic inference.
it.each([
  'Źle podałem wagę. Maksymalna masa wynosi 500 g.',
  'Poprzednia wartość była nieprawidłowa. Limit to 500 g.',
])('gives a validated correction priority over a same-pair issue: %s', async (correction) => {
  const session = sessionWith('Maksymalna masa elementu wynosi 200 g.', correction)
  const [oldSource, newSource] = session.messages.map(source)
  const question = 'Która masa jest poprawna: 200 g czy 500 g?'
  const result = await turn(session, [question, 'Co ogranicza wymiary elementu?'], 'Obudowa jest czerwona.', null, {
    supersessions: [{ oldSource, newSource }], inconsistencies: [{ sources: [oldSource, newSource], question }],
  })
  expect(result.ok).toBe(true)
  expect(result.session.supersessions).toHaveLength(1)
  expect(result.session.inconsistencies).toEqual([])
  expect(result.session.questions.map(({ text }) => text)).toEqual(['Co ogranicza wymiary elementu?'])
  expect(result.diagnostics.backendResult.ignoredInconsistencies[0].reason).toBe('PAIR_ALREADY_SUPERSEDED')
  expect(result.diagnostics.backendResult.rejectedQuestions[0].reason).toBe('PAIR_ALREADY_SUPERSEDED')
  expect(evidenceEligibility(result.session, oldSource).eligible).toBe(false)
  expect(evidenceEligibility(result.session, newSource).eligible).toBe(true)
})

it('does not suppress an unrelated issue or accept invalid references through correction precedence', () => {
  const session = sessionWith('Weight 200 g.', 'Wrong weight; use 500 g.', 'Temperature 80°C.', 'Temperature 120°C.')
  const refs = session.messages.map(source)
  const result = admitSemanticOutput(session, output({
    supersessions: [{ oldSource: refs[0], newSource: refs[1] }],
    inconsistencies: [{ sources: [refs[2], refs[3]], question: 'Which temperature?' }],
  }))
  expect(result.state.supersessions).toHaveLength(1)
  expect(result.state.inconsistencies).toHaveLength(1)
  const invalid = admitSemanticOutput(session, output({
    supersessions: [{ oldSource: refs[0], newSource: { ...refs[1], quote: 'Fabricated replacement.' } }],
    inconsistencies: [{ sources: [refs[0], refs[1]], question: 'Which weight?' }],
  }))
  expect(invalid.state.supersessions).toEqual([])
  expect(invalid.state.inconsistencies).toEqual([])
  expect(invalid.relationErrors[0].reason).toBe('SOURCE_QUOTE_NOT_FOUND')
})

it('does not silently resolve an existing same-pair issue without later user evidence', () => {
  const session = sessionWith('Limit 200 g.', 'Limit 500 g.')
  const [oldSource, newSource] = session.messages.map(source)
  const disputed = admitSemanticOutput(session, output({ inconsistencies: [{ sources: [oldSource, newSource], question: 'Which limit?' }] })).state
  const unsafe = admitSemanticOutput(disputed, output({ supersessions: [{ oldSource, newSource }] }))
  expect(unsafe.state.supersessions).toEqual([])
  expect(unsafe.state.inconsistencies[0].resolution).toBeNull()
  expect(unsafe.relationErrors[0].reason).toBe('SUPERSESSION_REQUIRES_ISSUE_RESOLUTION')
  disputed.messages.push({ id: 'clarification', role: 'user', kind: 'substantive', content: '500 g replaces the incorrect 200 g limit.', replyToQuestionId: null, createdAt })
  const resolved = admitSemanticOutput(disputed, output({
    supersessions: [{ oldSource, newSource }],
    resolutions: [{ issueId: disputed.inconsistencies[0].id, evidence: [source(disputed.messages.at(-1))], explanation: 'The user clarified which value replaces the earlier limit.' }],
  }))
  expect(resolved.state.supersessions).toHaveLength(1)
  expect(resolved.state.inconsistencies[0].resolution).not.toBeNull()
  expect(readProblemV2Session(resolved.state).inconsistencies[0].resolution).not.toBeNull()
})

it('replaces seven panels without counting unselected history as open; preserves history in model context', async () => {
  let session = createProblemV2Session()
  for (let t = 0; t < 7; t++) {
    const result = await turn(session, [0, 1, 2].map((i) => `Controlled fixture question ${t}-${i}?`))
    expect(result.ok).toBe(true)
    expect(result.diagnostics.session.questionsOpen).toBe(3)
    expect(result.diagnostics.session.questionsAnswered).toBe(0)
    expect(result.session.questions.filter(({ status }) => status === 'retired')).toHaveLength(t * 3)
    session = readProblemV2Session(result.session)
  }
  expect(session.questions).toHaveLength(21)
  expect(buildFacilitatorContext(session).questionHistory).toHaveLength(18)
  expect(buildFacilitatorContext(session).questionHistory.every(({ status }) => status === 'retired')).toBe(true)
  expect(router).toHaveBeenCalledTimes(14)
})

it('repairs old noncurrent open statuses on read and counts only current open questions even before repair', () => {
  const session = createProblemV2Session()
  session.questions = [0, 1].map((i) => ({ id: `q${i}`, text: `Question ${i}?`, status: 'open', createdAt }))
  session.currentQuestionIds = ['q1']
  expect(summarizeProblemV2Session(session).questionsOpen).toBe(1)
  const restored = readProblemV2Session(session)
  expect(restored.questions.map(({ status }) => status)).toEqual(['retired', 'open'])
  expect(readProblemV2Session(restored)).toEqual(restored)
})

it.each([1, 2])('keeps %i useful proposals after rejecting exact history and within-panel duplicates', async (count) => {
  const first = await turn(createProblemV2Session(), ['Can it change?'])
  const second = await turn(first.session, ['Can it change?', 'What obstructs access?', ...(count === 2 ? ['Who observes the variation?'] : ['What obstructs access?'])])
  expect(second.ok).toBe(true)
  expect(second.session.currentQuestionIds).toHaveLength(count)
  expect(second.session.questions.filter(({ text }) => text === 'Can it change?')).toHaveLength(1)
  expect(second.diagnostics.backendResult.rejectedQuestions[0]).toMatchObject({ reason: 'EXACT_QUESTION_ALREADY_ASKED', questionId: first.session.questions[0].id })
  expect(second.session.contradictions).toEqual([])
})

it('rejects a wholly repeated panel locally without mutation or automatic extra calls; a new turn can continue', async () => {
  const first = await turn(createProblemV2Session(), ['Can it change?'])
  const repeated = await turn(first.session, ['Can it change?'])
  expect(repeated.ok).toBe(true)
  expect(repeated.session.questions).toEqual(first.session.questions)
  expect(repeated.session.pendingOperation).toBeNull()
  expect(repeated.diagnostics.backendResult.questionsApplied).toBe(0)
  expect(router).toHaveBeenCalledTimes(4)
  const next = await turn(repeated.session, ['What obstructs access?'])
  expect(next.ok).toBe(true)
  expect(next.session.questions[0].status).toBe('retired')
})

it('prioritizes verification missing from model questions, retains its ID while open, and does not reopen a no-information answer', async () => {
  const session = sessionWith('Maksymalna temperatura pracy wynosi 80°C.', 'Maksymalna temperatura pracy wynosi 120°C.')
  const question = 'Jaka jest ostateczna maksymalna temperatura pracy: 80°C czy 120°C?'
  const first = await turn(session, ['How is position measured?', 'When does variation occur?', 'Can it be automated?'], 'Dalszy opis.', null, {
    inconsistencies: [{ sources: session.messages.map(source), question }],
  })
  expect(first.ok).toBe(true)
  const verification = first.session.questions.find(({ id }) => id === first.session.currentQuestionIds[0])
  expect(verification.text).toBe(question)
  expect(verification.inconsistencyId).toBe(first.session.inconsistencies[0].id)
  expect(first.diagnostics.questionState.surfacedVerifications).toEqual([{ questionId: verification.id, inconsistencyId: verification.inconsistencyId }])
  expect(first.session.currentQuestionIds).toHaveLength(3)
  const second = await turn(first.session, ['What parts can change?'])
  expect(second.session.currentQuestionIds[0]).toBe(verification.id)
  expect(second.session.questions.filter(({ text }) => text === question)).toHaveLength(1)
  const third = await turn(second.session, ['Who can measure the temperature?'], 'Nie wiem.', verification.id, {}, 'no_information')
  expect(third.ok).toBe(true)
  expect(third.session.questions.find(({ id }) => id === verification.id).status).toBe('answered')
  expect(third.session.inconsistencies[0].resolution).toBeNull()
  expect(third.diagnostics.questionState.surfacedVerifications).toEqual([])
  expect(third.diagnostics.session.questionsOpen).toBe(1)
})

it('substantive linked replies answer only their question; remaining unselected questions retire', async () => {
  const first = await turn(createProblemV2Session(), ['What can move?', 'What is fixed?', 'Who checks it?'])
  const selected = first.session.currentQuestionIds[1]
  const next = await turn(first.session, ['How is the fixed part attached?'], 'The base is fixed.', selected)
  expect(next.ok).toBe(true)
  expect(next.session.questions.slice(0, 3).map(({ status }) => status)).toEqual(['retired', 'answered', 'retired'])
  expect(next.diagnostics.session.questionsAnswered).toBe(1)
  expect(next.diagnostics.facilitatorCall.context.conversation.at(-1).replyToQuestionId).toBe(selected)
})

it('passes correction, conservative reason, semantic comparison and focused-diversity instructions in the same call', async () => {
  await turn(createProblemV2Session(), ['What prevents reporting?'])
  expect(router).toHaveBeenCalledTimes(2)
  const prompt = router.mock.calls[1][0].systemPrompt
  expect(prompt).toContain(facilitatorPrompt)
  for (const rule of ['Correction analysis MUST precede', 'NEVER emit an unresolved inconsistency for the same pair', 'Do not infer WHY an inability exists', 'Tools/procedures may be mentioned only when', 'compare EACH candidate semantically', 'compare that replacement again', 'linked tests may stay within a useful thread when they discriminate plausible explanations', 'Return one or two useful distinct questions', 'Do not force unrelated topics into a focused turn']) expect(prompt).toContain(rule)
})

it('runs the seven-turn regression through confirmation cards with persistent evidence and bounded open questions', async () => {
  let session = createProblemV2Session('pl')
  let contradictionId
  for (const [index, content] of problemV2Phase11Scenario.messages.entries()) {
    respond({ kind: 'substantive', interpretations: [{ text: content }] })
    const pending = await runProblemV2({ action: 'message', session, content }, options)
    expect(pending.diagnostics.facilitatorCall).toBeNull()
    const card = pending.session.interpretations.at(-1)
    expect(card.status).toBe('pending')
    respond((context) => {
      const users = context.conversation.filter(({ role }) => role === 'user')
      const extra = index === 2 ? { contradictions: [{
        sideA: users[1].content, sideB: users[2].content,
        reason: 'Operator powinien zgłosić problem w razie wątpliwości, ale przed zakończeniem operacji nie ma możliwości wykonania tego zgłoszenia.',
        evidenceForSideA: [source(users[1])], evidenceForSideB: [source(users[2])],
      }] } : index === 4 ? { supersessions: [{ oldSource: source(users[3]), newSource: source(users[4]) }] }
        : index === 6 ? { inconsistencies: [{ sources: [source(users[5]), source(users[6])], question: 'Czy maksymalna temperatura pracy to 80°C czy 120°C?' }] } : {}
      return output({ ...extra, questions: problemV2Phase11Scenario.exampleQuestions[index].map((text) => ({ text })) })
    })
    const result = await runProblemV2({ action: 'decide', session: pending.session, interpretationId: card.id, decision: 'accept' }, options)
    expect(result.ok).toBe(true)
    session = result.session
    expect(result.diagnostics.session.questionsOpen).toBeLessThanOrEqual(3)
    expect(result.diagnostics.session.questionsAnswered).toBe(0)
    if (index < 2) expect(session.contradictions).toEqual([])
    else {
      contradictionId ||= session.contradictions[0].id
      expect(session.contradictions).toHaveLength(1)
      expect(session.contradictions[0]).toMatchObject({ id: contradictionId, current: true })
    }
    if (index === 4) { expect(session.supersessions).toHaveLength(1); expect(session.inconsistencies).toEqual([]) }
  }
  expect(session.messages).toHaveLength(14)
  expect(session.supersessions).toHaveLength(1)
  expect(session.inconsistencies).toHaveLength(1)
  expect(session.questions.find(({ id }) => id === session.currentQuestionIds[0]).inconsistencyId).toBe(session.inconsistencies[0].id)
  expect(session.questions.filter(({ status }) => status === 'open')).toHaveLength(3)
  expect(new Set(session.questions.map(({ text }) => text)).size).toBe(session.questions.length)
  expect(router).toHaveBeenCalledTimes(14)
})
