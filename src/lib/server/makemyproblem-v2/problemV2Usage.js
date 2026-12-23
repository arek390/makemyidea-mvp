import { randomUUID } from 'node:crypto'

const nonnegative = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0
const tokenFields = ['inputTokens', 'cachedInputTokens', 'cacheWriteTokens', 'outputTokens', 'reasoningTokens', 'totalTokens']

// Recompute from per-call records, never price a cumulative token total.
export function aggregateProblemV2Usage(calls = [], legacyUsage = null) {
  const total = { inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0, reasoningTokens: 0,
    totalTokens: 0, totalCostUsd: 0, unpricedCalls: 0, byModel: [], calls, legacyUsage }
  const groups = new Map()
  for (const call of calls) {
    const key = call.model || '(unknown)'
    if (!groups.has(key)) groups.set(key, { model: call.model, calls: 0, inputTokens: 0, cachedInputTokens: 0,
      cacheWriteTokens: 0, outputTokens: 0, reasoningTokens: 0, totalTokens: 0, estimatedCostUsd: 0, unpricedCalls: 0 })
    const group = groups.get(key)
    group.calls += 1
    for (const field of tokenFields) { total[field] += call[field] ?? 0; group[field] += call[field] ?? 0 }
    if (call.estimatedCostUsd !== null) { total.totalCostUsd += call.estimatedCostUsd; group.estimatedCostUsd += call.estimatedCostUsd }
    else { total.unpricedCalls += 1; group.unpricedCalls += 1 }
  }
  if (legacyUsage) {
    for (const field of ['inputTokens', 'outputTokens', 'totalTokens']) total[field] += legacyUsage[field]
    total.totalCostUsd += legacyUsage.totalCostUsd
    total.unpricedCalls += legacyUsage.unpricedCalls
  }
  total.byModel = [...groups.values()]
  total.costComplete = total.unpricedCalls === 0 && !legacyUsage
  return total
}

export function readProblemV2Usage(value) {
  const invalid = () => { throw new Error('INVALID_USAGE_LEDGER') }
  const readLegacy = (item) => {
    const fields = ['inputTokens', 'outputTokens', 'totalTokens', 'totalCostUsd', 'unpricedCalls']
    if (!item || fields.some((field) => !nonnegative(item[field]))) invalid()
    return Object.fromEntries(fields.map((field) => [field, item[field]]))
  }
  if (!Array.isArray(value?.calls)) {
    const old = readLegacy(value)
    return aggregateProblemV2Usage([], Object.values(old).some((n) => n > 0) ? old : null)
  }
  const calls = structuredClone(value.calls)
  const ids = new Set()
  for (const call of calls) {
    if (!call || typeof call.id !== 'string' || !call.id || ids.has(call.id)
      || !(call.model === null || typeof call.model === 'string')
      || tokenFields.some((field) => call[field] !== null && (!Number.isInteger(call[field]) || call[field] < 0))
      || !(call.estimatedCostUsd === null || nonnegative(call.estimatedCostUsd))
      || !['estimated', 'unavailable'].includes(call.pricingStatus)
      || (call.pricingStatus === 'estimated') !== (call.estimatedCostUsd !== null)) invalid()
    ids.add(call.id)
  }
  return aggregateProblemV2Usage(calls, value.legacyUsage ? readLegacy(value.legacyUsage) : null)
}

export function recordProblemV2Usage(session, call) {
  // Transport stubs/replayed diagnostics may lack the new fields. Do not invent
  // cache usage or a price for historical calls that cannot be reconstructed.
  const record = {
    id: call.id || randomUUID(), operation: call.operation, model: call.model,
    requestedModel: call.requestedModel ?? call.model, responseModel: call.responseModel ?? null,
    inputTokens: call.inputTokens ?? null, cachedInputTokens: call.cachedInputTokens ?? null,
    cacheWriteTokens: call.cacheWriteTokens ?? null, outputTokens: call.outputTokens ?? null,
    reasoningTokens: call.reasoningTokens ?? null,
    totalTokens: Object.hasOwn(call, 'totalTokens') ? call.totalTokens : call.inputTokens != null && call.outputTokens != null ? call.inputTokens + call.outputTokens : null,
    estimatedCostUsd: call.estimatedCostUsd ?? call.costUsd ?? null,
    pricingStatus: call.pricingStatus || (call.costUsd != null ? 'estimated' : 'unavailable'),
    pricingReason: call.pricingReason ?? null, pricing: call.pricing ?? null,
    rawUsage: call.rawUsage ?? null, serviceTier: call.serviceTier ?? null,
    providerRequestId: call.providerRequestId ?? null, latencyMs: call.latencyMs,
    success: call.success, error: call.error, createdAt: new Date().toISOString(),
    ...(call.attempt ? { attempt: call.attempt, timeoutMs: call.timeoutMs, finishReason: call.finishReason,
      transportStatus: call.transportStatus, transportError: call.transportError, validation: call.validation,
      providerError: call.providerError } : {}),
  }
  const previous = session.aiUsage.calls ? session.aiUsage : readProblemV2Usage(session.aiUsage)
  session.aiUsage = aggregateProblemV2Usage([...previous.calls, record], previous.legacyUsage)
}
