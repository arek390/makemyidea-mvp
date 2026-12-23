const OPENAI_BASE_URL = 'https://api.openai.com/v1'

const toSafeCauseField = (value) => {
  if (value == null) return null
  const text = String(value).trim()
  return text ? text.slice(0, 400) : null
}

export const buildSafeOpenAiCauseDiagnostic = (error) => {
  const cause = error?.cause
  if (!cause || typeof cause !== 'object') return null
  return {
    name: toSafeCauseField(cause?.name),
    code: toSafeCauseField(cause?.code),
    errno: toSafeCauseField(cause?.errno),
    syscall: toSafeCauseField(cause?.syscall),
    hostname: toSafeCauseField(cause?.hostname),
    message: toSafeCauseField(cause?.message),
  }
}

export const buildSafeOpenAiErrorDiagnostic = (error) => ({
  name: toSafeCauseField(error?.name),
  code: toSafeCauseField(error?.code),
  status: Number.isFinite(Number(error?.status)) ? Number(error.status) : null,
  message: toSafeCauseField(error?.message || error),
  cause: buildSafeOpenAiCauseDiagnostic(error),
})

export const runOpenAiConnectionDiagnostic = async ({
  apiKey = process.env.OPENAI_API_KEY,
  model = process.env.OPENAI_MODEL_DEFAULT || 'gpt-4.1-mini',
  timeoutMs = 10_000,
} = {}) => {
  try {
    await callOpenAIChat({
      apiKey,
      model,
      messages: [{ role: 'user', content: 'Reply with OK.' }],
      maxTokens: 8,
      temperature: 0,
      timeoutMs,
    })
    return {
      ok: true,
      model,
      status: 'ok',
      diagnostic: null,
    }
  } catch (error) {
    return {
      ok: false,
      model,
      status: toSafeCauseField(error?.code || error?.message) || 'error',
      diagnostic: buildSafeOpenAiErrorDiagnostic(error),
    }
  }
}

export const callOpenAIChat = async ({
  model,
  messages,
  maxTokens = 800,
  temperature = 0.7,
  timeoutMs = 18_000,
  apiKey = process.env.OPENAI_API_KEY,
  responseFormat = null,
  onProviderEvent = null,
}) => {
  if (!apiKey) {
    const error = new Error('OPENAI_KEY_MISSING')
    error.code = 'OPENAI_KEY_MISSING'
    throw error
  }

  const controller = new AbortController()
  let abortReason = null
  let providerCallAbortedAt = null
  const responseFormatName = responseFormat?.json_schema?.name || responseFormat?.type || null
  const usesCompletionBudget = ['gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna'].includes(model)
  const body = JSON.stringify({
    model,
    messages,
    ...(usesCompletionBudget ? {} : { temperature }),
    ...(usesCompletionBudget ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }),
    ...(responseFormat ? { response_format: responseFormat } : {}),
  })
  const emit = (event) => {
    if (typeof onProviderEvent !== 'function') return
    try { onProviderEvent(event) } catch { /* diagnostic hooks must not affect provider calls */ }
  }
  const timeout = setTimeout(() => {
    abortReason = 'timeout'
    providerCallAbortedAt = new Date().toISOString()
    emit({
      type: 'aborted',
      providerCallAbortedAt,
      abortReason,
      timeoutSource: 'callOpenAIChat.setTimeout',
      timeoutMs,
      model,
      responseFormatName,
    })
    controller.abort()
  }, timeoutMs)
  const startedAt = Date.now()
  const providerCallStartedAt = new Date(startedAt).toISOString()
  let providerRequestId = null
  let providerCallResolvedAt = null
  emit({
    type: 'started',
    providerCallStartedAt,
    model,
    timeoutMs,
    endpoint: '/chat/completions',
    responseFormatName,
    requestBodyBytes: Buffer.byteLength(body, 'utf8'),
  })
  try {
    let response
    try {
      response = await fetch(`${OPENAI_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body,
        signal: controller.signal,
      })
    } catch (error) {
      // Normalize aborts in the outer catch, including aborts while reading a body.
      if (controller.signal.aborted || error?.name === 'AbortError') throw error
      const rootCause = error?.cause && typeof error.cause === 'object' ? error.cause : error
      const transportError = new Error('OPENAI_TRANSPORT_ERROR', { cause: rootCause })
      transportError.code = 'OPENAI_TRANSPORT_ERROR'
      transportError.causeType = error?.name || null
      transportError.detail = error?.message || null
      transportError.providerDiagnostics = {
        providerCallStartedAt,
        providerCallResolvedAt: null,
        providerCallAbortedAt: null,
        abortReason: null,
        timeoutSource: null,
        timeoutMs,
        model,
        responseFormatName,
        providerRequestId: null,
      }
      console.warn('[openai][transport_error]', buildSafeOpenAiErrorDiagnostic(transportError))
      throw transportError
    }
    providerRequestId = response.headers?.get?.('x-request-id') || null
    providerCallResolvedAt = new Date().toISOString()
    emit({
      type: 'resolved',
      providerCallResolvedAt,
      providerRequestId,
      status: response.status,
      model,
      responseFormatName,
    })

    if (!response.ok) {
      const errorText = await response.text()
      const error = new Error(`OPENAI_REQUEST_FAILED:${response.status}`)
      error.code = 'OPENAI_REQUEST_FAILED'
      error.status = response.status
      error.detail = errorText
      error.providerRequestId = providerRequestId
      error.providerDiagnostics = {
        providerCallStartedAt,
        providerCallResolvedAt: new Date().toISOString(),
        providerCallAbortedAt: null,
        abortReason: null,
        timeoutSource: null,
        timeoutMs,
        model,
        responseFormatName,
        providerRequestId,
      }
      console.warn('[openai][http_error]', buildSafeOpenAiErrorDiagnostic(error))
      throw error
    }

    let data
    try {
      data = await response.json()
    } catch (error) {
      // A malformed HTTP JSON envelope is a response-structure failure, not a
      // network timeout. Retain the original behavior outside this V2 operation.
      if (responseFormatName === 'problem_v2_facilitate' && error instanceof SyntaxError) {
        error.code = 'OPENAI_INVALID_RESPONSE'
        error.providerRequestId = providerRequestId
        error.providerDiagnostics = { providerCallStartedAt, providerCallResolvedAt, timeoutMs, model, responseFormatName, providerRequestId }
      }
      throw error
    }
    controller.signal.throwIfAborted()
    const choice = data?.choices?.[0]
    const content = choice?.message?.content
    const finishReason = choice?.finish_reason || null
    const providerFinishedAt = new Date().toISOString()
    const v2Diagnostics = responseFormatName?.startsWith('problem_v2_')
      ? { responseModel: data?.model || null, rawUsage: data?.usage || null, serviceTier: data?.service_tier || null, refusal: choice?.message?.refusal || null } : {}
    if (!content || (responseFormatName === 'problem_v2_facilitate' && typeof content !== 'string')) {
      const code = content ? 'OPENAI_INVALID_RESPONSE' : 'OPENAI_EMPTY_RESPONSE'
      const error = new Error(code)
      error.code = code
      if (responseFormatName?.startsWith('problem_v2_')) error.usage = data?.usage
      error.providerRequestId = providerRequestId || data?.id || null
      error.providerDiagnostics = {
        providerCallStartedAt,
        providerCallResolvedAt: providerFinishedAt,
        providerCallAbortedAt: null,
        abortReason: null,
        timeoutSource: null,
        timeoutMs,
        model,
        responseFormatName,
        providerRequestId: error.providerRequestId,
        ...v2Diagnostics,
        finishReason,
        outputTokenLimit: maxTokens,
        responseTruncated: finishReason === 'length',
      }
      throw error
    }

    return {
      content: content.trim(),
      usage: data?.usage,
      finishReason,
      providerRequestId: providerRequestId || data?.id || null,
      latencyMs: Date.now() - startedAt,
      providerDiagnostics: {
        providerCallStartedAt,
        providerCallResolvedAt: providerFinishedAt,
        providerCallAbortedAt: null,
        abortReason: null,
        timeoutSource: null,
        timeoutMs,
        model,
        ...v2Diagnostics,
        responseFormatName,
        providerRequestId: providerRequestId || data?.id || null,
        finishReason,
        outputTokenLimit: maxTokens,
        responseTruncated: finishReason === 'length',
      },
    }
  } catch (error) {
    if (controller.signal.aborted || error?.name === 'AbortError') {
      const timeoutError = new Error('OPENAI_REQUEST_TIMEOUT', { cause: error })
      timeoutError.code = 'OPENAI_REQUEST_TIMEOUT'
      timeoutError.providerRequestId = providerRequestId
      timeoutError.providerDiagnostics = {
        providerCallStartedAt, providerCallResolvedAt,
        providerCallAbortedAt: providerCallAbortedAt || new Date().toISOString(),
        abortReason: abortReason || 'abort_error',
        timeoutSource: abortReason === 'timeout' ? 'callOpenAIChat.setTimeout' : 'fetch_abort',
        timeoutMs, model, responseFormatName, providerRequestId,
      }
      console.warn('[openai][request_timeout]', buildSafeOpenAiErrorDiagnostic(timeoutError))
      throw timeoutError
    }
    throw error
  } finally {
    clearTimeout(timeout)
  }
}
