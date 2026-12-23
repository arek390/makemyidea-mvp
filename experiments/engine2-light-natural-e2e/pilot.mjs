import fs from 'node:fs/promises';
import path from 'node:path';
import { ChatEngine } from '../engine2-light-phase2b/engine.mjs';
import { readiness as legacyV2Readiness } from '../engine2-light-phase2b/problems.mjs';
import { summary } from '../engine2-light-model-ab/evaluation.mjs';
import { adapterFor } from '../engine2-light-model-ab/transport.mjs';
import { fail, freshJson, readJson, SESSION_KEY } from './config.mjs';

export function reliability(state) {
  const problems = Object.values(state.phase2b.problems.admissions);
  const classifications = Object.values(state.classifications);
  const reasons = [
    ...state.phase2b.turns.filter(t => t.error || ['failed', 'interrupted'].includes(t.status)).map(t => t.error || t.status),
    ...classifications.flatMap(a => [...(a.diagnostics?.errors ?? []), ...(a.diagnostics?.rejected ?? [])].map(e => e.code || 'MEMORY_REJECTION')),
    ...Object.values(state.phase2b.perspectives?.admissions ?? {}).flatMap(a => a.errors.map(e => e.code)),
    ...problems.flatMap(a => [...a.errors, ...a.rejected].map(e => e.code)),
  ];
  return { reliableForE2E: reasons.length === 0, reasons: [...new Set(reasons)] };
}
export class PilotEngine extends ChatEngine {
  async create(key = SESSION_KEY) {
    if (key !== SESSION_KEY) throw fail('SINGLE_SESSION_ONLY');
    return super.create(key);
  }
  async submit(id, body) {
    if (this.submitting) throw fail('TURN_IN_PROGRESS');
    this.submitting = true;
    try {
      const state = await this.state(id);
      if (!state.phase2b.turns.some(t => t.key === body.key)) {
        if (!reliability(state).reliableForE2E) throw fail('E2E_UNRELIABLE_STOP');
        if (state.phase2b.turns.length >= this.config.maxTurns) throw fail('TURN_LIMIT');
      }
      return await super.submit(id, body);
    } finally { this.submitting = false; }
  }
  async choosePerspective(id, body) {
    const state = await this.state(id);
    if (!state.phase2b.turns.some(t => t.key === body.key) && !reliability(state).reliableForE2E) throw fail('E2E_UNRELIABLE_STOP');
    return super.choosePerspective(id, body);
  }
  async patchTurn(id, turnId, patch) {
    await super.patchTurn(id, turnId, patch);
    // Observe the existing pipeline immediately after classifier admission. No second parser.
    if (['completed', 'partial', 'failed'].includes(patch.classifierStatus) && !patch.facilitatorStatus) {
      const state = await this.store.read(id);
      await freshJson(path.join(this.root, 'turns', turnId, 'classified.json'), state);
      const turn = state.phase2b.turns.find(t => t.id === turnId), attempt = state.classifications[turn.messageId];
      if (['completed', 'partial'].includes(attempt.status) && (attempt.diagnostics?.errors?.length || attempt.diagnostics?.rejected?.length))
        throw fail('CLASSIFIER_ADMISSION_REJECTED');
    }
  }
  async process(id, turn, message) {
    const dir = path.join(this.root, 'turns', turn.id);
    await fs.mkdir(dir, { recursive: true });
    await freshJson(path.join(dir, 'before.json'), await this.store.read(id));
    if (turn.kind === 'perspective_choice') await freshJson(path.join(dir, 'classified.json'), await this.store.read(id));
    try { await super.process(id, turn, message); }
    catch (e) {
      await super.patchTurn(id, turn.id, { status: 'failed', facilitatorStatus: 'skipped',
        error: e.code === 'CLASSIFIER_ADMISSION_REJECTED' ? e.code : 'STORAGE_OR_PROCESS_ERROR', finishedAt: new Date().toISOString() });
    }
    await freshJson(path.join(dir, 'after.json'), await this.store.read(id));
    await freshJson(path.join(dir, 'diagnostics.json'), await this.diagnostics(id));
  }
  async view(id) {
    const v = await super.view(id);
    return { ...v, evaluationReliability: reliability(v.session) };
  }
}
export function liveAdapter(engine, apiKey, observe = async (_operation, action) => action()) {
  return adapterFor({ apiKey, config: engine.config, saveWire: async wire => {
    const reserved = (await engine.ledger.all()).filter(c => c.status === 'reserved');
    if (reserved.length !== 1) throw fail('WIRE_CALL_AMBIGUOUS');
    await observe('wire', () => freshJson(path.join(engine.root, 'wire', `${reserved[0].id}.json`), wire));
  } });
}
export async function sessionSummary(engine, id) {
  const view = await engine.view(id), state = view.session, calls = view.calls;
  const turns = state.phase2b.turns.map(t => {
    const admission = state.phase2b.problems.admissions[t.id];
    return { id: t.id, status: t.status, error: t.error, waitMs: t.finishedAt ? Date.parse(t.finishedAt) - Date.parse(t.createdAt) : null,
      roles: Object.fromEntries(['classifier', 'facilitator'].map(role => [role, summary(calls.filter(c => c.turnId === t.id && c.role === role))])),
      rejectedProblems: admission?.rejected ?? [],
      manual: { repeatedQuestion: null, perspectiveShiftUseful: null, valueToUser: null, evidence: null } };
  });
  for (const t of turns) {
    const readSnapshot = () => readJson(path.join(engine.root, 'turns', t.id, 'after.json')).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
    const after = engine.observe ? await engine.observe('summary:turn-snapshot', readSnapshot) : await readSnapshot();
    t.problems = after?.phase2b.problems.items ?? null;
    if (after && after.phase2b.facilitatorContract !== 'v3') t.readiness = legacyV2Readiness(after.phase2b.problems);
  }
  const waits = turns.map(t => t.waitMs).filter(Number.isFinite);
  return { turns, turnCount: turns.length, usage: summary(calls), roles: view.roleTotals,
    wait: { samples: waits.length, meanMs: waits.length ? waits.reduce((a,b)=>a+b,0)/waits.length : null, maxMs: waits.length ? Math.max(...waits) : null },
    corrections: Object.values(state.classifications).reduce((s,a)=>s+(a.diagnostics?.appliedCorrections??0),0),
    rejectedMemoryChanges: Object.values(state.classifications).reduce((s,a)=>s+(a.diagnostics?.rejected?.length??0),0),
    memoryAdmissionErrors: Object.values(state.classifications).reduce((s,a)=>s+(a.diagnostics?.errors?.length??0),0),
    rejectedProblemChanges: turns.reduce((s,t)=>s+t.rejectedProblems.length,0),
    reliability: view.evaluationReliability, manual: { reviewer: null, repeatedQuestions: null, firstReadyOpportunityTurn: null,
      valueToUser: null, acceptableIssues: [], unacceptableIssues: [], solJustified: null, evidence: [] } };
}
