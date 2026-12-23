import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runProblemV2 } from '../../src/lib/server/makemyproblem-v2/problemV2Flow.js'
import { facilitateProblemV2 } from '../../src/lib/server/makemyproblem-v2/problemV2Facilitator.js'
import handler from '../../api/problem_v2.js'

const { router, legacy } = vi.hoisted(() => ({ router: vi.fn(), legacy: vi.fn(() => { throw new Error('Legacy semantic function called') }) }))
vi.mock('../../llm/llmRouter.mjs', () => ({ runLlmTask: router }))
vi.mock('../../src/lib/server/engine2ContradictionDetector.js', () => new Proxy({}, { get: () => legacy }))
vi.mock('../../src/lib/server/engine2TensionPanelQuestionGenerator.js', () => new Proxy({}, { get: () => legacy }))
vi.mock('../../src/lib/server/engine2PanelQuestionGenerator.js', () => new Proxy({}, { get: () => legacy }))
vi.mock('../../src/lib/server/engine2ContradictionEvidence.js', () => new Proxy({}, { get: () => legacy }))
vi.mock('../../src/lib/server/engine2ReadinessEvaluator.js', () => new Proxy({}, { get: () => legacy }))

const options = { apiKey: 'test', aiSupportEnabled: true }
const interpretation = { kind: 'substantive', interpretations: [{ text: 'Musi pasować do obecnego interfejsu.' }] }
const output = (n = 1, next = false) => ({
  exploredAreas: [],
  contradictions: [], supersessions: [], inconsistencies: [], resolutions: [],
  questions: Array.from({ length: n }, (_, i) => ({ text: next ? [`Jak można sprawdzić kompatybilność?`, `Co ogranicza termin wdrożenia?`][i] : `Który element ${i + 1} może się zmienić?` })),
})
function respond(data: unknown) {
  router.mockImplementationOnce(async (args) => {
    const content = JSON.stringify(data)
    args.onRawResponse({ content })
    return { ok: true, data: args.parseResponse(content), meta: { modelUsed: 'gpt-4.1-mini', tokens: { input: 100, cachedInput: 20, output: 30 } } }
  })
}
async function start() {
  respond(interpretation)
  return runProblemV2({ action: 'message', language: 'pl', content: 'Zachowajmy obecny interfejs.' }, options)
}
async function confirm(session, n = 1) {
  respond(output(n))
  return runProblemV2({ action: 'decide', session, interpretationId: session.interpretations[0].id, decision: 'accept' }, options)
}

beforeEach(() => { vi.clearAllMocks(); router.mockReset() })

describe('MakeMyProblem V2 vertical slice', () => {
  it('creates pending interpretations from a message with backend IDs and no facilitator call', async () => {
    const result = await start()
    expect(result.ok).toBe(true)
    expect(result.session.messages[0]).toMatchObject({ role: 'user', content: 'Zachowajmy obecny interfejs.' })
    expect(result.session.interpretations[0]).toMatchObject({ status: 'pending', sourceMessageId: result.session.messages[0].id })
    expect(result.session.questions).toEqual([])
    expect(router).toHaveBeenCalledTimes(1)
    expect(router.mock.calls[0][0].task).toBe('problem_v2_interpret')
  })

  it('blocks facilitator, retry and a new message while interpretations are pending', async () => {
    const { session } = await start()
    await expect(facilitateProblemV2(session, options)).rejects.toThrow('PENDING_INTERPRETATIONS')
    for (const action of ['retry', 'message']) {
      const result = await runProblemV2({ action, session, content: 'Nowa wiadomość' }, options)
      expect(result.error).toBe('PENDING_INTERPRETATIONS')
      expect(result.session).toEqual(session)
    }
    expect(router).toHaveBeenCalledTimes(1)
  })

  it('accept confirms and the final decision starts the facilitator', async () => {
    const { session } = await start()
    const result = await confirm(session)
    expect(result.ok).toBe(true)
    expect(result.session.interpretations[0].status).toBe('confirmed')
    expect(router.mock.calls[1][0].task).toBe('problem_v2_facilitate')
    expect(result.session.questions).toHaveLength(1)
    expect(session.interpretations[0].status).toBe('pending')
  })

  it('waits for every decision; change confirms edited text and reject excludes it', async () => {
    respond({ kind: 'substantive', interpretations: [{ text: 'Pierwsza' }, { text: 'Druga' }] })
    const first = await runProblemV2({ action: 'message', language: 'pl', content: 'Opis' }, options)
    const changed = await runProblemV2({ action: 'decide', session: first.session, interpretationId: first.session.interpretations[0].id, decision: 'change', text: 'Poprawiona' }, options)
    expect(router).toHaveBeenCalledTimes(1)
    expect(changed.session.interpretations[0]).toMatchObject({ text: 'Poprawiona', status: 'confirmed' })
    respond(output())
    const rejected = await runProblemV2({ action: 'decide', session: changed.session, interpretationId: changed.session.interpretations[1].id, decision: 'reject' }, options)
    expect(rejected.session.interpretations[1].status).toBe('rejected')
    expect(rejected.diagnostics.facilitatorCall.context.interpretationContext).toEqual([expect.objectContaining({ text: 'Poprawiona', editedByUser: true, status: 'confirmed' }), expect.objectContaining({ text: 'Druga', status: 'rejected' })])
  })

  it.each([1, 2, 3])('applies %i questions with backend-generated IDs and preserves raw diagnostics', async (n) => {
    const { session } = await start()
    const result = await confirm(session, n)
    const { questions, contradictions } = result.session
    expect(questions).toHaveLength(n)
    expect(result.session.currentQuestionIds).toEqual(questions.map((q) => q.id))
    const ids = [result.session.id, ...result.session.messages.map((m) => m.id), ...result.session.interpretations.map((i) => i.id), ...questions.map((q) => q.id), ...contradictions.map((t) => t.id)]
    expect(new Set(ids).size).toBe(ids.length)
    ids.forEach((id) => expect(id).toMatch(/^[a-f0-9-]{36}$/))
    expect(questions[0]).not.toHaveProperty('tensionRef')
    expect(result.diagnostics).toMatchObject({ semanticPath: 'makemyproblem_v2', legacySemanticFunctionsCalled: [], backendResult: { questionsGenerated: n, questionsApplied: n, contradictionCandidates: [], contradictionsAdmitted: 0 } })
    expect(result.diagnostics.facilitatorCall).toMatchObject({ operation: 'problem_v2_facilitate', model: 'gpt-4.1-mini', inputTokens: 100, outputTokens: 30, success: true, rawOutput: JSON.stringify(output(n)) })
    expect(result.diagnostics.facilitatorCall.latencyMs).toBeGreaterThanOrEqual(0)
    expect(result.session.aiUsage).toMatchObject({ totalTokens: 260, inputTokens: 200, outputTokens: 60, unpricedCalls: 0 })
    expect(result.session.aiUsage.totalCostUsd).toBeCloseTo(0.000164)
    expect(legacy).not.toHaveBeenCalled()
  })

  it('sends full chronological conversation and explicit question-answer text on the next iteration', async () => {
    const { session } = await start()
    const firstRound = await confirm(session, 2)
    const question = firstRound.session.questions[1]
    respond({ kind: 'substantive', interpretations: [{ text: 'Kolor może się zmienić.' }] })
    const answer = await runProblemV2({ action: 'message', session: firstRound.session, content: 'Tylko kolor.', replyToQuestionId: question.id }, options)
    expect(answer.session.messages.at(-1)).toMatchObject({ replyToQuestionId: question.id, content: 'Tylko kolor.' })
    expect(answer.session.questions[1].status).toBe('answered')
    expect(router.mock.calls[2][0].input).toContain(question.text)
    respond(output(1, true))
    const next = await runProblemV2({ action: 'decide', session: answer.session, interpretationId: answer.session.interpretations.at(-1).id, decision: 'accept' }, options)
    const context = next.diagnostics.facilitatorCall.context
    expect(context.conversation.map((m) => m.content)).toEqual(['Zachowajmy obecny interfejs.', output(2).questions.map((q) => q.text).join('\n\n'), 'Tylko kolor.'])
    expect(context.conversation[2].replyToQuestion).toBe(question.text)
    expect(context.currentQuestions).toHaveLength(1)
    expect(context.currentQuestions[0].status).toBe('open')
    expect(context.questionHistory).toEqual([expect.objectContaining({ text: question.text, status: 'answered' })])
    expect(next.session.questions).toHaveLength(3)
    expect(next.session.currentQuestionIds).toHaveLength(1)
    const args = router.mock.calls[3][0]
    expect(args.skipPreprocess).toBe(true)
    expect(args.maxInputChars).toBe(args.input.length)
    expect(JSON.parse(args.input)).toEqual(context)
    expect(args.sessionId).toBeUndefined()
  })

  it.each([null, undefined])('preserves an independent message without assigning it to a question (%s)', async (replyToQuestionId) => {
    const { session } = await start()
    const firstRound = await confirm(session, 2)
    respond({ kind: 'substantive', interpretations: [] })
    respond(output(1, true))
    const next = await runProblemV2({
      action: 'message', session: firstRound.session, content: 'Dodatkowo wdrożenie musi zakończyć się w maju.', replyToQuestionId,
    }, options)
    expect(next.ok).toBe(true)
    expect(next.session.messages.at(-2).replyToQuestionId).toBeNull()
    expect(next.session.questions.slice(0, 2)).toEqual(firstRound.session.questions.map((q) => ({ ...q, status: 'retired' })))
    expect(JSON.parse(router.mock.calls[2][0].input).replyToQuestion).toBeNull()
    expect(next.diagnostics.facilitatorCall.context.conversation.at(-1)).toMatchObject({
      role: 'user', content: 'Dodatkowo wdrożenie musi zakończyć się w maju.', replyToQuestion: null,
    })
    expect(next.diagnostics.facilitatorCall.context.currentQuestions.every((q) => q.status === 'open')).toBe(true)
  })

  it('keeps a valid question when other candidates fail technical validation, without filling', async () => {
    const { session } = await start()
    respond({ ...output(), questions: [{ text: '' }, ...output().questions, { text: 'Nieznane napięcie?' }] })
    const result = await runProblemV2({ action: 'decide', session, interpretationId: session.interpretations[0].id, decision: 'accept' }, options)
    expect(result.session.questions).toHaveLength(2)
    expect(result.diagnostics.backendResult).toMatchObject({ questionsGenerated: 3, questionsApplied: 2 })
    expect(router).toHaveBeenCalledTimes(2)
    expect(legacy).not.toHaveBeenCalled()
  })

  it('permits zero contradictions and an independent question', async () => {
    const { session } = await start()
    respond({ contradictions: [], supersessions: [], inconsistencies: [], resolutions: [], questions: [{ text: 'Co najbardziej utrudnia zmianę?' }], exploredAreas: [] })
    const result = await runProblemV2({ action: 'decide', session, interpretationId: session.interpretations[0].id, decision: 'accept' }, options)
    expect(result.ok).toBe(true)
    expect(result.session.contradictions).toEqual([])
    expect(result.session.questions).toHaveLength(1)
  })

  it('retains confirmed decisions and existing questions/contradictions on facilitator failure, then retries', async () => {
    const { session } = await start()
    const first = await confirm(session)
    respond(interpretation)
    const message = await runProblemV2({ action: 'message', session: first.session, content: 'Nowy wymóg' }, options)
    respond({ ...output(), questions: null })
    const failed = await runProblemV2({ action: 'decide', session: message.session, interpretationId: message.session.interpretations.at(-1).id, decision: 'accept' }, options)
    expect(failed.ok).toBe(false)
    expect(failed.session.questions).toEqual(first.session.questions)
    expect(failed.session.contradictions).toEqual(first.session.contradictions)
    expect(failed.session.interpretations.at(-1).status).toBe('confirmed')
    expect(failed.session.pendingOperation).toEqual({ operation: 'facilitate' })
    expect(failed.diagnostics.backendResult.questionsApplied).toBe(0)
    respond(output(2, true))
    const retried = await runProblemV2({ action: 'retry', session: failed.session }, options)
    expect(retried.ok).toBe(true)
    expect(retried.session.currentQuestionIds).toHaveLength(2)
    expect(retried.session.pendingOperation).toBeNull()
    expect(legacy).not.toHaveBeenCalled()
  })

  it('retains the message on interpreter provider failure and retry does not duplicate it', async () => {
    router.mockResolvedValueOnce({ ok: false, meta: { errorCategory: 'TIMEOUT' } })
    const failed = await runProblemV2({ action: 'message', language: 'pl', content: 'Mój opis' }, options)
    expect(failed.session.messages).toHaveLength(1)
    expect(failed.session.pendingOperation.operation).toBe('interpret')
    expect(failed.diagnostics.interpreterCall.error).toBe('TIMEOUT')
    expect(failed.diagnostics.facilitatorCall).toBeNull()
    respond(interpretation)
    const retry = await runProblemV2({ action: 'retry', session: failed.session }, options)
    expect(retry.session.messages).toHaveLength(1)
    expect(retry.session.interpretations).toHaveLength(1)
    expect(retry.session.pendingOperation).toBeNull()
    expect(legacy).not.toHaveBeenCalled()
  })

  it('runs the facilitator immediately when interpretation returns no pending items', async () => {
    respond({ kind: 'substantive', interpretations: [] }); respond(output())
    const result = await runProblemV2({ action: 'message', language: 'pl', content: 'Opis' }, options)
    expect(result.ok).toBe(true)
    expect(result.session.questions).toHaveLength(1)
  })

  it('rejects invalid question references without a model call or state mutation', async () => {
    const { session } = await start()
    const confirmed = await confirm(session)
    const result = await runProblemV2({ action: 'message', session: confirmed.session, content: 'Tak', replyToQuestionId: 'missing' }, options)
    expect(result.error).toBe('INVALID_QUESTION_REFERENCE')
    expect(result.session).toEqual(confirmed.session)
    expect(router).toHaveBeenCalledTimes(2)
  })

  it('endpoint rejects non-POST and invalid sessions; does not truncate large input', async () => {
    for (const [req, status] of [
      [{ method: 'GET' }, 405],
      [{ method: 'POST', body: { session: { id: 'old-session' }, action: 'retry' } }, 400],
      [{ method: 'POST', body: { content: 'a'.repeat(250001) } }, 413],
    ]) {
      const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() }
      await handler(req, res)
      expect(res.status).toHaveBeenCalledWith(status)
    }
    expect(router).not.toHaveBeenCalled()
  })
})
