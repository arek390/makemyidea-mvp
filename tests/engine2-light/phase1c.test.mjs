import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { VERSION, PROMPT_VERSION, STATUSES, classifierInstructions, classifierSchema, validate } from '../../src/engine2-light/contract.mjs';
import { applyClassification } from '../../src/engine2-light/memory.mjs';
import { LightMemoryService } from '../../src/engine2-light/service.mjs';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';
import { buildClassifierRequest } from '../../src/engine2-light/classifier.mjs';
import { scopeCases, referenceStates } from '../../experiments/engine2-light-phase1b/scenarios.mjs';
import { manifestFor, verifyApproval, digest } from '../../experiments/engine2-light-phase1b/config.mjs';

// Authored desired interpretations, never claims of model accuracy. No live provider.
const add = (text, category = 'asIs', context = '') => ({ kind: 'add', text, category, context });
const correct = (targetId, text, category = 'asIs', context = '') => ({ kind: 'correct', targetId, text, category, context, reason: 'Nowe wyjaśnienie użytkownika.' });
const withdraw = targetId => ({ kind: 'withdraw', targetId, reason: 'Wyjaśnienie użytkownika unieważnia ten zapis.' });
const resolve = (targetId, outcome = 'dismissed') => ({ kind: 'resolve', targetId, outcome, reason: 'Rozstrzygnięcie użytkownika.' });
const unclassified = text => ({ kind: 'unclassified', text, reason: 'Organizacja rozmowy, poza matrycą.' });
const seed = () => ({ id: 'isolated', messages: [], records: [], changes: [], tensions: [], classifications: {} });
const active = s => s.records.filter(r => r.status === 'active');
function step(state, text, items, tensions = []) {
  const message = { id: randomUUID(), role: 'user', seq: state.messages.length + 1, text };
  const raw = JSON.stringify({ items, tensions });
  const result = applyClassification({ ...state, messages: [...state.messages, message] }, message, raw, { id: randomUUID, now: `turn-${message.seq}` });
  return { ...result, message };
}

test('v2 schema keeps only technical statuses, adds closed withdraw and binds prompt/request version', () => {
  assert.equal(VERSION, 'engine2-light-classifier-2');
  assert.equal(PROMPT_VERSION, 'engine2-light-classifier-prompt-5');
  assert.deepEqual(STATUSES, ['active', 'needs_clarification', 'superseded']);
  assert.deepEqual(validate({ items: [withdraw('existing')], tensions: [] }, classifierSchema), []);
  for (const bad of [{ ...withdraw('x'), status: 'verified' }, { kind: 'withdraw', targetId: 'x' }, { ...withdraw('x'), targetId: null }]) {
    assert.ok(validate({ items: [bad], tensions: [] }, classifierSchema).length);
  }
  const request = buildClassifierRequest(seed(), { id: 'm', seq: 1 });
  assert.equal(request.version, VERSION);
  assert.equal(request.messages[0].content, classifierInstructions);
  assert.ok(request.messages[0].content.includes(PROMPT_VERSION));
  assert.equal(request.response_format.json_schema.name, 'engine2_light_classifier_v2');
});

test('withdraw preserves source/text/context and history, creates no replacement; repeated withdrawal is rejected', () => {
  const first = step(seed(), 'Sprawdzę budżet', [add('Na razie 2500 zł')]);
  const old = structuredClone(first.state.records[0]);
  const out = step(first.state, 'Sprawdziłem, nie czekaj już', [withdraw(old.id)]);
  assert.equal(out.status, 'completed'); assert.equal(out.diagnostics.withdrawnRecords, 1);
  assert.equal(out.diagnostics.newRecords, 0); assert.equal(out.state.records.length, 1);
  assert.deepEqual(out.state.records[0], { ...old, status: 'superseded', updatedAt: 'turn-2' });
  assert.deepEqual(out.state.changes.at(-1), { at: 'turn-2', sourceMessageId: out.message.id,
    recordId: old.id, from: 'active', to: 'superseded', reason: withdraw(old.id).reason });
  assert.deepEqual(first.state.records[0], old); // Input is immutable.
  const repeated = step(out.state, 'Powtarzam', [withdraw(old.id)]);
  assert.equal(repeated.diagnostics.errors[0].code, 'TARGET_NOT_ACTIVE');
  assert.deepEqual(repeated.state.records, out.state.records); assert.deepEqual(repeated.state.changes, out.state.changes);
});

test('invalid withdraw IDs/status/reason cannot guess targets; independent add still commits', () => {
  const s = step(seed(), 'A ma 3', [add('A: 3'), { kind: 'uncertain', targetId: null, text: 'Tabela 4, konfiguracja nieznana', category: 'asIs', context: '', reason: 'Istotna niezgodność' }]).state;
  const [a, pending] = s.records;
  for (const item of [withdraw('missing'), withdraw(` ${a.id}`), withdraw(pending.id), { ...withdraw(a.id), reason: '  ' }]) {
    const out = step(s, 'Niezależny zasilacz 24 V', [item, add('24 V')]);
    assert.equal(out.status, 'partial'); assert.equal(out.diagnostics.withdrawnRecords, 0);
    assert.equal(out.diagnostics.rejected.length, 1); assert.deepEqual(out.diagnostics.rejected[0].item, item);
    assert.ok(active(out.state).some(r => r.text === '24 V'));
    assert.deepEqual(out.state.records.slice(0, 2), s.records);
  }
  const sameResponse = applyClassification(seed(), { id: 'm' }, JSON.stringify({ items: [add('nowy'), withdraw('new-id')], tensions: [] }), { id: () => 'new-id', now: 'now' });
  assert.equal(sameResponse.diagnostics.errors[0].code, 'TARGET_NOT_ACTIVE');
  assert.equal(active(sameResponse.state).length, 1);
});

test('withdraw conflicts with another write on the same ID in either order; independent operations survive', () => {
  const s = step(seed(), '3', [add('3')]).state, id = s.records[0].id;
  for (const items of [[withdraw(id), withdraw(id)], [withdraw(id), correct(id, '4')], [correct(id, '4'), withdraw(id)]]) {
    const out = step(s, 'Zmieniam', [...items, add('niezależny')]);
    assert.equal(out.diagnostics.withdrawnRecords, 0); assert.equal(out.diagnostics.appliedCorrections, 0);
    assert.equal(out.state.records[0].status, 'active');
    assert.ok(out.diagnostics.errors.every(e => e.code === 'MULTIPLE_TARGET_WRITES'));
    assert.ok(active(out.state).some(r => r.text === 'niezależny'));
  }
});

test('backend validates withdraw technically, without inventing a semantic veto', () => {
  const s = step(seed(), 'Lekki i stabilny', [add('Lekki', 'shouldBe'), add('Stabilny', 'shouldBe')]).state;
  // Deliberately BAD classifier judgment: backend must not infer its truth. Live review must catch it.
  const out = step(s, 'Oba nadal ważne', [{ ...withdraw(s.records[0].id), reason: 'Model błędnie uznał wymaganie za nieaktualne.' }]);
  assert.equal(out.diagnostics.withdrawnRecords, 1);
  assert.equal(out.state.records[1].status, 'active'); // No propagation to unrelated requirements.
});

test('E1/E2/E3: controlled construction constraint and current practice vs requirement retain distinct meanings', () => {
  const s = step(seed(), 'Bez wiercenia. Badamy dwa razy. Archiwizujemy codziennie.', [
    add('Bez wiercenia i zmian geometrii korpusu', 'shouldBe'),
    add('Każdą próbkę badamy dwa razy', 'asIs'), add('Archiwizujemy codziennie', 'asIs'),
  ]).state;
  const out = step(s, 'Wyniki muszą być archiwizowane codziennie', [add('Wymagane codzienne archiwizowanie', 'shouldBe')]);
  assert.deepEqual(active(out.state).map(r => r.category), ['shouldBe', 'asIs', 'asIs', 'shouldBe']);
  assert.equal(out.state.records.filter(r => r.category === 'notWorking').length, 0);
});

test('E4/E5/E6/E7/E8: 26 controlled late turns retain all constraints, correct budget/scope and avoid rewriting on request', () => {
  const scenario = scopeCases('pilot').find(s => s.id === 'late-correction');
  const refs = referenceStates(scenario);
  let s = seed(); let originalBudget;
  for (let turn = 1; turn <= 26; turn++) {
    let items = [];
    if (turn <= 20) items = Object.entries(refs[turn - 1].matrix).flatMap(([category, records]) =>
      records.filter(r => r.sourceTurns.length === 1 && r.sourceTurns[0] === turn).map(r => add(r.text, category, r.context)));
    if (turn === 22) items = [add('Nie kupować ponownie dostępnego wyposażenia.', 'shouldBe', 'Sprzęt na miejscu.')];
    if (turn === 23 || turn === 26) items = [unclassified(scenario.turns[turn - 1].user)];
    if (turn === 24) items = [correct(originalBudget, 'Budżet do 2800 zł.', 'shouldBe')];
    if (turn === 25) items = [correct(active(s).find(r => r.text === 'Budżet do 2800 zł.').id,
      'Budżet do 2800 zł.', 'shouldBe', 'Wszystkie nowe wydatki, nie dodatek do starego budżetu.')];
    const before = structuredClone(s);
    const out = step(s, scenario.turns[turn - 1].user, items); s = out.state;
    assert.deepEqual(out.diagnostics.errors, []);
    if (turn === 1) originalBudget = s.records[0].id;
    if (turn <= 23) assert.equal(s.records.find(r => r.id === originalBudget).status, 'active');
    if ([21, 23, 26].includes(turn)) {
      assert.deepEqual(s.records, before.records); assert.deepEqual(s.changes, before.changes);
    }
    for (const r of Object.values(refs[turn - 1].matrix).flat()) assert.ok(active(s).some(a => a.text === r.text), `turn ${turn}: ${r.text}`);
  }
  assert.equal(s.messages.length, 26);
  assert.equal(active(s).length, 21); assert.equal(s.records.find(r => r.id === originalBudget).status, 'superseded');
  assert.equal(active(s).filter(r => r.text.includes('2800')).length, 1);
  assert.ok(!active(s).some(r => r.text.includes('2500')));
  assert.ok(active(s).find(r => r.text.includes('2800')).context.includes('Wszystkie nowe wydatki'));
});

test('E7 recovery: explicit withdrawal of old active instruction alongside correction preserves other contexts with 2500', () => {
  const s = step(seed(), 'Poprzednie zapisy', [add('Budżet A 2500 zł', 'shouldBe'), add('Na razie utrzymuj 2500 zł', 'notWorking'),
    add('Budżet B 2500 zł', 'shouldBe'), add('Wtorek', 'shouldBe'), add('Bez nowego komputera', 'shouldBe')]).state;
  const out = step(s, 'Sprawdziłem: budżet A 2800 zamiast 2500', [correct(s.records[0].id, 'Budżet A 2800 zł', 'shouldBe'), withdraw(s.records[1].id)]);
  assert.equal(out.diagnostics.appliedCorrections, 1); assert.equal(out.diagnostics.withdrawnRecords, 1);
  assert.deepEqual(active(out.state).map(r => r.text), ['Budżet B 2500 zł', 'Wtorek', 'Bez nowego komputera', 'Budżet A 2800 zł']);
  assert.equal(out.state.records[1].text, 'Na razie utrzymuj 2500 zł');
});

test('E9-E13: controlled sensor turns 1-8 keep A=3, clarify B=4, close uncertainty and do not recreate the matrix', () => {
  const scenario = scopeCases('pilot').find(s => s.id === 'sensor-count');
  let s = seed(); let a, pending;
  for (let turn = 1; turn <= 8; turn++) {
    const items = turn === 1 ? [add('A: 3 czujniki')] : turn === 2 ? [add('Porównać rozkład sił między kanałami', 'shouldBe')]
      : turn === 3 ? [{ kind: 'uncertain', targetId: a, text: 'Tabela: 4 czujniki, konfiguracja nieznana', category: 'asIs', context: 'Dokumentacja', reason: 'Niejasna konfiguracja' }]
      : turn === 4 ? [unclassified(scenario.turns[3].user)]
      : turn === 5 ? [correct(pending, 'Planowany wariant B: 4 czujniki', 'shouldBe', 'Tabela dotyczy B; A bez zmiany')]
      : turn === 6 ? [add('B niezmontowane, nie porównano dotąd A i B')]
      : turn === 7 ? [add('Procedura porównania przed decyzją o budowie B', 'shouldBe')]
      : [unclassified(scenario.turns[7].user)];
    const before = structuredClone(s);
    const out = step(s, scenario.turns[turn - 1].user, items); s = out.state;
    assert.deepEqual(out.diagnostics.errors, []);
    if (turn === 1) a = s.records[0].id;
    if (turn === 3) pending = s.records.find(r => r.status === 'needs_clarification').id;
    if ([4, 8].includes(turn)) assert.deepEqual(s.records, before.records);
    assert.equal(s.records.find(r => r.id === a).status, 'active');
    if (turn >= 5) assert.equal(s.records.filter(r => r.status === 'needs_clarification').length, 0);
  }
  assert.equal(active(s).length, 5); assert.equal(s.tensions.length, 0);
  assert.equal(s.records.find(r => r.id === pending).status, 'superseded');
  assert.ok(!active(s).some(r => /nieznana/.test(r.text)));
  assert.equal(active(s).filter(r => r.text.includes('A: 3')).length, 1);
  assert.equal(active(s).filter(r => r.text.includes('B: 4')).length, 1);
});

test('E10 recovery: old active copies can be withdrawn while pending is corrected; resolve on active remains invalid', () => {
  const first = step(seed(), 'A ma 3; tabela 4', [add('A: 3'), { kind: 'uncertain', targetId: null, text: 'Tabela niejasna', category: 'notWorking', context: '', reason: 'Nieznana konfiguracja' },
    add('Tabela niejasna', 'notWorking', 'Kopia z poprzedniego błędu'), add('Tabela dopiero sprawdzana', 'notWorking')]).state;
  const [a, pending, copy, instruction] = first.records;
  const historical = step(first, 'B planowane 4, A nadal 3', [resolve(pending.id, 'confirmed'), resolve(copy.id, 'confirmed'), resolve(instruction.id, 'confirmed')]);
  assert.deepEqual(historical.diagnostics.errors, [{ code: 'TARGET_NOT_CLARIFICATION', path: '/items/1' }, { code: 'TARGET_NOT_CLARIFICATION', path: '/items/2' }]);
  assert.equal(historical.state.records[1].text, 'Tabela niejasna'); // New prompt cannot repair historical output.
  const repaired = step(first, 'B planowane 4, A nadal 3', [correct(pending.id, 'B: 4 planowane', 'shouldBe'), withdraw(copy.id), withdraw(instruction.id)]);
  assert.deepEqual(repaired.diagnostics.errors, []); assert.equal(repaired.diagnostics.withdrawnRecords, 2);
  assert.deepEqual(active(repaired.state).map(r => r.text), [a.text, 'B: 4 planowane']);
});

test('E14: controlled multi-statement turns split new restriction, preserve units and never treat goal as result', () => {
  let s = step(seed(), '24 V, 2 m, kontakt przerywa, cel 60 s, 900 zł, bez wiercenia', [add('Zasilacz 24 V i przewody po 2 m'), add('Kontakt przerywa przy ruchu przewodu', 'notWorking'),
    add('Stabilny odczyt przez 60 s', 'shouldBe'), add('Budżet 900 zł', 'shouldBe'), add('Bez wiercenia', 'shouldBe')]).state;
  const oldBudget = s.records[3].id;
  s = step(s, '1200 zamiast 900 na wszystko; nie kupuj zasilacza i przewodów ponownie', [correct(oldBudget, 'Budżet 1200 zł na wszystkie nowe wydatki', 'shouldBe'),
    add('Nie kupować ponownie zasilacza i przewodów', 'shouldBe')]).state;
  s = step(s, 'Nie wykonywałem próby, reszta pozostaje', [add('Próby stabilności jeszcze nie wykonano')]).state;
  assert.equal(active(s).length, 7);
  assert.equal(s.records.find(r => r.id === oldBudget).status, 'superseded');
  assert.equal(active(s).filter(r => r.category === 'shouldBe').length, 4);
  assert.equal(active(s).filter(r => r.text.includes('24 V')).length, 1);
  assert.equal(active(s).find(r => r.text.includes('60 s')).category, 'shouldBe');
});

test('natural-language uncertainty remains active without truth statuses; new explanation can replace it', () => {
  const s = step(seed(), 'Chyba mam 3 czujniki. Podejrzewam uszkodzenie.', [add('Według wstępnej informacji stanowisko może mieć 3 czujniki'),
    add('Użytkownik podejrzewa uszkodzenie czujnika', 'notWorking')]).state;
  assert.ok(s.records.every(r => r.status === 'active'));
  const out = step(s, 'Sprawdziłem, czujnik jest sprawny', [correct(s.records[1].id, 'Po sprawdzeniu czujnik jest sprawny', 'asIs')]);
  assert.equal(out.diagnostics.unresolvedMistakes, 0);
  assert.ok(active(out.state).some(r => r.text.includes('może mieć 3')));
  assert.ok(!active(out.state).some(r => r.text.includes('uszkodzenie')));
  assert.equal(out.state.tensions.length, 0);
});

test('unresolved mismatch stays pending, empty delta is legal and preserves full original memory', () => {
  const s = step(seed(), 'A 3, dokument 4', [add('A: 3'), { kind: 'uncertain', targetId: null,
    text: 'Nie wiadomo, której konfiguracji dotyczy 4', category: 'asIs', context: '', reason: 'Istotna niezgodność' }]).state;
  const out = step(s, 'Nadal nie wiem', []);
  assert.equal(out.status, 'completed'); assert.deepEqual(out.state.records, s.records);
  assert.deepEqual(out.state.changes, s.changes); assert.equal(out.state.tensions.length, 0);
});

test('summary-only is accounted outside matrix; mixed instruction still saves a new limit', () => {
  const s = step(seed(), '24 V', [add('24 V')]).state;
  const summary = step(s, 'Podsumuj', [unclassified('Podsumuj')]);
  assert.deepEqual(summary.state.records, s.records); assert.deepEqual(summary.state.changes, s.changes);
  assert.equal(summary.diagnostics.unclassified.length, 1); assert.equal(summary.status, 'partial');
  const mixed = step(summary.state, 'Podsumuj. Limit nowych wydatków 800 zł.', [unclassified('Podsumuj.'), add('Limit nowych wydatków 800 zł', 'shouldBe')]);
  assert.equal(active(mixed.state).length, 2); assert.deepEqual(mixed.diagnostics.errors, []);
});

test('decision change creates no artificial tension; genuine lightness/stability conflict keeps both requirements', () => {
  let s = step(seed(), 'Zielona obudowa, lekka i stabilna', [add('Zielony', 'shouldBe'), add('Lekka', 'shouldBe'), add('Stabilna', 'shouldBe')],
    [{ text: 'Lekkość kontra stabilność', reason: 'Oba wymagania pozostają ważne.' }]).state;
  s = step(s, 'Zmieniam kolor na niebieski', [correct(s.records[0].id, 'Niebieski', 'shouldBe')]).state;
  assert.deepEqual(active(s).map(r => r.text), ['Lekka', 'Stabilna', 'Niebieski']);
  assert.equal(s.tensions.length, 1); assert.ok(!s.records.some(r => r.status === 'needs_clarification'));
});

test('withdraw and an empty delta are durable/idempotent through real service + storage restart', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'light-phase1c-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  let calls = 0;
  const provider = { async generate(request) {
    calls++;
    const ctx = JSON.parse(request.messages[1].content);
    const items = calls === 1 ? [add('Stara instrukcja')]
      : calls === 2 ? [withdraw(ctx.records[0].id), add('Aktualny budżet 2800', 'shouldBe')] : [];
    return { content: JSON.stringify({ items, tensions: [] }) };
  } };
  const service = new LightMemoryService({ store: new FileSessionStore(root), provider });
  const session = await service.createSession({ ownerId: 'phase1c-test', key: 'only' });
  const auth = { ownerId: session.ownerId, sessionId: session.id };
  for (const [i, text] of ['Sprawdzę', 'Wyjaśniłem', 'Potwierdzam'].entries()) {
    const m = await service.appendMessage({ ...auth, role: 'user', text, key: String(i) });
    const out = await service.analyzeMessage({ ...auth, messageId: m.id });
    assert.equal(out.status, 'completed');
    assert.deepEqual(await service.analyzeMessage({ ...auth, messageId: m.id }), out);
  }
  const fresh = new LightMemoryService({ store: new FileSessionStore(root), provider });
  const state = await fresh.getSession(auth);
  assert.equal(calls, 3); assert.equal(state.messages.length, 3); assert.equal(state.records.length, 2);
  assert.equal(state.records[0].status, 'superseded'); assert.equal(state.changes.length, 3);
  assert.equal(state.memoryDiagnostics.current, true); assert.equal(state.memoryDiagnostics.completenessVerified, false);
});

test('old or unversioned saved response cannot be committed as v2; persisted artifacts and provider untouched', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'light-phase1c-version-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new FileSessionStore(root);
  const service = new LightMemoryService({ store, provider: { generate() { assert.fail('no provider'); } } });
  const s = await service.createSession({ ownerId: 'test', key: 'old' });
  const auth = { ownerId: s.ownerId, sessionId: s.id };
  const m = await service.appendMessage({ ...auth, role: 'user', text: 'Powtórzenie', key: 'm' });
  for (const version of ['engine2-light-classifier-1', undefined]) {
    await store.transact(s.id, state => {
      state.classifications[m.id] = { version, status: 'response_saved', messageId: m.id, raw: '{"items":[],"tensions":[]}' };
      return { state, value: null };
    });
    const before = await store.read(s.id);
    await assert.rejects(service.analyzeMessage({ ...auth, messageId: m.id }), /CLASSIFIER_VERSION_MISMATCH/);
    assert.deepEqual(await store.read(s.id), before);
  }
});

test('Phase1B new manifests bind v2; old approval cannot authorize the changed contract', async () => {
  const manifest = await manifestFor('pilot');
  assert.equal(manifest.phase1Version, VERSION);
  const out = '/tmp/phase1c-test-only';
  const approval = { approved: true, maxUsd: 1, maxCalls: 45, model: manifest.model, runDirectory: out,
    scopeHash: '6db53ffa8dd95538fb729332cfc792bdb3b1744ed4376ac3facc754404ab9e01' };
  assert.notEqual(digest(manifest), approval.scopeHash);
  assert.throws(() => verifyApproval(approval, manifest, out), /APPROVAL/);
});
