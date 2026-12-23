import { actionPlanState } from './problemV2ActionPlanInputs.js'
import { problemInsightState } from './problemV2Insights.js'
import { contradictionEligibility } from './problemV2Evidence.js'

// A data handoff, not an Action Plan generator. Keep the original evidence and
// question context so future generation can distinguish inference from facts.
export function buildProblemV2PlanHandoff(session) {
  return {
    language: session.language,
    inputCollection: session.inputCollection,
    evidenceMessages: session.messages.filter(({ role }) => role === 'user'),
    questionContext: session.questions,
    problemInsights: problemInsightState(session),
    contradictions: session.contradictions.map((item) => ({ ...item, ...contradictionEligibility(session, item) })),
    supersessions: session.supersessions, inconsistencies: session.inconsistencies,
    actionPlanState: actionPlanState(session),
    // Importance is not inferred by the backend. The future generator receives
    // all non-retired hypotheses with their evidence and related work targets.
    unresolvedHypotheses: problemInsightState(session).filter(({ type, status }) => type === 'hypothesis' && status !== 'retired'),
  }
}
