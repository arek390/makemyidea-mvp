import type { EntityKind, Event, Receipt, Session, Step } from './model.ts'
import type { Attempt, ControllerRun, SemanticAttempt, AcceptedSemanticResult } from './controllerTypes.ts'
import type { Commit } from './repository.ts'
import { compileSemanticDecision, prepareSemanticCompilation, SemanticCompilationError, type CompiledBinding, type CompiledSemanticDecision, type SlotAlias } from './semanticCompiler.ts'
import { parseSemanticDecision, SemanticContractError, SEMANTIC_CONTRACT_VERSION, type SemanticDecision } from './semanticDecision.ts'
import { reduceCompiledSemanticDecision } from './semanticAdmission.ts'
import { lookup, validateEvidence, validatePlanItem } from './integrity.ts'
import { demand, IntegrityError, stableId } from './primitives.ts'
import { applyCommitted } from './reducer.ts'
import { recordAtomicAttempt } from './atomicDiagnostics.ts'

const kinds = { goal: 'goal', claim: 'claims', thread: 'threads', relation: 'relations', planItem: 'planItems' } as const
export function rootSemanticAttempts(s: Session, run: ControllerRun) {
  return Object.values(s.controllerRuns || {}).filter(r => r.rootStepId === run.rootStepId).sort((a, b) => a.startedRevision - b.startedRevision).flatMap(r => r.attempts).filter(a => a.semantic)
}
export function pendingUnderstandingBindings(s: Session, run: ControllerRun): CompiledBinding[] {
  const bindings = new Map<string, CompiledBinding>()
  for (const a of rootSemanticAttempts(s, run)) for (const b of a.semantic!.bindings) if (Object.hasOwn(kinds, b.kind) && !s.steps[run.rootStepId]?.applied[b.opId]) bindings.set(b.opId, b)
  return [...bindings.values()]
}
export function semanticAliases(s: Session, run: ControllerRun): SlotAlias[] {
  const map = new Map<string, SlotAlias>()
  for (const attempt of rootSemanticAttempts(s, run)) for (const b of attempt.semantic!.bindings) if ('new' in b.subject) map.set(JSON.stringify([b.kind, b.subject.new]), { kind: b.kind, name: b.subject.new, slot: b.slot })
  return [...map.values()]
}
export function reservedSemanticAttempt(s: Session, run: ControllerRun): SemanticAttempt {
  return { lifecycle: ['reserved'], state: 'reserved', compilation: prepareSemanticCompilation(s, run.rootStepId, semanticAliases(s, run)), bindings: [], dependencyGraph: [], graphComplete: false, errors: [], slots: [] }
}
function emptyStep(id: string): Step { return { id, applied: {}, requiredInteractions: [], deliveredInteractions: [], pending: [], questionCount: 0, relationBlockers: [], status: 'needs_recovery' } }
function unparsedIdentities(raw: unknown, s: Session, run: ControllerRun, aliases: SlotAlias[], relationsOnly: boolean): CompiledBinding[] {
  // Read only explicit syntactic identities for pending/scope metadata. Never
  // materialize contents, infer producers/dependencies, or admit these records.
  const data = raw as { understanding?: Record<string, unknown>; response?: { type?: string; questions?: unknown } } | null
  const identities: CompiledBinding[] = []
  function identity(kind: EntityKind, subject: unknown, path: string) {
    if (!subject || typeof subject !== 'object' || Array.isArray(subject) || Object.keys(subject).length !== 1) return
    const value = subject as Record<string, unknown>, key = 'new' in value ? 'new' : 'id', name = value[key]
    if (typeof name !== 'string' || name.length < 1 || name.length > 128) return
    const existing = key === 'id' ? lookup(s, kind, name) : null
    if ((key === 'id' && !existing) || (kind === 'goal' && key === 'new' && s.matrix.goal)) return
    const slot = key === 'new' ? aliases.find(a => a.kind === kind && a.name === name)?.slot || JSON.stringify([kind, 'new', name]) : JSON.stringify([kind, name])
    const opId = stableId('semantic-op', SEMANTIC_CONTRACT_VERSION, s.matrix.sessionId, run.rootStepId, kind, slot)
    identities.push({ kind, subject: key === 'new' ? { new: name } : { id: name }, slot, opId, local: existing ? null : opId, entityId: existing?.id || stableId(s.matrix.sessionId, run.rootStepId, opId), semanticPath: path })
  }
  for (const [kind, field] of Object.entries(kinds) as [keyof typeof kinds, string][]) {
    if (relationsOnly && kind !== 'relation') continue
    const value = data?.understanding?.[field]
    const changes = kind === 'goal' ? value ? [value] : [] : Array.isArray(value) ? value : []
    changes.forEach((item, i) => { if (item && typeof item === 'object' && !Array.isArray(item) && item.content && typeof item.content === 'object') identity(kind, item.subject, `/understanding/${field}${kind === 'goal' ? '' : '/' + i}`) })
  }
  if (!relationsOnly && ['questions', 'directions', 'confirmation'].includes(data?.response?.type || '') && Array.isArray(data?.response?.questions)) {
    data.response.questions.forEach((item, i) => { if (item && typeof item === 'object' && !Array.isArray(item) && typeof item.text === 'string') identity('interaction', { new: item.name }, `/response/questions/${i}`) })
  }
  return identities
}
function subjects(d: SemanticDecision, kind: keyof typeof kinds) {
  return kind === 'goal' ? d.understanding.goal ? [d.understanding.goal] : [] : d.understanding[kinds[kind]]
}
function repairAliases(s: Session, run: ControllerRun, d: SemanticDecision, aliases: SlotAlias[]): SlotAlias[] {
  const previous = pendingUnderstandingBindings(s, run)
  if (!previous.length) return aliases
  const slotFor = (kind: EntityKind, name: string) => aliases.find(a => a.kind === kind && a.name === name)?.slot || JSON.stringify([kind, 'new', name])
  const oldRelations = previous.filter(b => b.kind === 'relation' && 'new' in b.subject && !d.understanding.relations.some(r => 'new' in r.subject && slotFor('relation', r.subject.new) === b.slot))
  const newRelations = d.understanding.relations.filter(r => 'new' in r.subject && !previous.some(b => b.kind === 'relation' && slotFor('relation', (r.subject as { new: string }).new) === b.slot))
  if (oldRelations.length || newRelations.length) {
    const fieldError = oldRelations.length === 1 && rootSemanticAttempts(s, run).some(a => a.semantic!.bindings.some(b => b.opId === oldRelations[0].opId && a.semantic!.errors.some(e => e.path.startsWith(b.semanticPath + '/'))))
    if (oldRelations.length === 1 && newRelations.length === 1 && fieldError) {
      aliases = [...aliases.filter(a => !(a.kind === 'relation' && a.name === (newRelations[0].subject as { new: string }).new)), { kind: 'relation', name: (newRelations[0].subject as { new: string }).new, slot: oldRelations[0].slot }]
    } else if (oldRelations.length) throw new SemanticContractError('AMBIGUOUS_RELATION_SLOT_RENAME', '/understanding/relations', 'Preserve rejected relation names, or correct the single relation identified by its recorded field error; omission cannot clear a blocker')
  }
  for (const b of previous) {
    const oldSubject = b.subject
    const present = subjects(d, b.kind as keyof typeof kinds).some(change => {
      const subject = change.subject
      return 'id' in oldSubject ? 'id' in subject && subject.id === oldSubject.id : 'new' in oldSubject && 'new' in subject && (subject.new === oldSubject.new || aliases.some(a => a.kind === b.kind && a.name === subject.new && a.slot === b.slot))
    })
    if (!present) throw new SemanticContractError('INCOMPLETE_SEMANTIC_CORRECTION', b.semanticPath, 'Return the complete unaccepted understanding group; only unaccepted response questions can be retired by omission in this contract')
  }
  return aliases
}
function retiredResponses(s: Session, run: ControllerRun, d: SemanticDecision | null) {
  if (!d) return new Set<string>()
  const names = new Set(d.response.type === 'await_user' ? [] : d.response.questions.map(q => q.name))
  return new Set(rootSemanticAttempts(s, run).flatMap(a => a.semantic!.bindings.filter(b => b.kind === 'interaction' && 'new' in b.subject && !names.has(b.subject.new)).map(b => b.opId)))
}
function retire(step: Step, ids: Set<string>) {
  const unaccepted = (id: string) => ids.has(id) && !step.applied[id] && !step.deliveredInteractions.includes(id)
  step.pending = step.pending.filter(id => !unaccepted(id)); step.requiredInteractions = step.requiredInteractions.filter(id => !unaccepted(id))
}
function acceptedManifest(s: Session, c: CompiledSemanticDecision, receipt: Receipt): AcceptedSemanticResult {
  const items = c.presentation.orderedItems.map(target => {
    const entity = lookup(s, target.kind, target.id)
    demand(entity, 'INVALID_ACCEPTED_RESULT_TARGET')
    const version = target.version
    if ('operation' in version) demand(receipt.operations.some(op => op.opId === version.operation && ['applied', 'already_applied'].includes(op.status)), 'UNADMITTED_RESULT_TARGET')
    else demand(entity.revision === version.revision && entity.eventSequence === version.eventSequence, 'RESULT_VERSION_CONFLICT')
    if (target.kind === 'planItem') { demand(['candidate', 'confirmed'].includes((entity as Session['matrix']['planItems'][string]).data.status), 'INVALID_DIRECTION_STATUS'); validatePlanItem(s, entity as Session['matrix']['planItems'][string]) }
    if (target.kind === 'interaction') demand((entity as Session['interactions'][string]).data.kind === 'question', 'INVALID_RESULT_QUESTION')
    if (c.presentation.nextAction.type === 'review_interpretations') demand(entity.review === 'pending', 'NO_PENDING_REVIEW')
    return { kind: target.kind, id: target.id, entityRevision: entity.revision, entityEventSequence: entity.eventSequence }
  })
  return { ...c.presentation, admission: 'accepted', orderedItems: items, presentationRevision: receipt.resultRevision, presentationEventSequence: s.matrix.lastEventSequence, rendererVersion: 'lpm-semantic-result-1' }
}
/** Entire finish evaluated within the existing Gateway/SQLite callback. No API, UI or second writer. */
export function finishSemanticDecision(s: Session, run: ControllerRun, attempt: Attempt, commandId: string, requestHash: string): Commit {
  demand(attempt.semantic, 'MISSING_SEMANTIC_RESERVATION')
  const meta = attempt.semantic, revision = s.matrix.matrixRevision + 1
  let decision: SemanticDecision | null = null, raw: unknown = null, compiled: CompiledSemanticDecision | null = null
  let reduced: Commit | null = null
  if (rootSemanticAttempts(s, run).some(a => a.result)) meta.lifecycle.push('corrected')
  try {
    try { raw = JSON.parse(attempt.result?.content || '') } catch { /* parser reports exact malformed JSON */ }
    decision = parseSemanticDecision(attempt.result?.content || '', run.versions!.contractVersion)
    meta.compilation.aliases = repairAliases(s, run, decision, meta.compilation.aliases)
    compiled = compileSemanticDecision(decision, s, meta.compilation)
    meta.bindings = compiled.bindings; meta.dependencyGraph = compiled.dependencyGraph; meta.graphComplete = true
    attempt.proposed = compiled.batch.operations.length; attempt.proposedStrategy = decision.decision.strategy
    reduced = reduceCompiledSemanticDecision(s, compiled, commandId, requestHash)
    if (reduced.receipt.technicalStatus !== 'applied') {
      const failure = reduced.receipt.integrityFailure
      const op = reduced.receipt.operations.find(op => op.status === 'rejected')
      const binding = meta.bindings.find(b => failure ? b.entityId === failure.entityId && b.kind === failure.entityKind : b.opId === op?.opId)
      throw new SemanticContractError(failure?.code || op?.code || 'INTEGRITY_REJECTED', binding ? binding.semanticPath + (failure?.code === 'INELIGIBLE_BASIS' || op?.code === 'INELIGIBLE_BASIS' ? '/content/basis' : failure?.code === 'INELIGIBLE_IMPORTANCE' || op?.code === 'INELIGIBLE_IMPORTANCE' ? '/content/importance/evidence' : '') : failure ? `/matrix/planItems/${failure.entityId}` : '/', 'Correct the exact rejected entity/reference/status in a complete semantic decision; no partial LPM was accepted')
    }
    meta.acceptedResult = acceptedManifest(reduced.session, compiled, reduced.receipt)
    meta.state = 'applied'; meta.lifecycle.push('applied'); meta.slots = meta.bindings.map(b => ({ ...b, status: 'applied' }))
    const retiredIds = retiredResponses(s, run, decision)
    meta.slots.push(...rootSemanticAttempts(s, run).flatMap(a => a.semantic!.bindings.filter(b => retiredIds.has(b.opId)).map(b => ({ ...b, status: 'superseded' as const }))))
    attempt.accepted = reduced.receipt.operations.filter(o => o.status === 'applied').length
    attempt.strategyApplied = true; attempt.technicalErrors = 0; attempt.receipt = reduced.receipt
    demand(reduced.event.type === 'committed' && reduced.event.step, 'MISSING_SEMANTIC_STEP')
    const step = reduced.event.step
    retire(step, retiredResponses(s, run, decision))
    demand(step.pending.length === 0 && step.requiredInteractions.every(id => step.deliveredInteractions.includes(id)), 'LIVE_PENDING_AFTER_ADMISSION')
    reduced.event.step.status = 'complete'
    reduced.receipt.facilitationStatus = 'complete'
    run.status = decision.response.type === 'await_user' && decision.response.action.type === 'review_interpretations' ? 'awaiting_review' : 'complete'
    run.error = null; run.failureClass = null
    attempt.atomicDiagnostic = recordAtomicAttempt(s, run, attempt, commandId, compiled, reduced.receipt, 'applied')
    return { ...reduced, session: applyCommitted(s, reduced.event) }
  } catch (error) {
    if (!(error instanceof SemanticContractError) && !(error instanceof IntegrityError)) throw error
    if (error instanceof SemanticCompilationError) { meta.bindings = error.trace.bindings; meta.dependencyGraph = error.trace.dependencyGraph; meta.graphComplete = error.trace.graphComplete }
    // A schema failure can still identify explicit subjects/QuestionItem names.
    // For incomplete compilation, only fill missing relation quarantine identities.
    for (const b of unparsedIdentities(raw, s, run, meta.compilation.aliases, error instanceof SemanticCompilationError)) if (!meta.bindings.some(old => old.opId === b.opId)) meta.bindings.push(b)
    meta.errors = [{ code: error.code, path: error instanceof SemanticContractError ? error.path : '/response', detail: error instanceof SemanticContractError ? error.detail : 'The final result must reference admitted entities with exact versions' }]
    meta.state = 'rejected'; meta.lifecycle.push('rejected'); meta.slots = meta.bindings.map(b => ({ ...b, status: 'rejected' }))
    const retired = retiredResponses(s, run, decision)
    meta.slots.push(...rootSemanticAttempts(s, run).flatMap(a => a.semantic!.bindings.filter(b => retired.has(b.opId)).map(b => ({ ...b, status: 'superseded' as const }))))
    const step = structuredClone(s.steps[run.rootStepId] || emptyStep(run.rootStepId)); retire(step, retired)
    for (const b of meta.bindings) {
      if (!step.applied[b.opId] && !step.pending.includes(b.opId)) step.pending.push(b.opId)
      if (b.kind === 'relation' && !step.applied[b.opId] && !step.relationBlockers.some(blocker => blocker.opId === b.opId)) {
        let evidence = null
        try { const operation = compiled?.batch.operations.find(op => op.opId === b.opId); const data = operation?.type === 'create' ? operation.data : operation?.type === 'update' ? operation.changes : null; const refs = (data as { evidence?: unknown[] } | null)?.evidence; if (refs && refs.length >= 2) evidence = refs.map(e => validateEvidence(s, e)) } catch (e) { if (!(e instanceof IntegrityError)) throw e }
        step.relationBlockers.push({ opId: b.opId, evidence })
      }
    }
    step.status = 'needs_recovery'
    const receipt: Receipt = { commandId, requestHash, baseRevision: s.matrix.matrixRevision, resultRevision: revision, technicalStatus: 'rejected', facilitationStatus: 'needs_recovery', operations: reduced?.receipt.operations.map(op => ({ ...op, status: 'rejected' as const, code: op.code || error.code })) || [], localIds: compiled ? Object.fromEntries(compiled.bindings.filter(b => b.local).map(b => [b.local!, b.entityId])) : {}, admissionProfile: 'lpm-semantic-admission-1', ...(reduced?.receipt.integrityFailure ? { integrityFailure: reduced.receipt.integrityFailure } : {}) }
    const event: Event = { type: 'committed', sessionId: s.matrix.sessionId, commandId, sequence: s.matrix.lastEventSequence + 1, revision, changes: [], step, receipt }
    attempt.accepted = 0; attempt.technicalErrors = meta.errors.length; attempt.strategyApplied = false; attempt.receipt = receipt
    delete meta.acceptedResult
    run.status = 'needs_recovery'; run.error = error.code; run.failureClass = error instanceof IntegrityError || reduced ? 'integrity' : 'response'
    attempt.atomicDiagnostic = recordAtomicAttempt(s, run, attempt, commandId, compiled, reduced?.receipt || receipt, 'atomic_rejected')
    return { session: applyCommitted(s, event), event, receipt }
  }
}
