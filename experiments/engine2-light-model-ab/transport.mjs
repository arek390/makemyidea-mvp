import assert from 'node:assert/strict';
import { PROFILES } from '../engine2-light-phase2b/config.mjs';
import { bodyFor, costFor, ResponsesAdapter, CallLedger, paidCall } from '../engine2-light-phase2b/transport.mjs';
import { MODELS, DOCS, LIMITS, fail } from './config.mjs';
export { costFor, CallLedger, paidCall };

// The inherited transport has a closed profile registry, not constructor injection.
// Extend ONLY new profiles in this isolated experiment process. No source files or old entries
// change, and this module must never be imported by an application/server.
for (const [name, profile] of Object.entries(MODELS)) {
  if (PROFILES[name]) assert.deepEqual(PROFILES[name], profile);
  else PROFILES[name] = structuredClone(profile);
}
export function callConfig(model, maxUsd, maxCalls, mode = 'live') {
  if (!Object.hasOwn(MODELS, model)) throw fail('MODEL_NOT_IN_SCOPE');
  return { mode, models: { classifier: model, facilitator: model }, limits: { ...LIMITS,
    totalUsd: maxUsd, sessionUsd: maxUsd, classifierUsd: maxUsd, facilitatorUsd: maxUsd,
    totalCalls: maxCalls, sessionCalls: maxCalls } };
}
export function candidateBody(checkpoint, model) {
  return bodyFor(checkpoint.request, checkpoint.role, callConfig(model, 1, 1));
}
export function reservation(body) {
  const p = MODELS[body.model].pricing, bytes = Buffer.byteLength(JSON.stringify(body));
  if (bytes > LIMITS.maxRequestBytes) throw fail('REQUEST_LIMIT');
  // Identical bound to the reused CallLedger.reserve; tested for equality offline.
  return { requestBytes: bytes, inputTokenBound: bytes + 4096,
    usd: ((bytes + 4096) * Math.max(p.input, p.write) + body.max_output_tokens * p.output) / 1e6 };
}
async function readBounded(response) {
  const reader = response.body.getReader(), chunks = []; let size = 0;
  try { while (true) { const { done, value } = await reader.read(); if (done) break;
    size += value.length; if (size > LIMITS.maxResponseBytes) throw fail('RESPONSE_LIMIT'); chunks.push(value); }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw fail('INVALID_API_JSON'); }
  } finally { await reader.cancel().catch(() => {}); }
}
export function normalizeWire(api, requestedModel) {
  const normalized = structuredClone(api);
  if (requestedModel === 'gpt-5.4-mini') {
    // Exact documented snapshot allowlist, not arbitrary model prefix matching or fallback.
    if (DOCS.miniReturnedModels.includes(api.model)) normalized.model = requestedModel;
    if (normalized.usage?.input_tokens_details && normalized.usage.input_tokens_details.cache_write_tokens === undefined)
      normalized.usage.input_tokens_details.cache_write_tokens = 0;
  }
  return normalized;
}
export function adapterFor({ apiKey, config, saveWire, fetchImpl = globalThis.fetch }) {
  // Reuse ResponsesAdapter's POST, parsing, token-limit/refusal/API errors and model validation.
  // Proxy only captures original safe wire fields and adapts Mini cache accounting/model alias.
  return new ResponsesAdapter({ apiKey, config, fetchImpl: async (url, options) => {
    const response = await fetchImpl(url, options);
    if (!response.ok) return response;
    const api = await readBounded(response), model = JSON.parse(options.body).model;
    const safe = Object.fromEntries(['id', 'model', 'service_tier', 'status', 'incomplete_details', 'usage', 'output']
      .filter(k => Object.hasOwn(api, k)).map(k => [k, api[k]]));
    await saveWire(safe); // Original usage/model remain available; failure stops accounting/transport.
    return new Response(JSON.stringify(normalizeWire(safe, model)), { status: response.status,
      headers: { 'Content-Type': 'application/json', 'x-request-id': response.headers.get('x-request-id') || '' } });
  } });
}
