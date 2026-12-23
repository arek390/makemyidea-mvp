import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { VERSION, validate } from '../../src/engine2-light/contract.mjs';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';
import { ChatEngine } from './engine.mjs';
import { VERSION_2B, PROFILES } from './config.mjs';
import { configuration } from '../engine2-light-matrix-exploration-human-20261030/config.mjs';
import { buildFacilitatorRequest } from './facilitator.mjs';
import { facilitatorSchemaV3, facilitatorExploreSchemaV3, emptyPerspectives, applyPerspectiveChoice } from './perspectives.mjs';
import { emptyProblems, admitProblems } from './problems.mjs';
import { bodyFor, CallLedger } from './transport.mjs';

// Authored contract fixtures only. No model outputs are generated; all network access is forbidden.
globalThis.fetch = () => { throw new Error('NETWORK_FORBIDDEN_IN_EXPLORE_CONTRACT_CHECKS'); };
const oldQuestion = 'Czy łączny odczyt rośnie podczas obciążania?';
const reply = 'Przyjrzyjmy się teraz warunkom zastosowania.';
const question = { text: 'Które warunki rzeczywistego zastosowania różnią się od warunków na stanowisku?',
  purpose: 'Rozpoznać ograniczenia reprezentatywności stanowiska.', expectedImpact: 'Ustalić, które wnioski można przenieść do zastosowania.' };
const source = { id: 'u1', role: 'user', text: 'Stanowisko daje nierówne wyniki.', seq: 1 };
function seed(config = configuration()) {
  const s = { id: `light_${'b'.repeat(64)}`, ownerId: 'phase2b-local', version: VERSION,
    messages: [source, { id: 'a1', role: 'assistant', text: oldQuestion, seq: 2 }],
    records: [{ id: 'r1', text: 'Stanowisko daje nierówne wyniki.', category: 'notWorking',
      context: 'Wynik obserwacji.', status: 'active', sourceMessageId: source.id }],
    changes: [], tensions: [], messageKeys: {},
    classifications: { u1: { status: 'completed', diagnostics: { errors: [], rejected: [] } } },
    phase2b: { version: VERSION_2B, facilitatorContract: 'v3', config, problems: emptyProblems(),
      perspectives: emptyPerspectives(), turns: [{ id: 'normal', key: 'normal-key', messageId: source.id,
        assistantMessageId: 'a1', status: 'completed' }] } };
  Object.assign(s.phase2b.perspectives, { items: [
    { id: 'previous', name: 'Zachowanie stanowiska', purpose: 'Wyjaśnić zależności wskazań od obciążenia.' },
    { id: 'selected', name: 'Reprezentatywność stanowiska', purpose: 'Ocenić przenoszenie wyników na rzeczywiste zastosowanie.' },
  ], activeId: 'previous', offer: { id: 'offer', fromId: 'previous', targetId: 'selected', name: 'Reprezentatywność stanowiska' } });
  return s;
}
function chosen(choice = 'explore', config) {
  const s = seed(config), turn = { id: 'control', key: 'control-key', kind: 'perspective_choice',
    offerId: 'offer', choice, messageId: source.id, status: 'facilitating',
    classifierStatus: 'skipped_control', facilitatorStatus: 'processing' };
  turn.decision = applyPerspectiveChoice(s, turn, '2026-10-30T18:00:00.000Z');
  s.phase2b.turns.push(turn);
  return { s, turn };
}
const requestFor = (s, turn) => buildFacilitatorRequest(s, source, { status: 'skipped_control', diagnostics: null }, turn.decision);
const response = (s, q = question, text = reply) => ({ reply: text, changes: [], question: q,
  perspective: { relation: 'continue', activeId: s.phase2b.perspectives.activeId, name: null, purpose: null,
    rationale: 'Rozpoczęcie wybranego celu analizy.', alternative: null } });
async function stored(t, s) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'light-explore-contract-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const engine = new ChatEngine({ root, config: s.phase2b.config,
    adapter: { generate() { throw new Error('MODEL_ADAPTER_MUST_NOT_BE_CALLED'); } } });
  await engine.store.transact(s.id, () => ({ state: s, value: null }));
  return engine;
}

for (const choice of ['explore', 'continue']) test(`${choice} is a control with an explicit selected purpose and no new user answer`, () => {
  const { s, turn } = chosen(choice), before = structuredClone(s);
  const input = JSON.parse(requestFor(s, turn).messages[1].content);
  assert.equal(input.currentMessageId, null);
  assert.equal(input.control.hasNewUserMessage, false);
  assert.equal(input.control.answersPreviousQuestion, false);
  assert.equal(input.control.latestUserMessageId, source.id);
  assert.deepEqual(input.control.previousPerspective, s.phase2b.perspectives.items[0]);
  assert.deepEqual(input.control.selectedPerspective, s.phase2b.perspectives.items[choice === 'explore' ? 1 : 0]);
  assert.equal(input.perspectives.activeId, input.control.selectedPerspective.id);
  assert.equal(input.classifier.status, 'skipped_control');
  assert.equal(input.perspectiveRound.mayOfferAfterCurrentAnswer, false);
  assert.deepEqual(input.history, before.messages);
  assert.equal(input.history.at(-1).text, oldQuestion);
  assert.deepEqual(input.activeMatrix.notWorking, s.records);
  assert.deepEqual(s, before);
});

test('Explore requires a question object; ordinary and Continue requests retain nullable questions', () => {
  const { s, turn } = chosen(), request = requestFor(s, turn);
  assert.deepEqual(request.response_format.json_schema.schema, facilitatorExploreSchemaV3);
  assert.deepEqual(validate(response(s), facilitatorExploreSchemaV3), []);
  assert(validate(response(s, null), facilitatorExploreSchemaV3).length);
  assert.equal(facilitatorExploreSchemaV3.properties.question.properties.text.minLength, 1);
  const continued = chosen('continue');
  assert.deepEqual(requestFor(continued.s, continued.turn).response_format.json_schema.schema, facilitatorSchemaV3);
  assert.deepEqual(validate(response(continued.s, null), facilitatorSchemaV3), []);
  const normal = buildFacilitatorRequest(seed(), source, { status: 'completed', diagnostics: {} });
  assert.deepEqual(normal.response_format.json_schema.schema, facilitatorSchemaV3);
  assert.equal(JSON.parse(normal.messages[1].content).currentMessageId, source.id);
});

test('transport accepts the Explore contract and rejects a nullable-schema substitution', () => {
  const { s, turn } = chosen(), request = requestFor(s, turn);
  assert.deepEqual(bodyFor(request, 'facilitator', s.phase2b.config).text.format.schema, facilitatorExploreSchemaV3);
  const wrong = structuredClone(request);
  wrong.response_format.json_schema.schema = facilitatorSchemaV3;
  assert.throws(() => bodyFor(wrong, 'facilitator', s.phase2b.config), /CONTRACT_MISMATCH/);
  const continued = chosen('continue');
  assert.doesNotThrow(() => bodyFor(requestFor(continued.s, continued.turn), 'facilitator', continued.s.phase2b.config));
});

test('Explore admission rejects null, absent or empty questions without manufacturing text', () => {
  const base = chosen().s, missing = response(base); delete missing.question;
  const inputs = [missing, ...[null, { ...question, text: '' }, { ...question, text: ' \n\t' },
    { purpose: question.purpose, expectedImpact: question.expectedImpact }].map(q => response(base, q))];
  for (const input of inputs) {
    const { s, turn } = chosen();
    const receipt = admitProblems(s, turn.id, source.id, JSON.stringify(input));
    assert(receipt.errors.some(e => e.code === 'EXPLORE_QUESTION_REQUIRED'));
    assert.equal(receipt.question, null);
    assert.equal(receipt.assistantText, reply);
    assert.equal(s.messages.at(-1).text, oldQuestion);
  }
});

test('ordinary turns and Continue still admit question:null', () => {
  for (const s of [seed(), chosen('continue').s]) {
    const turn = s.phase2b.turns.at(-1);
    const receipt = admitProblems(s, turn.id, source.id, JSON.stringify(response(s, null)));
    assert.deepEqual(receipt.errors, []);
    assert.equal(receipt.question, null);
    assert.equal(receipt.assistantText, reply);
  }
});

test('Explore canonical text includes the exact question once, even if reply already contains it', () => {
  for (const text of [reply, `${reply}\n\n${question.text}`]) {
    const { s, turn } = chosen();
    const receipt = admitProblems(s, turn.id, source.id, JSON.stringify(response(s, question, text)));
    assert.deepEqual(receipt.errors, []);
    assert.equal(receipt.assistantText, `${reply}\n\n${question.text}`);
    assert.equal(receipt.assistantText.split(question.text).length - 1, 1);
    assert.equal(receipt.assistantText.includes(oldQuestion), false);
  }
});

test('Explore save, reopen, repeated receipt and export preserve history and never reclassify old input', async t => {
  const { s, turn } = chosen(), before = structuredClone(s), engine = await stored(t, s);
  const raw = JSON.stringify(response(s));
  await engine.commitFacilitator(s.id, turn.id, source.id, raw);
  await engine.commitFacilitator(s.id, turn.id, source.id, raw);
  const reopened = new ChatEngine({ root: engine.root, config: s.phase2b.config });
  const saved = await new FileSessionStore(engine.store.root).read(s.id);
  assert.deepEqual(saved.messages.slice(0, before.messages.length), before.messages);
  assert.equal(saved.messages.filter(m => m.role === 'user').length, 1);
  assert.equal(saved.messages.filter(m => m.role === 'assistant').length, 2);
  assert.equal(saved.messages.at(-1).text, `${reply}\n\n${question.text}`);
  assert.deepEqual(saved.records, before.records);
  assert.deepEqual(saved.classifications, before.classifications);
  assert.deepEqual(saved.phase2b.perspectives.decisions, before.phase2b.perspectives.decisions);
  assert.deepEqual(saved.phase2b.perspectives.round.answerIds, []);
  assert.equal(saved.phase2b.turns.at(-1).status, 'completed');
  assert.equal(saved.phase2b.turns.at(-1).classifierStatus, 'skipped_control');
  const exported = JSON.parse(JSON.stringify(await reopened.diagnostics(s.id)));
  assert.equal(exported.session.messages.at(-1).text, saved.messages.at(-1).text);
  assert.equal(exported.problemMemory.admissions.control.raw, raw);
  assert.deepEqual(exported.problemMemory.admissions.control.question, question);
  assert.equal((await engine.ledger.all()).length, 0);
});

test('a null Explore response is partial, observable and never retried', async t => {
  const { s, turn } = chosen(), engine = await stored(t, s), raw = JSON.stringify(response(s, null));
  await engine.commitFacilitator(s.id, turn.id, source.id, raw);
  await engine.commitFacilitator(s.id, turn.id, source.id, raw);
  const saved = await engine.store.read(s.id);
  assert.equal(saved.phase2b.turns.at(-1).status, 'partial');
  assert(saved.phase2b.problems.admissions.control.errors.some(e => e.code === 'EXPLORE_QUESTION_REQUIRED'));
  assert.equal(saved.messages.at(-1).text, reply);
  assert.equal(saved.messages.length, s.messages.length + 1);
  assert.deepEqual(saved.classifications, s.classifications);
  assert.equal((await engine.ledger.all()).length, 0);
});

test('historical persisted Explore receipts are reused without retroactive validation', () => {
  const { s, turn } = chosen(), raw = JSON.stringify(response(s, null));
  const old = { turnId: turn.id, raw, reply, question: null, applied: [], rejected: [], errors: [] };
  s.phase2b.problems.admissions[turn.id] = old;
  assert.deepEqual(admitProblems(s, turn.id, source.id, raw), old);
  assert.throws(() => admitProblems(s, turn.id, source.id, JSON.stringify(response(s))), /FACILITATOR_REPLAY_CONFLICT/);
});

for (const choice of ['explore', 'continue']) test(`${choice} does not consume the user-message limit and attempts Mini only; repeated choice is idempotent`, async t => {
  const config = configuration(); config.maxTurns = 1;
  // Exercise the real processing branch up to reservation; the budget blocks every model invocation.
  config.limits.facilitatorUsd = Number.MIN_VALUE;
  const s = seed(config), engine = await stored(t, s);
  const body = { key: 'control-key', offerId: 'offer', choice };
  await engine.choosePerspective(s.id, body); await engine.idle();
  await engine.choosePerspective(s.id, body); await engine.idle();
  const saved = await engine.store.read(s.id), calls = await engine.ledger.all();
  assert.equal(saved.phase2b.turns.length, 2);
  assert.equal(saved.messages.filter(m => m.role === 'user').length, 1);
  assert.deepEqual(saved.classifications, s.classifications);
  assert.deepEqual(saved.records, s.records);
  assert.equal(saved.phase2b.perspectives.decisions.length, 1);
  assert.equal(saved.phase2b.turns.at(-1).classifierStatus, 'skipped_control');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].role, 'facilitator');
  assert.equal(calls[0].status, 'blocked');
  assert.equal(calls[0].error, 'BUDGET_LIMIT');
  assert.equal(calls[0].reservationUsd, 0);
  assert.equal(JSON.parse(calls[0].request.messages[1].content).currentMessageId, null);
  await assert.rejects(engine.submit(s.id, { key: 'next-user-key', text: 'Następna informacja.' }), /TURN_LIMIT/);
  await assert.rejects(engine.choosePerspective(s.id, { ...body, key: 'another-control-key' }), /STALE_PERSPECTIVE_OFFER/);
  assert.equal((await engine.ledger.all()).length, 1);
});

test('Explore reservations preserve per-role, session, total cost and call ceilings without an API call', async () => {
  for (const limit of ['totalCalls', 'sessionCalls', 'totalUsd', 'sessionUsd', 'facilitatorUsd']) {
    const config = configuration(); config.limits[limit] = limit.endsWith('Calls') ? 1 : Number.MIN_VALUE;
    const { s, turn } = chosen('explore', config), request = requestFor(s, turn);
    const store = { state: null, async transact(_id, change) {
      const out = change(structuredClone(this.state)); this.state = out.state; return structuredClone(out.value);
    } };
    const ledger = new CallLedger(store, config);
    const first = await ledger.reserve({ sessionId: s.id, turnId: turn.id, role: 'facilitator', request });
    if (limit.endsWith('Calls')) {
      assert.equal(first.status, 'reserved');
      const p = PROFILES[config.models.facilitator].pricing;
      assert.equal(first.reservationUsd, ((first.requestBytes + 4096) * Math.max(p.input, p.write)
        + config.limits.maxOutputTokens * p.output) / 1e6);
      const bound = ((config.limits.maxRequestBytes + 4096) * Math.max(p.input, p.write)
        + config.limits.maxOutputTokens * p.output) / 1e6;
      assert(first.reservationUsd <= bound);
      await assert.rejects(ledger.reserve({ sessionId: s.id, turnId: turn.id, role: 'facilitator', request }), /CALL_ALREADY_CLAIMED/);
      const second = await ledger.reserve({ sessionId: s.id, turnId: 'other-control', role: 'facilitator', request });
      assert.equal(second.error, 'BUDGET_LIMIT');
    } else {
      assert.equal(first.status, 'blocked');
      assert.equal(first.error, 'BUDGET_LIMIT');
    }
  }
});
