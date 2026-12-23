import type { Session } from './model.ts'
import type { ControllerRun } from './controllerTypes.ts'
import { pendingUnderstandingBindings, rootSemanticAttempts } from './semanticControllerLedger.ts'

export function buildSemanticCorrection(s: Session, run: ControllerRun) {
  const history = rootSemanticAttempts(s, run).filter(a => a.result)
  const previous = history.at(-1)
  if (!previous) return null
  // A later malformed response must not erase the complete group retained from
  // an earlier attempt. Include that exact proposal when latest bindings are absent.
  const required = history.filter(a => a.semantic!.bindings.length > 0).at(-1)
  const requiredBindings = pendingUnderstandingBindings(s, run)
  return {
    contractVersion: run.versions!.contractVersion,
    completeSemanticDecisionRequired: true,
    instruction: 'Return understanding + decision + response, including all previous unaccepted understanding subjects and their prerequisites. Correct recorded field errors; optional unaccepted response questions can be removed. Backend IDs/graph are read-only diagnostics, never fields to output. Retain blocked relation identity; ambiguous rename or omission cannot clear it.',
    rejectedResponse: previous.result!.content, errors: previous.semantic!.errors,
    previousBindings: previous.semantic!.bindings, dependencyGraph: previous.semantic!.dependencyGraph,
    graphComplete: previous.semantic!.graphComplete, slots: previous.semantic!.slots,
    requiredUnderstanding: required ? {
      bindings: requiredBindings,
      originalResponse: required === previous ? null : required.result!.content,
      earlierProposals: history.filter(a => a !== previous && a.semantic!.bindings.some(b => requiredBindings.some(required => required.opId === b.opId) && !previous.semantic!.bindings.some(latest => latest.opId === b.opId))).map(a => ({ originalResponse: a.result!.content, errors: a.semantic!.errors })),
    } : null,
    blockers: s.steps[run.rootStepId]?.relationBlockers || [],
    questionsAlreadyDelivered: s.steps[run.rootStepId]?.questionCount || 0,
  }
}
