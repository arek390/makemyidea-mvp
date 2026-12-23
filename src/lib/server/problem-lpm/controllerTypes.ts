import type { ControllerVersions } from './controllerVersions.ts'
import type { AtomicAttemptFact } from './atomicDiagnostics.ts'
import type { SemanticCompilationContext, CompiledBinding, DependencyEdge, PresentationIntent } from './semanticCompiler.ts'
import type { Batch, Evidence, Operation, Receipt } from './model.ts'
export type QuotedEvidence = Pick<Evidence, 'sourceId' | 'quote'>
type TransportData<T> = T extends Evidence ? QuotedEvidence
  : T extends (infer Item)[] ? TransportData<Item>[]
  : T extends object ? { [K in keyof T]: TransportData<T[K]> } : T
/** LLM transport uses exact quotes; the domain/event model keeps resolved ranges. */
export type ControllerDecision = { operations: TransportData<Operation>[]; expectation: Batch['expectation'] }
export type FailureClass = 'transport' | 'response' | 'integrity' | 'context' | 'budget' | 'concurrency' | 'execution'
export type Usage = { input: number | null; cachedInput: number | null; output: number | null; reasoning: number | null }
export type ModelResult = {
  content: string | null; actualModel: string | null; elapsedMs: number; finishReason: string | null
  usage: Usage; costUsd: number | null; error: string | null; failureClass: FailureClass | null
}
export type SemanticError = { code: string; path: string; detail: string }
export type AcceptedSemanticResult = Omit<PresentationIntent, 'admission' | 'orderedItems'> & { admission: 'accepted'; orderedItems: { kind: 'interaction' | 'planItem' | 'goal' | 'claim'; id: string; entityRevision: number; entityEventSequence: number }[]; presentationRevision: number; presentationEventSequence: number; rendererVersion: 'lpm-semantic-result-1' }
export type SemanticLifecycle = 'reserved' | 'rejected' | 'corrected' | 'applied' | 'superseded'
export type SemanticAttempt = { lifecycle: SemanticLifecycle[]; state: 'reserved' | 'rejected' | 'corrected' | 'applied' | 'superseded'; compilation: SemanticCompilationContext; bindings: CompiledBinding[]; dependencyGraph: DependencyEdge[]; graphComplete: boolean; errors: SemanticError[]; slots: (CompiledBinding & { status: 'reserved' | 'rejected' | 'corrected' | 'applied' | 'superseded' })[]; acceptedResult?: AcceptedSemanticResult }
export type Attempt = {
  atomicDiagnostic?: AtomicAttemptFact
  reservationId?: string
  semantic?: SemanticAttempt
  number: number; model: string; startedAt: number; reservedRevision: number; reservationUsd: number
  requestHash: string; request: unknown; result: ModelResult | null
  receipt: Receipt | null; proposed: number; accepted: number; technicalErrors: number; proposedStrategy: string | null; strategyApplied: boolean
}
export type ControllerRun = {
  versions?: ControllerVersions
  id: string; rootStepId: string; resumeOf: string | null; inputSequence: number
  status: 'running' | 'complete' | 'awaiting_review' | 'needs_recovery' | 'superseded'
  startedAt: number; startedRevision: number; deadlineAt: number; attempts: Attempt[]; error: string | null; failureClass: FailureClass | null
}
export type ControllerAction =
  | { type: 'begin'; runId: string; resumeOf: string | null; now: number; deadlineAt: number; versions?: ControllerVersions }
  | { type: 'reserve'; runId: string; now: number; model: string; reservationUsd: number; request: unknown; maxCalls: number; maxCostUsd: number; reservationId?: string }
  | { type: 'finish'; runId: string; attempt: number; now: number; result: ModelResult; decision: ControllerDecision | null }
  | { type: 'failure'; runId: string; error: string; failureClass: FailureClass }
