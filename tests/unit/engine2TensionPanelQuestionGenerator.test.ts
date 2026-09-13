import { describe, expect, it, vi } from 'vitest'
import {
  buildEngine2TensionPanelQuestionInput,
  generateEngine2TensionPanelQuestions,
  mapEngine2QuestionTensionReferences,
} from '../../src/lib/server/engine2TensionPanelQuestionGenerator.js'
import { applyEngine2TensionCandidates } from '../../src/lib/server/engine2ContradictionDetector.js'

const findings = [
  {
    id: 'f-small',
    semanticKey: 'small_lamp',
    content: 'Lampa ma być mała i zajmować mało miejsca na biurku.',
    status: 'confirmed',
    sourceMessageIds: ['u-small'],
  },
  {
    id: 'f-stable',
    semanticKey: 'stable_lamp',
    content: 'Lampa ma być stabilna i nie przewracać się podczas pracy.',
    status: 'confirmed',
    sourceMessageIds: ['u-stable'],
  },
  {
    id: 'f-portable',
    semanticKey: 'portable_lamp',
    content: 'Lampa ma być łatwa do przenoszenia między pokojami.',
    status: 'confirmed',
    sourceMessageIds: ['u-portable'],
  },
  {
    id: 'f-bright',
    semanticKey: 'bright_lamp',
    content: 'Lampa ma dawać jasne światło do precyzyjnej pracy.',
    status: 'confirmed',
    sourceMessageIds: ['u-bright'],
  },
]

const tension = (key: string, ids = ['f-small', 'f-stable']) => ({
  candidateId: `candidate-${key}`,
  type: 'tradeoff_tension',
  title: `Napięcie ${key}`,
  description: 'Jedno wymaganie może utrudniać spełnienie drugiego wymagania.',
  sideA: 'Pierwsza strona napięcia',
  sideB: 'Druga strona napięcia',
  supportingFindingIds: ids,
  sourceMessageIds: ids.map((id) => id.replace(/^f-/, 'u-')),
  evidenceStatus: 'supported',
  evidenceReason: 'Obie strony mają potwierdzone ustalenia i plausible mechanizm napięcia.',
  semanticKey: key,
  semanticFingerprint: key,
  clusterRelation: 'new_cluster',
  relatedTensionId: null,
  relatedClusterId: null,
  clusterTitle: `Klaster ${key}`,
  relevanceStatus: 'unclear',
  relevanceEvidence: null,
  distinctnessReason: 'Osobny obszar decyzji projektowej.',
  duplicateOfTensionId: null,
  processSource: null,
  rejectionReason: null,
})

const question = (key: string, targetTensionCandidateId: string | null, targetType = 'contradiction_probe') => ({
  clientRef: key,
  semanticKey: key,
  question: `Czy chcesz rozstrzygnąć obszar ${key} w najbliższej decyzji projektowej?`,
  intent: 'Ustalić jeden konkretny warunek projektu.',
  presentation: 'panel',
  reason: 'Wynika z potwierdzonych ustaleń.',
  groundedInFindingIds: ['f-small'],
  concreteAnchorText: 'potwierdzone ustalenie o lampie',
  uncertaintyToResolve: 'konkretny nierozstrzygnięty warunek',
  userCanAnswerFromExperience: true,
  forbiddenGenericCategoryQuestion: false,
  targetType,
  targetContradictionId: null,
  targetTensionCandidateId,
  targetTensionId: null,
  nonTensionExplorationTarget: targetTensionCandidateId ? null : key,
  explorationArea: key,
  semanticExplorationKey: key,
  contradictionHypothesis: targetTensionCandidateId ? `Hipoteza napięcia ${key}` : null,
  matrixInspiration: 'internal improving/worsening axis',
  matrixInspirationIsHypothesis: true,
  noveltyReason: 'Sprawdza nową niewiadomą w rozmowie.',
  diversityReason: 'Dotyczy osobnego obszaru eksploracji.',
  whyNotDuplicate: 'Nie powtarza wcześniejszego pytania.',
  questionPurpose: 'Odkryć fakt potrzebny do dalszej analizy.',
})

describe('Engine 2 combined tension panel question generator', () => {
  it('returns separate tensionCandidates and exactly three questionCandidates from one provider call', async () => {
    const data = {
      schemaVersion: 'engine2.tension_panel_questions.v1',
      tensionCandidates: [
        tension('small_vs_stable'),
        tension('portable_vs_stable', ['f-portable', 'f-stable']),
        tension('bright_vs_small', ['f-bright', 'f-small']),
        tension('bright_vs_portable', ['f-bright', 'f-portable']),
      ],
      questionCandidates: [
        question('small_stability_priority', 'candidate-small_vs_stable'),
        question('portable_stability_boundary', 'candidate-portable_vs_stable'),
        question('brightness_usage_context', null, 'usage_example'),
      ],
    }
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, modelUsed: 'test', tokens: { input: 100, output: 80, total: 180 } } }
    })

    const result = await generateEngine2TensionPanelQuestions({
      input: { language: 'pl', confirmedFindings: findings, allFindings: findings, contradictions: [], tensions: [], tensionClusters: [], questions: [], history: [] },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })

    expect(result.ok).toBe(true)
    expect(result.tensionCandidates).toHaveLength(4)
    expect(result.questionCandidates).toHaveLength(3)
    expect(result.meta.broadDiscoveryCandidateCount).toBe(4)
    expect(result.meta.questionCandidateCount).toBe(3)
    expect(result.meta.questionSelectionDidNotTruncateDiscovery).toBe(true)
    expect(runTask).toHaveBeenCalledTimes(1)
    expect(runTask.mock.calls[0][0].task).toBe('engine2-tension-panel-questions')
    expect(result.meta.providerCalls).toBe(1)
  })

  it('demotes relevant tension candidates without user-grounded relevance evidence', async () => {
    const data = {
      schemaVersion: 'engine2.tension_panel_questions.v1',
      tensionCandidates: [{
        ...tension('portable_vs_stable', ['f-portable', 'f-stable']),
        relevanceStatus: 'relevant',
        relevanceEvidence: null,
        evidenceReason: 'Lekka konstrukcja może być mniej stabilna.',
      }],
      questionCandidates: [
        question('portable_stability_relation', 'candidate-portable_vs_stable'),
        question('brightness_usage_context', null, 'usage_example'),
        question('small_success_test', null, 'success_test'),
      ],
    }
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, modelUsed: 'test', tokens: { input: 50, output: 50, total: 100 } } }
    })

    const result = await generateEngine2TensionPanelQuestions({
      input: {
        language: 'pl',
        confirmedFindings: findings,
        allFindings: findings,
        contradictions: [],
        tensions: [],
        tensionClusters: [],
        questions: [],
        history: [
          { id: 'u-portable', role: 'user', content: 'Lampa ma być łatwa do przenoszenia między pokojami.' },
          { id: 'u-stable', role: 'user', content: 'Lampa ma być stabilna i nie przewracać się podczas pracy.' },
        ],
      },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })

    expect(result.ok).toBe(true)
    expect(result.tensionCandidates[0]).toMatchObject({
      relevanceStatus: 'unclear',
      relevanceEvidence: null,
    })
    expect(result.meta.rawRelevantCount).toBe(1)
    expect(result.meta.appliedRelevantCount).toBe(0)
    expect(result.meta.relevanceDemotedCount).toBe(1)
    expect(result.meta.relevanceDecisions[0]).toMatchObject({
      requestedRelevanceStatus: 'relevant',
      appliedRelevanceStatus: 'unclear',
      relevanceEvidencePresent: false,
      relevanceDemoted: true,
      demotionReason: 'MISSING_RELEVANCE_EVIDENCE',
    })
    expect(result.questionCandidates).toHaveLength(3)
    expect(runTask).toHaveBeenCalledTimes(1)
  })

  it('keeps relevant tension candidates with case-specific user evidence', async () => {
    const evidenced = {
      ...tension('thin_housing_vs_drop_test', ['f-small', 'f-stable']),
      relevanceStatus: 'relevant',
      relevanceEvidence: {
        sourceMessageIds: ['u-case'],
        evidenceText: 'po odchudzeniu obudowa pęka w teście upadku',
        evidenceKind: 'explicit_relation',
      },
    }
    const data = {
      schemaVersion: 'engine2.tension_panel_questions.v1',
      tensionCandidates: [evidenced],
      questionCandidates: [
        question('housing_failure_cause', 'candidate-thin_housing_vs_drop_test'),
        question('brightness_usage_context', null, 'usage_example'),
        question('small_success_test', null, 'success_test'),
      ],
    }
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, modelUsed: 'test', tokens: { input: 50, output: 50, total: 100 } } }
    })

    const result = await generateEngine2TensionPanelQuestions({
      input: {
        language: 'pl',
        confirmedFindings: findings,
        allFindings: findings,
        contradictions: [],
        tensions: [],
        tensionClusters: [],
        questions: [{
          id: 'q-housing',
          targetContradictionId: 'thin_housing_vs_drop_test',
          answeredByMessageIds: ['u-case'],
          createdAt: '2026-09-08T10:00:00.000Z',
        }],
        history: [{ id: 'u-case', role: 'user', content: 'Po odchudzeniu obudowa pęka w teście upadku.', replyToQuestionId: 'q-housing', createdAt: '2026-09-08T10:01:00.000Z' }],
      },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })
    const applied = applyEngine2TensionCandidates({
      candidates: result.tensionCandidates,
      existingTensions: [],
      existingClusters: [],
      findings,
      history: [{ id: 'u-case', role: 'user', content: 'Po odchudzeniu obudowa pęka w teście upadku.', replyToQuestionId: 'q-housing', createdAt: '2026-09-08T10:01:00.000Z' }],
      questions: [{
        id: 'q-housing',
        targetContradictionId: 'thin_housing_vs_drop_test',
        answeredByMessageIds: ['u-case'],
        createdAt: '2026-09-08T10:00:00.000Z',
      }],
      trialId: 'trial-evidenced-relevance',
    })

    expect(result.tensionCandidates[0]).toMatchObject({
      relevanceStatus: 'relevant',
      relevanceEvidence: evidenced.relevanceEvidence,
    })
    expect(result.meta.appliedRelevantCount).toBe(1)
    expect(result.meta.relevanceDemotedCount).toBe(0)
    expect(applied.tensions[0]).toMatchObject({
      relevanceStatus: 'relevant',
      lifecycleStatus: 'active',
    })
    expect(applied.tensionDiagnostics).toMatchObject({
      rawRelevantCount: 1,
      appliedRelevantCount: 1,
      relevanceDemotedCount: 0,
      activeCount: 1,
    })
  })

  it('reframes unclear tension questions as mechanism verification without dropping below three questions', async () => {
    const data = {
      schemaVersion: 'engine2.tension_panel_questions.v1',
      tensionCandidates: [
        tension('small_vs_stable'),
        tension('portable_vs_stable', ['f-portable', 'f-stable']),
        tension('bright_vs_small', ['f-bright', 'f-small']),
        tension('bright_vs_portable', ['f-bright', 'f-portable']),
        tension('small_vs_bright', ['f-small', 'f-bright']),
      ],
      questionCandidates: [
        {
          ...question('small_stability_compromise', 'candidate-small_vs_stable'),
          question: 'Jakie kompromisy ze stabilnością jesteście gotowi zaakceptować, aby utrzymać mały rozmiar lampy?',
          reason: 'To kluczowe napięcie wynikające z potwierdzonych wymagań.',
          questionPurpose: 'Ustalić akceptowalny kompromis.',
        },
        question('portable_stability_boundary', 'candidate-portable_vs_stable'),
        question('brightness_usage_context', null, 'usage_example'),
      ],
    }
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, modelUsed: 'test', tokens: { input: 100, output: 80, total: 180 } } }
    })

    const result = await generateEngine2TensionPanelQuestions({
      input: { language: 'pl', confirmedFindings: findings, allFindings: findings, contradictions: [], tensions: [], tensionClusters: [], questions: [], history: [] },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })

    expect(result.ok).toBe(true)
    expect(result.tensionCandidates).toHaveLength(5)
    expect(result.questionCandidates).toHaveLength(3)
    expect(result.questionCandidates[0]).toMatchObject({
      semanticKey: 'small_stability_compromise',
      targetType: 'contradiction_probe',
      reason: 'Sprawdza, czy relacja między potwierdzonymi wymaganiami ma konkretne znaczenie.',
    })
    expect(result.questionCandidates[0].question).toContain('Czy w tym przypadku')
    expect(result.questionCandidates[0].question).toContain('rzeczywiście utrudnia')
    expect(result.questionCandidates[0].question).not.toContain('kompromis')
    expect(result.questionCandidates[0].question).not.toContain('Wasz')
    expect(result.questionCandidates[0].question).not.toContain('Wy')
    expect(result.questionCandidates[0].question).not.toContain('w tym projekcie')
    expect(result.questionCandidates[0].reason).not.toContain('kluczowe napięcie')
    expect(result.partialValidation.questions.repairedCandidateCount).toBe(1)
    expect(result.meta.providerCalls).toBe(1)
  })

  it('repairs Polish second-person plural wording for unclear targeted tensions', async () => {
    const data = {
      schemaVersion: 'engine2.tension_panel_questions.v1',
      tensionCandidates: [tension('small_vs_stable')],
      questionCandidates: [
        {
          ...question('small_stability_wasz_projekt', 'candidate-small_vs_stable'),
          question: 'Czy w waszym projekcie możecie opisać, jakie są wasze doświadczenia ze stabilnością?',
          intent: 'Sprawdzić wasze doświadczenia.',
          reason: 'Dotyczy waszym przypadku relacji wymagań.',
        },
        question('usage_boundary', null, 'boundary'),
        question('success_test', null, 'success_test'),
      ],
    }
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, modelUsed: 'test', tokens: { input: 50, output: 50, total: 100 } } }
    })

    const result = await generateEngine2TensionPanelQuestions({
      input: { language: 'pl', confirmedFindings: findings, allFindings: findings, contradictions: [], tensions: [], tensionClusters: [], questions: [], history: [] },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })

    expect(result.ok).toBe(true)
    expect(result.questionCandidates[0].question).toContain('Czy w tym przypadku')
    expect(result.questionCandidates[0].question).toContain('rzeczywiście utrudnia')
    expect(result.questionCandidates[0].question).not.toMatch(/\b(waszym|wasze|możecie|wy|Wy|Państwo|Państwa)\b/)
    expect(result.questionCandidates[0].question).not.toContain('kompromis')
    expect(result.partialValidation.questions.repairedCandidateCount).toBe(1)
  })

  it('repairs unconditional Polish constraints wording for unclear targeted tensions', async () => {
    const data = {
      schemaVersion: 'engine2.tension_panel_questions.v1',
      tensionCandidates: [tension('small_vs_stable')],
      questionCandidates: [
        {
          ...question('small_stability_constraints', 'candidate-small_vs_stable'),
          question: 'Jakie są główne ograniczenia?',
        },
        question('usage_boundary', null, 'boundary'),
        question('success_test', null, 'success_test'),
      ],
    }
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, modelUsed: 'test', tokens: { input: 50, output: 50, total: 100 } } }
    })

    const result = await generateEngine2TensionPanelQuestions({
      input: { language: 'pl', confirmedFindings: findings, allFindings: findings, contradictions: [], tensions: [], tensionClusters: [], questions: [], history: [] },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })

    expect(result.ok).toBe(true)
    expect(result.questionCandidates[0].question).toContain('Jeśli tak')
    expect(result.questionCandidates[0].question).not.toBe('Jakie są główne ograniczenia?')
    expect(result.questionCandidates).toHaveLength(3)
    expect(result.meta.providerCalls).toBe(1)
  })

  it('maps temporary candidate IDs to persisted tension IDs after applying tensions', () => {
    const applied = applyEngine2TensionCandidates({
      candidates: [tension('small_vs_stable')],
      existingTensions: [],
      existingClusters: [],
      findings,
      trialId: 'trial-map',
    })
    const mapped = mapEngine2QuestionTensionReferences({
      questionCandidates: [question('small_stability_priority', 'candidate-small_vs_stable')],
      appliedTensionCandidates: applied.appliedTensionCandidates,
      existingTensions: applied.tensions,
    })

    expect(mapped[0].targetContradictionId).toBe(applied.appliedTensionCandidates[0].assignedTensionId)
    expect(mapped[0].targetTensionId).toBe(applied.appliedTensionCandidates[0].assignedTensionId)
  })

  it('keeps valid questions when one tension candidate is invalid', async () => {
    const data = {
      schemaVersion: 'engine2.tension_panel_questions.v1',
      tensionCandidates: [
        tension('small_vs_stable'),
        { ...tension('weak_unknown'), supportingFindingIds: ['missing-finding'] },
      ],
      questionCandidates: [
        question('small_stability_priority', 'candidate-small_vs_stable'),
        question('usage_boundary', null, 'boundary'),
        question('success_test', null, 'success_test'),
      ],
    }
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, modelUsed: 'test', tokens: { input: 50, output: 50, total: 100 } } }
    })

    const result = await generateEngine2TensionPanelQuestions({
      input: { language: 'pl', confirmedFindings: findings, allFindings: findings, contradictions: [], tensions: [], tensionClusters: [], questions: [], history: [] },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })
    const applied = applyEngine2TensionCandidates({
      candidates: result.tensionCandidates,
      existingTensions: [],
      existingClusters: [],
      findings,
      trialId: 'trial-invalid-tension',
    })

    expect(result.questionCandidates).toHaveLength(3)
    expect(applied.appliedTensionCandidates).toHaveLength(1)
    expect(applied.rejectedTensionCandidates).toHaveLength(1)
  })

  it('keeps valid tensions when one question candidate is invalid', async () => {
    const data = {
      schemaVersion: 'engine2.tension_panel_questions.v1',
      tensionCandidates: [tension('small_vs_stable')],
      questionCandidates: [
        { ...question('bad_question', 'candidate-small_vs_stable'), groundedInFindingIds: ['missing-finding'] },
        question('usage_boundary', null, 'boundary'),
        question('success_test', null, 'success_test'),
      ],
    }
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, modelUsed: 'test', tokens: { input: 50, output: 50, total: 100 } } }
    })

    const result = await generateEngine2TensionPanelQuestions({
      input: { language: 'pl', confirmedFindings: findings, allFindings: findings, contradictions: [], tensions: [], tensionClusters: [], questions: [], history: [] },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })

    expect(result.tensionCandidates).toHaveLength(1)
    expect(result.questionCandidates.map((candidate) => candidate.semanticKey)).toEqual(['usage_boundary', 'success_test'])
    expect(result.partialValidation.questions.invalidCandidateCount).toBe(1)
  })

  it('does not invent weak tensions when non-tension questions are needed', async () => {
    const data = {
      schemaVersion: 'engine2.tension_panel_questions.v1',
      tensionCandidates: [],
      questionCandidates: [
        question('usage_context', null, 'usage_example'),
        question('budget_boundary', null, 'boundary'),
        question('success_test', null, 'success_test'),
      ],
    }
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, modelUsed: 'test', tokens: { input: 50, output: 50, total: 100 } } }
    })

    const result = await generateEngine2TensionPanelQuestions({
      input: { language: 'pl', confirmedFindings: findings, allFindings: findings, contradictions: [], tensions: [], tensionClusters: [], questions: [], history: [] },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })

    expect(result.ok).toBe(true)
    expect(result.tensionCandidates).toEqual([])
    expect(result.questionCandidates).toHaveLength(3)
  })

  it('keeps diversity enforcement and previous tension cluster context in the combined input', async () => {
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      const parsedInput = JSON.parse(options.input)
      expect(parsedInput.phaseA).toBeUndefined()
      expect(parsedInput.phaseB).toBeUndefined()
      expect(parsedInput.existingTensionClusters).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'cluster-existing', tensionIds: ['tension-existing'] }),
      ]))
      const data = {
        schemaVersion: 'engine2.tension_panel_questions.v1',
        tensionCandidates: [],
        questionCandidates: [
          question('usage_context', null, 'usage_example'),
          question('usage_context_duplicate', null, 'boundary'),
          question('success_test', null, 'success_test'),
        ].map((entry, index) => index === 1 ? { ...entry, semanticExplorationKey: 'usage_context' } : entry),
      }
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, modelUsed: 'test', tokens: { input: 50, output: 50, total: 100 } } }
    })

    const result = await generateEngine2TensionPanelQuestions({
      input: {
        language: 'pl',
        confirmedFindings: findings,
        allFindings: findings,
        contradictions: [],
        tensions: [{ id: 'tension-existing', semanticKey: 'existing', description: 'Istniejące napięcie.', lifecycleStatus: 'detected' }],
        tensionClusters: [{ id: 'cluster-existing', tensionIds: ['tension-existing'] }],
        questions: [],
        history: [],
      },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })

    expect(result.questionCandidates.map((candidate) => candidate.semanticKey)).toEqual(['usage_context', 'success_test'])
    expect(result.meta.distinctExplorationAreaCount).toBe(2)
  })

  it('supplies recent mechanism findings so related tension questions ask only for the missing link', async () => {
    const mechanismFindings = [
      {
        id: 'f-functional-options',
        semanticKey: 'easy_addition_of_functional_options',
        content: 'Produkt ma umożliwiać łatwe dołożenie funkcjonalnych opcji.',
        status: 'confirmed',
        sourceMessageIds: ['u-requirements'],
      },
      {
        id: 'f-low-cost',
        semanticKey: 'low_manufacturing_cost',
        content: 'Produkt ma mieć niski koszt produkcji.',
        status: 'confirmed',
        sourceMessageIds: ['u-requirements'],
      },
      {
        id: 'f-scaling-tools',
        semanticKey: 'scaling_requires_production_line_tool_change',
        content: 'Łatwe skalowanie produktu w tym projekcie wymaga wymiany kilku narzędzi linii produkcyjnej.',
        status: 'confirmed',
        sourceMessageIds: ['u-scaling-answer'],
      },
      {
        id: 'f-tooling-burden',
        semanticKey: 'tool_changes_imply_production_burden',
        content: 'Wymiana narzędzi linii produkcyjnej oznacza dodatkowe obciążenie wdrożeniowe i produkcyjne.',
        status: 'confirmed',
        sourceMessageIds: ['u-scaling-answer'],
      },
    ]
    const data = {
      schemaVersion: 'engine2.tension_panel_questions.v1',
      tensionCandidates: [{
        ...tension('functional_options_vs_low_cost', ['f-functional-options', 'f-low-cost']),
        candidateId: 'candidate-functional-options-cost',
        description: 'Dołożenie funkcjonalnych opcji może utrudniać utrzymanie niskiego kosztu produkcji.',
        sideA: 'Łatwe dołożenie funkcjonalnych opcji',
        sideB: 'Niski koszt produkcji',
        sideAFindingIds: ['f-functional-options'],
        sideBFindingIds: ['f-low-cost'],
        supportingFindingIds: ['f-functional-options', 'f-low-cost'],
        relevanceStatus: 'unclear',
        relevanceEvidence: null,
      }],
      questionCandidates: [
        {
          ...question('functional_options_tooling_link', 'candidate-functional-options-cost'),
          question: 'Czy dołożenie funkcjonalnych opcji również wymaga dodatkowych lub innych narzędzi albo zmian procesu?',
          intent: 'Sprawdzić brakujący link między opcjami funkcjonalnymi a znanym mechanizmem narzędziowym.',
          reason: 'Rozmowa potwierdziła mechanizm narzędziowy dla skalowania, ale nie dla opcji funkcjonalnych.',
          groundedInFindingIds: ['f-functional-options', 'f-low-cost', 'f-scaling-tools', 'f-tooling-burden'],
          uncertaintyToResolve: 'Czy opcje funkcjonalne korzystają z tego samego mechanizmu narzędziowego.',
        },
        { ...question('sales_price_boundary', null, 'boundary'), groundedInFindingIds: ['f-low-cost'] },
        { ...question('options_success_test', null, 'success_test'), groundedInFindingIds: ['f-functional-options'] },
      ],
    }
    const generatorInput = {
      language: 'pl',
      confirmedFindings: mechanismFindings,
      allFindings: mechanismFindings,
      contradictions: [],
      tensions: [],
      tensionClusters: [],
      questions: [{
        id: 'q-scaling',
        targetContradictionId: 'engine2-tension-scaling',
        answeredByMessageIds: ['u-scaling-answer'],
        createdAt: '2026-09-08T10:00:00.000Z',
      }],
      history: [
        { id: 'u-requirements', role: 'user', content: 'Produkt ma mieć opcje i niski koszt.' },
        {
          id: 'u-scaling-answer',
          role: 'user',
          content: 'Skalowanie polega na zmianie rozmiaru. W celu zmiany rozmiaru konieczna jest wymiana kilku narzędzi linii produkcyjnej.',
          replyToQuestionId: 'q-scaling',
          createdAt: '2026-09-08T10:01:00.000Z',
        },
      ],
    }
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      const input = JSON.parse(options.input)
      expect(input.confirmedFindings.find((finding: any) => finding.id === 'f-scaling-tools')).toMatchObject({
        semanticKey: 'scaling_requires_production_line_tool_change',
        sourceMessageIds: ['u-scaling-answer'],
      })
      expect(input.recentUserDerivedMechanismFindings).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'f-scaling-tools' }),
        expect.objectContaining({ id: 'f-tooling-burden' }),
      ]))
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, modelUsed: 'test', tokens: { input: 100, output: 80, total: 180 } } }
    })

    expect(buildEngine2TensionPanelQuestionInput(generatorInput).recentUserDerivedMechanismFindings)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ semanticKey: 'scaling_requires_production_line_tool_change' }),
      ]))

    const result = await generateEngine2TensionPanelQuestions({
      input: generatorInput,
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })

    expect(result.ok).toBe(true)
    expect(runTask).toHaveBeenCalledTimes(1)
    expect(result.questionCandidates).toHaveLength(3)
    expect(result.questionCandidates[0].question).toContain('również wymaga')
    expect(result.questionCandidates[0].question).toMatch(/narzędzi|procesu/)
    expect(result.questionCandidates[0].question).not.toMatch(/zwiększa koszty.*głównym powodem|zwiększają koszty.*dlaczego/i)
    expect(result.tensionCandidates[0]).toMatchObject({
      semanticKey: 'functional_options_vs_low_cost',
      relevanceStatus: 'unclear',
      relevanceEvidence: null,
    })
    expect(result.meta.providerCalls).toBe(1)
  })

})
