import path from 'node:path';
import { summary } from '../engine2-light-model-ab/evaluation.mjs';
import { adapterFor } from '../engine2-light-model-ab/transport.mjs';
import { fail, freshJson, readJson } from './config.mjs';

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
  }
  const waits = turns.map(t => t.waitMs).filter(Number.isFinite);
  return { turns, turnCount: turns.length, counters: view.counters,
    knownUsd: view.totals.knownUsd, reservedUnknownUsd: view.totals.reservedUnknownUsd,
    usage: summary(calls), roles: view.roleTotals,
    wait: { samples: waits.length, meanMs: waits.length ? waits.reduce((a,b)=>a+b,0)/waits.length : null, maxMs: waits.length ? Math.max(...waits) : null },
    corrections: Object.values(state.classifications).reduce((s,a)=>s+(a.diagnostics?.appliedCorrections??0),0),
    rejectedMemoryChanges: Object.values(state.classifications).reduce((s,a)=>s+(a.diagnostics?.rejected?.length??0),0),
    memoryAdmissionErrors: Object.values(state.classifications).reduce((s,a)=>s+(a.diagnostics?.errors?.length??0),0),
    rejectedProblemChanges: turns.reduce((s,t)=>s+t.rejectedProblems.length,0),
    reliability: view.evaluationReliability, manual: { reviewer: null, repeatedQuestions: null, firstReadyOpportunityTurn: null,
      valueToUser: null, acceptableIssues: [], unacceptableIssues: [], solJustified: null, evidence: [] } };
}
