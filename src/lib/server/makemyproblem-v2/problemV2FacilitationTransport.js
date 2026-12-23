import { callProblemV2Llm } from './problemV2Llm.js'
import { getProblemV2FacilitatorModel } from './problemV2Model.js'

// Keep aligned with api/problem_v2.js in vercel.json. This is a ceiling, not
// an extra timer for interpretation/clarification, whose limits are unchanged.
export const PROBLEM_V2_REQUEST_BUDGET_MS = 60_000
const FALLBACK_MODEL = 'gpt-4.1-mini'
const milliseconds = (name, fallback, minimum, maximum) => {
  const value = Number(process.env[name])
  return Number.isInteger(value) && value >= minimum && value <= maximum ? value : fallback
}

export function getFacilitationLimits() {
  const totalMs = milliseconds('PROBLEM_V2_FACILITATION_TOTAL_MS', 45_000, 10_000, 55_000)
  const reserveMs = milliseconds('PROBLEM_V2_FACILITATION_RESERVE_MS', 5_000, 1_000, Math.min(10_000, totalMs - 2_000))
  return {
    totalMs, reserveMs,
    primaryMs: milliseconds('PROBLEM_V2_FACILITATION_PRIMARY_MS', 25_000, 1_000, 50_000),
    fallbackMs: milliseconds('PROBLEM_V2_FACILITATION_FALLBACK_MS', 15_000, 1_000, 50_000),
  }
}

// Retry transport only. Both attempts receive the same immutable semantic input;
// neither attempt applies any state or calls interpretation/legacy generators.
export async function callFacilitatorWithFallback({ requestDeadlineAt, startedAt = Date.now(), ...request }) {
  const started = startedAt
  const limits = getFacilitationLimits()
  const deadlineAt = Math.min(started + limits.totalMs, requestDeadlineAt ?? started + PROBLEM_V2_REQUEST_BUDGET_MS)
  const providerDeadlineAt = deadlineAt - limits.reserveMs
  const primaryModel = getProblemV2FacilitatorModel()
  const attempts = []
  let fallbackReason = null
  let fallbackSkippedReason = null
  let result = { data: null, call: {
    operation: 'problem_v2_facilitate', model: null, requestedModel: primaryModel, responseModel: null,
    inputTokens: null, outputTokens: null, reasoningTokens: null, costUsd: null, estimatedCostUsd: null,
    latencyMs: 0, success: false, error: 'FACILITATION_BUDGET_EXHAUSTED',
    transportStatus: 'skipped', transportError: null,
    validation: { structure: 'not_run', semantic: 'not_run' }, context: request.context, rawOutput: null,
  } }
  for (const model of [primaryModel, FALLBACK_MODEL]) {
    const remainingMs = Math.floor(providerDeadlineAt - Date.now())
    if (remainingMs <= 0) {
      if (attempts.length) fallbackSkippedReason = 'FACILITATION_BUDGET_EXHAUSTED'
      break
    }
    const isFallback = attempts.length === 1
    // Reserve time for mini even when an interpreter already consumed part of
    // this HTTP request. When short on time, share the remaining budget equally.
    const fallbackReserve = !isFallback && primaryModel === 'gpt-6-astra'
      ? Math.min(limits.fallbackMs, Math.floor(remainingMs / 2)) : 0
    const timeoutMs = Math.min(isFallback ? limits.fallbackMs : limits.primaryMs, remainingMs - fallbackReserve)
    if (isFallback) fallbackReason = 'TIMEOUT'
    result = await callProblemV2Llm({ ...request, operation: 'problem_v2_facilitate', model, timeoutMs })
    // Context is shared at the operation level; avoid duplicating a full session
    // in every diagnostic attempt. Keep raw output and usage for each response.
    const { context: _context, ...attempt } = result.call
    attempts.push({ ...attempt, attempt: attempts.length + 1 })
    if (isFallback || primaryModel !== 'gpt-6-astra' || result.call.error !== 'TIMEOUT') break
  }
  return { ...result, call: {
    ...result.call, primaryModel, resultModel: result.call.success ? result.call.model : null,
    attemptCount: attempts.length, attempts, fallbackReason, fallbackSkippedReason,
    operationLatencyMs: Date.now() - started,
    budget: { ...limits, effectiveTotalMs: Math.max(0, deadlineAt - started), deadlineAt, providerDeadlineAt },
  } }
}
