import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { ChatEngine } from './engine.mjs';
import { configuration, scope, checkApproval, ROOT } from './config.mjs';
import { facilitatorSchema, emptyProblems, admitProblems, readiness } from './problems.mjs';
import { facilitatorInstructions } from './facilitator.mjs';
import { validate } from '../../src/engine2-light/contract.mjs';
import { bodyFor } from './transport.mjs';

// Explicitly authored model responses. They verify transport/admission/persistence, NOT model quality.
const problem = (source, description = 'Niewiarygodny pomiar siły osiowej.', ready = false) => ({
  op: 'add', kind: 'problem', description, sourceMessageIds: [source],
  readiness: ready ? 'ready' : 'needs_exploration', missing: ready ? [] : ['Geometria podparcia'],
  rationale: ready ? 'Można zaplanować próbę przy znanych zasobach i warunkach.' : 'Geometria może zmienić sposób weryfikacji.' });
const update = (item, source, fields = {}) => ({ ...problem(source, item.description), op: 'update', targetId: item.id, ...fields });
const reply = (text, changes = [], question = null) => ({ reply: text, changes, question });
const question = { purpose: 'Rozróżnić wpływ geometrii od błędu pomiaru.', expectedImpact: 'Wybrać właściwy eksperyment weryfikacyjny.' };
async function setup(t, respond, classifier = () => ({ items: [], tensions: [] })) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'phase2b-problems-'));
  const config = configuration(), seen = [];
  const adapter = { generate: async (body, options) => {
    const context = JSON.parse(options.request.messages[1].content); seen.push({ body, ...options, context });
    const value = options.role === 'classifier' ? await classifier(context) : await respond(context);
    return { model: body.model, content: typeof value === 'string' ? value : JSON.stringify(value) };
  } };
  const engine = new ChatEngine({ root, config, adapter }); await engine.initialize();
  const id = (await engine.create(randomUUID())).session.id;
  t.after(async () => { await engine.idle(); await fs.rm(root, { recursive: true, force: true }); });
  return { engine, root, config, adapter, seen, id };
}
async function turn(f, text, key = randomUUID()) {
  await f.engine.submit(f.id, { key, text }); await f.engine.idle(); return f.engine.view(f.id);
}

// A uses the original first user message, without changing the historical session.
const vClamp = await fs.readFile(new URL('./fixtures/v-clamp-first-message.txt', import.meta.url), 'utf8');

test('A/B: first geometry question, then thread deepening; real classifier sees the previous natural reply', async t => {
  const first = 'Na jakiej średnicy leżą czujniki w porównaniu ze średnicą V-Clampy? To pomoże ocenić wpływ geometrii podparcia.';
  const second = 'Czy przy zmianie średnicy V-Clampy można zachować ten sam sposób centrowania mandreli?';
  const f = await setup(t, c => c.problems.length
    ? reply(second, [update(c.problems[0], c.currentMessageId, { missing: ['Powtarzalność centrowania'] })], question)
    : reply(first, [problem(c.currentMessageId)], question));
  const a = await turn(f, vClamp);
  assert.equal(a.session.messages.at(-1).text, first); assert.equal(a.problemReadiness.status, 'Pogłębianie');
  // Authored fixture; these numbers are NOT present in historical Phase 2A.
  const b = await turn(f, 'V-Clamp ma średnicę 200 lub 300 mm, a czujniki zawsze leżą na średnicy 60 mm.');
  assert.equal(b.session.messages.at(-1).text, second);
  assert.equal(b.session.phase2b.problems.items.length, 1);
  assert.equal(b.session.phase2b.problems.items[0].id, a.session.phase2b.problems.items[0].id);
  assert.equal(f.seen[2].context.messages[1].text, first);
  assert.equal(f.seen[3].context.problems[0].id, a.session.phase2b.problems.items[0].id);
  assert.equal(f.seen.length, 4); assert.equal(b.session.phase2b.problems.history.length, 2);
  assert.deepEqual(b.session.phase2b.problems.admissions[b.session.phase2b.turns[1].id].question, question);
});

test('C/D/E/F/G/J: one ready is enough; append preserves old; update stable ID; new facts revoke ready', async t => {
  let n = 0;
  const f = await setup(t, c => {
    n++;
    if (n === 1) return reply('Można przygotować próbę.', [problem(c.currentMessageId, 'Sprawdzić czujnik dostępnym obciążeniem.', true)]);
    if (n === 2) return reply('Które warunki montażu można zmieniać?', [problem(c.currentMessageId, 'Niestabilny montaż.'),
      { ...problem(c.currentMessageId, 'Lekkość kontra stabilność.'), kind: 'contradiction' }], question);
    return reply('Brak obciążnika zmienia wykonalność próby. Jakie inne zasoby są dostępne?',
      [update(c.problems[0], c.currentMessageId, { missing: ['Dostępne obciążenie'], rationale: 'Poprzedni zasób jest niedostępny.' })], question);
  });
  const a = await turn(f, 'Chcę sprawdzić jeden czujnik. Mam wzorcowe obciążenie i dostęp do stanowiska we wtorek.');
  assert.equal(a.problemReadiness.conversationReady, true); assert.equal(a.problemReadiness.ready, 1);
  const id = a.session.phase2b.problems.items[0].id;
  const b = await turn(f, 'Montaż jest niestabilny; konstrukcja ma być lekka, ale stabilna.');
  assert.equal(b.problemReadiness.conversationReady, true); assert.equal(b.problemReadiness.needsExploration, 2);
  assert.equal(b.session.phase2b.problems.items[0].id, id); assert.equal(b.session.phase2b.problems.items.length, 3);
  const c = await turn(f, 'Obciążnik nie jest jednak dostępny.');
  assert.equal(c.problemReadiness.conversationReady, false); assert.equal(c.problemReadiness.status, 'Pogłębianie');
  assert.equal(c.session.phase2b.problems.items.length, 3); assert.equal(c.session.phase2b.problems.items[0].id, id);
  assert.equal(c.session.phase2b.problems.history.at(-1).before.readiness, 'ready');
  assert.equal(c.session.phase2b.problems.history.at(-1).after.readiness, 'needs_exploration');
});

test('H/I/L: organizational problem, unknown answer and direct advice; unclassified is not admission error', async t => {
  const responses = ['Kto dziś podejmuje decyzję, gdy zadanie ma dwóch właścicieli?',
    'Możemy zacząć od ostatniego opóźnienia. Co wydarzyło się przed przekroczeniem terminu?',
    'Ustalcie jedną osobę odpowiedzialną za odbiór zadania i sprawdźcie to przez tydzień. Kto mógłby przyjąć tę rolę w najbliższym zadaniu?'];
  let i = 0;
  const f = await setup(t, c => reply(responses[i++], c.problems.length ? [] : [problem(c.currentMessageId, 'Niejasna odpowiedzialność opóźnia zadania.')],
    { purpose: 'Poznać wpływ odpowiedzialności na opóźnienie.', expectedImpact: 'Ustalić wykonalny sposób uzgodnienia właściciela.' }),
  () => ({ items: [{ kind: 'unclassified', text: 'Prośba o poradę', reason: 'Cel rozmowy, nie fakt do matrycy.' }], tensions: [] }));
  await turn(f, 'W zespole terminy się rozjeżdżają, bo zadania mają dwóch właścicieli.');
  await turn(f, 'Nie wiem, kto wtedy podejmuje decyzję.');
  const v = await turn(f, 'Doradź, jak to uporządkować.');
  assert.deepEqual(v.session.messages.filter(m => m.role === 'assistant').map(m => m.text), responses);
  assert.equal(v.session.phase2b.problems.items.length, 1);
  for (const a of Object.values(v.session.classifications)) { assert.equal(a.status, 'partial'); assert.equal(a.diagnostics.errors.length, 0); }
  assert.equal(v.calls.length, 6);
  assert.match(facilitatorInstructions, /Jeśli użytkownik nie wie/);
});

test('K: reload/replay persistent problems, sources, raw and question diagnostics; same turn cannot append twice', async t => {
  const f = await setup(t, c => reply('Jaki zakres próby jest dostępny?', [problem(c.currentMessageId)], question));
  const key = randomUUID(); await turn(f, 'Pomiar jest niewiarygodny.', key);
  const before = await f.engine.diagnostics(f.id), turnRecord = before.session.phase2b.turns[0];
  // Crash window: admission saved, assistant already saved, final turn status not persisted.
  await f.engine.patchTurn(f.id, turnRecord.id, { status: 'facilitating' });
  const restart = new ChatEngine(f); await restart.initialize(); await restart.initialize();
  await restart.submit(f.id, { key, text: 'Pomiar jest niewiarygodny.' });
  const after = await restart.diagnostics(f.id);
  assert.deepEqual(after.problemMemory, before.problemMemory); assert.deepEqual(after.session.messages, before.session.messages);
  assert.equal(after.calls.length, 2); assert.equal(f.seen.length, 2);
  assert.deepEqual(after.problemMemory.items[0].sourceMessageIds, [after.session.messages[0].id]);
  assert.equal(after.problemMemory.history.length, 1);
});

test('partial issue admission preserves natural reply and unrelated accepted additions; raw != applied', async t => {
  const f = await setup(t, c => reply('Sprawdźmy geometrię.', [problem(c.currentMessageId),
    { op: 'withdraw', targetId: 'missing', sourceMessageIds: [c.currentMessageId], reason: 'Nieaktualne.' },
    problem('assistant-or-invented-source', 'Bez źródła')], question));
  const v = await turn(f, 'Pomiar jest niewiarygodny.');
  assert.equal(v.session.messages.at(-1).text, 'Sprawdźmy geometrię.');
  assert.equal(v.session.phase2b.turns[0].facilitatorStatus, 'partial');
  const a = Object.values(v.session.phase2b.problems.admissions)[0];
  assert.equal(a.applied.length, 1); assert.deepEqual(a.rejected.map(r => r.code), ['UNKNOWN_OR_WITHDRAWN_PROBLEM', 'INVALID_USER_SOURCE']);
  assert.equal(JSON.parse(v.calls[1].raw).changes.length, 3);
  await turn(f, 'Kolejna informacja.'); assert.equal(f.seen[3].context.problemAdmission[0].rejected.length, 2);
});

test('technical schema, sources, withdrawal and duplicate handling do not infer semantics', () => {
  const state = { messages: [{ id: 'u1', role: 'user', seq: 1 }, { id: 'a1', role: 'assistant', seq: 2 }, { id: 'future', role: 'user', seq: 3 }],
    phase2b: { problems: emptyProblems() } };
  assert.equal(validate(reply('Pytanie?', [problem('u1')], question), facilitatorSchema).length, 0);
  assert.ok(validate({ ...reply('x'), extra: true }, facilitatorSchema).length);
  const run = (key, changes) => admitProblems(state, key, 'u1', JSON.stringify(reply('Tekst', changes)));
  const first = run('t1', [problem('u1', 'P', true)]), id = first.applied[0].id;
  assert.equal(run('t2', [problem('u1', 'P', true)]).rejected[0].code, 'EXACT_DUPLICATE_PROBLEM');
  assert.equal(run('t3', [problem('a1', 'A'), problem('future', 'B')]).rejected.length, 2);
  assert.equal(run('t4', [{ op: 'withdraw', targetId: id, sourceMessageIds: ['u1'], reason: 'Wycofanie użytkownika' }]).applied.length, 1);
  assert.equal(readiness(state.phase2b.problems).conversationReady, false);
  assert.equal(state.phase2b.problems.items[0].withdrawn, true);
  assert.equal(run('t5', [update({ id, description: 'P' }, 'u1')]).rejected[0].code, 'UNKNOWN_OR_WITHDRAWN_PROBLEM');
  assert.throws(() => run('t1', []), /REPLAY_CONFLICT/);
});

test('invalid JSON vs invalid metadata: do not lose raw, do not discard valid reply, never retry', async t => {
  for (const value of ['{broken', { reply: 'Poprawna wypowiedź.', changes: 'bad', question: { invalid: true } }]) {
    const f = await setup(t, () => value), v = await turn(f, 'Dane użytkownika');
    assert.equal(v.calls.length, 2); assert.ok(v.calls[1].raw);
    const a = Object.values(v.session.phase2b.problems.admissions)[0];
    if (typeof value === 'string') { assert.equal(a.errors[0].code, 'FACILITATOR_INVALID_JSON'); assert.equal(v.session.messages.length, 1); }
    else { assert.equal(v.session.messages.at(-1).text, value.reply); assert.equal(a.errors.length, 2); }
    assert.equal(v.session.phase2b.problems.items.length, 0);
  }
});

test('new schema is closed strict, all object fields required; old approval rejected and body schema is enforced', async t => {
  const walk = s => { if (s.type === 'object') { assert.equal(s.additionalProperties, false); assert.deepEqual(s.required, Object.keys(s.properties)); Object.values(s.properties).forEach(walk); }
    if (s.items) walk(s.items); if (s.anyOf) s.anyOf.forEach(walk); };
  walk(facilitatorSchema); assert.equal(facilitatorSchema.type, 'object');
  const f = await setup(t, () => reply('Dziękuję.')); await turn(f, 'Fakt.');
  const req = f.seen[1].request;
  assert.deepEqual(bodyFor(req, 'facilitator', f.config).text.format.schema, facilitatorSchema);
  assert.throws(() => bodyFor({ ...req, response_format: { json_schema: { strict: true, schema: {} } } }, 'facilitator', f.config));
  const prepared = await scope(configuration({ LIGHT_MODE: 'live' }), path.join(ROOT, 'data/live-first'));
  const oldScope = await (await import('../engine2-light-phase2a/config.mjs')).scope(configuration({ LIGHT_MODE: 'live' }), path.join(ROOT, 'data/live-first'));
  const old = { approved: true, scopeHash: oldScope.scopeHash, dataRoot: prepared.manifest.dataRoot, maxUsd: 3, maxCalls: 80 };
  assert.throws(() => checkApproval(old, prepared)); assert.notEqual(prepared.scopeHash, old.scopeHash);
  assert.ok(prepared.manifest.sources['problems.mjs']);
});

test('crash after raw save before admission: restart admits once and appends reply once without API', async t => {
  const f = await setup(t, c => reply('Co zmienia obciążenie?', [problem(c.currentMessageId, 'Problem gotowy do próby.', true)], question));
  const v = await turn(f, 'Mam dostępne stanowisko i obciążnik.');
  await f.engine.store.transact(f.id, state => {
    const assistant = state.messages.pop();
    for (const [k, value] of Object.entries(state.messageKeys)) if (value.messageId === assistant.id) delete state.messageKeys[k];
    state.phase2b.problems = emptyProblems(); state.phase2b.turns[0].status = 'facilitating';
    return { state, value: null };
  });
  const restart = new ChatEngine(f); await restart.initialize();
  const restored = await restart.diagnostics(f.id); await restart.initialize();
  assert.equal(restored.problemMemory.items.length, 1); assert.equal(restored.problemMemory.history.length, 1);
  assert.equal(restored.session.messages.length, 2); assert.equal(restored.problemReadiness.conversationReady, true);
  assert.equal(restored.session.messages.at(-1).text, v.session.messages.at(-1).text);
  assert.equal(f.seen.length, 2);
  assert.deepEqual((await restart.diagnostics(f.id)).problemMemory, restored.problemMemory);
});

test('conflicting writes rejected locally, independent issue survives and question text is never rewritten', () => {
  const state = { messages: [{ id: 'u1', seq: 1, role: 'user' }], phase2b: { problems: emptyProblems() } };
  admitProblems(state, 't1', 'u1', JSON.stringify(reply('Wstęp', [problem('u1')])));
  const item = state.phase2b.problems.items[0], original = structuredClone(item);
  const value = reply('Pytanie dokładnie od modelu?', [update(item, 'u1'), update(item, 'u1', { readiness: 'ready' }), problem('u1', 'Drugi problem')], question);
  const result = admitProblems(state, 't2', 'u1', JSON.stringify(value));
  assert.equal(result.reply, value.reply); assert.equal(result.rejected.length, 2); assert.equal(result.applied.length, 1);
  assert.deepEqual(state.phase2b.problems.items[0], original); assert.equal(state.phase2b.problems.items.length, 2);
});

test('handled storage interruption after admission remains recoverable on restart without duplicate problems', async t => {
  const f = await setup(t, c => reply('Pytanie zachowane.', [problem(c.currentMessageId)], question));
  const original = f.engine.memory.appendMessage.bind(f.engine.memory);
  f.engine.memory.appendMessage = async args => {
    if (args.role === 'assistant') throw new Error('Simulated storage interruption after admission');
    return original(args);
  };
  const v = await turn(f, 'Mój problem.');
  assert.equal(v.session.phase2b.turns[0].status, 'interrupted');
  assert.equal(v.session.phase2b.problems.items.length, 1); assert.equal(v.session.messages.length, 1);
  const restart = new ChatEngine(f); await restart.initialize();
  const restored = await restart.view(f.id);
  assert.equal(restored.session.phase2b.problems.items[0].id, v.session.phase2b.problems.items[0].id);
  assert.equal(restored.session.phase2b.problems.history.length, 1);
  assert.equal(restored.session.messages.at(-1).text, 'Pytanie zachowane.');
  assert.equal(restored.session.phase2b.turns[0].status, 'completed'); assert.equal(f.seen.length, 2);
});
