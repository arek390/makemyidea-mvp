import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { applyClassification } from '../../src/engine2-light/memory.mjs';
import { buildClassifierRequest } from '../../src/engine2-light/classifier.mjs';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';
import { buildFacilitatorRequest } from '../../experiments/engine2-light-phase2b/facilitator.mjs';
import { emptyPerspectives } from '../../experiments/engine2-light-phase2b/perspectives.mjs';

// Authored operation payloads exercise contracts/storage only, never model decisions or conversations.
const at = '2026-10-30T17:00:00.000Z';
const message = { id: 'new-source', seq: 1, role: 'user', text: 'Aktualizacja ustaleń.' };
const record = (id, text, category = 'asIs') => ({ id, sessionId: `light_${'a'.repeat(64)}`,
  text, category, context: 'Urządzenie A.', sourceMessageId: 'original-source',
  status: 'active', reason: null, createdAt: '2026-10-30T16:00:00.000Z', updatedAt: '2026-10-30T16:00:00.000Z' });
const initial = () => ({ id: `light_${'a'.repeat(64)}`, messages: [message], records: [
  record('symptom', 'Urządzenie przerywa pracę.', 'notWorking'),
  record('limit', 'Limit temperatury wynosi 50 °C.', 'shouldBe'),
], changes: [], tensions: [], classifications: {} });
const add = (text, category = 'asIs') => ({ kind: 'add', text, category, context: 'Urządzenie A.' });
const active = state => state.records.filter(r => r.status === 'active');
function apply(state, items) {
  let index = 0;
  const result = applyClassification(state, message, JSON.stringify({ items, tensions: [] }), {
    id: () => `record-${state.records.length + ++index}`, now: at,
  });
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.diagnostics.errors, []);
  assert.deepEqual(result.diagnostics.rejected, []);
  return result;
}
const correction = { kind: 'correct', targetId: 'limit', text: 'Limit temperatury wynosi 60 °C.',
  category: 'shouldBe', context: 'Urządzenie A.', reason: 'Użytkownik jawnie poprawił błędną wartość limitu.' };

test('distinct findings about one problem coexist without rewriting previous records', () => {
  const before = initial(), saved = structuredClone(before);
  const items = [add('Przerwy występują częściej przy wyższej temperaturze otoczenia.', 'notWorking'),
    add('Urządzenie musi działać bez dostępu do sieci.', 'shouldBe')];
  const out = apply(before, items);
  assert.deepEqual(before, saved);
  assert.deepEqual(out.state.records.slice(0, saved.records.length), saved.records);
  assert.equal(active(out.state).length, saved.records.length + items.length);
  assert.equal(out.diagnostics.newRecords, 2);
  assert.equal(out.diagnostics.appliedCorrections, 0);
  for (const item of items) {
    const added = active(out.state).find(r => r.text === item.text);
    assert.equal(added.category, item.category);
    assert.equal(added.context, item.context);
    assert.equal(added.sourceMessageId, message.id);
  }
});

test('a true correction replaces only its target and preserves original content and provenance', () => {
  const before = initial(), saved = structuredClone(before);
  const out = apply(before, [correction]);
  assert.deepEqual(before, saved);
  assert.deepEqual(out.state.records.find(r => r.id === 'symptom'), saved.records[0]);
  assert.deepEqual(out.state.records.find(r => r.id === 'limit'), {
    ...saved.records[1], status: 'superseded', updatedAt: at,
  });
  const replacement = active(out.state).find(r => r.category === 'shouldBe');
  assert.equal(replacement.text, correction.text);
  assert.equal(replacement.sourceMessageId, message.id);
  assert.notEqual(replacement.id, correction.targetId);
  assert.equal(active(out.state).length, active(before).length);
  assert.equal(out.diagnostics.appliedCorrections, 1);
  assert.deepEqual(out.state.changes, [
    { at, sourceMessageId: message.id, recordId: 'limit', from: 'active', to: 'superseded', reason: correction.reason },
    { at, sourceMessageId: message.id, recordId: replacement.id, from: null, to: 'active', reason: null },
  ]);
});

test('record versions and transition history survive durable storage reopening', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'light-incremental-matrix-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const before = initial(), store = new FileSessionStore(root);
  await store.transact(before.id, () => ({ state: before }));
  const out = apply(await store.read(before.id), [correction]);
  await store.transact(before.id, () => ({ state: out.state }));
  const reopened = await new FileSessionStore(root).read(before.id);
  assert.deepEqual(reopened, out.state);
  assert.equal(reopened.records.find(r => r.id === 'limit').text, before.records[1].text);
  assert.equal(reopened.records.find(r => r.id === 'limit').sourceMessageId, 'original-source');
  assert.equal(reopened.changes.filter(c => c.to === 'superseded').length, 1);
});

test('explicit duplicate, exact duplicate and empty delta create no new records or history', () => {
  const before = initial();
  const out = apply(before, [
    { kind: 'duplicate', targetId: 'limit', reason: 'Użytkownik potwierdził tę samą wartość bez zmiany znaczenia.' },
    add(before.records[1].text, before.records[1].category),
  ]);
  assert.deepEqual(out.state, before);
  assert.equal(out.diagnostics.duplicates, 2);
  assert.equal(out.diagnostics.newRecords, 0);
  assert.deepEqual(apply(out.state, []).state, before);
});

test('an unresolved configuration mismatch preserves the original and a separate pending candidate', () => {
  const before = initial();
  before.records.push(record('channels', 'Konfiguracja A ma 3 kanały.'));
  const candidate = { kind: 'uncertain', targetId: 'channels', text: 'Dokumentacja podaje 4 kanały; konfiguracja jest nieznana.',
    category: 'asIs', context: 'Może dotyczyć innej konfiguracji.', reason: 'Użytkownik nie rozstrzygnął, której konfiguracji dotyczy dokumentacja.' };
  const out = apply(before, [candidate, add('Urządzenie musi działać bez dostępu do sieci.', 'shouldBe')]);
  assert.deepEqual(out.state.records.find(r => r.id === 'channels'), before.records.at(-1));
  const pending = out.state.records.filter(r => r.status === 'needs_clarification');
  assert.equal(pending.length, 1);
  assert.equal(pending[0].text, candidate.text);
  assert.equal(active(out.state).length, active(before).length + 1);
  assert.equal(out.diagnostics.appliedCorrections, 0);
  assert.equal(out.diagnostics.unresolvedMistakes, 1);
});

test('Mini receives every full active record and separate pending data in both v2 and v3', () => {
  const out = apply(initial(), [correction,
    add('Przerwy występują częściej przy wyższej temperaturze otoczenia.', 'notWorking'),
    add('Urządzenie ma dwa niezależne kanały.'),
    { kind: 'uncertain', targetId: null, text: 'Dokumentacja podaje inną konfigurację.', category: 'asIs',
      context: 'Konfiguracja nierozstrzygnięta.', reason: 'Brakuje identyfikacji wariantu.' },
  ]);
  const state = out.state, saved = structuredClone(state);
  for (const facilitatorContract of ['v2', 'v3']) {
    const input = { ...state, phase2b: { facilitatorContract, problems: { items: [], admissions: {} },
      perspectives: emptyPerspectives() } };
    const request = buildFacilitatorRequest(input, message, out);
    const context = JSON.parse(request.messages[1].content);
    for (const category of ['asIs', 'notWorking', 'shouldBe']) {
      assert.deepEqual(context.activeMatrix[category], active(state).filter(r => r.category === category));
    }
    assert.deepEqual(context.needsClarification, state.records.filter(r => r.status === 'needs_clarification'));
    assert.deepEqual(context.history, state.messages);
    assert.ok(!Object.values(context.activeMatrix).flat().some(r => r.id === 'limit'));
  }
  assert.deepEqual(state, saved);
  const classifierContext = JSON.parse(buildClassifierRequest(state, message).messages[1].content);
  assert.deepEqual(classifierContext.records, state.records.filter(r => r.status !== 'superseded'));
});

test('explicit parameter, budget and decision corrections still supersede the selected value only', () => {
  const cases = [
    ['Konfiguracja A ma 3 kanały.', 'Konfiguracja A ma 4 kanały.', 'asIs'],
    ['Budżet wynosi 2500 zł.', 'Budżet wynosi 2800 zł.', 'shouldBe'],
    ['Wybrany kolor to zielony.', 'Wybrany kolor to niebieski.', 'shouldBe'],
  ];
  for (const [previous, replacement, category] of cases) {
    const before = initial();
    before.records.push(record('selected', previous, category));
    const out = apply(before, [{ ...correction, targetId: 'selected', text: replacement, category }]);
    assert.equal(out.state.records.find(r => r.id === 'selected').status, 'superseded');
    assert.equal(out.state.records.find(r => r.id === 'selected').text, previous);
    assert.deepEqual(out.state.records.slice(0, 2), before.records.slice(0, 2));
    assert.equal(active(out.state).filter(r => r.text === replacement).length, 1);
    assert.ok(!active(out.state).some(r => r.text === previous));
    assert.equal(out.diagnostics.appliedCorrections, 1);
    assert.deepEqual(out.state.tensions, []);
  }
});
