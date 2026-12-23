import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validate, VERSION } from '../../src/engine2-light/contract.mjs';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';
import { ChatEngine } from './engine.mjs';
import { configuration, VERSION_2B } from './config.mjs';
import { FACILITATOR_VERSION_V3, facilitatorInstructionsV3 } from './facilitator.mjs';
import { facilitatorSchemaV3, emptyPerspectives } from './perspectives.mjs';
import { facilitatorSchema, questionSchema, questionSchemaV3, emptyProblems,
  admitProblems, composeAssistantText } from './problems.mjs';

// Direct contract/storage checks only. No engine.initialize/submit/process or model provider.
globalThis.fetch = () => { throw new Error('NETWORK_FORBIDDEN_IN_QUESTION_CONTRACT_CHECKS'); };
const question = { text: 'Co konkretnie w obecnych wynikach uniemożliwia Ci podjęcie decyzji?',
  purpose: 'Doprecyzować problem w notWorking.',
  expectedImpact: 'Pozwoli odróżnić brak dokładności od innych ograniczeń pomiaru.' };
const reply = 'Rozumiem, że obecny pomiar nie daje Ci pewności wyniku.';
const value = (q = question, response = reply) => ({ reply: response, changes: [], question: q,
  perspective: { relation: 'initialize', activeId: null, name: 'Wiarygodność pomiaru',
    purpose: 'Rozpoznać skutki niepewności wyniku.', rationale: 'To bieżący cel analizy.', alternative: null } });
const seed = (config = configuration({ LIGHT_FACILITATOR_CONTRACT: 'v3' })) => ({
  id: `light_${'a'.repeat(64)}`, ownerId: 'phase2b-local', version: VERSION,
  messages: [{ id: 'u1', role: 'user', text: 'Potrzebuję wiarygodnego pomiaru.', seq: 1 }],
  records: [], tensions: [], changes: [], messageKeys: {},
  classifications: { u1: { status: 'completed', diagnostics: { errors: [], rejected: [] } } },
  phase2b: { version: VERSION_2B, facilitatorContract: 'v3', config,
    problems: emptyProblems(), perspectives: emptyPerspectives(),
    turns: [{ id: 't1', messageId: 'u1', key: 'technical-contract', status: 'facilitating' }] },
});
const admit = input => admitProblems(seed(), 't1', 'u1', JSON.stringify(input));

test('v3 requires text, purpose and expectedImpact; v2 remains metadata-only', () => {
  assert.deepEqual(validate(value(), facilitatorSchemaV3), []);
  assert.equal(questionSchemaV3.anyOf[0].properties.text.minLength, 1);
  assert.deepEqual(validate({ purpose: question.purpose, expectedImpact: question.expectedImpact }, questionSchema), []);
  assert(validate(question, questionSchema).length);
  assert.equal(facilitatorSchema.properties.question, questionSchema);
  assert.deepEqual(validate(value(null), facilitatorSchemaV3), []);
  assert(validate(value({ purpose: question.purpose, expectedImpact: question.expectedImpact }), facilitatorSchemaV3).length);
});

test('missing, empty, whitespace or malformed v3 question is rejected without manufacturing a question', () => {
  for (const invalid of [
    { purpose: question.purpose, expectedImpact: question.expectedImpact },
    { ...question, text: '' }, { ...question, text: ' \n\t' }, { ...question, text: 42 },
    { ...question, purpose: '' }, { ...question, expectedImpact: ' ' },
    { ...question, extra: 'unsupported' },
  ]) {
    const receipt = admit(value(invalid));
    assert(receipt.errors.some(e => e.code === 'INVALID_QUESTION_DIAGNOSTIC'));
    assert.equal(receipt.question, null);
    assert.equal(receipt.assistantText, reply);
  }
});

test('canonical text preserves exact reply and question bytes', () => {
  const receipt = admit(value());
  assert.deepEqual(receipt.errors, []);
  assert.equal(receipt.reply, reply);
  assert.deepEqual(receipt.question, question);
  assert.equal(receipt.assistantText, `${reply}\n\n${question.text}`);
  assert.deepEqual(JSON.parse(receipt.raw), value());
  const q = { ...question, text: ` ${question.text}\n` };
  assert.equal(composeAssistantText(reply, q), `${reply}\n\n${q.text}`);
});

test('exact duplicated text is not appended again; no punctuation or semantic detection', () => {
  const response = `${reply}\n\n${question.text}`;
  assert.equal(admit(value(question, response)).assistantText, response);
  assert.equal(composeAssistantText(question.text, question), question.text);
  const noQuestionMark = { ...question, text: 'Opisz najważniejszy skutek problemu.' };
  assert.equal(composeAssistantText(reply, noQuestionMark), `${reply}\n\n${noQuestionMark.text}`);
  assert.equal(composeAssistantText('Czy opis jest poprawny?', null), 'Czy opis jest poprawny?');
});

test('question null keeps only reply; a missing reply is not synthesized', () => {
  const receipt = admit(value(null));
  assert.deepEqual(receipt.errors, []);
  assert.equal(receipt.assistantText, reply);
  assert.equal(receipt.question, null);
  const invalid = admit(value(question, ' '));
  assert.equal(invalid.assistantText, null);
  assert(invalid.errors.some(e => e.code === 'FACILITATOR_INVALID_REPLY'));
});

test('v2 admission and text are unchanged', () => {
  const s = seed(); delete s.phase2b.facilitatorContract;
  const oldQuestion = { purpose: question.purpose, expectedImpact: question.expectedImpact };
  const receipt = admitProblems(s, 't1', 'u1', JSON.stringify({ reply, changes: [], question: oldQuestion }));
  assert.deepEqual(receipt.errors, []);
  assert.equal(receipt.reply, reply);
  assert.deepEqual(receipt.question, oldQuestion);
  assert.equal(Object.hasOwn(receipt, 'assistantText'), false);
});

for (const q of [question, null]) test(`canonical ${q === null ? 'reply-only' : 'reply-and-question'} survives storage, reopen and JSON export`, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'question-contract-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const config = configuration({ LIGHT_FACILITATOR_CONTRACT: 'v3' });
  const forbiddenAdapter = { generate() { throw new Error('PROVIDER_MUST_NOT_BE_CALLED'); } };
  const engine = new ChatEngine({ root, config, adapter: forbiddenAdapter });
  const state = seed(config), raw = JSON.stringify(value(q));
  await engine.store.transact(state.id, () => ({ state, value: null }));
  await engine.commitFacilitator(state.id, 't1', 'u1', raw);
  const expected = q === null ? reply : `${reply}\n\n${q.text}`;
  const first = await engine.store.read(state.id);
  const assistant = first.messages.find(m => m.role === 'assistant');
  assert.equal(assistant.text, expected);
  assert.equal(first.phase2b.turns[0].assistantMessageId, assistant.id);
  assert.equal(first.phase2b.problems.admissions.t1.raw, raw);
  // The same persisted receipt is idempotent; no second assistant message is appended.
  await engine.commitFacilitator(state.id, 't1', 'u1', raw);
  assert.equal((await engine.store.read(state.id)).messages.filter(m => m.role === 'assistant').length, 1);
  const reopened = new ChatEngine({ root, config, adapter: forbiddenAdapter });
  assert.equal((await new FileSessionStore(path.join(root, 'sessions')).read(state.id)).messages.at(-1).text, expected);
  const exported = JSON.parse(JSON.stringify(await reopened.diagnostics(state.id)));
  assert.equal(exported.session.messages.at(-1).text, expected);
  assert.equal(exported.problemMemory.admissions.t1.reply, reply);
  assert.deepEqual(exported.problemMemory.admissions.t1.question, q);
  assert.equal(exported.problemMemory.admissions.t1.raw, raw);
  assert.equal((await fs.readdir(root)).includes('control'), false);
});

test('an old persisted v3 receipt is preserved instead of retroactively composing its metadata', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'question-legacy-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const s = seed(), raw = JSON.stringify(value({ purpose: question.purpose, expectedImpact: question.expectedImpact }));
  const old = { turnId: 't1', messageId: 'u1', version: 'engine2-light-problems-1', raw,
    reply, question: { purpose: question.purpose, expectedImpact: question.expectedImpact }, applied: [], rejected: [], errors: [] };
  s.phase2b.problems.admissions.t1 = old;
  const engine = new ChatEngine({ root, config: s.phase2b.config });
  await engine.store.transact(s.id, () => ({ state: s, value: null }));
  await engine.commitFacilitator(s.id, 't1', 'u1', raw);
  const saved = await engine.store.read(s.id);
  assert.equal(saved.messages.at(-1).text, reply);
  assert.deepEqual(saved.phase2b.problems.admissions.t1, old);
});

test('UI renders stored message.text once and transcript export uses the same assistant message', async () => {
  const app = await fs.readFile(new URL('./public/app.js', import.meta.url), 'utf8');
  assert.equal((app.match(/node\('div', message\.text\)/g) ?? []).length, 1);
  assert.doesNotMatch(app, /question\.text/);
  assert.match(app, /JSON\.stringify\(await api\(`\/api\/sessions\/\$\{sessionId\}\/diagnostics`\)/);
  const browser = await fs.readFile(new URL('../engine2-light-human-facilitation-readiness-20261030/browser.mjs', import.meta.url), 'utf8');
  assert.match(browser, /assistant: source\.messages\.find\(m => m\.id === original\.assistantMessageId\)\?\.text/);
});

test('prompt separates the short reaction and question without adding a generation stage', async () => {
  assert.equal(FACILITATOR_VERSION_V3, 'engine2-light-facilitator-prompt-3-matrix-2');
  assert.match(facilitatorInstructionsV3, /Nie powtarzaj pytania w reply/);
  assert.match(facilitatorInstructionsV3, /question\.text jako dokładny, niepusty tekst/);
  assert.match(facilitatorInstructionsV3, /Nie oceniaj gotowości do Action Planu ani raportu/);
  const source = await fs.readFile(new URL('./engine.mjs', import.meta.url), 'utf8');
  assert.deepEqual([...source.matchAll(/generate\('(classifier|facilitator)'/g)].map(m => m[1]), ['classifier', 'facilitator']);
});
