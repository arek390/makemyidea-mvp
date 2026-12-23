import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { runProblemV2 } from '../../src/lib/server/makemyproblem-v2/problemV2Flow.js'

const { provider } = vi.hoisted(() => ({ provider: vi.fn() }))
vi.mock('../../src/lib/server/openaiClient.js', () => ({
  callOpenAIChat: provider,
  buildSafeOpenAiErrorDiagnostic: () => ({ errorCategory: 'PROVIDER_ERROR' }),
}))

beforeEach(() => { provider.mockReset(); vi.stubEnv('PROBLEM_V2_FACILITATOR_MODEL', '') })
afterEach(() => vi.unstubAllEnvs())

it('uses the real shared router with V2 schemas, no preprocessing, and retains exact raw output and usage', async () => {
  const rawOutput = '{\n "contradictions": [], "supersessions": [], "inconsistencies": [], "resolutions": [], "questions": [{"text":"Co może się zmienić?"}], "exploredAreas": []\n}'
  provider.mockResolvedValueOnce({
    content: '{"kind":"substantive","interpretations":[{"text":"Kompatybilność jest wymagana."}]}',
    usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
  }).mockResolvedValueOnce({
    content: rawOutput,
    usage: { prompt_tokens: 200, completion_tokens: 50, total_tokens: 250, prompt_tokens_details: { cached_tokens: 40 } },
  })
  const options = { apiKey: 'test', aiSupportEnabled: true }
  const first = await runProblemV2({ action: 'message', language: 'pl', content: 'Potrzebujemy kompatybilności.' }, options)
  const next = await runProblemV2({ action: 'decide', session: first.session, interpretationId: first.session.interpretations[0].id, decision: 'accept' }, options)
  expect(next.ok).toBe(true)
  expect(provider).toHaveBeenCalledTimes(2)
  const args = provider.mock.calls[1][0]
  expect(provider.mock.calls[0][0].model).toBe('gpt-4.1-mini')
  expect(args.model).toBe('gpt-6-astra')
  expect(args.responseFormat.json_schema.name).toBe('problem_v2_facilitate')
  expect(args.responseFormat.json_schema.strict).toBe(true)
  expect(args.messages[0].content).not.toMatch(/TRIZ|contradiction matrix/i)
  expect(args.messages[0].content).toContain('informal singular second person')
  expect(args.messages[1].content).toContain(JSON.stringify(next.diagnostics.facilitatorCall.context))
  expect(next.diagnostics.facilitatorCall.rawOutput).toBe(rawOutput)
  expect(next.session.aiUsage.totalTokens).toBe(370)
  // Per-call standard pricing: mini + Astra, with cache reads subtracted.
  expect(next.session.aiUsage.totalCostUsd).toBeCloseTo(0.004212, 8)
  expect(next.session.aiUsage.unpricedCalls).toBe(0)
})

it('disabled AI produces no fabricated interpretations or questions', async () => {
  const result = await runProblemV2({ action: 'message', language: 'pl', content: 'Opis problemu' }, { apiKey: 'test', aiSupportEnabled: false })
  expect(result.ok).toBe(false)
  expect(result.error).toBe('AI_DISABLED')
  expect(result.session.messages).toHaveLength(1)
  expect(result.session.interpretations).toEqual([])
  expect(result.session.questions).toEqual([])
  expect(provider).not.toHaveBeenCalled()
})

it('overrides only the facilitator model through the existing router', async () => {
  vi.stubEnv('PROBLEM_V2_FACILITATOR_MODEL', 'facilitator-ab-model')
  const outputs = [
    { kind: 'substantive', interpretations: [] },
    { contradictions: [], supersessions: [], inconsistencies: [], resolutions: [], questions: [{ text: 'Co może się zmienić?' }], exploredAreas: [] },
    { kind: 'clarification_request', interpretations: [] },
    { reply: 'Pytanie dotyczy elementów interfejsu.' },
  ]
  for (const data of outputs) provider.mockResolvedValueOnce({ content: JSON.stringify(data), usage: { prompt_tokens: 10, completion_tokens: 10 } })
  const options = { apiKey: 'test', aiSupportEnabled: true }
  const first = await runProblemV2({ action: 'message', language: 'pl', content: 'Potrzebujemy kompatybilności.' }, options)
  const clarified = await runProblemV2({ action: 'message', session: first.session, content: 'O jakie elementy chodzi?', replyToQuestionId: first.session.currentQuestionIds[0] }, options)
  expect(first.ok).toBe(true)
  expect(clarified.ok).toBe(true)
  expect(provider.mock.calls.map(([args]) => args.model)).toEqual(['gpt-4.1-mini', 'facilitator-ab-model', 'gpt-4.1-mini', 'gpt-4.1-mini'])
  expect(first.diagnostics.facilitatorCall.model).toBe('facilitator-ab-model')
})
