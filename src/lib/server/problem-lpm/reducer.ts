import type { Batch, Change, Entity, EntityKind, Event, Operation, Receipt, Session, Step } from './model.ts'
import { resolveEvidenceInputs } from './controllerEvidence.ts'
import { collectionByKind, ENGINE_VERSION, initialSession } from './model.ts'
import { entityKinds, fields, lookup, validateData, evidenceList, FinalIntegrityError, SEMANTIC_ADMISSION_PROFILE, semanticReview, validateFinalIntegrity } from './integrity.ts'
import { demand, hash, identifier, integer, IntegrityError, keys, list, oneOf, record, stableId, text } from './primitives.ts'

export function putEntity(s: Session, kind: EntityKind, value: Entity) {
  // Typed at the input boundary. A single implementation also serves event replay.
  if (kind === 'interaction') s.interactions[value.id] = value as Session['interactions'][string]
  else if (kind === 'goal' || kind === 'strategy') {
    if (kind === 'goal') s.matrix.goal = value as NonNullable<Session['matrix']['goal']>
    else s.matrix.strategy = value as NonNullable<Session['matrix']['strategy']>
  } else (s.matrix[collectionByKind[kind]] as Record<string, Entity>)[value.id] = value
}
export function replay(events: Event[]): Session {
  const first = events[0]; demand(first?.type === 'created' && first.sequence === 0 && first.engineVersion === ENGINE_VERSION, 'MISSING_CREATION_EVENT')
  let session = initialSession(first.sessionId, first.language)
  for (const event of events.slice(1)) session = applyCommitted(session, event)
  return session
}
export function applyCommitted(previous: Session, event: Event): Session {
  demand(event.type === 'committed', 'INVALID_EVENT')
  demand(event.sessionId === previous.matrix.sessionId, 'EVENT_SESSION_MISMATCH')
  demand(event.sequence === previous.matrix.lastEventSequence + 1 && event.revision === previous.matrix.matrixRevision + 1, 'EVENT_SEQUENCE_CONFLICT')
  const s = structuredClone(previous)
  for (const change of event.changes) {
    if (change.kind === 'source') { demand(!s.sources[change.value.id], 'SOURCE_ALREADY_EXISTS'); s.sources[change.value.id] = structuredClone(change.value) }
    else putEntity(s, change.kind, structuredClone(change.value))
  }
  if (event.controllerRun) { s.controllerRuns ??= {}; s.controllerRuns[event.controllerRun.id] = structuredClone(event.controllerRun); if (event.controllerRun.resumeOf && s.controllerRuns[event.controllerRun.resumeOf]) s.controllerRuns[event.controllerRun.resumeOf].status = 'superseded' }
  if (event.changes.some(c => c.kind === 'source')) {
    for (const run of Object.values(s.controllerRuns || {})) if (['running', 'needs_recovery'].includes(run.status)) {
      run.status = 'superseded'
      for (const attempt of run.attempts) if (attempt.semantic && attempt.semantic.state !== 'applied') { attempt.semantic.state = 'superseded'; attempt.semantic.lifecycle.push('superseded'); attempt.semantic.slots.forEach(slot => { if (slot.status !== 'applied') slot.status = 'superseded' }) }
    }
    for (const step of Object.values(s.steps)) if (step.status === 'needs_recovery') step.status = 'superseded'
  }
  if (event.step) s.steps[event.step.id] = structuredClone(event.step)
  s.matrix.matrixRevision = event.revision; s.matrix.lastEventSequence = event.sequence
  return s
}
function walkRefs(value: unknown, visit: (ref: Record<string, unknown>) => void) {
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) { value.forEach(v => walkRefs(v, visit)); return }
  const v = value as Record<string, unknown>
  if (Object.hasOwn(v, 'kind') && (Object.hasOwn(v, 'id') || Object.hasOwn(v, 'local'))) visit(v)
  else Object.values(v).forEach(item => walkRefs(item, visit))
}
function resolveSymbols(value: unknown, ids: Record<string, string>, kinds: Record<string, EntityKind>): unknown {
  if (Array.isArray(value)) return value.map(v => resolveSymbols(v, ids, kinds))
  if (!value || typeof value !== 'object') return value
  const obj = value as Record<string, unknown>
  if (Object.hasOwn(obj, 'local')) {
    keys(obj, ['kind', 'local']); identifier(obj.local)
    demand(Object.hasOwn(ids, obj.local) && kinds[obj.local] === obj.kind, 'UNKNOWN_LOCAL_REFERENCE')
    return { kind: obj.kind, id: ids[obj.local] }
  }
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, resolveSymbols(v, ids, kinds)]))
}
function parseOperation(value: unknown): Operation {
  record(value)
  if (value.type === 'create') { keys(value, ['type', 'entity', 'local', 'data', 'opId', 'dependsOn', 'group']); identifier(value.local) }
  else { keys(value, ['type', 'entity', 'target', 'expectedRevision', 'changes', 'opId', 'dependsOn', 'group']); demand(value.type === 'update', 'INVALID_OPERATION'); integer(value.expectedRevision); record(value.changes); demand(Object.keys(value.changes).length > 0, 'EMPTY_UPDATE') }
  identifier(value.opId); oneOf(value.entity, entityKinds); list(value.dependsOn); value.dependsOn.forEach(identifier)
  if (value.group !== null) identifier(value.group)
  if (value.type === 'update') {
    record(value.target); const key = Object.hasOwn(value.target, 'id') ? 'id' : 'local'
    keys(value.target, ['kind', key]); oneOf(value.target.kind, [value.entity]); identifier(value.target[key])
  }
  return value as unknown as Operation
}
function newStep(id: string): Step {
  return { id, applied: {}, requiredInteractions: [], deliveredInteractions: [], pending: [], questionCount: 0, relationBlockers: [], status: 'not_requested' }
}
/** Pure admission: no time, randomness, storage, LLM, text ranking or legacy helpers. */
export function reduceBatch(previous: Session, raw: unknown, commandId: string, requestHash: string, profile?: typeof SEMANTIC_ADMISSION_PROFILE): { session: Session; event: Event; receipt: Receipt } {
  demand(profile === undefined || profile === SEMANTIC_ADMISSION_PROFILE, 'UNSUPPORTED_ADMISSION_PROFILE')
  keys(raw, ['rootStepId', 'operations', 'expectation']); identifier(raw.rootStepId); list(raw.operations)
  demand(raw.operations.length <= 64, 'OPERATION_LIMIT')
  record(raw.expectation)
  if (raw.expectation.kind === 'interaction' || raw.expectation.kind === 'matrix_result') { keys(raw.expectation, ['kind', 'opIds']); list(raw.expectation.opIds); demand(raw.expectation.opIds.length > 0, raw.expectation.kind === 'interaction' ? 'MISSING_PLANNED_INTERACTION' : 'MISSING_PLANNED_MATRIX_RESULT'); raw.expectation.opIds.forEach(identifier) }
  else { keys(raw.expectation, ['kind', 'reason']); demand(raw.expectation.kind === 'matrix_only', 'INVALID_EXPECTATION'); text(raw.expectation.reason) }
  // IDs are envelope integrity. Individual operation payloads can fail independently.
  const opIds = raw.operations.map(v => { record(v); identifier(v.opId); return v.opId })
  demand(new Set(opIds).size === opIds.length, 'DUPLICATE_OP_ID')
  const batch = raw as unknown as Batch
  const step = structuredClone(previous.steps[batch.rootStepId] || newStep(batch.rootStepId))
  const s = structuredClone(previous), revision = s.matrix.matrixRevision + 1, sequence = s.matrix.lastEventSequence + 1
  const ids: Record<string, string> = {}, kinds: Record<string, EntityKind> = {}, errors = new Map<number, string>()
  const ops: (Operation | undefined)[] = raw.operations.map((v, i) => { try { return parseOperation(v) } catch (e) { if (!(e instanceof IntegrityError)) throw e; errors.set(i, e.code); return undefined } })
  const result: Receipt['operations'] = opIds.map(opId => ({ opId, status: 'blocked', code: 'DEPENDENCY_REJECTED' }))
  const already = new Set<number>()
  const producers = new Map<string, number>(), writers = new Map<string, number>(), deps = ops.map(() => new Set<number>())
  const rejectedWriters = new Map<string, number>()
  // Even malformed writes are dependencies: never silently read the old target
  // when a rejected update was intended to replace it in this very batch.
  raw.operations.forEach((value, i) => {
    if (ops[i]) return
    const v = value as Record<string, unknown>
    if (v.type === 'create' && typeof v.local === 'string') producers.set(v.local, i)
    const target = v.target as Record<string, unknown> | null
    if (v.type === 'update' && target && typeof target.id === 'string' && target.kind === v.entity) rejectedWriters.set(`${v.entity}:${target.id}`, i)
  })
  const connect = (a: number, b: number) => { if (a !== b) deps[a].add(b) }
  for (const [i, op] of ops.entries()) {
    if (!op) continue
    if (step.applied[op.opId]) {
      if (step.applied[op.opId].hash === hash(op)) { already.add(i); result[i] = { opId: op.opId, status: 'already_applied', code: null } }
      else errors.set(i, 'APPLIED_OP_CHANGED')
    }
    if (op.type === 'create') {
      if (producers.has(op.local)) { errors.set(i, 'DUPLICATE_LOCAL_SYMBOL'); errors.set(producers.get(op.local)!, 'DUPLICATE_LOCAL_SYMBOL'); connect(i, producers.get(op.local)!) }
      producers.set(op.local, i); ids[op.local] = step.applied[op.opId]?.entityId || stableId(s.matrix.sessionId, step.id, op.opId)
      kinds[op.local] = op.entity
    }
  }
  const targetKey = (op: Operation): string => {
    if (op.entity === 'goal' || op.entity === 'strategy') return op.entity
    if (op.type === 'create') return `${op.entity}:${ids[op.local]}`
    return `${op.entity}:${'id' in op.target ? op.target.id : ids[op.target.local]}`
  }
  for (const [i, op] of ops.entries()) {
    if (!op || already.has(i)) continue
    // Readiness reads the whole candidate set, not only explicitly selected refs.
    if (op.entity === 'strategy' && (op.type === 'create' ? op.data?.mode : op.changes.mode ?? s.matrix.strategy?.data.mode) === 'PLAN') {
      raw.operations.forEach((other, j) => { if (j !== i && !already.has(j) && ['claim', 'goal', 'planItem', 'thread', 'relation'].includes((other as Record<string, unknown>).entity as string)) connect(i, j) })
    }
    try {
      if (op.type === 'update') { record(op.target); oneOf(op.target.kind, [op.entity]); demand(('id' in op.target) !== ('local' in op.target), 'INVALID_REFERENCE') }
      const key = targetKey(op)
      if (writers.has(key)) { const other = writers.get(key)!; errors.set(i, 'MULTIPLE_WRITES'); errors.set(other, 'MULTIPLE_WRITES'); connect(i, other) }
      writers.set(key, i)
    } catch (e) { if (!(e instanceof IntegrityError)) throw e; errors.set(i, e.code) }
  }
  for (const [i, op] of ops.entries()) {
    if (!op || already.has(i)) continue
    for (const id of op.dependsOn) {
      const producer = opIds.indexOf(id)
      if (producer >= 0) { if (producer === i) errors.set(i, 'DEPENDENCY_CYCLE'); else if (!already.has(producer)) connect(i, producer) }
      else if (!step.applied[id]) errors.set(i, 'UNKNOWN_DEPENDENCY')
    }
    // Include unchanged references on updates: model cannot conceal dependencies by omitting dependsOn.
    const before = op.type === 'update' && 'id' in op.target ? lookup(s, op.entity, op.target.id)?.data : null
    walkRefs({ before, body: op.type === 'create' ? op.data : op.changes }, ref => {
      let producer: number | undefined
      if (typeof ref.local === 'string') producer = producers.get(ref.local)
      else if (typeof ref.id === 'string') producer = writers.get(`${ref.kind}:${ref.id}`) ?? rejectedWriters.get(`${ref.kind}:${ref.id}`)
      if (producer !== undefined && !already.has(producer)) { if (producer === i) errors.set(i, 'SELF_REFERENCE'); else connect(i, producer) }
    })
  }
  // Components are atomic. Declared groups can only strengthen real dependency grouping.
  const parent = ops.map((_, i) => i)
  const root = (i: number): number => parent[i] === i ? i : (parent[i] = root(parent[i]))
  const join = (a: number, b: number) => { parent[root(a)] = root(b) }
  deps.forEach((set, i) => set.forEach(j => join(i, j)))
  const labels = new Map<string, number>()
  raw.operations.forEach((rawOp, i) => { const group = (rawOp as Record<string, unknown>).group; if (typeof group === 'string' && !already.has(i)) { const first = labels.get(group); if (first !== undefined) join(i, first); else labels.set(group, i) } })
  // A semantic decision is one transaction, even if an operation lost its group label.
  if (profile) { const pending = opIds.map((_, i) => i).filter(i => !already.has(i)); pending.slice(1).forEach(i => join(pending[0], i)) }
  const groups = new Map<number, number[]>()
  ops.forEach((_, i) => { if (!already.has(i)) groups.set(root(i), [...(groups.get(root(i)) || []), i]) })
  const questionIndices = ops.flatMap((op, i) => op?.type === 'create' && op.entity === 'interaction' && op.data?.kind === 'question' && !already.has(i) ? [i] : [])
  if (step.questionCount + questionIndices.length > 3) questionIndices.forEach(i => errors.set(i, 'QUESTION_LIMIT'))
  const expectationErrors: NonNullable<Receipt['expectationErrors']> = []
  if (batch.expectation.kind === 'interaction') {
    for (const opId of batch.expectation.opIds) {
      const op = raw.operations[opIds.indexOf(opId)] as Record<string, unknown> | undefined
      if (!(step.deliveredInteractions.includes(opId) || (op?.entity === 'interaction' && op.type === 'create'))) {
        expectationErrors.push({ code: 'INVALID_PLANNED_INTERACTION', opId, requiredOperation: 'create interaction (question or notice); strategy is only a decision' })
        continue
      }
      if (!step.requiredInteractions.includes(opId)) step.requiredInteractions.push(opId)
    }
  }
  // Any proposed interaction is planned, even if omitted from expectation.
  raw.operations.forEach(value => { const op = value as Record<string, unknown>; if (op.entity === 'interaction' && op.type === 'create' && !step.requiredInteractions.includes(op.opId as string)) step.requiredInteractions.push(op.opId as string) })
  const changes: Change[] = []
  let integrityFailure: Receipt['integrityFailure']
  if (profile && expectationErrors.length && opIds.length) errors.set(0, expectationErrors[0].code)
  // Relations before promotions, not question selection: faulty provenance must be quarantined.
  const sortedGroups = [...groups.values()].sort((a, b) => Number(b.some(i => (raw.operations as Record<string, unknown>[])[i].entity === 'relation')) - Number(a.some(i => (raw.operations as Record<string, unknown>[])[i].entity === 'relation')))
  for (const indices of sortedGroups) {
    let failed = indices.find(i => errors.has(i))
    const ordered: number[] = [], visiting = new Set<number>(), done = new Set<number>()
    const visit = (i: number) => {
      if (done.has(i)) return
      if (visiting.has(i)) { errors.set(i, 'DEPENDENCY_CYCLE'); failed = i; return }
      visiting.add(i); for (const j of profile ? [...deps[i]].sort((a, b) => opIds[a] < opIds[b] ? -1 : 1) : deps[i]) visit(j); visiting.delete(i); done.add(i); ordered.push(i)
    }
    // Stable ties under the new policy; legacy input-order behavior stays intact.
    const compare = (a: number, b: number) => opIds[a] < opIds[b] ? -1 : 1
    if (profile) indices.sort(compare)
    indices.forEach(visit)
    const candidate = structuredClone(s), groupChanges: Change[] = []
    candidate.steps[step.id] = structuredClone(step)
    if (failed === undefined) for (const i of ordered) {
      const op = ops[i]!
      try {
        const id = op.type === 'create' ? ids[op.local] : (resolveSymbols(op.target, ids, kinds) as { id: string }).id
        identifier(id)
        const before = lookup(candidate, op.entity, id)
        if (op.type === 'create') demand(!before && !((op.entity === 'goal' || op.entity === 'strategy') && candidate.matrix[op.entity]), 'ENTITY_ALREADY_EXISTS')
        else { demand(before, 'UNKNOWN_TARGET'); demand(before.revision === op.expectedRevision, 'ENTITY_REVISION_CONFLICT'); demand(Object.keys(op.changes).every(k => fields[op.entity].includes(k)), 'FORBIDDEN_FIELD') }
        const data = resolveEvidenceInputs(candidate, resolveSymbols(op.type === 'create' ? op.data : { ...before!.data, ...op.changes }, ids, kinds)) as Entity['data']
        const value: Entity = { id, data, revision, eventSequence: sequence,
          ...(op.entity === 'claim' || op.entity === 'goal' ? { review: op.type === 'create' ? 'pending' as const : profile ? semanticReview(op.entity, before!, data) : (hash(data) === hash(before!.data) ? before!.review : 'pending' as const) } : {}) }
        validateData(candidate, op.entity, value, before)
        if (op.entity === 'relation') candidate.steps[step.id].relationBlockers = candidate.steps[step.id].relationBlockers.filter(blocker => blocker.opId !== op.opId)
        putEntity(candidate, op.entity, value); groupChanges.push({ kind: op.entity, value })
      } catch (e) { if (!(e instanceof IntegrityError)) throw e; errors.set(i, e.code); failed = i; break }
    }
    if (profile && failed === undefined) {
      try { validateFinalIntegrity(s, candidate, groupChanges) }
      catch (error) {
        if (!(error instanceof FinalIntegrityError)) throw error
        integrityFailure = { phase: 'final', entityKind: error.entityKind, entityId: error.entityId, code: error.code }
        // The invalid target can be untouched. Attribute the failure to the group,
        // not to a guessed causal operation or an automatically rewritten basis.
        indices.forEach(i => errors.set(i, error.code)); failed = indices[0]
      }
    }
    if (failed !== undefined) {
      for (const i of indices) {
        result[i] = { opId: opIds[i], status: errors.has(i) ? 'rejected' : 'blocked', code: errors.get(i) || 'DEPENDENCY_REJECTED' }
        // A conflicting attempt to rewrite an already committed identity is
        // recorded, but cannot turn that historical operation into pending work.
        if (!step.applied[opIds[i]] && !step.pending.includes(opIds[i])) step.pending.push(opIds[i])
        // Durable, conservative quarantine. Only correcting this operation clears it.
        if (!step.applied[opIds[i]] && (ops[i]?.entity === 'relation' || (raw.operations as Record<string, unknown>[])[i].entity === 'relation') && !step.relationBlockers.some(b => b.opId === opIds[i])) {
          let evidence = null
          try {
            const op = ops[i]
            const data = op?.type === 'create' ? op.data : op?.type === 'update' && 'id' in op.target ? { ...lookup(s, op.entity, op.target.id)?.data, ...op.changes } : null
            evidence = evidenceList(s, resolveEvidenceInputs(s, (data as { evidence?: unknown } | null)?.evidence), 2)
          } catch (error) { if (!(error instanceof IntegrityError)) throw error }
          step.relationBlockers.push({ opId: opIds[i], evidence })
        }
      }
      continue
    }
    for (const c of groupChanges) { demand(c.kind !== 'source', 'INVALID_CHANGE'); putEntity(s, c.kind, c.value) }
    changes.push(...groupChanges)
    ordered.forEach((i, offset) => {
      const op = ops[i]!, entityId = groupChanges[offset].value.id
      step.applied[op.opId] = { hash: hash(op), entityId }; step.pending = step.pending.filter(id => id !== op.opId); step.relationBlockers = step.relationBlockers.filter(blocker => blocker.opId !== op.opId)
      result[i] = { opId: op.opId, status: 'applied', code: null }
      if (op.entity === 'interaction' && op.type === 'create') { step.deliveredInteractions.push(op.opId); if (op.data.kind === 'question') step.questionCount++ }
    })
  }
  step.status = step.pending.length || step.requiredInteractions.some(id => !step.deliveredInteractions.includes(id)) ? 'needs_recovery' : step.requiredInteractions.length ? 'complete' : 'not_requested'
  // A strategy-only patch is not a completed user-facing facilitation.
  if (!changes.some(c => c.kind === 'interaction') && !step.requiredInteractions.length && batch.expectation.kind === 'interaction') step.status = 'needs_recovery'
  if (batch.expectation.kind === 'matrix_result') {
    for (const opId of batch.expectation.opIds) {
      const applied = step.applied[opId]
      const item = applied && s.matrix.planItems[applied.entityId]
      if (!item || !['candidate', 'confirmed'].includes(item.data.status)) expectationErrors.push({
        code: 'INVALID_PLANNED_MATRIX_RESULT', opId, requiredOperation: 'create/update planItem with candidate or confirmed status, displayed in direction cards',
      })
    }
    if (!expectationErrors.length && step.status === 'not_requested') step.status = 'complete'
  }
  if (expectationErrors.length) step.status = 'needs_recovery'
  const failures = expectationErrors.length > 0 || result.some(r => r.status === 'rejected' || r.status === 'blocked')
  const receipt: Receipt = { commandId, requestHash, baseRevision: previous.matrix.matrixRevision, resultRevision: revision,
    technicalStatus: failures ? (result.some(r => r.status === 'applied' || r.status === 'already_applied') ? 'partial' : 'rejected') : 'applied',
    facilitationStatus: step.status, operations: result, localIds: ids, expectationErrors,
    ...(profile ? { admissionProfile: profile, ...(integrityFailure ? { integrityFailure } : {}) } : {}),
    dependencyGraph: opIds.map((opId, i) => ({ opId, dependsOn: ops[i]?.dependsOn || [], inferredDependsOn: [...deps[i]].map(j => opIds[j]), group: ops[i]?.group || null })),
    atomicGroups: [...groups.values()].map(indices => indices.map(i => opIds[i])) }
  const event: Event = { type: 'committed', sessionId: previous.matrix.sessionId, commandId, sequence, revision, changes, step, receipt, proposedBatch: structuredClone(raw) }
  return { session: applyCommitted(previous, event), event, receipt }
}
