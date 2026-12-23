import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { SOURCE, ROOT, REPO, EXPECTED, readJson, freshJson, digest } from './config.mjs';
import { buildClassifierRequest } from '../../src/engine2-light/classifier.mjs';
import { applyClassification, memoryDiagnostics } from '../../src/engine2-light/memory.mjs';
import { buildFacilitatorRequest } from '../engine2-light-phase2b/facilitator.mjs';
import { emptyProblems } from '../engine2-light-phase2b/problems.mjs';
import { bodyFor, costFor } from '../engine2-light-phase2b/transport.mjs';
import { replayClassifier, replayProblems, projection } from './admission.mjs';
import { cases } from '../engine2-light-phase1e/config.mjs';
import { scenarios } from '../engine2-light-memory/scenarios.mjs';

export async function buildFixtures() {
  const single = async dir => { const files = (await fs.readdir(path.join(REPO, SOURCE, dir))).filter(f => f.endsWith('.json'));
    assert.equal(files.length, 1, 'Ambiguous reference session/ledger'); return `${SOURCE}/${dir}/${files[0]}`; };
  const sessionPath = await single('sessions'), ledgerPath = await single('control');
  const final = await readJson(path.join(REPO, sessionPath)), ledger = await readJson(path.join(REPO, ledgerPath));
  const config = await readJson(path.join(REPO, SOURCE, 'configuration.json'));
  assert.equal(final.messages.filter(m => m.role === 'user').length, 7);
  assert.equal(final.messages.filter(m => m.role === 'assistant').length, 7);
  assert.equal(ledger.calls.length, 14);
  let state = { ...structuredClone(final), messages: [], records: [], changes: [], tensions: [], classifications: {}, messageKeys: {},
    phase2b: { ...structuredClone(final.phase2b), turns: [], problems: emptyProblems() } };
  const checkpoints = [];
  const totals = { usd: 0, classifierUsd: 0, facilitatorUsd: 0, inputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
  for (const [i, turn] of final.phase2b.turns.entries()) {
    const message = final.messages.find(m => m.id === turn.messageId);
    assert.ok(message.createdAt.startsWith('2026-10-12'));
    state.messages = structuredClone(final.messages.filter(m => m.seq <= message.seq));
    state.messageKeys = Object.fromEntries(Object.entries(final.messageKeys).filter(([, v]) => state.messages.some(m => m.id === v.messageId)));
    for (const role of ['classifier', 'facilitator']) {
      const call = ledger.calls.find(c => c.turnId === turn.id && c.role === role);
      assert.equal(call.order, i * 2 + (role === 'classifier' ? 1 : 2));
      assert.equal(call.status, 'completed'); assert.equal(call.actualModel, 'gpt-6-astra');
      assert.deepEqual(call.body, bodyFor(call.request, role, config));
      assert.equal(call.body.reasoning.effort, 'medium'); assert.equal(call.body.max_output_tokens, 6000);
      assert.deepEqual(call.billed, costFor(call.usage, 'gpt-6-astra'));
      totals.usd += call.billed.usd; totals[`${role}Usd`] += call.billed.usd;
      for (const k of ['inputTokens', 'outputTokens', 'reasoningTokens']) totals[k] += call.billed[k];
      const before = structuredClone(state);
      const attempt = final.classifications[message.id];
      const regenerated = role === 'classifier' ? buildClassifierRequest(before, message)
        : buildFacilitatorRequest({ ...before, memoryDiagnostics: memoryDiagnostics(before) }, message, attempt);
      assert.deepEqual(regenerated, call.request, `Exact request mismatch ${role}/${i + 1}`);
      let admission;
      if (role === 'classifier') {
        assert.equal(attempt.raw, call.raw); assert.deepEqual(attempt.request, call.request);
        const ids = [...final.records.filter(r => r.sourceMessageId === message.id), ...final.tensions.filter(r => r.sourceMessageId === message.id)].map(r => r.id);
        const at = final.changes.find(c => c.sourceMessageId === message.id)?.at ?? final.tensions.find(r => r.sourceMessageId === message.id)?.createdAt ?? attempt.finishedAt;
        const applied = applyClassification(state, message, call.raw, { now: at, id: () => { assert.ok(ids.length); return ids.shift(); } });
        assert.equal(ids.length, 0); assert.deepEqual(applied.diagnostics, attempt.diagnostics); assert.equal(applied.status, attempt.status);
        state = applied.state; state.classifications[message.id] = structuredClone(attempt);
        admission = { diagnostics: applied.diagnostics, status: applied.status };
        replayClassifier(before, message, call.raw, state, admission.diagnostics, admission.status);
      } else {
        admission = structuredClone(final.phase2b.problems.admissions[turn.id]); assert.equal(admission.raw, call.raw);
        for (const change of admission.applied) {
          const old = state.phase2b.problems.items.findIndex(p => p.id === change.id);
          if (old < 0) state.phase2b.problems.items.push(structuredClone(change.after));
          else state.phase2b.problems.items[old] = structuredClone(change.after);
          state.phase2b.problems.history.push(structuredClone(change));
        }
        state.phase2b.problems.admissions[turn.id] = admission;
        replayProblems(before, turn.id, message.id, call.raw, admission, state.phase2b.problems);
        assert.equal(admission.reply, final.messages.find(m => m.seq === message.seq + 1).text);
      }
      checkpoints.push({ id: `vclamp-${role}-${i + 1}`, suite: 'paired', role, turn: i + 1, turnId: turn.id, message,
        source: { sessionPath, ledgerPath, callId: call.id, order: call.order }, request: call.request,
        requestHash: digest(call.request), historicalBody: call.body, before, baseline: { raw: call.raw, after: structuredClone(state), admission, call } });
    }
    state.phase2b.turns.push(structuredClone(turn));
  }
  assert.deepEqual(projection(state), projection(final)); assert.deepEqual(state.phase2b.problems, final.phase2b.problems);
  for (const [k, v] of Object.entries(totals)) assert.ok(Math.abs(v - EXPECTED[k]) < 1e-9, k);
  const supplements = [];
  for (const c of (await cases()).filter(c => ['sensor-7', 'multi-3', 'v-clamp-1', 'budget-4'].includes(c.id))) {
    supplements.push({ id: `supplement-${c.id}`, suite: 'supplement', role: 'classifier', turnId: `supplement-${c.id}`, message: c.message,
      source: { fixture: `experiments/engine2-light-phase1e/fixtures/${c.id}.json`, position: c.fixture.position,
        reanalyzeCurrentMessage: c.fixture.reanalyzeCurrentMessage }, before: c.state,
      request: buildClassifierRequest(c.state, c.message), baseline: null });
  }
  // Existing light/stable scenario, first two exact user turns. The previous state is a labelled
  // authored reference, not a fabricated historical LLM result. No answer annotation enters prompt.
  const scenario = scenarios.find(s => s.id === 'light-stable');
  const id = `light_${digest('model-ab-light-stable')}`, createdAt = '2026-10-12T00:00:00.000Z';
  const messages = scenario.turns.slice(0, 2).map((t, i) => ({ id: `light-stable-user-${i + 1}`, seq: i + 1, role: 'user', text: t.user, sessionId: id, createdAt }));
  let base = { id, ownerId: 'ab-authored-reference', version: 'engine2-light-classifier-2', createdAt,
    messages, records: [], changes: [], tensions: [], classifications: {}, messageKeys: {} };
  const raw = JSON.stringify({ items: scenario.turns[0].annotations.add.map(a => ({ kind: 'add', category: a.column, ...a.record })), tensions: [] });
  const first = applyClassification(base, messages[0], raw, { id: () => 'light-stable-mass-limit', now: createdAt });
  base = first.state; base.classifications[messages[0].id] = { status: first.status, diagnostics: first.diagnostics, raw };
  supplements.push({ id: 'supplement-light-stable-2', suite: 'supplement', role: 'classifier', turnId: 'supplement-light-stable-2',
    source: { fixture: 'experiments/engine2-light-memory/scenarios.mjs', position: 'authored-reference-before-turn-2' }, message: messages[1], before: base,
    request: buildClassifierRequest(base, messages[1]), baseline: null });
  for (const c of supplements) c.requestHash = digest(c.request);
  const sources = {};
  for (const file of [sessionPath, ledgerPath, `${SOURCE}/configuration.json`, ...supplements.map(c => c.source.fixture)]) sources[file] = digest(await fs.readFile(path.join(REPO, file), 'utf8'));
  return { version: 'model-ab-checkpoints-1', sources, reference: { sessionPath, ledgerPath, totals }, checkpoints, supplements };
}
export async function freeze() {
  const fixture = await buildFixtures();
  await freshJson(path.join(ROOT, 'checkpoints.json'), fixture); return fixture;
}
export async function frozen({ verifyHistorical = true } = {}) {
  const data = await readJson(path.join(ROOT, 'checkpoints.json'));
  if (verifyHistorical) assert.deepEqual(data, await buildFixtures(), 'Fixture/source/request drift');
  return data;
}
