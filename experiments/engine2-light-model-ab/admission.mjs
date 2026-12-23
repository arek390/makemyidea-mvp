import assert from 'node:assert/strict';
import { applyClassification, memoryDiagnostics } from '../../src/engine2-light/memory.mjs';
import { admitProblems, readiness } from '../engine2-light-phase2b/problems.mjs';
export const projection = s => ({ records: s.records, changes: s.changes, tensions: s.tensions });
export const matrix = (s, status) => Object.fromEntries(['asIs', 'notWorking', 'shouldBe'].map(k =>
  [k, s.records.filter(r => r.category === k && r.status === status)]));
export function replayClassifier(before, message, raw, after, diagnostics, status) {
  const additions = [...after.records.filter(r => !before.records.some(b => b.id === r.id)),
    ...after.tensions.filter(r => !before.tensions.some(b => b.id === r.id))];
  const ids = additions.map(r => r.id);
  const at = after.changes[before.changes.length]?.at ?? additions[0]?.createdAt ?? 'unused';
  const result = applyClassification(before, message, raw, { now: at, id: () => {
    assert.ok(ids.length, 'Replay must not invent missing IDs'); return ids.shift();
  } });
  assert.equal(ids.length, 0);
  assert.deepEqual(projection(result.state), projection(after));
  assert.deepEqual(result.diagnostics, diagnostics); assert.equal(result.status, status);
  return result;
}
// Problem admission does not inject UUID/clock. Replay compares modulo ONLY generated UUIDs and
// transaction timestamps, retaining all model text, source IDs, old IDs, operations and outcomes.
export function replayProblems(before, turnId, messageId, raw, expectedAdmission, expectedMemory) {
  const state = structuredClone(before), got = admitProblems(state, turnId, messageId, raw);
  assert.deepEqual(got.applied.map(a => a.operation), expectedAdmission.applied.map(a => a.operation));
  const generated = new Map();
  for (const [i, a] of got.applied.entries()) if (a.operation.op === 'add') generated.set(a.id, expectedAdmission.applied[i].id);
  const normalize = (v, key = '') => {
    if (Array.isArray(v)) return v.map(x => normalize(x));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normalize(x, k)]));
    if (['id', 'targetId'].includes(key) && generated.has(v)) return generated.get(v);
    if (['at', 'createdAt', 'updatedAt'].includes(key) && v === got.createdAt) return expectedAdmission.createdAt;
    return v;
  };
  assert.deepEqual(normalize(got), expectedAdmission);
  assert.deepEqual(normalize(state.phase2b.problems), expectedMemory);
  return true;
}
export function diagnostics(state) {
  return { activeMatrix: matrix(state, 'active'), pending: matrix(state, 'needs_clarification'),
    superseded: matrix(state, 'superseded'), problemMemory: state.phase2b?.problems ?? null,
    readiness: state.phase2b ? readiness(state.phase2b.problems) : null, memoryDiagnostics: memoryDiagnostics(state) };
}
