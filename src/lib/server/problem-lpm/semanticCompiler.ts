import type { Batch, DataByKind, Entity, EntityKind, Evidence, Operation, Session, StrategyData } from './model.ts'
import { lookup, overlaps, validateEvidence } from './integrity.ts'
import { resolveQuotedEvidence } from './controllerEvidence.ts'
import { hash, identifier, IntegrityError, stableId } from './primitives.ts'
import { parseSemanticDecision, semanticDemand, SemanticContractError, SEMANTIC_CONTRACT_VERSION, type SemanticDecision, type UnderstandingKind } from './semanticDecision.ts'

export const SEMANTIC_COMPILER_VERSION = 'lpm-semantic-compiler-1' as const
const understandingKinds: UnderstandingKind[] = ['goal', 'claim', 'thread', 'relation', 'planItem']
const paths = { goal: 'goal', claim: 'claims', thread: 'threads', relation: 'relations', planItem: 'planItems' } as const
export type RetainBinding = { targetId: string; targetRevision: number; fieldPath: string; evidenceHash: string }
/** Alias assignments are server-owned explicit bindings, never inferred from similar text/positions. */
export type SlotAlias = { kind: EntityKind; name: string; slot: string }
export type SemanticCompilationContext = {
  contractVersion: typeof SEMANTIC_CONTRACT_VERSION; compilerVersion: typeof SEMANTIC_COMPILER_VERSION
  rootStepId: string; baseRevision: number; snapshotHash: string; retainBindings: RetainBinding[]; aliases: SlotAlias[]
}
export type CompiledBinding = {
  kind: EntityKind; subject: { new: string } | { id: string } | { singleton: true }
  slot: string; opId: string; local: string | null; entityId: string; semanticPath: string
}
export type DependencyEdge = { before: string; after: string; reason: 'reference' | 'previous_reference' | 'source_currentness' | 'plan_coverage'; path: string }
export type PresentationTarget = {
  kind: 'interaction' | 'planItem' | 'goal' | 'claim'; id: string
  /** Existing exact version, or a commit operation to resolve only after admission. */
  version: { revision: number; eventSequence: number } | { operation: string }
}
export type PresentationIntent = {
  admission: 'not_evaluated'; resultId: string; type: SemanticDecision['response']['type']
  orderedItems: PresentationTarget[]
  nextAction: { type: 'answer_interactions' | 'confirm_direction' | 'review_interpretations' | 'prepare_plan'; targetIds: string[]; route?: 'standard' | 'simple' }
}
/** An integration specification, not an executable bypass/admission flag. */
export type SemanticIntegrationRequirements = {
  commitReady: false; admission: 'not_evaluated'
  required: readonly ['snapshot_cas', 'atomic_final_integrity', 'review_preservation', 'ledger_slots_and_blockers', 'accepted_result_manifest', 'shared_result_projection', 'root_question_limit']
  finalChecks: { affectedConfirmedIds: string[]; planAssessment: boolean; responseTargets: PresentationTarget[] }
  reviewPreservation: { targetId: string; revision: number; expectedReview: Entity['review'] }[]
}
export type CompiledSemanticDecision = {
  contractVersion: typeof SEMANTIC_CONTRACT_VERSION; compilerVersion: typeof SEMANTIC_COMPILER_VERSION
  baseRevision: number; snapshotHash: string; semanticHash: string; batch: Batch; bindings: CompiledBinding[]
  dependencyGraph: DependencyEdge[]; presentation: PresentationIntent; integration: SemanticIntegrationRequirements
}
export type CompilationFailureTrace = { bindings: CompiledBinding[]; dependencyGraph: DependencyEdge[]; graphComplete: boolean }
export class SemanticCompilationError extends SemanticContractError {
  readonly trace: CompilationFailureTrace
  readonly baseRevision: number
  readonly snapshotHash: string
  constructor(error: SemanticContractError, baseRevision: number, snapshotHash: string, trace: CompilationFailureTrace) {
    super(error.code, error.path, error.detail); this.baseRevision = baseRevision; this.snapshotHash = snapshotHash; this.name = 'SemanticCompilationError'; this.trace = structuredClone(trace)
  }
}
const entityKey = (kind: EntityKind, id: string) => JSON.stringify([kind, id])
const symbolKey = (kind: EntityKind, name: string) => JSON.stringify([kind, 'new', name])
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
function at<T>(path: string, f: () => T): T {
  try { return f() } catch (error) {
    if (error instanceof IntegrityError) throw new SemanticContractError(error.code, path, 'Correct the exact field/reference; the compiler never guesses replacements')
    throw error
  }
}
const semanticSnapshotHash = (s: Session) => hash({ engineVersion: s.engineVersion, matrix: s.matrix, sources: s.sources, interactions: s.interactions, steps: s.steps })
function field(data: unknown, path: string): unknown { return path.split('.').reduce((v: unknown, key) => v && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined, data) }
function records(s: Session): Entity[] { const values: (Entity | null)[] = [s.matrix.goal, ...Object.values(s.matrix.claims), ...Object.values(s.matrix.threads), ...Object.values(s.matrix.relations), ...Object.values(s.matrix.planItems)]; return values.filter((e): e is Entity => e !== null) }
export function prepareSemanticCompilation(s: Session, rootStepId: string, aliases: SlotAlias[] = []): SemanticCompilationContext {
  at('/rootStepId', () => identifier(rootStepId))
  const keys = new Set<string>()
  for (const alias of aliases) {
    semanticDemand(typeof alias.slot === 'string' && alias.slot.length > 0 && alias.slot.length <= 512, 'INVALID_SLOT_ALIAS', '/aliases/slot', 'Use the exact opaque slot from the previous compiler binding')
    semanticDemand([...understandingKinds, 'interaction', 'strategy'].includes(alias.kind) && typeof alias.name === 'string' && alias.name.length > 0 && alias.name.length <= 128, 'INVALID_SLOT_ALIAS', '/aliases', 'Aliases must bind exact kind/name pairs')
    const key = symbolKey(alias.kind, alias.name)
    semanticDemand(!keys.has(key), 'AMBIGUOUS_SLOT_ALIAS', '/aliases', 'Duplicate exact alias binding'); keys.add(key)
  }
  const retainBindings = records(s).flatMap(entity => ['evidence', 'resolutionEvidence', 'triggerEvidence', 'importance.evidence'].flatMap(fieldPath => {
    const value = field(entity.data, fieldPath)
    return Array.isArray(value) ? [{ targetId: entity.id, targetRevision: entity.revision, fieldPath, evidenceHash: hash(value) }] : []
  }))
  return { contractVersion: SEMANTIC_CONTRACT_VERSION, compilerVersion: SEMANTIC_COMPILER_VERSION, rootStepId, baseRevision: s.matrix.matrixRevision, snapshotHash: semanticSnapshotHash(s), retainBindings, aliases: structuredClone(aliases) }
}

/** Pure translation only. No reducer execution, commit, time/randomness, API, storage or semantic repairs. */
export function compileSemanticDecision(raw: unknown, s: Session, context: SemanticCompilationContext): CompiledSemanticDecision {
  const trace: CompilationFailureTrace = { bindings: [], dependencyGraph: [], graphComplete: false }
  try { return compile(raw, s, context, trace) } catch (error) {
    if (error instanceof SemanticContractError) throw new SemanticCompilationError(error, context.baseRevision, context.snapshotHash, trace)
    throw error
  }
}
function compile(raw: unknown, s: Session, context: SemanticCompilationContext, trace: CompilationFailureTrace): CompiledSemanticDecision {
  semanticDemand(context.compilerVersion === SEMANTIC_COMPILER_VERSION, 'UNSUPPORTED_COMPILER_VERSION', '/', 'Use the pinned compiler version')
  semanticDemand(context.baseRevision === s.matrix.matrixRevision && context.snapshotHash === semanticSnapshotHash(s), 'STALE_COMPILATION_SNAPSHOT', '/', 'Compile against the exact reserved snapshot, without rebase')
  at('/rootStepId', () => identifier(context.rootStepId))
  const semantic = parseSemanticDecision(raw, context.contractVersion)
  const group = stableId('semantic-group', s.matrix.sessionId, context.rootStepId)
  const bindings = trace.bindings, operations: Operation[] = [], symbols = new Map<string, CompiledBinding>(), writers = new Map<string, CompiledBinding>()
  const postimages = new Map<string, Entity['data']>(), originals = new Map<string, Entity>()
  function bind(kind: EntityKind, subject: CompiledBinding['subject'], path: string): CompiledBinding {
    const before = 'id' in subject ? at(`${path}/subject/id`, () => { identifier(subject.id); return lookup(s, kind, subject.id) }) : kind === 'strategy' ? s.matrix.strategy : null
    if ('id' in subject) semanticDemand(before, 'UNKNOWN_TARGET', `${path}/subject/id`, 'id must identify an existing target of the declared kind')
    if (kind === 'goal' && 'new' in subject) semanticDemand(!s.matrix.goal, 'GOAL_ALREADY_EXISTS', path, 'Update the existing goal by its exact ID')
    const slot = 'new' in subject ? context.aliases.find(a => a.kind === kind && a.name === subject.new)?.slot || symbolKey(kind, subject.new) : 'id' in subject ? entityKey(kind, subject.id) : 'strategy-singleton'
    const opId = stableId('semantic-op', SEMANTIC_CONTRACT_VERSION, s.matrix.sessionId, context.rootStepId, kind, slot)
    const entityId = before?.id || stableId(s.matrix.sessionId, context.rootStepId, opId)
    const binding: CompiledBinding = { kind, subject, slot, opId, local: before ? null : opId, entityId, semanticPath: path }
    semanticDemand(!writers.has(entityKey(kind, entityId)), 'MULTIPLE_WRITES', path, 'Each target/slot can be written once in a decision')
    semanticDemand(!bindings.some(b => b.opId === opId), 'AMBIGUOUS_SLOT_BINDING', path, 'Two declarations cannot share a technical slot')
    if ('new' in subject) {
      const key = symbolKey(kind, subject.new)
      semanticDemand(!symbols.has(key), 'DUPLICATE_NEW_SYMBOL', path, 'A (kind,new) symbol must have exactly one declaration'); symbols.set(key, binding)
    }
    if (before) originals.set(entityKey(kind, entityId), before)
    writers.set(entityKey(kind, entityId), binding); bindings.push(binding); return binding
  }
  const declarations: { binding: CompiledBinding; content: unknown }[] = []
  for (const kind of understandingKinds) {
    const changes = kind === 'goal' ? (semantic.understanding.goal ? [semantic.understanding.goal] : []) : semantic.understanding[paths[kind]]
    changes.forEach((change, i) => declarations.push({ binding: bind(kind, change.subject, `/understanding/${paths[kind]}${kind === 'goal' ? '' : '/' + i}`), content: change.content }))
  }
  const strategyBinding = bind('strategy', { singleton: true }, '/decision')
  const response = semantic.response
  const questionItems = response.type === 'await_user' ? [] : response.questions
  const questionBindings = questionItems.map((question, i) => bind('interaction', { new: question.name }, `/response/questions/${i}`))
  function resolveRef(rawRef: Record<string, unknown>, path: string): { kind: EntityKind; id: string } {
    const kind = rawRef.kind as EntityKind
    if (typeof rawRef.new === 'string') {
      const binding = symbols.get(symbolKey(kind, rawRef.new))
      semanticDemand(binding, 'UNKNOWN_NEW_REFERENCE', path, 'Declare exactly this (kind,new); do not use a local name as an existing id')
      return { kind, id: binding.entityId }
    }
    const id = rawRef.id as string
    at(path, () => identifier(id))
    semanticDemand(lookup(s, kind, id), 'UNKNOWN_REFERENCE', path, 'Reference must exist in this session and have the declared kind; no ID guessing')
    return { kind, id }
  }
  function materialize(value: unknown, binding: CompiledBinding, path: string, domainPath: string): unknown {
    if (Array.isArray(value)) return value.map((v, i) => materialize(v, binding, `${path}/${i}`, `${domainPath}.${i}`))
    if (value === null || typeof value !== 'object') return value
    const object = value as Record<string, unknown>
    if (Object.hasOwn(object, 'kind') && (Object.hasOwn(object, 'id') || Object.hasOwn(object, 'new'))) return resolveRef(object, path)
    if (Object.hasOwn(object, 'retain')) {
      const original = originals.get(entityKey(binding.kind, binding.entityId)), oldValue = original ? field(original.data, domainPath) : undefined
      semanticDemand(original && Array.isArray(oldValue), 'RETAIN_FIELD_MISSING', path, 'retain requires this exact existing target and evidence field')
      const matches = context.retainBindings.filter(b => b.targetId === original.id && b.fieldPath === domainPath)
      semanticDemand(matches.length === 1 && matches[0].targetRevision === original.revision && matches[0].evidenceHash === hash(oldValue), 'STALE_RETAIN_BINDING', path, 'Evidence must come from the pinned target ID/revision/field/hash')
      return oldValue.map((e, i) => structuredClone(at(`${path}/${i}`, () => validateEvidence(s, e))))
    }
    if (Object.hasOwn(object, 'sourceId')) return at(path, () => {
      if (object.quote !== null) return resolveQuotedEvidence(s, object)
      identifier(object.sourceId)
      const source = s.sources[object.sourceId as string]
      semanticDemand(source, 'UNKNOWN_SOURCE', path, 'Source must be an original user source in this session')
      return validateEvidence(s, { sourceId: source.id, start: 0, end: source.content.length, quote: source.content })
    })
    return Object.fromEntries(Object.entries(object).map(([key, v]) => [key, materialize(v, binding, `${path}/${key}`, domainPath ? `${domainPath}.${key}` : key)]))
  }
  function emit(binding: CompiledBinding, data: unknown) {
    const before = originals.get(entityKey(binding.kind, binding.entityId))
    if (binding.kind === 'claim' && before) semanticDemand((before.data as DataByKind['claim']).kind === (data as DataByKind['claim']).kind, 'IMMUTABLE_CLAIM_KIND', binding.semanticPath, 'An update cannot change claim.kind')
    if (binding.kind === 'relation' && before) {
      const old = before.data as DataByKind['relation'], next = data as DataByKind['relation']
      semanticDemand(old.kind === next.kind, 'IMMUTABLE_RELATION_KIND', binding.semanticPath, 'Create a new relation for a different kind')
      semanticDemand(hash(old.endpoints) === hash(next.endpoints) && hash(old.evidence) === hash(next.evidence), 'IMMUTABLE_RELATION_SOURCES', binding.semanticPath, 'Keep exact endpoints/ranges on update, using retain where necessary')
    }
    postimages.set(entityKey(binding.kind, binding.entityId), data as Entity['data'])
    const common = { opId: binding.opId, entity: binding.kind, dependsOn: [] as string[], group }
    operations.push((before ? { ...common, type: 'update', target: { kind: binding.kind, id: before.id }, expectedRevision: before.revision, changes: data }
      : { ...common, type: 'create', local: binding.local!, data }) as Operation)
  }
  declarations.forEach(({ binding, content }) => emit(binding, materialize(content, binding, `${binding.semanticPath}/content`, '')))
  const strategyData = materialize({ mode: semantic.decision.strategy, focus: semantic.decision.focus, reason: semantic.decision.reason, expectedProgress: semantic.decision.expectedProgress, observedProgress: semantic.decision.observedProgress, unresolvedNeeds: semantic.decision.unresolvedNeeds, assessment: semantic.decision.assessment }, strategyBinding, '/decision', '') as StrategyData
  emit(strategyBinding, strategyData)
  questionItems.forEach(({ name: _name, ...data }, i) => emit(questionBindings[i], materialize({ kind: 'question', ...data }, questionBindings[i], `/response/questions/${i}`, '')))
  semanticDemand(operations.length <= 64, 'OPERATION_LIMIT', '/', 'A decision can produce at most 64 operations including strategy/questions')
  const step = s.steps[context.rootStepId]
  semanticDemand((step?.questionCount || 0) + questionBindings.filter(b => !step?.applied[b.opId]).length <= 3, 'QUESTION_LIMIT', '/response/questions', 'At most three new questions on this rootStep, including correction/resume')

  const edges = trace.dependencyGraph
  function edge(before: CompiledBinding, after: CompiledBinding, reason: DependencyEdge['reason'], path: string) {
    semanticDemand(before.opId !== after.opId, 'SELF_REFERENCE', path, 'An operation cannot depend on itself')
    if (!edges.some(e => e.before === before.opId && e.after === after.opId && e.reason === reason)) edges.push({ before: before.opId, after: after.opId, reason, path })
  }
  function walkRefs(value: unknown, visit: (kind: EntityKind, id: string, path: string) => void, path = '') {
    if (Array.isArray(value)) value.forEach((v, i) => walkRefs(v, visit, `${path}/${i}`))
    else if (value && typeof value === 'object') {
      const o = value as Record<string, unknown>
      if (typeof o.kind === 'string' && typeof o.id === 'string') visit(o.kind as EntityKind, o.id, path)
      else Object.entries(o).forEach(([key, v]) => walkRefs(v, visit, `${path}/${key}`))
    }
  }
  for (const b of bindings) {
    for (const [value, reason] of [[postimages.get(entityKey(b.kind, b.entityId)), 'reference'], [originals.get(entityKey(b.kind, b.entityId))?.data, 'previous_reference']] as const) {
      walkRefs(value, (kind, id, path) => { const producer = writers.get(entityKey(kind, id)); if (producer) edge(producer, b, reason, `${b.semanticPath}${path}`) })
    }
  }
  function read(kind: EntityKind, id: string): Entity['data'] | undefined { return postimages.get(entityKey(kind, id)) || lookup(s, kind, id)?.data }
  function basisEvidence(kind: 'claim' | 'relation', id: string, seen = new Set<string>()): Evidence[] {
    const key = entityKey(kind, id); if (seen.has(key)) return []; seen.add(key)
    const data = read(kind, id) as DataByKind['claim'] | DataByKind['relation'] | undefined
    if (!data) return []
    return [...data.evidence, ...('endpoints' in data ? data.endpoints.flatMap(r => 'id' in r ? basisEvidence('claim', r.id, seen) : []) : [])]
  }
  function basisWriters(data: DataByKind['planItem']): CompiledBinding[] {
    const found = new Map<string, CompiledBinding>()
    const refs = [...data.basis, ...(data.importance?.mode === 'contradiction' ? [data.importance.relation] : [])]
    for (const ref of refs) if ('id' in ref) {
      const producer = writers.get(entityKey(ref.kind, ref.id)); if (producer) found.set(producer.opId, producer)
      if (ref.kind === 'relation') {
        const relation = read('relation', ref.id) as DataByKind['relation'] | undefined
        for (const endpoint of relation?.endpoints || []) if ('id' in endpoint) { const writer = writers.get(entityKey('claim', endpoint.id)); if (writer) found.set(writer.opId, writer) }
      }
    }
    return [...found.values()]
  }
  function planReads(data: DataByKind['planItem']): Evidence[] {
    return [...(data.status === 'confirmed' ? data.basis.flatMap(r => 'id' in r ? basisEvidence(r.kind, r.id) : []) : []),
      ...(data.importance && data.importance.mode !== 'contradiction' ? data.importance.evidence : data.importance?.mode === 'contradiction' && 'id' in data.importance.relation ? basisEvidence('relation', data.importance.relation.id) : [])]
  }
  const relationWrites = bindings.filter(b => b.kind === 'relation').map(binding => ({ binding, versions: [originals.get(entityKey('relation', binding.entityId))?.data, postimages.get(entityKey('relation', binding.entityId))].filter(Boolean) as DataByKind['relation'][] }))
  const affects = (versions: DataByKind['relation'][], used: Evidence[]) => versions.some(d => (d.kind === 'replacement' ? d.evidence.slice(0, 1) : d.kind === 'data_conflict' ? d.evidence : []).some(e => used.some(u => overlaps(e, u))))
  for (const b of bindings) {
    const data = postimages.get(entityKey(b.kind, b.entityId))!
    let used: Evidence[] = []
    if (b.kind === 'planItem') {
      const plan = data as DataByKind['planItem']; used = planReads(plan)
      for (const producer of basisWriters(plan)) edge(producer, b, 'reference', `${b.semanticPath}/content/basis`)
    }
    if (b.kind === 'relation') { const r = data as DataByKind['relation']; used = [...(r.kind === 'replacement' ? r.evidence.slice(1, 2) : []), ...(r.status === 'resolved' ? r.resolutionEvidence : [])] }
    for (const { binding, versions } of relationWrites) {
      // A successfully rewritten rejected relation clears only its own durable
      // blocker. That read must precede promotion even for contradiction or an
      // unknown old blocker range; no implicit clearing by omission or renaming.
      const repairsBlocker = Object.values(s.steps).some(step => step.relationBlockers.some(blocker =>
        blocker.opId === binding.opId && (blocker.evidence === null || blocker.evidence.some(e => used.some(u => overlaps(e, u))))))
      if (binding !== b && (affects(versions, used) || (b.kind === 'planItem' && (data as DataByKind['planItem']).status === 'confirmed' && repairsBlocker))) edge(binding, b, 'source_currentness', b.semanticPath)
    }
    if (b.kind === 'strategy' && strategyData.mode === 'PLAN') for (const producer of bindings.filter(x => understandingKinds.includes(x.kind as UnderstandingKind))) edge(producer, b, 'plan_coverage', '/decision/assessment')
  }
  const affectedConfirmedIds = Object.values(s.matrix.planItems).filter(p => p.data.status === 'confirmed' && (
    relationWrites.some(r => affects(r.versions, planReads(p.data))) || basisWriters(p.data).length > 0 || (() => { let changed = writers.has(entityKey('planItem', p.id)); walkRefs(p.data, (kind, id) => { if (writers.has(entityKey(kind, id))) changed = true }); return changed })()
  )).map(p => p.id).sort(compare)
  // Topological ordering is independent of declaration order; reference edges remain in the Batch.
  const ordered: Operation[] = [], done = new Set<string>(), active = new Set<string>()
  const byId = new Map(operations.map(op => [op.opId, op]))
  function visit(opId: string) {
    if (done.has(opId)) return
    semanticDemand(!active.has(opId), 'DEPENDENCY_CYCLE', bindings.find(b => b.opId === opId)!.semanticPath, 'The exact technical reference/currentness graph has a cycle')
    active.add(opId)
    const dependencies = [...new Set(edges.filter(e => e.after === opId).map(e => e.before))].sort(compare)
    dependencies.forEach(visit); active.delete(opId); done.add(opId)
    const op = byId.get(opId)!; op.dependsOn = dependencies; ordered.push(op)
  }
  [...byId.keys()].sort(compare).forEach(visit)
  trace.graphComplete = true

  function target(rawRef: unknown, path: string): PresentationTarget {
    const ref = resolveRef(rawRef as Record<string, unknown>, path)
    semanticDemand(['interaction', 'planItem', 'goal', 'claim'].includes(ref.kind), 'INVALID_RESULT_TARGET', path, 'Result targets must be question, direction or review records')
    const writer = writers.get(entityKey(ref.kind, ref.id)), existing = lookup(s, ref.kind, ref.id)
    return { kind: ref.kind as PresentationTarget['kind'], id: ref.id, version: writer ? { operation: writer.opId } : { revision: existing!.revision, eventSequence: existing!.eventSequence } }
  }
  const qTargets: PresentationTarget[] = questionBindings.map(b => ({ kind: 'interaction', id: b.entityId, version: { operation: b.opId } }))
  let items: PresentationTarget[] = qTargets, nextAction: PresentationIntent['nextAction'] = { type: 'answer_interactions', targetIds: qTargets.map(t => t.id) }
  if (response.type === 'directions' || response.type === 'confirmation') {
    const cards = response.planItems.map((r, i) => target(r, `/response/planItems/${i}`))
    cards.forEach((card, i) => {
      const data = read('planItem', card.id) as DataByKind['planItem']
      semanticDemand(['candidate', 'confirmed'].includes(data.status), 'INVALID_DIRECTION_STATUS', `/response/planItems/${i}`, 'Present a candidate/confirmed planItem')
      if (response.type === 'confirmation') {
        const asked = questionItems.some(q => q.confirmation && resolveRef(q.confirmation.planItem as Record<string, unknown>, '/response/questions/confirmation').id === card.id)
        const writer = writers.get(entityKey('planItem', card.id)), before = lookup(s, 'planItem', card.id)?.data.importance
        semanticDemand(asked || (writer && data.importance !== null && hash(before ?? null) !== hash(data.importance)), 'MISSING_CONFIRMATION_RESULT', `/response/planItems/${i}`, 'Supply a formal confirmation question or an explicit importance change on user evidence')
      }
    })
    items = [...cards, ...qTargets]
    if (!qTargets.length) nextAction = { type: 'confirm_direction', targetIds: cards.map(c => c.id) }
  } else if (response.type === 'await_user') {
    const action = response.action
    const refs = action.type === 'answer_existing' ? action.interactions : action.type === 'review_interpretations' ? action.targets : action.type === 'confirm_existing_direction' ? action.planItems : semantic.decision.assessment!.selected
    items = refs.map((r, i) => target(r, `/response/action/${i}`))
    if (action.type === 'answer_existing') items.forEach(t => {
      semanticDemand(s.interactions[t.id].data.kind === 'question' && !Object.values(s.sources).some(source => source.replyToInteractionId === t.id), 'INVALID_EXISTING_QUESTION', '/response/action/interactions', 'await_user must point to an existing unanswered formal question')
    })
    if (action.type === 'confirm_existing_direction') items.forEach(t => semanticDemand(['candidate', 'confirmed'].includes((read('planItem', t.id) as DataByKind['planItem']).status), 'INVALID_DIRECTION_STATUS', '/response/action/planItems', 'Existing confirmation controls must target a candidate/confirmed direction'))
    if (action.type === 'review_interpretations') items.forEach(t => {
      const before = lookup(s, t.kind, t.id), after = read(t.kind, t.id) as DataByKind['claim'] | DataByKind['goal']
      const old = before?.data as typeof after | undefined
      const changesReview = !old || old.statement !== after.statement || hash(old.evidence) !== hash(after.evidence) || ('successCriterion' in after && 'successCriterion' in old && old.successCriterion !== after.successCriterion)
      semanticDemand(before?.review === 'pending' || changesReview, 'NO_PENDING_REVIEW', '/response/action/targets', 'Await review only for a genuinely pending interpretation')
    })
    nextAction = { type: action.type === 'answer_existing' ? 'answer_interactions' : action.type === 'confirm_existing_direction' ? 'confirm_direction' : action.type, targetIds: items.map(t => t.id), ...(action.type === 'prepare_plan' ? { route: strategyData.assessment!.route } : {}) }
  }
  semanticDemand(new Set(items.map(t => entityKey(t.kind, t.id))).size === items.length, 'DUPLICATE_RESULT_TARGET', '/response', 'Each presented item has one explicit position')
  const cardOpIds = items.filter(t => t.kind === 'planItem' && 'operation' in t.version).map(t => (t.version as { operation: string }).operation)
  const expectation: Batch['expectation'] = questionBindings.length ? { kind: 'interaction', opIds: questionBindings.map(b => b.opId) }
    : cardOpIds.length ? { kind: 'matrix_result', opIds: cardOpIds } : { kind: 'matrix_only', reason: 'Semantic result requires atomic admission and a versioned presentation manifest' }
  const reviewPreservation = bindings.filter(b => b.kind === 'claim').flatMap(b => {
    const original = originals.get(entityKey(b.kind, b.entityId)), next = read(b.kind, b.entityId) as DataByKind['claim']
    const old = original?.data as DataByKind['claim'] | undefined
    return original && old && old.statement === next.statement && hash(old.evidence) === hash(next.evidence) && old.status !== next.status ? [{ targetId: original.id, revision: original.revision, expectedReview: original.review }] : []
  })
  return {
    contractVersion: SEMANTIC_CONTRACT_VERSION, compilerVersion: SEMANTIC_COMPILER_VERSION, baseRevision: context.baseRevision, snapshotHash: context.snapshotHash, semanticHash: hash(semantic),
    batch: { rootStepId: context.rootStepId, operations: ordered, expectation }, bindings: [...bindings].sort((a, b) => compare(a.opId, b.opId)), dependencyGraph: edges.sort((a, b) => compare(JSON.stringify([a.before, a.after, a.reason]), JSON.stringify([b.before, b.after, b.reason]))),
    presentation: { admission: 'not_evaluated', resultId: stableId('semantic-result', s.matrix.sessionId, context.rootStepId), type: response.type, orderedItems: items, nextAction },
    integration: { commitReady: false, admission: 'not_evaluated', required: ['snapshot_cas', 'atomic_final_integrity', 'review_preservation', 'ledger_slots_and_blockers', 'accepted_result_manifest', 'shared_result_projection', 'root_question_limit'], finalChecks: { affectedConfirmedIds, planAssessment: strategyData.mode === 'PLAN', responseTargets: items }, reviewPreservation },
  }
}
