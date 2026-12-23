import fs from 'node:fs/promises';
import path from 'node:path';
import { sessionSummary } from '../engine2-light-natural-e2e/pilot.mjs';
import { matrix } from '../engine2-light-phase2b/facilitator.mjs';
import { readiness } from '../engine2-light-phase2b/problems.mjs';
import { readJson, freshJson } from './config.mjs';
import { questions, normalize } from './tester.mjs';

export async function writeReport(engine, id, stop, replayResult) {
  const summary = await sessionSummary(engine, id), exported = await engine.diagnostics(id), rows = [];
  for (const [index, turn] of exported.session.phase2b.turns.entries()) {
    const dir = path.join(engine.root, 'turns', turn.id);
    const after = await readJson(path.join(dir, 'after.json')).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
    const tester = await readJson(path.join(engine.root, 'tester', `${String(index + 1).padStart(3, '0')}.json`));
    const attempt = after?.classifications[turn.messageId], receipt = after?.phase2b.problems.admissions[turn.id];
    rows.push({ number: index + 1, turn, tester, user: turn.text, reply: receipt?.reply ?? null,
      matrix: after ? matrix(after) : null, pending: after?.records.filter(r => r.status === 'needs_clarification') ?? null,
      records: after?.records ?? null, problems: after?.phase2b.problems.items ?? null,
      readiness: after ? readiness(after.phase2b.problems) : null,
      classifier: { raw: attempt?.raw ?? null, diagnostics: attempt?.diagnostics ?? null,
        applied: after?.changes.filter(c => c.sourceMessageId === turn.messageId) ?? [] },
      facilitator: receipt ?? null, calls: exported.calls.filter(c => c.turnId === turn.id),
      elapsedMs: turn.finishedAt ? Date.parse(turn.finishedAt) - Date.parse(turn.createdAt) : null });
  }
  const seen = new Map(), repetitions = [];
  for (const [index, row] of rows.entries()) {
    const detected = questions(row.reply ?? '');
    row.facilitatorObservation = { replyPresent: row.reply !== null, explicitQuestionDetected: detected.length > 0,
      detectedQuestionCount: detected.length, questions: detected, quality: 'requires_review' };
    // A row's tester field describes its incoming user message; this separate field
    // describes the response to THIS row's Mini reply, including a final stop.
    row.testerContinuation = rows[index + 1]?.tester.decision ?? stop.decision ?? { action: 'stop', reason: stop.reason };
  }
  for (const row of rows) for (const q of questions(row.reply ?? '')) {
    const key = normalize(q);
    if (seen.has(key)) repetitions.push({ turn: row.number, firstTurn: seen.get(key), question: q });
    else seen.set(key, row.number);
  }
  const report = { version: 'natural-auto-report-2', mode: engine.config.mode, stop, replay: replayResult,
    summary, rows, history: exported.session.messages,
    measured: { totals: exported.totals, roleTotals: exported.roleTotals, exactQuestionRepetitions: repetitions,
      exactRepeatedQuestionCount: repetitions.length, correctionCount: summary.corrections,
      turnsWithoutDetectedQuestion: rows.filter(r => r.reply !== null && !r.facilitatorObservation.explicitQuestionDetected).map(r => r.number),
      queuedFactContinuations: rows.filter(r => r.testerContinuation.reason === 'QUEUED_GUIDE_FACT').map(r => ({ afterTurn: r.number,
        factIds: r.testerContinuation.factIds, queue: r.testerContinuation.queue })),
      firstModelReadyTurn: rows.find(r => r.readiness?.conversationReady)?.number ?? null,
      knownUsdIsFinal: exported.totals.reservedUnknownUsd === 0 && summary.usage.unknownCostCalls === 0 },
    qualitative: { status: 'requires_review', reviewer: null, firstSufficientFactsTurn: null,
      questionQuality: null, memoryCompleteness: null, solJustified: null, evidence: [],
      instructions: 'Assess all rows against user facts. First model ready is not proof of planning sufficiency. Exact repetitions exclude paraphrases. Attribute Luna memory errors separately from Mini facilitation. No automatic Sol escalation.' } };
  await freshJson(path.join(engine.root, 'summary.json'), summary);
  await freshJson(path.join(engine.root, 'export.json'), exported);
  await freshJson(path.join(engine.root, 'report.json'), report);
  const lines = ['# Autonomous Natural E2E', '', `Mode: ${report.mode}. Stop: ${stop.reason}.`,
    `Turns: ${summary.turnCount}; calls: ${summary.usage.calls}; blocked: ${summary.usage.blockedCalls}.`,
    `Usage cost: ${summary.usage.usd} USD; unresolved reservation: ${exported.totals.reservedUnknownUsd} USD.`,
    'Mock cost is simulated, not a live measurement. Unresolved usage means the reported known cost is not final.',
    `Input/output/reasoning tokens: ${summary.usage.inputTokens}/${summary.usage.outputTokens}/${summary.usage.reasoningTokens}.`,
    `Corrections: ${summary.corrections}; exact repeated questions: ${repetitions.length}.`,
    `Turns without a detected explicit question: ${report.measured.turnsWithoutDetectedQuestion.join(', ') || 'none'}; queued fact continuations: ${report.measured.queuedFactContinuations.length}.`,
    'Question detection is not a quality score. A queued fact is tester-provided context, not evidence that Mini asked a useful question.',
    `First model-declared ready: ${report.measured.firstModelReadyTurn ?? 'none'}.`,
    'First sufficient planning opportunity: REQUIRES REVIEW. Sol recommendation: REQUIRES REVIEW; no automatic model change.',
    'Human scores remain empty. Full raw, matrices, pending, operations, rejection codes, usage and tester routing evidence are in report.json and turns/.', '',
    ...rows.flatMap(r => [`## Turn ${r.number}`, '', `User: ${r.user}`, '', `Assistant: ${r.reply ?? '(no reply)'}`, '',
      `Tester: ${r.tester.decision.reason}; facts: ${r.tester.decision.factIds.join(', ') || 'none'}.`,
      `Mini question detection: ${JSON.stringify(r.facilitatorObservation)}. Next tester action: ${r.testerContinuation.action}/${r.testerContinuation.reason}.`,
      `Status: ${r.turn.status}; error: ${r.turn.error ?? 'none'}; time: ${r.elapsedMs} ms.`,
      `Readiness: ${JSON.stringify(r.readiness)}. Rationale: ${JSON.stringify(r.problems?.map(p => p.rationale))}.`, '']),
    '## Review to complete', '', 'Reviewer: __; first sufficient planning turn + evidence: __; semantic repetitions: __; missing/lost facts: __; Sol justified + role + evidence: __.'];
  await fs.writeFile(path.join(engine.root, 'report.md'), lines.join('\n') + '\n', { flag: 'wx', mode: 0o600 });
  return report;
}
