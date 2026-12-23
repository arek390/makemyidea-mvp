import type { Event, Session } from './model.ts'
import { interactionView } from './controllerContext.ts'
import { projectAtomicDiagnostics } from './atomicDiagnostics.ts'
import { projectAcceptedResults } from './acceptedResultsProjection.ts'

/** Read-only presentation. No generated questions or semantic state transitions. */
export function projectLpmDev(s: Session, events: Event[]) {
  // A Controller may commit between the snapshot and event-log reads.
  const visibleEvents = events.filter(e => e.sequence <= s.matrix.lastEventSequence)
  const acceptedHistory = projectAcceptedResults(s, visibleEvents)
  const interactions = interactionView(s).map(q => {
    const thread = q.data.thread && 'id' in q.data.thread ? s.matrix.threads[q.data.thread.id] : null
    const status = acceptedHistory.questions.find(question => question.id === q.id)?.status ?? (q.answers.length ? 'answered' : ['closed', 'deferred'].includes(thread?.data.status || '') ? 'withdrawn' : 'open')
    return { ...q, answered: q.answers.length > 0, threadStatus: thread?.data.status ?? null, status }
  })
  const runs = Object.values(s.controllerRuns || {}).sort((a, b) => a.startedRevision - b.startedRevision).map(run => ({
    id: run.id, rootStepId: run.rootStepId, resumeOf: run.resumeOf, status: run.status,
    error: run.error, failureClass: run.failureClass, deadlineAt: run.deadlineAt,
    canResume: run.status === 'needs_recovery' || (run.status === 'running' && run.deadlineAt <= Date.now()) || (run.status === 'superseded' && !!s.steps[run.rootStepId]?.relationBlockers.length),
    attempts: run.attempts.map(a => {
      const changes = visibleEvents.filter(e => e.type === 'committed' && e.controllerRun?.id === run.id && e.controllerRun.attempts.at(-1)?.number === a.number && e.controllerRun.attempts.at(-1)?.result)
        .flatMap(e => e.type === 'committed' ? e.changes : [])
      return { number: a.number, requestedModel: a.model, actualModel: a.result?.actualModel ?? null,
        elapsedMs: a.result?.elapsedMs ?? null, costUsd: a.result?.costUsd ?? null, reservationUsd: a.reservationUsd,
        finishReason: a.result?.finishReason ?? null, usage: a.result?.usage ?? null,
        error: a.result?.error ?? null, failureClass: a.result?.failureClass ?? null,
        strategy: a.proposedStrategy, strategyApplied: a.strategyApplied, proposed: a.proposed, accepted: a.accepted,
        technicalErrors: a.technicalErrors, operations: a.receipt?.operations ?? [],
        questionsApplied: changes.filter(c => c.kind === 'interaction' && 'kind' in c.value.data && c.value.data.kind === 'question').length,
        changes: changes.filter(c => c.kind === 'thread' || c.kind === 'planItem').map(c => ({ kind: c.kind, value: c.value })),
      }
    }),
  }))
  return { engineVersion: s.engineVersion, matrix: s.matrix, atomicDiagnostics: projectAtomicDiagnostics(s), acceptedHistory,
    sources: Object.values(s.sources).sort((a, b) => a.sequence - b.sequence), interactions, runs,
    questionsTotal: interactions.filter(q => q.data.kind === 'question').length,
    questionsUnanswered: interactions.filter(q => q.data.kind === 'question' && !q.answered && !['closed', 'deferred'].includes(q.threadStatus || '')).length,
  }
}
export type LpmDevView = ReturnType<typeof projectLpmDev>
