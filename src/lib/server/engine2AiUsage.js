import { createHash } from 'node:crypto'

const toInt = (value) => {
  const num = Number(value)
  return Number.isFinite(num) ? Math.max(0, Math.trunc(num)) : 0
}

const toCost = (value) => {
  const num = Number(value)
  return Number.isFinite(num) ? Math.max(0, num) : null
}

export const extractCachedInputTokens = (usage) =>
  toInt(
    usage?.cached_input_tokens ??
      usage?.tokens_cached_input ??
      usage?.cachedInputTokens ??
      usage?.input_token_details?.cached_tokens ??
      usage?.prompt_tokens_details?.cached_tokens ??
      usage?.tokens?.cached_input ??
      0,
  )

const stableHash = (value) => createHash('sha256').update(String(value ?? '')).digest('hex').slice(0, 24)

export const createEmptyEngine2AiUsage = () => ({
  providerCalls: 0,
  inputTokens: 0,
  cachedInputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  estimatedCostUsd: 0,
  knownCostSubtotalUsd: 0,
  pricingStatus: 'priced',
  pricingIncomplete: false,
  byOperation: [],
  byModel: [],
  byUserTurn: [],
  providerCallLedger: [],
})

const mergePricingStatus = (left, right) => {
  if (left === 'error' || right === 'error') return 'error'
  if (left === 'missing' || right === 'missing') return 'missing'
  return 'priced'
}

const costForStatus = (knownCostSubtotalUsd, pricingStatus) =>
  pricingStatus === 'priced' ? knownCostSubtotalUsd : null

const addBucket = (buckets, key, call) => {
  const current = buckets.get(key) || {
    key,
    calls: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
    knownCostSubtotalUsd: 0,
    pricingStatus: 'priced',
  }
  const pricingStatus = mergePricingStatus(current.pricingStatus, call.pricingStatus)
  const knownCostSubtotalUsd = current.knownCostSubtotalUsd + (call.estimatedCostUsd ?? 0)
  buckets.set(key, {
    key,
    calls: current.calls + 1,
    inputTokens: current.inputTokens + call.inputTokens,
    cachedInputTokens: current.cachedInputTokens + call.cachedInputTokens,
    outputTokens: current.outputTokens + call.outputTokens,
    totalTokens: current.totalTokens + call.totalTokens,
    estimatedCostUsd: costForStatus(knownCostSubtotalUsd, pricingStatus),
    knownCostSubtotalUsd,
    pricingStatus,
  })
}

export const aggregateEngine2AiUsage = (calls = []) => {
  const seen = new Set()
  const ledger = []
  for (const raw of Array.isArray(calls) ? calls : []) {
    const usageEventId = String(raw?.usageEventId || '').trim()
    const providerCallId = String(raw?.providerCallId || '').trim()
    if (!usageEventId || !providerCallId || seen.has(usageEventId)) continue
    seen.add(usageEventId)
    const inputTokens = toInt(raw.inputTokens)
    const cachedInputTokens = toInt(raw.cachedInputTokens)
    const outputTokens = toInt(raw.outputTokens)
    const totalTokens = toInt(raw.totalTokens) || inputTokens + cachedInputTokens + outputTokens
    const pricingStatus = ['missing', 'error'].includes(raw.pricingStatus) ? raw.pricingStatus : 'priced'
    ledger.push({
      usageEventId,
      providerCallId,
      userMessageId: raw.userMessageId ? String(raw.userMessageId) : null,
      turnId: raw.turnId ? String(raw.turnId) : null,
      operation: raw.operation ? String(raw.operation) : 'unknown',
      model: raw.model ? String(raw.model) : null,
      inputTokens,
      cachedInputTokens,
      outputTokens,
      totalTokens,
      estimatedCostUsd: pricingStatus === 'priced' ? toCost(raw.estimatedCostUsd) ?? 0 : null,
      pricingStatus,
      pricingSnapshotId: raw.pricingSnapshotId ?? null,
      createdAt: raw.createdAt ? String(raw.createdAt) : new Date().toISOString(),
    })
  }
  const byOperation = new Map()
  const byModel = new Map()
  const byUserTurn = new Map()
  let inputTokens = 0
  let cachedInputTokens = 0
  let outputTokens = 0
  let totalTokens = 0
  let knownCostSubtotalUsd = 0
  let pricingStatus = 'priced'
  for (const call of ledger) {
    inputTokens += call.inputTokens
    cachedInputTokens += call.cachedInputTokens
    outputTokens += call.outputTokens
    totalTokens += call.totalTokens
    knownCostSubtotalUsd += call.estimatedCostUsd ?? 0
    pricingStatus = mergePricingStatus(pricingStatus, call.pricingStatus)
    addBucket(byOperation, call.operation, call)
    addBucket(byModel, call.model || 'unknown', call)
    addBucket(byUserTurn, call.userMessageId || call.turnId || 'uncorrelated', call)
  }
  return {
    providerCalls: ledger.length,
    inputTokens,
    cachedInputTokens,
    outputTokens,
    totalTokens,
    estimatedCostUsd: costForStatus(knownCostSubtotalUsd, pricingStatus),
    knownCostSubtotalUsd,
    pricingStatus,
    pricingIncomplete: pricingStatus !== 'priced',
    byOperation: [...byOperation.values()],
    byModel: [...byModel.values()],
    byUserTurn: [...byUserTurn.values()],
    providerCallLedger: ledger,
  }
}

export const appendEngine2ProviderCallUsage = (usage, call) =>
  aggregateEngine2AiUsage([...(usage?.providerCallLedger || []), call])

export const buildEngine2ProviderCallUsage = ({
  trialId,
  turnId,
  userMessageId,
  operation,
  meta,
  pricing,
  attemptIndex = 0,
}) => {
  const model = String(meta?.modelUsed || meta?.attemptedModel || meta?.model || '').trim() || null
  const inputTokens = toInt(meta?.tokens?.input ?? meta?.input_tokens ?? meta?.tokens_input ?? 0)
  const cachedInputTokens = extractCachedInputTokens(meta?.tokens || meta)
  const outputTokens = toInt(meta?.tokens?.output ?? meta?.output_tokens ?? meta?.tokens_output ?? 0)
  const totalTokens = toInt(meta?.tokens?.total ?? meta?.total_tokens ?? (inputTokens + cachedInputTokens + outputTokens))
  const providerRequestId = String(meta?.providerRequestId || meta?.providerRequestIds?.[attemptIndex] || '').trim()
  const providerCallId = providerRequestId || `engine2-provider-call-${stableHash(`${trialId}:${turnId}:${operation}:${attemptIndex}:${model}:${inputTokens}:${cachedInputTokens}:${outputTokens}`)}`
  const usageEventId = `engine2-usage-${stableHash(`${trialId}:${providerCallId}`)}`
  const pricingStatus = pricing?.pricingStatus || pricing?.pricing_status || (
    pricing?.pricing_snapshot_id || pricing?.pricingSnapshotId ? 'priced' : 'missing'
  )
  return {
    usageEventId,
    providerCallId,
    userMessageId: userMessageId || null,
    turnId: turnId || null,
    operation,
    model,
    inputTokens,
    cachedInputTokens,
    outputTokens,
    totalTokens,
    estimatedCostUsd: pricingStatus === 'priced' ? toCost(pricing?.costUsd ?? pricing?.usage_cost_usd) ?? 0 : null,
    pricingStatus,
    pricingSnapshotId: pricing?.pricingSnapshotId ?? pricing?.pricing_snapshot_id ?? null,
    createdAt: new Date().toISOString(),
  }
}
