import { beforeEach, describe, expect, it, vi } from 'vitest'
import { admitSemanticOutput, contradictionEligibility, evidenceEligibility, resolveSource } from '../../src/lib/server/makemyproblem-v2/problemV2Evidence.js'
import { createProblemV2Session, readProblemV2Session } from '../../src/lib/server/makemyproblem-v2/problemV2Session.js'
import { runProblemV2 } from '../../src/lib/server/makemyproblem-v2/problemV2Flow.js'
import { buildFacilitatorContext, facilitatorPrompt } from '../../src/lib/server/makemyproblem-v2/problemV2Facilitator.js'
import { interpretProblemV2Message } from '../../src/lib/server/makemyproblem-v2/problemV2Interpreter.js'
import { userAddressInstruction } from '../../src/lib/server/makemyproblem-v2/problemV2Llm.js'
import { clarifyProblemV2Question } from '../../src/lib/server/makemyproblem-v2/problemV2Clarification.js'

const { router } = vi.hoisted(() => ({ router: vi.fn() }))
vi.mock('../../llm/llmRouter.mjs', () => ({ runLlmTask: router }))
const now = '2026-09-26T10:00:00Z'
const options = { apiKey: 'test', aiSupportEnabled: true }
const ref = (messageId, quote) => ({ messageId, quote })
const message = (id, content, role = 'user', kind = 'substantive') => ({ id, content, role, kind, createdAt: now, replyToQuestionId: null })
const output = (extra = {}) => ({ contradictions: [], supersessions: [], inconsistencies: [], resolutions: [], questions: [{ text: 'What prevents the required behavior?' }], exploredAreas: [], ...extra })
const sessionWith = (...messages) => ({ ...createProblemV2Session(), messages })
const reporting = () => sessionWith(message('u1', 'The operator should report a problem. The operator currently has no possibility to report it.'))
const candidate = () => ({
  sideA: 'The operator should report a problem.', sideB: 'The operator currently has no possibility to report it.',
  reason: 'The current process blocks the required reporting.',
  evidenceForSideA: [ref('u1', 'The operator should report a problem.')],
  evidenceForSideB: [ref('u1', 'The operator currently has no possibility to report it.')],
})
function respond(data) {
  router.mockImplementationOnce(async (args) => {
    const result = typeof data === 'function' ? data(JSON.parse(args.input)) : data
    const content = JSON.stringify(result)
    args.onRawResponse({ content })
    return { ok: true, data: args.parseResponse(content), meta: { tokens: { input: 10, output: 10 } } }
  })
}
beforeEach(() => router.mockReset())

// These tests exercise deterministic admission with controlled model proposals.
// They do not claim to measure live model entailment/correction accuracy.
describe('statement source references', () => {
  it('resolves exact stored text including whitespace without using model offsets', () => {
    const session = sessionWith(message('u1', 'The limit  is 200 g.\nThe enclosure is red.'))
    expect(resolveSource(session, ref('u1', 'The limit  is 200 g.')).start).toBe(0)
    expect(() => resolveSource(session, ref('u1', 'The limit is 200 g.'))).toThrow('SOURCE_QUOTE_NOT_FOUND')
    expect(() => resolveSource(session, { ...ref('u1', 'The enclosure is red.'), start: 0 })).toThrow('INVALID_SOURCE_REFERENCE')
  })
  it.each([
    [ref('unknown', 'Text.'), 'UNKNOWN_SOURCE_MESSAGE'],
    [ref('a1', 'Keep costs low.'), 'SOURCE_NOT_USER'],
    [ref('u1', 'Not present.'), 'SOURCE_QUOTE_NOT_FOUND'],
    [ref('u1', '200 g'), 'AMBIGUOUS_SOURCE_QUOTE'],
    [ref('u1', ''), 'INVALID_SOURCE_REFERENCE'],
  ])('rejects unsafe reference %j', (source, reason) => {
    const session = sessionWith(message('u1', 'Maximum 200 g; minimum 200 g.'), message('a1', 'Keep costs low.', 'assistant'))
    expect(() => resolveSource(session, source)).toThrow(reason)
  })
  it('requires provenance for both sides and rejects an invented cost side', () => {
    const session = sessionWith(message('u1', 'Automation is allowed.'))
    const proposal = { ...candidate(), sideA: 'Automation is allowed.', sideB: 'Implementation cost must remain low.', evidenceForSideA: [ref('u1', 'Automation is allowed.')], evidenceForSideB: [ref('u1', 'Implementation cost must remain low.')] }
    const result = admitSemanticOutput(session, output({ contradictions: [proposal, { ...proposal, evidenceForSideB: [] }] }))
    expect(result.state.contradictions).toEqual([])
    expect(result.rejected.map((item) => item.reason)).toEqual(['SOURCE_QUOTE_NOT_FOUND', 'MISSING_EVIDENCE'])
  })
  it('does not admit assistant suggestions, but permits a later user adoption as evidence', () => {
    const session = reporting()
    session.messages.push(message('a1', 'An additional reporting step is forbidden.', 'assistant'))
    let result = admitSemanticOutput(session, output({ contradictions: [{ ...candidate(), evidenceForSideB: [ref('a1', 'An additional reporting step is forbidden.')] }] }))
    expect(result.rejected[0].reason).toBe('SOURCE_NOT_USER')
    session.messages.push(message('u2', 'An additional reporting step is forbidden.'))
    result = admitSemanticOutput(session, output({ contradictions: [{ ...candidate(), sideB: 'An additional reporting step is forbidden.', evidenceForSideB: [ref('u2', 'An additional reporting step is forbidden.')] }] }))
    expect(result.admittedIds).toHaveLength(1)
  })
})

describe('corrections, consistency and persistent evidence', () => {
  it('admits two-sided evidence and keeps identity on omission and exact duplicate proposals', () => {
    const initial = admitSemanticOutput(reporting(), output({ contradictions: [candidate()] }), now)
    expect(initial.admittedIds).toHaveLength(1)
    const later = admitSemanticOutput(initial.state, output())
    const duplicate = admitSemanticOutput(later.state, output({ contradictions: [candidate()] }))
    expect(duplicate.state.contradictions).toEqual(initial.state.contradictions)
    expect(duplicate.admittedIds).toEqual([])
    expect(contradictionEligibility(duplicate.state, duplicate.state.contradictions[0]).current).toBe(true)
  })
  it('selectively supersedes weight, preserving red enclosure and battery evidence', () => {
    const session = sessionWith(message('u1', 'Maximum weight is 200 g. Enclosure must be red. Battery operation is required.'), message('u2', 'I gave the wrong weight. Maximum weight is 500 g.'))
    const oldSource = ref('u1', 'Maximum weight is 200 g.'), newSource = ref('u2', 'Maximum weight is 500 g.')
    const result = admitSemanticOutput(session, output({ supersessions: [{ oldSource, newSource }] }))
    expect(evidenceEligibility(result.state, oldSource).eligible).toBe(false)
    expect(evidenceEligibility(result.state, newSource).eligible).toBe(true)
    expect(evidenceEligibility(result.state, ref('u1', 'Enclosure must be red.')).eligible).toBe(true)
    expect(evidenceEligibility(result.state, ref('u1', 'Battery operation is required.')).eligible).toBe(true)
    // Neither a shortened quote nor a wider quote can bypass invalidation.
    expect(evidenceEligibility(result.state, ref('u1', '200 g')).eligible).toBe(false)
    expect(evidenceEligibility(result.state, ref('u1', session.messages[0].content)).eligible).toBe(false)
    expect(readProblemV2Session(result.state).supersessions).toEqual(result.state.supersessions)
  })
  it('keeps a historical contradiction when evidence is superseded, and rejects reuse in the same turn', () => {
    const initial = admitSemanticOutput(reporting(), output({ contradictions: [candidate()] })).state
    initial.messages.push(message('u2', 'Correction: the operator now has a reporting channel.'))
    const correction = { oldSource: candidate().evidenceForSideB[0], newSource: ref('u2', 'Correction: the operator now has a reporting channel.') }
    const result = admitSemanticOutput(initial, output({ supersessions: [correction], contradictions: [candidate()] }))
    expect(result.state.contradictions).toEqual(initial.contradictions)
    expect(contradictionEligibility(result.state, result.state.contradictions[0]).current).toBe(false)
    expect(result.rejected[0].reason).toContain('INELIGIBLE_EVIDENCE:superseded:')
    expect(readProblemV2Session(result.state).contradictions[0].current).toBe(false)
  })
  it('blocks both unexplained alternatives, without newest-wins or a problem contradiction', () => {
    const session = sessionWith(message('u1', 'Maximum weight is 200 g.'), message('u2', 'Maximum weight is 500 g.'))
    const sources = session.messages.map((item) => ref(item.id, item.content))
    const result = admitSemanticOutput(session, output({ inconsistencies: [{ sources, question: 'Which weight limit is current?' }] }))
    expect(result.state.supersessions).toEqual([])
    expect(result.state.contradictions).toEqual([])
    expect(result.state.inconsistencies[0].resolution).toBeNull()
    sources.forEach((source) => expect(evidenceEligibility(result.state, source).eligible).toBe(false))
  })
  it('disputes existing evidence; substantive compatible-context resolution restores eligibility', () => {
    const initial = admitSemanticOutput(reporting(), output({ contradictions: [candidate()] })).state
    initial.messages.push(message('u2', 'The operator can already report problems.'))
    const disputed = admitSemanticOutput(initial, output({ inconsistencies: [{ sources: [candidate().evidenceForSideB[0], ref('u2', initial.messages[1].content)], question: 'Which operating condition are you describing?' }] })).state
    expect(contradictionEligibility(disputed, disputed.contradictions[0]).current).toBe(false)
    disputed.messages.push(message('u3', 'The reporting channel exists only after completing the operation; reporting during the operation is blocked.'))
    const resolved = admitSemanticOutput(disputed, output({ resolutions: [{ issueId: disputed.inconsistencies[0].id, evidence: [ref('u3', disputed.messages.at(-1).content)], explanation: 'The two observations concern different stages.' }] })).state
    expect(resolved.inconsistencies[0].resolution.evidence[0].messageId).toBe('u3')
    expect(contradictionEligibility(resolved, resolved.contradictions[0]).current).toBe(true)
    expect(resolved.contradictions[0].id).toBe(initial.contradictions[0].id)
  })
  it('rejects stale resolution evidence and no_information even if the model proposes resolution', () => {
    const session = sessionWith(message('u1', 'Limit is 200 g.'), message('u2', 'Limit is 500 g.'))
    const state = admitSemanticOutput(session, output({ inconsistencies: [{ sources: session.messages.map((item) => ref(item.id, item.content)), question: 'Which limit is current?' }] })).state
    state.messages.push(message('u3', "I don't know", 'user', 'no_information'))
    for (const evidence of [[ref('u3', "I don't know")], [ref('u2', 'Limit is 500 g.')]]) {
      const result = admitSemanticOutput(state, output({ resolutions: [{ issueId: state.inconsistencies[0].id, evidence, explanation: 'Resolved' }] }))
      expect(result.relationErrors).toHaveLength(1)
      expect(result.state.inconsistencies[0].resolution).toBeNull()
    }
  })
  it('rejects ambiguous correction targets and malformed updates without admitting candidates', () => {
    const session = reporting()
    session.messages.push(message('u2', 'The operator has a reporting channel.'))
    const result = admitSemanticOutput(session, output({ supersessions: [{ oldSource: ref('missing', 'unknown'), newSource: ref('u2', session.messages[1].content) }], contradictions: [candidate()] }))
    expect(result.state.supersessions).toEqual([])
    expect(result.rejected[0].reason).toBe('UNSAFE_SEMANTIC_UPDATES')
    expect(result.relationErrors[0].reason).toBe('UNKNOWN_SOURCE_MESSAGE')
  })
  it('rejects unsupported stored references rather than trusting client currentness', () => {
    const state = admitSemanticOutput(reporting(), output({ contradictions: [candidate()] })).state
    state.contradictions[0].evidenceForSideA[0].quote = 'invented source'
    expect(() => readProblemV2Session(state)).toThrow('INVALID_SESSION')
  })
  it('does not partially choose a replacement from conflicting semantic updates', () => {
    const session = sessionWith(message('u1', 'Limit is 200 g.'), message('u2', 'Limit is 500 g. Limit is 700 g.'))
    const oldSource = ref('u1', 'Limit is 200 g.')
    const result = admitSemanticOutput(session, output({ supersessions: [
      { oldSource, newSource: ref('u2', 'Limit is 500 g.') },
      { oldSource, newSource: ref('u2', 'Limit is 700 g.') },
    ] }))
    expect(result.relationErrors[0].reason).toBe('CONFLICTING_SUPERSESSION')
    expect(result.state.supersessions).toEqual([])
  })
})

describe('flow boundary and semantic prompt contracts', () => {
  it('preserves cards, but admits original user evidence even after summary rejection', async () => {
    respond({ kind: 'substantive', interpretations: [{ text: 'This is only a summary.' }] })
    const first = await runProblemV2({ action: 'message', content: reporting().messages[0].content }, options)
    expect(first.session.interpretations[0].status).toBe('pending')
    expect(router).toHaveBeenCalledTimes(1)
    respond((context) => output({ contradictions: [{ ...candidate(), evidenceForSideA: [ref(context.conversation[0].id, candidate().sideA)], evidenceForSideB: [ref(context.conversation[0].id, candidate().sideB)] }] }))
    const result = await runProblemV2({ action: 'decide', session: first.session, interpretationId: first.session.interpretations[0].id, decision: 'reject' }, options)
    expect(result.session.contradictions).toHaveLength(1)
    expect(result.session.interpretations[0].status).toBe('rejected')
    expect(result.diagnostics.backendResult.contradictionsAdmitted).toBe(1)
    expect(router).toHaveBeenCalledTimes(2)
    respond({ kind: 'substantive', interpretations: [] }); respond(output({ questions: [{ text: 'What determines the enclosure color?' }] }))
    const later = await runProblemV2({ action: 'message', session: result.session, content: 'The enclosure is red.' }, options)
    expect(later.ok).toBe(true)
    expect(later.session.contradictions).toEqual(result.session.contradictions)
  })
  it('marks edits as context and never makes edited summary text a source quotation', async () => {
    respond({ kind: 'substantive', interpretations: [{ text: 'Confirmation should be in the report.' }] })
    const first = await runProblemV2({ action: 'message', content: 'Confirmation is currently in the report.' }, options)
    respond(output())
    const result = await runProblemV2({ action: 'decide', session: first.session, interpretationId: first.session.interpretations[0].id, decision: 'change', text: 'We would like a separate report.' }, options)
    expect(result.session.interpretations[0]).toMatchObject({ editedByUser: true, status: 'confirmed', sourceMessageId: first.session.messages[0].id })
    expect(buildFacilitatorContext(result.session).interpretationContext[0].editedByUser).toBe(true)
    expect(() => resolveSource(result.session, ref(first.session.messages[0].id, 'We would like a separate report.'))).toThrow('SOURCE_QUOTE_NOT_FOUND')
  })
  it('retains an independent useful question when a candidate invents a second side', async () => {
    respond({ kind: 'substantive', interpretations: [] })
    respond((context) => output({ contradictions: [{ ...candidate(), evidenceForSideA: [ref(context.conversation[0].id, 'Automation is allowed.')], evidenceForSideB: [ref(context.conversation[0].id, 'Cost must remain low.')] }] }))
    const result = await runProblemV2({ action: 'message', content: 'Automation is allowed.' }, options)
    expect(result.ok).toBe(true)
    expect(result.session.questions).toHaveLength(1)
    expect(result.session.contradictions).toEqual([])
    expect(result.diagnostics.backendResult.rejectedContradictions[0].reason).toBe('SOURCE_QUOTE_NOT_FOUND')
  })
  it.each(['Position must remain within ±2 mm.', 'The operator can report problems but does not report them.'])('permits independent exploration for %s', async (content) => {
    respond({ kind: 'substantive', interpretations: [] }); respond(output())
    const result = await runProblemV2({ action: 'message', content }, options)
    expect(result.ok).toBe(true)
    expect(result.session.contradictions).toEqual([])
    expect(result.session.questions).toHaveLength(1)
    expect(facilitatorPrompt).toContain('not automatically a contradiction')
    expect(facilitatorPrompt).toContain('do not invent accuracy vs productivity or cost')
  })
  it('does not resolve a consistency issue when no_information marks its question answered', async () => {
    const session = sessionWith(message('u1', 'Limit 200 g.'), message('u2', 'Limit 500 g.'))
    const state = admitSemanticOutput(session, output({ inconsistencies: [{ sources: session.messages.map((item) => ref(item.id, item.content)), question: 'Which limit?' }] })).state
    state.questions = [{ id: 'q1', text: 'Which limit?', status: 'open', createdAt: now }]; state.currentQuestionIds = ['q1']
    respond({ kind: 'no_information', interpretations: [] })
    respond((context) => output({ resolutions: [{ issueId: state.inconsistencies[0].id, evidence: [ref(context.conversation.at(-1).id, "I don't know")], explanation: 'No answer available' }] }))
    const result = await runProblemV2({ action: 'message', session: state, content: "I don't know", replyToQuestionId: 'q1' }, options)
    expect(result.session.questions[0].status).toBe('answered')
    expect(result.session.inconsistencies[0].resolution).toBeNull()
    expect(result.diagnostics.backendResult.relationErrors[0].reason).toBe('SOURCE_NOT_SUBSTANTIVE')
  })
  it('does not commit semantic changes on a structurally invalid response; retry applies once', async () => {
    const session = reporting()
    respond({ kind: 'substantive', interpretations: [] }); respond(output({ contradictions: [candidate()], questions: null }))
    const failed = await runProblemV2({ action: 'message', session, content: 'Additional context.' }, options)
    expect(failed.ok).toBe(false)
    expect(failed.session.contradictions).toEqual([])
    respond(output({ contradictions: [candidate()] }))
    const retry = await runProblemV2({ action: 'retry', session: failed.session }, options)
    expect(retry.session.contradictions).toHaveLength(1)
    expect(retry.session.messages.filter((item) => item.content === 'Additional context.')).toHaveLength(1)
  })
  it.each(['Confirmation is currently in the report.', 'The operator can report problems.', 'Automation is allowed.', 'The operator does not report problems.'])('sends fidelity requirements and unaltered original input: %s', async (content) => {
    const session = sessionWith(message('u1', content))
    respond({ kind: 'substantive', interpretations: [{ text: content }] })
    await interpretProblemV2Message(session, session.messages[0], options)
    const call = router.mock.calls[0][0]
    expect(JSON.parse(call.input).message).toBe(content)
    for (const rule of ['current state != desired state', 'can != must', 'allowed != required', 'observed behavior != inability', 'negation, scope and operating conditions']) expect(call.systemPrompt).toContain(rule)
    expect(call.systemPrompt).toContain(userAddressInstruction)
  })
  it('shares singular address with clarification and removes premature matrix reasoning', async () => {
    const session = sessionWith(message('u1', 'What do you mean?'))
    session.questions = [{ id: 'q1', text: 'What prevents reporting?', status: 'open', createdAt: now }]
    session.messages[0].replyToQuestionId = 'q1'
    respond({ reply: 'Opisz obecny proces.' })
    await clarifyProblemV2Question(session, session.messages[0], options)
    expect(router.mock.calls[0][0].systemPrompt).toContain(userAddressInstruction)
    expect(userAddressInstruction).toContain('Preserve the user’s own statements and quotations')
    expect(facilitatorPrompt).not.toMatch(/TRIZ|contradiction matrix/i)
  })
})
