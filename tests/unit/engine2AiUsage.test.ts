import { describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mergeUsage } from '../../llm/llmRouter.mjs'
import { buildEngine2UserFriendlyTensionList } from '../../src/engine2/Engine2Page'
import {
  aggregateEngine2AiUsage,
  createEmptyEngine2AiUsage,
  formatEngine2SessionAiUsageSummary,
} from '../../src/engine2/aiUsage'
import {
  calculateOpenAIUsageCost,
  calculateOpenAIUsageCostDetailed,
  loadLocalOpenAIPricingEnv,
} from '../../src/lib/server/openaiPricing.js'

const supabaseWithSnapshot = (snapshot: Record<string, unknown> | null) => ({
  schema: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({
              order: () => ({
                limit: () => ({
                  maybeSingle: async () => ({ data: snapshot, error: null }),
                }),
              }),
            }),
          }),
        }),
      }),
    }),
  }),
})

describe('Engine 2 AI usage ledger', () => {
  it('aggregates tokens, cached input and breakdowns by operation, model and user turn', () => {
    const usage = aggregateEngine2AiUsage([
      {
        usageEventId: 'event-1',
        providerCallId: 'call-1',
        userMessageId: 'u1',
        turnId: 't1',
        operation: 'analyze_message',
        model: 'gpt-test',
        inputTokens: 100,
        cachedInputTokens: 30,
        outputTokens: 20,
        totalTokens: 150,
        estimatedCostUsd: 0.001,
        pricingStatus: 'priced',
        pricingSnapshotId: 1,
        createdAt: '2026-09-06T10:00:00.000Z',
      },
      {
        usageEventId: 'event-2',
        providerCallId: 'call-2',
        userMessageId: 'u1',
        turnId: 't1',
        operation: 'generate_panel_questions',
        model: 'gpt-test',
        inputTokens: 50,
        cachedInputTokens: 10,
        outputTokens: 15,
        totalTokens: 75,
        estimatedCostUsd: 0.002,
        pricingStatus: 'priced',
        pricingSnapshotId: 1,
        createdAt: '2026-09-06T10:00:01.000Z',
      },
    ])

    expect(usage).toMatchObject({
      providerCalls: 2,
      inputTokens: 150,
      cachedInputTokens: 40,
      outputTokens: 35,
      totalTokens: 225,
      estimatedCostUsd: 0.003,
      pricingStatus: 'priced',
      pricingIncomplete: false,
    })
    expect(usage.byOperation).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'analyze_message', calls: 1, cachedInputTokens: 30 }),
      expect.objectContaining({ key: 'generate_panel_questions', calls: 1, cachedInputTokens: 10 }),
    ]))
    expect(usage.byModel).toEqual([expect.objectContaining({ key: 'gpt-test', calls: 2 })])
    expect(usage.byUserTurn).toEqual([expect.objectContaining({ key: 'u1', calls: 2, totalTokens: 225 })])
    expect(usage.providerCallLedger).toHaveLength(2)
  })

  it('dedupes repeated usageEventId but counts retry with a new providerCallId', () => {
    const base = {
      userMessageId: 'u1',
      turnId: 't1',
      operation: 'analyze_message',
      model: 'gpt-test',
      inputTokens: 10,
      cachedInputTokens: 0,
      outputTokens: 5,
      totalTokens: 15,
      estimatedCostUsd: 0.001,
      pricingStatus: 'priced' as const,
      pricingSnapshotId: 1,
      createdAt: '2026-09-06T10:00:00.000Z',
    }
    const usage = aggregateEngine2AiUsage([
      { ...base, usageEventId: 'event-1', providerCallId: 'call-1' },
      { ...base, usageEventId: 'event-1', providerCallId: 'call-1' },
      { ...base, usageEventId: 'event-2', providerCallId: 'call-2' },
    ])

    expect(usage.providerCalls).toBe(2)
    expect(usage.inputTokens).toBe(20)
    expect(usage.outputTokens).toBe(10)
  })

  it('sums priced provider calls and keeps a separate tension detection cost', () => {
    const usage = aggregateEngine2AiUsage([
      {
        usageEventId: 'event-analyze',
        providerCallId: 'call-analyze',
        userMessageId: 'u1',
        turnId: 't1',
        operation: 'analyze_message',
        model: 'gpt-4.1-mini',
        inputTokens: 1000,
        cachedInputTokens: 0,
        outputTokens: 500,
        totalTokens: 1500,
        estimatedCostUsd: 0.0012,
        pricingStatus: 'priced',
        pricingSnapshotId: 1,
        createdAt: '2026-09-06T10:00:00.000Z',
      },
      {
        usageEventId: 'event-tension',
        providerCallId: 'call-tension',
        userMessageId: 'u1',
        turnId: 't1',
        operation: 'tension_detection',
        model: 'gpt-4.1-mini',
        inputTokens: 4046,
        cachedInputTokens: 0,
        outputTokens: 925,
        totalTokens: 4971,
        estimatedCostUsd: 0.0030984,
        pricingStatus: 'priced',
        pricingSnapshotId: 1,
        createdAt: '2026-09-06T10:00:01.000Z',
      },
    ])

    expect(usage).toMatchObject({
      providerCalls: 2,
      totalTokens: 6471,
      pricingStatus: 'priced',
      pricingIncomplete: false,
    })
    expect(usage.estimatedCostUsd).toBeCloseTo(0.0042984)
    expect(usage.byOperation).toEqual(expect.arrayContaining([
      expect.objectContaining({
        key: 'tension_detection',
        totalTokens: 4971,
        estimatedCostUsd: expect.closeTo(0.0030984),
      }),
    ]))
  })

  it('keeps token usage but marks missing pricing as unknown and incomplete', () => {
    const usage = aggregateEngine2AiUsage([
      {
        usageEventId: 'event-1',
        providerCallId: 'call-1',
        userMessageId: 'u1',
        turnId: 't1',
        operation: 'analyze_message',
        model: 'gpt-test',
        inputTokens: 100,
        cachedInputTokens: 10,
        outputTokens: 20,
        totalTokens: 130,
        estimatedCostUsd: null,
        pricingStatus: 'missing',
        pricingSnapshotId: null,
        createdAt: '2026-09-06T10:00:00.000Z',
      },
    ])

    expect(usage.inputTokens).toBe(100)
    expect(usage.cachedInputTokens).toBe(10)
    expect(usage.estimatedCostUsd).toBeNull()
    expect(usage.knownCostSubtotalUsd).toBe(0)
    expect(usage.pricingStatus).toBe('missing')
    expect(usage.pricingIncomplete).toBe(true)
  })

  it('creates empty session usage defaults', () => {
    expect(createEmptyEngine2AiUsage()).toMatchObject({
      providerCalls: 0,
      cachedInputTokens: 0,
      pricingStatus: 'priced',
      providerCallLedger: [],
    })
  })
})

describe('Engine 2 AI usage UI summary', () => {
  it('builds a user-friendly tension list from description with title fallback only', () => {
    expect(buildEngine2UserFriendlyTensionList([
      {
        description: ' Pełna zastępowalność może ograniczać innowacyjne rozwiązania. ',
        title: 'Zastępowalność kontra innowacja',
        lifecycleStatus: 'active',
      },
      {
        description: '',
        title: 'Niska waga kontra koszty inwestycyjne',
        lifecycleStatus: 'detected',
      },
      {
        description: 'Rozwiązane napięcie nie powinno być pokazane.',
        title: 'Rozwiązane',
        lifecycleStatus: 'resolved',
      },
    ])).toEqual([
      'Pełna zastępowalność może ograniczać innowacyjne rozwiązania.',
      'Niska waga kontra koszty inwestycyjne',
    ])
  })

  it('renders compact session usage in normal Engine 2 UI and keeps diagnostics details', () => {
    const engine2Page = readFileSync('src/engine2/Engine2Page.tsx', 'utf8')
    const engine2Css = readFileSync('src/engine2/Engine2Page.css', 'utf8')
    const mobileLanding = readFileSync('src/mobile/MobileLanding.tsx', 'utf8')

    expect(engine2Page).toContain('data-testid="engine2-session-ai-usage"')
    expect(engine2Page).toContain('formatEngine2SessionAiUsageSummary(aiUsage, language)')
    expect(engine2Css).toContain('.engine2-session-ai-usage')
    expect(engine2Css).not.toMatch(/\.engine2-session-ai-usage\s*\{[^}]*display:\s*none/i)
    expect(engine2Page).toContain('data-testid="engine2-ai-usage"')
    expect(engine2Page).toContain('diagnosticsEnabled && meta.adminUsage')
    expect(engine2Page).toContain('engine2V6Copy')
    expect(engine2Page).toContain('data-testid="engine2-tension-diagnostics"')
    expect(engine2Page).toContain('<ol className="engine2-tension-list">')
    expect(engine2Page).not.toContain('JSON.stringify(meta.tensions.map')
    expect(engine2Page).not.toContain('semanticFingerprint: tension.semanticFingerprint')
    expect(engine2Page).not.toContain('<summary>TENSION CLUSTERS</summary>')
    expect(engine2Page).toContain('sessionState: safeParseState(language)')
    expect(engine2Page).toContain('traces: diagTraces')
    expect(engine2Page).not.toContain('<h3>Napięcia/sprzeczności</h3>')
    expect(engine2Page).not.toContain('Napięcia nie zostały jeszcze ocenione')
    expect(engine2Page).not.toContain('className="engine2-progress"')
    expect(mobileLanding).not.toContain('engine2-ai-usage')
  })

  it('formats session totals and updates when token total changes', () => {
    const base = {
      estimatedCostUsd: null,
      pricingStatus: 'missing' as const,
      pricingIncomplete: true,
    }

    expect(formatEngine2SessionAiUsageSummary({ ...base, totalTokens: 19885 }, 'pl'))
      .toBe('19 885 tokenów · koszt: —')
    expect(formatEngine2SessionAiUsageSummary({ ...base, totalTokens: 20000 }, 'pl'))
      .toBe('20 000 tokenów · koszt: —')
  })

  it('shows priced USD but never displays $0 for missing, error or incomplete pricing', () => {
    expect(formatEngine2SessionAiUsageSummary({
      totalTokens: 19885,
      estimatedCostUsd: 0.01234,
      pricingStatus: 'priced',
      pricingIncomplete: false,
    }, 'pl')).toBe('19 885 tokenów · $0.0123')

    for (const usage of [
      { totalTokens: 100, estimatedCostUsd: null, pricingStatus: 'missing' as const, pricingIncomplete: true },
      { totalTokens: 100, estimatedCostUsd: null, pricingStatus: 'error' as const, pricingIncomplete: true },
      { totalTokens: 100, estimatedCostUsd: 0, pricingStatus: 'priced' as const, pricingIncomplete: true },
    ]) {
      const summary = formatEngine2SessionAiUsageSummary(usage, 'pl')
      expect(summary).toContain('koszt: —')
      expect(summary).not.toContain('$0')
    }
  })
})

describe('LLM usage merge and pricing compatibility', () => {
  it('propagates cached input through llmRouter.mergeUsage', () => {
    const usage = mergeUsage({ input: 0, cachedInput: 0, output: 0, total: 0 }, {
      prompt_tokens: 100,
      completion_tokens: 25,
      total_tokens: 125,
      prompt_tokens_details: { cached_tokens: 40 },
    })

    expect(usage).toEqual({ input: 100, cachedInput: 40, output: 25, total: 125 })
  })

  it('returns null cost for detailed missing pricing but keeps legacy wrapper numeric', async () => {
    const supabase = supabaseWithSnapshot(null)
    const detailed = await calculateOpenAIUsageCostDetailed(supabase, {
      model: 'missing-model',
      tokensInput: 100,
      tokensCachedInput: 50,
      tokensOutput: 25,
      fxUsdPln: 4,
    })
    const legacy = await calculateOpenAIUsageCost(supabase, {
      model: 'missing-model',
      tokensInput: 100,
      tokensCachedInput: 50,
      tokensOutput: 25,
      fxUsdPln: 4,
    })

    expect(detailed).toMatchObject({
      costUsd: null,
      costPln: null,
      pricingStatus: 'missing',
      pricingSnapshotId: null,
    })
    expect(legacy).toMatchObject({
      usage_cost_usd: 0,
      usage_cost_pln: 0,
      pricing_source: 'missing_snapshot',
    })
  })

  it('calculates priced gpt-4.1-mini usage from the shared model price snapshot', async () => {
    const detailed = await calculateOpenAIUsageCostDetailed(supabaseWithSnapshot({
      id: 1,
      source_label: 'test_snapshot',
      input_price_per_1m_usd: 0.4,
      cached_input_price_per_1m_usd: 0.1,
      output_price_per_1m_usd: 1.6,
    }), {
      model: 'gpt-4.1-mini',
      tokensInput: 4046,
      tokensCachedInput: 0,
      tokensOutput: 925,
      fxUsdPln: 4,
    })

    expect(detailed).toMatchObject({
      pricingStatus: 'priced',
      pricingSnapshotId: 1,
      pricingSource: 'test_snapshot',
    })
    expect(detailed.costUsd).toBeCloseTo(0.0030984)
  })

  it('calculates gpt-4.1-mini usage from local fallback when the active pricing snapshot is unavailable', async () => {
    const detailed = await calculateOpenAIUsageCostDetailed(supabaseWithSnapshot(null), {
      model: 'gpt-4.1-mini',
      tokensInput: 3793,
      tokensOutput: 103,
      fxUsdPln: 4,
    })

    expect(detailed).toMatchObject({
      pricingStatus: 'priced',
      pricingSnapshotId: 'local-gpt-4.1-mini',
      pricingSource: 'local_openai_pricing_fallback',
    })
    expect(detailed.costUsd).toBeCloseTo(0.001682)
  })

  it('loads local pricing env keys for server-side cost calculation without loading unrelated env', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'engine2-pricing-env-'))
    const original = {
      SUPABASE_URL: process.env.SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
      FX_USD_PLN: process.env.FX_USD_PLN,
      VERCEL: process.env.VERCEL,
    }

    try {
      delete process.env.SUPABASE_URL
      delete process.env.SUPABASE_SERVICE_ROLE_KEY
      delete process.env.FX_USD_PLN
      delete process.env.VERCEL
      writeFileSync(join(cwd, '.env.local'), [
        'SUPABASE_URL=https://local-pricing.test',
        'SUPABASE_SERVICE_ROLE_KEY=local-service-role',
        'FX_USD_PLN=4.25',
        'VERCEL=should-not-load',
      ].join('\n'))

      loadLocalOpenAIPricingEnv({ cwd, force: true })

      expect(process.env.SUPABASE_URL).toBe('https://local-pricing.test')
      expect(process.env.SUPABASE_SERVICE_ROLE_KEY).toBe('local-service-role')
      expect(process.env.FX_USD_PLN).toBe('4.25')
      expect(process.env.VERCEL).toBeUndefined()
    } finally {
      for (const [key, value] of Object.entries(original)) {
        if (value == null) {
          delete process.env[key]
        } else {
          process.env[key] = value
        }
      }
      rmSync(cwd, { recursive: true, force: true })
    }
  })
})
