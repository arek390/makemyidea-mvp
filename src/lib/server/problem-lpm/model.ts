import type { ControllerRun } from './controllerTypes.ts'
/** The only semantic model owned by the LPM engine. No legacy session imports. */
export const ENGINE_VERSION = 'problem-lpm-v1' as const
export type EntityKind = 'goal' | 'claim' | 'thread' | 'relation' | 'planItem' | 'strategy' | 'interaction'
export type Ref<K extends EntityKind = EntityKind> = { kind: K; id: string } | { kind: K; local: string }
export type Evidence = { sourceId: string; start: number; end: number; quote: string }
export type Review = 'pending' | 'accepted' | 'rejected'
export type GoalData = { statement: string; successCriterion: string; evidence: Evidence[] }
export type ClaimData = {
  kind: 'fact' | 'constraint' | 'hypothesis'; statement: string; evidence: Evidence[]
  status: 'asserted' | 'withdrawn' | 'proposed' | 'supported' | 'weakened' | 'rejected'
}
export type ThreadData = {
  focus: string; status: 'potential' | 'active' | 'deferred' | 'closed'
  linked: Ref[]; outcome: string | null; evidence: Evidence[]
  reopenReason: string | null; triggerEvidence: Evidence[]
}
export type RelationData = {
  kind: 'replacement' | 'data_conflict' | 'contradiction'; endpoints: Ref<'claim'>[]
  evidence: Evidence[]; reason: string; status: 'open' | 'resolved' | 'withdrawn'
  resolutionEvidence: Evidence[]
}
export type Importance =
  | { mode: 'explicit_user'; evidence: Evidence[]; decision: 'important' | 'not_now' | 'unclear'; reason: string }
  | { mode: 'anchored_answer'; evidence: Evidence[]; decision: 'important' | 'not_now' | 'unclear'; reason: string; interaction: Ref<'interaction'>; score: number }
  | { mode: 'contradiction'; relation: Ref<'relation'>; reason: string }
export type PlanItemData = {
  target: string; basis: Ref<'claim' | 'relation'>[]; threads: Ref<'thread'>[]
  status: 'candidate' | 'confirmed' | 'deferred' | 'withdrawn' | 'merged'
  importance: Importance | null; distinctnessReason: string | null; mergedInto: Ref<'planItem'> | null
}
export type Assessment = {
  route: 'standard' | 'simple'; sufficient: boolean; reason: string
  distinctnessReason: string; selected: Ref<'planItem'>[]
  complexity: { simple: boolean; reason: string } | null
  dispositions: { target: Ref; disposition: 'included' | 'deferred' | 'closed' | 'blocker'; reason: string }[]
}
export type StrategyData = {
  mode: 'ASK' | 'DEEPEN' | 'PROPOSE' | 'CONFIRM' | 'PLAN'; focus: Ref<'thread'>[]
  reason: string; expectedProgress: string; observedProgress: string; unresolvedNeeds: string[]
  assessment: Assessment | null
}
export type InteractionData = {
  kind: 'question' | 'notice'; text: string; thread: Ref<'thread'> | null
  tests: Ref<'claim'>[]; intent: string; expectedInformationGain: string
  noveltyReason: string; previousInteractions: Ref<'interaction'>[]
  confirmation: { planItem: Ref<'planItem'>; anchor1: string; anchor10: string } | null
}
export type DataByKind = {
  goal: GoalData; claim: ClaimData; thread: ThreadData; relation: RelationData
  planItem: PlanItemData; strategy: StrategyData; interaction: InteractionData
}
export type Entity<K extends EntityKind = EntityKind> = {
  id: string; revision: number; eventSequence: number; data: DataByKind[K]
  review?: Review
}
export type Matrix = {
  sessionId: string; schemaVersion: 1; matrixRevision: number; lastEventSequence: number; language: 'pl' | 'en'
  goal: Entity<'goal'> | null; claims: Record<string, Entity<'claim'>>
  threads: Record<string, Entity<'thread'>>; relations: Record<string, Entity<'relation'>>
  planItems: Record<string, Entity<'planItem'>>; strategy: Entity<'strategy'> | null
}
export type Source = {
  id: string; sessionId: string; content: string; role: 'user'; sequence: number
  replyToInteractionId: string | null; score: number | null; aboutPlanItemId?: string
}
export type Owner = { kind: 'user' | 'guest'; subject: string }
export type Principal = Owner & { verified: true }
export type OperationBase = { opId: string; dependsOn: string[]; group: string | null }
export type Operation = {
  [K in EntityKind]: OperationBase & (
    | { type: 'create'; entity: K; local: string; data: DataByKind[K] }
    | { type: 'update'; entity: K; target: Ref<K>; expectedRevision: number; changes: Partial<DataByKind[K]> }
  )
}[EntityKind]
export type Batch = {
  rootStepId: string; operations: Operation[]
  expectation: { kind: 'interaction'; opIds: string[] } | { kind: 'matrix_result'; opIds: string[] } | { kind: 'matrix_only'; reason: string }
}
export type OpResult = { opId: string; status: 'applied' | 'already_applied' | 'rejected' | 'blocked'; code: string | null }
export type Step = {
  id: string; applied: Record<string, { hash: string; entityId: string }>
  requiredInteractions: string[]; deliveredInteractions: string[]; pending: string[]
  questionCount: number; relationBlockers: { opId: string; evidence: Evidence[] | null }[]
  status: 'complete' | 'needs_recovery' | 'not_requested' | 'superseded'
}
export type Receipt = {
  commandId: string; requestHash: string; baseRevision: number; resultRevision: number
  technicalStatus: 'applied' | 'partial' | 'rejected'; facilitationStatus: Step['status']
  dependencyGraph?: { opId: string; dependsOn: string[]; inferredDependsOn: string[]; group: string | null }[]
  atomicGroups?: string[][]
  expectationErrors?: { code: string; opId: string; requiredOperation: string }[]
  admissionProfile?: 'lpm-semantic-admission-1'
  integrityFailure?: { phase: 'final'; entityKind: EntityKind; entityId: string; code: string }
  operations: OpResult[]; localIds: Record<string, string>; sourceId?: string
  planApproval?: { route: 'standard' | 'simple'; inputIds: string[]; inputRevisions: Record<string, number>; evidenceHash: string; assessedRevision: number; simpleConsent: boolean }
}
export type Change = { kind: EntityKind; value: Entity } | { kind: 'source'; value: Source }
export type Event =
  | { type: 'created'; sequence: 0; sessionId: string; language: 'pl' | 'en'; engineVersion: typeof ENGINE_VERSION }
  | { type: 'committed'; sessionId: string; sequence: number; revision: number; commandId: string; changes: Change[]; step: Step | null; receipt: Receipt; proposedBatch?: unknown; controllerRun?: ControllerRun }
export type Session = {
  engineVersion: typeof ENGINE_VERSION; matrix: Matrix
  controllerRuns?: Record<string, ControllerRun>;
  sources: Record<string, Source>; interactions: Record<string, Entity<'interaction'>>; steps: Record<string, Step>
}
export const collectionByKind = { claim: 'claims', thread: 'threads', relation: 'relations', planItem: 'planItems' } as const
export function initialSession(sessionId: string, language: 'pl' | 'en'): Session {
  return { engineVersion: ENGINE_VERSION,
    matrix: { sessionId, language, schemaVersion: 1, matrixRevision: 0, lastEventSequence: 0,
      goal: null, claims: {}, threads: {}, relations: {}, planItems: {}, strategy: null },
    sources: {}, interactions: {}, steps: {} }
}
