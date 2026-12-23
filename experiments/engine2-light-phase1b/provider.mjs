import { MODEL, LIMITS, digest, usageCost, usd } from './config.mjs';
import { VERSION, classifierSchema } from '../../src/engine2-light/contract.mjs';
const fail = code => Object.assign(new Error(code), { code });
export function transportBody(request, limits = LIMITS) {
  if (request.version !== VERSION || request.response_format?.json_schema?.strict !== true
    || digest(request.response_format.json_schema.schema) !== digest(classifierSchema)) throw fail('CONTRACT_MISMATCH');
  return { model: MODEL, temperature: 0, max_completion_tokens: limits.maxOutputTokens, stream: false, store: false,
    messages: request.messages, response_format: request.response_format };
}
export const reservationFor = (body, limits = LIMITS) => {
  const requestBytes = Buffer.byteLength(JSON.stringify(body));
  // Conservative byte bound plus framing reserve, NOT an exact tokenizer or invoice guarantee.
  const inputTokens = requestBytes + 4096;
  return { requestBytes, inputTokens, usd: usd(inputTokens, limits.maxOutputTokens) };
};
export class OpenAIClassifierProvider {
  constructor({ apiKey, budget, onEvent, fetchImpl = globalThis.fetch, limits = LIMITS }) {
    if (typeof apiKey !== 'string' || !apiKey.trim()) throw fail('OPENAI_API_KEY_REQUIRED');
    this.apiKey = apiKey; this.budget = budget; this.onEvent = onEvent; this.fetch = fetchImpl; this.limits = limits;
    this.last = null;
  }
  async generate(request, { signal } = {}) {
    const started = performance.now();
    const body = transportBody(request, this.limits), reservation = reservationFor(body, this.limits);
    const event = { status: 'prepared', body, reservation, raw: null, usage: null, billed: null, error: null, sent: false };
    this.last = event;
    if (reservation.requestBytes > this.limits.maxRequestBytes) event.error = 'REQUEST_LIMIT';
    else if (this.budget.calls >= this.budget.maxCalls || this.budget.committedUsd + reservation.usd > this.budget.maxUsd) event.error = 'BUDGET_LIMIT';
    if (event.error) { event.status = 'blocked'; await this.onEvent(event); throw fail(event.error); }
    this.budget.calls++; this.budget.committedUsd += reservation.usd;
    event.status = 'reserved'; event.budget = structuredClone(this.budget);
    await this.onEvent(event); // Reservation must be durable before network I/O.
    const abort = new AbortController();
    const outerAbort = () => abort.abort();
    signal?.addEventListener('abort', outerAbort, { once: true });
    if (signal?.aborted) abort.abort();
    let timer;
    try {
      const work = async () => {
        if (abort.signal.aborted) throw fail('TIMEOUT');
        event.sent = true;
        const response = await this.fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST', headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body), signal: abort.signal,
        });
        if (abort.signal.aborted) throw fail('TIMEOUT');
        event.httpStatus = response.status; event.requestId = response.headers.get('x-request-id');
        if (!response.ok) throw fail('API_ERROR'); // Do not serialize arbitrary error bodies/headers.
        let result;
        try { result = await response.json(); } catch { throw fail('INVALID_API_RESPONSE'); }
        if (abort.signal.aborted) throw fail('TIMEOUT');
        event.usage = result.usage ?? null; event.billed = usageCost(event.usage); event.model = result.model ?? null;
        const choice = result.choices?.[0];
        event.finishReason = choice?.finish_reason ?? null;
        event.raw = typeof choice?.message?.content === 'string' ? choice.message.content : null;
        event.refusal = choice?.message?.refusal ?? null;
        if (event.billed) this.budget.committedUsd += event.billed.usd - reservation.usd;
        if (event.model !== MODEL) throw fail('MODEL_MISMATCH');
        if (!event.billed) throw fail('USAGE_UNKNOWN');
        if (event.billed.usd > reservation.usd) throw fail('RESERVATION_EXCEEDED');
        if (event.refusal) throw fail('MODEL_REFUSAL');
        if (event.finishReason !== 'stop') throw fail('INCOMPLETE_RESPONSE');
        if (event.raw === null || !event.raw.length) throw fail('EMPTY_RESPONSE');
        if (Buffer.byteLength(event.raw) > this.limits.maxResponseBytes) throw fail('RESPONSE_LIMIT');
      };
      await Promise.race([work(), new Promise((_, reject) => {
        timer = setTimeout(() => { abort.abort(); reject(fail('TIMEOUT')); }, this.limits.transportTimeoutMs);
      })]);
      event.status = 'completed';
    } catch (error) {
      const codes = ['API_ERROR', 'INVALID_API_RESPONSE', 'MODEL_MISMATCH', 'USAGE_UNKNOWN', 'RESERVATION_EXCEEDED',
        'MODEL_REFUSAL', 'INCOMPLETE_RESPONSE', 'EMPTY_RESPONSE', 'RESPONSE_LIMIT', 'TIMEOUT'];
      event.error = abort.signal.aborted ? 'TIMEOUT' : codes.includes(error.code) ? error.code : 'NETWORK_ERROR';
      const cause = error.cause?.code;
      if (['ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'ECONNREFUSED', 'EPERM', 'EACCES'].includes(cause)) event.causeCode = cause;
      event.status = 'failed';
    } finally {
      clearTimeout(timer); signal?.removeEventListener('abort', outerAbort);
      event.elapsedMs = Math.round((performance.now() - started) * 100) / 100;
      event.budget = structuredClone(this.budget);
      await this.onEvent(event);
    }
    if (event.error) throw fail(event.error);
    return { content: event.raw, usage: event.usage, model: event.model, requestId: event.requestId };
  }
}
