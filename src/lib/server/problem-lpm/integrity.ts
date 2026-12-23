import type { Change, Entity, EntityKind, Evidence, Ref, Session, ClaimData, RelationData, ThreadData, PlanItemData, StrategyData, InteractionData } from './model.ts'
import { collectionByKind } from './model.ts'
import { demand, hash, identifier, integer, IntegrityError, keys, list, oneOf, text } from './primitives.ts'

/** Server-owned policy, opt-in only. Historical events are replayed without admission. */
export const SEMANTIC_ADMISSION_PROFILE = 'lpm-semantic-admission-1' as const

export function semanticReview(kind: 'claim' | 'goal', before: Entity, data: Entity['data']): Entity['review'] {
  // Status is epistemic state, not user approval. Immutable kind is checked by validateData.
  if (kind === 'claim') {
    const old = before.data as ClaimData, next = data as ClaimData
    return old.statement === next.statement && hash(old.evidence) === hash(next.evidence) ? before.review : 'pending'
  }
  return hash(before.data) === hash(data) ? before.review : 'pending'
}

export class FinalIntegrityError extends IntegrityError {
  readonly entityKind: EntityKind
  readonly entityId: string
  constructor(code: string, entityKind: EntityKind, entityId: string) {
    super(code); this.entityKind = entityKind; this.entityId = entityId; this.name = 'FinalIntegrityError'
  }
}

/** Validate the actual final group candidate against original preimages, before adoption.
 * Changed records always undergo the existing rules. Previously invalid, untouched
 * confirmed records remain history; a previously valid confirmed cannot become invalid.
 * Checking every previously valid confirmed is a conservative scope, not a semantic filter.
 */
export function validateFinalIntegrity(original: Session, candidate: Session, changes: Change[]): void {
  const touched = new Set<string>()
  function check(kind: EntityKind, entity: Entity, previous?: Entity) {
    try { validateData(candidate, kind, entity, previous) }
    catch (error) {
      if (!(error instanceof IntegrityError)) throw error
      throw new FinalIntegrityError(error.code, kind, entity.id)
    }
  }
  for (const change of [...changes].sort((a, b) => `${a.kind}:${a.value.id}` < `${b.kind}:${b.value.id}` ? -1 : 1)) {
    demand(change.kind !== 'source', 'INVALID_CHANGE')
    touched.add(`${change.kind}:${change.value.id}`)
    check(change.kind, lookup(candidate, change.kind, change.value.id)!, lookup(original, change.kind, change.value.id))
  }
  for (const old of Object.values(original.matrix.planItems).sort((a, b) => a.id < b.id ? -1 : 1)) {
    if (old.data.status !== 'confirmed' || touched.has(`planItem:${old.id}`)) continue
    try { validatePlanItem(original, old) }
    catch (error) { if (!(error instanceof IntegrityError)) throw error; continue }
    const current = lookup(candidate, 'planItem', old.id)
    demand(current, 'UNKNOWN_REFERENCE')
    check('planItem', current, old)
  }
}

export const entityKinds: EntityKind[] = ['goal', 'claim', 'thread', 'relation', 'planItem', 'strategy', 'interaction']
export const fields: Record<EntityKind, string[]> = {
  goal: ['statement', 'successCriterion', 'evidence'],
  claim: ['kind', 'statement', 'evidence', 'status'],
  thread: ['focus', 'status', 'linked', 'outcome', 'evidence', 'reopenReason', 'triggerEvidence'],
  relation: ['kind', 'endpoints', 'evidence', 'reason', 'status', 'resolutionEvidence'],
  planItem: ['target', 'basis', 'threads', 'status', 'importance', 'distinctnessReason', 'mergedInto'],
  strategy: ['mode', 'focus', 'reason', 'expectedProgress', 'observedProgress', 'unresolvedNeeds', 'assessment'],
  interaction: ['kind', 'text', 'thread', 'tests', 'intent', 'expectedInformationGain', 'noveltyReason', 'previousInteractions', 'confirmation'],
}
export function lookup<K extends EntityKind>(s: Session, kind: K, id: string): Entity<K> | undefined {
  if (kind === 'goal' || kind === 'strategy') {
    const e = kind === 'goal' ? s.matrix.goal : s.matrix.strategy; return (e?.id === id ? e : undefined) as Entity<K> | undefined
  }
  if (kind === 'interaction') return s.interactions[id] as Entity<K> | undefined
  return s.matrix[collectionByKind[kind as keyof typeof collectionByKind]][id] as Entity<K> | undefined
}
export function reference(value: unknown, s: Session, allowed: EntityKind[] = entityKinds): Ref & { id: string } {
  keys(value, ['kind', 'id']); oneOf(value.kind, allowed); identifier(value.id)
  const ref = value as unknown as Ref & { id: string }
  demand(lookup(s, ref.kind, ref.id), 'UNKNOWN_REFERENCE')
  return ref
}
function references(value: unknown, s: Session, allowed?: EntityKind[], minimum = 0) {
  list(value); demand(value.length >= minimum, 'MISSING_REFERENCE')
  const seen = new Set<string>()
  for (const v of value) { const r = reference(v, s, allowed); const key = `${r.kind}:${r.id}`; demand(!seen.has(key), 'DUPLICATE_REFERENCE'); seen.add(key) }
}
function boundary(content: string, offset: number) {
  if (offset <= 0 || offset >= content.length) return true
  const prev = content.charCodeAt(offset - 1), next = content.charCodeAt(offset)
  return !(prev >= 0xD800 && prev <= 0xDBFF && next >= 0xDC00 && next <= 0xDFFF)
}
/** Offsets are UTF-16 code units, end-exclusive; splitting a surrogate pair is illegal. */
export function validateEvidence(s: Session, value: unknown): Evidence {
  keys(value, ['sourceId', 'start', 'end', 'quote']); identifier(value.sourceId); integer(value.start); integer(value.end); text(value.quote)
  const source = s.sources[value.sourceId]
  demand(source && source.sessionId === s.matrix.sessionId && source.role === 'user', 'UNKNOWN_SOURCE')
  demand(value.end > value.start && value.end <= source.content.length && boundary(source.content, value.start) && boundary(source.content, value.end), 'INVALID_QUOTE_RANGE')
  demand(source.content.slice(value.start, value.end) === value.quote, 'QUOTE_MISMATCH')
  return value as unknown as Evidence
}
export function evidenceList(s: Session, value: unknown, minimum = 0): Evidence[] {
  list(value); demand(value.length >= minimum, 'MISSING_EVIDENCE'); return value.map(e => validateEvidence(s, e))
}
export function overlaps(a: Evidence, b: Evidence) { return a.sourceId === b.sourceId && a.start < b.end && b.start < a.end }
export function currentEvidence(s: Session, e: Evidence, ignoreRelationId?: string) {
  validateEvidence(s, e)
  for (const relation of Object.values(s.matrix.relations)) {
    if (relation.id === ignoreRelationId || relation.data.status === 'withdrawn') continue
    const d = relation.data
    if (d.kind === 'replacement' && overlaps(d.evidence[0], e)) return false
    if (d.kind === 'data_conflict' && d.status === 'open' && d.evidence.some(r => overlaps(r, e))) return false
  }
  return true
}
export function eligibleBasis(s: Session, value: Ref<'claim' | 'relation'>): boolean {
  const ref = reference(value, s, ['claim', 'relation'])
  if (ref.kind === 'claim') {
    const claim = lookup(s, 'claim', ref.id)!
    return claim.review !== 'pending' && claim.review !== 'rejected'
      && !['withdrawn', 'rejected'].includes(claim.data.status) && claim.data.evidence.every(e => currentEvidence(s, e))
  }
  const relation = lookup(s, 'relation', ref.id)!
  return relation.data.kind === 'contradiction' && relation.data.status !== 'withdrawn' && relation.data.evidence.every(e => currentEvidence(s, e)) && relation.data.endpoints.every(r => eligibleBasis(s, r))
}
function importance(s: Session, value: unknown, itemId: string) {
  if (value === null) return
  keys(value, ['mode', 'reason'], ['evidence', 'decision', 'interaction', 'score', 'relation']); text(value.reason)
  oneOf(value.mode, ['explicit_user', 'anchored_answer', 'contradiction'])
  if (value.mode === 'contradiction') {
    keys(value, ['mode', 'relation', 'reason'])
    const r = reference(value.relation, s, ['relation'])
    demand(eligibleBasis(s, r as Ref<'relation'>), 'INELIGIBLE_CONTRADICTION')
    return
  }
  keys(value, ['mode', 'evidence', 'decision', 'reason'], value.mode === 'anchored_answer' ? ['interaction', 'score'] : [])
  oneOf(value.decision, ['important', 'not_now', 'unclear'])
  const evidence = evidenceList(s, value.evidence, 1)
  demand(evidence.every(e => currentEvidence(s, e)), 'INELIGIBLE_IMPORTANCE')
  if (value.mode === 'anchored_answer') {
    const r = reference(value.interaction, s, ['interaction'])
    demand(Number.isInteger(value.score) && (value.score as number) >= 1 && (value.score as number) <= 10, 'INVALID_SCORE')
    const question = s.interactions[r.id].data
    demand(question.confirmation?.planItem && 'id' in question.confirmation.planItem && question.confirmation.planItem.id === itemId, 'IMPORTANCE_TARGET_MISMATCH')
    demand(evidence.some(e => s.sources[e.sourceId].replyToInteractionId === r.id && s.sources[e.sourceId].score === value.score), 'UNLINKED_IMPORTANCE')
  } else {
    demand(evidence.every(e => s.sources[e.sourceId].score === null && !Number.isFinite(Number(s.sources[e.sourceId].content.trim()))), 'UNLINKED_NUMERIC_IMPORTANCE')
  }
}
export function validatePlanItem(s: Session, e: Entity<'planItem'>) {
  const d = e.data
  references(d.basis, s, ['claim', 'relation'], 1); references(d.threads, s, ['thread']); importance(s, d.importance, e.id)
  if (d.importance?.mode === 'contradiction') {
    const r = d.importance.relation as Ref & { id: string }
    demand(d.basis.some(b => 'id' in b && b.kind === 'relation' && b.id === r.id), 'IMPORTANCE_NOT_IN_BASIS')
  }
  if (d.status === 'confirmed') {
    text(d.distinctnessReason)
    demand(d.importance && (d.importance.mode === 'contradiction' || d.importance.decision === 'important'), 'MISSING_IMPORTANCE')
    demand(d.basis.every(b => eligibleBasis(s, b)), 'INELIGIBLE_BASIS')
    const usedEvidence = d.basis.flatMap(b => { const r = reference(b, s, ['claim', 'relation']); return (lookup(s, r.kind, r.id)!.data as ClaimData | RelationData).evidence })
    if (d.importance?.mode !== 'contradiction' && d.importance) usedEvidence.push(...d.importance.evidence)
    demand(!Object.values(s.steps).some(step => step.relationBlockers.some(blocker => blocker.evidence === null || blocker.evidence.some(r => usedEvidence.some(e => overlaps(r, e))))), 'UNRESOLVED_INTEGRITY_BLOCKER')
  }
}
export function validatePlanAssessment(s: Session, value: unknown) {
  keys(value, ['route', 'sufficient', 'reason', 'distinctnessReason', 'selected', 'complexity', 'dispositions'])
  oneOf(value.route, ['standard', 'simple']); demand(value.sufficient === true, 'INSUFFICIENT_ASSESSMENT'); text(value.reason); text(value.distinctnessReason)
  references(value.selected, s, ['planItem'], 1)
  const selected = value.selected as (Ref<'planItem'> & { id: string })[]
  if (value.route === 'standard') demand(selected.length >= 3, 'STANDARD_REQUIRES_THREE_INPUTS')
  else {
    demand(selected.length <= 2, 'SIMPLE_INPUT_RANGE')
    keys(value.complexity, ['simple', 'reason']); demand(value.complexity.simple === true, 'MISSING_SIMPLE_JUDGMENT'); text(value.complexity.reason)
  }
  if (value.complexity !== null) { keys(value.complexity, ['simple', 'reason']); demand(typeof value.complexity.simple === 'boolean', 'INVALID_COMPLEXITY'); text(value.complexity.reason) }
  demand(!Object.values(s.matrix.claims).some(c => c.review === 'pending') && s.matrix.goal?.review !== 'pending', 'PENDING_REVIEW')
  for (const r of selected) { const p = s.matrix.planItems[r.id]; demand(p.data.status === 'confirmed', 'INPUT_NOT_CONFIRMED'); validatePlanItem(s, p) }
  list(value.dispositions)
  const covered = new Set<string>()
  for (const v of value.dispositions) {
    keys(v, ['target', 'disposition', 'reason']); const r = reference(v.target, s, ['planItem', 'thread', 'relation'])
    oneOf(v.disposition, ['included', 'deferred', 'closed', 'blocker']); text(v.reason); demand(v.disposition !== 'blocker', 'PLAN_HAS_BLOCKERS')
    const key = `${r.kind}:${r.id}`; demand(!covered.has(key), 'DUPLICATE_DISPOSITION'); covered.add(key)
  }
  for (const [kind, entries] of [['planItem', Object.values(s.matrix.planItems).filter(e => e.data.status === 'candidate')], ['thread', Object.values(s.matrix.threads).filter(e => e.data.status !== 'closed')], ['relation', Object.values(s.matrix.relations).filter(e => e.data.status === 'open')]] as const) {
    for (const e of entries) demand(covered.has(`${kind}:${e.id}`), 'INCOMPLETE_PLAN_COVERAGE')
  }
}
export function validateData(s: Session, kind: EntityKind, entity: Entity, previous?: Entity) {
  const v: unknown = entity.data; keys(v, fields[kind])
  switch (kind) {
    case 'goal': text(v.statement); text(v.successCriterion); evidenceList(s, v.evidence, 1); break
    case 'claim': {
      const d = v as unknown as ClaimData; oneOf(d.kind, ['fact', 'constraint', 'hypothesis']); text(d.statement); evidenceList(s, d.evidence, 1)
      oneOf(d.status, d.kind === 'hypothesis' ? ['proposed', 'supported', 'weakened', 'rejected'] : ['asserted', 'withdrawn'])
      if (previous) demand((previous.data as ClaimData).kind === d.kind, 'IMMUTABLE_CLAIM_KIND')
      break
    }
    case 'thread': {
      const d = v as unknown as ThreadData; text(d.focus); oneOf(d.status, ['potential', 'active', 'deferred', 'closed'])
      references(d.linked, s); evidenceList(s, d.evidence); evidenceList(s, d.triggerEvidence)
      if (d.outcome !== null) text(d.outcome); if (d.reopenReason !== null) text(d.reopenReason)
      if (d.status === 'closed') text(d.outcome)
      if (previous && ['closed', 'deferred'].includes((previous.data as ThreadData).status) && d.status === 'active') { text(d.reopenReason); demand(d.triggerEvidence.length > 0, 'MISSING_REOPEN_TRIGGER') }
      break
    }
    case 'relation': {
      const d = v as unknown as RelationData; oneOf(d.kind, ['replacement', 'data_conflict', 'contradiction']); text(d.reason)
      oneOf(d.status, ['open', 'resolved', 'withdrawn']); references(d.endpoints, s, ['claim'], 2); const refs = evidenceList(s, d.evidence, 2)
      evidenceList(s, d.resolutionEvidence)
      if (previous) { demand((previous.data as RelationData).kind === d.kind, 'IMMUTABLE_RELATION_KIND'); demand(hash((previous.data as RelationData).endpoints) === hash(d.endpoints) && hash((previous.data as RelationData).evidence) === hash(d.evidence), 'IMMUTABLE_RELATION_SOURCES') }
      if (d.kind === 'replacement') {
        demand(refs.length === 2 && d.endpoints.length === 2, 'INVALID_REPLACEMENT')
        demand(s.sources[refs[1].sourceId].sequence > s.sources[refs[0].sourceId].sequence, 'REPLACEMENT_NOT_LATER')
        demand(currentEvidence(s, refs[1], entity.id), 'REPLACEMENT_NOT_CURRENT')
        demand(!Object.values(s.matrix.relations).some(r => r.id !== entity.id && r.data.kind === 'replacement' && r.data.status !== 'withdrawn' && overlaps(r.data.evidence[0], refs[0])), 'CONFLICTING_REPLACEMENT')
      }
      if (d.status === 'resolved') {
        demand(d.resolutionEvidence.length > 0, 'MISSING_RESOLUTION_EVIDENCE')
        demand(d.resolutionEvidence.every(e => s.sources[e.sourceId].sequence > Math.max(...refs.map(r => s.sources[r.sourceId].sequence)) && currentEvidence(s, e, entity.id)), 'INVALID_RESOLUTION_EVIDENCE')
      }
      break
    }
    case 'planItem': {
      const d = v as unknown as PlanItemData; text(d.target); oneOf(d.status, ['candidate', 'confirmed', 'deferred', 'withdrawn', 'merged'])
      if (d.distinctnessReason !== null) text(d.distinctnessReason)
      if (d.status === 'merged') { const r = reference(d.mergedInto, s, ['planItem']); demand(r.id !== entity.id && s.matrix.planItems[r.id].data.status !== 'merged', 'INVALID_MERGE') }
      else demand(d.mergedInto === null, 'UNEXPECTED_MERGE_TARGET')
      validatePlanItem(s, entity as Entity<'planItem'>); break
    }
    case 'strategy': {
      const d = v as unknown as StrategyData; oneOf(d.mode, ['ASK', 'DEEPEN', 'PROPOSE', 'CONFIRM', 'PLAN']); references(d.focus, s, ['thread'])
      text(d.reason); text(d.expectedProgress); text(d.observedProgress); list(d.unresolvedNeeds); d.unresolvedNeeds.forEach(text)
      if (d.mode === 'PLAN') validatePlanAssessment(s, d.assessment)
      else demand(d.assessment === null, 'UNEXPECTED_PLAN_ASSESSMENT')
      break
    }
    case 'interaction': {
      demand(!previous, 'IMMUTABLE_INTERACTION')
      const d = v as unknown as InteractionData; oneOf(d.kind, ['question', 'notice']); text(d.text); text(d.intent); text(d.expectedInformationGain); text(d.noveltyReason)
      if (d.thread !== null) reference(d.thread, s, ['thread']); if (d.kind === 'question') demand(d.thread !== null, 'QUESTION_REQUIRES_THREAD')
      references(d.tests, s, ['claim']); references(d.previousInteractions, s, ['interaction'])
      if (d.confirmation !== null) {
        keys(d.confirmation, ['planItem', 'anchor1', 'anchor10']); reference(d.confirmation.planItem, s, ['planItem']); text(d.confirmation.anchor1); text(d.confirmation.anchor10)
        demand(d.kind === 'question', 'INVALID_CONFIRMATION_INTERACTION')
      }
      break
    }
  }
}
