import type { Batch, ClaimData, EntityKind, DataByKind, Evidence, Operation, ThreadData, InteractionData, PlanItemData, StrategyData } from '../../src/lib/server/problem-lpm/model'
export const ref = <K extends EntityKind>(kind: K, id: string) => ({ kind, id })
export const local = <K extends EntityKind>(kind: K, name: string) => ({ kind, local: name })
export const quote = (sourceId: string, content: string): Evidence => ({ sourceId, start: 0, end: content.length, quote: content })
export const claim = (e: Evidence): ClaimData => ({ kind: 'hypothesis', statement: 'Pomiar może wymagać rozdzielenia sił.', evidence: [e], status: 'proposed' })
export const thread = (): ThreadData => ({ focus: 'Pomiar siły osiowej', status: 'active', linked: [], outcome: null, evidence: [], reopenReason: null, triggerEvidence: [] })
export const question = (threadId: string): InteractionData => ({ kind: 'question', text: 'Jak mierzysz siłę?', thread: local('thread', threadId), tests: [], intent: 'Sprawdź metodę', expectedInformationGain: 'Opis metody', noveltyReason: 'Pierwsze pytanie', previousInteractions: [], confirmation: null })
export const planItem = (basisId: string): PlanItemData => ({ target: 'Porównać metody pomiaru', basis: [ref('claim', basisId)], threads: [], status: 'candidate', importance: null, distinctnessReason: null, mergedInto: null })
export const strategy = (): StrategyData => ({ mode: 'ASK', focus: [], reason: 'Poznać pomiar', expectedProgress: 'Metoda', observedProgress: 'Znamy cel', unresolvedNeeds: [], assessment: null })
export function create<K extends EntityKind>(entity: K, name: string, data: DataByKind[K], group: string | null = null): Operation { return { type: 'create', opId: name, entity, local: name, data, dependsOn: [], group } as Operation }
export function update<K extends EntityKind>(entity: K, id: string, expectedRevision: number, changes: Partial<DataByKind[K]>, opId = 'update'): Operation { return { type: 'update', entity, target: ref(entity, id), expectedRevision, changes, opId, dependsOn: [], group: null } as Operation }
export function batch(operations: Operation[], rootStepId = 'step', interactionIds: string[] = []): Batch { return { operations, rootStepId, expectation: interactionIds.length ? { kind: 'interaction', opIds: interactionIds } : { kind: 'matrix_only', reason: 'Porządkowanie matrycy' } } }
