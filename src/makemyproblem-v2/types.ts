export type ProblemV2Message = { id: string; role: 'user' | 'assistant'; content: string; replyToQuestionId?: string | null; createdAt: string; kind?: 'substantive' | 'clarification_request' | 'no_information' }
export type ProblemV2Interpretation = { id: string; text: string; sourceMessageId: string; status: 'pending' | 'confirmed' | 'rejected'; editedByUser?: boolean }
export type ProblemV2Question = { id: string; text: string; status: 'open' | 'answered' | 'retired'; createdAt: string; inconsistencyId?: string; testsInsightId?: string; importanceConfirmation?: { directionId: string; anchor1: string; anchor10: string } }
export type ProblemV2SourceRef = { messageId: string; quote: string }
export type ProblemV2Contradiction = { id: string; sideA: string; sideB: string; reason: string; evidenceForSideA: ProblemV2SourceRef[]; evidenceForSideB: ProblemV2SourceRef[]; createdAt: string; current: boolean }
export type ProblemV2Supersession = { id: string; oldSource: ProblemV2SourceRef; newSource: ProblemV2SourceRef; createdAt: string }
export type ProblemV2Inconsistency = { id: string; sources: ProblemV2SourceRef[]; question: string; createdAt: string; resolution: { evidence: ProblemV2SourceRef[]; explanation: string; createdAt: string } | null }
export type ActionPlanDirection = {
  id: string; statement: string; contextEvidence: ProblemV2SourceRef[]; importanceEvidence: ProblemV2SourceRef[]
  status: 'candidate' | 'confirmed' | 'deprioritized'; decisionReason: string | null; createdAt: string
}
export type ActionPlanSource = { kind: 'contradiction' | 'confirmed_direction'; sourceId: string }
export type ActionPlanInput = { id: string; statement: string; sources: ActionPlanSource[]; createdAt: string }
export type InputCollection = { status: 'collecting' | 'sufficient_simple_problem' | 'sufficient_for_plan'; reason: string | null }
export type ActionPlanDiagnostics = {
  directions: (ActionPlanDirection & { pendingQuestionIds: string[] })[]
  inputs: (Omit<ActionPlanInput, 'sources'> & { current: boolean; sources: (ActionPlanSource & { eligible: boolean; reasons: string[] })[] })[]
  eligibleSources: ActionPlanSource[]; unorganizedSources: ActionPlanSource[]
  currentDistinctInputCount: number; countFinal: boolean; inputCollection: InputCollection; organizationReason: string | null
}
export type ProblemV2FacilitationRecovery = {
  reason: 'REJECTED_EXPLORATION_QUESTIONS'; activity: 'EXPLORE' | 'TEST'
  rejectedQuestions: { text: string; reason: string }[]; insightErrors: string[]; dispositionErrors: string[]
}
export type ProblemV2Session = {
  schemaVersion: 2 | 3 | 4
  migrationNotice: 'UNSUPPORTED_TENSIONS_RESET' | null
  id: string
  language: 'pl' | 'en'
  messages: ProblemV2Message[]
  interpretations: ProblemV2Interpretation[]
  questions: ProblemV2Question[]
  contradictions: ProblemV2Contradiction[]
  supersessions: ProblemV2Supersession[]
  inconsistencies: ProblemV2Inconsistency[]
  problemInsights?: ProblemInsight[]
  actionPlanDirections?: ActionPlanDirection[]
  actionPlanInputs?: ActionPlanInput[]
  inputCollection?: InputCollection
  exploredAreas: string[]
  aiUsage: ProblemV2Usage
  currentQuestionIds: string[]
  pendingOperation: { operation: 'interpret' | 'clarify'; messageId: string } | { operation: 'facilitate'; recovery?: ProblemV2FacilitationRecovery } | null
}
export type ProblemV2Validation = {
  structure: 'not_run' | 'passed' | 'failed'
  semantic: 'not_run' | 'passed' | 'with_rejections'
}
export type ProblemV2Call = {
  operation: string; model: string | null; inputTokens: number | null; outputTokens: number | null; costUsd: number | null
  cachedInputTokens?: number | null; cacheWriteTokens?: number | null; reasoningTokens?: number | null; totalTokens?: number | null
  estimatedCostUsd?: number | null; pricingStatus?: string; pricingReason?: string | null; rawUsage?: unknown
  requestedModel?: string | null; responseModel?: string | null
  latencyMs: number; success: boolean; error: string | null; context: unknown; rawOutput: string | null
  providerError?: { name: string | null; code: string | null; status: number | null; message: string | null; cause?: unknown }
  primaryModel?: string; resultModel?: string | null; attemptCount?: number
  fallbackReason?: string | null; fallbackSkippedReason?: string | null; operationLatencyMs?: number
  timeoutMs?: number; finishReason?: string | null
  transportStatus?: 'skipped' | 'succeeded' | 'failed'; transportError?: string | null
  validation?: ProblemV2Validation; providerDiagnostics?: unknown
  budget?: { totalMs: number; reserveMs: number; primaryMs: number; fallbackMs: number; effectiveTotalMs: number; deadlineAt: number; providerDeadlineAt: number }
  attempts?: (Omit<ProblemV2Call, 'context' | 'attempts'> & { id?: string; attempt: number })[]
}
export type ProblemV2Diagnostics = {
  problemInsights?: (ProblemInsight & { evidenceCurrent: boolean; testQuestionIds: string[] })[]
  actionPlan?: ActionPlanDiagnostics
  questionState?: { currentQuestionIds: string[]; questions: { id: string; status: string; inconsistencyId?: string }[]; surfacedVerifications: { questionId: string; inconsistencyId: string }[] }
  semanticState: unknown
  semanticPath: 'makemyproblem_v2'
  legacySemanticFunctionsCalled: string[]
  session: { sessionId: string; messages: number; confirmedInterpretations: number; pendingInterpretations: number; questionsOpen: number; questionsAnswered: number; contradictions: number; currentContradictions: number; supersessions: number; unresolvedInconsistencies: number; exploredAreasCount: number }
  interpreterKind: 'substantive' | 'clarification_request' | 'no_information' | null
  interpreterCall: ProblemV2Call | null
  clarificationCall: ProblemV2Call | null
  facilitatorCall: ProblemV2Call | null
  backendResult: { continuity?: ProblemV2FacilitationRecovery; problemInsights?: { events: unknown[]; errors: unknown[] }; facilitationDecision?: { activity: string; reason: string } | null; actionPlan?: { events: unknown[]; errors: unknown[] }; questionDispositions?: unknown[]; questionsGenerated: number; questionsApplied: number; contradictionCandidates: unknown[]; contradictionsAdmitted: number; admittedIds: string[]; rejectedContradictions: { index: number; candidate: unknown; reason: string }[]; relationErrors: { kind: string; index: number; reason: string }[]; validationErrors: string[]; ignoredInconsistencies?: unknown[]; rejectedQuestions?: { index: number; text: string; reason: string; questionId?: string }[] } | null
}
export type ProblemV2Action =
  | { action: 'message'; content: string; replyToQuestionId: string | null }
  | { action: 'decide'; interpretationId: string; decision: 'accept' | 'change' | 'reject'; text?: string }
  | { action: 'retry' }
  | { action: 'prepare_plan' }
export type ProblemV2Response = { ok: boolean; error: string | null; session?: ProblemV2Session; diagnostics?: ProblemV2Diagnostics; planPreparation?: { status: 'generator_not_implemented'; input: unknown } }

export type ProblemInsight = {
  id: string; type: 'observation' | 'constraint' | 'hypothesis'; statement: string
  evidence: ProblemV2SourceRef[]; status: 'active' | 'supported' | 'weakened' | 'retired'; createdAt: string
}
export type ProblemV2UsageRecord = {
  id: string; operation: string; model: string | null; requestedModel: string | null; responseModel: string | null
  inputTokens: number | null; cachedInputTokens: number | null; cacheWriteTokens: number | null
  outputTokens: number | null; totalTokens: number | null; reasoningTokens: number | null
  estimatedCostUsd: number | null; pricingStatus: string; pricingReason: string | null
  rawUsage: unknown; pricing: unknown; latencyMs: number; success: boolean; error: string | null
  attempt?: number; timeoutMs?: number; finishReason?: string | null
  transportStatus?: string; transportError?: string | null; validation?: ProblemV2Validation
}
export type ProblemV2Usage = {
  inputTokens: number; outputTokens: number; totalTokens: number; totalCostUsd: number; unpricedCalls: number
  cachedInputTokens?: number; cacheWriteTokens?: number; reasoningTokens?: number; costComplete?: boolean
  calls?: ProblemV2UsageRecord[]
  legacyUsage?: { inputTokens: number; outputTokens: number; totalTokens: number; totalCostUsd: number; unpricedCalls: number } | null
  byModel?: { model: string | null; calls: number; inputTokens: number; cachedInputTokens: number; cacheWriteTokens: number; outputTokens: number; totalTokens: number; estimatedCostUsd: number; unpricedCalls: number }[]
}
