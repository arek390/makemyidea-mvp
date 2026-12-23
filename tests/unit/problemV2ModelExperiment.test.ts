import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { callOpenAIChat } from '../../src/lib/server/openaiClient.js'
import { runProblemV2 } from '../../src/lib/server/makemyproblem-v2/problemV2Flow.js'
import { buildFacilitatorContext, facilitateProblemV2, facilitatorPrompt, facilitatorSchema } from '../../src/lib/server/makemyproblem-v2/problemV2Facilitator.js'
import { createProblemV2Session } from '../../src/lib/server/makemyproblem-v2/problemV2Session.js'

// Real client/router, mocked HTTP only: no live model success is implied.
const options = { apiKey: 'test-key', aiSupportEnabled: true }
const output = { contradictions: [], supersessions: [], inconsistencies: [], resolutions: [], questions: [], exploredAreas: [] }
const trace = JSON.parse(readFileSync(new URL('../../docs/debug/problem-v2-phase1.1-invalid-facilitator-output.json', import.meta.url), 'utf8'))
function capturedSession() {
  const context = trace.facilitatorCall.context
  return {
    ...createProblemV2Session('pl'), ...trace.semanticState,
    messages: context.conversation, interpretations: context.interpretationContext,
    questions: [...context.questionHistory, ...context.currentQuestions],
    currentQuestionIds: context.currentQuestions.map(({ id }) => id), exploredAreas: context.exploredAreas,
  }
}
function successfulResponse(model, data = output) {
  return new Response(JSON.stringify({ id: 'mock-completion', model, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(data) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }), { status: 200, headers: { 'x-request-id': 'mock-request' } })
}
beforeEach(() => vi.stubEnv('PROBLEM_V2_FACILITATOR_MODEL', ''))
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

it('keeps interpretation on mini and selects Astra only for the facilitator, with no extra call', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(successfulResponse('gpt-4.1-mini', {
    kind: 'substantive', interpretations: [{ text: 'Pozycja musi być w zakresie ±2 mm.' }],
  })).mockResolvedValueOnce(successfulResponse('gpt-6-astra'))
  const pending = await runProblemV2({ action: 'message', language: 'pl', content: 'Pozycja musi być w zakresie ±2 mm.' }, options)
  expect(fetch).toHaveBeenCalledTimes(1)
  const result = await runProblemV2({ action: 'decide', session: pending.session, interpretationId: pending.session.interpretations[0].id, decision: 'accept' }, options)
  expect(result.ok).toBe(true)
  expect(fetch).toHaveBeenCalledTimes(2)
  const requests = fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
  expect(requests[0]).toMatchObject({ model: 'gpt-4.1-mini', temperature: 0.7, max_tokens: 3000 })
  expect(requests[0]).not.toHaveProperty('max_completion_tokens')
  expect(requests[1]).toMatchObject({ model: 'gpt-6-astra', max_completion_tokens: 3000 })
  expect(requests[1]).not.toHaveProperty('max_tokens')
  expect(requests[1]).not.toHaveProperty('temperature')
  expect(pending.diagnostics.interpreterCall.model).toBe('gpt-4.1-mini')
  expect(result.diagnostics.facilitatorCall).toMatchObject({ model: 'gpt-6-astra', success: true, error: null })
})

it('sends byte-identical semantic messages and schema for mini versus Astra; only model, temperature and token parameter name differ', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => successfulResponse(JSON.parse(String(init?.body)).model))
  const session = capturedSession()
  vi.stubEnv('PROBLEM_V2_FACILITATOR_MODEL', 'gpt-4.1-mini')
  await facilitateProblemV2(session, options)
  vi.stubEnv('PROBLEM_V2_FACILITATOR_MODEL', '')
  await facilitateProblemV2(session, options)
  const [before, after] = fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
  expect(before.model).toBe('gpt-4.1-mini')
  expect(before.temperature).toBe(0.7)
  expect(after.model).toBe('gpt-6-astra')
  expect(after).not.toHaveProperty('temperature')
  expect(before).not.toHaveProperty('max_completion_tokens')
  expect(after).not.toHaveProperty('max_tokens')
  expect(after.max_completion_tokens).toBe(3000)
  expect(after.max_completion_tokens).toBe(before.max_tokens)
  const { model: beforeModel, temperature, max_tokens, ...beforeRest } = before
  const { model: afterModel, max_completion_tokens, ...afterRest } = after
  expect(JSON.stringify(afterRest)).toBe(JSON.stringify(beforeRest))
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://api.openai.com/v1/chat/completions', 'https://api.openai.com/v1/chat/completions'])
})

// The ActionPlanInput feature intentionally changes semantics. The byte-identical
// model-comparison test above still protects request parity; old semantic hashes
// no longer describe this feature's baseline.
it('exposes the expanded collection contract without changing the model transport', () => {
  expect(facilitatorSchema.properties).toHaveProperty('actionPlan')
  expect(facilitatorSchema.properties).toHaveProperty('questionDisposition')
  expect(buildFacilitatorContext(capturedSession())).toHaveProperty('actionPlanState')
  expect(facilitatorPrompt).toContain('There is NO importance threshold')
})

it.each([undefined, 0, 0.25, 1])('preserves the mini request temperature setting: %s', async (temperature) => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(successfulResponse('gpt-4.1-mini'))
  await callOpenAIChat({ apiKey: 'test-key', model: 'gpt-4.1-mini', messages: [{ role: 'user', content: 'Test' }], temperature })
  const request = JSON.parse(String(fetch.mock.calls[0][1]?.body))
  expect(request.temperature).toBe(temperature ?? 0.7)
  expect(request.max_tokens).toBe(800)
  expect(request).not.toHaveProperty('max_completion_tokens')
})

it.each([undefined, 1234, 3000])('forwards the Astra token budget as max_completion_tokens: %s', async (maxTokens) => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(successfulResponse('gpt-6-astra'))
  await callOpenAIChat({ apiKey: 'test-key', model: 'gpt-6-astra', messages: [{ role: 'user', content: 'Test' }], maxTokens, temperature: 0.25 })
  const request = JSON.parse(String(fetch.mock.calls[0][1]?.body))
  expect(request.max_completion_tokens).toBe(maxTokens ?? 800)
  expect(request).not.toHaveProperty('max_tokens')
  expect(request).not.toHaveProperty('temperature')
})

it.each([
  [404, 'model_not_found', 'The model gpt-6-astra does not exist or you do not have access to it.'],
  [403, 'model_not_allowed', 'The project is not permitted to use gpt-6-astra.'],
  [400, 'unsupported_parameter', 'Unsupported parameter for gpt-6-astra.'],
])('exposes HTTP %i provider errors with no fallback or extra request', async (status, code, message) => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: { type: 'invalid_request_error', code, message } }), { status: Number(status) }))
  const session = { ...createProblemV2Session('pl'), pendingOperation: { operation: 'facilitate' } }
  const result = await runProblemV2({ action: 'retry', session }, options)
  expect(result.ok).toBe(false)
  expect(result.error).toBe('API_HTTP_ERROR')
  expect(result.diagnostics.facilitatorCall).toMatchObject({ model: 'gpt-6-astra', success: false, error: 'API_HTTP_ERROR', providerError: { status, code: 'OPENAI_REQUEST_FAILED' } })
  expect(result.diagnostics.facilitatorCall.providerError.message).toContain(message)
  expect(result.diagnostics.facilitatorCall.providerError.message).toContain(code)
  expect(result.session.pendingOperation).toEqual({ operation: 'facilitate' })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(JSON.parse(String(fetch.mock.calls[0][1]?.body)).model).toBe('gpt-6-astra')
})

it('reports the provider response model instead of falsely labelling a different model Astra', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(successfulResponse('gpt-4.1-mini'))
  const result = await facilitateProblemV2(capturedSession(), options)
  expect(JSON.parse(String(fetch.mock.calls[0][1]?.body)).model).toBe('gpt-6-astra')
  expect(result.call.success).toBe(true)
  expect(result.call.model).toBe('gpt-4.1-mini')
  expect(fetch).toHaveBeenCalledTimes(1)
})
