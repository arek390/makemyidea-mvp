import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import { buildFindingPairLiveRegressionFixture } from '../fixtures/engine2CanonicalFindingPair.mjs'
import { buildCanonicalAbStates } from '../fixtures/engine2CanonicalAb.mjs'
import {
  ENGINE2_STATE_ANALYSIS_BACKEND_RESPONSE_FORMAT as ENGINE2_STATE_ANALYSIS_RESPONSE_FORMAT, ENGINE2_STATE_ANALYSIS_SYSTEM_PROMPT,
  applyEngine2StateAnalysis, buildEngine2StateAnalysisInput, canonicalQuestionIdentityKey,
  normalizePersistedQuestionIdentityKey, normalizeQuestionSubjectRef, validateEngine2StateAnalysisOutput,
} from '../../src/lib/server/engine2StateAnalyzer.js'
import { applyCanonicalQuestionCandidatesToLedger } from '../../src/lib/server/handlers/engine2Public.js'
import { ENGINE2_STATE_SCHEMA_VERSION, safeParseState, storageKey } from '../../src/engine2/sessionState.js'
import { buildAnalyzeMessageRequestBody } from '../../src/engine2/requestPayload.js'

const Ajv = createRequire(import.meta.url)('ajv')
const validateSchema = new Ajv({ allErrors: true }).compile(ENGINE2_STATE_ANALYSIS_RESPONSE_FORMAT.json_schema.schema)
const backend = (analysis, input) => validateEngine2StateAnalysisOutput(analysis, buildEngine2StateAnalysisInput(input), { requirePanel: true })
const apply = (analysis, input, requirePanel = true) => applyEngine2StateAnalysis({
  ...input, existingTensions: input.tensions, analysis, requirePanel, turnId: 'pair-contract-test',
})
const ledger = (candidates, questions = [], turnId = 'turn-1') => applyCanonicalQuestionCandidatesToLedger({
  candidates, questions, questionEvents: [], trialId: 'pair-contract-test', turnId,
})
const candidateFor = (subjectRef, key = 'key', text = 'Opaque question?') => {
  const { input, analysis } = buildFindingPairLiveRegressionFixture()
  const candidate = analysis.explorationCandidates[0]
  candidate.question.subjectRef = subjectRef
  candidate.groundedInFindingIds = subjectRef.kind === 'finding' ? [subjectRef.findingId] : subjectRef.findingIds
  candidate.uncertainty.key = key
  candidate.question.text = text
  analysis.explorationCandidates = [candidate]
  const applied = apply(analysis, input, false)
  expect(applied.ok, JSON.stringify(applied.validation.errors)).toBe(true)
  return applied.questionCandidates[0]
}
afterEach(() => vi.unstubAllGlobals())

describe('canonical subjectRef integrity contract', () => {
  it.each(['finding', 'finding_pair'])('has schema/validator parity for tension=null + %s with every intent/facet', (kind) => {
    const question = ENGINE2_STATE_ANALYSIS_RESPONSE_FORMAT.json_schema.schema.properties.explorationCandidates.items.properties.question
    for (const intentKind of question.properties.intentKind.enum) for (const facetKind of question.properties.facetKind.enum) {
      const { input, analysis } = buildFindingPairLiveRegressionFixture()
      analysis.explorationCandidates.forEach((candidate) => {
        if (kind === 'finding') candidate.question.subjectRef = { kind, findingId: candidate.groundedInFindingIds[0] }
        Object.assign(candidate.question, { intentKind, facetKind })
      })
      expect(validateSchema(analysis), JSON.stringify(validateSchema.errors)).toBe(true)
      expect(backend(analysis, input).errors).toEqual([])
      const applied = apply(analysis, input)
      expect(applied.ok).toBe(true)
      expect(applied.tensions).toEqual([])
      expect(applied.tensionEvents).toEqual([])
      expect(applied.questionCandidates).toHaveLength(3)
      expect(applied.questionCandidates.every((candidate) => candidate.targetRef === null)).toBe(true)
      expect(ledger(applied.questionCandidates).openQuestions).toHaveLength(3)
    }
  })

  it('fixes the live drift by rejecting the old workaround in both layers, not converting it', () => {
    const { input, analysis, previousShape } = buildFindingPairLiveRegressionFixture()
    expect(validateSchema(previousShape)).toBe(false)
    expect(backend(previousShape, input).ok).toBe(false)
    expect(apply(previousShape, input).questionCandidates).toEqual([])
    expect(normalizeQuestionSubjectRef(previousShape.explorationCandidates[0].question.subjectRef)).toBeNull()
    expect(validateSchema(analysis)).toBe(true)
    expect(backend(analysis, input).ok).toBe(true)
    analysis.explorationCandidates.forEach((candidate) => expect(candidate.question.subjectRef).not.toHaveProperty('side'))
  })

  it.each([
    { kind: 'finding', findingId: 'A', side: null },
    { kind: 'finding', findingIds: ['A', 'B'] },
    { kind: 'finding_pair', findingIds: ['A', 'B'], side: 'both' },
    { kind: 'finding_pair', findingIds: ['A'] },
    { kind: 'finding_pair', findingIds: ['A', 'B', 'C'] },
    { kind: 'finding_pair', findingIds: 'A,B' },
    { kind: 'finding_pair', findingIds: [12, 'B'] },
    { kind: 'finding_pair', findingIds: [null, 'B'] },
    { kind: 'finding', findingId: null },
    { kind: 'context', findingId: null },
  ])('rejects malformed LLM-facing subject shape %j in schema and validator', (subject) => {
    const { input, analysis } = buildFindingPairLiveRegressionFixture()
    const ids = input.findings.slice(0, 3).map((finding) => finding.id)
    const replacements = { A: ids[0], B: ids[1], C: ids[2] }
    const subjectRef = structuredClone(subject)
    if ('findingId' in subjectRef) subjectRef.findingId = replacements[subjectRef.findingId] || subjectRef.findingId
    if (Array.isArray(subjectRef.findingIds)) subjectRef.findingIds = subjectRef.findingIds.map((id) => replacements[id] || id)
    analysis.explorationCandidates[0].groundedInFindingIds = ids
    analysis.explorationCandidates[0].question.subjectRef = subjectRef
    expect(validateSchema(analysis)).toBe(false)
    expect(backend(analysis, input).ok).toBe(false)
  })

  it.each([0, 1])('requires pair member %i to exist, be confirmed and occur in grounding', (member) => {
    for (const invalidity of ['missing', 'unconfirmed', 'ungrounded']) {
      const { input, analysis } = buildFindingPairLiveRegressionFixture()
      const candidate = analysis.explorationCandidates[0]
      const id = candidate.question.subjectRef.findingIds[member]
      if (invalidity === 'missing') input.findings = input.findings.filter((finding) => finding.id !== id)
      if (invalidity === 'unconfirmed') input.findings.find((finding) => finding.id === id).status = 'proposed'
      if (invalidity === 'ungrounded') candidate.groundedInFindingIds = candidate.groundedInFindingIds.filter((value) => value !== id)
      expect(validateSchema(analysis)).toBe(true)
      const result = apply(analysis, input)
      expect(result.ok).toBe(false)
      expect(result.tensions).toEqual([])
      expect(result.questionCandidates).toEqual([])
      expect(result.validation.errors.some((error) => error.includes('confirmed findings') || error.includes('groundedInFindingIds'))).toBe(true)
    }
  })

  it.each(['missing', 'unconfirmed', 'ungrounded'])('requires single-finding reference integrity: %s', (invalidity) => {
    const { input, analysis } = buildFindingPairLiveRegressionFixture()
    const candidate = analysis.explorationCandidates[0]
    const id = candidate.groundedInFindingIds[0]
    candidate.question.subjectRef = { kind: 'finding', findingId: id }
    if (invalidity === 'missing') input.findings = input.findings.filter((finding) => finding.id !== id)
    if (invalidity === 'unconfirmed') input.findings.find((finding) => finding.id === id).status = 'rejected'
    if (invalidity === 'ungrounded') candidate.groundedInFindingIds = candidate.groundedInFindingIds.slice(1)
    expect(validateSchema(analysis)).toBe(true)
    expect(backend(analysis, input).ok).toBe(false)
  })

  it('rejects a duplicate ID pair without collapsing it into a single finding', () => {
    const { input, analysis } = buildFindingPairLiveRegressionFixture()
    const candidate = analysis.explorationCandidates[0]
    candidate.question.subjectRef.findingIds[1] = candidate.question.subjectRef.findingIds[0]
    expect(backend(analysis, input).errors.join('\n')).toContain('findingIds must be different')
    expect(apply(analysis, input).ok).toBe(false)
  })

  it('fails the entire delta atomically when a question ref is invalid after a valid create', () => {
    const { input, analysis } = buildFindingPairLiveRegressionFixture()
    analysis.explorationCandidates.unshift({
      groundedInFindingIds: input.findings.slice(0, 2).map((finding) => finding.id),
      tension: {
        mode: 'create', targetTensionId: null, status: 'hypothesis',
        coreSideAFindingId: input.findings[0].id, coreSideBFindingId: input.findings[1].id,
        mechanism: 'Opaque mechanism.', hypothesisStrength: 'plausible', whySpecificToThisPair: 'Opaque justification.',
        missingEvidence: 'Opaque missing fact.', reason: 'Fixture only.',
      },
      uncertainty: { key: 'create_only', description: 'A missing fact.' }, question: null,
    })
    expect(apply(analysis, input).ok).toBe(true)
    analysis.explorationCandidates[3].question.subjectRef.findingIds[0] = 'engine2-finding-missing'
    const original = structuredClone(input)
    const result = apply(analysis, input)
    expect(result.ok).toBe(false)
    expect(result.tensions).toEqual(input.tensions)
    expect(result.tensionEvents).toEqual([])
    expect(result.appliedTensionChanges).toEqual([])
    expect(result.questionCandidates).toEqual([])
    expect(input).toEqual(original)
  })

  it('uses the exact single/pair identity contracts, sorts only identity, and reuses reversed pairs', () => {
    const { input } = buildFindingPairLiveRegressionFixture()
    const [a, b, c] = input.findings.map((finding) => finding.id)
    const pair = { kind: 'finding_pair', findingIds: [a, b] }
    const ab = candidateFor(pair, 'one', 'First wording?')
    const ba = candidateFor({ ...pair, findingIds: [b, a] }, 'two', 'Unrelated wording?')
    expect(ab.identityKey).toBe(JSON.stringify([null, 'specify_constraint', { kind: 'finding_pair', findingIds: [a, b].sort() }, 'boundary']))
    expect(ab.subjectRef.findingIds).toEqual([a, b])
    expect(ba.subjectRef.findingIds).toEqual([b, a])
    expect(ba.identityKey).toBe(ab.identityKey)
    const ac = candidateFor({ ...pair, findingIds: [a, c] }, 'three', 'First wording?')
    expect(ac.identityKey).not.toBe(ab.identityKey)
    const single = candidateFor({ kind: 'finding', findingId: a })
    expect(single.identityKey).toBe(JSON.stringify([null, 'specify_constraint', { kind: 'finding', findingId: a }, 'boundary']))
    const first = ledger([ab])
    const repeated = ledger([ba], first.questions, 'turn-2')
    expect(repeated.questions).toHaveLength(1)
    expect(repeated.questions[0].id).toBe(first.questions[0].id)
    expect(repeated.diagnostics.reusedQuestionIdentityCount).toBe(1)
    const together = ledger([ab, ac])
    expect(together.openQuestions).toHaveLength(2)
  })

  it('does not use text, reason, uncertainty, extra grounding or timestamps for identity or target selection', () => {
    const { input, analysis } = buildFindingPairLiveRegressionFixture()
    const original = apply(analysis, input).questionCandidates[0]
    const candidate = analysis.explorationCandidates[0]
    candidate.question.text = 'Entirely different opaque text?'
    candidate.question.reason = 'Different opaque reason.'
    candidate.uncertainty = { key: 'unrelated', description: 'Different description.' }
    candidate.groundedInFindingIds.push(input.findings[10].id)
    const result = applyEngine2StateAnalysis({ ...input, analysis, turnId: 'new-turn', nowIso: '2030-01-01T00:00:00.000Z' })
    expect(result.questionCandidates[0].identityKey).toBe(original.identityKey)
    candidate.question.subjectRef = { kind: 'finding', findingId: candidate.groundedInFindingIds[0] }
    expect(apply(analysis, input).questionCandidates[0].subjectRef.kind).toBe('finding')
    expect(apply(analysis, input).tensions).toEqual([])
  })

  it.each(['sideA', 'sideB', 'both', null])('preserves existing tension identity for side %s', (side) => {
    const { analysis } = buildFindingPairLiveRegressionFixture()
    const input = buildCanonicalAbStates()[1].input
    const tension = input.tensions[0]
    const candidate = analysis.explorationCandidates[0]
    candidate.tension = { mode: 'existing', targetTensionId: tension.id }
    candidate.groundedInFindingIds = [...tension.sourceFindingIds]
    candidate.question.subjectRef = { kind: 'tension', side, findingId: null }
    expect(validateSchema(analysis)).toBe(true)
    const result = apply(analysis, input)
    expect(result.ok).toBe(true)
    expect(result.questionCandidates[0].identityKey).toBe(JSON.stringify([tension.id, 'specify_constraint', { kind: 'tension', side, findingId: null }, 'boundary']))
    expect(result.tensions).toEqual(input.tensions)
  })

  it('migrates only explicit historical single-finding side=null identity, without legacy inference', () => {
    const { input } = buildFindingPairLiveRegressionFixture()
    const subject = { kind: 'finding', findingId: input.findings[0].id }
    const candidate = candidateFor(subject)
    const oldKey = JSON.stringify([null, 'specify_constraint', { kind: 'finding', side: null, findingId: subject.findingId }, 'boundary'])
    const oldQuestion = { ...ledger([candidate]).questions[0], identityKey: oldKey, subjectRef: { ...subject, side: null }, status: 'answered' }
    expect(normalizePersistedQuestionIdentityKey(oldKey)).toBe(candidate.identityKey)
    const restored = buildEngine2StateAnalysisInput({ ...input, questions: [oldQuestion] }).questionHistory[0]
    expect(restored.identityKey).toBe(candidate.identityKey)
    expect(restored.subjectRef).toEqual(subject)
    expect(ledger([candidate], [oldQuestion], 'turn-2').openQuestions).toEqual([])
    const noIdentity = { ...oldQuestion, identityKey: null, subjectRef: null }
    expect(ledger([candidate], [noIdentity], 'turn-2').questions).toHaveLength(2)
    const invalidOldKey = JSON.stringify([null, 'specify_constraint', { kind: 'finding', side: 'both', findingId: subject.findingId }, 'boundary'])
    expect(normalizePersistedQuestionIdentityKey(invalidOldKey)).toBe(invalidOldKey)
  })

  it('preserves pair identity through session/request round-trip: answered A-B blocks B-A, not A-C', () => {
    const { input } = buildFindingPairLiveRegressionFixture()
    const [a, b, c] = input.findings.map((finding) => finding.id)
    const ab = candidateFor({ kind: 'finding_pair', findingIds: [a, b] })
    const answered = ledger([ab]).questions.map((question) => ({ ...question, status: 'answered', answeredByMessageIds: ['u-answer'] }))
    const stored = JSON.stringify({ schemaVersion: ENGINE2_STATE_SCHEMA_VERSION, ...input, questions: answered, conversation: input.history })
    vi.stubGlobal('window', { sessionStorage: { getItem: (key) => key === storageKey('pl') ? stored : null, setItem: vi.fn(), removeItem: vi.fn() } })
    const restored = safeParseState('pl')!
    expect(restored.questions[0]).toMatchObject({ identityKey: ab.identityKey, subjectRef: ab.subjectRef, intentKind: ab.intentKind, facetKind: ab.facetKind, status: 'answered' })
    const request = buildAnalyzeMessageRequestBody({
      trialId: input.trialId, turnId: 'turn-next', language: 'pl', messageId: 'u-next', messageContent: 'Opaque answer.',
      history: [], findings: restored.findings, questionHistory: restored.questions, openQuestions: restored.questions,
      rejectedFingerprints: [], successfulTrialTurns: 0, successfulTurnMessageIds: [], providerCalls: 0,
    })
    expect(request.openQuestions[0].subjectRef).toEqual(ab.subjectRef)
    expect(request.openQuestions[0].identityKey).toBe(ab.identityKey)
    const history = buildEngine2StateAnalysisInput({ findings: restored.findings, questions: request.sessionSnapshot.questions }).questionHistory
    expect(history[0].identityKey).toBe(ab.identityKey)
    expect(history[0].subjectRef).toEqual(ab.subjectRef)
    const ba = candidateFor({ kind: 'finding_pair', findingIds: [b, a] }, 'new-key', 'A paraphrase?')
    expect(ledger([ba], restored.questions, 'turn-2').openQuestions).toHaveLength(0)
    const ac = candidateFor({ kind: 'finding_pair', findingIds: [a, c] }, 'different-pair', 'A paraphrase?')
    const next = ledger([ac], restored.questions, 'turn-3')
    expect(next.openQuestions).toHaveLength(1)
    expect(next.openQuestions[0].id).not.toBe(answered[0].id)
  })

  it('only adds representational instructions after question-first/admission-first decisions', () => {
    expect(ENGINE2_STATE_ANALYSIS_SYSTEM_PROMPT).toContain('Do not create a tension merely to represent a pair-level exploration question.')
    expect(ENGINE2_STATE_ANALYSIS_SYSTEM_PROMPT).toContain('Neither finding nor finding_pair has a side field.')
    expect(ENGINE2_STATE_ANALYSIS_SYSTEM_PROMPT.indexOf('Question selection:')).toBeLessThan(ENGINE2_STATE_ANALYSIS_SYSTEM_PROMPT.indexOf('Tension admission:'))
  })
})
