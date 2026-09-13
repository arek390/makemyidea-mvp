export type Engine2PricingStatus = 'priced' | 'missing' | 'error'

export type Engine2AiUsageBucket = {
  key: string
  calls: number
  inputTokens: number
  cachedInputTokens: number
  outputTokens: number
  totalTokens: number
  estimatedCostUsd: number | null
  knownCostSubtotalUsd: number
  pricingStatus: Engine2PricingStatus
}

export type Engine2ProviderCallUsage = {
  usageEventId: string
  providerCallId: string
  userMessageId: string | null
  turnId: string | null
  operation: string
  model: string | null
  inputTokens: number
  cachedInputTokens: number
  outputTokens: number
  totalTokens: number
  estimatedCostUsd: number | null
  pricingStatus: Engine2PricingStatus
  pricingSnapshotId: string | number | null
  createdAt: string
}

export type Engine2SessionAiUsage = {
  providerCalls: number
  inputTokens: number
  cachedInputTokens: number
  outputTokens: number
  totalTokens: number
  estimatedCostUsd: number | null
  knownCostSubtotalUsd: number
  pricingStatus: Engine2PricingStatus
  pricingIncomplete: boolean
  byOperation: Engine2AiUsageBucket[]
  byModel: Engine2AiUsageBucket[]
  byUserTurn: Engine2AiUsageBucket[]
  providerCallLedger: Engine2ProviderCallUsage[]
}

export const createEmptyEngine2AiUsage = (): Engine2SessionAiUsage => ({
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

export type Engine2AiUsageSummaryLanguage = 'pl' | 'en' | 'de'

const formatAiUsageNumber = (
  value: number,
  language: Engine2AiUsageSummaryLanguage,
  fractionDigits = 0,
) =>
  new Intl.NumberFormat(language === 'pl' ? 'pl-PL' : 'en-US', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(Math.max(0, Number(value) || 0)).replace(/[\u00a0\u202f]/g, ' ')

const formatUsd = (value: number) =>
  new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
  }).format(Math.max(0, Number(value) || 0))

export const formatEngine2SessionAiUsageSummary = (
  usage: Pick<Engine2SessionAiUsage, 'totalTokens' | 'estimatedCostUsd' | 'pricingStatus' | 'pricingIncomplete'>,
  language: Engine2AiUsageSummaryLanguage,
) => {
  const tokenLabel = language === 'pl' ? 'tokenów' : language === 'de' ? 'Token' : 'tokens'
  const costLabel = language === 'pl' ? 'koszt' : language === 'de' ? 'Kosten' : 'cost'
  const cost = usage.estimatedCostUsd !== null &&
    usage.pricingStatus === 'priced' &&
    usage.pricingIncomplete !== true
    ? `$${formatUsd(usage.estimatedCostUsd)}`
    : `${costLabel}: —`
  return `${formatAiUsageNumber(usage.totalTokens, language)} ${tokenLabel} · ${cost}`
}

const toInt = (value: unknown) => {
  const numberValue = Number(value)
  return Number.isFinite(numberValue) ? Math.max(0, Math.trunc(numberValue)) : 0
}

const toCost = (value: unknown): number | null => {
  const numberValue = Number(value)
  return Number.isFinite(numberValue) ? Math.max(0, numberValue) : null
}

const mergePricingStatus = (left: Engine2PricingStatus, right: Engine2PricingStatus): Engine2PricingStatus => {
  if (left === 'error' || right === 'error') return 'error'
  if (left === 'missing' || right === 'missing') return 'missing'
  return 'priced'
}

const normalizeBucketCost = (knownCostSubtotalUsd: number, pricingStatus: Engine2PricingStatus) =>
  pricingStatus === 'priced' ? knownCostSubtotalUsd : null

const addToBucket = (
  buckets: Map<string, Engine2AiUsageBucket>,
  key: string,
  call: Engine2ProviderCallUsage,
) => {
  const current = buckets.get(key) ?? {
    key,
    calls: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
    knownCostSubtotalUsd: 0,
    pricingStatus: 'priced' as Engine2PricingStatus,
  }
  const knownCostSubtotalUsd = current.knownCostSubtotalUsd + (call.estimatedCostUsd ?? 0)
  const pricingStatus = mergePricingStatus(current.pricingStatus, call.pricingStatus)
  buckets.set(key, {
    key,
    calls: current.calls + 1,
    inputTokens: current.inputTokens + call.inputTokens,
    cachedInputTokens: current.cachedInputTokens + call.cachedInputTokens,
    outputTokens: current.outputTokens + call.outputTokens,
    totalTokens: current.totalTokens + call.totalTokens,
    knownCostSubtotalUsd,
    estimatedCostUsd: normalizeBucketCost(knownCostSubtotalUsd, pricingStatus),
    pricingStatus,
  })
}

export const normalizeEngine2ProviderCallUsage = (
  call: Partial<Engine2ProviderCallUsage>,
): Engine2ProviderCallUsage | null => {
  const usageEventId = typeof call.usageEventId === 'string' && call.usageEventId.trim()
    ? call.usageEventId.trim()
    : null
  const providerCallId = typeof call.providerCallId === 'string' && call.providerCallId.trim()
    ? call.providerCallId.trim()
    : usageEventId
  if (!usageEventId || !providerCallId) return null
  const inputTokens = toInt(call.inputTokens)
  const cachedInputTokens = toInt(call.cachedInputTokens)
  const outputTokens = toInt(call.outputTokens)
  const totalTokens = toInt(call.totalTokens) || inputTokens + cachedInputTokens + outputTokens
  const pricingStatus: Engine2PricingStatus =
    call.pricingStatus === 'missing' || call.pricingStatus === 'error' ? call.pricingStatus : 'priced'
  return {
    usageEventId,
    providerCallId,
    userMessageId: typeof call.userMessageId === 'string' && call.userMessageId ? call.userMessageId : null,
    turnId: typeof call.turnId === 'string' && call.turnId ? call.turnId : null,
    operation: typeof call.operation === 'string' && call.operation ? call.operation : 'unknown',
    model: typeof call.model === 'string' && call.model ? call.model : null,
    inputTokens,
    cachedInputTokens,
    outputTokens,
    totalTokens,
    estimatedCostUsd: pricingStatus === 'priced' ? toCost(call.estimatedCostUsd) ?? 0 : null,
    pricingStatus,
    pricingSnapshotId: call.pricingSnapshotId ?? null,
    createdAt: typeof call.createdAt === 'string' && call.createdAt ? call.createdAt : new Date(0).toISOString(),
  }
}

export const aggregateEngine2AiUsage = (
  calls: Array<Partial<Engine2ProviderCallUsage>>,
): Engine2SessionAiUsage => {
  const ledger: Engine2ProviderCallUsage[] = []
  const seen = new Set<string>()
  for (const rawCall of calls) {
    const call = normalizeEngine2ProviderCallUsage(rawCall)
    if (!call || seen.has(call.usageEventId)) continue
    seen.add(call.usageEventId)
    ledger.push(call)
  }

  const byOperation = new Map<string, Engine2AiUsageBucket>()
  const byModel = new Map<string, Engine2AiUsageBucket>()
  const byUserTurn = new Map<string, Engine2AiUsageBucket>()
  let inputTokens = 0
  let cachedInputTokens = 0
  let outputTokens = 0
  let totalTokens = 0
  let knownCostSubtotalUsd = 0
  let pricingStatus: Engine2PricingStatus = 'priced'

  for (const call of ledger) {
    inputTokens += call.inputTokens
    cachedInputTokens += call.cachedInputTokens
    outputTokens += call.outputTokens
    totalTokens += call.totalTokens
    knownCostSubtotalUsd += call.estimatedCostUsd ?? 0
    pricingStatus = mergePricingStatus(pricingStatus, call.pricingStatus)
    addToBucket(byOperation, call.operation, call)
    addToBucket(byModel, call.model || 'unknown', call)
    addToBucket(byUserTurn, call.userMessageId || call.turnId || 'uncorrelated', call)
  }

  return {
    providerCalls: ledger.length,
    inputTokens,
    cachedInputTokens,
    outputTokens,
    totalTokens,
    knownCostSubtotalUsd,
    estimatedCostUsd: normalizeBucketCost(knownCostSubtotalUsd, pricingStatus),
    pricingStatus,
    pricingIncomplete: pricingStatus !== 'priced',
    byOperation: [...byOperation.values()],
    byModel: [...byModel.values()],
    byUserTurn: [...byUserTurn.values()],
    providerCallLedger: ledger,
  }
}
