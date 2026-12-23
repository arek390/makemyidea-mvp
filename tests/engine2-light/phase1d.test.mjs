import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { buildAdmissionRecovery, buildClassifierRequest } from '../../src/engine2-light/classifier.mjs';
import { classifierInstructions, PROMPT_VERSION } from '../../src/engine2-light/contract.mjs';
import { applyClassification } from '../../src/engine2-light/memory.mjs';
import { LightMemoryService } from '../../src/engine2-light/service.mjs';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';
import { scopeCases, referenceStates } from '../../experiments/engine2-light-phase1b/scenarios.mjs';
import { manifestFor, digest, verifyApproval, MODEL } from '../../experiments/engine2-light-phase1b/config.mjs';

const fixtures = JSON.parse(await fs.readFile(new URL('./fixtures/phase1c-recovery.json', import.meta.url)));
const pendingId = 'a3055798-e367-42de-a15a-745685c48443';
const budgetId = '895bab80-4eae-413a-bfbd-84da5f1af618';
const badId = '895bab80-d76e-44d0-a790-a38dd8465ab7';
const add = (text, category = 'asIs', context = '') => ({ kind: 'add', text, category, context });
const dismiss = targetId => ({ kind: 'resolve', targetId, outcome: 'dismissed', reason: 'Wyjaśnienie jest już zapisane.' });
const active = state => state.records.filter(r => r.status === 'active');
const next = state => ({ id: `next-${state.messages.length + 1}`, seq: state.messages.length + 1, role: 'user', text: 'Bez zmian.' });

function apply(state, message, items, { raw = JSON.stringify({ items, tensions: [] }), ids = null, now = 'offline' } = {}) {
  const input = structuredClone(state);
  if (!input.messages.some(m => m.id === message.id)) input.messages.push(message);
  let index = 0;
  const out = applyClassification(input, message, raw, { id: () => ids ? ids[index++] : randomUUID(), now });
  if (ids) assert.equal(index, ids.length);
  out.state.classifications[message.id] = { messageId: message.id, status: out.status, raw, diagnostics: out.diagnostics };
  return out;
}
function historical(state, saved) {
  assert.equal(createHash('sha256').update(saved.raw).digest('hex'), saved.rawSha256);
  return apply(state, saved.user, null, { raw: saved.raw, ids: saved.generatedIds, now: saved.admissionAt });
}
function failedMulti() {
  const f = fixtures['multi-statement'];
  return historical(f.before, f.turns[0]).state;
}

test('sensor 6–8: exact historical raw still fails on pending, repeated errors collapse without claiming repair', () => {
  const f = fixtures['sensor-count'];
  let state = f.before;
  for (const saved of f.turns) {
    const out = historical(state, saved); state = out.state;
    assert.deepEqual(out.diagnostics.errors, [{ code: 'TARGET_NOT_ACTIVE', path: '/items/0' }]);
    assert.equal(state.records.find(r => r.id === pendingId).status, 'needs_clarification');
  }
  const recovery = buildAdmissionRecovery(state, next(state));
  assert.deepEqual(recovery.operations, [{ code: 'TARGET_NOT_ACTIVE', operation: 'withdraw', targetId: pendingId,
    targetStatus: 'needs_clarification', applied: false, sourceMessageId: f.turns[2].user.id, path: '/items/0', occurrences: 3 }]);
  const empty = apply(state, next(state), []).state;
  assert.deepEqual(buildAdmissionRecovery(empty, next(empty)), recovery);
  assert.deepEqual(empty.records, state.records);
});

test('sensor recovery uses actual service/storage; next-turn dismissal and new facts persist, restart/re-analysis do not duplicate', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'phase1d-sensor-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const f = fixtures['sensor-count'], initial = structuredClone(f.before);
  const store = new FileSessionStore(root);
  await store.transact(initial.id, () => ({ state: initial, value: null }));
  const requests = [];
  const provider = { async generate(request) {
    requests.push(structuredClone(request));
    if (requests.length === 1) return { content: f.turns[0].raw };
    const ctx = JSON.parse(request.messages[1].content);
    if (requests.length === 2) {
      assert.equal(ctx.admissionRecovery.operations[0].targetId, pendingId);
      assert.equal(ctx.admissionRecovery.operations[0].applied, false);
      assert.equal(ctx.admissionRecovery.operations[0].targetStatus, 'needs_clarification');
      // Authored desired response, not evidence of live model quality.
      return { content: JSON.stringify({ items: [
        add('Najpierw procedura porównania, potem decyzja o budowie B.', 'shouldBe'),
        add('B nie jest zmontowane; dotąd nie porównano wyników A i B.'), dismiss(pendingId),
      ], tensions: [] }) };
    }
    assert.equal(ctx.admissionRecovery, undefined);
    return { content: '{"items":[],"tensions":[]}' };
  } };
  const auth = { sessionId: initial.id, ownerId: initial.ownerId };
  let service = new LightMemoryService({ store, provider });
  const first = await service.analyzeMessage({ ...auth, messageId: f.turns[0].user.id });
  assert.equal(first.status, 'partial');
  const historyBefore = await service.getSession(auth);
  service = new LightMemoryService({ store: new FileSessionStore(root), provider });
  let afterRecovery;
  for (const saved of f.turns.slice(1)) {
    const m = await service.appendMessage({ ...auth, key: String(saved.turn), role: 'user', text: saved.user.text });
    const result = await service.analyzeMessage({ ...auth, messageId: m.id });
    assert.deepEqual(await service.analyzeMessage({ ...auth, messageId: m.id }), result);
    const current = await service.getSession(auth);
    assert.deepEqual(current.classifications[m.id].request, requests.at(-1));
    if (saved.turn === 7) {
      assert.equal(result.diagnostics.resolvedClarifications, 1);
      assert.equal(result.diagnostics.newRecords, 2);
      assert.equal(current.records.find(r => r.id === pendingId).status, 'superseded');
      assert.ok(current.changes.some(c => c.recordId === pendingId && c.from === 'needs_clarification' && c.to === 'superseded' && c.sourceMessageId === m.id));
      assert.ok(active(current).some(r => r.text.startsWith('Najpierw procedura')));
      afterRecovery = current;
    } else {
      assert.deepEqual(current.records, afterRecovery.records);
      assert.deepEqual(current.changes, afterRecovery.changes);
    }
    // Historical failure remains recorded even when its exact target is now retired.
    assert.deepEqual(current.classifications[f.turns[0].user.id], historyBefore.classifications[f.turns[0].user.id]);
    assert.equal(current.memoryDiagnostics.current, false);
    const originalB = initial.records.find(r => r.id === '7410640a-c158-4f61-95c9-a8be185018d7');
    assert.deepEqual(current.records.find(r => r.id === originalB.id), originalB);
    assert.equal(active(current).filter(r => r.text === originalB.text).length, 1);
    assert.equal(active(current).length, active(initial).length + 2);
    assert.equal(current.records.find(r => r.id === 'd767044a-e224-4885-85d4-b7000f9d2500').status, 'active');
  }
  assert.equal(requests.length, 3);
});

test('multi 2–3: malformed exact ID is never guessed; confirming pending alone does not resolve previous failure', () => {
  const f = fixtures['multi-statement'], state = failedMulti();
  assert.equal(state.records.find(r => r.id === budgetId).status, 'active');
  assert.equal(state.records.find(r => r.id === badId), undefined);
  assert.equal(state.records.find(r => r.id === f.turns[0].generatedIds[0]).status, 'needs_clarification');
  const recovery = buildAdmissionRecovery(state, f.turns[1].user);
  assert.equal(recovery.operations[0].code, 'UNKNOWN_OR_SUPERSEDED_TARGET');
  assert.equal(recovery.operations[0].targetId, badId);
  assert.equal(recovery.operations[0].targetStatus, 'missing');
  const badRepair = historical(state, f.turns[1]);
  assert.deepEqual(badRepair.diagnostics.errors, []);
  assert.equal(active(badRepair.state).filter(r => r.text.startsWith('Budżet')).length, 2);
  assert.deepEqual(buildAdmissionRecovery(badRepair.state, next(badRepair.state)), recovery);
});

test('multi recovery corrects original budget, dismisses extra pending and extracts new trial status independently', () => {
  const f = fixtures['multi-statement'], state = failedMulti();
  const failedCorrect = JSON.parse(f.turns[0].raw).items[0];
  const newFact = add('Próby stabilności jeszcze nie wykonano.');
  const items = [newFact, { ...failedCorrect, targetId: budgetId }, dismiss(f.turns[0].generatedIds[0])];
  const out = apply(state, f.turns[1].user, items);
  assert.deepEqual(out.diagnostics.errors, []);
  assert.equal(out.diagnostics.appliedCorrections, 1);
  assert.equal(out.diagnostics.resolvedClarifications, 1);
  assert.equal(out.state.records.find(r => r.id === budgetId).status, 'superseded');
  assert.equal(active(out.state).filter(r => r.text.startsWith('Budżet')).length, 1);
  assert.equal(active(out.state).find(r => r.text.startsWith('Budżet')).text, failedCorrect.text);
  assert.ok(active(out.state).some(r => r.text === newFact.text && r.sourceMessageId === f.turns[1].user.id));
  for (const record of active(state).filter(r => r.id !== budgetId)) assert.deepEqual(out.state.records.find(r => r.id === record.id), record);
  // Backend cannot prove the relation between an invented ID and the corrected ID.
  assert.equal(buildAdmissionRecovery(out.state, next(out.state)).operations[0].targetStatus, 'missing');
  const repeat = apply(out.state, next(out.state), []);
  assert.deepEqual(repeat.state.records, out.state.records);
  assert.deepEqual(repeat.state.changes, out.state.changes);
});

test('new facts survive another failed recovery attempt; diagnostics distinguish partial write from failed target operation', () => {
  const state = failedMulti(), f = fixtures['multi-statement'];
  const out = apply(state, f.turns[1].user, [add('Próby stabilności jeszcze nie wykonano.'), JSON.parse(f.turns[0].raw).items[0]]);
  assert.equal(out.status, 'partial'); assert.equal(out.diagnostics.errors.length, 1);
  assert.equal(out.diagnostics.appliedCorrections, 0);
  assert.equal(out.diagnostics.duplicates, 1); // Existing exact pending is retained, not recreated.
  assert.equal(out.state.records.length, state.records.length + 1);
  assert.ok(active(out.state).some(r => r.text === 'Próby stabilności jeszcze nie wykonano.'));
  assert.equal(buildAdmissionRecovery(out.state, next(out.state)).operations[0].occurrences, 2);
});

test('bounded recovery retains unresolved failures across empty turns, excludes current/future attempts and never mutates transcript', () => {
  let state = structuredClone(fixtures['multi-statement'].before);
  for (let n = 0; n < 10; n++) state = apply(state, next(state), [
    { kind: 'withdraw', targetId: `missing-${n}`, reason: 'Controlled invalid reference.' },
  ]).state;
  const before = structuredClone(state), message = next(state);
  const request = buildClassifierRequest(state, message), ctx = JSON.parse(request.messages[1].content);
  assert.deepEqual(state, before);
  assert.deepEqual(ctx.messages, state.messages); // No injected backend message.
  assert.equal(ctx.admissionRecovery.source, 'backend_admission');
  assert.equal(ctx.admissionRecovery.operations.length, 8);
  assert.equal(ctx.admissionRecovery.omittedCount, 2);
  assert.equal(ctx.admissionRecovery.operations[0].targetId, 'missing-2');
  assert.ok(ctx.admissionRecovery.operations.every(e => e.applied === false && e.targetStatus === 'missing'));
  assert.equal(buildAdmissionRecovery(state, { seq: 1 }).operations.length, 0);
  const empty = apply(state, message, []).state;
  assert.deepEqual(buildAdmissionRecovery(empty, next(empty)), ctx.admissionRecovery);
  assert.throws(() => buildClassifierRequest(state, message, { maxContextBytes: Buffer.byteLength(JSON.stringify(request)) - 1 }), /CONTEXT_LIMIT/);
});

test('status comes from exact current record; superseded is distinct from missing and does not imply correction success', () => {
  const state = failedMulti();
  const m = next(state);
  const out = apply(state, m, [{ kind: 'withdraw', targetId: budgetId, reason: 'Test technical status only.' }]).state;
  const retry = apply(out, next(out), [{ ...JSON.parse(fixtures['multi-statement'].turns[0].raw).items[0], targetId: budgetId }]).state;
  const summary = buildAdmissionRecovery(retry, next(retry));
  assert.equal(summary.operations.find(e => e.targetId === badId).targetStatus, 'missing');
  assert.equal(summary.operations.find(e => e.targetId === budgetId).targetStatus, 'superseded');
});

test('no inferred retirement: missing change evidence keeps failure visible; exact accepted dismissal retires the summary', () => {
  const f = fixtures['sensor-count'], failed = historical(f.before, f.turns[0]).state;
  const out = apply(failed, f.turns[1].user, [dismiss(pendingId)]).state;
  assert.equal(buildAdmissionRecovery(out, next(out)).operations.length, 0);
  out.changes = failed.changes; // Deliberately inconsistent snapshot: status alone is not proof.
  assert.equal(buildAdmissionRecovery(out, next(out)).operations.length, 1);
  assert.equal(buildAdmissionRecovery(out, next(out)).operations[0].targetStatus, 'superseded');
});

test('structural admission subpaths are matched to their operation; provider errors are not invented as rejected operations', () => {
  let state = structuredClone(fixtures['sensor-count'].before);
  state = apply(state, next(state), [{ kind: 'withdraw', targetId: pendingId }]).state;
  const recovery = buildAdmissionRecovery(state, next(state));
  assert.equal(recovery.operations[0].code, 'SCHEMA_REQUIRED');
  assert.equal(recovery.operations[0].operation, 'withdraw');
  const m = next(state); state.messages.push(m);
  state.classifications[m.id] = { status: 'failed', diagnostics: { errors: [{ code: 'CLASSIFIER_TIMEOUT', path: '' }] } };
  assert.deepEqual(buildAdmissionRecovery(state, next(state)), recovery);
});

function vClampResult() {
  const scenario = scopeCases('phase1c-smoke').find(s => s.id === 'v-clamp-single');
  const matrix = referenceStates(scenario)[0].matrix;
  const items = Object.entries(matrix).flatMap(([category, records]) => records.map(r => add(r.text, category, r.context)));
  const state = { id: 'v-clamp-offline', messages: [], records: [], changes: [], tensions: [], classifications: {} };
  const message = { id: 'v-clamp-message', seq: 1, role: 'user', text: scenario.turns[0].user };
  return { ...apply(state, message, items), matrix, message };
}

test('V-Clamp authored extraction preserves explicit axial-force goal, design requirement and negations', () => {
  const out = vClampResult();
  assert.deepEqual(out.diagnostics.errors, []); assert.equal(active(out.state).length, 11);
  const goal = active(out.state).find(r => r.text.includes('nie sam moment'));
  assert.equal(goal.category, 'shouldBe'); assert.equal(goal.sourceMessageId, out.message.id);
  const range = active(out.state).find(r => r.text.includes('1000 N'));
  assert.equal(range.category, 'shouldBe'); assert.equal(range.context, 'Wymaganie, nie zmierzony wynik.');
  assert.equal(active(out.state).find(r => r.text.includes('Bez wiercenia')).category, 'shouldBe');
  assert.match(classifierInstructions, /Najpierw uwzględnij WSZYSTKIE nowe/);
  assert.match(classifierInstructions, /cel mierzenia siły osiowej, a nie tylko momentu/);
});

test('V-Clamp timestamps per channel are distinct from 100 Hz; complete authored matrix retains every reference item', () => {
  const out = vClampResult();
  const timestamps = active(out.state).find(r => r.text.includes('z czasem próbkowania'));
  const frequency = active(out.state).find(r => r.text.includes('100 Hz'));
  assert.notEqual(timestamps.id, frequency.id);
  assert.equal(timestamps.category, 'asIs'); assert.equal(frequency.category, 'asIs');
  for (const [category, records] of Object.entries(out.matrix)) for (const r of records) {
    assert.ok(active(out.state).some(a => a.category === category && a.text === r.text && a.context === r.context));
  }
  assert.match(classifierInstructions, /Zapis czasu próbkowania przy każdym kanale jest osobną informacją/);
});

test('prompt/context change invalidates old smoke approval without changing response contract or executing API', async () => {
  assert.equal(PROMPT_VERSION, 'engine2-light-classifier-prompt-5');
  const manifest = await manifestFor('phase1c-smoke');
  assert.equal(manifest.phase1Version, 'engine2-light-classifier-2');
  assert.equal(manifest.promptHash, digest(classifierInstructions));
  const oldHash = '7cb8377614efc48b5f5277ce8281cf7a23df029c547171985d3d8180f1ebeaa2';
  assert.notEqual(digest(manifest), oldHash);
  assert.throws(() => verifyApproval({ approved: true, model: MODEL, maxCalls: 18, maxUsd: 1,
    scopeHash: oldHash, runDirectory: '/tmp/not-executed-phase1d' }, manifest, '/tmp/not-executed-phase1d'), /APPROVAL/);
});
