import { afterEach, describe, expect, it, vi } from 'vitest'
import { classifyLlmErrorCategory, runLlmTask } from '../../llm/llmRouter.mjs'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('classifyLlmErrorCategory', () => {
  it('classifies transport failures separately from parse and generic LLM errors', () => {
    const transportError = Object.assign(new Error('OPENAI_TRANSPORT_ERROR'), { code: 'OPENAI_TRANSPORT_ERROR' })
    const timeoutError = Object.assign(new Error('OPENAI_REQUEST_TIMEOUT'), { code: 'OPENAI_REQUEST_TIMEOUT' })
    const httpError = Object.assign(new Error('OPENAI_REQUEST_FAILED:503'), { code: 'OPENAI_REQUEST_FAILED', status: 503 })
    const parseError = new Error('Invalid model response.')

    expect(classifyLlmErrorCategory(transportError)).toBe('TRANSPORT_ERROR')
    expect(classifyLlmErrorCategory(timeoutError)).toBe('TIMEOUT')
    expect(classifyLlmErrorCategory(httpError)).toBe('API_HTTP_ERROR')
    expect(classifyLlmErrorCategory(parseError)).toBe('PARSE_ERROR')
    expect(classifyLlmErrorCategory(new Error('Unexpected failure'))).toBe('LLM_ERROR')
  })
})

describe('runLlmTask provider finish diagnostics', () => {
  it('propagates finishReason length when structured output is truncated', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: { get: () => 'req-length' },
      json: async () => ({
        id: 'chatcmpl-length',
        choices: [{
          finish_reason: 'length',
          message: { content: '{"incomplete":' },
        }],
        usage: { prompt_tokens: 10, completion_tokens: 12, total_tokens: 22 },
      }),
    } as never)

    const result = await runLlmTask({
      apiKey: 'test-key',
      aiSupportEnabled: true,
      task: 'test-structured-output',
      input: 'test',
      taskInstructions: 'Return JSON.',
      parseResponse: () => null,
      fallbackData: null,
      skipPreprocess: true,
      useDefaultModelWhenSkippingPreprocess: true,
      maxOutputTokens: 12,
    })

    expect(result.ok).toBe(false)
    expect(result.meta).toMatchObject({
      errorCategory: 'PARSE_ERROR',
      finishReason: 'length',
      outputTokenLimit: 12,
      responseTruncated: true,
      providerRequestId: 'req-length',
    })
  })
})
