import { randomUUID } from 'node:crypto'
import { resolveSource, evidenceEligibility, sourceKey } from './problemV2Evidence.js'

export const insightTypes = ['observation', 'constraint', 'hypothesis']
export const insightStatuses = ['active', 'supported', 'weakened', 'retired']
const text = (value) => typeof value === 'string' && value.trim().length > 0
const shape = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))
const fail = (reason) => { throw new Error(reason) }

// This validates provenance, never whether a model's explanation is true.
function validateInsight(session, insight, requireCurrent = false) {
  if (!shape(insight, ['id', 'type', 'statement', 'evidence', 'status', 'createdAt'])
    || !text(insight.id) || !text(insight.statement) || !text(insight.createdAt)
    || !insightTypes.includes(insight.type) || !insightStatuses.includes(insight.status)
    || !Array.isArray(insight.evidence) || !insight.evidence.length) fail('INVALID_PROBLEM_INSIGHT')
  for (const ref of insight.evidence) {
    resolveSource(session, ref)
    if (requireCurrent && ['active', 'supported'].includes(insight.status)
      && !evidenceEligibility(session, ref).eligible) fail('INELIGIBLE_INSIGHT_EVIDENCE')
  }
}

export function problemInsightState(session) {
  return (session.problemInsights || []).map((insight) => ({
    ...insight,
    // Evidence eligibility is distinct from the model-assigned epistemic status.
    evidenceCurrent: insight.evidence.every((ref) => evidenceEligibility(session, ref).eligible),
    // Entries correspond by index to evidence; do not serialize the quotes twice.
    evidenceEligibility: insight.evidence.map((ref) => evidenceEligibility(session, ref)),
    testQuestionIds: session.questions.filter((q) => q.testsInsightId === insight.id).map(({ id }) => id),
  }))
}

export function validateProblemInsights(session) {
  if (!Array.isArray(session.problemInsights)) fail('INVALID_PROBLEM_INSIGHTS')
  for (const insight of session.problemInsights) validateInsight(session, insight)
  for (const question of session.questions) if (question.testsInsightId !== undefined
    && !session.problemInsights.some(({ id }) => id === question.testsInsightId)) fail('UNKNOWN_TEST_INSIGHT')
}

export function admitProblemInsights(session, proposals = [], relationErrors = []) {
  const insights = structuredClone(session.problemInsights || [])
  const events = [], errors = [], proposalIds = new Map(), updated = new Set()
  if (relationErrors.length) {
    if (proposals.length) errors.push({ reason: 'UNSAFE_SEMANTIC_UPDATES' })
    return { insights, events, errors, proposalIds }
  }
  for (const [index, proposal] of proposals.entries()) {
    try {
      if (!shape(proposal, ['insightId', 'type', 'statement', 'evidence', 'status'])
        || !(proposal.insightId === null || text(proposal.insightId))) fail('INVALID_INSIGHT_PROPOSAL')
      let previous = proposal.insightId === null ? null : insights.find(({ id }) => id === proposal.insightId)
      if (proposal.insightId !== null && !previous) fail('UNKNOWN_INSIGHT')
      if (previous && previous.type !== proposal.type) fail('INSIGHT_TYPE_CHANGE')
      // Exact replay protection only; semantic identity belongs to the facilitator.
      if (!previous && Array.isArray(proposal.evidence)) previous = insights.find((item) => item.type === proposal.type
        && item.statement === proposal.statement
        && JSON.stringify(item.evidence.map(sourceKey).sort()) === JSON.stringify(proposal.evidence.map(sourceKey).sort()))
      if (previous && updated.has(previous.id)) fail('REPEATED_INSIGHT_UPDATE')
      const { insightId, ...fields } = proposal
      const insight = { ...fields, id: previous?.id || randomUUID(), createdAt: previous?.createdAt || new Date().toISOString() }
      validateInsight(session, insight, true)
      if (previous) insights[insights.indexOf(previous)] = insight
      else insights.push(insight)
      updated.add(insight.id)
      proposalIds.set(index, insight.id)
      events.push({ type: previous ? 'insight_updated' : 'insight_created', insightId: insight.id,
        previousStatus: previous?.status || null, status: insight.status,
        ...(previous?.statement !== insight.statement && previous ? { previousStatement: previous.statement } : {}) })
    } catch (error) { errors.push({ index, reason: error.message }) }
  }
  return { insights, events, errors, proposalIds }
}
