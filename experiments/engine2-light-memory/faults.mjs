import { applyResponse, initialMemory, selector } from './memory.mjs';
import { emptyMatrix, emptySignals } from './contracts.mjs';
import { compareFixture } from './evaluation.mjs';

// Explicit adversarial responses, not manually repaired model outputs.
export function faultProbes() {
  const record = { text: 'Trzy czujniki.', context: 'Stanowisko A.', sourceTurns: [1] };
  const common = { assistantMessage: 'Tekst niezależnego wyniku.', signals: emptySignals(), planReadiness: { recommendation: 'continue', reason: 'Fixture.', risks: [] } };
  const response = (variant, value = {}) => ({ ...common, ...(variant === 'A' ? { snapshot: emptyMatrix() } : variant === 'B' ? { operations: [] } : { additions: [], corrections: [] }), ...value });
  const add = variant => response(variant, variant === 'A' ? { snapshot: { ...emptyMatrix(), asIs: [record] } } : variant === 'B' ? { operations: [{ type: 'add', column: 'asIs', record }] } : { additions: [{ column: 'asIs', record }] });
  const apply = (s, v, r, turn = 1) => applyResponse(s, v, JSON.stringify(r), turn);
  const results = [];
  for (const variant of ['A', 'B', 'C']) {
    const previous = apply(initialMemory(), variant, add(variant)).state;
    const omitted = apply(previous, variant, response(variant), 2);
    results.push({ probe: 'omit_old_fact', variant, technicalErrors: omitted.errors, activeRecords: omitted.state.matrix.asIs.length,
      exactFixture: compareFixture(omitted.state, { matrix: { ...emptyMatrix(), asIs: [record] }, signals: emptySignals() }) });
    const invented = structuredClone(add(variant));
    if (variant === 'A') invented.snapshot.asIs[0].text = 'Kalibracja wykonana.';
    else if (variant === 'B') invented.operations[0].record.text = 'Kalibracja wykonana.';
    else invented.additions[0].record.text = 'Kalibracja wykonana.';
    const unsupported = apply(initialMemory(), variant, invented);
    results.push({ probe: 'unsupported_fact_with_existing_source_number', variant, technicalErrors: unsupported.errors,
      exactFixture: compareFixture(unsupported.state, { matrix: emptyMatrix(), signals: emptySignals() }) });
  }
  const b = apply(initialMemory(), 'B', add('B')).state;
  const invalidId = apply(b, 'B', response('B', { operations: [
    { type: 'add', column: 'shouldBe', record: { ...record, text: 'Sprawdzić powtarzalność.', sourceTurns: [2] } },
    { type: 'update', id: 'missing', column: 'asIs', record },
  ] }), 2);
  results.push({ probe: 'unknown_id_with_independent_add', variant: 'B', technicalErrors: invalidId.errors,
    oldFactRetained: invalidId.state.matrix.asIs.length === 1, independentAddRetained: invalidId.state.matrix.shouldBe.length === 1 });
  let c = apply(initialMemory(), 'C', add('C')).state;
  c = apply(c, 'C', add('C'), 2).state;
  const ambiguous = apply(c, 'C', response('C', { corrections: [{ description: 'Korekta.', target: selector('asIs', record), replacement: null, resolution: 'confirmed', clarificationTurn: 3 }] }), 3);
  results.push({ probe: 'ambiguous_content_selector', variant: 'C', technicalErrors: ambiguous.errors,
    activeRecords: ambiguous.state.matrix.asIs.length, pending: ambiguous.state.pending.length });
  return results;
}
