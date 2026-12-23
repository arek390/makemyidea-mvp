import { randomUUID } from 'node:crypto'
import { resolveSource, evidenceEligibility, contradictionEligibility, sourceKey } from './problemV2Evidence.js'

const text = (value) => typeof value === 'string' && value.trim().length > 0
const shape = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))
const fail = (reason) => { throw new Error(reason) }
const statuses = ['candidate', 'confirmed', 'deprioritized']
const sameRefs = (a, b) => JSON.stringify(a.map(sourceKey).sort()) === JSON.stringify(b.map(sourceKey).sort())
const sourceIdentity = ({ kind, sourceId }) => JSON.stringify([kind, sourceId])

function checkEvidence(session, refs, minimum, requireEligible) {
  if (!Array.isArray(refs) || refs.length < minimum) fail('MISSING_DIRECTION_EVIDENCE')
  for (const ref of refs) {
    resolveSource(session, ref)
    if (requireEligible && !evidenceEligibility(session, ref).eligible) fail('INELIGIBLE_DIRECTION_EVIDENCE')
  }
}

function validateDirection(session, direction, requireEligible = false) {
  if (!shape(direction, ['id', 'statement', 'contextEvidence', 'importanceEvidence', 'status', 'decisionReason', 'createdAt'])
    || !text(direction.id) || !text(direction.statement) || !text(direction.createdAt)
    || !statuses.includes(direction.status)
    || !(direction.decisionReason === null || text(direction.decisionReason))) fail('INVALID_DIRECTION')
  checkEvidence(session, direction.contextEvidence, 1, requireEligible)
  checkEvidence(session, direction.importanceEvidence, direction.status === 'candidate' ? 0 : 1, requireEligible)
  if (direction.status !== 'candidate' && !text(direction.decisionReason)) fail('MISSING_DIRECTION_DECISION_REASON')
  for (const ref of direction.importanceEvidence) {
    const message = session.messages.find(({ id }) => id === ref.messageId)
    const question = session.questions.find(({ id }) => id === message.replyToQuestionId)
    // Numeric syntax only, never an importance threshold or semantic classifier.
    const numericReply = message.content.trim() !== '' && Number.isFinite(Number(message.content.trim()))
    if (question?.importanceConfirmation && question.importanceConfirmation.directionId !== direction.id) fail('IMPORTANCE_DIRECTION_MISMATCH')
    if (numericReply && question?.importanceConfirmation?.directionId !== direction.id) fail('UNLINKED_NUMERIC_IMPORTANCE')
  }
}

export function actionPlanSourceEligibility(session, source) {
  if (source.kind === 'contradiction') {
    const item = session.contradictions.find(({ id }) => id === source.sourceId)
    if (!item) return { eligible: false, reasons: ['UNKNOWN_CONTRADICTION'] }
    const eligibility = contradictionEligibility(session, item)
    return { eligible: eligibility.current, reasons: eligibility.evidence.flatMap(({ reasons }) => reasons) }
  }
  const direction = (session.actionPlanDirections || []).find(({ id }) => id === source.sourceId)
  if (!direction) return { eligible: false, reasons: ['UNKNOWN_DIRECTION'] }
  const reasons = direction.status === 'confirmed' ? [] : [`direction:${direction.status}`]
  for (const ref of [...direction.contextEvidence, ...direction.importanceEvidence]) reasons.push(...evidenceEligibility(session, ref).reasons)
  return { eligible: reasons.length === 0, reasons }
}

export function actionPlanState(session) {
  const inputs = (session.actionPlanInputs || []).map((input) => {
    const sources = input.sources.map((source) => ({ ...source, ...actionPlanSourceEligibility(session, source) }))
    return { ...input, sources, current: sources.some(({ eligible }) => eligible) }
  })
  const eligibleSources = [
    ...(session.contradictions || []).map(({ id }) => ({ kind: 'contradiction', sourceId: id })),
    ...(session.actionPlanDirections || []).filter(({ status }) => status === 'confirmed').map(({ id }) => ({ kind: 'confirmed_direction', sourceId: id })),
  ].filter((source) => actionPlanSourceEligibility(session, source).eligible)
  const assigned = new Set(inputs.flatMap(({ sources }) => sources.map(sourceIdentity)))
  const unorganizedSources = eligibleSources.filter((source) => !assigned.has(sourceIdentity(source)))
  const directions = (session.actionPlanDirections || []).map((direction) => ({
    ...direction,
    pendingQuestionIds: session.questions.filter((question) => question.status === 'open'
      && session.currentQuestionIds.includes(question.id) && question.importanceConfirmation?.directionId === direction.id).map(({ id }) => id),
  }))
  return {
    directions, inputs, eligibleSources, unorganizedSources,
    currentDistinctInputCount: inputs.filter(({ current }) => current).length,
    countFinal: unorganizedSources.length === 0,
    inputCollection: session.inputCollection || { status: 'collecting', reason: null },
    // A diagnostic prerequisite only; no Action Plan is enabled here.
    organizationReason: unorganizedSources.length ? 'ELIGIBLE_SOURCES_NOT_ORGANIZED' : null,
  }
}

export function validateActionPlanState(session) {
  if (!Array.isArray(session.actionPlanDirections) || !Array.isArray(session.actionPlanInputs)) fail('INVALID_ACTION_PLAN_STATE')
  for (const direction of session.actionPlanDirections) validateDirection(session, direction)
  const assigned = new Set()
  for (const input of session.actionPlanInputs) {
    if (!shape(input, ['id', 'statement', 'sources', 'createdAt']) || !text(input.id) || !text(input.statement) || !text(input.createdAt)
      || !Array.isArray(input.sources) || !input.sources.length) fail('INVALID_ACTION_PLAN_INPUT')
    for (const source of input.sources) {
      if (!shape(source, ['kind', 'sourceId']) || !['contradiction', 'confirmed_direction'].includes(source.kind) || !text(source.sourceId)) fail('INVALID_INPUT_SOURCE')
      const records = source.kind === 'contradiction' ? session.contradictions : session.actionPlanDirections
      if (!records.some(({ id }) => id === source.sourceId)) fail('UNKNOWN_INPUT_SOURCE')
      const key = sourceIdentity(source)
      if (assigned.has(key)) fail('SOURCE_ALREADY_ASSIGNED')
      assigned.add(key)
    }
  }
  for (const question of session.questions) {
    const meta = question.importanceConfirmation
    if (meta !== undefined && (!shape(meta, ['directionId', 'anchor1', 'anchor10']) || !text(meta.anchor1) || !text(meta.anchor10)
      || !session.actionPlanDirections.some(({ id }) => id === meta.directionId))) fail('INVALID_IMPORTANCE_QUESTION')
  }
  const collection = session.inputCollection
  if (!shape(collection, ['status', 'reason']) || !['collecting', 'sufficient_simple_problem', 'sufficient_for_plan'].includes(collection.status)
    || !(collection.reason === null || text(collection.reason))
    || (collection.status !== 'collecting' && !text(collection.reason))) fail('INVALID_INPUT_COLLECTION')
}

// These operations reference EXISTING IDs or same-response proposal indices.
// They never infer significance, work-target identity or simplicity from text.
export function admitActionPlanOutput(session, semantic, data) {
  const state = { ...semantic.state,
    actionPlanDirections: structuredClone(session.actionPlanDirections || []),
    actionPlanInputs: structuredClone(session.actionPlanInputs || []),
    inputCollection: session.inputCollection || { status: 'collecting', reason: null },
  }
  const events = [], errors = [], directionIds = new Map()
  const attempt = (kind, index, apply) => { try { apply() } catch (error) { errors.push({ kind, index, reason: error.message }) } }
  const operations = data.actionPlan
  if (!operations) return { state, events, errors, directionIds }
  if (semantic.relationErrors.length) {
    errors.push({ kind: 'actionPlan', reason: 'UNSAFE_SEMANTIC_UPDATES' })
    return { state, events, errors, directionIds }
  }
  for (const [index, proposal] of operations.directions.entries()) attempt('direction', index, () => {
    events.push({ type: 'direction_proposed', index })
    if (!shape(proposal, ['directionId', 'statement', 'contextEvidence', 'importanceEvidence', 'status', 'decisionReason'])
      || !(proposal.directionId === null || text(proposal.directionId))) fail('INVALID_DIRECTION_PROPOSAL')
    let previous = proposal.directionId === null ? null : state.actionPlanDirections.find(({ id }) => id === proposal.directionId)
    if (proposal.directionId !== null && !previous) fail('UNKNOWN_DIRECTION')
    if (proposal.directionId !== null && operations.directions.filter((item) => item?.directionId === proposal.directionId).length > 1) fail('REPEATED_DIRECTION_UPDATE')
    if (previous && proposal.statement !== previous.statement) fail('DIRECTION_SCOPE_CHANGE')
    // Exact replay identity, not semantic deduplication.
    if (!previous && Array.isArray(proposal.contextEvidence)) previous = state.actionPlanDirections.find((item) => item.statement === proposal.statement && sameRefs(item.contextEvidence, proposal.contextEvidence))
    const { directionId, ...fields } = proposal
    const direction = { ...fields, id: previous?.id || randomUUID(), createdAt: previous?.createdAt || new Date().toISOString() }
    validateDirection(state, direction, true)
    if (previous) state.actionPlanDirections[state.actionPlanDirections.indexOf(previous)] = direction
    else state.actionPlanDirections.push(direction)
    directionIds.set(index, direction.id)
    events.push({ type: previous ? 'direction_updated' : 'direction_persisted', directionId: direction.id, status: direction.status, reason: direction.decisionReason })
    if (direction.status === 'confirmed') events.push({ type: 'importance_supported', directionId: direction.id,
      mode: direction.importanceEvidence.some((ref) => state.questions.some((q) => q.importanceConfirmation?.directionId === direction.id && q.id === state.messages.find((m) => m.id === ref.messageId)?.replyToQuestionId)) ? 'linked_answer' : 'already_user_backed' })
    if (direction.status !== 'candidate') events.push({ type: direction.status, directionId: direction.id, evidence: direction.importanceEvidence })
  })
  const resolveDirection = (id, index) => {
    if (text(id) && index === null) return id
    if (id === null && Number.isInteger(index) && index >= 0 && directionIds.has(index)) return directionIds.get(index)
    fail('INVALID_DIRECTION_REFERENCE')
  }
  for (const [index, proposal] of operations.inputs.entries()) attempt('input', index, () => {
    if (!shape(proposal, ['inputId', 'statement', 'sources']) || !(proposal.inputId === null || text(proposal.inputId))
      || !text(proposal.statement) || !Array.isArray(proposal.sources) || !proposal.sources.length) fail('INVALID_INPUT_PROPOSAL')
    const sources = proposal.sources.map((source) => {
      if (!shape(source, ['kind', 'sourceId', 'proposalIndex']) || !['contradiction', 'confirmed_direction'].includes(source.kind)) fail('INVALID_INPUT_SOURCE')
      let sourceId
      if (source.kind === 'confirmed_direction') sourceId = resolveDirection(source.sourceId, source.proposalIndex)
      else if (text(source.sourceId) && source.proposalIndex === null) sourceId = source.sourceId
      else if (source.sourceId === null && Number.isInteger(source.proposalIndex) && source.proposalIndex >= 0) {
        const candidate = data.contradictions[source.proposalIndex]
        if (!candidate || semantic.rejected.some(({ index }) => index === source.proposalIndex)) fail('REJECTED_CONTRADICTION_SOURCE')
        sourceId = state.contradictions.find((item) => item.sideA === candidate.sideA && item.sideB === candidate.sideB && item.reason === candidate.reason
          && sameRefs(item.evidenceForSideA, candidate.evidenceForSideA) && sameRefs(item.evidenceForSideB, candidate.evidenceForSideB))?.id
      }
      if (!text(sourceId)) fail('INVALID_INPUT_SOURCE_REFERENCE')
      const resolved = { kind: source.kind, sourceId }
      if (!actionPlanSourceEligibility(state, resolved).eligible) fail('INELIGIBLE_INPUT_SOURCE')
      return resolved
    })
    const unique = [...new Map(sources.map((source) => [sourceIdentity(source), source])).values()]
    let target = proposal.inputId === null ? null : state.actionPlanInputs.find(({ id }) => id === proposal.inputId)
    if (proposal.inputId !== null && !target) fail('UNKNOWN_INPUT')
    if (target && target.statement !== proposal.statement) fail('INPUT_SCOPE_CHANGE')
    if (!target) target = state.actionPlanInputs.find((item) => item.statement === proposal.statement && unique.every((source) => item.sources.some((existing) => sourceIdentity(existing) === sourceIdentity(source))))
    if (unique.some((source) => state.actionPlanInputs.some((input) => input.id !== target?.id && input.sources.some((existing) => sourceIdentity(existing) === sourceIdentity(source))))) fail('SOURCE_ALREADY_ASSIGNED')
    if (target) {
      const additions = unique.filter((source) => !target.sources.some((existing) => sourceIdentity(existing) === sourceIdentity(source)))
      target.sources.push(...additions)
      events.push({ type: 'input_reused', inputId: target.id, attachedSources: additions })
    } else {
      const input = { id: randomUUID(), statement: proposal.statement, sources: unique, createdAt: new Date().toISOString() }
      state.actionPlanInputs.push(input)
      events.push({ type: 'input_created', inputId: input.id, sources: unique })
    }
  })
  return { state, events, errors, directionIds, resolveDirection }
}

export function applyInputCollection(state, collection, errors, { openQuestions = 0, invalidProposals = 0 } = {}) {
  if (!collection) return
  const view = actionPlanState(state)
  if (!shape(collection, ['status', 'reason']) || !['collecting', 'sufficient_simple_problem', 'sufficient_for_plan'].includes(collection.status)
    || !(collection.reason === null || text(collection.reason))) {
    errors.push({ kind: 'collection', reason: 'INVALID_INPUT_COLLECTION' }); return
  }
  // No count gate. These are consistency checks on a semantic judgment, not a
  // backend judgment of completeness. Old simple-problem outputs remain replayable.
  if (collection.status === 'sufficient_for_plan' && (!text(collection.reason) || !view.countFinal || openQuestions || invalidProposals)) {
    errors.push({ kind: 'collection', reason: !text(collection.reason) ? 'MISSING_READINESS_REASON'
      : !view.countFinal ? 'UNORGANIZED_PLAN_SOURCES' : openQuestions ? 'OPEN_QUESTIONS_FOR_PLAN' : 'REJECTED_PROPOSALS_FOR_PLAN' })
    state.inputCollection = { status: 'collecting', reason: null }
    return
  }
  // Consistency check on a model-proposed exception, never infer simplicity.
  if (collection.status === 'sufficient_simple_problem' && (!text(collection.reason) || !view.countFinal || view.currentDistinctInputCount < 1 || view.currentDistinctInputCount > 2)) {
    errors.push({ kind: 'collection', reason: 'UNSUPPORTED_SIMPLE_PROBLEM_STATUS' }); return
  }
  state.inputCollection = { ...collection }
}
