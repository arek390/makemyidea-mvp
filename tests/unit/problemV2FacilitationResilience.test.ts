import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { runProblemV2 } from '../../src/lib/server/makemyproblem-v2/problemV2Flow.js'
import { readProblemV2Session } from '../../src/lib/server/makemyproblem-v2/problemV2Session.js'
import { getFacilitationLimits, PROBLEM_V2_REQUEST_BUDGET_MS } from '../../src/lib/server/makemyproblem-v2/problemV2FacilitationTransport.js'
import { createVClampFixtureSession } from '../fixtures/problemV2ProblemModel.mjs'

// Real transport adapter, router, validator and state application. Only HTTP is
// mocked; timers exercise the actual AbortController deadlines without live API.
const options = { apiKey: 'test-key', aiSupportEnabled: true }
const now = '2026-10-09T10:00:00Z'
function session() {
  const value = createVClampFixtureSession()
  value.questions = [
    { id: 'current-q', text: 'Jak wygląda kontakt?', status: 'open', createdAt: now },
    { id: 'old-q', text: 'Jaki czujnik?', status: 'retired', createdAt: now },
  ]
  value.currentQuestionIds = ['current-q']
  value.pendingOperation = { operation: 'facilitate' }
  return value
}
function output(questions = ['Co zmienia się podczas dokręcania?']) {
  return {
    problemInsights: [], facilitationDecision: { activity: 'EXPLORE', reason: 'Wyjaśnić warunki pomiaru.' },
    contradictions: [], supersessions: [], inconsistencies: [], resolutions: [],
    questions: questions.map((text) => ({ text, importanceConfirmation: null, testsInsightId: null, testsInsightIndex: null })),
    exploredAreas: ['Kontakt'], questionDisposition: { retain: ['current-q'], retire: [] },
    actionPlan: { directions: [], inputs: [], collection: { status: 'collecting', reason: null } },
  }
}
function response(data: unknown = output(), model = 'gpt-6-astra', finishReason = 'stop') {
  return new Response(JSON.stringify({ model,
    choices: [{ finish_reason: finishReason, message: { content: typeof data === 'string' ? data : JSON.stringify(data) } }],
    usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100, prompt_tokens_details: { cached_tokens: 0 }, completion_tokens_details: { reasoning_tokens: 20 } },
  }), { status: 200, headers: { 'x-request-id': 'request-success' } })
}
function abortable(signal: AbortSignal) {
  return new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }))
}
const hang = async (_url: unknown, init: RequestInit) => abortable(init.signal!)
function hangBody(status = 200) {
  return async (_url: unknown, init: RequestInit) => ({
    ok: status === 200, status, headers: new Headers({ 'x-request-id': 'request-body' }),
    json: () => abortable(init.signal!), text: () => abortable(init.signal!),
  }) as Response
}
const retry = (state = session(), extra = {}) => runProblemV2({ action: 'retry', session: state }, { ...options, ...extra })
const stateWithoutUsage = (value) => {
  const state = { ...value }
  delete state.aiUsage
  return state
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(now))
  for (const key of ['PROBLEM_V2_FACILITATOR_MODEL', 'PROBLEM_V2_FACILITATION_TOTAL_MS', 'PROBLEM_V2_FACILITATION_RESERVE_MS', 'PROBLEM_V2_FACILITATION_PRIMARY_MS', 'PROBLEM_V2_FACILITATION_FALLBACK_MS']) vi.stubEnv(key, '')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

it.each(['fetch', 'body', 'http-error-body'])('Astra %s timeout falls back once with identical messages/schema and commits once', async (phase) => {
  const original = session()
  const before = structuredClone(original)
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(phase === 'fetch' ? hang : hangBody(phase === 'body' ? 200 : 503))
    .mockResolvedValueOnce(response(output(), 'gpt-4.1-mini'))
  const promise = retry(original)
  await vi.advanceTimersByTimeAsync(25_000)
  const result = await promise
  expect(result.ok).toBe(true)
  expect(fetch).toHaveBeenCalledTimes(2)
  const [primary, fallback] = fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
  expect([primary.model, fallback.model]).toEqual(['gpt-6-astra', 'gpt-4.1-mini'])
  expect(fallback.messages).toEqual(primary.messages)
  expect(fallback.response_format).toEqual(primary.response_format)
  expect(primary).toMatchObject({ max_completion_tokens: 3000 })
  expect(primary).not.toHaveProperty('temperature')
  expect(fallback).toMatchObject({ max_tokens: 3000, temperature: 0.7 })
  expect(original).toEqual(before)
  expect(result.session.interpretations).toEqual(before.interpretations)
  expect(result.session.questions.slice(0, 2)).toEqual(before.questions)
  expect(result.session.questions).toHaveLength(3)
  expect(result.session.currentQuestionIds).toEqual(['current-q', result.session.questions[2].id])
  expect(result.session.messages).toHaveLength(before.messages.length + 1)
  expect(result.session.messages.at(-1).content).toBe(output().questions[0].text)
  expect(result.session.pendingOperation).toBeNull()
  expect(result.diagnostics.backendResult.questionsApplied).toBe(1)
  const call = result.diagnostics.facilitatorCall
  expect(call).toMatchObject({ primaryModel: 'gpt-6-astra', resultModel: 'gpt-4.1-mini', attemptCount: 2, fallbackReason: 'TIMEOUT', finishReason: 'stop', validation: { structure: 'passed', semantic: 'passed' } })
  expect(call.attempts[0]).toMatchObject({ attempt: 1, latencyMs: 25_000, error: 'TIMEOUT', transportStatus: 'failed', estimatedCostUsd: null, inputTokens: null, validation: { structure: 'not_run', semantic: 'not_run' }, providerError: { code: 'OPENAI_REQUEST_TIMEOUT' } })
  expect(call.attempts[0].providerDiagnostics.timeoutSource).toBe('callOpenAIChat.setTimeout')
  expect(call.attempts[0].providerRequestId).toBe(phase === 'fetch' ? null : 'request-body')
  expect(call.attempts[1]).toMatchObject({ attempt: 2, model: 'gpt-4.1-mini', finishReason: 'stop', inputTokens: 1000, outputTokens: 100, reasoningTokens: 20, transportStatus: 'succeeded' })
  expect(call.attempts[1].estimatedCostUsd).toBeGreaterThan(0)
  expect(result.session.aiUsage.calls).toHaveLength(2)
  expect(result.session.aiUsage.calls.map((c) => c.model)).toEqual(['gpt-6-astra', 'gpt-4.1-mini'])
  expect(result.session.aiUsage.unpricedCalls).toBe(1)
  expect(result.session.aiUsage.costComplete).toBe(false)
  expect(result.diagnostics.backendResult.validationErrors).toEqual([])
  expect(result.diagnostics.legacySemanticFunctionsCalled).toEqual([])
  readProblemV2Session(result.session)
  expect(vi.getTimerCount()).toBe(0)
})

it('both timeouts retain state, block new messages and allow retry without duplicate application', async () => {
  const original = session()
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(hang)
  const pending = retry(original)
  await vi.advanceTimersByTimeAsync(40_000)
  const failed = await pending
  expect(failed.error).toBe('TIMEOUT')
  expect(stateWithoutUsage(failed.session)).toEqual(stateWithoutUsage(original))
  expect(failed.diagnostics.facilitatorCall).toMatchObject({ attemptCount: 2, resultModel: null, fallbackReason: 'TIMEOUT', operationLatencyMs: 40_000 })
  expect(failed.diagnostics.facilitatorCall.attempts.map((a) => a.latencyMs)).toEqual([25_000, 15_000])
  expect(failed.diagnostics.backendResult).toMatchObject({ validationErrors: [], questionsApplied: 0, contradictionsAdmitted: 0, facilitationDecision: null })
  expect(failed.session.aiUsage.calls.every((c) => c.estimatedCostUsd === null)).toBe(true)
  expect(failed.session.aiUsage.unpricedCalls).toBe(2)
  readProblemV2Session(failed.session)
  const blocked = await runProblemV2({ action: 'message', content: 'Nowe dane', session: failed.session }, options)
  expect(blocked.error).toBe('RETRY_REQUIRED')
  expect(fetch).toHaveBeenCalledTimes(2)
  fetch.mockResolvedValueOnce(response())
  const recovered = await retry(failed.session)
  expect(recovered.ok).toBe(true)
  expect(recovered.session.questions).toHaveLength(original.questions.length + 1)
  expect(recovered.session.messages).toHaveLength(original.messages.length + 1)
  expect(recovered.session.interpretations).toEqual(original.interpretations)
  expect(recovered.session.aiUsage.calls).toHaveLength(3)
  expect(recovered.session.pendingOperation).toBeNull()
  const repeatedRetry = await retry(recovered.session)
  expect(repeatedRetry.error).toBe('NOTHING_TO_RETRY')
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(repeatedRetry.session.messages).toEqual(recovered.session.messages)
})

it.each([0, 1])('successful Astra with %i new questions never invokes fallback', async (count) => {
  const original = session()
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response(output(count ? ['Nowe pytanie?'] : [])))
  const result = await retry(original)
  expect(result.ok).toBe(true)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(result.diagnostics.facilitatorCall).toMatchObject({ attemptCount: 1, fallbackReason: null, resultModel: 'gpt-6-astra' })
  expect(result.session.messages.length - original.messages.length).toBe(count)
  expect(result.session.questions.length - original.questions.length).toBe(count)
  expect(result.session.pendingOperation).toBeNull()
  if (!count) expect(result.session.currentQuestionIds).toEqual(original.currentQuestionIds)
})

it.each([
  ['json', '{broken', 'PARSE_ERROR'],
  ['schema', { ...output(), questions: null }, 'INVALID_FACILITATOR_OUTPUT'],
])('rejects mini %s failure without a third attempt or state mutation', async (_kind, data, error) => {
  const original = session()
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(hang).mockResolvedValueOnce(response(data, 'gpt-4.1-mini'))
  const pending = retry(original)
  await vi.advanceTimersByTimeAsync(25_000)
  const failed = await pending
  expect(failed.error).toBe(error)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(stateWithoutUsage(failed.session)).toEqual(stateWithoutUsage(original))
  expect(failed.diagnostics.facilitatorCall.attempts[1]).toMatchObject({ success: false, transportStatus: 'succeeded', transportError: null, validation: { structure: 'failed', semantic: 'not_run' } })
  expect(failed.session.aiUsage.calls[1].success).toBe(false)
})

it('mini semantic rejections use the ordinary evidence validator while independent questions survive', async () => {
  const data = { ...output(), contradictions: [{ sideA: 'A', sideB: 'B', reason: 'Conflict', evidenceForSideA: [{ messageId: 'v0', quote: 'Fabricated evidence' }], evidenceForSideB: [{ messageId: 'v1', quote: 'Also fabricated' }] }] }
  vi.spyOn(globalThis, 'fetch').mockImplementationOnce(hang).mockResolvedValueOnce(response(data, 'gpt-4.1-mini'))
  const pending = retry()
  await vi.advanceTimersByTimeAsync(25_000)
  const result = await pending
  expect(result.ok).toBe(true)
  expect(result.session.contradictions).toEqual([])
  expect(result.diagnostics.backendResult.rejectedContradictions).toHaveLength(1)
  expect(result.diagnostics.backendResult.questionsApplied).toBe(1)
  expect(result.diagnostics.facilitatorCall.validation).toEqual({ structure: 'passed', semantic: 'with_rejections' })
})

it.each([400, 401, 403, 404, 429, 500])('HTTP %i does not trigger fallback or schema validation', async (status) => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status }))
  const result = await retry()
  expect(result.error).toBe('API_HTTP_ERROR')
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(result.diagnostics.backendResult.validationErrors).toEqual([])
  expect(result.diagnostics.facilitatorCall.validation).toEqual({ structure: 'not_run', semantic: 'not_run' })
})

it('network error is separate from validation and does not trigger fallback', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'))
  const result = await retry()
  expect(result.error).toBe('TRANSPORT_ERROR')
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(result.diagnostics.backendResult.validationErrors).toEqual([])
})

it('malformed HTTP JSON is a structure error, not a transport failure', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('invalid HTTP JSON', { status: 200 }))
  const result = await retry()
  expect(result.error).toBe('PARSE_ERROR')
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(result.diagnostics.facilitatorCall).toMatchObject({ transportStatus: 'succeeded', transportError: null, validation: { structure: 'failed', semantic: 'not_run' } })
})

it.each(['json', 'schema'])('invalid Astra %s does not trigger fallback', async (kind) => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response(kind === 'json' ? '{broken' : { questions: [] }))
  const result = await retry()
  expect(result.ok).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(result.diagnostics.facilitatorCall.fallbackReason).toBeNull()
})

it('refusal is reported explicitly without fallback or semantic validation', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ model: 'gpt-6-astra', choices: [{ finish_reason: 'stop', message: { content: null, refusal: 'Refused' } }] }), { status: 200 }))
  const result = await retry()
  expect(result.error).toBe('REFUSED_RESPONSE')
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(result.diagnostics.facilitatorCall.validation).toEqual({ structure: 'failed', semantic: 'not_run' })
})

it('explicitly configured non-Astra primary does not trigger the Astra fallback policy', async () => {
  vi.stubEnv('PROBLEM_V2_FACILITATOR_MODEL', 'gpt-4.1-mini')
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(hang)
  const pending = retry()
  await vi.advanceTimersByTimeAsync(25_000)
  const result = await pending
  expect(result.error).toBe('TIMEOUT')
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(result.diagnostics.facilitatorCall).toMatchObject({ attemptCount: 1, primaryModel: 'gpt-4.1-mini', fallbackReason: null })
})

it('a syntactically valid but truncated payload cannot be committed', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response(output(), 'gpt-6-astra', 'length'))
  const original = session()
  const result = await retry(original)
  expect(result.error).toBe('TRUNCATED_RESPONSE')
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(stateWithoutUsage(result.session)).toEqual(stateWithoutUsage(original))
  expect(result.diagnostics.facilitatorCall).toMatchObject({ finishReason: 'length', transportStatus: 'succeeded', validation: { structure: 'failed', semantic: 'not_run' } })
})

it('reserves response time within a request partly consumed by earlier work', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(hang)
  const pending = retry(session(), { requestDeadlineAt: Date.now() + 25_000 })
  await vi.advanceTimersByTimeAsync(20_000)
  const result = await pending
  expect(result.diagnostics.facilitatorCall.attempts.map((a) => a.timeoutMs)).toEqual([10_000, 10_000])
  expect(result.diagnostics.facilitatorCall.budget).toMatchObject({ effectiveTotalMs: 25_000, reserveMs: 5_000 })
  expect(result.diagnostics.facilitatorCall.operationLatencyMs).toBe(20_000)
})

it('exhausted request budget returns a resumable session without issuing a request', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch')
  const original = session()
  const result = await retry(original, { requestDeadlineAt: Date.now() + 5_000 })
  expect(result.error).toBe('FACILITATION_BUDGET_EXHAUSTED')
  expect(fetch).not.toHaveBeenCalled()
  expect(result.diagnostics.facilitatorCall.attemptCount).toBe(0)
  expect(result.session).toEqual(original)
})

it('keeps interpreter at 35 seconds and shares the remaining HTTP budget with both facilitator attempts', async () => {
  const original = session()
  original.pendingOperation = null
  const fetch = vi.spyOn(globalThis, 'fetch')
    .mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30_000))
      return response({ kind: 'substantive', interpretations: [] }, 'gpt-4.1-mini')
    }).mockImplementation(hang)
  const pending = runProblemV2({ action: 'message', session: original, content: 'Dodatkowa informacja.' }, options)
  await vi.advanceTimersByTimeAsync(55_000)
  const result = await pending
  expect(result.error).toBe('TIMEOUT')
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).response_format.json_schema.name)).toEqual(['problem_v2_interpret', 'problem_v2_facilitate', 'problem_v2_facilitate'])
  expect(result.diagnostics.interpreterCall).toMatchObject({ success: true, latencyMs: 30_000 })
  expect(result.diagnostics.facilitatorCall.attempts.map((a) => a.timeoutMs)).toEqual([12_500, 12_500])
  expect(result.session.messages).toHaveLength(original.messages.length + 1)
  expect(result.session.interpretations).toEqual(original.interpretations)
  expect(result.session.pendingOperation).toEqual({ operation: 'facilitate' })
})

it('interpreter timeout still occurs at 35 seconds with no fallback', async () => {
  const original = session()
  original.pendingOperation = null
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(hang)
  const pending = runProblemV2({ action: 'message', session: original, content: 'Nowa informacja.' }, options)
  await vi.advanceTimersByTimeAsync(34_999)
  expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  const result = await pending
  expect(result.error).toBe('TIMEOUT')
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(result.session.pendingOperation.operation).toBe('interpret')
  expect(result.diagnostics.facilitatorCall).toBeNull()
})

it('a successful interpreter with four interpretations is not repeated by fallback', async () => {
  const original = session()
  original.pendingOperation = null
  const interpretations = Array.from({ length: 4 }, (_, i) => ({ text: `Nowa interpretacja ${i}` }))
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response({ kind: 'substantive', interpretations }, 'gpt-4.1-mini'))
    .mockImplementationOnce(hang).mockResolvedValueOnce(response(output(), 'gpt-4.1-mini'))
  let result = await runProblemV2({ action: 'message', session: original, content: 'Nowe dane pomiarowe.' }, options)
  const ids = result.session.interpretations.filter((i) => i.status === 'pending').map((i) => i.id)
  for (const id of ids.slice(0, 3)) result = await runProblemV2({ action: 'decide', session: result.session, interpretationId: id, decision: 'accept' }, options)
  expect(fetch).toHaveBeenCalledTimes(1)
  const pending = runProblemV2({ action: 'decide', session: result.session, interpretationId: ids[3], decision: 'accept' }, options)
  await vi.advanceTimersByTimeAsync(25_000)
  const recovered = await pending
  expect(recovered.ok).toBe(true)
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(recovered.session.interpretations.filter((i) => ids.includes(i.id)).map((i) => i.status)).toEqual(Array(4).fill('confirmed'))
  expect(recovered.session.messages.filter((m) => m.content === 'Nowe dane pomiarowe.')).toHaveLength(1)
  expect(recovered.session.pendingOperation).toBeNull()
})

it('configuration changes cap both attempts within the total budget', async () => {
  vi.stubEnv('PROBLEM_V2_FACILITATION_TOTAL_MS', '20000')
  vi.stubEnv('PROBLEM_V2_FACILITATION_PRIMARY_MS', '50000')
  vi.stubEnv('PROBLEM_V2_FACILITATION_FALLBACK_MS', '50000')
  vi.spyOn(globalThis, 'fetch').mockImplementation(hang)
  const pending = retry()
  await vi.advanceTimersByTimeAsync(15_000)
  const result = await pending
  expect(result.diagnostics.facilitatorCall.attempts.map((a) => a.timeoutMs)).toEqual([7_500, 7_500])
  expect(result.diagnostics.facilitatorCall.operationLatencyMs).toBe(15_000)
})

it('reads bounded configuration and keeps the request ceiling aligned with Vercel', () => {
  expect(getFacilitationLimits()).toEqual({ totalMs: 45_000, reserveMs: 5_000, primaryMs: 25_000, fallbackMs: 15_000 })
  vi.stubEnv('PROBLEM_V2_FACILITATION_TOTAL_MS', '30000')
  vi.stubEnv('PROBLEM_V2_FACILITATION_PRIMARY_MS', '12000')
  vi.stubEnv('PROBLEM_V2_FACILITATION_FALLBACK_MS', '8000')
  expect(getFacilitationLimits()).toEqual({ totalMs: 30_000, reserveMs: 5_000, primaryMs: 12_000, fallbackMs: 8_000 })
  vi.stubEnv('PROBLEM_V2_FACILITATION_TOTAL_MS', '70000')
  vi.stubEnv('PROBLEM_V2_FACILITATION_PRIMARY_MS', 'NaN')
  expect(getFacilitationLimits()).toMatchObject({ totalMs: 45_000, primaryMs: 25_000 })
  const config = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'))
  expect(config.functions['api/problem_v2.js'].maxDuration * 1000).toBe(PROBLEM_V2_REQUEST_BUDGET_MS)
})
