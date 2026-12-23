import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { emptyDiscovery, applyDiscoveryOperation, discoveryView, transactDiscovery,
  DISCOVERY_VERSION, MAX_CYCLE_QUESTIONS } from './discovery.mjs';
import { emptyPerspectives } from './perspectives.mjs';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';

// Explicit state operations and committed-message fixtures only; no LLM/provider/conversation runner.
globalThis.fetch = () => { throw new Error('NETWORK_FORBIDDEN_IN_DISCOVERY_STATE_TESTS'); };
const at = '2026-10-30T20:00:00.000Z';
function fixture() {
  let memory = emptyDiscovery(), key = 0, nextId = 0;
  const messages = [{ id: 'source', role: 'user', seq: 1, text: 'Zapisany opis.' }];
  const options = { messages, at, id: () => `id-${++nextId}` };
  const apply = (type, data = {}, operationKey = `op-${++key}`) => {
    const operation = { key: operationKey, type, ...data };
    const out = applyDiscoveryOperation(memory, operation, options);
    memory = out.memory;
    return { ...out.result, operation };
  };
  const save = (role, text = 'Zapisana treść.') => {
    const message = { id: `message-${messages.length + 1}`, role, seq: messages.length + 1, text };
    messages.push(message); return message;
  };
  const add = (name = 'Warunki pracy') => apply('add_perspective', {
    name, purpose: 'Ustalić okoliczności występowania problemu.', sourceMessageIds: ['source'],
  }).perspectiveId;
  const start = perspectiveId => apply('start_cycle', { perspectiveId }).cycleId;
  const question = (cycleId, text = 'Pytanie techniczne?') => {
    const message = save('assistant', `Reakcja.\n\n${text}`);
    return apply('record_question', { cycleId, assistantMessageId: message.id, text });
  };
  const user = cycleId => {
    const message = save('user'); apply('record_user_message', { cycleId, messageId: message.id }); return message;
  };
  const signal = (cycleId, sourceMessageId, category = 'notWorking', kind = 'add', accepted = true) =>
    apply('record_admission', { cycleId, sourceMessageId, category, kind, accepted });
  return { get memory() { return memory; }, messages, options, apply, save, add, start, question, user, signal };
}
const status = (f, perspectiveId) => discoveryView(f.memory).items.find(p => p.id === perspectiveId).status;
function thirdPendingFixture() {
  const f = fixture(), cycleId = f.start(f.add());
  for (let i = 1; i <= 3; i++) f.question(cycleId, `Oryginalne pytanie ${i}?`);
  return { f, cycleId, third: f.memory.questions[2] };
}
test('revising pending question 3 preserves one logical ID, original text, both versions and question count', () => {
  const { f, cycleId, third } = thirdPendingFixture(), assistant = f.save('assistant', 'Reakcja.\n\nProstsze pytanie?');
  const result = f.apply('revise_question', { cycleId, questionId: third.id, assistantMessageId: assistant.id, text: 'Prostsze pytanie?' });
  assert.equal(result.questionId, third.id); assert.equal(result.revised, true);
  assert.equal(f.memory.questions.length, 3); assert.equal(f.memory.cycles[0].questionIds.length, 3);
  const saved = f.memory.questions[2];
  assert.equal(saved.text, third.text); assert.equal(saved.assistantMessageId, third.assistantMessageId);
  assert.deepEqual(saved.versions.map(v => v.text), [third.text, 'Prostsze pytanie?']);
  assert(f.memory.questions.every(q => q.answerState === 'pending')); assert.equal(f.memory.cycles[0].status, 'open');
});

test('revision keys and the same canonical assistant message are idempotent without creating another version', () => {
  const { f, cycleId, third } = thirdPendingFixture(), assistant = f.save('assistant', 'Inne brzmienie?');
  const op = { cycleId, questionId: third.id, assistantMessageId: assistant.id, text: 'Inne brzmienie?' };
  f.apply('revise_question', op, 'revision-key'); f.apply('revise_question', op, 'revision-key');
  assert.equal(f.apply('revise_question', op, 'other-key').revised, false);
  assert.equal(f.memory.questions[2].versions.length, 2);
  assert.throws(() => f.apply('revise_question', { ...op, text: 'Zmieniony tekst?' }, 'revision-key'), /IDEMPOTENCY_CONFLICT/);
  assert.throws(() => f.apply('record_question', { cycleId, assistantMessageId: assistant.id, text: op.text }), /QUESTION_MESSAGE_CONFLICT/);
});

for (const finding of [false, true]) test(`answer to revised question 3 keeps its ID and ends by ${finding ? 'finding priority' : 'question limit'}`, () => {
  const { f, cycleId, third } = thirdPendingFixture(), assistant = f.save('assistant', 'Prościej?');
  f.apply('revise_question', { cycleId, questionId: third.id, assistantMessageId: assistant.id, text: 'Prościej?' });
  const answer = f.user(cycleId);
  if (finding) f.signal(cycleId, answer.id);
  f.apply('record_answer', { cycleId, questionId: third.id, messageId: answer.id });
  assert.equal(f.memory.questions[2].id, third.id); assert.equal(f.memory.questions[2].answerState, 'answered');
  assert.deepEqual(f.memory.questions[2].answerMessageIds, [answer.id]);
  assert.equal(f.memory.questions[1].answerState, 'pending'); assert.equal(f.memory.cycles[0].endReason, finding ? 'finding' : 'question_limit');
});

test('an earlier user message cannot be relabelled as an answer to a later revision', () => {
  const { f, cycleId, third } = thirdPendingFixture(), earlier = f.user(cycleId), assistant = f.save('assistant', 'Prościej?');
  f.apply('revise_question', { cycleId, questionId: third.id, assistantMessageId: assistant.id, text: 'Prościej?' });
  assert.throws(() => f.apply('record_answer', { cycleId, questionId: third.id, messageId: earlier.id }), /ANSWER_BEFORE_QUESTION/);
  assert.equal(f.memory.questions[2].answerState, 'pending');
});

test('answered, closed, missing and foreign-cycle questions cannot receive a new revision', () => {
  const { f, cycleId, third } = thirdPendingFixture();
  const answer = f.user(cycleId); f.apply('record_answer', { cycleId, questionId: f.memory.questions[0].id, messageId: answer.id });
  const assistant = f.save('assistant', 'Prościej?');
  const op = { cycleId, questionId: f.memory.questions[0].id, assistantMessageId: assistant.id, text: 'Prościej?' };
  assert.throws(() => f.apply('revise_question', op), /QUESTION_NOT_PENDING/);
  assert.throws(() => f.apply('revise_question', { ...op, questionId: 'missing' }), /UNKNOWN_QUESTION/);
  f.signal(cycleId, answer.id);
  assert.throws(() => f.apply('revise_question', { ...op, questionId: third.id }), /CYCLE_NOT_OPEN/);
  const next = f.start(f.add('Inny cel'));
  assert.throws(() => f.apply('revise_question', { ...op, cycleId: next, questionId: third.id }), /UNKNOWN_QUESTION/);
});

test('a legacy question without versions retains its original when revised, without changing the source snapshot', () => {
  const { f, cycleId, third } = thirdPendingFixture(), legacy = structuredClone(f.memory);
  legacy.questions.forEach(q => { delete q.versions; }); const before = structuredClone(legacy);
  const assistant = f.save('assistant', 'Prościej?');
  const out = applyDiscoveryOperation(legacy, { key: 'legacy-revision', type: 'revise_question', cycleId,
    questionId: third.id, assistantMessageId: assistant.id, text: 'Prościej?' }, f.options);
  assert.deepEqual(legacy, before); assert.equal(out.memory.questions[2].versions.length, 2);
  assert.equal(out.memory.questions[2].versions[0].text, third.text); assert.equal(out.memory.questions[2].id, third.id);
});
function completeWithoutFinding(f, cycleId) {
  let third;
  for (let i = 0; i < MAX_CYCLE_QUESTIONS; i++) third = f.question(cycleId, `Pytanie ${i + 1}?`);
  const answer = f.user(cycleId);
  f.apply('record_answer', { cycleId, questionId: third.questionId, messageId: answer.id });
}

test('empty memory is explicitly versioned and contains no active perspective or inferred outcome', () => {
  assert.equal(emptyDiscovery().version, DISCOVERY_VERSION);
  assert.equal(emptyDiscovery().phase, 'awaiting_selection');
  assert.equal(emptyDiscovery().currentCycleId, null);
  assert.deepEqual(discoveryView(emptyDiscovery()).items, []);
});

test('perspectives append in stable order without deleting or semantically deduplicating existing entries', () => {
  const f = fixture(), first = f.add(), saved = structuredClone(f.memory.items[0]);
  const sameName = f.add(), another = f.add('Inne warunki');
  assert.equal(new Set([first, sameName, another]).size, 3);
  assert.deepEqual(f.memory.items[0], saved);
  assert.deepEqual(f.memory.items.map(p => p.order), [1, 2, 3]);
  assert.deepEqual(f.memory.items.map(p => p.id), [first, sameName, another]);
  assert(f.memory.items.every(p => status(f, p.id) === 'available'));
});

test('explicit metadata update preserves identity, order, provenance and the earlier history', () => {
  const f = fixture(), perspectiveId = f.add(), cycleId = f.start(perspectiveId);
  const extra = f.save('user'), history = structuredClone(f.memory.history);
  f.apply('update_perspective', { perspectiveId, name: 'Zmieniona nazwa', purpose: 'Doprecyzowany cel.', sourceMessageIds: [extra.id] });
  assert.equal(f.memory.items[0].id, perspectiveId); assert.equal(f.memory.items[0].order, 1);
  assert.deepEqual(f.memory.items[0].sourceMessageIds, ['source', extra.id]);
  assert.equal(f.memory.cycles[0].id, cycleId);
  assert.deepEqual(f.memory.history.slice(0, history.length), history);
});

test('invalid operation/source cannot remove or partially rewrite memory', () => {
  const f = fixture(); f.add();
  const before = structuredClone(f.memory);
  assert.throws(() => f.apply('delete_perspective', {}), /DISCOVERY_INVALID_OPERATION/);
  assert.throws(() => f.apply(['start_cycle'], { perspectiveId: before.items[0].id }), /DISCOVERY_INVALID_OPERATION/);
  assert.throws(() => f.apply('add_perspective', { name: 'Nowa', purpose: 'Cel', sourceMessageIds: ['missing'] }), /DISCOVERY_INVALID_MESSAGE/);
  assert.throws(() => f.apply('update_perspective', { perspectiveId: before.items[0].id, name: '', purpose: 'Cel', sourceMessageIds: ['source'] }), /DISCOVERY_EMPTY_FIELD/);
  assert.deepEqual(f.memory, before);
});

test('one perspective has separate subsequent cycles and earlier questions/findings remain intact', () => {
  const f = fixture(), p = f.add(), first = f.start(p);
  const q = f.question(first), answer = f.user(first);
  f.signal(first, answer.id);
  const saved = structuredClone(f.memory.cycles[0]);
  const second = f.start(p);
  assert.notEqual(second, first);
  assert.equal(f.memory.cycles[1].number, 2);
  assert.deepEqual(f.memory.cycles[1].questionIds, []);
  assert.deepEqual(f.memory.cycles[0], saved);
  assert.equal(f.memory.questions.find(v => v.id === q.questionId).answerState, 'pending');
  assert.equal(status(f, p), 'active');
  completeWithoutFinding(f, second);
  assert.equal(status(f, p), 'explored_without_finding');
  assert.equal(f.memory.cycles[0].finding.sourceMessageId, answer.id);
});

test('three saved questions remain open until the third is answered; a fourth question is rejected', () => {
  const f = fixture(), p = f.add(), c = f.start(p);
  for (let i = 0; i < 3; i++) f.question(c, `Pytanie ${i}?`);
  assert.equal(f.memory.cycles[0].status, 'open'); assert.equal(status(f, p), 'active');
  assert.throws(() => f.question(c, 'Czwarte pytanie?'), /DISCOVERY_QUESTION_LIMIT/);
  assert.equal(f.memory.questions.length, 3);
  assert.equal(f.memory.cycles[0].status, 'open');
});

test('a question requires an existing canonical assistant message containing its exact text', () => {
  const f = fixture(), c = f.start(f.add());
  assert.throws(() => f.apply('record_question', { cycleId: c, assistantMessageId: 'unsaved', text: 'Pytanie?' }), /DISCOVERY_INVALID_MESSAGE/);
  const assistant = f.save('assistant', 'Tylko podsumowanie.');
  assert.throws(() => f.apply('record_question', { cycleId: c, assistantMessageId: assistant.id, text: 'Pytanie?' }), /DISCOVERY_QUESTION_NOT_SAVED/);
  assert.equal(f.memory.questions.length, 0);
  const saved = f.save('assistant', 'Opisz ograniczenie.');
  f.apply('record_question', { cycleId: c, assistantMessageId: saved.id, text: saved.text });
  assert.equal(f.memory.questions.length, 1); // No punctuation-based question detection.
});

test('repeated question operation or the same assistant message under another key never counts twice', () => {
  const f = fixture(), c = f.start(f.add()), q = f.question(c);
  const repeated = f.apply(q.operation.type, { cycleId: c, assistantMessageId: q.operation.assistantMessageId,
    text: q.operation.text }, q.operation.key);
  assert.equal(repeated.questionId, q.questionId);
  const differentKey = f.apply('record_question', { cycleId: c, assistantMessageId: q.operation.assistantMessageId, text: q.operation.text });
  assert.equal(differentKey.questionId, q.questionId);
  assert.equal(f.memory.questions.length, 1);
  assert.throws(() => f.apply('record_question', { cycleId: c, assistantMessageId: q.operation.assistantMessageId, text: 'Reakcja.' }), /DISCOVERY_QUESTION_MESSAGE_CONFLICT/);
});

test('registering a user message does not by itself answer the third question', () => {
  const f = fixture(), c = f.start(f.add());
  for (let i = 0; i < 3; i++) f.question(c);
  f.user(c);
  assert.equal(f.memory.cycles[0].status, 'open');
  assert(f.memory.questions.every(q => q.answerState === 'pending'));
});

test('an explicit answer to the third question completes without a fabricated finding', () => {
  const f = fixture(), p = f.add(), c = f.start(p);
  completeWithoutFinding(f, c);
  assert.equal(f.memory.cycles[0].status, 'completed');
  assert.equal(f.memory.cycles[0].endReason, 'question_limit');
  assert.equal(f.memory.cycles[0].finding, null);
  assert.equal(f.memory.phase, 'awaiting_cycle_decision');
  assert.equal(status(f, p), 'explored_without_finding');
  assert.equal(f.memory.questions[2].answerState, 'answered');
  assert.equal(f.memory.questions[0].answerState, 'pending');
});

for (const category of ['notWorking', 'shouldBe']) test(`accepted add in ${category} completes early without judging purpose or answering an unanswered question`, () => {
  const f = fixture(), p = f.add(), c = f.start(p), q = f.question(c), source = f.user(c);
  const out = f.signal(c, source.id, category);
  assert.equal(out.cycleEnded, true);
  assert.equal(f.memory.cycles[0].endReason, 'finding');
  assert.equal(status(f, p), 'explored_with_finding');
  assert.equal(f.memory.questions.find(v => v.id === q.questionId).answerState, 'pending');
  assert.equal(f.memory.cycles[0].finding.category, category);
  assert.throws(() => f.question(c), /DISCOVERY_CYCLE_NOT_OPEN/);
});

test('asIs, correct, duplicate and other operations or rejected adds do not complete a cycle', () => {
  const f = fixture(), c = f.start(f.add()), source = f.user(c);
  for (const [kind, category, accepted] of [['add', 'asIs', true], ['correct', 'notWorking', true],
    ['duplicate', 'shouldBe', true], ['uncertain', 'notWorking', true], ['resolve', 'shouldBe', true],
    ['withdraw', null, true], ['unclassified', null, true], ['add', 'notWorking', false]]) {
    assert.equal(f.signal(c, source.id, category, kind, accepted).cycleEnded, false);
    assert.equal(f.memory.cycles[0].status, 'open');
    assert.equal(f.memory.cycles[0].finding, null);
  }
});

test('no diagnostics.newRecords shortcut or truthy accepted flag is accepted', () => {
  const f = fixture(), c = f.start(f.add()), source = f.user(c);
  assert.throws(() => f.apply('record_admission', { cycleId: c, sourceMessageId: source.id,
    kind: 'correct', category: 'notWorking', accepted: true, diagnostics: { newRecords: 1 } }), /DISCOVERY_INVALID_OPERATION/);
  assert.throws(() => f.signal(c, source.id, 'notWorking', 'add', 'true'), /DISCOVERY_INVALID_ADMISSION_SIGNAL/);
  assert.equal(f.memory.cycles[0].status, 'open');
});

test('opening or unregistered user messages cannot masquerade as current-cycle admission sources', () => {
  const f = fixture(), c = f.start(f.add());
  assert.throws(() => f.apply('record_user_message', { cycleId: c, messageId: 'source' }), /DISCOVERY_MESSAGE_OUTSIDE_CYCLE/);
  assert.throws(() => f.signal(c, 'source'), /DISCOVERY_MESSAGE_OUTSIDE_CYCLE/);
  const unregistered = f.save('user');
  assert.throws(() => f.signal(c, unregistered.id), /DISCOVERY_MESSAGE_OUTSIDE_CYCLE/);
});

test('switching perspectives interrupts the old cycle and leaves its pending question unanswered', () => {
  const f = fixture(), p1 = f.add(), p2 = f.add('Inny cel'), c1 = f.start(p1), q = f.question(c1), source = f.user(c1);
  const c2 = f.start(p2);
  assert.equal(f.memory.cycles[0].status, 'interrupted');
  assert.equal(f.memory.cycles[0].endReason, 'perspective_changed');
  assert.equal(status(f, p1), 'available'); assert.equal(status(f, p2), 'active');
  assert.equal(f.memory.questions.find(v => v.id === q.questionId).answerState, 'pending');
  assert.equal(f.signal(c1, source.id).cycleEnded, false);
  assert.equal(f.memory.cycles.find(v => v.id === c2).status, 'open');
  assert.throws(() => f.apply('record_user_message', { cycleId: c2, messageId: source.id }), /DISCOVERY_MESSAGE_OUTSIDE_CYCLE/);
});

test('explicit interruption preserves the last completed outcome and does not become a completed cycle', () => {
  const f = fixture(), p = f.add(), c1 = f.start(p), source = f.user(c1); f.signal(c1, source.id);
  const c2 = f.start(p); f.question(c2);
  f.apply('interrupt_cycle', { cycleId: c2, reason: 'user_switched' });
  assert.equal(status(f, p), 'explored_with_finding');
  assert.equal(f.memory.cycles[1].status, 'interrupted');
  assert.equal(discoveryView(f.memory).items[0].lastCompletedCycleId, c1);
  assert.equal(f.memory.activeId, null);
});

test('selecting an already active perspective cannot reset its three-question allowance', () => {
  const f = fixture(), p = f.add(), c = f.start(p);
  for (let i = 0; i < 3; i++) f.question(c);
  assert.equal(f.start(p), c);
  assert.equal(f.memory.cycles.length, 1);
  assert.throws(() => f.question(c), /DISCOVERY_QUESTION_LIMIT/);
});

test('actual answers can still be recorded after an early finding without changing its completion reason', () => {
  const f = fixture(), c = f.start(f.add()), q = f.question(c), source = f.user(c);
  f.signal(c, source.id);
  f.apply('record_answer', { cycleId: c, questionId: q.questionId, messageId: source.id });
  assert.equal(f.memory.questions[0].answerState, 'answered');
  assert.equal(f.memory.cycles[0].endReason, 'finding');
});

test('answers cannot point to another cycle, an assistant message or a message before the question', () => {
  const f = fixture(), c = f.start(f.add()), q = f.question(c);
  assert.throws(() => f.apply('record_answer', { cycleId: c, questionId: 'missing', messageId: 'source' }), /DISCOVERY_UNKNOWN_QUESTION/);
  assert.throws(() => f.apply('record_answer', { cycleId: c, questionId: q.questionId, messageId: q.operation.assistantMessageId }), /DISCOVERY_INVALID_MESSAGE/);
  assert.throws(() => f.apply('record_answer', { cycleId: c, questionId: q.questionId, messageId: 'source' }), /DISCOVERY_ANSWER_BEFORE_QUESTION/);
});

for (const reason of ['BUDGET_LIMIT', 'LLM_CALL_LIMIT', 'TURN_LIMIT']) test(`${reason} stops unfinished exploration before any completion or finding`, () => {
  const f = fixture(), p = f.add(), c = f.start(p); f.question(c); const source = f.user(c);
  f.apply('stop', { reason });
  assert.equal(f.memory.phase, 'stopped'); assert.equal(f.memory.stop.reason, reason);
  assert.equal(f.memory.cycles[0].status, 'stopped'); assert.equal(f.memory.cycles[0].finding, null);
  assert.equal(f.memory.questions[0].answerState, 'pending'); assert.equal(status(f, p), 'available');
  assert.throws(() => f.signal(c, source.id), /DISCOVERY_STOPPED/);
  assert.throws(() => f.start(p), /DISCOVERY_STOPPED/);
});

test('stop preserves completed outcomes and idempotent receipts, never overwrites the first stop reason', () => {
  const f = fixture(), p = f.add(), start = f.apply('start_cycle', { perspectiveId: p }), source = f.user(start.cycleId);
  f.signal(start.cycleId, source.id); f.apply('stop', { reason: 'BUDGET_LIMIT' });
  const stopped = structuredClone(f.memory.stop);
  f.apply('stop', { reason: 'BUDGET_LIMIT' });
  assert.deepEqual(f.memory.stop, stopped);
  assert.equal(status(f, p), 'explored_with_finding');
  assert.equal(f.apply('start_cycle', { perspectiveId: p }, start.operation.key).cycleId, start.cycleId);
  assert.throws(() => f.apply('stop', { reason: 'LLM_CALL_LIMIT' }), /DISCOVERY_STOP_REASON_CONFLICT/);
});

test('idempotency is stable across key order and rejects a changed payload without changing state', () => {
  const f = fixture(), p = f.add();
  const operation = { key: 'stable', type: 'start_cycle', perspectiveId: p };
  const first = applyDiscoveryOperation(f.memory, operation, f.options);
  const repeated = applyDiscoveryOperation(first.memory, { perspectiveId: p, type: 'start_cycle', key: 'stable' }, f.options);
  assert.deepEqual(repeated, first);
  assert.throws(() => applyDiscoveryOperation(first.memory, { ...operation, perspectiveId: 'other' }, f.options), /DISCOVERY_IDEMPOTENCY_CONFLICT/);
});

test('view is a read-only projection; generated IDs cannot collide with existing identities', () => {
  const f = fixture(), p = f.add(), before = structuredClone(f.memory);
  discoveryView(f.memory).items[0].name = 'Nie zapisuj';
  assert.deepEqual(f.memory, before);
  assert.throws(() => applyDiscoveryOperation(f.memory, { key: 'collision', type: 'start_cycle', perspectiveId: p },
    { ...f.options, id: () => p }), /DISCOVERY_ID_COLLISION/);
  assert.deepEqual(f.memory, before);
});

test('durable storage requires committed canonical text; concurrent duplicates and reopening preserve one question', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'discovery-storage-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const f = fixture(), p = f.add(), c = f.start(p), sessionId = `light_${'d'.repeat(64)}`;
  const state = { id: sessionId, messages: f.messages, records: [{ id: 'matrix-record', text: 'Bez zmian.' }],
    classifications: { source: { status: 'completed' } }, phase2b: { discovery: f.memory, perspectives: emptyPerspectives() } };
  const store = new FileSessionStore(root); await store.transact(sessionId, () => ({ state }));
  const operation = { key: 'persist-question', type: 'record_question', cycleId: c, assistantMessageId: 'canonical', text: 'Pytanie zapisane?' };
  await assert.rejects(transactDiscovery(store, sessionId, operation, { messages: [{ id: 'canonical', role: 'assistant', text: operation.text, seq: 2 }] }), /DISCOVERY_INVALID_MESSAGE/);
  assert.deepEqual(await store.read(sessionId), state);
  await store.transact(sessionId, current => {
    current.messages.push({ id: 'canonical', role: 'assistant', text: `Reakcja.\n\n${operation.text}`, seq: 2 });
    return { state: current };
  });
  const [first, concurrent] = await Promise.all([transactDiscovery(store, sessionId, operation),
    transactDiscovery(new FileSessionStore(root), sessionId, operation)]);
  assert.deepEqual(first, concurrent);
  const saved = await store.read(sessionId);
  const reopened = new FileSessionStore(root);
  assert.deepEqual(await transactDiscovery(reopened, sessionId, operation, { id: () => { throw Error('MUST_NOT_ALLOCATE'); } }), first);
  assert.deepEqual(await reopened.read(sessionId), saved);
  assert.equal(saved.phase2b.discovery.questions.length, 1);
  assert.equal(saved.phase2b.discovery.cycles[0].questionIds.length, 1);
  assert.deepEqual(saved.records, state.records);
  assert.deepEqual(saved.classifications, state.classifications);
  assert.deepEqual(saved.phase2b.perspectives, state.phase2b.perspectives);
  await store.transact(sessionId, current => {
    current.messages.push({ id: 'answer', role: 'user', text: 'Zapisana odpowiedź.', seq: 3 });
    return { state: current };
  });
  await transactDiscovery(store, sessionId, { key: 'bind-answer', type: 'record_user_message', cycleId: c, messageId: 'answer' });
  await transactDiscovery(store, sessionId, { key: 'admitted-add', type: 'record_admission', cycleId: c,
    sourceMessageId: 'answer', kind: 'add', category: 'shouldBe', accepted: true });
  await transactDiscovery(store, sessionId, { key: 'answer', type: 'record_answer', cycleId: c, questionId: first.questionId, messageId: 'answer' });
  const second = await transactDiscovery(store, sessionId, { key: 'next-cycle', type: 'start_cycle', perspectiveId: p });
  await transactDiscovery(store, sessionId, { key: 'interrupt', type: 'interrupt_cycle', cycleId: second.cycleId, reason: 'user_switched' });
  const history = (await new FileSessionStore(root).read(sessionId)).phase2b.discovery;
  assert.equal(history.cycles[0].status, 'completed');
  assert.equal(history.cycles[1].status, 'interrupted');
  assert.equal(history.questions[0].id, first.questionId);
  assert.deepEqual(history.questions[0].answerMessageIds, ['answer']);
  assert.equal(discoveryView(history).items[0].status, 'explored_with_finding');
});

test('legacy v3 memory and sessions are neither converted nor initialized implicitly', async t => {
  const legacy = emptyPerspectives(), saved = structuredClone(legacy);
  assert.throws(() => applyDiscoveryOperation(legacy, { key: 'no-migration', type: 'stop', reason: 'BUDGET_LIMIT' }), /DISCOVERY_VERSION_MISMATCH/);
  assert.deepEqual(legacy, saved);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'discovery-legacy-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new FileSessionStore(root), sessionId = `light_${'e'.repeat(64)}`;
  const state = { messages: [], phase2b: { facilitatorContract: 'v3', perspectives: legacy } };
  await store.transact(sessionId, () => ({ state }));
  const file = store.paths(sessionId).file, bytes = await fs.readFile(file);
  await assert.rejects(transactDiscovery(store, sessionId, { key: 'no-migration', type: 'stop', reason: 'BUDGET_LIMIT' }), /DISCOVERY_NOT_INITIALIZED/);
  assert.deepEqual(await fs.readFile(file), bytes);
});
