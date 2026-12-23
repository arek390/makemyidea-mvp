import type { Entity, Event, Session, Source } from './model.ts'
import type { AcceptedSemanticResult } from './controllerTypes.ts'
import { hash } from './primitives.ts'

export const ACCEPTED_RESULTS_PROJECTION_VERSION = 'lpm-accepted-results-1' as const
type ItemKind = AcceptedSemanticResult['orderedItems'][number]['kind']
export type HistoricalItem = { [K in ItemKind]: {
  kind: K; id: string; entityRevision: number; entityEventSequence: number; content: Entity<K>['data']; review: Entity<K>['review'] | null
} }[ItemKind]
export type AcceptedResultView = {
  resultId: string; rootStepId: string; runId: string; attempt: number; commandId: string
  presentationRevision: number; presentationEventSequence: number; rendererVersion: string
  type: 'questions' | 'directions' | 'confirmation' | 'review' | 'await_existing' | 'handoff'
  responseType: AcceptedSemanticResult['type']; orderedItems: HistoricalItem[]
  nextAction: AcceptedSemanticResult['nextAction']; strategy: Entity<'strategy'>
  delivery: { accepted: true; available_to_ui: true; rendered: 'unknown' }
}
export type ReviewView = {
  id: string; kind: 'goal' | 'claim'; targetId: string; action: 'accept' | 'change' | 'reject'
  commandId: string; eventSequence: number; revision: number; sourceId: string | null
  before: Entity<'goal'> | Entity<'claim'>; after: Entity<'goal'> | Entity<'claim'>
}
export type ConversationEntry =
  | { id: string; eventSequence: number; withinEvent: number; type: 'source'; source: Source }
  | { id: string; eventSequence: number; withinEvent: number; type: 'result'; resultId: string }
  | { id: string; eventSequence: number; withinEvent: number; type: 'review'; reviewId: string }
  | { id: string; eventSequence: number; withinEvent: number; type: 'interaction'; interaction: Entity<'interaction'>; commandId: string }
  | { id: string; eventSequence: number; withinEvent: number; type: 'plan_approval'; approval: NonNullable<Extract<Event, { type: 'committed' }>['receipt']['planApproval']>; commandId: string; revision: number }

const entityKey = (kind: string, id: string) => JSON.stringify([kind, id])
const versionKey = (kind: string, id: string, revision: number, sequence: number) => JSON.stringify([kind, id, revision, sequence])

/** The single read-only history. Exact accepted event versions, never current
 * content substituted for historical content. No schema/semantic revalidation,
 * persistence, text interpretation, inferred ordinal, API or delivery telemetry.
 */
export function projectAcceptedResults(s: Session, allEvents: Event[]) {
  const issues: { code: string; resultId: string | null; detail: string }[] = []
  const events = allEvents.filter(e => e.sessionId === s.matrix.sessionId && e.sequence <= s.matrix.lastEventSequence
    && (e.type === 'created' || e.revision <= s.matrix.matrixRevision)).sort((a, b) => a.sequence - b.sequence)
  if (allEvents.some(e => e.sessionId !== s.matrix.sessionId)) issues.push({ code: 'HISTORY_SESSION_MISMATCH', resultId: null, detail: 'Foreign events are excluded' })
  const completeEventLog = events.length === s.matrix.lastEventSequence + 1 && events.every((e, i) => e.sequence === i) && events[0]?.type === 'created'
  const versions = new Map<string, Entity>(), previous = new Map<string, Entity>()
  const results: AcceptedResultView[] = [], conversation: ConversationEntry[] = [], reviews: ReviewView[] = []
  const questionRecords = new Map<string, Entity<'interaction'>>()
  const legacyQuestionIds = new Set<string>()
  const availability: { resultId: string; rootStepId: string; accepted: boolean; available_to_ui: boolean; rendered: 'unknown'; reason: string | null }[] = []
  const seen = new Map<string, string>()
  const missingManifests = new Set<string>()
  const checkManifest = (runId: string, number: number, applied: boolean, present: boolean) => {
    const key = JSON.stringify([runId, number])
    if (applied && !present && !missingManifests.has(key)) {
      missingManifests.add(key)
      issues.push({ code: 'ACCEPTED_RESULT_MANIFEST_MISSING', resultId: null, detail: `Applied semantic attempt ${runId}/${number} has no presentation manifest` })
    }
  }
  const problem = (id: string, code: string, detail: string) => issues.push({ code, resultId: id, detail })
  for (const event of events) {
    if (event.type !== 'committed') continue
    for (const [index, change] of event.changes.entries()) {
      if (change.kind === 'source') {
        conversation.push({ id: change.value.id, eventSequence: event.sequence, withinEvent: index, type: 'source', source: structuredClone(change.value) })
        continue
      }
      const key = entityKey(change.kind, change.value.id), before = previous.get(key)
      versions.set(versionKey(change.kind, change.value.id, change.value.revision, change.value.eventSequence), change.value)
      previous.set(key, change.value)
      if (change.kind === 'interaction') {
        const interaction = change.value as Entity<'interaction'>
        if (interaction.data.kind === 'question') questionRecords.set(interaction.id, interaction)
        // Old typed-operation LPM events remain readable. Semantic presentation
        // must use its whole accepted manifest, never individual fallback cards.
        if (!event.controllerRun?.attempts.some(a => a.semantic)) {
          legacyQuestionIds.add(interaction.id)
          conversation.push({ id: interaction.id, eventSequence: event.sequence, withinEvent: index, type: 'interaction', interaction: structuredClone(interaction), commandId: event.commandId })
        }
      }
      if ((change.kind === 'goal' || change.kind === 'claim') && before && !event.controllerRun && !event.proposedBatch && !event.receipt.operations.length) {
        const after = change.value as ReviewView['after'], old = before as ReviewView['before']
        // Exact structural effects of existing Gateway review/edit_review, not
        // semantic interpretation of a user's message or an inferred decision.
        const changed = hash(old.data) !== hash(after.data)
        if (after.review === 'accepted' && (changed || old.review !== after.review) || after.review === 'rejected' && old.review !== after.review) {
          const review: ReviewView = { id: `review:${event.commandId}:${after.id}`, kind: change.kind, targetId: after.id, action: changed ? 'change' : after.review === 'accepted' ? 'accept' : 'reject', commandId: event.commandId, eventSequence: event.sequence, revision: event.revision, sourceId: event.receipt.sourceId || null, before: structuredClone(old), after: structuredClone(after) }
          reviews.push(review); conversation.push({ id: review.id, eventSequence: event.sequence, withinEvent: index, type: 'review', reviewId: review.id })
        }
      }
    }
    if (event.receipt.planApproval) conversation.push({ id: `plan:${event.commandId}`, type: 'plan_approval', eventSequence: event.sequence, withinEvent: event.changes.length, commandId: event.commandId, revision: event.revision, approval: structuredClone(event.receipt.planApproval) })
    const run = event.controllerRun
    if (!run) continue
    for (const a of run.attempts) {
      const manifest = a.semantic?.acceptedResult
      checkManifest(run.id, a.number, !!a.semantic && a.receipt?.technicalStatus === 'applied' && a.receipt.admissionProfile === 'lpm-semantic-admission-1', !!manifest)
      if (!manifest || manifest.presentationEventSequence !== event.sequence) continue
      const id = manifest.resultId
      if (seen.has(id)) { if (seen.get(id) !== hash(manifest)) problem(id, 'CONFLICTING_RESULT_MANIFEST', 'The same result identity has conflicting historical references'); continue }
      seen.set(id, hash(manifest))
      const admitted = manifest.admission === 'accepted' && manifest.presentationRevision === event.revision
        && event.receipt.technicalStatus === 'applied' && event.receipt.admissionProfile === 'lpm-semantic-admission-1'
        && a.receipt?.commandId === event.commandId && a.receipt.resultRevision === event.revision
        && hash(a.receipt) === hash(event.receipt) && event.step?.id === run.rootStepId && event.step.status === 'complete'
      const status = { resultId: id, rootStepId: run.rootStepId, accepted: admitted, available_to_ui: false, rendered: 'unknown' as const, reason: null as string | null }
      availability.push(status)
      if (!admitted || manifest.rendererVersion !== 'lpm-semantic-result-1') {
        status.reason = admitted ? 'UNSUPPORTED_RESULT_RENDERER' : 'UNCOMMITTED_RESULT_MANIFEST'; problem(id, status.reason, 'A manifest alone does not authorize presentation'); continue
      }
      const items: HistoricalItem[] = []
      for (const target of manifest.orderedItems) {
        const entity = versions.get(versionKey(target.kind, target.id, target.entityRevision, target.entityEventSequence))
        if (!entity || target.entityEventSequence > event.sequence || target.entityRevision > event.revision) { problem(id, 'HISTORICAL_RESULT_VERSION_MISSING', `Missing exact ${target.kind}/${target.id}/${target.entityRevision}/${target.entityEventSequence}`); continue }
        items.push({ ...target, content: structuredClone(entity.data), review: entity.review ?? null } as HistoricalItem)
      }
      const strategy = event.changes.find(c => c.kind === 'strategy')?.value as Entity<'strategy'> | undefined
      if (!strategy) problem(id, 'HISTORICAL_RESULT_STRATEGY_MISSING', 'Missing strategy from the accepted decision event')
      if (items.length !== manifest.orderedItems.length || !strategy) { status.reason = 'HISTORICAL_RESULT_VERSION_MISSING'; continue }
      const type = manifest.type !== 'await_user' ? manifest.type : manifest.nextAction.type === 'review_interpretations' ? 'review' : manifest.nextAction.type === 'prepare_plan' ? 'handoff' : 'await_existing'
      const result: AcceptedResultView = { resultId: id, rootStepId: run.rootStepId, runId: run.id, attempt: a.number, commandId: event.commandId,
        presentationRevision: event.revision, presentationEventSequence: event.sequence, rendererVersion: manifest.rendererVersion,
        responseType: manifest.type, type, orderedItems: items, nextAction: structuredClone(manifest.nextAction), strategy: structuredClone(strategy),
        delivery: { accepted: true, available_to_ui: true, rendered: 'unknown' } }
      status.available_to_ui = true; results.push(result)
      conversation.push({ id, type: 'result', resultId: id, eventSequence: event.sequence, withinEvent: event.changes.length })
    }
  }
  // The snapshot proves that a manifest is recorded, but cannot replace the
  // original commit/version event if the supplied log is missing it.
  for (const run of Object.values(s.controllerRuns || {})) for (const a of run.attempts) {
    const m = a.semantic?.acceptedResult
    checkManifest(run.id, a.number, !!a.semantic && a.receipt?.technicalStatus === 'applied' && a.receipt.admissionProfile === 'lpm-semantic-admission-1', !!m)
    if (!m) continue
    if (!seen.has(m.resultId)) {
      if (!availability.some(status => status.resultId === m.resultId)) {
        availability.push({ resultId: m.resultId, rootStepId: run.rootStepId, accepted: a.receipt?.technicalStatus === 'applied' && a.receipt.admissionProfile === 'lpm-semantic-admission-1', available_to_ui: false, rendered: 'unknown', reason: 'ACCEPTED_RESULT_EVENT_MISSING' })
        problem(m.resultId, 'ACCEPTED_RESULT_EVENT_MISSING', 'Exact presentation event is required; current LPM is not a historical fallback')
      }
    } else if (seen.get(m.resultId) !== hash(m)) problem(m.resultId, 'CONFLICTING_RESULT_MANIFEST', 'Stored manifest conflicts with its original event')
  }
  const sources = Object.values(s.sources).sort((a, b) => a.sequence - b.sequence || a.id.localeCompare(b.id))
  conversation.sort((a, b) => a.eventSequence - b.eventSequence || a.withinEvent - b.withinEvent || a.id.localeCompare(b.id))
  const questionOrder = new Map<string, number>()
  const resultIndex = new Map(results.map(result => [result.resultId, result]))
  for (const entry of conversation) {
    const ids = entry.type === 'result' ? resultIndex.get(entry.resultId)!.orderedItems.filter(i => i.kind === 'interaction').map(i => i.id) : entry.type === 'interaction' ? [entry.interaction.id] : []
    for (const id of ids) if (!questionOrder.has(id)) questionOrder.set(id, questionOrder.size)
  }
  const admittedQuestionIds = new Set([...legacyQuestionIds, ...results.flatMap(r => r.orderedItems.filter(i => i.kind === 'interaction').map(i => i.id))])
  const questions = [...questionRecords.values()].filter(q => admittedQuestionIds.has(q.id)).map(q => {
    const answers = sources.filter(source => source.replyToInteractionId === q.id)
    const threadId = q.data.thread && 'id' in q.data.thread ? q.data.thread.id : null
    const threadStatus = threadId ? s.matrix.threads[threadId]?.data.status ?? null : null
    const status = answers.length ? 'answered' as const : ['closed', 'deferred'].includes(threadStatus || '') ? 'withdrawn' as const : 'open' as const
    const statusHistory: { eventSequence: number; revision: number; status: 'open' | 'answered' | 'withdrawn' }[] = [{ eventSequence: q.eventSequence, revision: q.revision, status: 'open' }]
    for (const e of events) {
      if (e.type !== 'committed' || e.sequence <= q.eventSequence) continue
      let next = statusHistory.at(-1)!.status
      if (e.changes.some(c => c.kind === 'source' && c.value.replyToInteractionId === q.id)) next = 'answered'
      else if (next !== 'answered') {
        const change = e.changes.find(c => c.kind === 'thread' && c.value.id === threadId)
        if (change?.kind === 'thread') next = ['closed', 'deferred'].includes((change.value as Entity<'thread'>).data.status) ? 'withdrawn' : 'open'
      }
      if (next !== statusHistory.at(-1)!.status) statusHistory.push({ eventSequence: e.sequence, revision: e.revision, status: next })
    }
    return { ...structuredClone(q), answers: structuredClone(answers), status, answered: answers.length > 0, threadStatus, statusHistory }
  }).sort((a, b) => (questionOrder.get(a.id) ?? Infinity) - (questionOrder.get(b.id) ?? Infinity) || a.id.localeCompare(b.id))
  const pendingReview: { kind: 'goal' | 'claim'; entity: Entity<'goal'> | Entity<'claim'>; presentedIn: string | null }[] = []
  const currentReviews = [...(s.matrix.goal ? [{ kind: 'goal' as const, entity: s.matrix.goal }] : []), ...Object.values(s.matrix.claims).map(entity => ({ kind: 'claim' as const, entity }))].filter(item => item.entity.review === 'pending')
  // Existing workflow controls have a shared order too. Explicit latest review
  // presentations come first in their exact order; other pending LPM cards are
  // available tasks, never fabricated accepted presentation results.
  for (const result of [...results].reverse()) for (const item of result.orderedItems) {
    const task = currentReviews.find(task => task.kind === item.kind && task.entity.id === item.id && task.entity.revision === item.entityRevision)
    if (task && !pendingReview.some(t => t.entity.id === task.entity.id && t.kind === task.kind)) pendingReview.push({ ...structuredClone(task), presentedIn: result.resultId })
  }
  for (const task of currentReviews) if (!pendingReview.some(t => t.entity.id === task.entity.id && t.kind === task.kind)) pendingReview.push({ ...structuredClone(task), presentedIn: null })
  return { version: ACCEPTED_RESULTS_PROJECTION_VERSION, matrixRevision: s.matrix.matrixRevision, lastEventSequence: s.matrix.lastEventSequence,
    coverage: { completeEventLog, historyTruncated: false, omittedResultIds: [] as string[] }, results, conversation, questions, reviews, pendingReview, availability, issues }
}
export type AcceptedResultsProjection = ReturnType<typeof projectAcceptedResults>
