import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { projectAcceptedResults } from '../../src/lib/server/problem-lpm/acceptedResultsProjection'
import { buildControllerContext } from '../../src/lib/server/problem-lpm/controllerContext'
import { controllerCommit } from '../../src/lib/server/problem-lpm/controllerLedger'
import { OpenAIControllerProvider } from '../../src/lib/server/problem-lpm/controllerProvider'
import { applyCommitted } from '../../src/lib/server/problem-lpm/reducer'
import { ENGINE_VERSION, initialSession, type Event } from '../../src/lib/server/problem-lpm/model'
import { hash } from '../../src/lib/server/problem-lpm/primitives'
import { ConversationHistory } from '../../dev/lpm-ui/ConversationHistory'
import { orderedProposal, askThree } from '../fixtures/problemLpmHistory'

/** Pure ledger/reducer fixture: no database/commit/network/browser claim. */
function fixture(questions = false) {
  let s = initialSession('lpm_pure_history', 'pl')
  const events: Event[] = [{ type: 'created', engineVersion: ENGINE_VERSION, sessionId: s.matrix.sessionId, language: 'pl', sequence: 0 }]
  const source: Extract<Event, { type: 'committed' }> = { type: 'committed', sessionId: s.matrix.sessionId, sequence: 1, revision: 1, commandId: 'source', step: null,
    changes: [{ kind: 'source', value: { id: 'source_1', sessionId: s.matrix.sessionId, sequence: 1, content: 'Opis 🙂\r\n\t  ', role: 'user', score: null, replyToInteractionId: null } }],
    receipt: { commandId: 'source', requestHash: 'hash', baseRevision: 0, resultRevision: 1, technicalStatus: 'applied', facilitationStatus: 'not_requested', operations: [], localIds: {} } }
  events.push(source); s = applyCommitted(s, source)
  const commit = (name: string, action: Parameters<typeof controllerCommit>[3]) => { const c = controllerCommit(s, name, name, action); events.push(c.event); s = c.session }
  commit('begin', { type: 'begin', runId: 'run', resumeOf: null, now: 0, deadlineAt: 45000 })
  const run = s.controllerRuns!.run
  const request = new OpenAIControllerProvider({ apiKey: 'offline' }).prepare(buildControllerContext(s, run, 64000, events).messages, run.versions)
  commit('reserve', { type: 'reserve', runId: run.id, now: 1, model: 'gpt-4.1-mini', reservationUsd: request.reservationUsd, request, maxCalls: 6, maxCostUsd: 0.25 })
  const decision = (questions ? askThree : orderedProposal)({ matrix: s.matrix, sources: s.sources, latestMessage: s.sources.source_1, acceptedHistory: projectAcceptedResults(s, events), correction: null })
  commit('finish', { type: 'finish', runId: run.id, attempt: 1, now: 2, decision: null, result: { content: JSON.stringify(decision), actualModel: 'offline', elapsedMs: 1, finishReason: 'stop', usage: { input: null, output: null, cachedInput: null, reasoning: null }, costUsd: null, error: null, failureClass: null } })
  expect(s.controllerRuns!.run.status).toBe('complete')
  const event = events.at(-1)!; if (event.type !== 'committed') throw Error('fixture')
  return { s, events, event }
}

describe('B5 pure accepted historical projection and React markup (not browser E2E)', () => {
  it('is deterministic, read-only and independent of current planItem text/status; exact order and availability are preserved', () => {
    const { s, events } = fixture(), input = hash({ s, events }), history = projectAcceptedResults(s, events)
    expect(history).toEqual(projectAcceptedResults(s, [...events].reverse()))
    expect(hash({ s, events })).toBe(input)
    const [b, a] = history.results[0].orderedItems
    expect([b.content, a.content]).toMatchObject([{ target: 'Kierunek B — oryginał' }, { target: 'Kierunek A — oryginał' }])
    s.matrix.planItems[a.id].data.target = 'Aktualnie zmieniony A'; s.matrix.planItems[a.id].revision++
    expect(projectAcceptedResults(s, events).results).toEqual(history.results)
    history.results[0].orderedItems.splice(0)
    expect(projectAcceptedResults(s, events).results[0].orderedItems).toHaveLength(2)
  })
  it('a complete run or parsed response without an accepted manifest publishes no semantic cards or questions', () => {
    const { s, events, event } = fixture(true)
    delete event.controllerRun!.attempts[0].semantic!.acceptedResult
    delete s.controllerRuns!.run.attempts[0].semantic!.acceptedResult
    const history = projectAcceptedResults(s, events)
    expect(history.results).toEqual([]); expect(history.questions).toEqual([])
    expect(history.conversation.map(e => e.type)).toEqual(['source'])
    expect(history.issues).toHaveLength(1); expect(history.issues[0].code).toBe('ACCEPTED_RESULT_MANIFEST_MISSING')
    expect(() => buildControllerContext(s, s.controllerRuns!.run, 64000, events)).toThrow('ACCEPTED_RESULT_HISTORY_UNAVAILABLE')
    expect(Object.keys(s.interactions)).toHaveLength(3) // no destructive action by the read model
  })
  it('rejected receipt/pending step cannot authorize a manifest or leak its questions as a fallback', () => {
    const { s, events, event } = fixture(true)
    event.receipt.technicalStatus = 'rejected'
    const history = projectAcceptedResults(s, events)
    expect(history.results).toEqual([]); expect(history.questions).toEqual([])
    expect(history.availability[0]).toMatchObject({ accepted: false, available_to_ui: false, reason: 'UNCOMMITTED_RESULT_MANIFEST' })
  })
  it('missing historical version fails visibly despite a matching current object; no fallback', () => {
    const { s, events, event } = fixture(), original = projectAcceptedResults(s, events).results[0]
    event.changes = event.changes.filter(c => c.value.id !== original.orderedItems[0].id)
    const history = projectAcceptedResults(s, events)
    expect(s.matrix.planItems[original.orderedItems[0].id]).toBeDefined()
    expect(history.results).toEqual([]); expect(history.availability[0].accepted).toBe(true)
    expect(history.issues[0].code).toBe('HISTORICAL_RESULT_VERSION_MISSING')
  })
  it('omitted control-only event is explicitly incomplete and cannot silently shorten Controller history', () => {
    const { s, events } = fixture(), incomplete = events.filter(e => e.sequence !== 2)
    expect(projectAcceptedResults(s, incomplete).coverage).toMatchObject({ completeEventLog: false, historyTruncated: false })
    expect(() => buildControllerContext(s, s.controllerRuns!.run, 64000, incomplete)).toThrow('ACCEPTED_RESULT_HISTORY_UNAVAILABLE')
    expect(() => buildControllerContext(s, s.controllerRuns!.run, 64000, [])).toThrow('ACCEPTED_RESULT_HISTORY_UNAVAILABLE')
  })
  it('future events are snapshot bounded; foreign events are excluded and reported', () => {
    const { s, events, event } = fixture(), original = projectAcceptedResults(s, events)
    const future = { ...event, sequence: event.sequence + 1, revision: event.revision + 1 }
    expect(projectAcceptedResults(s, [...events, future])).toEqual(original)
    const mixed = projectAcceptedResults(s, [...events, { ...event, sessionId: 'lpm_foreign' }])
    expect(mixed.results).toEqual(original.results); expect(mixed.issues[0].code).toBe('HISTORY_SESSION_MISMATCH')
  })
  it('duplicate presentation is not republished and conflicting snapshot manifest yields a diagnostic', () => {
    const { s, events, event } = fixture()
    expect(projectAcceptedResults(s, [...events, event]).results).toHaveLength(1)
    s.controllerRuns = structuredClone(s.controllerRuns)
    s.controllerRuns!.run.attempts[0].semantic!.acceptedResult!.orderedItems.reverse()
    const history = projectAcceptedResults(s, events)
    expect(history.results[0].orderedItems[0].content).toMatchObject({ target: 'Kierunek B — oryginał' })
    expect(history.issues[0].code).toBe('CONFLICTING_RESULT_MANIFEST')
  })
  it('actual conversation component renders B,A historical content with stable controls even when current A changed', () => {
    const { s, events } = fixture(), history = projectAcceptedResults(s, events), a = history.results[0].orderedItems[1]
    s.matrix.planItems[a.id].data.target = 'Nowa wersja A'; s.matrix.planItems[a.id].revision++
    const html = renderToStaticMarkup(createElement(ConversationHistory, { history, matrix: s.matrix, disabled: false, onReply: () => {}, onDirection: () => {}, onPlan: () => {} }))
    expect(html.indexOf('Kierunek B — oryginał')).toBeLessThan(html.indexOf('Kierunek A — oryginał'))
    expect(html).toContain(`<ol class="presented-items">`); expect(html).toContain(`data-plan-item-id="${a.id}"`)
    expect(html).not.toContain('Nowa wersja A'); expect(html).toContain('bieżąca wersja jest w panelu LPM')
  })
  it('actual question component shows all three exact formal texts without constructing any new question', () => {
    const { s, events } = fixture(true), history = projectAcceptedResults(s, events)
    const html = renderToStaticMarkup(createElement(ConversationHistory, { history, matrix: s.matrix, disabled: true, onReply: () => {}, onDirection: () => {}, onPlan: () => {} }))
    expect(html.indexOf('Pytanie Z?')).toBeLessThan(html.indexOf('Pytanie A?'))
    expect(html.indexOf('Pytanie A?')).toBeLessThan(html.indexOf('Pytanie M?'))
    expect(html.match(/data-question-id=/g)).toHaveLength(3)
    expect(html.match(/Stan pytania: open/g)).toHaveLength(3)
  })
})
