import test from 'node:test';
import assert from 'node:assert/strict';
import { PROMPT_VERSION, VERSION, classifierSchema, validate } from '../../src/engine2-light/contract.mjs';
import { buildClassifierRequest } from '../../src/engine2-light/classifier.mjs';
import { applyClassification } from '../../src/engine2-light/memory.mjs';
import { emptyDiscovery, applyDiscoveryOperation } from '../../experiments/engine2-light-phase2b/discovery.mjs';
import { DISCOVERY_FACILITATOR_CONTRACT as contract, DISCOVERY_FACILITATOR_PROMPT_VERSION,
  DISCOVERY_FACILITATOR_SCHEMA_VERSION, buildDiscoveryFacilitatorRequest, validateDiscoveryFacilitatorResponse } from '../../experiments/engine2-light-phase2b/discovery-facilitator.mjs';
import { bodyFor } from '../../experiments/engine2-light-phase2b/transport.mjs';
import { configuration } from '../../experiments/engine2-light-perspective-discovery/config.mjs';

// Authored classification fixtures verify admission/provenance only, not a model's semantic accuracy.
// No conversation runner, model, keyword classifier or semantic evaluation is used.
globalThis.fetch = () => { throw new Error('NETWORK_FORBIDDEN_IN_INFORMATION_QUALITY_TESTS'); };
const observation = { kind: 'add', category: 'asIs', text: 'Czujnik naprzeciw śruby wskazuje zero przy nominalnym momencie dokręcania.', context: 'Obserwacja użytkownika ze stanowiska.' };
const need = { kind: 'add', category: 'notWorking', text: 'Użytkownik nie ma jeszcze pewności, jak wiarygodnie interpretować wyniki stanowiska jako rzeczywisty rozkład siły osiowej.', context: 'Wyrażona potrzeba interpretacji pomiaru.' };
function apply(items, text, before) {
  const message = { id: 'u1', role: 'user', seq: 1, text };
  const state = before ?? { id: 'fixture-session', messages: [message], records: [], changes: [], tensions: [], classifications: {} };
  const value = { items, tensions: [] }; assert.deepEqual(validate(value, classifierSchema), []);
  let n = 0;
  const out = applyClassification(state, message, JSON.stringify(value), { now: '2026-11-01T10:00:00.000Z', id: () => `new-${state.records.length + ++n}` });
  assert.deepEqual(out.diagnostics.errors, []); assert.deepEqual(out.diagnostics.rejected, []);
  return out;
}

test('an observation and an explicitly unresolved need coexist as separate sourced findings', () => {
  const out = apply([observation, need], 'Przy nominalnym momencie czujnik wskazuje zero. Nie wiem, jak wiarygodnie interpretować pomiar jako rozkład siły; pomóż mi to rozstrzygnąć.');
  assert.deepEqual(out.state.records.map(r => [r.category, r.text]), [['asIs', observation.text], ['notWorking', need.text]]);
  assert(out.state.records.every(r => r.sourceMessageId === 'u1' && r.status === 'active'));
  assert.equal(out.diagnostics.newRecords, 2); assert.equal(out.state.changes.length, 2);
});

test('a technical observation alone needs no fabricated notWorking record or column quota', () => {
  const out = apply([observation], 'Czujnik wskazuje zero przy nominalnym momencie.');
  assert.equal(out.state.records.length, 1); assert.equal(out.state.records[0].category, 'asIs');
  assert.equal(out.state.records.filter(r => r.category === 'notWorking').length, 0);
});

test('a bare request for help adds no artificial problem or correction', () => {
  const out = apply([{ kind: 'unclassified', text: 'Pomóż mi.', reason: 'Sama prośba bez informacji o problemie.' }], 'Pomóż mi.');
  assert.equal(out.state.records.length, 0); assert.equal(out.state.changes.length, 0);
  assert.equal(out.diagnostics.unclassified.length, 1);
});

test('uncertainty and user assessments retain their attributed meaning without becoming physical defects', () => {
  const hypothesis = { kind: 'add', category: 'asIs', text: 'Użytkownik podejrzewa utratę kontaktu, ale nie ma potwierdzenia.', context: 'Hipoteza użytkownika.' };
  const assessment = { kind: 'add', category: 'asIs', text: 'Użytkownik ocenia, że problem nie leży w czujnikach.', context: 'Ocena użytkownika, nie ustalona przyczyna.' };
  const out = apply([hypothesis, assessment, need], 'Podejrzewam utratę kontaktu, ale nie mam potwierdzenia. Moim zdaniem czujniki są sprawne. Nadal nie mam pewności interpretacji pomiaru.');
  assert.deepEqual(out.state.records.map(r => r.text), [hypothesis.text, assessment.text, need.text]);
  assert(out.state.records.every(r => r.status === 'active')); // No unresolved contradiction was declared.
  assert.equal(out.state.records.filter(r => r.category === 'notWorking').length, 1);
});

test('confirmation, declared duplicate and exact repeated findings do not grow either column', () => {
  const first = apply([observation, need], 'Opis obserwacji i wyrażona potrzeba.');
  const before = structuredClone(first.state);
  const confirmed = apply([{ kind: 'duplicate', targetId: before.records[1].id, reason: 'Potwierdzenie tej samej potrzeby.' }, observation, need], 'Potwierdzam te same informacje.', before);
  assert.deepEqual(confirmed.state, before); assert.equal(confirmed.diagnostics.newRecords, 0);
  assert.deepEqual(apply([], 'Bez nowych ustaleń.', before).state, before);
});

test('transport selects new prompts while classifier and Discovery response schemas retain their versions', () => {
  const state = apply([observation, need], 'Obserwacja i nierozwiązana potrzeba.').state;
  const cfg = configuration(), source = state.messages[0];
  const luna = buildClassifierRequest(state, source);
  assert.equal(PROMPT_VERSION, 'engine2-light-classifier-prompt-5'); assert.equal(luna.version, VERSION);
  assert.match(luna.messages[0].content, /^Wersja instrukcji: engine2-light-classifier-prompt-5\./);
  assert.deepEqual(luna.response_format.json_schema.schema, classifierSchema);
  assert.equal(bodyFor(luna, 'classifier', cfg).text.format.name, 'engine2_light_classifier_v2');
  const staleLuna = structuredClone(luna); staleLuna.messages[0].content = 'Wersja instrukcji: engine2-light-classifier-prompt-4.';
  assert.throws(() => bodyFor(staleLuna, 'classifier', cfg), /CONTRACT_MISMATCH/);
  state.phase2b = { discovery: emptyDiscovery() };
  const op = (key, type, data, id) => { state.phase2b.discovery = applyDiscoveryOperation(state.phase2b.discovery,
    { key, type, ...data }, { messages: state.messages, id: () => id }).memory; };
  op('p1-key', 'add_perspective', { name: 'Wiarygodność pomiaru', purpose: 'Ustalić, jakie wymagania musi spełniać wynik.', sourceMessageIds: ['u1'] }, 'p1');
  op('c1-key', 'start_cycle', { perspectiveId: 'p1' }, 'c1');
  const event = { kind: 'select_perspective', perspectiveId: 'p1' };
  const mini = buildDiscoveryFacilitatorRequest({ contract, state, event });
  assert.equal(DISCOVERY_FACILITATOR_PROMPT_VERSION, 'engine2-light-facilitator-prompt-discovery-7');
  assert.equal(mini.version, DISCOVERY_FACILITATOR_PROMPT_VERSION);
  assert.equal(DISCOVERY_FACILITATOR_SCHEMA_VERSION, 'engine2-light-facilitator-schema-discovery-3');
  assert.equal(bodyFor(mini, 'facilitator', cfg).text.format.name, 'engine2_light_discovery_facilitator_v3');
  const context = JSON.parse(mini.messages[1].content);
  assert.deepEqual(context.activeMatrix.asIs.map(r => r.text), [observation.text]);
  assert.deepEqual(context.activeMatrix.notWorking.map(r => r.text), [need.text]);
  const prepared = { reply: 'Doprecyzujmy oczekiwany wynik.', perspectiveChanges: [], answeredQuestionId: null, userDirection: null,
    question: { scope: 'exploration', rephraseOf: null, text: 'Po czym rozpoznasz, że pomiar jest wystarczająco wiarygodny?',
      purpose: 'Ustalić kryterium sukcesu.', expectedImpact: 'Doprecyzować wymaganie dotyczące wyniku.' } };
  assert.deepEqual(validateDiscoveryFacilitatorResponse({ contract, state, event, value: prepared }), []);
  assert.throws(() => bodyFor({ ...mini, version: 'engine2-light-facilitator-prompt-discovery-6' }, 'facilitator', cfg), /CONTRACT_MISMATCH/);
});
