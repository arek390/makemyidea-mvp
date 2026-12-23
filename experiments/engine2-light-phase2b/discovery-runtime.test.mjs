import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ChatEngine } from './engine.mjs';
import { configuration, fail } from './config.mjs';
import { bodyFor } from './transport.mjs';
import { applyDiscoveryOperation, emptyDiscovery, discoveryView } from './discovery.mjs';
import { DISCOVERY_FACILITATOR_CONTRACT as contract, buildDiscoveryFacilitatorRequest } from './discovery-facilitator.mjs';
import { applyClassification } from '../../src/engine2-light/memory.mjs';
import { VERSION, PROMPT_VERSION } from '../../src/engine2-light/contract.mjs';
import { FACILITATOR_VERSION_V3 } from './facilitator.mjs';
import { configuration as humanConfiguration } from '../engine2-light-matrix-exploration-human-final-20261030/config.mjs';

// One-event integration fixtures and prepared JSON only. No conversational runner or model.
globalThis.fetch = () => { throw new Error('NETWORK_FORBIDDEN_IN_DISCOVERY_RUNTIME_TESTS'); };
const examples = JSON.parse(await fs.readFile(new URL('./fixtures/discovery-facilitator-responses.json', import.meta.url)));
const copy = value => structuredClone(value);
const mini = fields => ({ reply: 'Zapisana reakcja.', perspectiveChanges: [], answeredQuestionId: null, userDirection: null, question: null, ...fields });
const classifier = (...items) => ({ items, tensions: [] });
const add = category => ({ kind: 'add', category, text: 'Nowe odrębne ustalenie.', context: 'Bieżąca wiadomość.' });
const q = examples.selection.question;
const select = (perspectiveId = 'p2', key = 'control-key') => ({ key, action: 'select_perspective', perspectiveId });
const noNetwork = { generate() { throw new Error('ADAPTER_MUST_NOT_BE_CALLED'); } };
const hrQuestion = 'Czy chcesz prowadzić tę sprawę najpierw samodzielnie w rozmowie z pracownikiem, czy od razu włączyć przełożonego albo HR?';

test('one Luna response preserves the observation and expressed need, closes by the admitted need and calls Mini once', async t => {
  const observation = { kind: 'add', category: 'asIs', text: 'Czujnik wskazuje zero przy nominalnym momencie.', context: 'Obserwacja użytkownika.' };
  const need = { kind: 'add', category: 'notWorking', text: 'Użytkownik nie ma pewności, jak wiarygodnie interpretować pomiar.', context: 'Wyrażona nierozwiązana potrzeba.' };
  const f = await setup(t, { selected: true, questions: 1, adapter: prepared({ luna: classifier(observation, need), facilitator: mini() }) });
  const state = await submit(f, 'Czujnik wskazuje zero przy nominalnym momencie. Nie mam pewności, jak wiarygodnie interpretować pomiar.');
  assert.deepEqual(f.adapter.calls.map(c => c.role), ['classifier', 'facilitator']);
  assert.equal(state.records.find(r => r.text === observation.text).category, 'asIs');
  assert.equal(state.records.find(r => r.text === need.text).category, 'notWorking');
  assert.equal(state.phase2b.discovery.cycles[0].endReason, 'finding');
  assert.equal(state.phase2b.discovery.cycles[0].finding.category, 'notWorking');
  assert.equal(state.phase2b.discovery.questions[0].answerState, 'pending');
  const context = f.adapter.calls[1].context;
  assert(context.activeMatrix.asIs.some(r => r.text === observation.text));
  assert(context.activeMatrix.notWorking.some(r => r.text === need.text));
  assert.equal(context.currentCycle.status, 'completed');
});
function prepared({ luna = classifier(), facilitator = mini(), onCall = async () => {}, failRole } = {}) {
  const calls = [];
  return { calls, async generate(body, options) {
    const { role, request } = options, context = JSON.parse(request.messages[1].content);
    calls.push({ role, body, request, context }); await onCall(role, context);
    if (role === failRole) throw fail('API_ERROR');
    const value = copy(role === 'classifier' ? luna : facilitator);
    // Bind fixture source placeholders to the real durable message ID, never infer semantics.
    if (role === 'facilitator') for (const change of value.perspectiveChanges) {
      change.sourceMessageIds = change.sourceMessageIds.map(id => id === '$current' ? context.currentMessageId : id);
    }
    return { model: body.model, content: JSON.stringify(value), usage: { input_tokens: 100, output_tokens: 10,
      input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 110 } };
  } };
}
async function setup(t, { selected = false, questions = 0, questionText = null, catalog = true, config, adapter = prepared() } = {}) {
  config ??= configuration({ LIGHT_FACILITATOR_CONTRACT: contract });
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'light-discovery-runtime-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const e = new ChatEngine({ root, config, adapter }); await e.initialize();
  const { session } = await e.create('discovery-session');
  if (catalog) await e.store.transact(session.id, state => {
    state.messages.push({ id: 'u0', role: 'user', text: 'Zapisany opis problemu.', seq: 1 });
    state.classifications.u0 = { version: VERSION, status: 'completed', raw: JSON.stringify(classifier()), admittedAdds: [], diagnostics: {} };
    state.records.push({ id: 'r0', category: 'notWorking', text: 'Znane ustalenie.', context: 'Opis.', status: 'active', sourceMessageId: 'u0' });
    function op(type, data, id) {
      state.phase2b.discovery = applyDiscoveryOperation(state.phase2b.discovery, { key: `seed-${id}`, type, ...data },
        { messages: state.messages, id: () => id, at: '2026-10-30T20:00:00.000Z' }).memory;
    }
    for (let i = 0; i < 2; i++) {
      const { op: unused, rationale, ...data } = copy(examples.initialization.perspectiveChanges[i]);
      data.sourceMessageIds = ['u0']; op('add_perspective', data, `p${i + 1}`);
    }
    if (selected) {
      op('start_cycle', { perspectiveId: 'p1' }, 'c1');
      for (let i = 1; i <= questions; i++) {
        const text = questionText ?? `Zapisane pytanie ${i}?`;
        state.messages.push({ id: `a${i}`, role: 'assistant', text, seq: state.messages.length + 1 });
        op('record_question', { cycleId: 'c1', assistantMessageId: `a${i}`, text }, `q${i}`);
      }
    }
    return { state, value: null };
  });
  return { e, id: session.id, adapter, config };
}
async function submit(f, text = 'Nowa wiadomość.', key = 'new-user-key') {
  await f.e.submit(f.id, { key, text }); await f.e.idle(); return f.e.state(f.id);
}
test('a 1:1 preference is accounted after Luna finding, stays closed and survives duplicate receipt and reopening', async t => {
  let f;
  const adapter = prepared({ luna: classifier({ kind: 'add', category: 'shouldBe', text: 'Najpierw rozmowa 1:1 z pracownikiem.', context: 'Preferencja użytkownika.' }),
    facilitator: mini({ answeredQuestionId: 'q1', reply: 'Możesz zacząć od spokojnego poznania przeszkód w wykorzystaniu urlopu, bez przesądzania wyjątku od zasady.' }),
    onCall: async (role, context) => {
      if (role !== 'facilitator') return;
      assert.equal(context.mode, 'cycle_closed'); assert.equal(context.currentCycle.endReason, 'finding');
      assert.equal(context.pendingQuestion.id, 'q1'); assert.match(context.pendingQuestion.text, /HR/);
      assert.equal((await f.e.state(f.id)).phase2b.discovery.questions[0].answerState, 'pending');
    } });
  f = await setup(t, { selected: true, questions: 1, questionText: hrQuestion, adapter });
  const state = await submit(f, 'preferuje rozmowę 1:1'), d = state.phase2b.discovery;
  const user = state.messages.find(m => m.text === 'preferuje rozmowę 1:1');
  assert.equal(d.questions[0].answerState, 'answered'); assert.deepEqual(d.questions[0].answerMessageIds, [user.id]);
  assert.equal(d.cycles[0].status, 'completed'); assert.equal(d.cycles[0].endReason, 'finding');
  assert.equal(d.cycles[0].finding.sourceMessageId, user.id); assert.equal(d.phase, 'awaiting_cycle_decision');
  assert.equal(d.questions.length, 1); assert.equal(d.cycles.length, 1);
  assert.equal(state.phase2b.discoveryAdmissions[state.phase2b.turns.at(-1).id].value.question, null);
  assert.deepEqual(adapter.calls.map(c => c.role), ['classifier', 'facilitator']);
  await submit(f, 'preferuje rozmowę 1:1'); assert.equal(adapter.calls.length, 2);
  assert.deepEqual((await f.e.state(f.id)).phase2b.discovery.questions[0].answerMessageIds, [user.id]);
  const reopened = new ChatEngine({ root: f.e.root, config: f.config, adapter: noNetwork }); await reopened.initialize();
  assert.deepEqual((await reopened.diagnostics(f.id)).discovery, discoveryView(d));
});

for (const sample of [
  { name: 'partial answer', text: 'Wolę rozmowę 1:1, ale nie wiem jeszcze, kiedy ją przeprowadzę.', answered: true, requirement: 'Preferowana rozmowa 1:1; termin pozostaje nieustalony.' },
  { name: 'unknown answer', text: 'Nie wiem jeszcze, którą drogę wybrać; chcę uniknąć eskalacji konfliktu.', answered: true, requirement: 'Uniknąć eskalacji konfliktu.' },
  { name: 'clarification request', text: 'Nie rozumiem pytania; zależy mi na zachowaniu dobrowolności.', answered: false, requirement: 'Zachować dobrowolność.' },
  { name: 'unrelated scheduling constraint', text: 'Jutro mogę rozmawiać tylko po południu.', answered: false, requirement: 'Rozmowa może odbyć się jutro po południu.' },
]) test(`finding respects Mini's semantic accounting for a prepared ${sample.name}`, async t => {
  const f = await setup(t, { selected: true, questions: 1, questionText: hrQuestion, adapter: prepared({
    luna: classifier({ kind: 'add', category: 'shouldBe', text: sample.requirement, context: 'Wyrażone przez użytkownika.' }),
    facilitator: mini({ answeredQuestionId: sample.answered ? 'q1' : null }) }) });
  const state = await submit(f, sample.text), d = state.phase2b.discovery;
  assert.equal(f.adapter.calls[1].context.pendingQuestion.id, 'q1');
  assert.equal(d.questions[0].answerState, sample.answered ? 'answered' : 'pending');
  assert.equal(d.questions[0].answerMessageIds.length, sample.answered ? 1 : 0);
  assert.equal(d.cycles[0].endReason, 'finding'); assert.equal(d.cycles[0].status, 'completed');
  assert.equal(d.questions.length, 1); assert.equal(d.cycles.length, 1);
  assert.equal(state.phase2b.discoveryAdmissions[state.phase2b.turns.at(-1).id].value.question, null);
  assert.deepEqual(f.adapter.calls.map(c => c.role), ['classifier', 'facilitator']);
});
async function control(f, input = select()) {
  await f.e.controlDiscovery(f.id, input); await f.e.idle(); return f.e.state(f.id);
}
async function closeFixture(f) {
  await f.e.store.transact(f.id, state => {
    state.messages.push({ id: 'closing-user', role: 'user', text: 'Zapisana odpowiedź.', seq: state.messages.length + 1 });
    for (const [key, type, data] of [
      ['close-user', 'record_user_message', { cycleId: 'c1', messageId: 'closing-user' }],
      ['close-add', 'record_admission', { cycleId: 'c1', sourceMessageId: 'closing-user', kind: 'add', category: 'shouldBe', accepted: true }],
    ]) state.phase2b.discovery = applyDiscoveryOperation(state.phase2b.discovery, { key, type, ...data }, { messages: state.messages }).memory;
    state.classifications['closing-user'] = { version: VERSION, status: 'completed', admittedAdds: [], diagnostics: {} };
    return { state, value: null };
  });
}

test('one Mini rephrase is saved canonically under question 3 without a new question or fictional answer', async t => {
  const wording = 'Jak opiszesz tę samą zależność prościej?';
  const f = await setup(t, { selected: true, questions: 3, adapter: prepared({ facilitator: mini({ question: { ...q, text: wording, rephraseOf: 'q3' } }) }) });
  let state = await submit(f, 'Sformułuj pytanie inaczej.'), saved = state.phase2b.discovery.questions[2];
  assert.equal(saved.id, 'q3'); assert.equal(saved.text, 'Zapisane pytanie 3?');
  assert.deepEqual(saved.versions.map(v => v.text), ['Zapisane pytanie 3?', wording]);
  assert.equal(state.phase2b.discovery.questions.length, 3); assert.equal(state.phase2b.discovery.cycles[0].questionIds.length, 3);
  assert(state.phase2b.discovery.questions.every(q => q.answerState === 'pending'));
  assert.equal(state.messages.at(-1).text, `Zapisana reakcja.\n\n${wording}`);
  assert.equal(state.messages.at(-1).text.split(wording).length - 1, 1);
  const turn = state.phase2b.turns.at(-1); assert.equal(state.phase2b.discoveryAdmissions[turn.id].questionId, 'q3');
  assert.deepEqual(f.adapter.calls.map(c => c.role), ['classifier', 'facilitator']);
  await submit(f, 'Sformułuj pytanie inaczej.');
  assert.equal(f.adapter.calls.length, 2); assert.equal((await f.e.state(f.id)).phase2b.discovery.questions[2].versions.length, 2);
  // Register a prepared later answer directly: no second simulated LLM exchange.
  const answer = await f.e.memory.appendMessage({ sessionId: f.id, ownerId: 'phase2b-local', key: 'later-answer-fixture', role: 'user', text: 'Zapisana odpowiedź.' });
  await f.e.store.transact(f.id, s => {
    s.phase2b.discovery = applyDiscoveryOperation(s.phase2b.discovery, { key: 'answer-rephrased-q3', type: 'record_answer',
      cycleId: 'c1', questionId: 'q3', messageId: answer.id }, { messages: s.messages }).memory;
    return { state: s, value: null };
  });
  state = await f.e.state(f.id);
  assert.equal(state.phase2b.discovery.questions[2].answerState, 'answered');
  assert.equal(state.phase2b.discovery.questions[1].answerState, 'pending');
  assert.equal(state.phase2b.discovery.cycles[0].endReason, 'question_limit');
});

for (const stage of ['before_append', 'before_revision_commit', 'after_call_receipt']) test(`revision recovery ${stage} preserves one version update and does not call a model again`, async t => {
  const f = await setup(t, { selected: true, questions: 3, adapter: prepared({ facilitator: mini({ question: { ...q, text: 'Prostsze brzmienie?', rephraseOf: 'q3' } }) }) });
  let fault = true;
  if (stage === 'before_append') {
    const append = f.e.memory.appendMessage.bind(f.e.memory);
    f.e.memory.appendMessage = input => {
      if (fault && input.role === 'assistant') { fault = false; throw new Error('INJECTED_APPEND_FAILURE'); }
      return append(input);
    };
  } else if (stage === 'before_revision_commit') {
    const transact = f.e.store.transact.bind(f.e.store);
    f.e.store.transact = (id, change) => transact(id, async state => {
      const out = await change(state);
      if (fault && out.state.phase2b.discovery.questions[2].versions.length > 1) { fault = false; throw new Error('INJECTED_REVISION_COMMIT_FAILURE'); }
      return out;
    });
  } else f.e.discoveryRuntime.commit = async () => { throw new Error('INJECTED_AFTER_CALL_RECEIPT'); };
  const interrupted = await submit(f, 'Wyjaśnij pytanie.');
  assert.equal(interrupted.phase2b.turns.at(-1).error, 'STORAGE_OR_PROCESS_ERROR');
  assert.equal(interrupted.phase2b.discovery.questions[2].versions.length, 1);
  const reopened = new ChatEngine({ root: f.e.root, config: f.config, adapter: noNetwork }); await reopened.initialize();
  const restored = await reopened.state(f.id);
  assert.equal(restored.phase2b.discovery.questions.length, 3); assert.equal(restored.phase2b.discovery.questions[2].versions.length, 2);
  assert.equal(restored.phase2b.discovery.questions[2].answerState, 'pending'); assert.equal(restored.phase2b.turns.at(-1).status, 'completed');
  const exported = await reopened.diagnostics(f.id);
  assert.equal(exported.discovery.questions[2].versions[1].text, 'Prostsze brzmienie?');
  await reopened.initialize(); assert.deepEqual((await reopened.state(f.id)).phase2b.discovery, restored.phase2b.discovery);
  assert.equal((await reopened.ledger.all()).length, 2);
});

test('a pending third question does not prevent selecting another perspective', async t => {
  const f = await setup(t, { selected: true, questions: 3, adapter: prepared({ facilitator: examples.selection }) });
  const state = await control(f), d = state.phase2b.discovery;
  assert.equal(d.cycles[0].status, 'interrupted'); assert.equal(d.questions[2].answerState, 'pending');
  assert.equal(d.activeId, 'p2'); assert.equal(d.cycles[1].questionIds.length, 1);
  assert.deepEqual(f.adapter.calls.map(c => c.role), ['facilitator']);
});

test('a current qualifying add still ends the cycle and prevents revising its now-closed question', async t => {
  const f = await setup(t, { selected: true, questions: 3, adapter: prepared({ luna: classifier(add('shouldBe')),
    facilitator: mini({ question: { ...q, rephraseOf: 'q3' } }) }) });
  const state = await submit(f);
  assert.equal(state.phase2b.discovery.cycles[0].endReason, 'finding');
  assert.equal(state.phase2b.discovery.questions[2].versions.length, 1);
  assert.equal(state.phase2b.discovery.questions[2].answerState, 'pending');
  assert.equal(state.phase2b.turns.at(-1).error, 'DISCOVERY_EXPLORATION_NOT_ACTIVE');
});

test('Discovery requires explicit configuration and cannot migrate a legacy or unversioned session', async t => {
  assert.equal(configuration().facilitatorContract, undefined);
  assert.throws(() => configuration({ LIGHT_FACILITATOR_CONTRACT: 'discovery' }), /INVALID_FACILITATOR_CONTRACT/);
  const f = await setup(t);
  assert.equal(f.config.facilitatorContract, contract);
  await f.e.store.transact(f.id, state => { delete state.phase2b.facilitatorContract; return { state, value: null }; });
  await assert.rejects(f.e.state(f.id), /SESSION_CONTRACT_MISMATCH/);
  await assert.rejects(f.e.create('discovery-session'), /SESSION_CONTRACT_MISMATCH/);
  assert.equal((await f.e.store.read(f.id)).phase2b.facilitatorContract, undefined);
});

test('first user message uses Luna then Mini and persists a list with backend IDs, without autoselection', async t => {
  const initial = copy(examples.initialization);
  initial.perspectiveChanges.forEach(c => { c.sourceMessageIds = ['$current']; });
  const adapter = prepared({ luna: classifier(add('asIs')), facilitator: initial });
  const f = await setup(t, { catalog: false, adapter }), state = await submit(f);
  assert.deepEqual(adapter.calls.map(c => c.role), ['classifier', 'facilitator']);
  assert.equal(state.records.length, 1); assert.equal(state.phase2b.discovery.items.length, 6);
  assert.equal(new Set(state.phase2b.discovery.items.map(p => p.id)).size, 6);
  assert.equal(state.phase2b.discovery.activeId, null); assert.equal(state.phase2b.discovery.cycles.length, 0);
  assert.equal(state.phase2b.discovery.questions.length, 0);
  assert.equal(adapter.calls[1].context.classifier.status, 'completed');
  assert.equal(adapter.calls[1].context.activeMatrix.asIs.length, 1);
  assert.deepEqual((await f.e.view(f.id)).counters, { userTurns: 1, controlEvents: 0, llmCalls: 2 });
  assert.equal(Object.hasOwn(await f.e.view(f.id), 'problemReadiness'), false);
});

test('insufficient first description permits selection clarification without spending an exploration question', async t => {
  const adapter = prepared({ facilitator: mini({ question: { ...q, scope: 'selection' } }) });
  const f = await setup(t, { catalog: false, adapter }), state = await submit(f);
  assert.equal(state.phase2b.discovery.questions.length, 0); assert.equal(state.phase2b.discovery.cycles.length, 0);
  assert.equal(state.messages.at(-1).text, `Zapisana reakcja.\n\n${q.text}`);
});

test('selecting any existing perspective interrupts the old cycle, calls only Mini and saves the canonical question once', async t => {
  const f = await setup(t, { selected: true, questions: 1, adapter: prepared({ facilitator: examples.selection }) });
  const before = await f.e.state(f.id), state = await control(f);
  assert.deepEqual(f.adapter.calls.map(c => c.role), ['facilitator']);
  const input = f.adapter.calls[0].context;
  assert.equal(input.control.selectedPerspective.id, 'p2');
  assert.equal(input.control.selectedPerspective.purpose, before.phase2b.discovery.items[1].purpose);
  assert.equal(input.currentMessageId, null); assert.equal(input.control.answersPreviousQuestion, false);
  assert.equal(state.messages.filter(m => m.role === 'user').length, 1);
  assert.equal(state.phase2b.discovery.cycles[0].status, 'interrupted');
  assert.equal(state.phase2b.discovery.questions[0].answerState, 'pending');
  assert.equal(state.phase2b.discovery.activeId, 'p2');
  assert.equal(state.phase2b.discovery.cycles[1].questionIds.length, 1);
  assert.equal(state.messages.at(-1).text, `${examples.selection.reply}\n\n${q.text}`);
  assert.equal(state.messages.at(-1).text.split(q.text).length - 1, 1);
  assert.deepEqual(state.records, before.records);
});

test('controls bypass only maxTurns; repeated keys and selecting the current open perspective never call Mini twice', async t => {
  const config = configuration({ LIGHT_FACILITATOR_CONTRACT: contract }); config.maxTurns = 1;
  const f = await setup(t, { selected: true, questions: 1, config, adapter: prepared({ facilitator: examples.selection }) });
  await control(f); await control(f); await control(f, select('p2', 'another-control'));
  assert.equal(f.adapter.calls.length, 1);
  const view = await f.e.view(f.id);
  assert.deepEqual(view.counters, { userTurns: 1, controlEvents: 2, llmCalls: 1 });
  assert.equal(view.session.phase2b.discovery.cycles.length, 2);
  await assert.rejects(f.e.submit(f.id, { key: 'blocked-user', text: 'Wiadomość.' }), /TURN_LIMIT/);
  await assert.rejects(f.e.controlDiscovery(f.id, select('p1', 'control-key')), /IDEMPOTENCY_CONFLICT/);
});

for (const category of ['notWorking', 'shouldBe']) test(`actual accepted add in ${category} closes before Mini and preserves the answer`, async t => {
  let f;
  const adapter = prepared({ luna: classifier(add(category)), facilitator: mini({ answeredQuestionId: 'q1' }), onCall: async role => {
    if (role === 'facilitator') {
      const state = await f.e.state(f.id);
      assert.equal(state.phase2b.discovery.cycles[0].endReason, 'finding');
      assert.equal(state.records.length, 2);
      assert.equal(adapter.calls.at(-1).context.pendingQuestion.id, 'q1');
    }
  } });
  f = await setup(t, { selected: true, questions: 1, adapter });
  const state = await submit(f), cycle = state.phase2b.discovery.cycles[0];
  assert.equal(cycle.status, 'completed'); assert.equal(cycle.endReason, 'finding');
  assert.equal(state.phase2b.discovery.questions[0].answerState, 'answered');
  assert.equal(state.phase2b.discovery.phase, 'awaiting_cycle_decision');
  assert.equal(state.phase2b.discovery.questions.length, 1);
  assert.equal(adapter.calls[1].context.mode, 'cycle_closed');
});

const nonClosing = {
  asIs: [add('asIs')],
  correct: [{ ...add('notWorking'), kind: 'correct', targetId: 'r0', reason: 'Poprawiona informacja.' }],
  duplicate: [{ kind: 'duplicate', targetId: 'r0', reason: 'Potwierdzenie.' }],
  exactDuplicateAdd: [{ kind: 'add', category: 'notWorking', text: 'Znane ustalenie.', context: 'Opis.' }],
  rejectedAdd: [{ ...add('notWorking'), extra: true }],
  uncertain: [{ ...add('notWorking'), kind: 'uncertain', targetId: 'r0', reason: 'Niezgodność.' }],
};
for (const [name, items] of Object.entries(nonClosing)) test(`${name} does not produce a Discovery finding`, async t => {
  const f = await setup(t, { selected: true, questions: 1,
    adapter: prepared({ luna: classifier(...items), facilitator: mini({ answeredQuestionId: 'q1', question: q }) }) });
  const state = await submit(f), cycle = state.phase2b.discovery.cycles[0];
  assert.equal(cycle.status, 'open'); assert.equal(cycle.finding, null); assert.equal(cycle.questionIds.length, 2);
  if (name !== 'asIs') assert.deepEqual(state.classifications[state.messages.at(-2).id].admittedAdds, []);
});

test('admission notification follows real allocation, not aggregate newRecords, record status or proposed add alone', () => {
  const state = { id: 'fixture', messages: [], records: [], changes: [], tensions: [] }, message = { id: 'user' };
  let i = 0; const events = [], options = { id: () => `r${++i}`, now: 'offline', onAdmittedAdd: e => events.push(e) };
  const first = applyClassification(state, message, JSON.stringify(classifier(add('notWorking'), add('notWorking'))), options);
  assert.equal(first.diagnostics.newRecords, 1); assert.equal(events.length, 1);
  events.length = 0;
  const corrected = applyClassification(first.state, message, JSON.stringify(classifier({ ...add('notWorking'),
    kind: 'correct', targetId: 'r1', reason: 'Poprawka.', text: 'Poprawione ustalenie.' },
    { ...add('notWorking'), text: 'Poprawione ustalenie.' })), options);
  assert.equal(corrected.diagnostics.newRecords, 1); assert.equal(events.length, 0); // add deduplicated against correct
  const keys = Object.keys(first.state.changes[0]);
  assert.equal(keys.includes('operationIndex'), false);
});

for (const finding of [false, true]) test(`third answer ends the cycle${finding ? ' with finding priority' : ' by question limit'}`, async t => {
  const f = await setup(t, { selected: true, questions: 3, adapter: prepared({
    luna: finding ? classifier(add('shouldBe')) : classifier(), facilitator: mini({ answeredQuestionId: 'q3' }) }) });
  const state = await submit(f, 'Nie wiem.'), d = state.phase2b.discovery;
  assert.equal(d.cycles[0].endReason, finding ? 'finding' : 'question_limit');
  assert.equal(d.questions[2].answerState, 'answered'); assert.equal(d.phase, 'awaiting_cycle_decision');
  assert.equal(d.questions.length, 3); assert.equal(d.cycles.length, 1);
});

test('a clarification request with answeredQuestionId:null neither answers question 3 nor creates question 4', async t => {
  const f = await setup(t, { selected: true, questions: 3, adapter: prepared({ facilitator: mini() }) });
  const state = await submit(f, 'Nie rozumiem pytania.');
  assert.equal(state.phase2b.discovery.cycles[0].status, 'open');
  assert.equal(state.phase2b.discovery.questions[2].answerState, 'pending');
  assert.equal(state.phase2b.discovery.questions.length, 3);
});

test('a fourth question or exploration after finding is rejected without losing Luna facts', async t => {
  const f = await setup(t, { selected: true, questions: 3, adapter: prepared({
    luna: classifier(add('notWorking')), facilitator: mini({ answeredQuestionId: 'q3', question: q }) }) });
  const state = await submit(f);
  assert.equal(state.records.length, 2); assert.equal(state.phase2b.discovery.questions.length, 3);
  assert.equal(state.phase2b.discovery.cycles[0].endReason, 'finding');
  assert.equal(state.phase2b.turns.at(-1).facilitatorStatus, 'failed');
  assert.equal(state.messages.at(-1).role, 'user');
});

test('Continue and reselection of an explored perspective start a fresh cycle while preserving all history', async t => {
  const f = await setup(t, { selected: true, questions: 1, adapter: prepared({ facilitator: examples.continuation }) });
  await closeFixture(f);
  const before = await f.e.state(f.id), state = await control(f, { key: 'continue-key', action: 'continue_cycle', perspectiveId: 'p1' });
  assert.equal(state.phase2b.discovery.cycles[1].number, 2); assert.equal(state.phase2b.discovery.cycles[1].questionIds.length, 1);
  assert.deepEqual(state.phase2b.discovery.cycles[0], before.phase2b.discovery.cycles[0]);
  assert.equal(state.phase2b.discovery.questions[0].answerState, 'pending');
  assert.equal(f.adapter.calls[0].context.mode, 'continue_cycle');
  assert.equal(f.adapter.calls[0].context.questionHistory.length, 1);
  await control(f, { key: 'continue-key', action: 'continue_cycle', perspectiveId: 'p1' });
  assert.equal(f.adapter.calls.length, 1);
});

test('textual switch retains same-message facts, interrupts the old cycle and leaves unanswered questions pending', async t => {
  const value = copy(examples.directionChange), f = await setup(t, { selected: true, questions: 1,
    adapter: prepared({ luna: classifier(add('asIs')), facilitator: value }) });
  const state = await submit(f, value.userDirection.userDirectionQuote);
  assert.equal(state.records.length, 2); assert.equal(state.phase2b.discovery.activeId, 'p2');
  assert.equal(state.phase2b.discovery.cycles[0].status, 'interrupted');
  assert.equal(state.phase2b.discovery.questions[0].answerState, 'pending');
  assert.equal(state.phase2b.discovery.cycles[1].questionIds.length, 1);
  assert.deepEqual(f.adapter.calls.map(c => c.role), ['classifier', 'facilitator']);
});

test('a textual selection resolves a newPerspectiveIndex to a backend ID and updates an existing stable ID', async t => {
  const quote = 'Przejdźmy do nowego wątku.';
  const change = { ...copy(examples.initialization.perspectiveChanges[2]), sourceMessageIds: ['$current'] };
  const value = mini({ perspectiveChanges: [change, { ...copy(examples.initialization.perspectiveChanges[0]),
    op: 'update', perspectiveId: 'p1', name: 'Doprecyzowana nazwa', sourceMessageIds: ['$current'] }],
    userDirection: { action: 'select_perspective', perspectiveId: null, newPerspectiveIndex: 0, userDirectionQuote: quote }, question: q });
  const f = await setup(t, { selected: true, questions: 1, adapter: prepared({ facilitator: value }) });
  const state = await submit(f, quote), d = state.phase2b.discovery;
  assert.equal(d.items.length, 3); assert.equal(d.items[0].id, 'p1'); assert.equal(d.items[0].name, 'Doprecyzowana nazwa');
  assert.equal(d.activeId, d.items[2].id); assert.equal(d.cycles[1].perspectiveId, d.items[2].id);
  assert.equal(d.questions[1].cycleId, d.cycles[1].id);
});

test('leaving a topic supports selection clarification without marking the old question answered', async t => {
  const quote = 'Nie drążmy tego tematu.';
  const f = await setup(t, { selected: true, questions: 1, adapter: prepared({ facilitator: mini({
    userDirection: { action: 'choose_perspective', perspectiveId: null, newPerspectiveIndex: null, userDirectionQuote: quote },
    question: { ...q, scope: 'selection' } }) }) });
  const state = await submit(f, quote), d = state.phase2b.discovery;
  assert.equal(d.phase, 'awaiting_selection'); assert.equal(d.activeId, null); assert.equal(d.currentCycleId, null);
  assert.equal(d.cycles[0].status, 'interrupted'); assert.equal(d.questions.length, 1); assert.equal(d.questions[0].answerState, 'pending');
});

test('an explicit textual continuation after answering question 3 opens exactly one next cycle in the same Mini call', async t => {
  const quote = 'Nie wiem. Kontynuuj ten wątek.';
  const f = await setup(t, { selected: true, questions: 3, adapter: prepared({ facilitator: mini({ answeredQuestionId: 'q3',
    userDirection: { action: 'continue_cycle', perspectiveId: 'p1', newPerspectiveIndex: null, userDirectionQuote: 'Kontynuuj ten wątek.' },
    question: q }) }) });
  const state = await submit(f, quote), d = state.phase2b.discovery;
  assert.equal(d.cycles.length, 2); assert.equal(d.cycles[0].endReason, 'question_limit');
  assert.equal(d.cycles[1].number, 2); assert.equal(d.cycles[1].questionIds.length, 1);
  assert.equal(d.questions[2].answerState, 'answered'); assert.equal(f.adapter.calls.length, 2);
});

test('switching with same-message new facts preserves the old finding and opens only the explicitly selected new cycle', async t => {
  const f = await setup(t, { selected: true, questions: 1, adapter: prepared({ luna: classifier(add('shouldBe')),
    facilitator: examples.directionChange }) });
  const state = await submit(f, examples.directionChange.userDirection.userDirectionQuote), d = state.phase2b.discovery;
  assert.equal(d.cycles[0].endReason, 'finding'); assert.equal(d.questions[0].answerState, 'pending');
  assert.equal(d.cycles[1].perspectiveId, 'p2'); assert.equal(d.cycles[1].questionIds.length, 1);
  assert.equal(state.records.length, 2);
});

test('choosing a new thread after completion clears selection, keeps the completed result and needs no LLM', async t => {
  const f = await setup(t, { selected: true, questions: 1 }); await closeFixture(f);
  const state = await control(f, { key: 'choose-new-key', action: 'choose_perspective' });
  assert.equal(state.phase2b.discovery.phase, 'awaiting_selection'); assert.equal(state.phase2b.discovery.cycles[0].endReason, 'finding');
  assert.equal(f.adapter.calls.length, 0);
});

for (const role of ['classifier', 'facilitator']) test(`${role} failure preserves saved facts and never automatically repeats the call`, async t => {
  const f = await setup(t, { selected: true, questions: 1, adapter: prepared({ luna: classifier(add('asIs')), failRole: role }) });
  const state = await submit(f), calls = await f.e.ledger.all();
  assert.equal(state.messages.at(-1).role, 'user'); assert.equal(state.phase2b.turns.at(-1).status, 'partial');
  assert.equal(state.records.length, role === 'classifier' ? 1 : 2);
  assert.equal(state.phase2b.discovery.cycles[0].status, 'open');
  assert.equal(state.phase2b.discovery.questions[0].answerState, 'pending');
  await f.e.submit(f.id, { key: 'new-user-key', text: 'Nowa wiadomość.' }); await f.e.idle();
  assert.equal((await f.e.ledger.all()).length, calls.length);
});

test('invalid Mini schema is retained as a failed receipt without applying perspectives or inventing a question', async t => {
  const f = await setup(t, { selected: true, questions: 1, adapter: prepared({ luna: classifier(add('asIs')),
    facilitator: { ...mini(), finding: true } }) });
  const state = await submit(f), turn = state.phase2b.turns.at(-1), receipt = state.phase2b.discoveryAdmissions[turn.id];
  assert.equal(receipt.finalized, true); assert(receipt.errors.length); assert.equal(receipt.assistantText, null);
  assert.equal(state.records.length, 2); assert.equal(state.phase2b.discovery.questions.length, 1);
  assert.equal(state.phase2b.discovery.cycles[0].status, 'open');
});

test('failure after receipt before assistant append resumes on the same key without a second cycle, question or call', async t => {
  const f = await setup(t, { adapter: prepared({ facilitator: examples.selection }) });
  const append = f.e.memory.appendMessage.bind(f.e.memory); let fault = true;
  f.e.memory.appendMessage = input => {
    if (fault && input.role === 'assistant') { fault = false; throw new Error('INJECTED_STORAGE_FAULT'); }
    return append(input);
  };
  let state = await control(f);
  assert.equal(state.phase2b.discovery.questions.length, 0);
  assert.equal(state.phase2b.turns.at(-1).error, 'STORAGE_OR_PROCESS_ERROR');
  await assert.rejects(f.e.controlDiscovery(f.id, select('p1', 'pending-control')), /TURN_IN_PROGRESS/);
  state = await control(f);
  assert.equal(state.phase2b.discovery.questions.length, 1); assert.equal(state.phase2b.discovery.cycles.length, 1);
  assert.equal(state.phase2b.turns.at(-1).status, 'completed'); assert.equal(f.adapter.calls.length, 1);
});

test('restart after canonical append before question commit records exactly one question without another call', async t => {
  const f = await setup(t, { adapter: prepared({ facilitator: examples.selection }) });
  const transact = f.e.store.transact.bind(f.e.store); let fault = true;
  f.e.store.transact = (id, change) => transact(id, async state => {
    const result = await change(state);
    if (fault && result.state.phase2b?.discovery.questions.length) { fault = false; throw new Error('INJECTED_FINAL_COMMIT_FAULT'); }
    return result;
  });
  const interrupted = await control(f);
  assert.equal(interrupted.messages.at(-1).role, 'assistant'); assert.equal(interrupted.phase2b.discovery.questions.length, 0);
  const reopened = new ChatEngine({ root: f.e.root, config: f.config, adapter: noNetwork }); await reopened.initialize();
  const state = await reopened.state(f.id);
  assert.deepEqual(state.messages, interrupted.messages); assert.equal(state.phase2b.discovery.questions.length, 1);
  assert.equal((await reopened.ledger.all()).length, 1);
  const exported = await reopened.diagnostics(f.id);
  assert.equal(exported.discovery.questions[0].text, q.text);
  assert.equal(exported.session.phase2b.discoveryAdmissions[state.phase2b.turns.at(-1).id].assistantText, state.messages.at(-1).text);
});

test('restart consumes a saved Mini call receipt without retrying a provider or duplicating updates', async t => {
  const f = await setup(t, { adapter: prepared({ facilitator: examples.selection }) });
  f.e.discoveryRuntime.commit = async () => { throw new Error('INJECTED_AFTER_PAID_RECEIPT'); };
  await control(f);
  const reopened = new ChatEngine({ root: f.e.root, config: f.config, adapter: noNetwork }); await reopened.initialize();
  assert.equal((await reopened.state(f.id)).phase2b.discovery.questions.length, 1);
  await reopened.initialize();
  assert.equal((await reopened.state(f.id)).phase2b.discovery.questions.length, 1);
  assert.equal((await reopened.ledger.all()).length, 1);
});

test('recovery repairs an uncertain final acknowledgement when the complete receipt was already committed', async t => {
  const f = await setup(t, { adapter: prepared({ facilitator: examples.selection }) });
  const transact = f.e.store.transact.bind(f.e.store); let fault = true;
  f.e.store.transact = async (id, change) => {
    const result = await transact(id, change);
    if (fault && Object.values((await f.e.store.read(id))?.phase2b?.discoveryAdmissions ?? {}).some(r => r.finalized)) {
      fault = false; throw new Error('INJECTED_AFTER_FINAL_WRITE');
    }
    return result;
  };
  const interrupted = await control(f);
  assert.equal(interrupted.phase2b.turns.at(-1).error, 'STORAGE_OR_PROCESS_ERROR');
  assert.equal(interrupted.phase2b.discovery.questions.length, 1);
  const reopened = new ChatEngine({ root: f.e.root, config: f.config, adapter: noNetwork }); await reopened.initialize();
  const state = await reopened.state(f.id);
  assert.equal(state.phase2b.turns.at(-1).status, 'completed'); assert.equal(state.phase2b.turns.at(-1).error, null);
  assert.equal(state.phase2b.discovery.questions.length, 1); assert.deepEqual(state.messages, interrupted.messages);
});

test('restart after Luna receipt before admission captures real adds and never calls Mini automatically', async t => {
  const f = await setup(t, { selected: true, questions: 1, adapter: prepared({ luna: classifier(add('shouldBe')) }) });
  const transact = f.e.store.transact.bind(f.e.store); let fault = true;
  f.e.store.transact = (id, change) => transact(id, async state => {
    const result = await change(state);
    if (fault && Object.values(result.state.classifications ?? {}).some(a => a.status === 'response_saved')) {
      fault = false; throw new Error('INJECTED_LUNA_RECEIPT_GAP');
    }
    return result;
  });
  await submit(f);
  const reopened = new ChatEngine({ root: f.e.root, config: f.config, adapter: noNetwork }); await reopened.initialize();
  const state = await reopened.state(f.id);
  assert.equal(state.records.length, 2); assert.equal(state.phase2b.discovery.cycles[0].endReason, 'finding');
  assert.equal(state.phase2b.discovery.questions[0].answerState, 'pending');
  assert.equal(state.phase2b.turns.at(-1).status, 'partial'); assert.equal((await reopened.ledger.all()).length, 1);
});

test('a competing control while Mini is pending is rejected without an implicit answer', async t => {
  let release, entered;
  const gate = new Promise(resolve => { release = resolve; }), started = new Promise(resolve => { entered = resolve; });
  const f = await setup(t, { selected: true, questions: 1, adapter: prepared({ facilitator: examples.selection,
    onCall: async () => { entered(); await gate; } }) });
  await f.e.controlDiscovery(f.id, select()); await started;
  try { await assert.rejects(f.e.controlDiscovery(f.id, select('p1', 'competing-control')), /TURN_IN_PROGRESS/); }
  finally { release(); await f.e.idle(); }
  const state = await f.e.state(f.id);
  assert.equal(state.phase2b.discovery.questions[0].answerState, 'pending'); assert.equal(f.adapter.calls.length, 1);
});

test('call limit blocks Mini after Luna without losing its admitted facts or reporting a technical stop as explored', async t => {
  const config = configuration({ LIGHT_FACILITATOR_CONTRACT: contract }); config.limits.sessionCalls = 1;
  const f = await setup(t, { selected: true, questions: 1, config, adapter: prepared({ luna: classifier(add('asIs')) }) });
  const state = await submit(f), view = await f.e.view(f.id);
  assert.equal(state.records.length, 2); assert.equal(f.adapter.calls.length, 1);
  assert.equal(view.counters.llmCalls, 1); assert.equal(view.calls.at(-1).status, 'blocked');
  assert.equal(state.phase2b.discovery.stop.reason, 'LLM_CALL_LIMIT');
  assert.equal(view.discovery.items[0].status, 'available'); assert.equal(view.discovery.cycles[0].status, 'stopped');
  assert.equal(state.phase2b.discovery.questions[0].answerState, 'pending');
});

for (const limit of ['facilitatorUsd', 'sessionUsd', 'totalUsd', 'sessionCalls', 'totalCalls']) test(`${limit} is enforced before a control calls an adapter`, async t => {
  const config = configuration({ LIGHT_FACILITATOR_CONTRACT: contract, LIGHT_MODE: 'live' });
  config.limits[limit] = limit.endsWith('Calls') ? 0 : Number.MIN_VALUE;
  const f = await setup(t, { config, adapter: noNetwork });
  const state = await control(f), view = await f.e.view(f.id);
  assert.equal(view.calls.length, 1); assert.equal(view.calls[0].status, 'blocked'); assert.equal(view.totals.calls, 0);
  assert.equal(state.phase2b.discovery.stop.reason, limit.endsWith('Calls') ? 'LLM_CALL_LIMIT' : 'BUDGET_LIMIT');
  assert.equal(state.messages.filter(m => m.role === 'user').length, 1);
});

test('Discovery dispatch accepts only its own prompt, schema and mode; legacy transport rejects it', async t => {
  const f = await setup(t, { catalog: false });
  const state = await f.e.state(f.id); state.messages.push({ id: 'u1', role: 'user', text: 'Opis.', seq: 1 });
  const request = buildDiscoveryFacilitatorRequest({ contract, state, event: { kind: 'user_message', messageId: 'u1' } });
  assert.doesNotThrow(() => bodyFor(request, 'facilitator', f.config));
  for (const change of [r => { delete r.contract; }, r => { r.version = FACILITATOR_VERSION_V3; },
    r => { r.response_format.json_schema.name = 'other'; }, r => { r.schemaVersion = 'old'; },
    r => { const c = JSON.parse(r.messages[1].content); c.mode = 'unknown'; r.messages[1].content = JSON.stringify(c); }]) {
    const wrong = copy(request); change(wrong); assert.throws(() => bodyFor(wrong, 'facilitator', f.config), /CONTRACT_MISMATCH/);
  }
  for (const facilitatorContract of [undefined, 'v2', 'v3', 'invalid']) {
    assert.throws(() => bodyFor(request, 'facilitator', { ...f.config, facilitatorContract }), /CONTRACT_MISMATCH/);
  }
});

test('backend Discovery controls are reachable through an isolated HTTP handler without a listening server or UI', async t => {
  const { createServer } = await import('./server.mjs');
  const { Readable } = await import('node:stream');
  const f = await setup(t, { adapter: prepared({ facilitator: examples.selection }) });
  const handler = createServer(f.e).listeners('request')[0];
  async function request(body, endpoint = 'discovery-controls') {
    const req = Readable.from([Buffer.from(JSON.stringify(body))]);
    Object.assign(req, { method: 'POST', url: `/api/sessions/${f.id}/${endpoint}`,
      headers: { host: '127.0.0.1:5189', origin: 'http://127.0.0.1:5189', 'content-type': 'application/json' } });
    const result = {};
    await handler(req, { socket: { localPort: 5189 }, writeHead(status) { result.status = status; },
      end(data) { result.body = JSON.parse(String(data)); } });
    return result;
  }
  assert.equal((await request({ ...select(), text: 'Niedozwolone pole.' })).status, 400);
  assert.equal((await request(select())).status, 202); await f.e.idle();
  assert.equal((await request(select())).status, 202); assert.equal(f.adapter.calls.length, 1);
  assert.equal((await request({ key: 'old-control-key', choice: 'explore', offerId: 'offer' }, 'perspective-choices')).body.error, 'PERSPECTIVES_NOT_ENABLED');
});

test('only the per-cycle three-question cap belongs to Discovery; repeated cycles have no experimental quota', () => {
  let memory = emptyDiscovery(), seq = 0, id = 0; const messages = [{ id: 'source', role: 'user', seq: ++seq }];
  const apply = (type, data) => { memory = applyDiscoveryOperation(memory, { key: `k${++id}`, type, ...data },
    { messages, id: () => `id${id}` }).memory; };
  apply('add_perspective', { name: 'Cel', purpose: 'Cel analityczny.', sourceMessageIds: ['source'] });
  for (let i = 0; i < 40; i++) {
    apply('start_cycle', { perspectiveId: memory.items[0].id });
    const cycleId = memory.currentCycleId, messageId = `answer${i}`;
    messages.push({ id: messageId, role: 'user', seq: ++seq });
    apply('record_user_message', { cycleId, messageId });
    apply('record_admission', { cycleId, sourceMessageId: messageId, kind: 'add', category: 'shouldBe', accepted: true });
  }
  apply('start_cycle', { perspectiveId: memory.items[0].id });
  assert.equal(memory.cycles.length, 41); assert.equal(memory.cycles.at(-1).status, 'open');
  for (const field of ['maxTurns', 'llmCalls', 'maxCycles', 'budget', 'credits']) assert.equal(Object.hasOwn(memory, field), false);
});

test('Human LIVE financial configuration and Matrix-2 stay intact while Luna uses the updated prompt', () => {
  const c = humanConfiguration();
  assert.equal(c.facilitatorContract, 'v3'); assert.equal(c.maxTurns, 12);
  assert.equal(c.limits.totalCalls, 26); assert.equal(c.limits.sessionCalls, 26);
  assert.equal(c.limits.totalUsd, 1.24); assert.equal(c.limits.classifierUsd, 0.14); assert.equal(c.limits.facilitatorUsd, 1.10);
  assert.equal(PROMPT_VERSION, 'engine2-light-classifier-prompt-5');
  assert.equal(FACILITATOR_VERSION_V3, 'engine2-light-facilitator-prompt-3-matrix-2');
});

test('the existing Luna/Mini configuration preserves real usage and unknown-cost reservations without network access', async t => {
  const config = { ...humanConfiguration(), facilitatorContract: contract };
  const f = await setup(t, { selected: true, questions: 1, config, adapter: prepared({ luna: classifier(add('asIs')), failRole: 'facilitator' }) });
  await submit(f);
  const view = await f.e.view(f.id), [luna, miniCall] = view.calls;
  assert.deepEqual(f.adapter.calls.map(c => c.body.model), ['gpt-6-luna', 'gpt-5.4-mini']);
  assert(luna.billed.usd > 0); assert.equal(view.totals.knownUsd, luna.billed.usd);
  assert.equal(miniCall.status, 'unknown'); assert(miniCall.reservationUsd > 0);
  assert.equal(view.totals.reservedUnknownUsd, miniCall.reservationUsd); assert.equal(view.counters.llmCalls, 2);
  await f.e.submit(f.id, { key: 'new-user-key', text: 'Nowa wiadomość.' }); await f.e.idle();
  assert.equal(f.adapter.calls.length, 2); assert.equal((await f.e.ledger.all()).length, 2);
});
