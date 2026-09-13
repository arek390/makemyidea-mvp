import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  analyzeEngine2State, applyEngine2StateAnalysis, buildEngine2StateAnalysisInput,
  ENGINE2_STATE_ANALYSIS_RESPONSE_FORMAT,
} from '../../src/lib/server/engine2StateAnalyzer.js'
import {
  buildEngine2ReferenceTransport, createEngine2ReferenceCatalog, validateEngine2StructuredValue,
} from '../../src/lib/server/engine2ReferenceCatalog.js'
import { safeParseState, storageKey } from '../../src/engine2/sessionState.js'
import { measureAbOutput } from '../../scripts/engine2-canonical-ab.mjs'
import { migrateEngine2QuestionLedger } from '../../src/lib/server/engine2LlmTurnPlanner.js'

afterEach(() => vi.unstubAllGlobals())

const findingA = 'engine2-finding-03d62789c3a68d23131d'
const findingB = 'engine2-finding-b4d80d61fd78a1f5f25a'
const input = {
  trialId: 'canonical-session', language: 'en',
  findings: [findingA, findingB].map((id, index) => ({ id, status: 'confirmed', text: `Constraint ${index + 1}`, sourceMessageIds: ['message-user'], sourceQuestionIds: ['question-old'] })),
  history: [{ id: 'message-user', role: 'user', content: 'Confirmed constraints', replyToQuestionId: 'question-old' }],
  tensions: [{ id: 'engine2-tension-existing', status: 'hypothesis', sideA: 'Constraint 1', sideB: 'Constraint 2', mechanism: 'Mechanism', coreSideAFindingId: findingA, coreSideBFindingId: findingB, sourceFindingIds: [findingA, findingB], evidenceMessageIds: ['message-user'], evidenceQuestionIds: ['question-old'] }],
  questions: [{ id: 'question-old', question: 'Previous question?', status: 'answered', targetRef: 'engine2-tension-existing', subjectRef: { kind: 'finding', findingId: findingA }, identityKey: JSON.stringify(['engine2-tension-existing', 'obtain_evidence', { kind: 'finding', findingId: findingA }, 'existence']) }],
  latestAcceptedFindingIds: [findingB],
}
const candidate = (index: number, ref = 'F1') => ({
  groundedInFindingIds: ['F1', 'F2'], tension: null,
  uncertainty: { key: `uncertainty_${index}`, description: 'Missing fact' },
  question: {
    text: `Question ${index}?`, reason: 'Resolve a fact', intentKind: 'obtain_evidence',
    facetKind: ['existence', 'boundary', 'measurement_method'][index],
    subjectRef: { kind: 'finding', findingId: ref },
  },
})
const output = () => ({ schemaVersion: 'engine2.state_analysis.v2', tensionChanges: [], explorationCandidates: [candidate(0), candidate(1, 'F2'), candidate(2)] })
const analyze = async (data, options = {}) => {
  const runTask = vi.fn(async () => ({ ok: true, data, meta: { providerCalled: false } }))
  const result = await analyzeEngine2State({ input, runTask, ...options })
  return { ...result, request: runTask.mock.calls[0][0] }
}

describe('canonical analyzer request-local reference transport', () => {
  it('resolves F1/F2 exactly and keeps additional grounding distinct from the question subject', async () => {
    const result = await analyze(output())
    expect(result.ok).toBe(true)
    expect(result.output.explorationCandidates[0].groundedInFindingIds).toEqual([findingA, findingB])
    expect(result.output.explorationCandidates[1].question.subjectRef).toEqual({ kind: 'finding', findingId: findingB })
    const applied = applyEngine2StateAnalysis({ analysis: result.output, ...input, existingTensions: input.tensions, requirePanel: true })
    expect(applied.ok).toBe(true)
    expect(applied.questionCandidates[1].subjectRef).toEqual({ kind: 'finding', findingId: findingB })
    expect(applied.questionCandidates[1].identityKey).toContain(findingB)
  })

  it('decodes diagnostic runner output using the request schema and keeps historical canonical fixtures compatible', async () => {
    const measured = measureAbOutput(output(), input, { responseFormat: ENGINE2_STATE_ANALYSIS_RESPONSE_FORMAT })
    expect(measured.validation.ok).toBe(true)
    expect(measured.parsedCanonicalOutput.explorationCandidates[0].groundedInFindingIds).toEqual([findingA, findingB])
    const historical = measureAbOutput(measured.parsedCanonicalOutput, input)
    expect(historical.validation.ok).toBe(true)
    expect(historical.parsedCanonicalOutput).toEqual(measured.parsedCanonicalOutput)
  })

  it('exposes aliases only in all structured input references and the response schema', async () => {
    const result = await analyze(output())
    for (const id of [findingA, findingB, 'engine2-tension-existing', 'message-user', 'question-old', input.trialId]) expect(result.request.input).not.toContain(id)
    const sent = JSON.parse(result.request.input)
    expect(sent.confirmedFindings.map((finding) => finding.id)).toEqual(['F1', 'F2'])
    expect(sent.confirmedFindings[0]).toMatchObject({ sourceMessageIds: ['M1'], sourceQuestionIds: ['Q1'] })
    expect(sent.canonicalTensions[0]).toMatchObject({ id: 'T1', coreSideAFindingId: 'F1', coreSideBFindingId: 'F2' })
    expect(sent.questionHistory[0]).toMatchObject({ id: 'Q1', targetRef: 'T1' })
    expect(sent.questionHistory[0]).not.toHaveProperty('identityKey')
    expect(sent.canonicalTensions[0]).not.toHaveProperty('pairKey')
    expect(sent.latestUserMessage).toMatchObject({ id: 'M1', replyToQuestionId: 'Q1' })
    expect(sent.latestAcceptedFindingIds).toEqual(['F2'])
    const schema = ENGINE2_STATE_ANALYSIS_RESPONSE_FORMAT.json_schema.schema
    expect(JSON.stringify(schema)).not.toMatch(/engine2-finding-|engine2-tension-/)
    expect(validateEngine2StructuredValue(output(), schema)).toEqual([])
    const old = output()
    old.explorationCandidates[0].question.subjectRef.findingId = findingA
    expect(validateEngine2StructuredValue(old, schema).length).toBeGreaterThan(0)
  })

  it.each(['F999', 'F1 ', 'f1', 'Q1', findingA.slice(0, -1), findingA])('isolates exact reference failure %s without a dangling ID', async (alias) => {
    const raw = output()
    raw.explorationCandidates[1].question.subjectRef.findingId = alias
    const result = await analyze(raw)
    expect(result.ok).toBe(true)
    expect(result.output.explorationCandidates.map((entry) => entry.uncertainty.key)).toEqual(['uncertainty_0', 'uncertainty_2'])
    expect(result.validation.diagnostics).toMatchObject({ referenceCatalogSize: 5, candidateReferenceRejectedCount: 1, candidateValidationRejectedCount: 0, partiallyAcceptedAnalysis: true, panelContractSatisfied: false, analysisDisposition: 'candidate rejected but analysis usable' })
    expect(result.validation.rejectedCandidates).toEqual([expect.objectContaining({ index: 1, rejectionReason: 'candidate reference resolution failed', referenceResolutionFailures: [{ alias, expectedType: 'finding', path: 'stateAnalysis.explorationCandidates[1].question.subjectRef.findingId' }] })])
    const applied = applyEngine2StateAnalysis({ analysis: result.output, ...input, existingTensions: input.tensions })
    expect(applied.ok).toBe(true)
    expect(applied.questionCandidates).toHaveLength(2)
    expect(applied.questionCandidates.map((question) => question.subjectRef.findingId)).toEqual([findingA, findingA])
  })

  it('rejects inconsistent subject and grounding even when both aliases exist', async () => {
    const raw = output()
    raw.explorationCandidates[1].groundedInFindingIds = ['F1']
    const result = await analyze(raw)
    expect(result.ok).toBe(true)
    expect(result.validation.diagnostics.candidateValidationRejectedCount).toBe(1)
    expect(result.validation.rejectedCandidates[0].errors.join(' ')).toContain('must be included in groundedInFindingIds')
  })

  it('preserves pair subjects, tension sides and backend-derived tension targets', async () => {
    const raw = output()
    raw.explorationCandidates[0].question.subjectRef = { kind: 'finding_pair', findingIds: ['F2', 'F1'] } as never
    raw.explorationCandidates[1].tension = { mode: 'existing', targetTensionId: 'T1' } as never
    raw.explorationCandidates[1].question.subjectRef = { kind: 'tension', side: 'sideB', findingId: null } as never
    const result = await analyze(raw)
    expect(result.ok).toBe(true)
    const applied = applyEngine2StateAnalysis({ analysis: result.output, ...input, existingTensions: input.tensions })
    expect(applied.questionCandidates[0].subjectRef).toEqual({ kind: 'finding_pair', findingIds: [findingB, findingA] })
    expect(applied.questionCandidates[1]).toMatchObject({ targetRef: 'engine2-tension-existing', targetTensionId: 'engine2-tension-existing', subjectRef: { kind: 'tension', side: 'sideB', findingId: null } })
  })

  it('keeps cross-candidate uniqueness guards and original panel counts strict', async () => {
    const raw = output()
    raw.explorationCandidates[1].uncertainty.key = raw.explorationCandidates[0].uncertainty.key
    const duplicate = await analyze(raw)
    expect(duplicate.ok).toBe(false)
    expect(duplicate.validation.errors.join(' ')).toContain('must be unique')
    const partial = output()
    partial.explorationCandidates.pop()
    expect((await analyze(partial)).ok).toBe(false)
    expect((await analyze({ ...output(), explorationCandidates: [] }, { requirePanel: false })).ok).toBe(true)
  })

  it('isolates schema-invalid candidates before normalization', async () => {
    const raw = output()
    raw.explorationCandidates[1].question.reason = 123 as never
    const result = await analyze(raw)
    expect(result.ok).toBe(true)
    expect(result.validation.diagnostics.candidateValidationRejectedCount).toBe(1)
    expect(result.validation.rejectedCandidates[0].errors).toContain('stateAnalysis.explorationCandidates[1].question.reason must have type string')
  })

  it('resolves lifecycle tension, finding, message and question refs independently of rejected candidates', async () => {
    const raw = output()
    raw.explorationCandidates[1].question.subjectRef.findingId = 'F999'
    raw.tensionChanges = [{ operation: 'update', targetTensionId: 'T1', status: 'confirmed', sideA: 'Constraint 1', sideB: 'Constraint 2', mechanism: 'Mechanism', sourceFindingIds: ['F1', 'F2'], evidenceMessageIds: ['M1'], evidenceQuestionIds: ['Q1'], reason: 'User evidence' }] as never
    const result = await analyze(raw)
    const applied = applyEngine2StateAnalysis({ analysis: result.output, ...input, existingTensions: input.tensions })
    expect(applied.ok).toBe(true)
    expect(applied.tensions[0]).toMatchObject({ status: 'confirmed', evidenceMessageIds: ['message-user'], evidenceQuestionIds: ['question-old'] })
    expect(applied.questionCandidates).toHaveLength(2)
    raw.tensionChanges[0].evidenceMessageIds = ['M999']
    const invalid = await analyze(raw)
    expect(invalid.ok).toBe(false)
    expect(invalid.validation.diagnostics.analysisDisposition).toBe('analysis envelope failed')
  })

  it.each([null, { ...output(), tensionChanges: {} }, { ...output(), explorationCandidates: {} }, { ...output(), extra: true }])('fails a malformed envelope without a usable delta', async (raw) => {
    const result = await analyze(raw)
    expect(result.ok).toBe(false)
    expect(result.output.explorationCandidates).toEqual([])
    expect(result.validation.diagnostics.analysisEnvelopeFailed).toBe(true)
  })

  it('uses a fresh deterministic catalog each time without modifying persisted v6 state', () => {
    const snapshot = { schemaVersion: 'engine2.session.v6', language: 'en', conversation: input.history, findings: input.findings, tensions: input.tensions, questions: input.questions, findingEvents: [], questionEvents: [], contradictions: [], activeQuestionId: null }
    const saved = JSON.stringify({ ...snapshot, trialId: input.trialId })
    // Exercise the existing browser storage parser as well as server input normalization.
    vi.stubGlobal('window', { sessionStorage: { getItem: (key) => key === storageKey('en') ? saved : null, setItem: vi.fn(), removeItem: vi.fn() } })
    const restored = safeParseState('en')!
    expect(restored).not.toBeNull()
    expect(restored.findings.map((finding) => finding.id)).toEqual([findingA, findingB])
    expect(restored.questions[0].subjectRef).toEqual({ kind: 'finding', findingId: findingA })
    expect(restored.tensions[0].id).toBe('engine2-tension-existing')
    const built = buildEngine2StateAnalysisInput(input)
    const before = JSON.stringify(built)
    const first = buildEngine2ReferenceTransport(built)
    const reordered = buildEngine2ReferenceTransport({ ...built, confirmedFindings: [...built.confirmedFindings].reverse() })
    expect(first.catalog.alias('finding', findingA)).toBe(reordered.catalog.alias('finding', findingA))
    const next = createEngine2ReferenceCatalog({ finding: [{ id: findingB }] })
    expect(next.resolve('finding', 'F1')).toBe(findingB)
    expect(first.catalog.resolve('finding', 'F1')).toBe(findingA)
    expect(next.resolve('finding', 'F2')).toBeNull()
    expect(JSON.stringify(built)).toBe(before)
    expect(JSON.stringify(snapshot)).not.toContain('"F1"')
  })

  it('keeps accepted partial questions hidden across server and browser session rehydration', async () => {
    const raw = output()
    raw.explorationCandidates[1].question.subjectRef.findingId = 'F999'
    const result = await analyze(raw)
    const applied = applyEngine2StateAnalysis({ analysis: result.output, ...input, existingTensions: input.tensions })
    const questions = applied.questionCandidates.map((question, index) => ({ ...question, id: `engine2-question-${index}`, status: 'open', presentation: 'hidden' }))
    expect(migrateEngine2QuestionLedger({ questions }).questions.every((question) => question.presentation === 'hidden')).toBe(true)
    const snapshot = JSON.stringify({ ...input, schemaVersion: 'engine2.session.v6', conversation: input.history, questions })
    vi.stubGlobal('window', { sessionStorage: { getItem: (key) => key === storageKey('en') ? snapshot : null, setItem: vi.fn(), removeItem: vi.fn() } })
    const restored = safeParseState('en')!
    expect(restored.questions).toHaveLength(2)
    expect(restored.openQuestions).toEqual([])
    expect(restored.questions.map((question) => question.id)).toEqual(questions.map((question) => question.id))
    expect(restored.questions.every((question) => question.presentation === 'hidden')).toBe(true)
  })
})
