import {
  BASE_SYSTEM_PROMPT,
  PREPROCESS_SYSTEM_PROMPT,
  buildPreprocessUserPrompt,
  buildGenerationUserPrompt,
} from './llmPrompts.mjs'
import { callOpenAIChat, buildSafeOpenAiErrorDiagnostic } from '../src/lib/server/openaiClient.js'
import { getSupabaseAdmin } from '../src/lib/server/supabaseAdmin.js'

const DEFAULT_MODELS = {
  default: 'gpt-4.1-mini',
  preprocess: 'gpt-5-nano',
  escalation: 'gpt-5-mini',
}

const MAX_INPUT_CHARS = 10_000
const DEFAULT_TIMEOUT_MS = 18_000

const estimateTokens = (value) => Math.ceil(String(value || '').length / 4)
const buildEmptyUsage = () => ({ input: 0, cachedInput: 0, output: 0, total: 0 })
export const mergeUsage = (current, usage) => {
  if (!usage) return current
  const input = Number(usage.prompt_tokens ?? 0)
  const cachedInput = Number(
    usage.cached_input_tokens ??
      usage.tokens_cached_input ??
      usage.input_token_details?.cached_tokens ??
      usage.prompt_tokens_details?.cached_tokens ??
      0
  )
  const output = Number(usage.completion_tokens ?? 0)
  const total = Number(usage.total_tokens ?? input + output)
  return {
    input: current.input + input,
    cachedInput: Number(current.cachedInput || 0) + cachedInput,
    output: current.output + output,
    total: current.total + total,
  }
}

const extractInOutFromUsageTotals = (usageTotals) => {
  const rawIn = Number(
    usageTotals?.prompt_tokens ??
      usageTotals?.input_tokens ??
      usageTotals?.input ??
      0
  )
  const rawOut = Number(
    usageTotals?.completion_tokens ??
      usageTotals?.output_tokens ??
      usageTotals?.output ??
      0
  )
  const rawTotal = Number(usageTotals?.total_tokens ?? usageTotals?.total ?? 0)
  if (!rawIn && !rawOut && rawTotal) {
    return { inTokens: Math.max(0, Math.floor(rawTotal)), outTokens: 0 }
  }
  return {
    inTokens: Math.max(0, Math.floor(rawIn)),
    outTokens: Math.max(0, Math.floor(rawOut)),
  }
}

const persistSessionTokensIfPossible = async (sessionId, usageTotals) => {
  if (!sessionId) return
  const { inTokens, outTokens } = extractInOutFromUsageTotals(usageTotals)
  if (!inTokens && !outTokens) return
  try {
    const supabaseAdmin = getSupabaseAdmin()
    const res = await supabaseAdmin
      .schema('public')
      .rpc('increment_session_tokens', {
        p_session_id: sessionId,
        p_tokens_in: inTokens,
        p_tokens_out: outTokens,
      })
    if (res.error) {
      console.warn('[llm] token increment failed', {
        message: res.error?.message ?? null,
        code: res.error?.code ?? null,
      })
    }
  } catch (error) {
    console.warn('[llm] token increment failed', {
      message: error?.message ?? null,
    })
  }
}

const safeJsonParse = (value) => {
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

const normalizeString = (value) => String(value || '').replace(/\s+/g, ' ').trim()

const truncateInput = (value, maxChars = MAX_INPUT_CHARS) =>
  String(value || '').slice(0, maxChars)

const flattenProviderDiagnostics = (diagnostics = {}) => ({
  providerCallStartedAt: diagnostics.providerCallStartedAt ?? null,
  providerCallResolvedAt: diagnostics.providerCallResolvedAt ?? null,
  providerCallAbortedAt: diagnostics.providerCallAbortedAt ?? null,
  abortReason: diagnostics.abortReason ?? null,
  timeoutSource: diagnostics.timeoutSource ?? null,
  providerTimeoutMs: diagnostics.timeoutMs ?? null,
  providerModel: diagnostics.model ?? null,
  responseFormatName: diagnostics.responseFormatName ?? null,
  providerRequestId: diagnostics.providerRequestId ?? null,
  finishReason: diagnostics.finishReason ?? null,
  outputTokenLimit: diagnostics.outputTokenLimit ?? null,
  responseTruncated: diagnostics.responseTruncated === true,
})

export const classifyLlmErrorCategory = (error) => {
  const message = String(error?.message || error || '')
  if (error?.code === 'OPENAI_INVALID_RESPONSE' || message.includes('Invalid model response.')) return 'PARSE_ERROR'
  if (error?.code === 'OPENAI_REQUEST_TIMEOUT' || error?.name === 'AbortError') return 'TIMEOUT'
  if (error?.code === 'OPENAI_TRANSPORT_ERROR' || /fetch failed/i.test(message)) return 'TRANSPORT_ERROR'
  if (error?.code === 'OPENAI_REQUEST_FAILED' || message.includes('OPENAI_REQUEST_FAILED:')) return 'API_HTTP_ERROR'
  if (error?.code === 'OPENAI_EMPTY_RESPONSE' || message.includes('OPENAI_EMPTY_RESPONSE')) return 'EMPTY_RESPONSE'
  return 'LLM_ERROR'
}

export const parseJsonArray = (value) => {
  const parsed = safeJsonParse(value)
  return Array.isArray(parsed) ? parsed : null
}

export const parseJsonObject = (value) => {
  const parsed = safeJsonParse(value)
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
}

export const createRateLimiter = ({ windowMs = 60_000, max = 30 } = {}) => {
  const hits = new Map()
  return (key) => {
    const now = Date.now()
    const entry = hits.get(key)
    if (!entry || now > entry.resetAt) {
      const next = { count: 1, resetAt: now + windowMs }
      hits.set(key, next)
      return { allowed: true, remaining: max - 1, resetAt: next.resetAt }
    }
    if (entry.count >= max) {
      return { allowed: false, remaining: 0, resetAt: entry.resetAt }
    }
    entry.count += 1
    return { allowed: true, remaining: max - entry.count, resetAt: entry.resetAt }
  }
}

const resolvePreprocess = (raw, fallbackInput) => {
  const parsed = parseJsonObject(raw)
  if (!parsed) {
    return {
      cleaned_input: fallbackInput,
      summary: '',
      route: { escalate: false, confidence: 0.6, reason: 'preprocess_invalid' },
      needs_clarification: false,
      constraint_count: 0,
      valid: false,
    }
  }
  const cleaned = normalizeString(parsed.cleaned_input || fallbackInput)
  const summary = normalizeString(parsed.summary || '')
  const route = parsed.route && typeof parsed.route === 'object'
    ? {
        escalate: Boolean(parsed.route.escalate),
        confidence: Number(parsed.route.confidence ?? 0),
        reason: normalizeString(parsed.route.reason || ''),
      }
    : { escalate: false, confidence: 0.6, reason: 'preprocess_missing_route' }
  return {
    cleaned_input: cleaned || fallbackInput,
    summary,
    route,
    needs_clarification: Boolean(parsed.needs_clarification),
    constraint_count: Number(parsed.constraint_count ?? 0),
    valid: true,
  }
}

const shouldEscalate = ({ cleanedInput, preprocess }) => {
  const tokenEstimate = estimateTokens(cleanedInput)
  if (cleanedInput.length > 1200 || tokenEstimate > 400) return true
  if (preprocess.route?.escalate) return true
  if (preprocess.route?.confidence != null && preprocess.route.confidence < 0.5) return true
  if (preprocess.needs_clarification) return true
  if (preprocess.constraint_count && preprocess.constraint_count > 6) return true
  return false
}

export const runLlmTask = async ({
  apiKey,
  aiSupportEnabled,
  task,
  input,
  language = 'English',
  taskInstructions,
  parseResponse,
  fallbackData,
  models = DEFAULT_MODELS,
  maxOutputTokens = 800,
  preprocessTokens = 220,
  temperature = 0.7,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  rateLimiter,
  rateLimitKey,
  sessionId = null,
  skipPreprocess = false,
  forceEscalation = false,
  useDefaultModelWhenSkippingPreprocess = false,
  onRawResponse = null,
  responseFormat = null,
  systemPrompt = null,
  maxInputChars = MAX_INPUT_CHARS,
}) => {
  let usageTotals = buildEmptyUsage()
  const finalize = async (payload) => {
    await persistSessionTokensIfPossible(sessionId, usageTotals)
    return payload
  }
  if (!aiSupportEnabled) {
    if (process.env.NODE_ENV !== 'production') {
      console.log('[ai] LLM skipped: aiSupport=off', { task })
    }
    return await finalize({
      ok: true,
      data: fallbackData,
      meta: {
        aiSupportEnabled: false,
        modelUsed: null,
        attemptedModel: null,
        escalated: false,
        errorCategory: 'AI_DISABLED',
        tokens: buildEmptyUsage(),
      },
    })
  }

  if (!apiKey) {
    if (process.env.NODE_ENV !== 'production') {
      console.log('[ai] llm decision', { willCallLLM: false, reason: 'missing_api_key', task })
    }
    return await finalize({
      ok: false,
      error: 'OPENAI_API_KEY is not set on the server.',
      meta: {
        aiSupportEnabled: true,
        modelUsed: null,
        attemptedModel: null,
        escalated: false,
        errorCategory: 'MISSING_API_KEY',
        tokens: buildEmptyUsage(),
      },
    })
  }

  if (rateLimiter && rateLimitKey) {
    const rate = rateLimiter(rateLimitKey)
    if (!rate.allowed) {
      if (process.env.NODE_ENV !== 'production') {
        console.log('[ai] llm decision', { willCallLLM: false, reason: 'rate_limited', task })
      }
      return await finalize({
        ok: false,
        error: 'Rate limit exceeded.',
        meta: {
          aiSupportEnabled: true,
          modelUsed: null,
          attemptedModel: null,
          escalated: false,
          errorCategory: 'RATE_LIMIT',
          tokens: buildEmptyUsage(),
        },
      })
    }
  }

  const safeInput = truncateInput(input, maxInputChars)

  let preprocess = {
    cleaned_input: normalizeString(safeInput),
    summary: '',
    route: { escalate: false, confidence: 0.6, reason: 'preprocess_failed' },
    needs_clarification: false,
    constraint_count: 0,
    valid: false,
  }
  const logCoachSuggestStart = (model, messages) => {
    if (task !== 'coach-suggest') return
    console.log('[coach/suggest][llm][start]', {
      time: new Date().toISOString(),
      model: model ?? null,
      hasMessages: Array.isArray(messages),
      messagesLen: Array.isArray(messages) ? messages.length : null,
      aiSupportEnabled,
    })
  }

  const logCoachSuggestError = (err) => {
    if (task !== 'coach-suggest') return
    const safeErr = {
      name: err?.name,
      message: err?.message,
      stack: err?.stack,
      status: err?.status ?? err?.response?.status ?? err?.httpStatus ?? null,
      code: err?.code ?? null,
      type: err?.type ?? null,
      param: err?.param ?? null,
      response: err?.response?.data
        ? JSON.stringify(err.response.data).slice(0, 2000)
        : err?.error
          ? JSON.stringify(err.error).slice(0, 2000)
          : null,
    }
    console.error('[coach/suggest][llm][error]', safeErr)
  }

  let preprocessSucceeded = false
  if (!skipPreprocess) {
    const preprocessMessages = [
      { role: 'system', content: PREPROCESS_SYSTEM_PROMPT },
      {
        role: 'user',
        content: buildPreprocessUserPrompt({
          task,
          input: safeInput,
          language,
        }),
      },
    ]
    try {
      logCoachSuggestStart(models.preprocess, preprocessMessages)
      const result = await callOpenAIChat({
        apiKey,
        model: models.preprocess,
        messages: preprocessMessages,
        maxTokens: preprocessTokens,
        temperature: 0.2,
        timeoutMs,
      })
      usageTotals = mergeUsage(usageTotals, result.usage)
      preprocess = resolvePreprocess(result.content, preprocess.cleaned_input)
      preprocessSucceeded = preprocess.valid
    } catch (err) {
      logCoachSuggestError(err)
      preprocessSucceeded = false
    }
  }

  const cleanedInput = preprocess.cleaned_input || normalizeString(safeInput)
  const summary = preprocess.summary
  const escalated = forceEscalation
    ? true
    : skipPreprocess
      ? !useDefaultModelWhenSkippingPreprocess
      : preprocessSucceeded
        ? shouldEscalate({ cleanedInput, preprocess })
        : false
  const primaryModel = escalated ? models.escalation : models.default
  if (process.env.NODE_ENV !== 'production') {
    console.log('[ai] llm decision', {
      willCallLLM: true,
      reason: escalated ? 'escalated' : 'default',
      modelChosen: primaryModel,
      task,
    })
  }

  const buildMessages = () => [
    { role: 'system', content: systemPrompt || BASE_SYSTEM_PROMPT },
    {
      role: 'user',
      content: buildGenerationUserPrompt({
        task,
        cleanedInput,
        summary,
        instructions: taskInstructions,
        language,
      }),
    },
  ]

  const runGeneration = async (model) => {
    const messages = buildMessages()
    logCoachSuggestStart(model, messages)
    let result
    const providerDiagnostics = {
      providerCallStartedAt: null,
      providerCallResolvedAt: null,
      providerCallAbortedAt: null,
      abortReason: null,
      timeoutSource: null,
      timeoutMs,
      model,
      responseFormatName: responseFormat?.json_schema?.name || responseFormat?.type || null,
      providerRequestId: null,
    }
    const onProviderEvent = (event) => {
      if (!event || typeof event !== 'object') return
      if (event.providerCallStartedAt) providerDiagnostics.providerCallStartedAt = event.providerCallStartedAt
      if (event.providerCallResolvedAt) providerDiagnostics.providerCallResolvedAt = event.providerCallResolvedAt
      if (event.providerCallAbortedAt) providerDiagnostics.providerCallAbortedAt = event.providerCallAbortedAt
      if (event.abortReason) providerDiagnostics.abortReason = event.abortReason
      if (event.timeoutSource) providerDiagnostics.timeoutSource = event.timeoutSource
      if (event.timeoutMs) providerDiagnostics.timeoutMs = event.timeoutMs
      if (event.model) providerDiagnostics.model = event.model
      if (event.responseFormatName) providerDiagnostics.responseFormatName = event.responseFormatName
      if (event.providerRequestId) providerDiagnostics.providerRequestId = event.providerRequestId
      if (event.requestBodyBytes) providerDiagnostics.requestBodyBytes = event.requestBodyBytes
      if (event.endpoint) providerDiagnostics.endpoint = event.endpoint
      if (event.status) providerDiagnostics.status = event.status
    }
    try {
      result = await callOpenAIChat({
        apiKey,
        model,
        messages,
        maxTokens: maxOutputTokens,
        temperature,
        timeoutMs,
        responseFormat,
        onProviderEvent,
      })
      Object.assign(providerDiagnostics, result.providerDiagnostics || {})
    } catch (err) {
      err.providerDiagnostics = err.providerDiagnostics || providerDiagnostics
      logCoachSuggestError(err)
      throw err
    }
    if (typeof onRawResponse === 'function') {
      onRawResponse({
        task,
        model,
        content: result.content,
        usage: result.usage,
        providerRequestId: result.providerRequestId ?? null,
        latencyMs: result.latencyMs ?? null,
        providerDiagnostics,
      })
    }
    const parsed = parseResponse(result.content)
    if (!parsed) {
      const error = new Error('Invalid model response.')
      error.usage = result.usage
      error.providerRequestId = result.providerRequestId ?? null
      error.latencyMs = result.latencyMs ?? null
      error.providerDiagnostics = providerDiagnostics
      error.finishReason = providerDiagnostics.finishReason ?? result.finishReason ?? null
      throw error
    }
    return {
      parsed,
      usage: result.usage,
      model,
      providerRequestId: result.providerRequestId ?? null,
      latencyMs: result.latencyMs ?? null,
      finishReason: result.finishReason ?? result.providerDiagnostics?.finishReason ?? null,
      providerDiagnostics,
    }
  }

  try {
    const result = await runGeneration(primaryModel)
    usageTotals = mergeUsage(usageTotals, result.usage)
    return await finalize({
      ok: true,
      data: result.parsed,
      meta: {
        aiSupportEnabled: true,
        modelUsed: result.model,
        attemptedModel: result.model,
        escalated,
        providerRequestId: result.providerRequestId,
        llmLatencyMs: result.latencyMs,
        generationFallbackUsed: false,
        providerDiagnostics: result.providerDiagnostics,
        ...flattenProviderDiagnostics(result.providerDiagnostics),
        errorCategory: null,
        tokens: usageTotals,
      },
    })
  } catch (error) {
    if (error?.detail && typeof error.detail === 'string' && !String(error).includes('detail=')) {
      error.message = `${String(error.message || error)} detail=${error.detail.slice(0, 2000)}`
    }
    if (error?.usage) {
      usageTotals = mergeUsage(usageTotals, error.usage)
    }
    if (escalated) {
      try {
        const fallback = await runGeneration(models.default)
        usageTotals = mergeUsage(usageTotals, fallback.usage)
        return await finalize({
          ok: true,
          data: fallback.parsed,
          meta: {
            aiSupportEnabled: true,
            modelUsed: fallback.model,
            attemptedModel: fallback.model,
            escalated: false,
            providerRequestId: fallback.providerRequestId,
            llmLatencyMs: fallback.latencyMs,
            generationFallbackUsed: true,
            providerDiagnostics: fallback.providerDiagnostics,
            ...flattenProviderDiagnostics(fallback.providerDiagnostics),
            errorCategory: null,
            tokens: usageTotals,
          },
        })
      } catch (fallbackError) {
        if (fallbackError?.usage) {
          usageTotals = mergeUsage(usageTotals, fallbackError.usage)
        }
        return await finalize({
          ok: false,
          error: String(fallbackError),
      meta: {
        aiSupportEnabled: true,
        modelUsed: null,
        attemptedModel: models.default,
        escalated: true,
        errorCategory: classifyLlmErrorCategory(fallbackError),
        errorInfo: buildSafeOpenAiErrorDiagnostic(fallbackError),
        providerRequestId: fallbackError?.providerRequestId ?? null,
        llmLatencyMs: fallbackError?.latencyMs ?? null,
        generationFallbackUsed: true,
        providerDiagnostics: fallbackError?.providerDiagnostics || null,
        ...flattenProviderDiagnostics(fallbackError?.providerDiagnostics),
        tokens: usageTotals,
      },
    })
      }
    }
    return await finalize({
      ok: false,
      error: String(error),
      meta: {
        aiSupportEnabled: true,
        modelUsed: null,
        attemptedModel: primaryModel,
        escalated: false,
        errorCategory: classifyLlmErrorCategory(error),
        errorInfo: buildSafeOpenAiErrorDiagnostic(error),
        providerRequestId: error?.providerRequestId ?? null,
        llmLatencyMs: error?.latencyMs ?? null,
        generationFallbackUsed: false,
        providerDiagnostics: error?.providerDiagnostics || null,
        ...flattenProviderDiagnostics(error?.providerDiagnostics),
        tokens: usageTotals,
      },
    })
  }
}
