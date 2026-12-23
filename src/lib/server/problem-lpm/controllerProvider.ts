import { controllerContract, LEGACY_CONTROLLER_VERSIONS, type ControllerVersions } from './controllerVersions.ts'
import { demand } from './primitives.ts'
import type { ModelResult, Usage } from './controllerTypes.ts'
export type Rates = { input: number; cachedInput: number; output: number }
export type PreparedRequest = { body: Record<string, unknown>; reservationUsd: number; pricing: Rates }
export interface ControllerProvider {
  model: string
  prepare(messages: { role: 'system' | 'user'; content: string }[], versions?: ControllerVersions): PreparedRequest
  generate(request: PreparedRequest, timeoutMs: number): Promise<ModelResult>
}
const knownMini = (model: string) => model === 'gpt-4.1-mini' || model === 'gpt-4.1-mini-2025-04-14'
// USD / million tokens, official model page checked 2026-10-10; estimated, not billing records.
export const MINI_RATES: Rates = { input: 0.4, cachedInput: 0.1, output: 1.6 }
const emptyUsage = (): Usage => ({ input: null, cachedInput: null, output: null, reasoning: null })
const count = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0 ? Number(v) : null
export class OpenAIControllerProvider implements ControllerProvider {
  readonly model: string
  private apiKey: string
  private rates: Rates | null
  private maxOutputTokens: number
  private fetcher: typeof fetch
  constructor(options: { apiKey: string; model?: string; rates?: Rates; maxOutputTokens?: number; fetcher?: typeof fetch }) {
    this.model = options.model || 'gpt-4.1-mini'; this.apiKey = options.apiKey
    this.rates = options.rates || (knownMini(this.model) ? MINI_RATES : null)
    this.maxOutputTokens = options.maxOutputTokens ?? 6000; this.fetcher = options.fetcher || fetch
    demand(Number.isSafeInteger(this.maxOutputTokens) && this.maxOutputTokens > 0 && this.maxOutputTokens <= 16000, 'INVALID_OUTPUT_LIMIT')
  }
  prepare(messages: { role: 'system' | 'user'; content: string }[], versions: ControllerVersions = LEGACY_CONTROLLER_VERSIONS): PreparedRequest {
    const contract = controllerContract(versions)
    demand(this.rates && Object.values(this.rates).every(x => Number.isFinite(x) && x >= 0) && this.rates.cachedInput <= this.rates.input && this.rates.input > 0 && this.rates.output > 0, 'PRICING_REQUIRED_FOR_BUDGET')
    const body = { model: this.model, messages, store: false, stream: false, service_tier: 'default', max_completion_tokens: this.maxOutputTokens,
      response_format: { type: 'json_schema', json_schema: { name: contract.name, strict: true, schema: contract.schema } } }
    // Byte upper bound for text tokens, schema included, with conservative framing reserve.
    const inputBound = Buffer.byteLength(JSON.stringify(body), 'utf8') + 16384
    return { body, pricing: { ...this.rates }, reservationUsd: (inputBound * this.rates.input + this.maxOutputTokens * this.rates.output) / 1_000_000 }
  }
  async generate(request: PreparedRequest, timeoutMs: number): Promise<ModelResult> {
    const start = Date.now(), controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const result: ModelResult = { content: null, actualModel: null, elapsedMs: 0, finishReason: null, usage: emptyUsage(), costUsd: null, error: null, failureClass: null }
    try {
      demand(this.apiKey.length > 0, 'MISSING_API_KEY')
      const work = async () => {
        const response = await this.fetcher('https://api.openai.com/v1/chat/completions', { method: 'POST', signal: controller.signal,
          headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify(request.body) })
        const body = await response.text() // the SAME abort/deadline covers fetch and body
        demand(response.ok, `HTTP_${response.status}`)
        demand(body.length <= 1_000_000, 'RESPONSE_TOO_LARGE')
        const parsed: unknown = JSON.parse(body)
        demand(parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed), 'INVALID_PROVIDER_RESPONSE')
        return parsed as Record<string, unknown>
      }
      const raw = await Promise.race([work(), new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('TIMEOUT')) }, timeoutMs) })])
      result.actualModel = typeof raw.model === 'string' ? raw.model : null
      const usage = raw.usage as { prompt_tokens?: unknown; completion_tokens?: unknown; prompt_tokens_details?: { cached_tokens?: unknown }; completion_tokens_details?: { reasoning_tokens?: unknown } } | undefined
      result.usage = { input: count(usage?.prompt_tokens), cachedInput: count(usage?.prompt_tokens_details?.cached_tokens), output: count(usage?.completion_tokens), reasoning: count(usage?.completion_tokens_details?.reasoning_tokens) }
      const { input, output, cachedInput } = result.usage
      const modelMatches = result.actualModel === this.model || (knownMini(this.model) && knownMini(result.actualModel || ''))
      if (modelMatches && input !== null && output !== null && cachedInput !== null && cachedInput <= input) result.costUsd = ((input - cachedInput) * request.pricing.input + cachedInput * request.pricing.cachedInput + output * request.pricing.output) / 1_000_000
      const choices = raw.choices as { finish_reason?: string; message?: { content?: unknown; refusal?: unknown } }[] | undefined
      const first = Array.isArray(choices) ? choices[0] : null
      result.finishReason = typeof first?.finish_reason === 'string' ? first.finish_reason : null
      if (first?.message?.refusal) { result.error = 'MODEL_REFUSAL'; result.failureClass = 'response' }
      else if (result.finishReason !== 'stop') { result.error = 'INCOMPLETE_RESPONSE'; result.failureClass = 'response' }
      else if (typeof first?.message?.content !== 'string' || !first.message.content.trim()) { result.error = 'EMPTY_RESPONSE'; result.failureClass = 'response' }
      else result.content = first.message.content
    } catch (error) {
      const code = error instanceof Error ? error.message : 'TRANSPORT_ERROR'
      result.error = controller.signal.aborted ? 'TIMEOUT' : (/^(HTTP_\d+|MISSING_API_KEY|RESPONSE_TOO_LARGE)$/.test(code) ? code : 'TRANSPORT_ERROR')
      result.failureClass = 'transport'
      if (error instanceof SyntaxError) { result.error = 'INVALID_PROVIDER_JSON'; result.failureClass = 'response' }
      if (code === 'INVALID_PROVIDER_RESPONSE' || code === 'RESPONSE_TOO_LARGE') { result.error = code; result.failureClass = 'response' }
    } finally { if (timer) clearTimeout(timer); result.elapsedMs = Date.now() - start }
    return result
  }
}
