import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { historyHarness, orderedProposal, presentExisting, askThree, type HistoryHarness } from '../../fixtures/problemLpmHistory'
import { questionItem, semanticDecision } from '../../fixtures/problemLpmSemantic'
import { ref } from '../../fixtures/problemLpm'
import { projectAcceptedResults } from '../../../src/lib/server/problem-lpm/acceptedResultsProjection'
import { projectLpmDev } from '../../../src/lib/server/problem-lpm/devProjection'
import { buildControllerContext } from '../../../src/lib/server/problem-lpm/controllerContext'
import { buildLpmSessionExport, renderLpmSessionMarkdown } from '../../../src/lib/server/problem-lpm/devSessionReport'
import { projectAtomicDiagnostics } from '../../../src/lib/server/problem-lpm/atomicDiagnostics'
import { replay } from '../../../src/lib/server/problem-lpm/reducer'

describe('B5 durable shared history — real Controller/Compiler/Integrity/Gateway/file SQLite; offline HTTP', () => {
  let h: HistoryHarness
  beforeEach(() => { h = historyHarness() })
  afterEach(() => h.dispose())
  const history = () => projectAcceptedResults(h.read(), h.events())
  const proposal = async () => { h.say('Chcę porównać dwa pomiary.'); h.steps.push(orderedProposal); const run = await h.run('first'); expect(run.status).toBe('complete'); return run }

  it('PROPOSE B,A → SQLite reload → “ten drugi”: model receives exact shared order and chooses A, backend does not interpret ordinals', async () => {
    await proposal(); const original = history(), [b, a] = original.results[0].orderedItems
    expect([b.content, a.content]).toMatchObject([{ target: 'Kierunek B — oryginał' }, { target: 'Kierunek A — oryginał' }])
    h.reopen(); expect(history()).toEqual(original)
    expect(projectLpmDev(h.read(), h.events()).acceptedHistory).toEqual(original)
    h.say('ten drugi jest ważniejszy')
    expect(Object.values(h.read().sources).at(-1)).not.toHaveProperty('aboutPlanItemId')
    h.steps.push(c => {
      const bounded = h.events().filter(e => e.sequence <= c.acceptedHistory.lastEventSequence)
      expect(c.acceptedHistory).toEqual(projectLpmDev(replay(bounded), bounded).acceptedHistory); expect(c.latestMessage.content).toBe('ten drugi jest ważniejszy')
      expect(c.acceptedHistory.results[0].orderedItems.map(i => i.id)).toEqual([b.id, a.id])
      const d = semanticDecision('PROPOSE'); d.response = { type: 'directions', planItems: [ref('planItem', a.id)], questions: [] }; return d
    })
    expect((await h.run('second')).status).toBe('complete')
    expect(history().results[1].orderedItems[0].id).toBe(a.id); expect(h.requests).toHaveLength(2)
    expect(history().issues).toEqual([]); expect(replay(h.events())).toEqual(h.read())
  })
  it('a later planItem update preserves the original presentation/evidence/order and separates current matrix from history', async () => {
    await proposal(); const original = history().results[0], a = original.orderedItems[1]
    h.say('Zmień zakres A'); h.steps.push(c => {
      const d = presentExisting(c)
      const item = c.matrix.planItems[a.id].data
      d.understanding.planItems = [{ subject: { id: a.id }, content: { ...item, basis: item.basis.map(r => { if (!('id' in r)) throw Error('UNRESOLVED_STORED_REF'); return ref(r.kind, r.id) }), threads: [], importance: null, mergedInto: null, target: 'Kierunek A — nowszy zakres' } }]
      return d
    })
    expect((await h.run('update')).status).toBe('complete')
    h.reopen(); expect(history().results[0]).toEqual(original)
    expect(history().results[1].orderedItems[1].content).toMatchObject({ target: 'Kierunek A — nowszy zakres' })
    const context = buildControllerContext(h.read(), h.read().controllerRuns!.update, 64000, h.events()).packet
    expect(context.matrix.planItems[a.id].data.target).toBe('Kierunek A — nowszy zakres')
    expect(context.acceptedHistory!.results[0]).toEqual(original)
  })
  it('PROPOSE without QuestionItem is an available durable result; existing cards need no rewrite or fabricated interaction', async () => {
    await proposal(); const before = h.read().matrix.planItems
    h.steps.push(presentExisting); expect((await h.run('existing')).status).toBe('complete')
    expect(h.read().matrix.planItems).toEqual(before); expect(h.read().interactions).toEqual({})
    expect(history().results).toHaveLength(2)
    expect(history().results[1]).toMatchObject({ type: 'directions', delivery: { accepted: true, available_to_ui: true, rendered: 'unknown' } })
    expect(history().results[1].orderedItems).toEqual(history().results[0].orderedItems)
  })
  it('ASK three questions, answer one: other two remain open; thread deferral withdraws only unanswered questions', async () => {
    h.say('Opis'); h.steps.push(askThree); expect((await h.run('ask')).status).toBe('complete')
    const original = history().results[0], [z, a, m] = original.orderedItems
    expect(original.orderedItems.map(i => i.content)).toMatchObject([{ text: 'Pytanie Z?' }, { text: 'Pytanie A?' }, { text: 'Pytanie M?' }])
    expect(h.read().steps[h.read().controllerRuns!.ask.rootStepId].questionCount).toBe(3)
    const reply = h.say('Odpowiedź na A', a.id)
    expect(history().questions.find(q => q.id === a.id)).toMatchObject({ status: 'answered', answers: [{ id: reply.sourceId, replyToInteractionId: a.id }] })
    for (const id of [z.id, m.id]) expect(history().questions.find(q => q.id === id)?.status).toBe('open')
    h.steps.push(c => {
      const thread = Object.values(c.matrix.threads)[0], d = semanticDecision('DEEPEN')
      d.understanding.threads = [{ subject: { id: thread.id }, content: { ...thread.data, linked: thread.data.linked.map(r => { if (!('id' in r)) throw Error('UNRESOLVED_STORED_REF'); return ref(r.kind, r.id) }), status: 'deferred', outcome: 'Odłożono zakres', evidence: { retain: true }, triggerEvidence: { retain: true } } }]
      d.response = { type: 'await_user', action: { type: 'review_interpretations', targets: [ref('goal', c.matrix.goal!.id)] } }; return d
    })
    expect((await h.run('defer')).status).toBe('awaiting_review')
    expect(history().questions.find(q => q.id === a.id)?.status).toBe('answered')
    for (const id of [z.id, m.id]) expect(history().questions.find(q => q.id === id)).toMatchObject({ status: 'withdrawn', statusHistory: [{ status: 'open' }, { status: 'withdrawn' }] })
    h.reopen(); expect(history().results[0]).toEqual(original)
  })
  it('reply to a historical question preserves the original result; await_user can reuse an open registered question', async () => {
    h.say('Opis'); h.steps.push(askThree); await h.run('ask')
    const original = history().results[0], q = original.orderedItems[0]
    h.steps.push(c => { const d = semanticDecision('DEEPEN'); d.response = { type: 'await_user', action: { type: 'answer_existing', interactions: [ref('interaction', q.id)] } }; expect(c.acceptedHistory.questions).toHaveLength(3); return d })
    expect((await h.run('await')).status).toBe('complete')
    expect(history().results[1].type).toBe('await_existing'); expect(Object.keys(h.read().interactions)).toHaveLength(3)
    h.reopen(); h.say('Odpowiedź po powrocie', q.id)
    expect(history().results[0]).toEqual(original)
    expect(history().questions.find(item => item.id === q.id)?.answers[0].content).toBe('Odpowiedź po powrocie')
  })
  it('CONFIRM retains exact scale anchors, linked answer and numeric importance evidence without rewriting the question', async () => {
    const seeded = h.seed(), p = seeded.planIds[0]
    h.steps.push(() => { const d = semanticDecision('CONFIRM'), q = questionItem(ref('thread', seeded.threadId)); q.confirmation = { planItem: ref('planItem', p), anchor1: 'Może poczekać', anchor10: 'Kluczowe dla decyzji' }; d.response = { type: 'confirmation', planItems: [ref('planItem', p)], questions: [q] }; return d })
    expect((await h.run('scale')).status).toBe('complete')
    const original = history().results[0], q = original.orderedItems.find(i => i.kind === 'interaction')!
    expect(q.content).toMatchObject({ confirmation: { anchor1: 'Może poczekać', anchor10: 'Kluczowe dla decyzji' } })
    h.say('Ważny mimo oceny 1', q.id, 1)
    h.steps.push(c => {
      const d = semanticDecision('CONFIRM')
      const item = c.matrix.planItems[p].data
      d.understanding.planItems = [{ subject: { id: p }, content: { ...item, basis: item.basis.map(r => { if (!('id' in r)) throw Error('UNRESOLVED_STORED_REF'); return ref(r.kind, r.id) }), threads: [], mergedInto: null, status: 'confirmed', distinctnessReason: 'Osobny zakres', importance: { mode: 'anchored_answer', interaction: ref('interaction', q.id), score: 1, evidence: [{ sourceId: c.latestMessage.id, quote: null }], decision: 'important', reason: 'Wyraźna decyzja użytkownika' } } }]
      d.response = { type: 'confirmation', planItems: [ref('planItem', p)], questions: [] }; return d
    })
    expect((await h.run('importance')).status).toBe('complete')
    expect(h.read().matrix.planItems[p].data.importance).toMatchObject({ mode: 'anchored_answer', score: 1 })
    expect(history().results[0]).toEqual(original); expect(history().questions.find(item => item.id === q.id)?.status).toBe('answered')
  })
  it('review accept/change/reject is chronological, preserves old evidence, and CONTINUE sees exact decisions and corrected current understanding', async () => {
    h.say('Opis pierwotny'); h.steps.push(c => {
      const d = semanticDecision('PROPOSE')
      d.understanding.claims = ['accept', 'change', 'reject'].map(name => ({ subject: { new: name }, content: { kind: 'hypothesis', statement: `Interpretacja ${name}`, status: 'proposed', evidence: [{ sourceId: c.latestMessage.id, quote: null }] } }))
      d.response = { type: 'await_user', action: { type: 'review_interpretations', targets: ['reject', 'change', 'accept'].map(name => ({ kind: 'claim', new: name })) } }; return d
    })
    expect((await h.run('review')).status).toBe('awaiting_review')
    const original = history().results[0], ids = Object.fromEntries(Object.values(h.read().matrix.claims).map(c => [c.data.statement.split(' ')[1], c.id]))
    expect(history().pendingReview.map(t => t.entity.id)).toEqual(original.orderedItems.map(i => i.id))
    for (const decision of ['accept', 'change', 'reject']) {
      const target = ref('claim', ids[decision]), expectedEntityRevision = h.read().matrix.claims[target.id].revision
      h.gateway.execute(h.owner, { ...h.envelope(), target, expectedEntityRevision, ...(decision === 'change' ? { type: 'edit_review', content: 'Poprawiona interpretacja' } : { type: 'review', decision: decision === 'accept' ? 'accepted' : 'rejected' }) })
    }
    expect(history().reviews.map(r => r.action)).toEqual(['accept', 'change', 'reject'])
    expect(history().pendingReview).toEqual([]); expect(history().results[0]).toEqual(original)
    const changed = history().reviews[1]
    expect(changed.before.data.evidence[0].quote).toBe('Opis pierwotny'); expect(changed.after.data.evidence[0].quote).toBe('Poprawiona interpretacja')
    h.reopen(); h.steps.push(c => {
      expect(c.acceptedHistory.reviews.map(r => r.action)).toEqual(['accept', 'change', 'reject'])
      expect(c.matrix.claims[ids.change].data.statement).toBe('Poprawiona interpretacja')
      expect(c.acceptedHistory.results[0]).toEqual(original)
      const d = semanticDecision('PROPOSE'); d.understanding.planItems = [{ subject: { new: 'direction' }, content: { target: 'Po review', basis: [ref('claim', ids.accept)], threads: [], status: 'candidate', importance: null, distinctnessReason: null, mergedInto: null } }]
      d.response = { type: 'directions', planItems: [{ kind: 'planItem', new: 'direction' }], questions: [] }; return d
    })
    expect((await h.run('continue')).status).toBe('complete'); expect(history().results).toHaveLength(2)
  })
  it('rejected decision is absent; manual recovery/retry publishes exactly once and B4 facts survive restart', async () => {
    h.say('Opis'); const invalid = (c: Parameters<typeof orderedProposal>[0]) => { const d = orderedProposal(c); d.understanding.claims[0].content.evidence = [{ sourceId: 'missing', quote: null }]; return d }
    h.steps.push(invalid, invalid); expect((await h.run('failure')).status).toBe('needs_recovery')
    expect(history().results).toEqual([]); expect(history().conversation.filter(e => e.type === 'result')).toEqual([])
    const diagnostics = projectAtomicDiagnostics(h.read()); h.reopen(); expect(projectAtomicDiagnostics(h.read())).toEqual(diagnostics)
    h.steps.push(orderedProposal); const recovered = await h.run('recovery', 'failure')
    expect(recovered.status).toBe('complete'); const before = history(), events = h.events(), facts = projectAtomicDiagnostics(h.read())
    h.reopen(); expect(await h.run('recovery', 'failure')).toEqual(recovered)
    expect(h.events()).toEqual(events); expect(history()).toEqual(before); expect(history().results).toHaveLength(1)
    expect(h.requests).toHaveLength(3); expect(projectAtomicDiagnostics(h.read())).toEqual(facts)
  })
  it.each([['standard', 3], ['simple', 1]] as const)('legal PLAN %s is a history handoff with no artificial question and separate user consent', async (route, count) => {
    const seeded = h.seed(count, true)
    h.steps.push(() => {
      const d = semanticDecision('PLAN'); d.decision.assessment = { route, sufficient: true, reason: 'Wystarczające dane', distinctnessReason: 'Osobne cele', selected: seeded.planIds.map(id => ref('planItem', id)), complexity: route === 'simple' ? { simple: true, reason: 'Mały zakres' } : null, dispositions: [{ target: ref('thread', seeded.threadId), disposition: 'deferred', reason: 'Poza zakresem' }] }
      d.response = { type: 'await_user', action: { type: 'prepare_plan' } }; return d
    })
    expect((await h.run('plan')).status).toBe('complete')
    expect(h.read().interactions).toEqual({}); expect(history().results[0]).toMatchObject({ type: 'handoff', nextAction: { type: 'prepare_plan', route } })
    if (route === 'simple') expect(() => h.gateway.execute(h.owner, { ...h.envelope(), type: 'prepare_plan', route, simpleConsent: false })).toThrow('SIMPLE_CONSENT_REQUIRED')
    h.gateway.execute(h.owner, { ...h.envelope(), type: 'prepare_plan', route, simpleConsent: route === 'simple' })
    expect(history().conversation.at(-1)?.type).toBe('plan_approval')
    h.reopen(); expect(history().results[0].orderedItems.map(i => i.id)).toEqual(seeded.planIds)
  })
  it('UI JSON, actual next Controller request, and safe Markdown/JSON export share the entire exact history', async () => {
    await proposal(); h.reopen(); h.steps.push(c => { const events = h.events().filter(e => e.sequence <= c.acceptedHistory.lastEventSequence); expect(c.acceptedHistory).toEqual(projectLpmDev(replay(events), events).acceptedHistory); return presentExisting(c) }); expect((await h.run('continue')).status).toBe('complete')
    const ui = projectLpmDev(h.read(), h.events()), exported = buildLpmSessionExport(h.read(), h.events(), h.receipts(), { secrets: [h.credential] })
    expect(exported.acceptedHistory).toEqual(ui.acceptedHistory)
    expect(renderLpmSessionMarkdown(exported)).toContain(JSON.stringify(ui.acceptedHistory, null, 2))
    expect(exported.events).toHaveLength(h.events().length)
    expect(exported.runs).toHaveLength(2); expect(JSON.stringify(exported)).not.toContain(h.credential)
    expect(exported.acceptedHistory.coverage).toMatchObject({ completeEventLog: true, historyTruncated: false, omittedResultIds: [] })
  })
  it('missing exact event/version never falls back to current content; incomplete context fails before API with explicit diagnostics', async () => {
    await proposal(); const snapshot = h.read(), events = h.events(), presentation = history().results[0]
    const missing = events.filter(e => e.sequence !== presentation.presentationEventSequence)
    const unavailable = projectAcceptedResults(snapshot, missing)
    expect(unavailable.results).toEqual([]); expect(unavailable.availability[0]).toMatchObject({ accepted: true, available_to_ui: false, rendered: 'unknown' })
    expect(unavailable.issues[0].code).toBe('ACCEPTED_RESULT_EVENT_MISSING')
    expect(() => buildControllerContext(snapshot, snapshot.controllerRuns!.first, 64000, missing)).toThrow('ACCEPTED_RESULT_HISTORY_UNAVAILABLE')
    const altered = structuredClone(events), commit = altered.find(e => e.type === 'committed' && e.sequence === presentation.presentationEventSequence)!
    if (commit.type !== 'committed') throw Error('fixture')
    commit.changes = commit.changes.filter(c => c.kind !== 'planItem')
    expect(projectAcceptedResults(snapshot, altered).results).toEqual([])
    expect(projectAcceptedResults(snapshot, altered).issues.some(i => i.code === 'HISTORICAL_RESULT_VERSION_MISSING')).toBe(true)
    expect(() => buildControllerContext(snapshot, snapshot.controllerRuns!.first, 10, events)).toThrow('CONTEXT_LIMIT')
  })
})
