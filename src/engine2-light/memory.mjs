import { classifierSchema, itemSchemas, tensionSchema, validate } from './contract.mjs';

// Only structural admission and exact references. All semantic judgments belong to the classifier.
export function applyClassification(session, message, raw, { id, now, onAdmittedAdd }) {
  const state = structuredClone(session);
  const diagnostics = { newRecords: 0, duplicates: 0, recognizedCorrections: 0, appliedCorrections: 0,
    unresolvedMistakes: 0, resolvedClarifications: 0, withdrawnRecords: 0, unclassified: [], rejected: [], errors: [],
    completenessVerified: false };
  const error = (code, path, item) => {
    diagnostics.errors.push({ code, path });
    if (item !== undefined) diagnostics.rejected.push({ path, item: structuredClone(item) });
  };
  let response;
  try { response = JSON.parse(raw); }
  catch { error('INVALID_JSON', ''); return { state, diagnostics, status: 'failed' }; }
  // Invalid envelope cannot be interpreted. Independent valid items in a valid envelope survive.
  if (!response || typeof response !== 'object' || Array.isArray(response)
    || Object.keys(response).some(k => !Object.hasOwn(classifierSchema.properties, k))
    || !Array.isArray(response.items) || !Array.isArray(response.tensions)) {
    error('INVALID_ENVELOPE', ''); return { state, diagnostics, status: 'failed' };
  }
  const existing = new Map(state.records.map(r => [r.id, r]));
  const writes = new Map();
  for (const item of response.items) if (['correct', 'resolve', 'withdraw'].includes(item?.kind) && typeof item.targetId === 'string') {
    writes.set(item.targetId, (writes.get(item.targetId) || 0) + 1);
  }
  const create = (item, status, reason = null) => {
    // Exact structural equality only. No normalization, embeddings, similarity or meaning inferred.
    const exact = state.records.find(r => r.status === status && r.text === item.text
      && r.category === item.category && r.context === item.context);
    if (exact) { diagnostics.duplicates++; return exact; }
    const record = { id: id(), sessionId: state.id, text: item.text, category: item.category,
      context: item.context, sourceMessageId: message.id, status, reason, createdAt: now, updatedAt: now };
    state.records.push(record); diagnostics.newRecords++;
    state.changes.push({ at: now, sourceMessageId: message.id, recordId: record.id, from: null, to: status, reason });
    return record;
  };
  const transition = (record, status, reason) => {
    state.changes.push({ at: now, sourceMessageId: message.id, recordId: record.id, from: record.status, to: status, reason });
    record.status = status; record.updatedAt = now;
  };
  const unresolved = (item, code, path) => {
    create(item, 'needs_clarification', item.reason);
    diagnostics.unresolvedMistakes++;
    if (code) error(code, path, item);
  };
  response.items.forEach((item, index) => {
    const itemPath = `/items/${index}`;
    const schema = item && Object.hasOwn(itemSchemas, item.kind) ? itemSchemas[item.kind] : null;
    const invalid = schema ? validate(item, schema, itemPath) : [{ code: 'UNKNOWN_ITEM_KIND', path: itemPath }];
    if (!invalid.length && Object.entries(item).some(([k, v]) => ['text', 'reason', 'targetId'].includes(k) && typeof v === 'string' && !v.trim())) {
      invalid.push({ code: 'EMPTY_CONTENT', path: itemPath });
    }
    if (invalid.length) { diagnostics.errors.push(...invalid); diagnostics.rejected.push({ path: itemPath, item }); return; }
    const target = existing.get(item.targetId);
    const usable = target && target.status !== 'superseded';
    if (item.kind === 'add') {
      const before = state.records.length;
      create(item, 'active');
      // Optional technical notification only. No operation-index/record-ID mapping or semantic change.
      if (state.records.length > before) onAdmittedAdd?.({ sourceMessageId: message.id, category: item.category });
    }
    if (item.kind === 'unclassified') diagnostics.unclassified.push({ text: item.text, reason: item.reason, sourceMessageId: message.id });
    if (item.kind === 'duplicate') {
      if (!usable) error('UNKNOWN_OR_SUPERSEDED_TARGET', itemPath, item);
      else diagnostics.duplicates++; // Equivalence is a model declaration, not verified by the backend.
    }
    if (item.kind === 'uncertain') unresolved(item,
      item.targetId !== null && !usable ? 'UNKNOWN_OR_SUPERSEDED_TARGET' : null, itemPath);
    if (item.kind === 'correct') {
      diagnostics.recognizedCorrections++;
      if (item.targetId === null) unresolved(item, 'AMBIGUOUS_CORRECTION_TARGET', itemPath);
      else if (!usable) unresolved(item, 'UNKNOWN_OR_SUPERSEDED_TARGET', itemPath);
      else if (writes.get(item.targetId) > 1) unresolved(item, 'MULTIPLE_TARGET_WRITES', itemPath);
      else {
        transition(target, 'superseded', item.reason);
        create(item, 'active');
        diagnostics.appliedCorrections++;
      }
    }
    if (item.kind === 'resolve') {
      if (!target || target.status !== 'needs_clarification') error('TARGET_NOT_CLARIFICATION', itemPath, item);
      else if (writes.get(item.targetId) > 1) error('MULTIPLE_TARGET_WRITES', itemPath, item);
      else {
        transition(target, item.outcome === 'confirmed' ? 'active' : 'superseded', item.reason);
        diagnostics.resolvedClarifications++;
      }
    }
    if (item.kind === 'withdraw') {
      if (!target || target.status !== 'active') error('TARGET_NOT_ACTIVE', itemPath, item);
      else if (writes.get(item.targetId) > 1) error('MULTIPLE_TARGET_WRITES', itemPath, item);
      else {
        transition(target, 'superseded', item.reason);
        diagnostics.withdrawnRecords++;
      }
    }
  });
  response.tensions.forEach((item, index) => {
    const p = `/tensions/${index}`;
    const issues = validate(item, tensionSchema, p);
    if (issues.length || !item.text.trim() || !item.reason.trim()) { error('INVALID_TENSION', p, item); return; }
    if (!state.tensions.some(t => t.text === item.text && t.reason === item.reason)) {
      state.tensions.push({ id: id(), sourceMessageId: message.id, text: item.text, reason: item.reason, createdAt: now });
    }
  });
  // An empty delta is legal (e.g. repeated information); completeness is never inferred.
  return { state, diagnostics, status: diagnostics.errors.length || diagnostics.unclassified.length ? 'partial' : 'completed' };
}

export function memoryDiagnostics(session) {
  const users = session.messages.filter(m => m.role === 'user');
  const latest = users.at(-1);
  const attempts = users.map(m => ({ messageId: m.id, seq: m.seq, status: session.classifications[m.id]?.status || 'pending' }));
  const outstanding = attempts.filter(a => a.status !== 'completed');
  const processed = attempts.filter(a => ['completed', 'partial'].includes(a.status));
  return { latestUserMessageId: latest?.id || null, latestUserSeq: latest?.seq || 0,
    lastProcessedUserSeq: processed.at(-1)?.seq || 0,
    current: outstanding.length === 0, outstanding,
    needsClarification: session.records.filter(r => r.status === 'needs_clarification').length,
    // 'current' measures processing, never proves semantic completeness/truth.
    completenessVerified: false };
}
