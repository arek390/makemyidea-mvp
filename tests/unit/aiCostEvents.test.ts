import { beforeEach, describe, expect, it, vi } from 'vitest'

const { calculateOpenAIUsageCostMock } = vi.hoisted(() => ({
  calculateOpenAIUsageCostMock: vi.fn(async () => ({
    usage_cost_usd: 0.001,
    usage_cost_pln: 0.004,
    pricing_source: 'test',
  })),
}))

vi.mock('../../src/lib/server/openaiPricing.js', () => ({
  calculateOpenAIUsageCost: calculateOpenAIUsageCostMock,
  resolveFxUsdPln: () => 4,
}))

import { recordSessionAiUsageEvent } from '../../src/lib/server/aiCostEvents.js'

describe('AI cost events', () => {
  beforeEach(() => {
    calculateOpenAIUsageCostMock.mockClear()
  })

  it('prices usage events when only attemptedModel is present after token recalculation', async () => {
    const insert = vi.fn(async () => ({ error: null }))
    const supabaseAdmin = {
      schema: vi.fn(() => ({
        from: vi.fn(() => ({ insert })),
      })),
    }

    await recordSessionAiUsageEvent(supabaseAdmin as never, {
      sessionId: 'session-1',
      actionKey: 'engine2',
      meta: {
        attemptedModel: 'gpt-4.1-mini',
        tokens: { input: 20, output: 10, total: 30 },
      },
    })

    expect(calculateOpenAIUsageCostMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      model: 'gpt-4.1-mini',
      tokensInput: 20,
      tokensOutput: 10,
    }))
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      model: 'gpt-4.1-mini',
      model_used: 'gpt-4.1-mini',
      tokens_input: 20,
      tokens_output: 10,
      usage_cost_usd: 0.001,
      usage_cost_pln: 0.004,
    }))
  })
})
