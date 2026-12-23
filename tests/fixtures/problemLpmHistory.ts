import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authenticateGuest, createGuestCredential } from '../../src/lib/server/problem-lpm/auth'
import { ENGINE_VERSION, type Session } from '../../src/lib/server/problem-lpm/model'
import { LpmCommandGateway, newSessionId } from '../../src/lib/server/problem-lpm/gateway'
import { SqliteLpmRepository } from '../../src/lib/server/problem-lpm/sqliteRepository'
import { LpmStrategyController } from '../../src/lib/server/problem-lpm/controller'
import { OpenAIControllerProvider } from '../../src/lib/server/problem-lpm/controllerProvider'
import type { AcceptedResultsProjection } from '../../src/lib/server/problem-lpm/acceptedResultsProjection'
import { SEMANTIC_DECISION_SCHEMA, type SemanticDecision } from '../../src/lib/server/problem-lpm/semanticDecision'
import { askDecision, questionItem, semanticDecision } from './problemLpmSemantic'
import { batch, claim, create, planItem, quote, ref, thread } from './problemLpm'

export type HistoryPacket = { matrix: Session['matrix']; latestMessage: Session['sources'][string]; sources: Session['sources']; acceptedHistory: AcceptedResultsProjection; correction: unknown }
export type HistoryStep = (packet: HistoryPacket, body: Record<string, any>) => SemanticDecision

/** Real file-backed Gateway + actual OpenAI request adapter, all HTTP offline.
 * Browser routes can use the same fixture without touching the live API server. */
export function historyHarness() {
  const directory = mkdtempSync(join(tmpdir(), 'lpm-b5-')), file = join(directory, 'lpm.sqlite')
  let repository = new SqliteLpmRepository(file), gateway = new LpmCommandGateway(repository), serial = 0
  const credential = createGuestCredential(), owner = authenticateGuest(credential), id = newSessionId()
  gateway.createSession(owner, { engineVersion: ENGINE_VERSION, sessionId: id, commandId: 'create', language: 'pl' })
  const steps: HistoryStep[] = [], requests: Record<string, any>[] = [], callbackErrors: unknown[] = []
  const provider = new OpenAIControllerProvider({ apiKey: 'offline-b5-key', fetcher: (async (_url, options) => {
    const body = JSON.parse(String(options?.body)), packet: HistoryPacket = JSON.parse(body.messages[1].content)
    requests.push(body)
    let decision: SemanticDecision
    try {
      if (JSON.stringify(body.response_format) !== JSON.stringify({ type: 'json_schema', json_schema: { name: 'lpm_semantic_decision_1', strict: true, schema: SEMANTIC_DECISION_SCHEMA } })) throw Error('UNEXPECTED_RESPONSE_FORMAT')
      const step = steps.shift(); if (!step) throw Error('UNEXPECTED_API_CALL')
      decision = step(packet, body)
    } catch (error) { callbackErrors.push(error); throw error }
    return new Response(JSON.stringify({ model: 'gpt-4.1-mini-2025-04-14', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(decision) } }], usage: { prompt_tokens: 500, completion_tokens: 300 } }))
  }) as typeof fetch })
  const read = () => gateway.read(owner, id)
  const envelope = (commandId = `user_${++serial}`) => ({ engineVersion: ENGINE_VERSION, sessionId: id, commandId, expectedRevision: read().matrix.matrixRevision })
  const say = (content: string, replyToInteractionId: string | null = null, score: number | null = null) => gateway.execute(owner, { ...envelope(), type: 'append_message', content, replyToInteractionId, score })
  const controller = () => new LpmStrategyController(gateway, provider)
  const run = (commandId = `run_${++serial}`, resumeOf: string | null = null) => controller().run(owner, id, commandId, resumeOf)
  const seed = (count = 1, confirmed = false) => {
    const sourceId = say('Ważny jest pomiar siły.').sourceId!, evidence = quote(sourceId, read().sources[sourceId].content)
    const receipt = gateway.applyDecision(owner, { ...envelope(), batch: batch([create('claim', 'basis', claim(evidence)), create('thread', 'thread', thread())], 'seed') })
    const claimId = receipt.localIds.basis, threadId = receipt.localIds.thread
    gateway.execute(owner, { ...envelope(), type: 'review', target: ref('claim', claimId), expectedEntityRevision: read().matrix.claims[claimId].revision, decision: 'accepted' })
    const directions = gateway.applyDecision(owner, { ...envelope(), batch: batch(Array.from({ length: count }, (_, i) => create('planItem', `p_${i}`, { ...planItem(claimId), target: `Cel ${i}`, ...(confirmed ? { status: 'confirmed', distinctnessReason: `Zakres ${i}`, importance: { mode: 'explicit_user', evidence: [evidence], decision: 'important', reason: 'Ważny pomiar' } } : {}) })), 'directions') })
    return { claimId, threadId, planIds: Object.values(directions.localIds) }
  }
  return {
    id, owner, credential, file, read, envelope, say, run, seed, steps, requests, provider, controller,
    get gateway() { return gateway },
    events: () => gateway.events(owner, id), receipts: () => gateway.receipts(owner, id),
    reopen: () => { repository.close(); repository = new SqliteLpmRepository(file); gateway = new LpmCommandGateway(repository) },
    dispose: () => { repository.close(); rmSync(directory, { recursive: true, force: true }); if (callbackErrors.length) throw callbackErrors[0] },
  }
}
export type HistoryHarness = ReturnType<typeof historyHarness>

export function orderedProposal(c: HistoryPacket): SemanticDecision {
  const d = semanticDecision('PROPOSE')
  d.understanding.claims = [{ subject: { new: 'basis' }, content: { kind: 'hypothesis', statement: 'Porównać pomiary', status: 'proposed', evidence: [{ sourceId: c.latestMessage.id, quote: null }] } }]
  d.understanding.planItems = ['A', 'B'].map(name => ({ subject: { new: name }, content: { target: `Kierunek ${name} — oryginał`, basis: [{ kind: 'claim', new: 'basis' }], threads: [], status: 'candidate', importance: null, distinctnessReason: null, mergedInto: null } }))
  d.response = { type: 'directions', planItems: ['B', 'A'].map(name => ({ kind: 'planItem', new: name })), questions: [] }
  return d
}
export function presentExisting(c: HistoryPacket): SemanticDecision {
  const d = semanticDecision('PROPOSE')
  const last = c.acceptedHistory.results.filter(r => r.orderedItems.some(i => i.kind === 'planItem')).at(-1)
  d.response = { type: 'directions', planItems: (last ? last.orderedItems.filter(i => i.kind === 'planItem').map(i => i.id) : Object.keys(c.matrix.planItems)).map(id => ref('planItem', id)), questions: [] }
  return d
}
export function askThree(c: HistoryPacket): SemanticDecision {
  const d = askDecision(); d.understanding.goal!.content.evidence = [{ sourceId: c.latestMessage.id, quote: null }]
  d.response = { type: 'questions', questions: ['Z', 'A', 'M'].map(name => ({ ...questionItem({ kind: 'thread', new: 'pomiar' }, name), text: `Pytanie ${name}?` })) }
  return d
}
