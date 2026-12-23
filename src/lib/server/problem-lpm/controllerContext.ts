import type { Event, Session, Source } from './model.ts'
import type { ControllerRun } from './controllerTypes.ts'
import { buildControllerCorrection } from './controllerCorrection.ts'
import { demand, hash } from './primitives.ts'
import { controllerContract, resolveControllerVersions } from './controllerVersions.ts'
import { SEMANTIC_CONTRACT_VERSION } from './semanticDecision.ts'
import { buildSemanticCorrection } from './semanticControllerCorrection.ts'
import { rootSemanticAttempts } from './semanticControllerLedger.ts'
import { projectAcceptedResults } from './acceptedResultsProjection.ts'

export function interactionView(s: Session) {
  return Object.values(s.interactions).sort((a, b) => a.eventSequence - b.eventSequence || a.id.localeCompare(b.id)).map(interaction => ({
    ...interaction,
    answers: Object.values(s.sources).filter(source => source.replyToInteractionId === interaction.id),
  }))
}
export function buildControllerContext(s: Session, run: ControllerRun, maxBytes = 64_000, events?: Event[]) {
  const versions = resolveControllerVersions(run), contract = controllerContract(versions)
  const semantic = versions.contractVersion === SEMANTIC_CONTRACT_VERSION
  const acceptedHistory = semantic ? projectAcceptedResults(s, events || []) : undefined
  // The running Controller always supplies its owner-authorized log, including
  // an empty log. Omission remains available only to isolated packet fixtures;
  // recorded accepted results still demand their original presentation events.
  if (semantic) demand(acceptedHistory!.issues.length === 0 && (events === undefined || acceptedHistory!.coverage.completeEventLog), 'ACCEPTED_RESULT_HISTORY_UNAVAILABLE')
  const originals = Object.values(s.sources).sort((a, b) => a.sequence - b.sequence)
  const latest = originals.at(-1) || null
  const interactions = semantic ? acceptedHistory!.questions : interactionView(s)
  const needed = new Set<string>([...originals.slice(-8).map(x => x.id), ...interactions.flatMap(q => q.answers.map(a => a.id))])
  function sourcesIn(value: unknown) {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) { value.forEach(sourcesIn); return }
    const o = value as Record<string, unknown>
    if (typeof o.sourceId === 'string') needed.add(o.sourceId)
    Object.values(o).forEach(sourcesIn)
  }
  sourcesIn(s.matrix)
  sourcesIn(acceptedHistory)
  const correction = semantic ? buildSemanticCorrection(s, run) : buildControllerCorrection(s, run)
  sourcesIn(correction)
  if (semantic) for (const attempt of rootSemanticAttempts(s, run)) {
    // Literal sources used by rejected proposals are still needed for recovery,
    // even when they have never reached the matrix and are older than eight messages.
    let original: unknown
    try { original = JSON.parse(attempt.result?.content || '') } catch { continue }
    sourcesIn(original)
  }
  const previousRun = Object.values(s.controllerRuns || {}).filter(r => r.id !== run.id).sort((a, b) => a.startedRevision - b.startedRevision).at(-1)
  const packet = {
    contractVersion: versions.contractVersion, promptVersion: versions.promptVersion,
    matrix: s.matrix, ...(semantic ? { acceptedHistory } : {}), interactions: interactions.map(q => ({ ...q, answers: q.answers.map(a => a.id) })),
    latestMessage: latest, repliedTo: latest?.replyToInteractionId ? s.interactions[latest.replyToInteractionId] : null,
    sources: Object.fromEntries(originals.filter(x => needed.has(x.id)).map(x => [x.id, x])) as Record<string, Source>,
    manifest: { completeMatrix: true, completeInteractionHistory: true, ...(semantic ? { acceptedHistory: acceptedHistory!.coverage } : {}), omittedSourceIds: originals.filter(x => !needed.has(x.id)).map(x => x.id) },
    previousStrategy: s.matrix.strategy, questionsAlreadyDeliveredThisStep: s.steps[run.rootStepId]?.questionCount || 0,
    previousResult: previousRun ? { runId: previousRun.id, status: previousRun.status, error: previousRun.error,
      attempts: previousRun.attempts.map(a => ({ proposed: a.proposed, accepted: a.accepted, receipt: a.receipt })) } : null,
    correction,
  }
  const content = JSON.stringify(packet)
  // No silent truncation of outcomes/evidence or incomplete readiness coverage.
  demand(Buffer.byteLength(content, 'utf8') <= maxBytes, 'CONTEXT_LIMIT')
  return { packet, hash: hash(packet), messages: [{ role: 'system' as const, content: contract.prompt }, { role: 'user' as const, content }] }
}
