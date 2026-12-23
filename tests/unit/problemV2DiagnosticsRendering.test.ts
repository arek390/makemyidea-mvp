import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { ProblemV2Usage } from '../../src/makemyproblem-v2/ProblemV2Usage'
import { ProblemV2Readiness } from '../../src/makemyproblem-v2/ProblemV2Readiness'
import { ProblemV2Diagnostics } from '../../src/makemyproblem-v2/ProblemV2Diagnostics'
import { createVClampFixtureSession } from '../fixtures/problemV2ProblemModel.mjs'
import { aggregateProblemV2Usage } from '../../src/lib/server/makemyproblem-v2/problemV2Usage.js'

it.each([true, false])('renders usage details, model breakdown and explicit unknown call reason (pl=%s)', (pl) => {
  const usage = aggregateProblemV2Usage([
    { id: 'astra-call', operation: 'problem_v2_facilitate', model: 'gpt-6-astra', inputTokens: 10000, cachedInputTokens: 4000, cacheWriteTokens: 2000, outputTokens: 1000, reasoningTokens: 700, totalTokens: 11000, estimatedCostUsd: 0.119 },
    { id: 'unknown-call', operation: 'problem_v2_facilitate', model: 'unknown-model', inputTokens: 100, cachedInputTokens: null, cacheWriteTokens: null, outputTokens: 30, totalTokens: 130, estimatedCostUsd: null, pricingReason: 'UNKNOWN_MODEL_PRICE' },
  ])
  const html = renderToStaticMarkup(createElement(ProblemV2Usage, { usage, pl }))
  for (const text of ['Input', 'Cached input', 'Output', 'Total tokens', 'Estimated cost', 'gpt-6-astra', 'unknown-model', 'unknown-call', 'UNKNOWN_MODEL_PRICE', '~$0.1190']) expect(html).toContain(text)
  expect(html).toContain(pl ? 'Szacowany koszt API' : 'Estimated API cost')
  expect(html).toContain(pl ? 'niepełny koszt' : 'partial cost')
})

it('does not label an entirely unpriced session zero dollars or hide historical accounting gaps', () => {
  const unknown = aggregateProblemV2Usage([{ id: 'x', model: 'unknown', inputTokens: 100, outputTokens: 30, totalTokens: 130, estimatedCostUsd: null, pricingReason: 'UNKNOWN_MODEL_PRICE' }])
  const html = renderToStaticMarkup(createElement(ProblemV2Usage, { usage: unknown, pl: false }))
  expect(html).toContain('cost unavailable')
  expect(html).not.toContain('~$0.0000')
  const old = { inputTokens: 200000, outputTokens: 29438, totalTokens: 229438, totalCostUsd: 0.0073, unpricedCalls: 19 }
  const migrated = renderToStaticMarkup(createElement(ProblemV2Usage, { usage: aggregateProblemV2Usage([], old), pl: true }))
  expect(migrated).toContain('brakujących kosztów nie można odtworzyć')
})

it.each([true, false])('renders readiness actions in the active language without claiming a generated plan (pl=%s)', (pl) => {
  const html = renderToStaticMarkup(createElement(ProblemV2Readiness, { pl, onAdd: () => {}, onPrepare: () => {}, preparing: false, prepared: true }))
  expect(html).toContain(pl ? 'Dodaj informację' : 'Add information')
  expect(html).toContain(pl ? 'Przygotuj plan' : 'Prepare plan')
  expect(html).toContain(pl ? 'Generowanie planu nie jest jeszcze dostępne' : 'Plan generation is not available yet')
})

it('distinguishes model inference, quoted evidence, status and explicit facilitation decision', () => {
  const session = createVClampFixtureSession()
  session.problemInsights = [{ id: 'h1', type: 'hypothesis', statement: 'A tentative working explanation.', status: 'supported', evidence: [{ messageId: 'v3', quote: session.messages[3].content }], createdAt: '2026-09-27T00:00:00Z' }]
  session.questions = [{ id: 'test-q', text: 'A discriminating test?', status: 'open', testsInsightId: 'h1', createdAt: '2026-09-27T00:00:00Z' }]
  session.currentQuestionIds = ['test-q']
  const diagnostics = { backendResult: { facilitationDecision: { activity: 'TEST', reason: 'Distinguish the plausible explanations.' } } }
  const html = renderToStaticMarkup(createElement(ProblemV2Diagnostics, { session, diagnostics: diagnostics as never, onClear: () => {}, pl: false }))
  for (const text of ['Model synthesis / inference', 'supported does not mean a hypothesis is proven', 'hypothesis', 'supported', 'Evidence:', 'test-q', 'Distinguish the plausible explanations.', 'sufficient_for_plan:']) expect(html).toContain(text)
})

it.each([true, false])('renders both facilitator attempts and never formats missing attempt cost as zero (pl=%s)', (pl) => {
  const session = createVClampFixtureSession()
  const attempts = [
    { attempt: 1, requestedModel: 'gpt-6-astra', responseModel: null, latencyMs: 25000, error: 'TIMEOUT', transportStatus: 'failed', validation: { structure: 'not_run', semantic: 'not_run' }, finishReason: null, inputTokens: null, outputTokens: null, reasoningTokens: null, estimatedCostUsd: null },
    { attempt: 2, requestedModel: 'gpt-4.1-mini', responseModel: 'gpt-4.1-mini', latencyMs: 2000, error: null, transportStatus: 'succeeded', validation: { structure: 'passed', semantic: 'passed' }, finishReason: 'stop', inputTokens: 1000, outputTokens: 100, reasoningTokens: 0, estimatedCostUsd: 0.00056 },
  ]
  const diagnostics = { facilitatorCall: { primaryModel: 'gpt-6-astra', resultModel: 'gpt-4.1-mini', attemptCount: 2, fallbackReason: 'TIMEOUT', attempts } }
  const html = renderToStaticMarkup(createElement(ProblemV2Diagnostics, { session, diagnostics: diagnostics as never, onClear: () => {}, pl }))
  for (const text of ['gpt-6-astra', 'gpt-4.1-mini', '25000', '2000', 'TIMEOUT', 'finish_reason', 'stop', 'not_run', '~$0.000560', pl ? 'niedostępny' : 'unavailable']) expect(html).toContain(text)
  expect(html).not.toContain('~$0.000000')
})
