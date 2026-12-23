import type { Session } from './model.ts'
import { hash } from './primitives.ts'
import type { ControllerRun } from './controllerTypes.ts'

const explanations: Record<string, string> = {
  QUOTE_MISMATCH: 'Historical start/end do not match quote. Return only sourceId and exact quote; the server computes the unique range.',
  QUOTE_NOT_FOUND: 'Copy a literal substring from the original source. No normalization or paraphrase.',
  AMBIGUOUS_QUOTE: 'The exact quote occurs more than once. Extend it with literal surrounding source text to identify one occurrence.',
  UNKNOWN_SOURCE: 'Use an original sourceId supplied in context, belonging to this session.',
  UNKNOWN_DEPENDENCY: 'dependsOn must contain operation opIds, not local symbols. Include every unapplied producer in this repair.',
  UNKNOWN_LOCAL_REFERENCE: 'Include the producer create in this response, or use an accepted persisted ID with the correct entity kind.',
  DEPENDENCY_REJECTED: 'Repair and resubmit the entire failed atomic group, including its rejected producers.',
  APPLIED_OP_CHANGED: 'This opId is already committed. Do not rewrite it; refer to the original accepted entity by its persisted ID.',
  MISSING_OR_MULTIPLE_STRATEGY: 'Exactly one complete strategy operation is required until a strategy has been accepted in this logical step.',
  INVALID_PLANNED_INTERACTION: 'Add the missing create interaction (question or notice); strategy is not an interaction. Repair failed producers too.',
  INVALID_PLANNED_MATRIX_RESULT: 'Declare matrix_result with actual accepted create/update planItem operation IDs, candidate or confirmed.',
  MISSING_PROPOSAL_ITEMS: 'PROPOSE completion requires actual candidate planItems and matrix_result identifying their operations. A promise to propose later is preparation.',
  NO_USER_INTERACTION: 'Create interaction (question or substantive notice), or create planItem and declare matrix_result for visible direction cards.',
}

function responseOperations(content: string | null | undefined) {
  try {
    const response = JSON.parse(content || '')
    return Array.isArray(response?.operations) ? response.operations.filter((o: unknown) => o && typeof o === 'object' && typeof (o as Record<string, unknown>).opId === 'string') as Record<string, unknown>[] : []
  } catch { return [] }
}
function localReferences(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(localReferences)
  if (!value || typeof value !== 'object') return []
  const object = value as Record<string, unknown>
  if (typeof object.kind === 'string' && typeof object.local === 'string') return [object.local]
  return Object.values(object).flatMap(localReferences)
}

/** Technical repair packet derived from recorded attempts and actual admissions, never from text semantics. */
export function buildControllerCorrection(s: Session, run: ControllerRun) {
  const attempts = Object.values(s.controllerRuns || {}).filter(r => r.rootStepId === run.rootStepId)
    .sort((a, b) => a.startedRevision - b.startedRevision).flatMap(r => r.attempts).filter(a => a.result)
  const previous = attempts.at(-1)
  if (!previous) return null
  const step = s.steps[run.rootStepId]
  const applied = step?.applied || {}
  const definitions = new Map<string, Record<string, unknown>>()
  const acceptedDefinitions = new Map<string, Record<string, unknown>>()
  const operationHistory: { attempt: number; opId: string; status: string; code: string | null }[] = []
  const results = new Map<string, { opId: string; status: string; code: string | null }>()
  const graphs = new Map<string, NonNullable<NonNullable<typeof previous.receipt>['dependencyGraph']>[number]>()
  for (const attempt of attempts) {
    for (const operation of responseOperations(attempt.result?.content)) {
      const opId = operation.opId as string
      definitions.set(opId, operation)
      if (applied[opId]?.hash === hash(operation)) acceptedDefinitions.set(opId, operation)
      const admission = attempt.receipt?.operations.find(o => o.opId === opId)
      operationHistory.push({ attempt: attempt.number, opId, status: admission?.status || 'not_admitted', code: admission?.code || (admission ? null : run.error || attempt.result?.error || 'RESPONSE_NOT_ADMITTED') })
      if (!attempt.receipt && !applied[opId]) results.set(opId, { opId, status: 'not_admitted', code: run.error || attempt.result?.error || 'RESPONSE_NOT_ADMITTED' })
    }
    for (const result of attempt.receipt?.operations || []) results.set(result.opId, result)
    for (const node of attempt.receipt?.dependencyGraph || []) graphs.set(node.opId, node)
  }
  const operationResults = [...definitions].map(([opId, operation]) => ({
    ...(results.get(opId) || { opId, status: 'not_admitted', code: run.error }),
    ...(applied[opId]?.hash === hash(operation) ? { status: 'applied', code: null, entityId: applied[opId].entityId } : {}), operation,
  }))
  const acceptedLocalIds: Record<string, string> = {}
  const localProducers = new Map<string, string>()
  for (const [opId, operation] of definitions) if (operation.type === 'create' && typeof operation.local === 'string') {
    localProducers.set(operation.local, opId)
  }
  for (const [opId, accepted] of acceptedDefinitions) {
    if (accepted.type === 'create' && typeof accepted.local === 'string') acceptedLocalIds[accepted.local] = applied[opId].entityId
  }
  const requiredOpIds = [...new Set([...(step?.pending || []), ...operationResults.filter(o => !applied[o.opId]).map(o => o.opId)])]
  const dependencyGraph = [...definitions].map(([opId, operation]) => {
    const recorded = graphs.get(opId)
    const declared = Array.isArray(operation.dependsOn) ? operation.dependsOn.filter((id): id is string => typeof id === 'string') : []
    const inferred = localReferences(operation.type === 'create' ? operation.data : { target: operation.target, changes: operation.changes })
      .flatMap(local => localProducers.has(local) ? [localProducers.get(local)!] : [])
    return { opId, dependsOn: declared, inferredDependsOn: [...new Set([...(recorded?.inferredDependsOn || []), ...inferred])],
      group: typeof operation.group === 'string' ? operation.group : null,
      unknownDependencies: declared.filter(id => !definitions.has(id) && !applied[id]).map(id => ({ id,
        localProducerOpId: localProducers.get(id) || null,
        reason: localProducers.has(id) ? 'This is a local symbol. Use its producer opId in dependsOn.' : 'No such applied or supplied operation. Supply the actual producer operation.',
      })),
    }
  })
  const strategyApplied = attempts.some(a => a.strategyApplied)
  const strategyOpIds = operationResults.filter(o => o.operation.entity === 'strategy' && !applied[o.opId]).map(o => o.opId)
  const lastAdmission = [...attempts].reverse().find(a => a.receipt)
  const expectationErrors = lastAdmission?.receipt?.expectationErrors || []
  const requiredRepair = [
    ...operationResults.filter(o => o.status !== 'applied' && o.status !== 'already_applied').map(o => ({ opId: o.opId, code: o.code, requiredOperation: explanations[o.code || ''] || `Repair ${o.code || 'unadmitted operation'} using its original opId/local symbol.` })),
    ...expectationErrors,
    ...(!strategyApplied ? [{ code: 'MISSING_OR_MULTIPLE_STRATEGY', requiredOperation: explanations.MISSING_OR_MULTIPLE_STRATEGY }] : []),
    ...(run.error && explanations[run.error] ? [{ code: run.error, requiredOperation: explanations[run.error] }] : []),
  ]
  // Failed groups remain complete units, even when a later incomplete response omitted their producers.
  const groups = attempts.flatMap(a => a.receipt?.atomicGroups || []).map(group => group.filter(id => !applied[id])).filter(group => group.length)
  return {
    error: run.error || previous.result?.error, receipt: lastAdmission?.receipt || null,
    operationResults, operationHistory, acceptedLocalIds, localSymbols: [...localProducers].map(([local, opId]) => ({ local, opId, acceptedId: acceptedLocalIds[local] || null })),
    dependencyGraph, requiredOpIds, strategyRequirement: { required: !strategyApplied, opIds: strategyOpIds,
      reason: strategyApplied ? 'A strategy was accepted in this logical step; do not change it.' : explanations.MISSING_OR_MULTIPLE_STRATEGY },
    completeResponseRequired: !strategyApplied || operationResults.every(o => !applied[o.opId]),
    repairGroups: [...new Map(groups.map(group => [JSON.stringify([...group].sort()), group])).values()],
    requiredRepair, rejectedResponse: previous.result?.content,
    applied, pending: step?.pending || [], blockers: step?.relationBlockers || [],
  }
}

/** Additional repair producers must belong to the explicit dependency closure of missing delivery. */
export function repairOperationIds(s: Session, run: ControllerRun, operations: Record<string, unknown>[]) {
  const correction = buildControllerCorrection(s, run)
  const allowed = new Set([...(correction?.requiredOpIds || []), ...Object.keys(s.steps[run.rootStepId]?.applied || {})])
  const deliveryNeeded = ['NO_USER_INTERACTION', 'INVALID_PLANNED_INTERACTION', 'INVALID_PLANNED_MATRIX_RESULT', 'MISSING_PROPOSAL_ITEMS'].includes(run.error || '')
    || !!correction?.receipt?.expectationErrors?.length
  const byId = new Map(operations.map(o => [o.opId as string, o]))
  const byLocal = new Map(operations.filter(o => o.type === 'create' && typeof o.local === 'string').map(o => [o.local as string, o.opId as string]))
  const visited = new Set<string>()
  const visit = (id: string) => {
    const op = byId.get(id)
    if (!op || visited.has(id)) return
    visited.add(id); allowed.add(id)
    const dependencies = [...(Array.isArray(op.dependsOn) ? op.dependsOn : []), ...localReferences(op.data).flatMap(local => byLocal.has(local) ? [byLocal.get(local)!] : [])]
    for (const dependency of dependencies) {
      const producer = byId.get(dependency)
      if (producer?.type === 'create') visit(dependency)
    }
  }
  if (deliveryNeeded) for (const op of operations) if (op.type === 'create' && ['interaction', 'planItem'].includes(op.entity as string)) visit(op.opId as string)
  if (correction?.strategyRequirement.required && !correction.strategyRequirement.opIds.length) {
    for (const op of operations) if (op.entity === 'strategy') allowed.add(op.opId as string)
  }
  return allowed
}
