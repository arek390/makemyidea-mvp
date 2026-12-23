import { controllerCommit } from './controllerLedger.ts'
import type { ControllerAction } from './controllerTypes.ts'
import { randomUUID } from 'node:crypto'
import type { Change, Entity, Event, Principal, Receipt, Session, Source } from './model.ts'
import { ENGINE_VERSION } from './model.ts'
import type { LpmRepository, Commit } from './repository.ts'
import { demand, hash, identifier, integer, keys, oneOf, stableId, text } from './primitives.ts'
import { lookup, reference, validatePlanAssessment } from './integrity.ts'
import { applyCommitted, reduceBatch } from './reducer.ts'

export const newSessionId = () => 'lpm_' + randomUUID()
type Envelope = { engineVersion: typeof ENGINE_VERSION; sessionId: string; commandId: string; expectedRevision: number }
export type UserCommand = Envelope & (
  | { type: 'append_message'; content: string; replyToInteractionId: string | null; score: number | null }
  | { type: 'review'; target: { kind: 'claim' | 'goal'; id: string }; expectedEntityRevision: number; decision: 'accepted' | 'rejected' }
  | { type: 'confirm_direction'; planItemId: string; content: string }
  | { type: 'edit_review'; target: { kind: 'claim' | 'goal'; id: string }; expectedEntityRevision: number; content: string }
  | { type: 'prepare_plan'; route: 'standard' | 'simple'; simpleConsent: boolean }
)
function envelope(raw: Record<string, unknown>) {
  demand(raw.engineVersion === ENGINE_VERSION, 'ENGINE_VERSION_MISMATCH')
  identifier(raw.sessionId); demand(raw.sessionId.startsWith('lpm_'), 'ENGINE_VERSION_MISMATCH')
  identifier(raw.commandId); integer(raw.expectedRevision)
}
function commit(s: Session, commandId: string, requestHash: string, changes: Change[], extra: Partial<Receipt> = {}): Commit {
  const revision = s.matrix.matrixRevision + 1
  const receipt: Receipt = { commandId, requestHash, baseRevision: s.matrix.matrixRevision, resultRevision: revision,
    technicalStatus: 'applied', facilitationStatus: 'not_requested', operations: [], localIds: {}, ...extra }
  const event: Event = { type: 'committed', sessionId: s.matrix.sessionId, commandId, revision, sequence: s.matrix.lastEventSequence + 1, changes, step: null, receipt }
  return { session: applyCommitted(s, event), event, receipt }
}
/** Server application boundary. No HTTP route, client snapshot or legacy runtime is accepted. */
export class LpmCommandGateway<R extends LpmRepository = LpmRepository> {
  private repository: R
  constructor(repository: R) { this.repository = repository }
  createSession(principal: Principal, raw: unknown): ReturnType<R['create']> {
    keys(raw, ['engineVersion', 'sessionId', 'commandId', 'language'])
    demand(raw.engineVersion === ENGINE_VERSION, 'ENGINE_VERSION_MISMATCH')
    identifier(raw.sessionId); identifier(raw.commandId); oneOf(raw.language, ['pl', 'en'])
    return this.repository.create(principal, raw.sessionId, raw.language as 'pl' | 'en', raw.commandId, hash(raw)) as ReturnType<R['create']>
  }
  read(principal: Principal, sessionId: string): ReturnType<R['read']> { return this.repository.read(principal, sessionId) as ReturnType<R['read']> }
  events(principal: Principal, sessionId: string): ReturnType<R['events']> { return this.repository.events(principal, sessionId) as ReturnType<R['events']> }
  receipts(principal: Principal, sessionId: string): ReturnType<R['receipts']> { return this.repository.receipts(principal, sessionId) as ReturnType<R['receipts']> }
  execute(principal: Principal, raw: unknown): ReturnType<R['execute']> {
    keys(raw, ['engineVersion', 'sessionId', 'commandId', 'expectedRevision', 'type'], ['content', 'replyToInteractionId', 'score', 'target', 'expectedEntityRevision', 'decision', 'route', 'simpleConsent', 'planItemId'])
    envelope(raw)
    const base = ['engineVersion', 'sessionId', 'commandId', 'expectedRevision', 'type']
    if (raw.type === 'append_message') {
      keys(raw, [...base, 'content', 'replyToInteractionId', 'score']); text(raw.content)
      if (raw.replyToInteractionId !== null) identifier(raw.replyToInteractionId)
      demand(raw.score === null || (Number.isInteger(raw.score) && Number(raw.score) >= 1 && Number(raw.score) <= 10), 'INVALID_SCORE')
    } else if (raw.type === 'confirm_direction') {
      keys(raw, [...base, 'planItemId', 'content']); identifier(raw.planItemId); text(raw.content)
    } else if (raw.type === 'edit_review') {
      keys(raw, [...base, 'target', 'expectedEntityRevision', 'content']); integer(raw.expectedEntityRevision); text(raw.content)
    } else if (raw.type === 'review') {
      keys(raw, [...base, 'target', 'expectedEntityRevision', 'decision']); integer(raw.expectedEntityRevision); oneOf(raw.decision, ['accepted', 'rejected'])
    } else {
      keys(raw, [...base, 'route', 'simpleConsent']); demand(raw.type === 'prepare_plan', 'INVALID_COMMAND'); oneOf(raw.route, ['standard', 'simple']); demand(typeof raw.simpleConsent === 'boolean', 'INVALID_CONSENT')
    }
    const command = raw as unknown as UserCommand, requestHash = hash(command)
    return this.repository.execute(principal, command.sessionId, command.commandId, requestHash, command.expectedRevision, s => {
      if (command.type === 'append_message') {
        if (command.replyToInteractionId !== null) demand(s.interactions[command.replyToInteractionId], 'UNKNOWN_INTERACTION')
        if (command.score !== null) demand(command.replyToInteractionId && s.interactions[command.replyToInteractionId]?.data.confirmation, 'UNLINKED_NUMERIC_IMPORTANCE')
        const source: Source = { id: stableId(s.matrix.sessionId, 'source', command.commandId), sessionId: s.matrix.sessionId, role: 'user',
          content: command.content, replyToInteractionId: command.replyToInteractionId, score: command.score, sequence: s.matrix.lastEventSequence + 1 }
        return commit(s, command.commandId, requestHash, [{ kind: 'source', value: source }], { sourceId: source.id })
      }
      if (command.type === 'confirm_direction') {
        reference({ kind: 'planItem', id: command.planItemId }, s, ['planItem'])
        const source: Source = { id: stableId(s.matrix.sessionId, 'source', command.commandId), sessionId: s.matrix.sessionId, role: 'user', content: command.content, sequence: s.matrix.lastEventSequence + 1, replyToInteractionId: null, score: null, aboutPlanItemId: command.planItemId }
        return commit(s, command.commandId, requestHash, [{ kind: 'source', value: source }], { sourceId: source.id })
      }
      if (command.type === 'edit_review') {
        const r = reference(command.target, s, ['goal', 'claim']), before = lookup(s, r.kind, r.id)!
        demand(before.revision === command.expectedEntityRevision, 'ENTITY_REVISION_CONFLICT')
        const source: Source = { id: stableId(s.matrix.sessionId, 'source', command.commandId), sessionId: s.matrix.sessionId, role: 'user', content: command.content, sequence: s.matrix.lastEventSequence + 1, replyToInteractionId: null, score: null }
        const value: Entity = { ...before, revision: s.matrix.matrixRevision + 1, eventSequence: source.sequence, review: 'accepted', data: { ...before.data, statement: command.content, evidence: [{ sourceId: source.id, start: 0, end: source.content.length, quote: source.content }] } as Entity['data'] }
        return commit(s, command.commandId, requestHash, [{ kind: 'source', value: source }, { kind: r.kind, value }], { sourceId: source.id })
      }
      if (command.type === 'review') {
        const r = reference(command.target, s, ['goal', 'claim']), before = lookup(s, r.kind, r.id)!
        demand(before.revision === command.expectedEntityRevision, 'ENTITY_REVISION_CONFLICT')
        demand(before.review === 'pending', 'REVIEW_NOT_PENDING')
        const value: Entity = { ...before, revision: s.matrix.matrixRevision + 1, eventSequence: s.matrix.lastEventSequence + 1, review: command.decision }
        return commit(s, command.commandId, requestHash, [{ kind: r.kind, value }])
      }
      demand(!Object.values(s.controllerRuns || {}).some(r => ['running', 'needs_recovery'].includes(r.status)), 'CONTROLLER_NEEDS_RECOVERY')
      const strategy = s.matrix.strategy
      demand(strategy?.data.mode === 'PLAN' && strategy.revision === s.matrix.matrixRevision, 'STALE_OR_MISSING_ASSESSMENT')
      validatePlanAssessment(s, strategy.data.assessment)
      const assessment = strategy.data.assessment!
      demand(assessment.route === command.route, 'PLAN_ROUTE_MISMATCH')
      demand(command.route !== 'simple' || command.simpleConsent, 'SIMPLE_CONSENT_REQUIRED')
      demand(!Object.values(s.steps).some(step => step.status === 'needs_recovery'), 'FACILITATION_NEEDS_RECOVERY')
      const inputIds = assessment.selected.map(r => { demand('id' in r, 'INVALID_REFERENCE'); return r.id })
      return commit(s, command.commandId, requestHash, [], { planApproval: { route: command.route, inputIds,
        inputRevisions: Object.fromEntries(inputIds.map(id => [id, s.matrix.planItems[id].revision])),
        evidenceHash: hash({ sources: s.sources, claims: s.matrix.claims, relations: s.matrix.relations }),
        assessedRevision: s.matrix.matrixRevision, simpleConsent: command.simpleConsent } })
    }) as ReturnType<R['execute']>
  }
  /** Internal coordinator commands; never route arbitrary HTTP payloads here. */
  recordController(principal: Principal, sessionId: string, commandId: string, expectedRevision: number, action: ControllerAction): ReturnType<R['execute']> {
    identifier(commandId); integer(expectedRevision)
    const requestHash = hash(action)
    return this.repository.execute(principal, sessionId, commandId, requestHash, expectedRevision, s => controllerCommit(s, commandId, requestHash, action)) as ReturnType<R['execute']>
  }
  /** Trusted server Controller adapter entry, never dispatch this from a user's command type. */
  applyDecision(principal: Principal, raw: unknown): ReturnType<R['execute']> {
    keys(raw, ['engineVersion', 'sessionId', 'commandId', 'expectedRevision', 'batch']); envelope(raw)
    const commandId = raw.commandId as string, requestHash = hash(raw)
    return this.repository.execute(principal, raw.sessionId as string, commandId, requestHash, raw.expectedRevision as number,
      s => reduceBatch(s, raw.batch, commandId, requestHash)) as ReturnType<R['execute']>
  }
}
