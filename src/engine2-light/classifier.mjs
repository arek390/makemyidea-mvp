import { VERSION, classifierInstructions, classifierSchema } from './contract.mjs';
import { LightError } from './store.mjs';

// Read-only projection of persisted admission diagnostics, never a repair queue.
// Only an observed retirement of the EXACT target can retire a failed withdrawal
// (or dismissal). A missing ID cannot be linked to another record by this adapter.
export function buildAdmissionRecovery(session, message) {
  const seq = new Map(session.messages.map(m => [m.id, m.seq]));
  const records = new Map(session.records.map(r => [r.id, r]));
  const failures = new Map();
  for (const source of session.messages.filter(m => m.seq < message.seq).sort((a, b) => a.seq - b.seq)) {
    const diagnostics = session.classifications?.[source.id]?.diagnostics;
    for (const rejected of diagnostics?.rejected ?? []) {
      const item = rejected.item;
      const targetId = typeof item?.targetId === 'string' ? item.targetId : null;
      const target = records.get(targetId);
      const retirement = item?.kind === 'withdraw' || (item?.kind === 'resolve' && item.outcome === 'dismissed');
      if (retirement && target?.status === 'superseded' && (session.changes ?? []).some(c =>
        c.recordId === targetId && c.from !== null && c.to === 'superseded'
        && seq.get(c.sourceMessageId) > source.seq && seq.get(c.sourceMessageId) < message.seq)) continue;
      for (const error of diagnostics.errors ?? []) {
        if (error.path !== rejected.path && !error.path.startsWith(`${rejected.path}/`)) continue;
        const operation = typeof item?.kind === 'string' ? item.kind
          : rejected.path.startsWith('/tensions/') ? 'tension' : 'unknown';
        // Collapse repeated attempts, including different explanatory reasons, but
        // never conflate different proposed replacement content or resolve outcomes.
        const key = JSON.stringify([error.code, operation, targetId, item?.outcome,
          item?.text, item?.category, item?.context]);
        const previous = failures.get(key);
        failures.delete(key); // Most recent occurrence controls ordering.
        failures.set(key, { code: error.code, operation, targetId,
          targetStatus: targetId === null ? 'not_specified' : target?.status ?? 'missing',
          applied: false, sourceMessageId: source.id, path: rejected.path,
          occurrences: (previous?.occurrences ?? 0) + 1 });
      }
    }
  }
  const entries = [...failures.values()];
  // A visibility bound, not expiration: omitted failures remain in durable history.
  return { source: 'backend_admission', operations: entries.slice(-8), omittedCount: Math.max(0, entries.length - 8) };
}

export function buildClassifierRequest(session, message, { maxContextBytes = 300000 } = {}) {
  const context = {
    currentMessageId: message.id,
    messages: session.messages.filter(m => m.seq <= message.seq),
    records: session.records.filter(r => r.status !== 'superseded'),
    tensions: session.tensions,
  };
  const recovery = buildAdmissionRecovery(session, message);
  if (recovery.operations.length) context.admissionRecovery = recovery;
  const request = { version: VERSION, messages: [
    { role: 'system', content: classifierInstructions },
    { role: 'user', content: JSON.stringify(context) },
  ], response_format: { type: 'json_schema', json_schema: { name: 'engine2_light_classifier_v2', strict: true, schema: classifierSchema } } };
  if (Buffer.byteLength(JSON.stringify(request)) > maxContextBytes) throw new LightError('CONTEXT_LIMIT');
  return request;
}

// Provider is explicitly injected. No credentials, network adapter, routing or default model.
// generate(request, { signal }) -> { content: string, usage?: object, model?: string, requestId?: string }.
export async function classify(provider, request, { timeoutMs = 60000, maxResponseBytes = 200000 } = {}) {
  if (!provider || typeof provider.generate !== 'function') throw new LightError('CLASSIFIER_PROVIDER_REQUIRED');
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new LightError('INVALID_TIMEOUT');
  const abort = new AbortController();
  let timer;
  try {
    const result = await Promise.race([
      Promise.resolve().then(() => provider.generate(request, { signal: abort.signal })),
      new Promise((_, reject) => { timer = setTimeout(() => {
        abort.abort(); reject(new LightError('CLASSIFIER_TIMEOUT'));
      }, timeoutMs); }),
    ]);
    if (!result || typeof result.content !== 'string') throw new LightError('EMPTY_CLASSIFIER_RESPONSE');
    if (Buffer.byteLength(result.content) > maxResponseBytes) throw new LightError('RESPONSE_LIMIT');
    return { content: result.content, usage: result.usage ?? null, model: result.model ?? null, requestId: result.requestId ?? null };
  } finally { clearTimeout(timer); }
}
