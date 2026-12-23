import { VERSION, classifierSchema, classifierInstructions } from '../../src/engine2-light/contract.mjs';
import { digest, fail, modelConfig, LIMITS } from './config.mjs';

export function transportBody(request, model) {
  const config = modelConfig(model);
  if (request.version !== VERSION || request.messages?.[0]?.content !== classifierInstructions
    || request.response_format?.json_schema?.strict !== true
    || digest(request.response_format.json_schema.schema) !== digest(classifierSchema)) throw fail('CONTRACT_MISMATCH');
  return { model, input: request.messages, text: { format: { type: 'json_schema', ...request.response_format.json_schema } },
    store: false, stream: false, service_tier: 'default', truncation: 'disabled', max_output_tokens: LIMITS.maxOutputTokens,
    ...(config.reasoningEffort ? { reasoning: { effort: config.reasoningEffort } } : { temperature: 0 }) };
}
export function reservationFor(body) {
  const p = modelConfig(body.model).pricing;
  const requestBytes = Buffer.byteLength(JSON.stringify(body)), inputTokens = requestBytes + 4096;
  // Text-only conservative byte estimate + framing, not an API tokenizer/invoice guarantee.
  return { requestBytes, inputTokens, usd: (inputTokens * Math.max(p.input, p.cacheWrite) + body.max_output_tokens * p.output) / 1e6 };
}
export function usageCost(usage, model) {
  const config = modelConfig(model), p = config.pricing;
  const inputTokens = usage?.input_tokens, outputTokens = usage?.output_tokens;
  const cachedTokens = usage?.input_tokens_details?.cached_tokens;
  const cacheWriteTokens = usage?.input_tokens_details?.cache_write_tokens ?? (config.reasoningEffort ? undefined : 0);
  const reasoningTokens = usage?.output_tokens_details?.reasoning_tokens ?? (config.reasoningEffort ? undefined : 0);
  if (![inputTokens, outputTokens, cachedTokens, cacheWriteTokens, reasoningTokens, usage?.total_tokens]
    .every(n => Number.isSafeInteger(n) && n >= 0)
    || cachedTokens + cacheWriteTokens > inputTokens || reasoningTokens > outputTokens
    || usage.total_tokens !== inputTokens + outputTokens) return null;
  return { inputTokens, outputTokens, cachedTokens, cacheWriteTokens, reasoningTokens,
    nonReasoningOutputTokens: outputTokens - reasoningTokens,
    usd: ((inputTokens - cachedTokens - cacheWriteTokens) * p.input + cachedTokens * p.cached
      + cacheWriteTokens * p.cacheWrite + outputTokens * p.output) / 1e6 };
}

async function timed(work, timeoutMs, outerSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  outerSignal?.addEventListener('abort', abort, { once: true });
  if (outerSignal?.aborted) abort();
  let timer;
  try {
    return await Promise.race([work(controller.signal), new Promise((_, reject) => {
      timer = setTimeout(() => { abort(); reject(fail('TIMEOUT')); }, timeoutMs);
    })]);
  } catch (e) { if (controller.signal.aborted) throw fail('TIMEOUT'); throw e; }
  finally { clearTimeout(timer); outerSignal?.removeEventListener('abort', abort); }
}

// This is only a transport adapter. The existing service owns classification/admission.
export class ComparisonProvider {
  constructor({ model, apiKey, budget, onEvent, fetchImpl = globalThis.fetch, timeoutMs = LIMITS.transportTimeoutMs }) {
    modelConfig(model);
    if (!apiKey?.trim()) throw fail('OPENAI_API_KEY_REQUIRED');
    Object.assign(this, { model, apiKey, budget, onEvent, fetch: fetchImpl, timeoutMs, last: null });
  }
  async generate(request, { signal } = {}) {
    const started = performance.now(), body = transportBody(request, this.model), reservation = reservationFor(body);
    const e = { status: 'prepared', body, reservation, sent: false, apiResponse: null, raw: null, usage: null, billed: null, error: null };
    this.last = e;
    if (reservation.requestBytes > LIMITS.maxRequestBytes) e.error = 'REQUEST_LIMIT';
    else if (this.budget.calls >= this.budget.maxCalls || this.budget.committedUsd + reservation.usd > this.budget.maxUsd) e.error = 'BUDGET_LIMIT';
    if (e.error) { e.status = 'blocked'; await this.onEvent(e); throw fail(e.error); }
    this.budget.calls++; this.budget.committedUsd += reservation.usd;
    e.status = 'reserved'; e.budget = structuredClone(this.budget);
    await this.onEvent(e); // Durable reservation before the only POST. Failure means no network call.
    try {
      // Work returns data only. Late resolution after timeout cannot mutate events/budget.
      const received = await timed(async abortSignal => {
        if (abortSignal.aborted) throw fail('TIMEOUT');
        e.sent = true;
        const r = await this.fetch('https://api.openai.com/v1/responses', {
          method: 'POST', headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body), signal: abortSignal,
        });
        const meta = { httpStatus: r.status, requestId: r.headers.get('x-request-id') };
        if (!r.ok) {
          let detail;
          try { detail = await r.json(); } catch { /* HTTP status still identifies the API failure. */ }
          const code = detail?.error?.code;
          const apiCode = ['invalid_json_schema', 'unsupported_parameter', 'model_not_found', 'invalid_api_key',
            'rate_limit_exceeded', 'insufficient_quota'].includes(code) ? code : null;
          return { ...meta, apiCode, error: [401, 403, 404].includes(r.status) ? 'MODEL_ACCESS_ERROR'
            : code === 'invalid_json_schema' ? 'API_SCHEMA_ERROR' : code === 'unsupported_parameter' ? 'API_PARAMETER_ERROR' : 'API_ERROR' };
        }
        const text = await r.text();
        if (Buffer.byteLength(text) > LIMITS.maxResponseBytes) return { ...meta, error: 'RESPONSE_LIMIT' };
        try { return { ...meta, result: JSON.parse(text) }; }
        catch { return { ...meta, invalidApiRaw: text, error: 'INVALID_API_JSON' }; }
      }, this.timeoutMs, signal);
      Object.assign(e, { httpStatus: received.httpStatus, requestId: received.requestId, apiCode: received.apiCode ?? null });
      if (received.invalidApiRaw !== undefined) e.invalidApiRaw = received.invalidApiRaw;
      if (received.error) throw fail(received.error);
      const r = received.result;
      if (!r || typeof r !== 'object' || !Array.isArray(r.output)) throw fail('INVALID_API_RESPONSE');
      e.apiResponse = r; e.usage = r.usage ?? null; e.actualModel = r.model ?? null;
      e.apiStatus = r.status ?? null; e.incompleteReason = r.incomplete_details?.reason ?? null;
      const messages = r.output?.filter(item => item.type === 'message') ?? [];
      const parts = messages.flatMap(item => item.content ?? []);
      e.raw = parts.filter(c => c.type === 'output_text').map(c => c.text).join('');
      if (r.model !== this.model) throw fail('MODEL_MISMATCH');
      if (r.service_tier !== 'default') throw fail('SERVICE_TIER_MISMATCH');
      e.billed = usageCost(e.usage, this.model);
      if (!e.billed) throw fail('USAGE_UNKNOWN');
      this.budget.committedUsd += e.billed.usd - reservation.usd;
      if (e.billed.usd > reservation.usd || e.billed.inputTokens > reservation.inputTokens
        || e.billed.outputTokens > LIMITS.maxOutputTokens) throw fail('RESERVATION_EXCEEDED');
      if (r.status === 'incomplete' && e.incompleteReason === 'max_output_tokens') throw fail('OUTPUT_TOKEN_LIMIT');
      if (r.status !== 'completed') throw fail('INCOMPLETE_RESPONSE');
      if (parts.some(c => c.type === 'refusal')) throw fail('MODEL_REFUSAL');
      if (messages.length !== 1 || parts.length !== 1 || parts[0].type !== 'output_text'
        || typeof parts[0].text !== 'string' || !e.raw
        || r.output.some(item => !['message', 'reasoning'].includes(item.type))) throw fail('INVALID_OUTPUT');
      e.status = 'completed'; // JSON/schema/admission failures belong to the real classifier.
    } catch (error) {
      const safe = ['MODEL_ACCESS_ERROR', 'API_ERROR', 'API_SCHEMA_ERROR', 'API_PARAMETER_ERROR', 'RESPONSE_LIMIT', 'INVALID_API_JSON', 'INVALID_API_RESPONSE', 'MODEL_MISMATCH',
        'SERVICE_TIER_MISMATCH', 'USAGE_UNKNOWN', 'RESERVATION_EXCEEDED', 'OUTPUT_TOKEN_LIMIT',
        'INCOMPLETE_RESPONSE', 'MODEL_REFUSAL', 'INVALID_OUTPUT', 'TIMEOUT'];
      e.error = safe.includes(error.code) ? error.code : 'NETWORK_ERROR'; e.status = 'failed';
    }
    e.elapsedMs = Math.round(performance.now() - started);
    e.budget = structuredClone(this.budget);
    await this.onEvent(e);
    if (e.error) throw fail(e.error);
    return { content: e.raw, usage: e.usage, model: e.actualModel, requestId: e.requestId };
  }
}

export async function checkAccess(apiKey, fetchImpl = globalThis.fetch) {
  if (!apiKey?.trim()) throw fail('OPENAI_API_KEY_REQUIRED');
  const results = [];
  // Check Astra first; lack of access must not spend even the baseline generation budget.
  for (const model of ['gpt-6-astra', 'gpt-4.1-mini-2025-04-14']) {
    try {
      const result = await timed(async signal => {
        const r = await fetchImpl(`https://api.openai.com/v1/models/${model}`, {
          method: 'GET', headers: { Authorization: `Bearer ${apiKey}` }, signal,
        });
        if (!r.ok) return { model, status: 'failed', httpStatus: r.status, error: 'MODEL_ACCESS_ERROR' };
        const data = await r.json();
        return { model, status: data.id === model ? 'available' : 'failed', returnedId: data.id,
          ...(data.id === model ? {} : { error: 'MODEL_MISMATCH' }) };
      }, LIMITS.accessTimeoutMs);
      results.push(result);
    } catch (error) { results.push({ model, status: 'failed', error: error.code === 'TIMEOUT' ? 'TIMEOUT' : 'ACCESS_CHECK_FAILED' }); }
    if (results.at(-1).status !== 'available') break;
  }
  return results;
}
