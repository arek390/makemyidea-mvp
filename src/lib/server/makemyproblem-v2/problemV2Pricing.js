// Standard text Chat Completions pricing, USD / 1M tokens. V2 only: the legacy
// billing/database snapshot path is intentionally unchanged.
export const pricingSource = 'https://developers.openai.com/api/docs/pricing'
export const pricingVersion = '2026-09-27'
const rates = (input, cachedInput, cacheWrite, output) => ({ input, cachedInput, cacheWrite, output })
const gpt6 = (input, output) => ({
  short: rates(input, input / 10, input * 1.25, output),
  long: rates(input * 2, input / 5, input * 2.5, output * 1.5),
  longContextThreshold: 272000, source: pricingSource, version: pricingVersion,
})
export const problemV2PricingRegistry = {
  'gpt-6-astra': gpt6(10, 50),
  'gpt-6-sol': gpt6(2, 10),
  'gpt-6-luna': gpt6(0.1, 0.5),
  'gpt-4.1-mini': {
    short: rates(0.4, 0.1, null, 1.6), long: null, longContextThreshold: null,
    source: 'https://developers.openai.com/api/docs/models/gpt-4.1-mini', version: pricingVersion,
  },
  // This published snapshot shares the base model's rates. Other unknown IDs
  // are not matched by prefix or silently assigned another model's price.
  'gpt-4.1-mini-2025-04-14': {
    short: rates(0.4, 0.1, null, 1.6), long: null, longContextThreshold: null,
    source: 'https://developers.openai.com/api/docs/models/gpt-4.1-mini', version: pricingVersion,
  },
}
const count = (value) => Number.isInteger(value) && value >= 0

export function normalizeProblemV2Usage(rawUsage) {
  const raw = rawUsage || {}
  const input = raw.prompt_tokens ?? raw.input_tokens
  const output = raw.completion_tokens ?? raw.output_tokens
  const inputDetails = raw.prompt_tokens_details ?? raw.input_tokens_details ?? {}
  const outputDetails = raw.completion_tokens_details ?? raw.output_tokens_details ?? {}
  return {
    inputTokens: count(input) ? input : null,
    cachedInputTokens: inputDetails.cached_tokens ?? null,
    cacheWriteTokens: inputDetails.cache_write_tokens ?? null,
    outputTokens: count(output) ? output : null,
    reasoningTokens: outputDetails.reasoning_tokens ?? null,
    totalTokens: count(raw.total_tokens) ? raw.total_tokens : count(input) && count(output) ? input + output : null,
    rawUsage: rawUsage ? structuredClone(rawUsage) : null,
  }
}

export function estimateProblemV2Cost(model, usage, serviceTier = null) {
  const unavailable = (pricingReason) => ({ estimatedCostUsd: null, pricingStatus: 'unavailable', pricingReason, pricing: null })
  const price = problemV2PricingRegistry[model]
  if (!price) return unavailable('UNKNOWN_MODEL_PRICE')
  if (serviceTier && !['default', 'standard', 'auto'].includes(serviceTier)) return unavailable('UNSUPPORTED_SERVICE_TIER')
  if (!count(usage.inputTokens) || !count(usage.outputTokens)) return unavailable('MISSING_USAGE')
  const cached = usage.cachedInputTokens ?? 0, writes = usage.cacheWriteTokens ?? 0
  if (!count(cached) || !count(writes) || cached + writes > usage.inputTokens
    || (usage.totalTokens !== null && usage.totalTokens !== usage.inputTokens + usage.outputTokens)
    || (usage.reasoningTokens !== null && (!count(usage.reasoningTokens) || usage.reasoningTokens > usage.outputTokens))) return unavailable('INVALID_USAGE')
  if ((usage.rawUsage?.prompt_tokens_details?.audio_tokens || 0) > 0
    || (usage.rawUsage?.completion_tokens_details?.audio_tokens || 0) > 0) return unavailable('UNSUPPORTED_AUDIO_PRICING')
  const tier = price.longContextThreshold !== null && usage.inputTokens > price.longContextThreshold ? 'long' : 'short'
  const selected = price[tier]
  if (!selected || (writes > 0 && selected.cacheWrite === null)) return unavailable('MISSING_CATEGORY_PRICE')
  // Cached reads and cache writes are subsets of input, reasoning a subset of output.
  const uncachedInput = usage.inputTokens - cached - writes
  const estimatedCostUsd = (uncachedInput * selected.input + cached * selected.cachedInput
    + writes * (selected.cacheWrite || 0) + usage.outputTokens * selected.output) / 1_000_000
  return { estimatedCostUsd, pricingStatus: 'estimated', pricingReason: null,
    pricing: { model, tier, rates: selected, source: price.source, version: price.version, longContextThreshold: price.longContextThreshold } }
}
