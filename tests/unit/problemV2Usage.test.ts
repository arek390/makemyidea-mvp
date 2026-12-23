import { afterEach, expect, it, vi } from 'vitest'
import { estimateProblemV2Cost, normalizeProblemV2Usage, problemV2PricingRegistry } from '../../src/lib/server/makemyproblem-v2/problemV2Pricing.js'
import { aggregateProblemV2Usage, readProblemV2Usage } from '../../src/lib/server/makemyproblem-v2/problemV2Usage.js'
import { createProblemV2Session } from '../../src/lib/server/makemyproblem-v2/problemV2Session.js'
import { runProblemV2 } from '../../src/lib/server/makemyproblem-v2/problemV2Flow.js'
import { facilitateProblemV2 } from '../../src/lib/server/makemyproblem-v2/problemV2Facilitator.js'
import { getProblemV2FacilitatorModel } from '../../src/lib/server/makemyproblem-v2/problemV2Model.js'

const options = { apiKey: 'test', aiSupportEnabled: true }
const output = { contradictions: [], supersessions: [], inconsistencies: [], resolutions: [], questions: [], exploredAreas: [] }
const raw = (input = 10000, cached = 4000, writes = 2000, output = 1000) => ({ prompt_tokens: input, completion_tokens: output, total_tokens: input + output,
  prompt_tokens_details: { cached_tokens: cached, cache_write_tokens: writes }, completion_tokens_details: { reasoning_tokens: 700 } })
const response = (model, usage = raw(), content = JSON.stringify(output), service_tier = 'default') => new Response(JSON.stringify({ model, service_tier, choices: [{ message: { content }, finish_reason: 'stop' }], usage }), { status: 200 })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

it.each([['gpt-6-astra', 0.119], ['gpt-6-sol', 0.0238], ['gpt-6-luna', 0.00119]])('prices %s per category without double counting', (model, expected) => {
  // (10k - 4k cache reads - 2k cache writes) full-price input.
  const usage = normalizeProblemV2Usage(raw())
  const cost = estimateProblemV2Cost(model, usage)
  expect(cost.estimatedCostUsd).toBeCloseTo(expected, 9)
  expect(cost.pricingStatus).toBe('estimated')
  expect(cost.pricing.version).toBe('2026-09-27')
  expect(usage.totalTokens).toBe(11000)
  expect(usage.reasoningTokens).toBe(700) // already part of 1,000 output tokens
  expect(usage.rawUsage).toEqual(raw())
})

it('uses input minus cached reads when no cache-write category was returned', () => {
  const usage = normalizeProblemV2Usage({ prompt_tokens: 10000, completion_tokens: 1000, prompt_tokens_details: { cached_tokens: 4000 } })
  expect(estimateProblemV2Cost('gpt-6-astra', usage).estimatedCostUsd).toBeCloseTo(0.114, 9)
  expect(usage.cacheWriteTokens).toBeNull()
})

it('does not assign reasoning or rejected prediction tokens an additional output charge', () => {
  const usage = normalizeProblemV2Usage({ ...raw(), completion_tokens_details: { reasoning_tokens: 700, rejected_prediction_tokens: 100 } })
  expect(estimateProblemV2Cost('gpt-6-sol', usage).estimatedCostUsd).toBeCloseTo(0.0238, 9)
})

it.each([272000, 272001])('uses request input rather than total/output tokens at boundary %i', (input) => {
  const usage = normalizeProblemV2Usage(raw(input, 4000, 2000, 30000))
  const cost = estimateProblemV2Cost('gpt-6-astra', usage)
  const long = input > 272000
  expect(cost.pricing.tier).toBe(long ? 'long' : 'short')
  expect(cost.estimatedCostUsd).toBeCloseTo(((input - 6000) * (long ? 20 : 10) + 4000 * (long ? 2 : 1) + 2000 * (long ? 25 : 12.5) + 30000 * (long ? 75 : 50)) / 1000000, 9)
})

it('sums mixed models per call; cumulative input over 272K does not trigger long pricing', () => {
  const calls = ['gpt-4.1-mini', 'gpt-6-astra', 'gpt-6-sol'].map((model, i) => {
    const usage = normalizeProblemV2Usage(raw(150000, 10000, 0))
    return { id: String(i), model, ...usage, ...estimateProblemV2Cost(model, usage) }
  })
  const total = aggregateProblemV2Usage(calls)
  expect(total.inputTokens).toBe(450000)
  expect(total.totalTokens).toBe(453000)
  expect(calls.every(({ pricing }) => pricing.tier === 'short')).toBe(true)
  expect(total.totalCostUsd).toBeCloseTo(calls.reduce((sum, call) => sum + call.estimatedCostUsd, 0), 9)
  expect(total.byModel.map(({ model }) => model)).toEqual(['gpt-4.1-mini', 'gpt-6-astra', 'gpt-6-sol'])
  expect(readProblemV2Usage(total).totalCostUsd).toBe(total.totalCostUsd)
})

it('keeps unknown model tokens but reports unavailable price, including unknown dated model IDs', () => {
  const usage = normalizeProblemV2Usage(raw())
  for (const model of ['unknown-model', 'gpt-6-astra-unknown-date']) {
    const cost = estimateProblemV2Cost(model, usage)
    expect(cost).toMatchObject({ estimatedCostUsd: null, pricingStatus: 'unavailable', pricingReason: 'UNKNOWN_MODEL_PRICE' })
    expect(aggregateProblemV2Usage([{ id: 'x', model, ...usage, ...cost }])).toMatchObject({ totalTokens: 11000, totalCostUsd: 0, unpricedCalls: 1, costComplete: false })
  }
})

it('preserves raw usage for audit, validates impossible counts, and declines unknown service tier pricing', () => {
  expect(estimateProblemV2Cost('gpt-6-astra', normalizeProblemV2Usage(null)).pricingReason).toBe('MISSING_USAGE')
  expect(estimateProblemV2Cost('gpt-6-astra', normalizeProblemV2Usage(raw(1000))).pricingReason).toBe('INVALID_USAGE')
  expect(estimateProblemV2Cost('gpt-6-astra', normalizeProblemV2Usage(raw()), 'fast').pricingReason).toBe('UNSUPPORTED_SERVICE_TIER')
  expect(problemV2PricingRegistry['gpt-6-sol'].long).toEqual({ input: 4, cachedInput: 0.4, cacheWrite: 5, output: 15 })
})

it('captures actual model, raw usage and per-call pricing through the real HTTP/router boundary', async () => {
  vi.stubEnv('PROBLEM_V2_FACILITATOR_MODEL', 'gpt-6-astra')
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response('gpt-6-sol'))
  const session = { ...createProblemV2Session('pl'), pendingOperation: { operation: 'facilitate' } }
  const result = await runProblemV2({ action: 'retry', session }, options)
  expect(result.ok).toBe(true)
  const record = result.session.aiUsage.calls[0]
  expect(record).toMatchObject({ model: 'gpt-6-sol', responseModel: 'gpt-6-sol', requestedModel: 'gpt-6-astra', inputTokens: 10000, cachedInputTokens: 4000, cacheWriteTokens: 2000, outputTokens: 1000, reasoningTokens: 700, totalTokens: 11000, pricingStatus: 'estimated' })
  expect(record.rawUsage).toEqual(raw())
  expect(record.estimatedCostUsd).toBeCloseTo(0.0238, 9)
  expect(fetch).toHaveBeenCalledTimes(1)
})

it.each(['not JSON', ''])('retains billable usage for malformed/empty output %s without fallback', async (content) => {
  vi.stubEnv('PROBLEM_V2_FACILITATOR_MODEL', 'gpt-6-sol')
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response('gpt-6-sol', raw(), content))
  const result = await facilitateProblemV2(createProblemV2Session(), options)
  expect(result.call.success).toBe(false)
  expect(result.call.rawUsage).toEqual(raw())
  expect(result.call.estimatedCostUsd).toBeCloseTo(0.0238, 9)
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('reports missing usage for provider failure rather than inventing a zero bill', async () => {
  vi.stubEnv('PROBLEM_V2_FACILITATOR_MODEL', 'gpt-6-sol')
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('model access denied', { status: 403 }))
  const result = await facilitateProblemV2(createProblemV2Session(), options)
  expect(result.call).toMatchObject({ success: false, estimatedCostUsd: null, pricingReason: 'MISSING_USAGE', inputTokens: null, rawUsage: null })
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('uses the existing env for Sol, retains Astra default and keeps interpreter mini with request parity', async () => {
  vi.stubEnv('PROBLEM_V2_FACILITATOR_MODEL', '')
  expect(getProblemV2FacilitatorModel()).toBe('gpt-6-astra')
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const body = JSON.parse(String(init?.body))
    return response(body.model, raw(10000, 4000, 0), JSON.stringify(body.response_format.json_schema.name === 'problem_v2_interpret' ? { kind: 'substantive', interpretations: [] } : output))
  })
  const session = createProblemV2Session('en')
  await facilitateProblemV2(session, options)
  vi.stubEnv('PROBLEM_V2_FACILITATOR_MODEL', 'gpt-6-sol')
  await facilitateProblemV2(session, options)
  const [astra, sol] = fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
  expect(sol).not.toHaveProperty('temperature')
  expect(sol).not.toHaveProperty('max_tokens')
  expect(sol.max_completion_tokens).toBe(astra.max_completion_tokens)
  expect(sol.messages).toEqual(astra.messages)
  expect(sol.response_format).toEqual(astra.response_format)
  await runProblemV2({ action: 'message', language: 'en', content: 'A problem.' }, options)
  const interpreter = JSON.parse(String(fetch.mock.calls[2][1]?.body))
  expect(interpreter).toMatchObject({ model: 'gpt-4.1-mini', max_tokens: 3000, temperature: 0.7 })
})
