import { randomUUID } from 'node:crypto';
import { VERSION, classifierInstructions, classifierSchema } from '../../src/engine2-light/contract.mjs';
import { FACILITATOR_VERSION, facilitatorInstructions } from './facilitator.mjs';
import { PROFILES, digest, fail } from './config.mjs';

const LEDGER_ID = `light_${digest('phase2a-call-ledger')}`;
const now = () => new Date().toISOString();
const codes = new Set(['TIMEOUT', 'API_ERROR', 'API_SCHEMA_ERROR', 'API_PARAMETER_ERROR', 'MODEL_ACCESS_ERROR',
  'MODEL_MISMATCH', 'SERVICE_TIER_MISMATCH', 'OUTPUT_TOKEN_LIMIT', 'INCOMPLETE_RESPONSE', 'MODEL_REFUSAL',
  'INVALID_API_JSON', 'EMPTY_RESPONSE', 'RESPONSE_LIMIT', 'USAGE_UNKNOWN', 'RESERVATION_EXCEEDED',
  'TRANSPORT_ERROR', 'REQUEST_LIMIT', 'BUDGET_LIMIT', 'UNSETTLED_PREVIOUS_CALL', 'CONTRACT_MISMATCH']);
export const safeCode = error => codes.has(error?.code) ? error.code : 'TRANSPORT_ERROR';

export function bodyFor(request, role, config) {
  if (role === 'classifier' && (request.version !== VERSION || request.messages?.[0]?.content !== classifierInstructions
    || request.response_format?.json_schema?.strict !== true
    || digest(request.response_format.json_schema.schema) !== digest(classifierSchema))) throw fail('CONTRACT_MISMATCH');
  if (role === 'facilitator' && (request.version !== FACILITATOR_VERSION || request.messages?.[0]?.content !== facilitatorInstructions)) {
    throw fail('CONTRACT_MISMATCH');
  }
  const model = config.models[role], profile = PROFILES[model];
  if (!profile) throw fail('MODEL_MISMATCH');
  return { model, input: request.messages, text: { format: role === 'classifier'
    ? { type: 'json_schema', ...request.response_format.json_schema } : { type: 'text' } },
  store: false, stream: false, service_tier: 'default', truncation: 'disabled',
  max_output_tokens: config.limits.maxOutputTokens,
  ...(profile.reasoning ? { reasoning: { effort: profile.reasoning } } : { temperature: 0 }) };
}
export function costFor(usage, model) {
  const p = PROFILES[model];
  const input = usage?.input_tokens, output = usage?.output_tokens,
    cached = usage?.input_tokens_details?.cached_tokens,
    write = usage?.input_tokens_details?.cache_write_tokens ?? (p.reasoning ? undefined : 0),
    reasoning = usage?.output_tokens_details?.reasoning_tokens ?? (p.reasoning ? undefined : 0);
  if (![input, output, cached, write, reasoning, usage?.total_tokens].every(n => Number.isSafeInteger(n) && n >= 0)
    || cached + write > input || reasoning > output || usage.total_tokens !== input + output) return null;
  return { inputTokens: input, outputTokens: output, cachedTokens: cached, cacheWriteTokens: write,
    reasoningTokens: reasoning, nonReasoningOutputTokens: output - reasoning,
    usd: ((input - cached - write) * p.pricing.input + cached * p.pricing.cached
      + write * p.pricing.write + output * p.pricing.output) / 1e6 };
}
export class CallLedger {
  constructor(store, config) { this.store = store; this.config = config; }
  async all() { return (await this.store.read(LEDGER_ID))?.calls ?? []; }
  async reserve({ sessionId, turnId, role, request }) {
    const body = bodyFor(request, role, this.config), bytes = Buffer.byteLength(JSON.stringify(body));
    const p = PROFILES[body.model].pricing;
    const reservationUsd = this.config.mode === 'mock' ? 0
      : ((bytes + 4096) * Math.max(p.input, p.write) + body.max_output_tokens * p.output) / 1e6;
    return this.store.transact(LEDGER_ID, old => {
      const state = old ?? { calls: [] };
      const same = state.calls.find(c => c.turnId === turnId && c.role === role);
      if (same) throw fail('CALL_ALREADY_CLAIMED');
      const limits = this.config.limits;
      const sent = state.calls.filter(c => c.status !== 'blocked');
      const own = sent.filter(c => c.sessionId === sessionId), byRole = own.filter(c => c.role === role);
      const sum = calls => calls.reduce((s, c) => s + (c.billed?.usd ?? c.reservationUsd), 0);
      let error = bytes > limits.maxRequestBytes ? 'REQUEST_LIMIT' : null;
      if (sent.some(c => ['unknown', 'interrupted'].includes(c.status))) error ||= 'UNSETTLED_PREVIOUS_CALL';
      if (sent.length >= limits.totalCalls || own.length >= limits.sessionCalls
        || sum(sent) + reservationUsd > limits.totalUsd || sum(own) + reservationUsd > limits.sessionUsd
        || sum(byRole) + reservationUsd > limits[`${role}Usd`]) error ||= 'BUDGET_LIMIT';
      const call = { id: randomUUID(), order: state.calls.length + 1, sessionId, turnId, role,
        configuredModel: body.model, mode: this.config.mode, promptVersion: request.version,
        status: error ? 'blocked' : 'reserved', error, createdAt: now(), request, body,
        reservationUsd: error ? 0 : reservationUsd, requestBytes: bytes,
        raw: null, usage: null, billed: null, elapsedMs: null, actualModel: null };
      state.calls.push(call);
      return { state, value: call };
    });
  }
  async update(id, patch) {
    return this.store.transact(LEDGER_ID, state => {
      const call = state?.calls.find(c => c.id === id);
      if (!call) throw fail('CALL_NOT_FOUND');
      Object.assign(call, patch);
      return { state, value: call };
    });
  }
  async interrupt() {
    for (const call of await this.all()) if (call.status === 'reserved') {
      await this.update(call.id, { status: 'interrupted', error: 'PROCESS_INTERRUPTED', finishedAt: now() });
    }
  }
}

async function limitedJson(response, limit) {
  const reader = response.body?.getReader();
  if (!reader) throw fail('INVALID_API_JSON');
  const chunks = []; let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      length += value.length;
      if (length > limit) throw fail('RESPONSE_LIMIT');
      chunks.push(value);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw fail('INVALID_API_JSON'); }
  } finally { await reader.cancel().catch(() => {}); }
}

// No SDK retries, tools, fallback, environment serialization or arbitrary error messages.
export class ResponsesAdapter {
  constructor({ apiKey, config, fetchImpl = globalThis.fetch }) {
    if (!apiKey?.trim()) throw fail('OPENAI_API_KEY_REQUIRED');
    Object.assign(this, { apiKey, config, fetch: fetchImpl });
  }
  async generate(body, { signal }) {
    const response = await this.fetch('https://api.openai.com/v1/responses', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify(body), signal,
    });
    if (!response.ok) {
      let api; try { api = await limitedJson(response, 20000); } catch { /* Only safe status/code retained. */ }
      const code = api?.error?.code;
      throw fail([401, 403, 404].includes(response.status) ? 'MODEL_ACCESS_ERROR'
        : code === 'invalid_json_schema' ? 'API_SCHEMA_ERROR'
          : code === 'unsupported_parameter' ? 'API_PARAMETER_ERROR' : 'API_ERROR');
    }
    const api = await limitedJson(response, this.config.limits.maxResponseBytes);
    const raw = (api.output ?? []).filter(o => o.type === 'message').flatMap(o => o.content ?? [])
      .filter(o => o.type === 'output_text').map(o => o.text).join('');
    let error = api.model !== body.model ? 'MODEL_MISMATCH' : null;
    if (api.service_tier !== 'default') error ||= 'SERVICE_TIER_MISMATCH';
    if (api.status !== 'completed') error ||= api.incomplete_details?.reason === 'max_output_tokens'
      ? 'OUTPUT_TOKEN_LIMIT' : 'INCOMPLETE_RESPONSE';
    if ((api.output ?? []).some(o => o.content?.some(c => c.type === 'refusal'))) error ||= 'MODEL_REFUSAL';
    if (!raw?.trim()) error ||= 'EMPTY_RESPONSE';
    return { content: raw, model: api.model, usage: api.usage ?? null, requestId: response.headers.get('x-request-id'),
      responseId: api.id, apiStatus: api.status, error };
  }
}

export async function paidCall({ ledger, adapter, config, sessionId, turnId, role, request, signal }) {
  const entry = await ledger.reserve({ sessionId, turnId, role, request });
  if (entry.error) throw fail(entry.error);
  const started = performance.now(), abort = new AbortController();
  const onAbort = () => abort.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) abort.abort();
  let timer;
  try {
    // Late providers cannot mutate ledger after the winning timeout branch.
    const result = await Promise.race([
      Promise.resolve().then(() => { if (abort.signal.aborted) throw fail('TIMEOUT');
        return adapter.generate(entry.body, { signal: abort.signal, role, request }); }),
      new Promise((_, reject) => { timer = setTimeout(() => { abort.abort(); reject(fail('TIMEOUT')); }, config.limits.timeoutMs); }),
    ]);
    const billed = config.mode === 'mock'
      ? { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, usd: 0, simulated: true }
      : costFor(result.usage, entry.configuredModel);
    const error = result.model !== entry.configuredModel ? 'MODEL_MISMATCH'
      : result.error || (!billed ? 'USAGE_UNKNOWN' : billed.usd > entry.reservationUsd ? 'RESERVATION_EXCEEDED' : null);
    const safeError = error && safeCode({ code: error });
    await ledger.update(entry.id, { status: !billed ? 'unknown' : safeError ? 'failed' : 'completed', error: safeError,
      raw: result.content ?? null, usage: result.usage ?? null, billed, actualModel: result.model ?? null,
      responseId: result.responseId ?? null, providerRequestId: result.requestId ?? null,
      apiStatus: result.apiStatus ?? null, elapsedMs: Math.round(performance.now() - started), finishedAt: now() });
    if (safeError) throw fail(safeError);
    if (typeof result.content !== 'string' || !result.content.trim()) throw fail('EMPTY_RESPONSE');
    return { content: result.content, model: result.model, usage: result.usage ?? null, requestId: result.requestId ?? null };
  } catch (error) {
    const current = (await ledger.all()).find(c => c.id === entry.id);
    if (current.status === 'reserved') await ledger.update(entry.id, {
      status: config.mode === 'live' ? 'unknown' : 'failed', error: safeCode(error), finishedAt: now(),
      elapsedMs: Math.round(performance.now() - started) });
    throw fail(safeCode(error));
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
}

export class DemoAdapter {
  async generate(body, { role, request }) {
    // Explicit fixture, not an alternative semantic classifier. No network even with an API key set.
    if (role === 'classifier') {
      const context = JSON.parse(request.messages[1].content);
      const message = context.messages.find(m => m.id === context.currentMessageId);
      return { model: body.model, content: JSON.stringify({ items: [{ kind: 'add', category: 'asIs',
        text: message.text, context: 'DEMO: dosłowna wiadomość; bez oceny semantycznej.' }], tensions: [] }) };
    }
    return { model: body.model, content: 'To odpowiedź kontrolowana w trybie offline. Jaki rezultat tej zmiany byłby dla Ciebie najbardziej użyteczny?' };
  }
}
