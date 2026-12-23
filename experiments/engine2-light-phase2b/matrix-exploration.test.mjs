import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { validate } from '../../src/engine2-light/contract.mjs';
import { ChatEngine } from './engine.mjs';
import { facilitatorInstructionsV3, buildFacilitatorRequest } from './facilitator.mjs';
import { facilitatorSchemaV3, perspectiveSchema, emptyPerspectives } from './perspectives.mjs';
import { changeSchemasV3, emptyProblems, admitProblems } from './problems.mjs';
import { bodyFor, CallLedger } from './transport.mjs';
import { configuration } from './config.mjs';

// Technical contracts and projections only. No submit/process/provider/replay is executed.
globalThis.fetch = () => { throw new Error('NETWORK_FORBIDDEN_IN_TECHNICAL_CHECKS'); };
const state = () => ({ messages: [{ id: 'u1', role: 'user', text: 'Potrzebuję dokładniejszego pomiaru.', seq: 1 }],
  records: [{ id: 'r1', status: 'active', category: 'shouldBe', text: 'Wiarygodny pomiar', context: 'Cel użytkownika' }],
  tensions: [], changes: [], classifications: {}, memoryDiagnostics: { current: true },
  phase2b: { facilitatorContract: 'v3', problems: emptyProblems(), perspectives: emptyPerspectives(), turns: [] } });

test('v3 memory admission stores problems and open issues without readiness', () => {
  const s = state(), operation = { op: 'add', kind: 'problem', description: 'Niewiarygodny pomiar',
    sourceMessageIds: ['u1'], missing: ['Kryterium dokładności'], rationale: 'Problem wskazany przez użytkownika.' };
  assert.deepEqual(validate(operation, changeSchemasV3.add), []);
  assert(validate({ ...operation, readiness: 'ready' }, changeSchemasV3.add).length);
  const receipt = admitProblems(s, 't1', 'u1', JSON.stringify({ reply: 'Jaka dokładność jest potrzebna?',
    changes: [operation], question: null }));
  assert.equal(receipt.applied.length, 1);
  assert.equal(s.phase2b.problems.items[0].readiness, undefined);
  assert.deepEqual(s.phase2b.problems.items[0].sourceMessageIds, ['u1']);
});

test('v3 view never aggregates current or historical readiness', async () => {
  const s = state();
  s.phase2b.problems.items.push({ id: 'old', readiness: 'ready' });
  s.phase2b.readiness = { assessments: { old: { status: 'completed', decision: 'ready' } } };
  const engine = Object.create(ChatEngine.prototype);
  engine.state = async () => s;
  engine.ledger = { all: async () => [] };
  const view = await engine.view('synthetic-state');
  assert.equal(Object.hasOwn(view, 'problemReadiness'), false);
  assert.equal(Object.hasOwn(view, 'conversationReady'), false);
  assert.equal(view.session.phase2b.readiness.assessments.old.decision, 'ready');
});

test('facilitator receives full history and the accepted matrix, with unchanged perspective evidence', () => {
  const s = state(), request = buildFacilitatorRequest(s, s.messages[0], { status: 'completed', diagnostics: {} });
  const input = JSON.parse(request.messages[1].content);
  assert.deepEqual(input.history, s.messages);
  assert.deepEqual(input.activeMatrix.shouldBe, s.records);
  assert.equal(input.currentMessageId, 'u1');
  assert.equal(input.perspectives.activeId, null);
  assert(perspectiveSchema.properties.alternative.anyOf[0].properties.userDirectionQuote);
  assert.deepEqual(request.response_format.json_schema.schema, facilitatorSchemaV3);
});

test('retired readiness requests are rejected by the normal facilitator transport', () => {
  const s = state(), config = configuration({ LIGHT_FACILITATOR_CONTRACT: 'v3' });
  const request = buildFacilitatorRequest(s, s.messages[0], { status: 'completed', diagnostics: {} });
  const body = bodyFor(request, 'facilitator', config);
  assert.equal(body.model, config.models.facilitator);
  assert.throws(() => bodyFor({ ...request, version: 'light-readiness-1' }, 'facilitator', config), /CONTRACT_MISMATCH/);
});

test('one facilitator reservation per turn, with no third-operation bypass', async () => {
  const s = state(), config = configuration({ LIGHT_FACILITATOR_CONTRACT: 'v3' });
  const request = buildFacilitatorRequest(s, s.messages[0], { status: 'completed', diagnostics: {} });
  const store = { value: null, async transact(id, change) {
    const result = change(structuredClone(this.value)); this.value = result.state; return structuredClone(result.value);
  } };
  const ledger = new CallLedger(store, config);
  await ledger.reserve({ sessionId: 's', turnId: 't', role: 'facilitator', request });
  await assert.rejects(ledger.reserve({ sessionId: 's', turnId: 't', role: 'facilitator', request }), /CALL_ALREADY_CLAIMED/);
  assert.equal(store.value.calls.length, 1);
  assert.equal(store.value.calls[0].operation, undefined);
});

test('v3 prompt targets distinct matrix evidence and user-controlled exploration', () => {
  assert.match(facilitatorInstructionsV3, /notWorking.*shouldBe/);
  assert.match(facilitatorInstructionsV3, /Nie zadawaj ponownie pytań/);
  assert.match(facilitatorInstructionsV3, /parafraz istniejących informacji/);
  assert.match(facilitatorInstructionsV3, /także dotąd niewymienionych/);
  assert.match(facilitatorInstructionsV3, /Użytkownik decyduje, kiedy zakończyć eksplorację/);
  assert.match(facilitatorInstructionsV3, /Nie oceniaj gotowości do Action Planu ani raportu/);
  assert.doesNotMatch(facilitatorInstructionsV3, /niezależna ocena|osobna, krótka operacja|conversationReady|zapisz ready/);
});

test('runtime has only classifier/facilitator generation and the UI has no readiness controls', async () => {
  const engine = await fs.readFile(new URL('./engine.mjs', import.meta.url), 'utf8');
  assert.deepEqual([...engine.matchAll(/generate\('(classifier|facilitator)'/g)].map(m => m[1]), ['classifier', 'facilitator']);
  assert.doesNotMatch(engine, /assessReadiness|finishReadiness|restoreReadiness|pendingReadiness|readinessStatus/);
  const app = await fs.readFile(new URL('./public/app.js', import.meta.url), 'utf8');
  const html = await fs.readFile(new URL('./public/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /readiness|problemReadiness|conversationReady|ready-note/);
  assert.doesNotMatch(html, /conversation-status|problem-counts|ready-note|action-plan/);
});
