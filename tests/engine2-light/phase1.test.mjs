import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';
import { LightMemoryService } from '../../src/engine2-light/service.mjs';
import { applyClassification, memoryDiagnostics } from '../../src/engine2-light/memory.mjs';
import { buildClassifierRequest, classify } from '../../src/engine2-light/classifier.mjs';
import { VERSION, classifierSchema, validate } from '../../src/engine2-light/contract.mjs';
import { scenarios, referenceTimeline } from '../../experiments/engine2-light-memory/scenarios.mjs';

const add = (text, category = 'asIs', context = '') => ({ kind: 'add', text, category, context });
const correct = (targetId, text, category = 'asIs', context = '') => ({ kind: 'correct', targetId, text, category, context, reason: 'Jawne wyjaśnienie użytkownika.' });
const uncertain = (targetId, text, category = 'asIs', context = '') => ({ kind: 'uncertain', targetId, text, category, context, reason: 'Brak jednoznacznego wyjaśnienia.' });
const resolve = (targetId, outcome = 'dismissed') => ({ kind: 'resolve', targetId, outcome, reason: 'Użytkownik wyjaśnił.' });
const response = (items = [], tensions = []) => JSON.stringify({ items, tensions });
const seed = () => ({ id: 'session', messages: [], records: [], changes: [], tensions: [], classifications: {} });
const memory = (state, items, source = 'm1', tensions = []) => applyClassification(state, { id: source }, response(items, tensions), { id: randomUUID, now: '2026-10-11T12:00:00.000Z' });
const active = state => state.records.filter(r => r.status === 'active');
async function setup(t, generate, limits = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'engine2-light-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new FileSessionStore(root);
  const provider = { calls: 0, async generate(...args) { this.calls++; return generate(...args); } };
  const service = new LightMemoryService({ store, provider, limits });
  const session = await service.createSession({ ownerId: 'fixture-owner', key: 'session-1' });
  const auth = { sessionId: session.id, ownerId: session.ownerId };
  return { root, store, provider, service, session, auth,
    append: (text, key = randomUUID(), role = 'user') => service.appendMessage({ ...auth, text, key, role }),
    analyze: m => service.analyzeMessage({ ...auth, messageId: m.id }),
    read: () => service.getSession(auth) };
}

test('closed schema separates classification from assistant/readiness and new technical IDs', () => {
  assert.deepEqual(validate(JSON.parse(response([add('x')])), classifierSchema), []);
  for (const extra of [{ assistantMessage: 'pytanie?' }, { readiness: true }, { revision: 1 }]) {
    assert.ok(validate({ items: [], tensions: [], ...extra }, classifierSchema).length);
  }
  assert.ok(validate(JSON.parse(response([{ ...add('x'), id: 'invented' }])), classifierSchema).length);
});

test('chat is exact, durable, ordered and idempotent across service restart; owner isolated', async t => {
  const x = await setup(t, () => { throw Error('not called'); });
  const text = '  Siła Ω = 3,1 kg\r\n\t🙂 e\u0301  ';
  const [m1, m2] = await Promise.all([x.append(text, 'same'), x.append(text, 'same')]);
  assert.deepEqual(m1, m2); assert.equal(m1.text, text); assert.equal(m1.seq, 1);
  const assistant = await x.append('Dokładna odpowiedź\n', 'assistant', 'assistant');
  assert.equal(assistant.seq, 2); assert.equal(assistant.sessionId, m1.sessionId);
  assert.ok(!Number.isNaN(Date.parse(assistant.createdAt)));
  const fresh = new LightMemoryService({ store: new FileSessionStore(x.root), provider: x.provider });
  assert.deepEqual((await fresh.getSession(x.auth)).messages, [m1, assistant]);
  await assert.rejects(x.append(text + '!', 'same'), /IDEMPOTENCY_CONFLICT/);
  await assert.rejects(fresh.getSession({ ...x.auth, ownerId: 'other' }), /SESSION_NOT_FOUND/);
  assert.equal((await fresh.createSession({ ownerId: 'fixture-owner', key: 'session-1' })).id, x.session.id);
  assert.notEqual((await fresh.createSession({ ownerId: 'other', key: 'session-1' })).id, x.session.id);
  assert.equal(x.provider.calls, 0);
});

test('user persists before provider; failed provider cannot erase chat or prior memory or automatically retry', async t => {
  let x;
  x = await setup(t, async request => {
    const s = await x.read();
    assert.equal(s.messages.at(-1).text, JSON.parse(request.messages[1].content).messages.at(-1).text);
    if (s.messages.length === 1) return { content: response([add('24 V')]) };
    throw Error('Authorization: secret-not-to-store');
  });
  const a = await x.append('Zasilacz 24 V.'); await x.analyze(a);
  const b = await x.append('Nowa wiadomość.'); const failure = await x.analyze(b);
  assert.equal(failure.status, 'failed'); assert.equal(failure.diagnostics.errors[0].code, 'CLASSIFIER_PROVIDER_ERROR');
  assert.deepEqual(await x.analyze(b), failure); assert.equal(x.provider.calls, 2);
  const s = await x.read(); assert.equal(s.messages.length, 2); assert.equal(active(s)[0].text, '24 V');
  assert.equal(s.memoryDiagnostics.current, false); assert.equal(s.memoryDiagnostics.lastProcessedUserSeq, 1);
  assert.ok(!JSON.stringify(s).includes('secret-not-to-store'));
});

test('durable claims exclude concurrent analysis of one turn across store instances', async t => {
  let entered, finish;
  const enteredPromise = new Promise(r => { entered = r; });
  const gate = new Promise(r => { finish = r; });
  const x = await setup(t, async () => { entered(); await gate; return { content: response([add('3 czujniki')]) }; });
  const m = await x.append('Trzy czujniki.');
  const first = x.analyze(m); await enteredPromise;
  const other = new LightMemoryService({ store: new FileSessionStore(x.root), provider: x.provider });
  assert.equal((await other.analyzeMessage({ ...x.auth, messageId: m.id })).status, 'processing');
  const later = await x.append('Kolejne ustalenie.');
  await assert.rejects(x.analyze(later), /SESSION_ANALYSIS_IN_PROGRESS/);
  finish(); assert.equal((await first).status, 'completed');
  const replay = await other.analyzeMessage({ ...x.auth, messageId: m.id });
  assert.equal(replay.status, 'completed'); assert.equal(x.provider.calls, 1);
  assert.equal((await x.read()).records.length, 1);
  assert.equal((await x.read()).memoryDiagnostics.current, false);
});

test('earlier pending turns must be processed first; full context includes exact assistant messages', async t => {
  const requests = [];
  const x = await setup(t, request => { requests.push(request); return { content: response([add(String(requests.length))]) }; });
  const m1 = await x.append('pierwsza'); const assistant = await x.append('Pytanie?\n', 'a1', 'assistant');
  const m2 = await x.append('druga');
  await assert.rejects(x.analyze(m2), /EARLIER_MESSAGE_PENDING/); assert.equal(x.provider.calls, 0);
  await x.analyze(m1); await x.analyze(m2);
  const context = JSON.parse(requests[1].messages[1].content);
  assert.equal(context.messages[1].text, assistant.text); assert.equal(context.records.length, 1);
  assert.ok(!('annotations' in context)); assert.ok(!('assistantMessage' in requests[1].response_format.json_schema.schema.properties));
  assert.equal((await x.read()).memoryDiagnostics.current, true);
});

test('crash after saved raw response resumes admission once without model call', async t => {
  const x = await setup(t, () => { throw Error('must not be called'); });
  const m = await x.append('Zasilacz 24 V');
  await x.store.transact(x.session.id, s => {
    s.classifications[m.id] = { id: 'saved', version: VERSION, messageId: m.id, status: 'response_saved', raw: response([add('24 V')]) };
    return { state: s, value: null };
  });
  await Promise.all([x.analyze(m), x.analyze(m)]);
  const s = await x.read(); assert.equal(s.records.length, 1); assert.equal(s.changes.length, 1); assert.equal(x.provider.calls, 0);
});

test('orphan processing after restart is observable and never silently reissued', async t => {
  const x = await setup(t, () => { throw Error('must not be called'); });
  const m = await x.append('Źródło');
  await x.store.transact(x.session.id, s => {
    s.classifications[m.id] = { status: 'processing', messageId: m.id, startedAt: '2020-01-01T00:00:00Z' };
    return { state: s, value: null };
  });
  assert.equal((await x.analyze(m)).status, 'processing'); assert.equal(x.provider.calls, 0);
  assert.equal((await x.read()).memoryDiagnostics.outstanding[0].status, 'processing');
});

test('invalid JSON/envelope preserve existing matrix; failed response remains diagnosable', async t => {
  const x = await setup(t, () => ({ content: '{oops' })); const m = await x.append('Zachowaj mnie');
  const a = await x.analyze(m); assert.equal(a.raw, '{oops'); assert.equal(a.status, 'failed');
  assert.equal((await x.read()).messages[0].text, 'Zachowaj mnie');
  const state = memory(seed(), [add('stały')]).state;
  for (const raw of ['null', '{}', '{"items":{},"tensions":[]}', '{"items":[],"tensions":[],"snapshot":{}}']) {
    const r = applyClassification(state, { id: 'm2' }, raw, { id: randomUUID, now: 'now' });
    assert.equal(r.status, 'failed'); assert.deepEqual(r.state.records, state.records);
  }
});

test('valid independent items survive invalid category, unknown reference and malformed interpretation', () => {
  const base = memory(seed(), [add('3 czujniki')]).state;
  const r = memory(base, [add('24 V'), { ...add('błędna'), category: 'invented' }, correct('missing', '4 czujniki'), null]);
  assert.equal(r.status, 'partial'); assert.ok(active(r.state).some(r => r.text === '24 V'));
  assert.ok(active(r.state).some(r => r.text === '3 czujniki'));
  assert.equal(r.state.records.find(r => r.text === '4 czujniki').status, 'needs_clarification');
  assert.equal(r.diagnostics.rejected.length, 3);
  assert.equal(r.diagnostics.unresolvedMistakes, 1);
});

test('ambiguous 3 -> 4 preserves the original until explicit correction and closure of pending note', () => {
  let s = memory(seed(), [add('3 czujniki')]).state; const old = active(s)[0];
  let r = memory(s, [uncertain(old.id, 'W tabeli 4 czujniki, konfiguracja nieznana')], 'm2');
  const pending = r.state.records.find(r => r.status === 'needs_clarification');
  assert.equal(r.state.records.find(r => r.id === old.id).status, 'active');
  r = memory(r.state, [correct(old.id, '4 czujniki'), resolve(pending.id)], 'm3');
  assert.equal(r.diagnostics.appliedCorrections, 1); assert.equal(r.diagnostics.resolvedClarifications, 1);
  assert.deepEqual(active(r.state).map(r => r.text), ['4 czujniki']);
  assert.equal(r.state.records.find(r => r.id === old.id).sourceMessageId, 'm1');
  assert.equal(active(r.state)[0].sourceMessageId, 'm3');
});

test('uncertain record can be clarified as another configuration without changing original fact', () => {
  let s = memory(seed(), [add('A: 3 czujniki'), uncertain(null, 'Tabela: 4 czujniki, konfiguracja nieznana')]).state;
  const pending = s.records.find(r => r.status === 'needs_clarification');
  s = memory(s, [correct(pending.id, 'B: 4 czujniki planowane', 'shouldBe')], 'm2').state;
  assert.deepEqual(active(s).map(r => [r.text, r.category]), [['A: 3 czujniki', 'asIs'], ['B: 4 czujniki planowane', 'shouldBe']]);
});

test('3 kg -> 3.1 kg has no backend threshold: preserve explicit classifier uncertainty', () => {
  const s = memory(seed(), [add('3 kg', 'asIs', 'Zaokrąglenie, dokładność nieznana')]).state;
  const r = memory(s, [uncertain(active(s)[0].id, '3,1 kg', 'asIs', 'Istotność nieustalona')], 'm2');
  assert.equal(active(r.state)[0].text, '3 kg');
  assert.equal(r.state.records[1].status, 'needs_clarification');
  const noConflict = memory(s, [add('3,1 kg', 'asIs', 'Inna konfiguracja B')], 'm2');
  assert.equal(active(noConflict.state).length, 2); // Backend never decides numerical equivalence.
});

test('explicit green -> blue decision supersedes only selected record and preserves history', () => {
  const s = memory(seed(), [add('Kolor zielony', 'shouldBe'), add('Lekki', 'shouldBe')]).state;
  const r = memory(s, [correct(active(s)[0].id, 'Kolor niebieski', 'shouldBe')], 'm2');
  assert.deepEqual(active(r.state).map(r => r.text), ['Lekki', 'Kolor niebieski']);
  assert.equal(r.state.records[0].text, 'Kolor zielony'); assert.equal(r.state.records[0].status, 'superseded');
});

test('ambiguous/multiple correction references cannot supersede arbitrary records', () => {
  const s = memory(seed(), [add('A: 3'), add('B: 3')]).state;
  const a = memory(s, [correct(null, '4')]);
  assert.equal(active(a.state).length, 2); assert.equal(a.diagnostics.errors[0].code, 'AMBIGUOUS_CORRECTION_TARGET');
  const b = memory(s, [correct(active(s)[0].id, '4'), correct(active(s)[0].id, '5'), add('Niezależne')]);
  assert.equal(b.diagnostics.appliedCorrections, 0); assert.equal(active(b.state).length, 3);
  assert.equal(b.state.records.filter(r => r.status === 'needs_clarification').length, 2);
});

test('no local guessed IDs; unknown duplicates are errors; resolving active facts is prohibited', () => {
  const r = memory(seed(), [add('nowy'), correct('r1', 'inny'), { kind: 'duplicate', targetId: 'missing', reason: 'powtórzenie' }]);
  assert.equal(r.diagnostics.appliedCorrections, 0); assert.equal(r.diagnostics.errors.length, 2);
  const s = memory(r.state, [resolve(active(r.state)[0].id)]);
  assert.equal(s.diagnostics.errors[0].code, 'TARGET_NOT_CLARIFICATION');
});

test('exact duplicates are counted; semantic equivalence only by explicit model decision', () => {
  const s = memory(seed(), [add('Dwa badania próbki')]).state;
  const r = memory(s, [{ kind: 'duplicate', targetId: active(s)[0].id, reason: 'Dwa razy oznacza powtórzenie ustalenia.' }, add('Dwa badania próbki')]);
  assert.equal(r.diagnostics.duplicates, 2); assert.equal(r.state.records.length, 1);
  const separate = memory(s, [add('Próbkę badamy dwukrotnie')]);
  assert.equal(separate.state.records.length, 2); // No semantic deduplication hidden in backend.
});

test('lightness/stability are both active; tension is descriptive and never retracts constraints', () => {
  const r = memory(seed(), [add('Masa do 2 kg', 'shouldBe'), add('Stabilny przy 30 N', 'shouldBe')], 'm1',
    [{ text: 'Lekkość kontra stabilność', reason: 'Oba wymagania są zamierzone.' }]);
  assert.equal(active(r.state).length, 2); assert.equal(r.diagnostics.unresolvedMistakes, 0); assert.equal(r.state.tensions.length, 1);
});

test('unclassified content and empty output remain observable; freshness does not assert completeness', () => {
  const s = { ...seed(), messages: [{ id: 'm1', role: 'user', seq: 1 }] };
  const r = memory(s, [{ kind: 'unclassified', text: 'Przygotuj plan.', reason: 'Poza klasyfikatorem.' }]);
  assert.equal(r.status, 'partial'); assert.equal(r.diagnostics.unclassified.length, 1);
  const empty = memory(s, []); assert.equal(empty.status, 'completed');
  assert.deepEqual(empty.diagnostics.errors, []); assert.deepEqual(empty.state, s);
  const diagnosed = memoryDiagnostics({ ...s, classifications: { m1: { status: 'completed' } } });
  assert.equal(diagnosed.current, true); assert.equal(diagnosed.completenessVerified, false);
});

test('timeout aborts once; a late provider result cannot update memory or trigger retry', async t => {
  let release, signal;
  const gate = new Promise(r => { release = r; });
  const x = await setup(t, async (_, opts) => { signal = opts.signal; await gate; return { content: response([add('late')]) }; }, { timeoutMs: 15 });
  const m = await x.append('źródło'); const r = await x.analyze(m);
  assert.equal(r.diagnostics.errors[0].code, 'CLASSIFIER_TIMEOUT'); assert.equal(signal.aborted, true);
  release(); await new Promise(r => setImmediate(r));
  assert.equal((await x.read()).records.length, 0); await x.analyze(m); assert.equal(x.provider.calls, 1);
});

test('context limit preserves chat without silent truncation or model call; response bound is explicit', async t => {
  const x = await setup(t, () => { throw Error('not called'); }, { maxContextBytes: 1 });
  const m = await x.append('Długa wiadomość'); const r = await x.analyze(m);
  assert.equal(r.diagnostics.errors[0].code, 'CONTEXT_LIMIT'); assert.equal(x.provider.calls, 0);
  assert.equal((await x.read()).messages[0].text, m.text);
  await assert.rejects(classify({ generate: () => ({ content: '12345' }) }, {}, { maxResponseBytes: 4 }), /RESPONSE_LIMIT/);
  await assert.rejects(classify(null, {}), /CLASSIFIER_PROVIDER_REQUIRED/);
});

// These are controlled, authored interpretations, NOT measurements of LLM accuracy.
// Only tests import the old synthetic scenario corpus. Production modules do not.
for (const scenario of scenarios) test(`offline original scenario: ${scenario.id}, all ${scenario.turns.length} turns`, async t => {
  let turn = 0;
  const x = await setup(t, request => {
    const context = JSON.parse(request.messages[1].content), authored = scenario.turns[turn++].annotations;
    const items = (authored.add || []).map(a => add(a.record.text,
      scenario.id === 'late-correction' && turn === 19 ? 'shouldBe' : a.column, a.record.context));
    for (const p of authored.replace || []) {
      const target = context.records.find(r => r.text === p.oldText);
      assert.ok(target, `fixture must resolve ${p.oldText}`);
      items.push(correct(target.id, p.record.text, p.column, p.record.context));
    }
    if (authored.propose) items.push(uncertain(context.records.find(r => r.text === authored.propose.oldText)?.id ?? null,
      authored.propose.description, 'asIs', 'Nierozstrzygnięte podejrzenie, nie potwierdzony fakt.'));
    if (authored.dismiss || authored.replace?.some(r => r.description)) {
      for (const r of context.records.filter(r => r.status === 'needs_clarification')) items.push(resolve(r.id));
    }
    // Explicit Phase 1 interpretations of late scope refinements, absent from the old gold matrix.
    if (scenario.id === 'late-correction' && turn === 22) items.push(add('Wyposażenie dostępne na miejscu; bez ponownego zakupu.', 'shouldBe'));
    if (scenario.id === 'late-correction' && turn === 25) {
      const budget = context.records.find(r => r.text === 'Budżet do 2800 zł.');
      items.push(correct(budget.id, budget.text, 'shouldBe', 'Łączny budżet wszystkich nowych wydatków; nie dodatek do starego budżetu.'));
    }
    if (!items.length) items.push({ kind: 'unclassified', text: scenario.turns[turn - 1].user, reason: 'Fixture nie dodaje kolejnego ustalenia; wypowiedź pozostaje w historii.' });
    const tensions = (authored.signalAdd || []).filter(s => s.kind === 'problemContradictions').map(s => ({ text: s.record.text, reason: s.record.context }));
    const content = response(items, tensions);
    assert.deepEqual(validate(JSON.parse(content), classifierSchema), []);
    return { content, model: 'controlled-test-provider' };
  });
  for (const [i, authored] of scenario.turns.entries()) {
    const m = await x.append(authored.user, `turn-${i + 1}`); await x.analyze(m);
    const current = await x.read();
    for (const records of Object.values(referenceTimeline(scenario)[i].matrix)) for (const expected of records) {
      assert.ok(active(current).some(r => r.text === expected.text), `${scenario.id}/${i + 1}: ${expected.text}`);
    }
    assert.equal(current.messages.length, i + 1);
  }
  const result = await x.read();
  assert.equal(x.provider.calls, scenario.turns.length);
  assert.deepEqual(result.messages.map(m => m.text), scenario.turns.map(t => t.user));
  if (scenario.id === 'late-correction') {
    assert.equal(active(result).filter(r => /2800/.test(r.text)).length, 1);
    assert.ok(!active(result).some(r => /2500/.test(r.text)));
    assert.ok(active(result).find(r => /2800/.test(r.text)).context.includes('nie dodatek'));
    assert.ok(active(result).some(r => r.text.includes('wtorek')));
    assert.ok(active(result).some(r => r.text.includes('Bez zakupu')));
  }
  if (scenario.id === 'sensor-count') {
    assert.ok(active(result).some(r => r.text === 'Stanowisko A ma trzy czujniki.'));
    assert.ok(active(result).some(r => r.text === 'Wariant B planuje cztery czujniki.'));
    assert.equal(result.records.filter(r => r.status === 'needs_clarification').length, 0);
  }
  if (scenario.id === 'precision') {
    assert.ok(active(result).some(r => r.text === 'Odczyt P1: 988,6 N.'));
    assert.ok(!active(result).some(r => r.text === 'Odczyt P1: 998,6 N.'));
  }
  if (scenario.id === 'light-stable') assert.equal(result.tensions.length, 1);
  if (scenario.id === 'simple') assert.equal(result.tensions.length, 0);
});

test('runtime imports only node infrastructure and its own directory; no app or legacy dependencies', async () => {
  const root = new URL('../../src/engine2-light/', import.meta.url);
  const files = (await fs.readdir(root)).filter(f => f.endsWith('.mjs'));
  for (const file of files) {
    const source = await fs.readFile(new URL(file, root), 'utf8');
    for (const [, specifier] of source.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      assert.ok(specifier.startsWith('node:') || /^\.\/[^/]+\.mjs$/.test(specifier), `${file}: ${specifier}`);
    }
    assert.ok(!source.includes('process.env'));
    assert.ok(!source.includes('fetch('));
  }
  assert.throws(() => buildClassifierRequest(seed(), { id: 'm', seq: 1 }, { maxContextBytes: 1 }), /CONTEXT_LIMIT/);
});

test('storage failure before claim cannot execute provider; existing source remains durable', async t => {
  const x = await setup(t, () => ({ content: response([add('should not happen')]) }));
  const m = await x.append('Źródło przed awarią');
  const broken = new LightMemoryService({ store: { transact: async () => { throw Error('STORAGE_FAILURE'); } }, provider: x.provider });
  await assert.rejects(broken.analyzeMessage({ ...x.auth, messageId: m.id }), /STORAGE_FAILURE/);
  assert.equal(x.provider.calls, 0); assert.equal((await x.read()).messages[0].text, m.text);
});

test('superseded or whitespace-altered references are never guessed; valid correction still commits', () => {
  let s = memory(seed(), [add('pierwotny'), add('niezależny')]).state;
  const [old, other] = active(s);
  s = memory(s, [correct(old.id, 'aktualny')], 'm2').state;
  const r = memory(s, [correct(old.id, 'nieuprawniony'), correct(` ${other.id}`, 'zła referencja'), correct(other.id, 'poprawny')], 'm3');
  assert.equal(r.diagnostics.appliedCorrections, 1);
  assert.deepEqual(active(r.state).map(r => r.text), ['aktualny', 'poprawny']);
  assert.equal(r.state.records.filter(r => r.status === 'needs_clarification').length, 2);
});

test('clarification confirmation changes only status and preserves original source text', () => {
  const s = memory(seed(), [uncertain(null, 'Konfiguracja B ma 4 czujniki')], 'm1').state;
  const r = memory(s, [resolve(s.records[0].id, 'confirmed')], 'm2');
  assert.equal(active(r.state).length, 1); assert.equal(active(r.state)[0].sourceMessageId, 'm1');
  assert.equal(r.state.changes.at(-1).sourceMessageId, 'm2');
});

test('filesystem lock coordinates independent node processes for the same message key', async t => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const exec = promisify(execFile);
  const x = await setup(t, () => { throw Error('no model'); });
  const child = `
    import {FileSessionStore} from ${JSON.stringify(new URL('../../src/engine2-light/store.mjs', import.meta.url).href)};
    import {LightMemoryService} from ${JSON.stringify(new URL('../../src/engine2-light/service.mjs', import.meta.url).href)};
    const s = new LightMemoryService({store:new FileSessionStore(process.argv[1])});
    const message = await s.appendMessage({sessionId:process.argv[2],ownerId:'fixture-owner',key:'cross-process',role:'user',text:'exact\\n🙂'});
    process.stdout.write(message.id);
  `;
  const results = await Promise.all([1, 2].map(() => exec(process.execPath, ['--input-type=module', '-e', child, x.root, x.session.id])));
  assert.equal(results[0].stdout, results[1].stdout);
  assert.equal((await x.read()).messages.length, 1);
});
