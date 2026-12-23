import { initialSession, type Entity, type Session, type PlanItemData } from '../../src/lib/server/problem-lpm/model'
import type { SemanticDecision, SemanticContent, QuestionItem, SemanticRef } from '../../src/lib/server/problem-lpm/semanticDecision'
import { quote, thread } from './problemLpm'

export function semanticSeed(): Session {
  const s = initialSession('lpm_semantic_test', 'pl')
  s.sources.source_1 = { id: 'source_1', sessionId: s.matrix.sessionId, role: 'user', content: 'Chcę zmierzyć siłę zacisku.', sequence: 1, replyToInteractionId: null, score: null }
  return s
}
export function questionItem(thread: SemanticRef<'thread'> = { kind: 'thread', id: 'thread_1' }, name = 'metoda'): QuestionItem {
  return { name, text: 'Jak obecnie mierzysz siłę?', thread, tests: [], intent: 'Poznać metodę pomiaru', expectedInformationGain: 'Obecna metoda', noveltyReason: 'Nie pytano o metodę', previousInteractions: [], confirmation: null }
}
export function semanticThreadContent(): SemanticContent<'thread', false> { return { ...thread(), linked: [], evidence: [], triggerEvidence: [] } }
export function semanticDecision(mode: SemanticDecision['decision']['strategy'] = 'DEEPEN'): SemanticDecision {
  return { understanding: { goal: null, claims: [], threads: [], relations: [], planItems: [] }, decision: { strategy: mode, focus: [], reason: 'Poznać sposób pomiaru', expectedProgress: 'Poznamy metodę', observedProgress: 'Znamy cel', unresolvedNeeds: ['Metoda pomiaru'], assessment: null }, response: { type: 'questions', questions: [questionItem()] } }
}
export function askDecision(): SemanticDecision {
  const d = semanticDecision('ASK')
  d.understanding.goal = { subject: { new: 'cel' }, content: { statement: 'Zmierzyć siłę zacisku', successCriterion: 'Uzyskać pomiar siły', evidence: [{ sourceId: 'source_1', quote: null }] } }
  d.understanding.threads = [{ subject: { new: 'pomiar' }, content: { ...thread(), linked: [{ kind: 'goal', new: 'cel' }] } }]
  d.decision.focus = [{ kind: 'thread', new: 'pomiar' }]
  d.response = { type: 'questions', questions: [questionItem({ kind: 'thread', new: 'pomiar' })] }
  return d
}
function entity<K extends 'claim' | 'thread' | 'planItem'>(id: string, data: Entity<K>['data']): Entity<K> { return { id, data, revision: 2, eventSequence: 2 } }
export function existingSeed(count = 1, confirmed = false): Session {
  const s = semanticSeed(), evidence = [quote('source_1', s.sources.source_1.content)]
  s.matrix.matrixRevision = 4; s.matrix.lastEventSequence = 4
  s.matrix.claims.claim_1 = { ...entity<'claim'>('claim_1', { kind: 'hypothesis', statement: 'Metoda wymaga sprawdzenia', evidence, status: 'supported' }), review: 'accepted' }
  s.matrix.threads.thread_1 = entity<'thread'>('thread_1', thread())
  for (let i = 1; i <= count; i++) s.matrix.planItems[`direction_${i}`] = entity<'planItem'>(`direction_${i}`, {
    target: `Metoda ${i}`, basis: [{ kind: 'claim', id: 'claim_1' }], threads: [], status: confirmed ? 'confirmed' : 'candidate',
    importance: confirmed ? { mode: 'explicit_user', evidence, decision: 'important', reason: 'Użytkownik potwierdził znaczenie' } : null,
    distinctnessReason: confirmed ? `Odrębny zakres ${i}` : null, mergedInto: null,
  })
  return s
}
export function candidateContent(): SemanticContent<'planItem', false> {
  return { target: 'Porównać pomiar mechaniczny i elektryczny', basis: [{ kind: 'claim', id: 'claim_1' }], threads: [], status: 'candidate', importance: null, distinctnessReason: null, mergedInto: null }
}
export function proposeDecision(): SemanticDecision {
  const d = semanticDecision('PROPOSE')
  d.understanding.planItems = [{ subject: { new: 'porównanie' }, content: candidateContent() }]
  d.response = { type: 'directions', planItems: [{ kind: 'planItem', new: 'porównanie' }], questions: [] }
  return d
}
export function confirmDecision(s: Session): SemanticDecision {
  const d = semanticDecision('CONFIRM')
  d.understanding.planItems = [{ subject: { id: 'direction_1' }, content: { ...s.matrix.planItems.direction_1.data as PlanItemData,
    basis: [{ kind: 'claim', id: 'claim_1' }], threads: [], mergedInto: null, status: 'confirmed', distinctnessReason: 'Odrębny zakres pomiaru',
    importance: { mode: 'explicit_user', evidence: [{ sourceId: 'source_1', quote: null }], decision: 'important', reason: 'Użytkownik potwierdził znaczenie' } } }]
  d.response = { type: 'confirmation', planItems: [{ kind: 'planItem', id: 'direction_1' }], questions: [] }
  return d
}
export function planDecision(s: Session, route: 'simple' | 'standard'): SemanticDecision {
  const d = semanticDecision('PLAN')
  d.decision.assessment = { route, sufficient: true, reason: 'Wystarczające informacje', distinctnessReason: 'Odrębne zakresy', selected: Object.keys(s.matrix.planItems).map(id => ({ kind: 'planItem', id })), complexity: route === 'simple' ? { simple: true, reason: 'Ograniczony problem' } : null,
    dispositions: [{ target: { kind: 'thread', id: 'thread_1' }, disposition: 'deferred', reason: 'Poza zakresem planu' }] }
  d.response = { type: 'await_user', action: { type: 'prepare_plan' } }
  return d
}
export function replacementDecision(s: Session, promote = true): SemanticDecision {
  s.sources.source_2 = { ...s.sources.source_1, id: 'source_2', sequence: 2, content: 'Nowszy pomiar siły.' }
  const d = semanticDecision(promote ? 'CONFIRM' : 'PROPOSE')
  d.understanding.claims = [{ subject: { new: 'nowszy' }, content: { kind: 'hypothesis', statement: 'Nowa podstawa pomiaru', status: 'proposed', evidence: [{ sourceId: 'source_2', quote: null }] } }]
  d.understanding.relations = [{ subject: { new: 'zastąpienie' }, content: { kind: 'replacement', endpoints: [{ kind: 'claim', id: 'claim_1' }, { kind: 'claim', new: 'nowszy' }], evidence: [{ sourceId: 'source_1', quote: null }, { sourceId: 'source_2', quote: null }], reason: 'Użytkownik skorygował pomiar', status: 'open', resolutionEvidence: [] } }]
  if (promote) {
    d.understanding.planItems = confirmDecision(s).understanding.planItems
    const importance = d.understanding.planItems[0].content.importance
    if (importance && importance.mode !== 'contradiction') importance.evidence = [{ sourceId: 'source_2', quote: null }]
  }
  d.response = { type: promote ? 'confirmation' : 'directions', planItems: [{ kind: 'planItem', id: 'direction_1' }], questions: [] }
  return d
}
