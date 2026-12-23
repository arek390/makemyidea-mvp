import { COLUMNS, schemas, recordSchema, additionSchema, operationSchema, correctionSchema, signalsSchema, validate, emptyMatrix, emptySignals } from './contracts.mjs';

export const initialMemory = () => ({ matrix: emptyMatrix(), signals: emptySignals(), journal: [], pending: [], nextId: 1 });
export const recordValue = ({ text, context, sourceTurns }) => ({ text, context, sourceTurns });
export const selector = (column, record) => ({ column, text: record.text, context: record.context });
export const sameTarget = (a, b) => a.column === b.column && a.text === b.text && a.context === b.context;
const locations = state => COLUMNS.flatMap(column => state.matrix[column].map((record, index) => ({ column, record, index })));
export function publicMemory(state, variant) {
  return {
    matrix: Object.fromEntries(COLUMNS.map(c => [c, state.matrix[c].map(r => variant === 'B' ? structuredClone(r) : recordValue(r))])),
    signals: structuredClone(state.signals),
    ...(variant === 'C' ? { pendingCorrections: structuredClone(state.pending) } : {}),
  };
}
function sourcesErrors(record, turn, path) {
  const errors = [];
  if (!record.sourceTurns.length || record.sourceTurns.some(n => n < 1 || n > turn)) errors.push({ code: 'UNKNOWN_SOURCE_TURN', path });
  if ('text' in record && (!record.text.trim() || !record.context.trim())) errors.push({ code: 'EMPTY_RECORD', path });
  return errors;
}

export function applyResponse(previous, variant, raw, turn) {
  const state = structuredClone(previous), errors = [];
  let response;
  try { response = JSON.parse(raw); } catch { return { state, errors: [{ code: 'INVALID_JSON', path: '' }], assistantMessage: null }; }
  const fullErrors = validate(response, schemas[variant]);
  // Keep all diagnostics, but admit independent valid components. No semantic repairs.
  errors.push(...fullErrors);
  if (!response || typeof response !== 'object' || Array.isArray(response)) return { state, errors, assistantMessage: null };
  const assistantMessage = typeof response.assistantMessage === 'string' && response.assistantMessage.trim() ? response.assistantMessage : null;
  if (!assistantMessage) {
    errors.push({ code: 'MISSING_ASSISTANT_MESSAGE', path: '/assistantMessage' });
    return { state, errors, assistantMessage: null };
  }
  const checkRecord = (r, path) => {
    const e = validate(r, recordSchema, path);
    if (!e.length) e.push(...sourcesErrors(r, turn, path));
    errors.push(...e.filter(x => !fullErrors.some(y => JSON.stringify(x) === JSON.stringify(y))));
    return e.length === 0;
  };
  const append = (column, record) => {
    const created = { id: `r${state.nextId++}`, ...structuredClone(record) };
    state.matrix[column].push(created);
    return created;
  };
  if (!validate(response.signals, signalsSchema).length) {
    let valid = true;
    for (const [kind, records] of Object.entries(response.signals)) records.forEach((r, i) => { if (!checkRecord(r, `/signals/${kind}/${i}`)) valid = false; });
    if (valid) state.signals = structuredClone(response.signals);
  }
  if (variant === 'A' && !validate(response.snapshot, schemas.A.properties.snapshot).length) {
    let valid = true;
    for (const c of COLUMNS) response.snapshot[c].forEach((r, i) => { if (!checkRecord(r, `/snapshot/${c}/${i}`)) valid = false; });
    if (valid) {
      const before = structuredClone(state.matrix);
      state.matrix = emptyMatrix();
      for (const c of COLUMNS) response.snapshot[c].forEach(r => append(c, r));
      state.journal.push({ turn, type: 'snapshot', before, after: structuredClone(state.matrix) });
    }
  }
  if (variant === 'B' && Array.isArray(response.operations)) response.operations.forEach((op, i) => {
    if (validate(op, operationSchema).length) return;
    const path = `/operations/${i}`;
    if (op.type === 'remove') {
      const e = sourcesErrors(op, turn, path); errors.push(...e); if (e.length) return;
    } else if (!checkRecord(op.record, path + '/record')) return;
    if (op.type === 'add') { const after = append(op.column, op.record); state.journal.push({ turn, type: 'add', after }); return; }
    const found = locations(state).find(x => x.record.id === op.id);
    if (!found) { errors.push({ code: 'UNKNOWN_RECORD_ID', path, id: op.id }); return; }
    const before = structuredClone(found.record);
    state.matrix[found.column].splice(found.index, 1);
    if (op.type === 'update') state.matrix[op.column].push({ id: before.id, ...structuredClone(op.record) });
    state.journal.push({ turn, type: op.type, before, operation: structuredClone(op) });
  });
  if (variant === 'C') {
    if (Array.isArray(response.additions)) response.additions.forEach((a, i) => {
      if (validate(a, additionSchema).length || !checkRecord(a.record, `/additions/${i}/record`)) return;
      state.journal.push({ turn, type: 'add', after: append(a.column, a.record) });
    });
    if (Array.isArray(response.corrections)) response.corrections.forEach((c, i) => {
      if (validate(c, correctionSchema).length) return;
      const path = `/corrections/${i}`;
      const proposal = { ...structuredClone(c), proposedAt: turn };
      const pending = state.pending.filter(p => p.description === c.description);
      const error = code => {
        errors.push({ code, path });
        if (!pending.length) state.pending.push({ ...proposal, resolution: 'pending', technicalError: code });
        state.journal.push({ turn, type: 'unresolved_correction', correction: proposal, code });
      };
      if (pending.length > 1) { error('AMBIGUOUS_PROPOSAL'); return; }
      if (pending.length && !sameTarget(pending[0].target, c.target)) { error('CORRECTION_TARGET_CHANGED'); return; }
      if (c.resolution === 'pending') {
        if (!pending.length) state.pending.push(proposal);
        state.journal.push({ turn, type: 'propose', correction: proposal }); return;
      }
      if (!Number.isSafeInteger(c.clarificationTurn) || c.clarificationTurn < 1 || c.clarificationTurn > turn || (pending.length && c.clarificationTurn <= pending[0].proposedAt)) {
        error('MISSING_LATER_CLARIFICATION'); return;
      }
      if (c.resolution === 'dismissed') {
        if (!pending.length) { error('UNKNOWN_PROPOSAL'); return; }
      } else {
        if (c.replacement && !checkRecord(c.replacement, path + '/replacement')) return;
        const targets = locations(state).filter(x => sameTarget(selector(x.column, x.record), c.target));
        if (targets.length !== 1) { error(targets.length ? 'AMBIGUOUS_TARGET' : 'UNKNOWN_TARGET'); return; }
        const found = targets[0];
        state.matrix[found.column].splice(found.index, 1);
        if (c.replacement) append(found.column, c.replacement);
      }
      state.pending = state.pending.filter(p => p.description !== c.description);
      state.journal.push({ turn, type: c.resolution, correction: proposal });
    });
  }
  return { state, errors, assistantMessage, planReadiness: validate(response.planReadiness, schemas[variant].properties.planReadiness).length ? null : response.planReadiness };
}
