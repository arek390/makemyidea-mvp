import { describe, expect, it, vi } from 'vitest'
import { aliasCanonicalFixture } from '../fixtures/engine2AliasTransport.mjs'
import { buildBreadthFixture } from '../fixtures/engine2CanonicalSemantics.mjs'
import {
  analyzeEngine2State,
  applyEngine2StateAnalysis,
  buildEngine2StateAnalysisInput,
  canonicalQuestionIdentityKey,
  canonicalTensionPairKey,
  engine2CanonicalStateAnalyzerEnabled,
  engine2CanonicalStateAnalyzerFlagRaw,
  ENGINE2_STATE_ANALYSIS_SCHEMA_VERSION,
  ENGINE2_STATE_ANALYSIS_RESPONSE_FORMAT,
  projectCanonicalTensionForLegacyEngine2,
  validateEngine2StateAnalysisOutput,
} from '../../src/lib/server/engine2StateAnalyzer.js'

const findings = [
  { id: 'f-low-investment', status: 'confirmed', text: 'Projekt wymaga niskich nakładów inwestycyjnych.', displayText: 'Projekt wymaga niskich nakładów inwestycyjnych.', sourceMessageIds: ['u-initial'] },
  { id: 'f-efficiency', status: 'confirmed', text: 'Produkt musi umożliwiać wysoką wydajność produkcyjną.', displayText: 'Produkt musi umożliwiać wysoką wydajność produkcyjną.', sourceMessageIds: ['u-initial'] },
  { id: 'f-process', status: 'confirmed', text: 'Wysoka wydajność wymaga wysokowydajnego procesu, którego wdrożenie wymaga inwestycji.', displayText: 'Wysoka wydajność wymaga wysokowydajnego procesu, którego wdrożenie wymaga inwestycji.', sourceMessageIds: ['u-answer'] },
  { id: 'f-rejected', status: 'rejected', text: 'Odrzucone ustalenie.', sourceMessageIds: ['u-answer'] },
]

const history = [
  { id: 'u-initial', role: 'user', content: 'Niski koszt inwestycji i wysoka wydajność produkcyjna.' },
  { id: 'a-question', role: 'assistant', content: 'Czy niskie inwestycje ograniczają wydajność?' },
  { id: 'u-answer', role: 'user', content: 'Brak inwestycji w wysokowydajny proces nie pozwoli na wysoką wydajność.', replyToQuestionId: 'q-low-investment-efficiency' },
]

const existingTension = {
  id: 'engine2-tension-low-investment-efficiency',
  status: 'hypothesis',
  sideA: 'niskie nakłady inwestycyjne',
  sideB: 'wysoka wydajność produkcyjna',
  mechanism: null,
  sourceFindingIds: ['f-low-investment', 'f-efficiency'],
  evidenceMessageIds: [],
  evidenceQuestionIds: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

const questions = [{
  id: 'q-low-investment-efficiency',
  status: 'answered',
  question: 'Czy niskie inwestycje ograniczają wydajność?',
  targetTensionId: existingTension.id,
  answeredByMessageIds: ['u-answer'],
  groundedInFindingIds: ['f-low-investment', 'f-efficiency'],
}]

const createExploration = (suffix: string, overrides: Record<string, unknown> = {}) => ({
  groundedInFindingIds: suffix === 'two'
    ? ['f-low-investment', 'f-process']
    : suffix === 'three'
      ? ['f-efficiency', 'f-process']
      : ['f-low-investment', 'f-efficiency'],
  tension: {
    mode: 'create',
    targetTensionId: null,
    status: 'hypothesis',
    coreSideAFindingId: suffix === 'two' ? 'f-low-investment' : suffix === 'three' ? 'f-efficiency' : 'f-low-investment',
    coreSideBFindingId: suffix === 'two' ? 'f-process' : suffix === 'three' ? 'f-process' : 'f-efficiency',
    mechanism: 'Utrzymanie limitu inwestycji blokuje wdrozenie procesu wymaganego dla docelowej wydajnosci.',
    hypothesisStrength: 'plausible',
    whySpecificToThisPair: 'Dotyczy nakladow na wskazany proces potrzebny do docelowej wydajnosci.',
    missingEvidence: 'Czy koszt wdrozenia procesu przekracza limit inwestycji?',
    reason: `Hipoteza ${suffix}.`,
  },
  uncertainty: { key: `uncertainty_${suffix}`, description: `Niewiadoma ${suffix}.` },
  question: {
    text: `Jak rozstrzygnąć niewiadomą ${suffix}?`,
    reason: `Pytanie ${suffix}.`,
    intentKind: 'test_tension',
    facetKind: 'existence',
    subjectRef: { kind: 'tension', side: 'both', findingId: null },
  },
  ...overrides,
})

const baseOutput = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: ENGINE2_STATE_ANALYSIS_SCHEMA_VERSION,
  tensionChanges: [],
  explorationCandidates: [createExploration('one'), createExploration('two'), createExploration('three')],
  ...overrides,
})

const context = () => buildEngine2StateAnalysisInput({ findings, history, tensions: [existingTension], questions })

const resolvedTension = {
  ...existingTension,
  coreSideAFindingId: findings[0].id,
  coreSideBFindingId: findings[1].id,
  pairKey: canonicalTensionPairKey({ trialId: 'trial-refine', coreSideAFindingId: findings[0].id, coreSideBFindingId: findings[1].id }),
  identityStatus: 'resolved',
  mechanism: 'Earlier conditional mechanism.',
  hypothesisStrength: 'plausible',
  whySpecificToThisPair: 'Earlier pair-specific explanation.',
  missingEvidence: 'Actual process investment cost.',
}

const refineExploration = (overrides: Record<string, unknown> = {}) => createExploration('refine', {
  groundedInFindingIds: ['f-low-investment', 'f-efficiency', 'f-process'],
  tension: {
    mode: 'refine', targetTensionId: resolvedTension.id,
    mechanism: 'The confirmed process investment exceeds the fixed investment budget.',
    hypothesisStrength: 'strong', whySpecificToThisPair: 'The required process has a confirmed investment cost above this budget.',
    missingEvidence: null, reason: 'New confirmed process evidence.',
    ...overrides,
  },
})

const contextExploration = (key = 'context', questionText = 'Where will the product be used?') => createExploration(key, {
  tension: null,
  groundedInFindingIds: [findings[0].id],
  question: {
    text: questionText, reason: 'Establish usage conditions.', intentKind: 'describe_context', facetKind: 'usage_condition',
    subjectRef: { kind: 'finding', findingId: findings[0].id },
  },
})

const applyRefinement = (candidate = refineExploration(), overrides: Record<string, unknown> = {}) => applyEngine2StateAnalysis({
  analysis: baseOutput({ explorationCandidates: [candidate] }),
  existingTensions: [resolvedTension], findings, history, trialId: 'trial-refine', turnId: 'turn-refine',
  nowIso: '2026-09-10T12:00:00.000Z', ...overrides,
})

describe('Engine 2 canonical state analyzer', () => {
  it('reads the legacy diagnostics flag from process env at request time', () => {
    const previousFlag = process.env.ENGINE2_CANONICAL_STATE_ANALYZER
    try {
      delete process.env.ENGINE2_CANONICAL_STATE_ANALYZER
      expect(engine2CanonicalStateAnalyzerFlagRaw()).toBeNull()
      expect(engine2CanonicalStateAnalyzerEnabled()).toBe(false)
      process.env.ENGINE2_CANONICAL_STATE_ANALYZER = '1'
      expect(engine2CanonicalStateAnalyzerFlagRaw()).toBe('1')
      expect(engine2CanonicalStateAnalyzerEnabled()).toBe(true)
    } finally {
      if (previousFlag === undefined) delete process.env.ENGINE2_CANONICAL_STATE_ANALYZER
      else process.env.ENGINE2_CANONICAL_STATE_ANALYZER = previousFlag
    }
  })

  it('normalizes three fresh exploration candidates into durable tensions, uncertainties and questions', () => {
    const applied = applyEngine2StateAnalysis({ analysis: baseOutput(), existingTensions: [], findings, history, questions: [], trialId: 'trial-create', turnId: 'turn-create' })
    expect(applied.ok).toBe(true)
    expect(applied.appliedTensionChanges).toHaveLength(3)
    expect(applied.tensions).toHaveLength(3)
    expect(applied.questionCandidates).toHaveLength(3)
    expect(applied.remainingUncertainties).toHaveLength(3)
    expect(applied.questionCandidates[0].targetTensionId).toBe(applied.appliedTensionChanges[0].assignedTensionId)
    expect(applied.remainingUncertainties[0].relatedTensionId).toBe(applied.appliedTensionChanges[0].assignedTensionId)
    expect(applied.questionCandidates[0]).not.toHaveProperty('targetTensionClientRef')
    expect(applied.appliedTensionChanges[0].change).not.toHaveProperty('clientRef')
  })

  it('uses an existing tension exploration candidate without updating canonical tension fields', () => {
    const applied = applyEngine2StateAnalysis({
      analysis: baseOutput({
        explorationCandidates: [
          {
            groundedInFindingIds: ['f-process'],
            tension: { mode: 'existing', targetTensionId: existingTension.id },
            uncertainty: { key: 'functional_options_tooling', description: 'Czy opcje wymagają oprzyrządowania.' },
          question: { text: 'Czy opcje wymagają innego oprzyrządowania?', reason: 'Pyta o brakujące ogniwo.', intentKind: 'test_tension', facetKind: 'measurement_method', subjectRef: { kind: 'tension', side: 'both', findingId: null } },
          },
          createExploration('two'),
          createExploration('three'),
        ],
      }),
      existingTensions: [existingTension],
      findings,
      history,
      questions,
      trialId: 'trial-existing',
      turnId: 'turn-existing',
    })
    expect(applied.ok).toBe(true)
    expect(applied.tensions[0]).toEqual({ ...existingTension, pairKey: null, identityStatus: 'legacy_unresolved' })
    expect(applied.appliedTensionChanges).toHaveLength(2)
    expect(applied.questionCandidates[0].targetTensionId).toBe(existingTension.id)
    expect(applied.remainingUncertainties[0].relatedTensionId).toBe(existingTension.id)
  })

  it('allows zero exploration candidates at schema level', () => {
    const validation = validateEngine2StateAnalysisOutput(baseOutput({ explorationCandidates: [] }), context())
    expect(validation.ok).toBe(true)
  })

  it('rejects invalid existing durable tension IDs atomically', () => {
    const applied = applyEngine2StateAnalysis({
      analysis: baseOutput({
        explorationCandidates: [
          {
            groundedInFindingIds: ['f-process'],
            tension: { mode: 'existing', targetTensionId: 'engine2-tension-does-not-exist' },
            uncertainty: { key: 'bad_existing_ref', description: 'Błędne ID.' },
            question: { text: 'Co dalej?', reason: 'Błędny target.' },
          },
          createExploration('two'),
          createExploration('three'),
        ],
      }),
      existingTensions: [existingTension],
      findings,
      history,
      questions,
      trialId: 'trial-invalid-existing',
      turnId: 'turn-invalid-existing',
    })
    expect(applied.ok).toBe(false)
    expect(applied.tensions).toEqual([existingTension])
    expect(applied.tensionEvents).toEqual([])
    expect(applied.validation.errors.join('\n')).toContain('tension.targetTensionId must reference an existing tension')
  })

  it('rejects partial panel candidate counts', () => {
    const validation = validateEngine2StateAnalysisOutput(baseOutput({ explorationCandidates: [createExploration('one')] }), context(), { requirePanel: true })
    expect(validation.ok).toBe(false)
    expect(validation.errors).toContain('panel generation requires exactly 3 candidates with question != null')
  })

  it('rejects lifecycle create operations in tensionChanges', () => {
    const validation = validateEngine2StateAnalysisOutput({
      schemaVersion: ENGINE2_STATE_ANALYSIS_SCHEMA_VERSION,
      tensionChanges: [{ operation: 'create', targetTensionId: null }],
      explorationCandidates: [],
    }, context())
    expect(validation.ok).toBe(false)
    expect(validation.errors.join('\n')).toContain('operation must be update or dismiss')
  })

  it('updates and confirms an existing hypothesis through lifecycle-only tensionChanges', () => {
    const mechanism = 'brak inwestycji blokuje wdrożenie wysokowydajnego procesu'
    const applied = applyEngine2StateAnalysis({
      analysis: baseOutput({
        tensionChanges: [{
          operation: 'update',
          targetTensionId: existingTension.id,
          status: 'confirmed',
          sideA: existingTension.sideA,
          sideB: existingTension.sideB,
          mechanism,
          sourceFindingIds: ['f-low-investment', 'f-efficiency', 'f-process'],
          evidenceMessageIds: ['u-answer'],
          evidenceQuestionIds: ['q-low-investment-efficiency'],
          reason: 'Mechanizm został potwierdzony.',
        }],
        explorationCandidates: [],
      }),
      existingTensions: [{ ...existingTension, mechanism }],
      findings,
      history,
      questions,
      trialId: 'trial-update',
      turnId: 'turn-update',
    })
    expect(applied.ok).toBe(true)
    expect(applied.tensions).toHaveLength(1)
    expect(applied.tensions[0]).toMatchObject({ id: existingTension.id, status: 'confirmed', lifecycleStatus: 'active', relevanceStatus: 'relevant' })
    expect(applied.questionCandidates).toEqual([])
  })

  it('rejects confirmed creates without mechanism or confirmed grounding', () => {
    const validation = validateEngine2StateAnalysisOutput(baseOutput({
      explorationCandidates: [
        createExploration('one', {
          groundedInFindingIds: ['f-rejected'],
          tension: { mode: 'create', targetTensionId: null, status: 'confirmed', coreSideAFindingId: 'f-rejected', coreSideBFindingId: 'f-efficiency', mechanism: null, reason: 'Niekompletne.' },
        }),
        createExploration('two'),
        createExploration('three'),
      ],
    }), context())
    expect(validation.ok).toBe(false)
    expect(validation.errors.join('\n')).toContain('groundedInFindingIds must reference confirmed findings')
    expect(validation.errors.join('\n')).toContain('create requires mechanism')
    expect(validation.errors.join('\n')).toContain('create status must be hypothesis')
  })

  it('projects legacy fields one way from canonical status without changing canonical status', () => {
    const projected = projectCanonicalTensionForLegacyEngine2({
      id: 't-confirmed',
      status: 'confirmed',
      sideA: 'A',
      sideB: 'B',
      mechanism: 'A ogranicza B',
      sourceFindingIds: ['f-low-investment'],
      evidenceMessageIds: ['u-answer'],
      evidenceQuestionIds: ['q-low-investment-efficiency'],
    })
    expect(projected.status).toBe('confirmed')
    expect(projected.lifecycleStatus).toBe('active')
    expect(projected.relevanceStatus).toBe('relevant')
  })

  it('calls one provider task with the canonical state-analysis v2 contract', async () => {
    const output = aliasCanonicalFixture(baseOutput(), { findings, history, tensions: [existingTension], questions })
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      options.onRawResponse?.({ content: JSON.stringify(output) })
      return { ok: true, data: output, meta: { providerCalled: true, modelUsed: 'test', tokens: { input: 100, output: 60, total: 160 } } }
    })
    const result = await analyzeEngine2State({ input: { language: 'pl', findings, history, tensions: [existingTension], questions }, apiKey: 'test', aiSupportEnabled: true, runTask })
    expect(result.ok).toBe(true)
    expect(runTask).toHaveBeenCalledTimes(1)
    expect(runTask.mock.calls[0][0].task).toBe('engine2-state-analysis-v2')
    expect(runTask.mock.calls[0][0].responseFormat.json_schema.schema.properties.explorationCandidates).not.toHaveProperty('maxItems')
    expect(JSON.stringify(runTask.mock.calls[0][0].responseFormat)).not.toContain('clientRef')
    expect(result.meta.providerCalls).toBe(1)
  })

  it.each([5, 10])('keeps all %i tensions but emits only the three selected questions', (count) => {
    const fixture = buildBreadthFixture(count)
    const validation = validateEngine2StateAnalysisOutput(fixture.output, buildEngine2StateAnalysisInput(fixture.input), { requirePanel: true })
    expect(validation.errors).toEqual([])
    const applied = applyEngine2StateAnalysis({ analysis: validation.output, ...fixture.input, requirePanel: true })
    expect(applied.ok).toBe(true)
    expect(applied.tensions).toHaveLength(count)
    expect(applied.appliedTensionChanges).toHaveLength(count)
    expect(applied.remainingUncertainties).toHaveLength(count)
    expect(applied.questionCandidates).toHaveLength(3)
    expect(applied.tensions.every((tension: any) => tension.status === 'hypothesis')).toBe(true)
    applied.tensions.forEach((tension: any, index: number) => {
      expect(tension.id).toMatch(/^engine2-tension-/)
      expect(applied.remainingUncertainties[index].relatedTensionId).toBe(tension.id)
      if (index < 3) expect(applied.questionCandidates[index].targetTensionId).toBe(tension.id)
    })
    expect(applied.tensionDiagnostics).toMatchObject({ explorationCandidateCount: count, newTensionCount: count, strongTensionCount: count, plausibleTensionCount: 0, tensionProbeQuestionCount: 3, contextQuestionCount: 0 })
  })

  it('allows context questions anchored in confirmed findings without tensions', () => {
    const analysis = baseOutput({ explorationCandidates: ['one', 'two', 'three'].map((key, index) => {
      const candidate = contextExploration(key)
      candidate.question.subjectRef.findingId = findings[index].id
      candidate.groundedInFindingIds = [findings[index].id]
      return candidate
    }) })
    const applied = applyEngine2StateAnalysis({ analysis, findings, requirePanel: true })
    expect(applied.ok).toBe(true)
    expect(applied.tensions).toEqual([])
    expect(applied.questionCandidates).toHaveLength(3)
    for (const question of applied.questionCandidates) {
      expect(question).toMatchObject({ targetType: 'observation', targetTensionId: null, targetContradictionId: null })
    }
    expect(applied.remainingUncertainties.every((entry: any) => entry.relatedTensionId === null)).toBe(true)
    expect(applied.tensionDiagnostics).toMatchObject({ newTensionCount: 0, contextQuestionCount: 3, tensionProbeQuestionCount: 0 })
  })

  it('allows a standalone tension without requesting a panel', () => {
    const analysis = baseOutput({ explorationCandidates: [createExploration('one', { question: null })] })
    const applied = applyEngine2StateAnalysis({ analysis, findings, history })
    expect(applied.ok).toBe(true)
    expect(applied.tensions).toHaveLength(1)
    expect(applied.questionCandidates).toEqual([])
  })

  it('rejects an empty candidate atomically after valid candidates', () => {
    const fixture = buildBreadthFixture(5)
    fixture.output.explorationCandidates.push({ groundedInFindingIds: [], tension: null, uncertainty: { key: 'empty', description: 'Empty candidate' }, question: null })
    const applied = applyEngine2StateAnalysis({ analysis: fixture.output, ...fixture.input, requirePanel: true })
    expect(applied.ok).toBe(false)
    expect(applied.tensions).toEqual([])
    expect(applied.questionCandidates).toEqual([])
    expect(applied.tensionEvents).toEqual([])
    expect(applied.validation.errors.join('\n')).toContain('requires tension or question')
  })

  it.each([0, 1, 2, 4])('fails an invalid panel size %i before creating any tensions', (size) => {
    const fixture = buildBreadthFixture(5)
    fixture.output.explorationCandidates.forEach((candidate: any, index: number) => {
      candidate.question = index < size ? { text: `Boundary ${index}?`, reason: 'Identify permitted boundary changes.' } : null
    })
    const applied = applyEngine2StateAnalysis({ analysis: fixture.output, ...fixture.input, requirePanel: true })
    expect(applied.ok).toBe(false)
    expect(applied.tensions).toEqual([])
    expect(applied.questionCandidates).toEqual([])
  })

  it('requires a named missing fact for a plausible mechanism', () => {
    const candidate = createExploration('one')
    candidate.tension.missingEvidence = null
    const validation = validateEngine2StateAnalysisOutput(baseOutput({ explorationCandidates: [candidate] }), context())
    expect(validation.errors.join('\n')).toContain('plausible hypothesis requires missingEvidence')
  })

  it.each(['clientRef', 'targetTensionClientRef', 'relatedTensionClientRef'])('rejects the old local field %s', (field) => {
    const candidate = createExploration('one', { [field]: 'local_1' })
    const validation = validateEngine2StateAnalysisOutput(baseOutput({ explorationCandidates: [candidate] }), context())
    expect(validation.ok).toBe(false)
    expect(validation.errors.join('\n')).toContain(`${field} is not allowed`)
  })

  it('rejects duplicate normalized uncertainty keys before ledger ID assignment', () => {
    const fixture = buildBreadthFixture(5)
    fixture.output.explorationCandidates[1].uncertainty.key = fixture.output.explorationCandidates[0].uncertainty.key
    const applied = applyEngine2StateAnalysis({ analysis: fixture.output, ...fixture.input, requirePanel: true })
    expect(applied.ok).toBe(false)
    expect(applied.tensions).toEqual([])
    expect(applied.validation.errors.join('\n')).toContain('must be unique after normalization')
  })

  it('uses order-independent pair identity for A+B and B+A', () => {
    expect(canonicalTensionPairKey({ trialId: 'trial-pair', coreSideAFindingId: 'f-a', coreSideBFindingId: 'f-b' }))
      .toBe(canonicalTensionPairKey({ trialId: 'trial-pair', coreSideAFindingId: 'f-b', coreSideBFindingId: 'f-a' }))
  })

  it('resolves duplicate tension create in a later turn to the durable pair ID and merges supporting findings', () => {
    const first = applyEngine2StateAnalysis({
      analysis: baseOutput({ explorationCandidates: [createExploration('one', { question: null })] }),
      findings,
      history,
      trialId: 'trial-pair-reuse',
      turnId: 'turn-1',
    })
    expect(first.ok).toBe(true)
    const durableId = first.tensions[0].id
    const second = applyEngine2StateAnalysis({
      analysis: baseOutput({
        explorationCandidates: [createExploration('one', {
          groundedInFindingIds: ['f-low-investment', 'f-efficiency', 'f-process'],
          question: null,
          tension: { ...createExploration('one').tension, coreSideAFindingId: 'f-efficiency', coreSideBFindingId: 'f-low-investment', mechanism: 'Nowy opis nie powinien nadpisać istniejącego mechanizmu.' },
        })],
      }),
      existingTensions: first.tensions,
      findings,
      history,
      trialId: 'trial-pair-reuse',
      turnId: 'turn-2',
    })
    expect(second.ok).toBe(true)
    expect(second.tensions).toHaveLength(1)
    expect(second.tensions[0].id).toBe(durableId)
    expect(second.tensions[0].mechanism).toBe(first.tensions[0].mechanism)
    expect(second.tensions[0].sourceFindingIds).toEqual(expect.arrayContaining(['f-low-investment', 'f-efficiency', 'f-process']))
    expect(second.tensionDiagnostics.duplicateCreateResolvedToExistingCount).toBe(1)
  })

  it('keeps supporting findings out of pairKey', () => {
    const withoutSupport = applyEngine2StateAnalysis({
      analysis: baseOutput({ explorationCandidates: [createExploration('one', { question: null })] }),
      findings,
      history,
      trialId: 'trial-support',
    })
    const withSupport = applyEngine2StateAnalysis({
      analysis: baseOutput({ explorationCandidates: [createExploration('one', { groundedInFindingIds: ['f-low-investment', 'f-efficiency', 'f-process'], question: null })] }),
      findings,
      history,
      trialId: 'trial-support',
    })
    expect(withoutSupport.tensions[0].pairKey).toBe(withSupport.tensions[0].pairKey)
  })

  it('fails the canonical delta atomically for duplicate pair creates in one delta', () => {
    const duplicate = createExploration('one', {
      tension: { ...createExploration('one').tension, coreSideAFindingId: 'f-efficiency', coreSideBFindingId: 'f-low-investment' },
      uncertainty: { key: 'different_uncertainty', description: 'Inna niewiadoma.' },
      question: null,
    })
    const applied = applyEngine2StateAnalysis({
      analysis: baseOutput({ explorationCandidates: [createExploration('one', { question: null }), duplicate] }),
      findings,
      history,
      trialId: 'trial-duplicate-delta',
    })
    expect(applied.ok).toBe(false)
    expect(applied.tensions).toEqual([])
    expect(applied.tensionEvents).toEqual([])
    expect(applied.tensionDiagnostics.duplicateCreateWithinDeltaCount).toBe(1)
  })

  it('derives side texts from core findings', () => {
    const applied = applyEngine2StateAnalysis({
      analysis: baseOutput({ explorationCandidates: [createExploration('one', { question: null })] }),
      findings,
      history,
      trialId: 'trial-side-text',
    })
    expect(applied.tensions[0]).toMatchObject({
      sideA: findings[0].text,
      sideB: findings[1].text,
      coreSideAFindingId: findings[0].id,
      coreSideBFindingId: findings[1].id,
    })
  })

  it('rejects invalid or unconfirmed core findings', () => {
    const applied = applyEngine2StateAnalysis({
      analysis: baseOutput({
        explorationCandidates: [createExploration('one', {
          groundedInFindingIds: ['f-low-investment', 'f-rejected'],
          tension: { ...createExploration('one').tension, coreSideAFindingId: 'f-low-investment', coreSideBFindingId: 'f-rejected' },
          question: null,
        })],
      }),
      findings,
      history,
      trialId: 'trial-invalid-core',
    })
    expect(applied.ok).toBe(false)
    expect(applied.validation.errors.join('\n')).toContain('coreSideBFindingId must reference a confirmed finding')
  })

  it.each([
    ['plausible', 'strong', null],
    ['strong', 'plausible', 'The process cost estimate is no longer supported.'],
    ['plausible', 'plausible', 'The exact process cost remains unknown.'],
  ])('refines %s to %s while preserving durable identity and lifecycle', (from, to, missingEvidence) => {
    const previous = { ...resolvedTension, hypothesisStrength: from, status: 'confirmed', lifecycleStatus: 'active', evidenceQuestionIds: ['q-old'] }
    const before = structuredClone(previous)
    const candidate = refineExploration({ hypothesisStrength: to, missingEvidence })
    const applied = applyRefinement(candidate, {
      existingTensions: [previous],
      findings: findings.map((finding) => finding.id === 'f-process' ? { ...finding, sourceQuestionIds: ['q-new'] } : finding),
    })
    expect(applied.validation.errors).toEqual([])
    expect(applied.tensions).toHaveLength(1)
    expect(applied.tensions[0]).toMatchObject({
      id: previous.id, pairKey: previous.pairKey,
      coreSideAFindingId: previous.coreSideAFindingId, coreSideBFindingId: previous.coreSideBFindingId,
      sideA: previous.sideA, sideB: previous.sideB,
      status: previous.status, lifecycleStatus: previous.lifecycleStatus,
      createdAt: previous.createdAt, updatedAt: '2026-09-10T12:00:00.000Z',
      mechanism: candidate.tension.mechanism, hypothesisStrength: to,
      whySpecificToThisPair: candidate.tension.whySpecificToThisPair, missingEvidence,
      sourceFindingIds: ['f-low-investment', 'f-efficiency', 'f-process'],
      evidenceMessageIds: ['u-initial', 'u-answer'], evidenceQuestionIds: ['q-old', 'q-new'],
    })
    expect(previous).toEqual(before)
    expect(applied.questionCandidates[0].targetRef).toBe(previous.id)
    expect(applied.tensionEvents).toEqual([expect.objectContaining({ entityId: previous.id, operation: 'refine' })])
    expect(applied.tensionDiagnostics).toMatchObject({
      refinedTensionCount: 1, refinedTensionIds: [previous.id],
      strengthTransitions: [{ targetTensionId: previous.id, from, to }],
    })
    expect(buildEngine2StateAnalysisInput({ tensions: applied.tensions }).canonicalTensions[0]).toMatchObject({
      hypothesisStrength: to, mechanism: candidate.tension.mechanism,
      whySpecificToThisPair: candidate.tension.whySpecificToThisPair, missingEvidence,
    })
  })

  it('keeps the Refine schema self-contained with the durable target as its only identity reference', () => {
    const variants = ENGINE2_STATE_ANALYSIS_RESPONSE_FORMAT.json_schema.schema.properties.explorationCandidates.items.properties.tension.anyOf
    expect(variants.map((schema: any) => schema.properties?.mode?.const || null)).toEqual(['create', 'existing', 'refine', null])
    const refine = variants[2]
    expect(refine.additionalProperties).toBe(false)
    expect(Object.keys(refine.properties).sort()).toEqual(['mode', 'targetTensionId', 'mechanism', 'hypothesisStrength', 'whySpecificToThisPair', 'missingEvidence', 'reason'].sort())
  })

  it.each(['coreSideAFindingId', 'coreSideBFindingId', 'sideA', 'sideB', 'pairKey', 'status'])('rejects injected %s in Refine without applying any candidate', (field) => {
    const applied = applyRefinement(refineExploration({ [field]: 'another-pair' }))
    expect(applied.ok).toBe(false)
    expect(applied.validation.errors.join('\n')).toContain(`${field} is not allowed`)
    expect(applied.tensions).toEqual([resolvedTension])
    expect(applied.tensionEvents).toEqual([])
  })

  it.each(['engine2-tension-missing', 'local-reference'])('fails nonexistent or invalid refine target %s atomically', (targetTensionId) => {
    const applied = applyRefinement(refineExploration(), {
      analysis: baseOutput({ explorationCandidates: [createExploration('two'), refineExploration({ targetTensionId })] }),
    })
    expect(applied.ok).toBe(false)
    expect(applied.tensions).toEqual([resolvedTension])
    expect(applied.appliedTensionChanges).toEqual([])
    expect(applied.tensionEvents).toEqual([])
    expect(applied.questionCandidates).toEqual([])
    expect(applied.tensionDiagnostics).toMatchObject({ refinedTensionCount: 0, refinedTensionIds: [], strengthTransitions: [] })
  })

  it.each([
    ['plausible', null], ['plausible', '   '], ['plausible', 123],
    ['strong', 'Evidence is missing'], ['strong', ''], ['strong', '   '],
  ])('rejects refine strength %s with invalid missingEvidence %j', (hypothesisStrength, missingEvidence) => {
    const applied = applyRefinement(refineExploration({ hypothesisStrength, missingEvidence }))
    expect(applied.ok).toBe(false)
    expect(applied.validation.errors.join('\n')).toContain('requires missingEvidence')
    expect(applied.tensions).toEqual([resolvedTension])
  })

  it.each(['update', 'dismiss'])('rejects refine and lifecycle %s on the same target atomically', (operation) => {
    const applied = applyRefinement(refineExploration(), {
      analysis: baseOutput({
        explorationCandidates: [createExploration('two'), refineExploration()],
        tensionChanges: [{
          operation, targetTensionId: resolvedTension.id, status: operation === 'dismiss' ? 'dismissed' : 'hypothesis',
          sideA: resolvedTension.sideA, sideB: resolvedTension.sideB, mechanism: resolvedTension.mechanism,
          sourceFindingIds: resolvedTension.sourceFindingIds, evidenceMessageIds: [], evidenceQuestionIds: [], reason: 'Lifecycle reason.',
        }],
      }),
    })
    expect(applied.ok).toBe(false)
    expect(applied.validation.errors.join('\n')).toContain('cannot share a target with a lifecycle operation')
    expect(applied.tensions).toEqual([resolvedTension])
    expect(applied.questionCandidates).toEqual([])
    expect(applied.tensionEvents).toEqual([])
  })

  it('rejects multiple refinements of one target instead of using array order', () => {
    const second = refineExploration({ mechanism: 'A competing refinement.' })
    second.uncertainty.key = 'other_refinement'
    const applied = applyRefinement(refineExploration(), { analysis: baseOutput({ explorationCandidates: [refineExploration(), second] }) })
    expect(applied.ok).toBe(false)
    expect(applied.validation.errors.join('\n')).toContain('duplicate refine target')
    expect(applied.tensions).toEqual([resolvedTension])
  })

  it('requires both original confirmed core findings in refine grounding', () => {
    const candidate = refineExploration()
    candidate.groundedInFindingIds = ['f-low-investment', 'f-process']
    expect(applyRefinement(candidate).validation.errors.join('\n')).toContain('both confirmed core findings')
    const applied = applyRefinement(refineExploration(), { findings: findings.map((finding) => finding.id === 'f-efficiency' ? { ...finding, status: 'pending' } : finding) })
    expect(applied.ok).toBe(false)
    expect(applied.tensions).toEqual([resolvedTension])
  })

  it('does not infer resolved refine identity from legacy text or source findings', () => {
    const applied = applyRefinement(refineExploration(), { existingTensions: [existingTension] })
    expect(applied.ok).toBe(false)
    expect(applied.validation.errors.join('\n')).toContain('resolved identity')
    expect(applied.tensions).toEqual([existingTension])
  })

  it('preserves all semantic content for duplicate Create and Existing exploration', () => {
    const duplicate = createExploration('duplicate', {
      tension: { ...createExploration('one').tension, hypothesisStrength: 'strong', missingEvidence: null, mechanism: 'A different stronger mechanism.' },
    })
    for (const candidate of [duplicate, createExploration('existing', { tension: { mode: 'existing', targetTensionId: resolvedTension.id } })]) {
      const applied = applyRefinement(candidate)
      expect(applied.ok).toBe(true)
      expect(applied.tensions).toHaveLength(1)
      expect(applied.tensions[0]).toMatchObject({
        id: resolvedTension.id, pairKey: resolvedTension.pairKey, mechanism: resolvedTension.mechanism,
        hypothesisStrength: resolvedTension.hypothesisStrength, whySpecificToThisPair: resolvedTension.whySpecificToThisPair,
        missingEvidence: resolvedTension.missingEvidence, status: resolvedTension.status,
      })
      expect(applied.tensionDiagnostics.refinedTensionCount).toBe(0)
    }
  })

  it('rejects semantic mechanism changes through lifecycle operations', () => {
    const applied = applyRefinement(refineExploration(), {
      analysis: baseOutput({ explorationCandidates: [], tensionChanges: [{
        operation: 'update', targetTensionId: resolvedTension.id, status: 'hypothesis',
        sideA: resolvedTension.sideA, sideB: resolvedTension.sideB, mechanism: 'Implicit semantic update.',
        sourceFindingIds: resolvedTension.sourceFindingIds, evidenceMessageIds: [], evidenceQuestionIds: [], reason: 'Change mechanism.',
      }] }),
    })
    expect(applied.ok).toBe(false)
    expect(applied.validation.errors.join('\n')).toContain('semantic changes require refine')
    expect(applied.tensions).toEqual([resolvedTension])
  })

  it('derives identical context identity for paraphrases and different uncertainty keys across turns', () => {
    const results = ['Where will the product be used?', 'In which conditions will people use it?'].map((questionText, index) => applyEngine2StateAnalysis({
      analysis: baseOutput({ explorationCandidates: [contextExploration(`context_${index}`, questionText)] }),
      findings, turnId: `turn-${index}`, history: [{ id: `message-${index}`, role: 'user', content: 'Context.' }],
    }))
    expect(results.every((result) => result.ok)).toBe(true)
    const expected = JSON.stringify([null, 'describe_context', { kind: 'finding', findingId: findings[0].id }, 'usage_condition'])
    for (const result of results) {
      expect(result.questionCandidates[0].targetRef).toBeNull()
      expect(result.questionCandidates[0].identityKey).toBe(expected)
    }
    expect(canonicalQuestionIdentityKey({ ...results[0].questionCandidates[0], subjectRef: { kind: 'finding', side: null, findingId: findings[1].id } })).not.toBe(expected)
  })

  it.each([
    { kind: 'context', findingId: null, side: null },
    { kind: 'none', findingId: null, side: null },
    { kind: 'tension', findingId: null, side: 'both' },
    { kind: 'finding', findingId: null, side: null },
    { kind: 'finding', findingId: 'f-missing', side: null },
    { kind: 'finding', findingId: 'f-rejected', side: null },
    { kind: 'finding', findingId: 'f-low-investment', side: 'sideA' },
    { kind: 'finding', findingId: 'f-low-investment', side: 'invalid' },
  ])('fails context questions without a valid durable anchor: %j', (subjectRef) => {
    const candidate = contextExploration()
    candidate.question.subjectRef = subjectRef
    const applied = applyEngine2StateAnalysis({ analysis: baseOutput({ explorationCandidates: [createExploration('two'), candidate] }), findings })
    expect(applied.ok).toBe(false)
    expect(applied.validation.errors.join('\n')).toContain('.question.subjectRef')
    expect(applied.tensions).toEqual([])
    expect(applied.questionCandidates).toEqual([])
  })

  it('marks historical tensions without core IDs as legacy unresolved without text matching fallback', () => {
    const built = buildEngine2StateAnalysisInput({ findings, history, tensions: [existingTension], trialId: 'trial-legacy' })
    expect(built.canonicalTensions[0]).toMatchObject({ identityStatus: 'legacy_unresolved', pairKey: null })
  })

  it('does not resolve creates to legacy tensions by side text or sourceFindingIds', () => {
    const legacy = {
      ...existingTension,
      sideA: findings[0].text,
      sideB: findings[1].text,
      sourceFindingIds: ['f-low-investment', 'f-efficiency'],
    }
    const applied = applyEngine2StateAnalysis({
      analysis: baseOutput({ explorationCandidates: [createExploration('one', { question: null })] }),
      existingTensions: [legacy],
      findings,
      history,
      trialId: 'trial-no-text-match',
    })
    expect(applied.ok).toBe(true)
    expect(applied.tensions).toHaveLength(2)
    expect(applied.tensionDiagnostics.duplicateCreateResolvedToExistingCount).toBe(0)
    expect(applied.tensions[0]).toMatchObject({ id: legacy.id, identityStatus: 'legacy_unresolved' })
  })

})
