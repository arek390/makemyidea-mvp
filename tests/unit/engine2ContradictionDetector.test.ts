import { describe, expect, it, vi } from 'vitest'
import {
  applyEngine2TensionCandidates,
  buildEngine2ContradictionDetectionInput,
  canonicalizeEngine2TensionCandidates,
  detectEngine2Contradictions,
  ENGINE2_CONTRADICTION_DETECTION_OUTPUT_TOKENS,
  ENGINE2_TENSION_CANDIDATE_LIMIT,
  ENGINE2_CONTRADICTION_DETECTION_SYSTEM_PROMPT,
  summarizeEngine2Tensions,
  validateEngine2ContradictionDetectionOutput,
} from '../../src/lib/server/engine2ContradictionDetector.js'

describe('Engine 2 contradiction detector', () => {
  it('passes recent conversation and latest user answer to the detector', () => {
    const input = buildEngine2ContradictionDetectionInput({
      language: 'pl',
      confirmedFindings: [{
        id: 'f-zone',
        semanticKey: 'lamp_light_intensity_zones',
        content: 'Chcesz regulować intensywność światła w jednej strefie na raz lub jednocześnie.',
        status: 'confirmed',
        sourceMessageIds: ['u-latest'],
      }],
      contradictions: [],
      activeQuestionId: 'q-zone',
      questions: [{
        id: 'q-zone',
        semanticKey: 'lamp_light_intensity_zone_mode',
        question: 'Czy regulacja ma dotyczyć jednej strefy czy kilku stref?',
        status: 'open',
        presentation: 'panel',
      }],
      history: [
        { id: 'u-old-1', role: 'user', content: 'Chcę lampę.' },
        { id: 'a-old-1', role: 'assistant', content: 'Pytanie.' },
        { id: 'u-old-2', role: 'user', content: 'Do biurka.' },
        { id: 'a-zone', role: 'assistant', content: 'Czy regulacja ma dotyczyć jednej strefy czy kilku stref?', questionId: 'q-zone' },
        {
          id: 'u-latest',
          role: 'user',
          content: 'chce oświetlać jedna strefę na raz / jednocześnie i moc regulować jej intensywnosc',
          replyToQuestionId: 'q-zone',
          replyToQuestionText: 'Czy regulacja ma dotyczyć jednej strefy czy kilku stref?',
        },
      ],
    })

    expect(input.recentConversation).toHaveLength(5)
    expect(input.latestUserAnswer).toMatchObject({
      id: 'u-latest',
      replyToQuestionId: 'q-zone',
      replyToQuestionText: 'Czy regulacja ma dotyczyć jednej strefy czy kilku stref?',
    })
    expect(ENGINE2_CONTRADICTION_DETECTION_SYSTEM_PROMPT).toContain('ambiguous alternatives')
    expect(ENGINE2_CONTRADICTION_DETECTION_SYSTEM_PROMPT).toContain('A / B')
    expect(input.contradictionMatrixReference.usage).toBe('inspiration_only')
  })

  it('recovers create candidates with placeholder IDs and weak finding refs', () => {
    const validation = validateEngine2ContradictionDetectionOutput({
      schemaVersion: 'engine2.contradiction_detection.v1',
      contradictionChanges: [{
        operation: 'create',
        contradictionId: 'contradiction-001',
        semanticKey: 'lamp_control_interface_visibility_vs_discretion',
        description: 'Sterowanie kątem ma być oczywiste, ale część sterowania jasnością lub stożkiem światła może być dyskretna.',
        sideA: 'Widoczne i oczywiste sterowanie kątem',
        sideB: 'Dyskretne sterowanie dodatkowymi opcjami',
        sourceFindingIds: ['engine2-finding-1787763849064-58'],
        sourceMessageIds: ['u-controls'],
        sideASourceFindingIds: [],
        sideBSourceFindingIds: [],
        sideASourceMessageIds: ['u-controls'],
        sideBSourceMessageIds: ['u-controls'],
        status: 'open',
        reportBlocking: true,
        verificationQuestionId: null,
        resolutionFindingIds: [],
        evidenceStatus: 'confirmed_requirement_tension',
        origin: 'user_requirements',
        formalEligible: true,
        rejectionReason: null,
      }],
    }, {
      language: 'pl',
      findings: [],
      contradictions: [],
      history: [{ id: 'u-controls', role: 'user', content: 'sterowanie kątem powinno być oczywiste, a jasnością bardziej dyskretne' }],
    })

    expect(validation.ok).toBe(true)
    expect(validation.output.contradictionChanges[0]).toMatchObject({
      contradictionId: null,
      status: 'suspected',
      sourceFindingIds: [],
      sourceMessageIds: ['u-controls'],
    })
    expect(validation.repairs[0].diagnostics.map((entry) => entry.reason)).toEqual(expect.arrayContaining([
      'create_contradiction_id_ignored',
      'unknown_source_finding_ids_removed',
      'weak_grounding',
    ]))
  })

  it('reports latestQuestion in diagnostics when the user answers a panel question', async () => {
    const runTask = async (options) => {
      const data = { schemaVersion: 'engine2.contradiction_detection.v1', contradictionChanges: [] }
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, tokens: { input: 1, output: 1, total: 2 } } }
    }
    const result = await detectEngine2Contradictions({
      input: {
        language: 'pl',
        confirmedFindings: [{
          id: 'f-answer',
          semanticKey: 'lamp_controls',
          content: 'Sterowanie kątem powinno być oczywiste.',
          status: 'confirmed',
          sourceMessageIds: ['u-answer'],
        }],
        allFindings: [{
          id: 'f-answer',
          semanticKey: 'lamp_controls',
          content: 'Sterowanie kątem powinno być oczywiste.',
          status: 'confirmed',
          sourceMessageIds: ['u-answer'],
        }],
        contradictions: [],
        questions: [{
          id: 'q-controls',
          semanticKey: 'lamp_controls',
          question: 'Jak chcesz sterować kątem i jasnością lampy?',
          status: 'open',
          presentation: 'panel',
        }],
        history: [
          { id: 'a-controls', role: 'assistant', content: 'Jak chcesz sterować kątem i jasnością lampy?', questionId: 'q-controls' },
          { id: 'u-answer', role: 'user', content: 'Kąt rączką, jasność dyskretnie.', replyToQuestionId: 'q-controls', replyToQuestionText: 'Jak chcesz sterować kątem i jasnością lampy?' },
        ],
      },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })

    expect(result.meta.latestQuestion).toBe('Jak chcesz sterować kątem i jasnością lampy?')
    expect(result.meta.latestAnswer).toBe('Kąt rączką, jasność dyskretnie.')
  })

  it('does not turn a plain alternative into a contradiction without model evidence', async () => {
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      const data = { schemaVersion: 'engine2.contradiction_detection.v1', contradictionChanges: [] }
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, tokens: { input: 1, output: 1, total: 2 } } }
    })

    const result = await detectEngine2Contradictions({
      input: {
        language: 'pl',
        confirmedFindings: [{
          id: 'f-power-choice',
          semanticKey: 'power_choice',
          content: 'Może być bateria albo USB.',
          status: 'confirmed',
          sourceMessageIds: ['u-power'],
        }],
        allFindings: [{
          id: 'f-power-choice',
          semanticKey: 'power_choice',
          content: 'Może być bateria albo USB.',
          status: 'confirmed',
          sourceMessageIds: ['u-power'],
        }],
        contradictions: [],
        questions: [],
        history: [{ id: 'u-power', role: 'user', content: 'Może być bateria albo USB.' }],
      },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })

    expect(result.ok).toBe(true)
    expect(result.contradictionChanges).toEqual([])
  })

  it('accepts a real LLM-detected contradiction after sufficient context', async () => {
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      const parsedInput = JSON.parse(options.input)
      expect(parsedInput.confirmedFindings.map((entry: any) => entry.id)).toContain('f-runtime-weight')
      const data = {
        schemaVersion: 'engine2.contradiction_detection.v1',
        contradictionChanges: [{
          operation: 'create',
          contradictionId: null,
          semanticKey: 'full_day_runtime_vs_under_200g',
          description: 'Urządzenie ma działać cały dzień bez ładowania i jednocześnie ważyć mniej niż 200 g.',
          sideA: 'Długi czas pracy bez ładowania',
          sideB: 'Masa poniżej 200 g',
          sourceFindingIds: ['f-runtime-weight'],
          sourceMessageIds: ['u-runtime-weight'],
          sideASourceFindingIds: ['f-runtime-weight'],
          sideBSourceFindingIds: ['f-runtime-weight'],
          sideASourceMessageIds: ['u-runtime-weight'],
          sideBSourceMessageIds: ['u-runtime-weight'],
          status: 'suspected',
          reportBlocking: true,
          verificationQuestionId: null,
          resolutionFindingIds: [],
          evidenceStatus: 'confirmed_requirement_tension',
          origin: 'user_requirements',
          formalEligible: true,
          rejectionReason: null,
        }],
      }
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, tokens: { input: 1, output: 1, total: 2 } } }
    })

    const finding = {
      id: 'f-runtime-weight',
      semanticKey: 'runtime_weight_constraint',
      content: 'Musi działać cały dzień bez ładowania i ważyć mniej niż 200 g.',
      status: 'confirmed',
      sourceMessageIds: ['u-runtime-weight'],
    }
    const result = await detectEngine2Contradictions({
      input: {
        language: 'pl',
        confirmedFindings: [finding],
        allFindings: [finding],
        contradictions: [],
        questions: [],
        history: [{ id: 'u-runtime-weight', role: 'user', content: finding.content }],
      },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })

    expect(result.ok).toBe(true)
    expect(result.contradictionChanges[0]).toMatchObject({
      semanticKey: 'full_day_runtime_vs_under_200g',
      status: 'suspected',
      sourceFindingIds: ['f-runtime-weight'],
    })
  })

  it('keeps old soft-pattern matches diagnostic instead of creating formal contradictions', async () => {
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      const data = { schemaVersion: 'engine2.contradiction_detection.v1', contradictionChanges: [] }
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, tokens: { input: 1, output: 1, total: 2 } } }
    })
    const finding = {
      id: 'f-soft',
      semanticKey: 'portable_stable_lamp',
      content: 'Lampa ma być lekka i przenośna, ale stabilna na biurku.',
      status: 'confirmed',
      sourceMessageIds: ['u-soft'],
    }

    const result = await detectEngine2Contradictions({
      input: {
        language: 'pl',
        confirmedFindings: [finding],
        allFindings: [finding],
        contradictions: [],
        questions: [],
        history: [{ id: 'u-soft', role: 'user', content: finding.content }],
      },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })

    expect(result.ok).toBe(true)
    expect(result.contradictionChanges).toEqual([])
    expect(result.heuristicContradictionChanges).toEqual([])
    expect(result.meta.heuristicContradictionCandidateCount).toBeGreaterThan(0)
    expect(result.meta.heuristicContradictionDecisionSource).toBe('diagnostics_only')
  })

  it('formalizes confirmed low-energy versus bright-light requirements from one accepted finding', async () => {
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      const data = { schemaVersion: 'engine2.contradiction_detection.v1', contradictionChanges: [] }
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, tokens: { input: 1, output: 1, total: 2 } } }
    })
    const finding = {
      id: 'f-energy-light',
      semanticKey: 'user_preference_energy_efficiency_vs_light_intensity',
      content: 'Preferujesz lampę, która zużywa mało energii i jednocześnie daje dobre, jasne światło.',
      status: 'confirmed',
      sourceMessageIds: ['u-energy-light'],
    }

    const result = await detectEngine2Contradictions({
      input: {
        language: 'pl',
        confirmedFindings: [finding],
        allFindings: [finding],
        contradictions: [],
        questions: [],
        history: [{ id: 'u-energy-light', role: 'user', content: finding.content }],
      },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })

    expect(result.ok).toBe(true)
    expect(result.contradictionChanges).toHaveLength(1)
    expect(result.contradictionChanges[0]).toMatchObject({
      semanticKey: 'lamp_energy_efficiency_vs_bright_light',
      sideA: 'Niskie zużycie energii',
      sideB: 'Dobre, jasne światło',
      sourceFindingIds: ['f-energy-light'],
      sideASourceFindingIds: ['f-energy-light'],
      sideBSourceFindingIds: ['f-energy-light'],
      evidenceStatus: 'confirmed_requirement_tension',
      origin: 'user_requirements',
      formalEligible: true,
    })
    expect(result.meta.heuristicContradictionDecisionSource).toBe('confirmed_pattern_formalized')
  })

  it('rejects matrix-inspired missing-side candidates without failing detection', async () => {
    const finding = {
      id: 'f-light',
      semanticKey: 'beam_adjustment',
      content: 'Chcesz regulować stożek światła od szerokiego ogólnego do punktowego.',
      status: 'confirmed',
      sourceMessageIds: ['u-light'],
    }
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      const data = {
        schemaVersion: 'engine2.contradiction_detection.v1',
        contradictionChanges: [{
          operation: 'create',
          contradictionId: null,
          semanticKey: 'light_quality_vs_energy_consumption',
          description: 'Jakość światła mogłaby zwiększać zużycie energii.',
          sideA: 'Lepsza jakość światła',
          sideB: 'Niskie zużycie energii',
          sourceFindingIds: ['f-light'],
          sourceMessageIds: ['u-light'],
          sideASourceFindingIds: ['f-light'],
          sideBSourceFindingIds: [],
          sideASourceMessageIds: ['u-light'],
          sideBSourceMessageIds: [],
          status: 'suspected',
          reportBlocking: true,
          verificationQuestionId: null,
          resolutionFindingIds: [],
          evidenceStatus: 'exploration_hypothesis',
          origin: 'matrix_hypothesis',
          formalEligible: false,
          rejectionReason: 'missing_user_requirement_for_low_energy',
        }],
      }
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, tokens: { input: 1, output: 1, total: 2 } } }
    })

    const result = await detectEngine2Contradictions({
      input: {
        language: 'pl',
        confirmedFindings: [finding],
        allFindings: [finding],
        contradictions: [],
        questions: [],
        history: [{ id: 'u-light', role: 'user', content: finding.content }],
      },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })

    expect(result.ok).toBe(true)
    expect(result.contradictionChanges).toEqual([])
    expect(result.rejectedContradictionCandidates[0]).toMatchObject({
      semanticKey: 'light_quality_vs_energy_consumption',
      origin: 'matrix_hypothesis',
      formalEligible: false,
      rejectionReason: 'missing_user_requirement_for_low_energy',
    })
    expect(result.meta.acceptedContradictionCandidateCount).toBe(0)
    expect(result.meta.rejectedContradictionCandidateCount).toBe(1)
  })
})

const confirmedFinding = (overrides: Record<string, any> = {}) => ({
  id: 'f-main',
  semanticKey: 'main_requirement',
  content: 'System musi działać szybko i zachować niski koszt infrastruktury.',
  status: 'confirmed',
  sourceMessageIds: ['u-main'],
  ...overrides,
})

const tensionCandidate = (overrides: Record<string, any> = {}) => ({
  type: 'tradeoff_tension',
  title: 'Szybkość kontra koszt',
  description: 'Wymagana szybkość działania może zwiększać koszt infrastruktury.',
  sideA: 'Krótki czas odpowiedzi',
  sideB: 'Niski koszt infrastruktury',
  supportingFindingIds: ['f-main'],
  sourceMessageIds: ['u-main'],
  evidenceStatus: 'supported',
  evidenceReason: 'Obie strony wynikają z potwierdzonego wymagania.',
  semanticKey: 'latency_vs_infrastructure_cost',
  semanticFingerprint: 'latency_cost_tradeoff',
  clusterRelation: 'new_cluster',
  relatedTensionId: null,
  relatedClusterId: null,
  clusterTitle: 'Wydajność kontra koszt',
  relevanceStatus: 'unclear',
  relevanceEvidence: null,
  distinctnessReason: 'Dotyczy relacji między wydajnością i kosztem.',
  duplicateOfTensionId: null,
  processSource: null,
  rejectionReason: null,
  ...overrides,
})

describe('Engine 2 v6 unified tension engine', () => {
  it('canonicalizes all supported tension types', () => {
    const candidates = canonicalizeEngine2TensionCandidates({ tensionCandidates: [
      tensionCandidate({ type: 'technical_contradiction' }),
      tensionCandidate({ type: 'tradeoff_tension' }),
      tensionCandidate({ type: 'process_tension' }),
      tensionCandidate({ type: 'contextual_tension' }),
    ] })
    expect(candidates.map((candidate) => candidate.type)).toEqual([
      'technical_contradiction',
      'tradeoff_tension',
      'process_tension',
      'contextual_tension',
    ])
  })

  it('keeps a hypothesis as detected without counting it as evidence-confirmed', () => {
    const applied = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({
        evidenceStatus: 'detected',
        supportingFindingIds: [],
        evidenceReason: 'Hipoteza do sprawdzenia.',
      })],
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding()],
      trialId: 'trial-tensions',
    })
    expect(applied.tensions[0]).toMatchObject({ evidenceStatus: 'detected', lifecycleStatus: 'detected' })
    expect(applied.tensionDiagnostics).toMatchObject({ detectedTensions: 1, evidenceConfirmedTensions: 0 })
  })

  it('stores supported tensions only with confirmed finding evidence without making unclear hypotheses active', () => {
    const applied = applyEngine2TensionCandidates({
      candidates: [tensionCandidate()],
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding()],
      trialId: 'trial-supported',
    })
    expect(applied.appliedTensionCandidates).toHaveLength(1)
    expect(applied.tensions[0]).toMatchObject({
      evidenceStatus: 'supported',
      relevanceStatus: 'unclear',
      lifecycleStatus: 'detected',
      sourceFindingIds: ['f-main'],
    })
    expect(applied.tensionDiagnostics.evidenceConfirmedTensions).toBe(1)
  })

  it('does not make confirmed side A plus confirmed side B an active tension without case-specific relevance', () => {
    const applied = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({
        sideA: 'Niska masa',
        sideB: 'Wysoka niezawodność',
        supportingFindingIds: ['f-weight', 'f-reliability'],
        sourceMessageIds: ['u-weight', 'u-reliability'],
        evidenceReason: 'Obie strony są oparte na potwierdzonych wymaganiach.',
        semanticKey: 'low_weight_vs_reliability',
        semanticFingerprint: 'low_weight_reliability',
        relevanceStatus: 'unclear',
      })],
      existingTensions: [],
      existingClusters: [],
      findings: [
        confirmedFinding({ id: 'f-weight', semanticKey: 'low_weight', content: 'Produkt ma mieć niską masę.', sourceMessageIds: ['u-weight'] }),
        confirmedFinding({ id: 'f-reliability', semanticKey: 'high_reliability', content: 'Produkt ma być wysoce niezawodny.', sourceMessageIds: ['u-reliability'] }),
      ],
      trialId: 'trial-grounded-sides',
    })

    expect(applied.appliedTensionCandidates).toHaveLength(1)
    expect(applied.tensions[0]).toMatchObject({
      evidenceStatus: 'supported',
      relevanceStatus: 'unclear',
      lifecycleStatus: 'detected',
      supportingFindingIds: ['f-weight', 'f-reliability'],
    })
    expect(applied.tensions.filter((entry) => entry.lifecycleStatus === 'active')).toHaveLength(0)
  })

  it('keeps A and B from the same user requirement list as unclear even with fabricated explicit_relation evidence', () => {
    const applied = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({
        title: 'Niska masa kontra niezawodność',
        description: 'Niska masa może utrudniać gwarancję niezawodności.',
        sideA: 'Niska masa',
        sideB: 'Gwarancja niezawodności',
        semanticKey: 'low_weight_vs_reliability',
        semanticFingerprint: 'low_weight_reliability',
        relevanceStatus: 'relevant',
        relevanceEvidence: {
          sourceMessageIds: ['u-main'],
          evidenceText: 'niskiej wagi oraz gwarancji niezawodności',
          evidenceKind: 'explicit_relation',
        },
      })],
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding({
        content: 'Wymagania: niskiej wagi oraz gwarancji niezawodności.',
      })],
      history: [{ id: 'u-main', role: 'user', content: 'Wymagania: niskiej wagi oraz gwarancji niezawodności.' }],
      questions: [],
      trialId: 'trial-requirement-list',
    })

    expect(applied.appliedTensionCandidates).toHaveLength(1)
    expect(applied.tensions[0]).toMatchObject({
      relevanceStatus: 'unclear',
      lifecycleStatus: 'detected',
    })
    expect(applied.tensionDiagnostics.relevanceDecisions[0]).toMatchObject({
      requestedRelevanceStatus: 'relevant',
      appliedRelevanceStatus: 'unclear',
      relevanceDemoted: true,
      demotionReason: 'RELEVANCE_REQUIRES_ANSWERED_TARGETED_QUESTION',
    })
  })

  it('demotes relevant when the model provides only generic domain reasoning as evidence', () => {
    const applied = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({
        relevanceStatus: 'relevant',
        relevanceEvidence: {
          sourceMessageIds: ['u-main'],
          evidenceText: 'Skalowalność często wymaga większych nakładów infrastrukturalnych.',
          evidenceKind: 'case_specific_constraint',
        },
      })],
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding()],
      history: [{ id: 'u-main', role: 'user', content: 'System musi działać szybko i zachować niski koszt infrastruktury.' }],
      questions: [{
        id: 'q-main',
        targetContradictionId: 'latency_vs_infrastructure_cost',
        answeredByMessageIds: ['u-main'],
      }],
      trialId: 'trial-generic-relevance',
    })

    expect(applied.appliedTensionCandidates).toHaveLength(1)
    expect(applied.rejectedTensionCandidates).toHaveLength(0)
    expect(applied.tensions[0]).toMatchObject({
      relevanceStatus: 'unclear',
      lifecycleStatus: 'detected',
    })
    expect(applied.tensionDiagnostics).toMatchObject({
      rawRelevantCount: 1,
      appliedRelevantCount: 0,
      relevanceDemotedCount: 1,
      unclearCount: 1,
      activeCount: 0,
    })
    expect(applied.tensionDiagnostics.relevanceDecisions[0]).toMatchObject({
      relevanceEvidencePresent: true,
      evidenceSourceMessageIds: ['u-main'],
      relevanceDemoted: true,
      demotionReason: 'RELEVANCE_EVIDENCE_LOOKS_GENERIC',
    })
  })

  it('demotes relevant returned without valid relevance evidence and keeps the hypothesis', () => {
    const applied = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({ relevanceStatus: 'relevant' })],
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding()],
      history: [{ id: 'u-main', role: 'user', content: 'System musi działać szybko i zachować niski koszt infrastruktury.' }],
      questions: [{
        id: 'q-main',
        targetContradictionId: 'latency_vs_infrastructure_cost',
        answeredByMessageIds: ['u-main'],
      }],
      trialId: 'trial-missing-relevance-evidence',
    })

    expect(applied.appliedTensionCandidates).toHaveLength(1)
    expect(applied.rejectedTensionCandidates).toHaveLength(0)
    expect(applied.tensions[0]).toMatchObject({
      relevanceStatus: 'unclear',
      lifecycleStatus: 'detected',
    })
    expect(applied.tensionDiagnostics.relevanceDecisions[0]).toMatchObject({
      requestedRelevanceStatus: 'relevant',
      appliedRelevanceStatus: 'unclear',
      relevanceEvidencePresent: false,
      relevanceDemoted: true,
      demotionReason: 'MISSING_RELEVANCE_EVIDENCE',
    })
  })

  it('makes a supported tension active only when relevance is case-confirmed', () => {
    const applied = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({
        relevanceStatus: 'relevant',
        evidenceReason: 'Użytkownik wskazał, że krótszy czas odpowiedzi wymaga droższej infrastruktury w tym projekcie.',
        relevanceEvidence: {
          sourceMessageIds: ['u-main'],
          evidenceText: 'krótszy czas odpowiedzi wymaga droższej infrastruktury',
          evidenceKind: 'explicit_relation',
        },
      })],
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding()],
      history: [{ id: 'u-main', role: 'user', content: 'System musi działać szybko i zachować niski koszt infrastruktury; krótszy czas odpowiedzi wymaga droższej infrastruktury.', replyToQuestionId: 'q-latency-cost', createdAt: '2026-09-08T10:01:00.000Z' }],
      questions: [{
        id: 'q-latency-cost',
        targetContradictionId: 'latency_vs_infrastructure_cost',
        answeredByMessageIds: ['u-main'],
        createdAt: '2026-09-08T10:00:00.000Z',
      }],
      trialId: 'trial-relevant-active',
    })

    expect(applied.tensions[0]).toMatchObject({
      evidenceStatus: 'supported',
      relevanceStatus: 'relevant',
      lifecycleStatus: 'active',
    })
    expect(applied.tensions.filter((entry) => entry.lifecycleStatus === 'active')).toHaveLength(1)
    expect(applied.tensionDiagnostics.relevanceConfirmedTensions).toBe(1)
  })

  it('does not activate a tension from an answer to a different targeted question', () => {
    const applied = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({
        relevanceStatus: 'relevant',
        relevanceEvidence: {
          sourceMessageIds: ['u-answer'],
          evidenceText: 'krótszy czas odpowiedzi wymaga droższej infrastruktury',
          evidenceKind: 'explicit_relation',
        },
      })],
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding()],
      history: [{ id: 'u-answer', role: 'user', content: 'krótszy czas odpowiedzi wymaga droższej infrastruktury', replyToQuestionId: 'q-other' }],
      questions: [{
        id: 'q-other',
        targetContradictionId: 'different_tension',
        answeredByMessageIds: ['u-answer'],
      }],
      trialId: 'trial-different-question',
    })

    expect(applied.tensions[0]).toMatchObject({
      relevanceStatus: 'unclear',
      lifecycleStatus: 'detected',
    })
    expect(applied.tensionDiagnostics.relevanceDecisions[0].demotionReason).toBe('RELEVANCE_REQUIRES_ANSWERED_TARGETED_QUESTION')
  })

  it('moves the same detected tension to active from a structurally linked answer', () => {
    const existing = {
      id: 'tension-existing',
      type: 'tradeoff_tension',
      semanticKey: 'latency_vs_infrastructure_cost',
      semanticFingerprint: 'latency_cost_tradeoff',
      title: 'Szybkość kontra koszt',
      description: 'Wymagana szybkość działania może zwiększać koszt infrastruktury.',
      sideA: 'Krótki czas odpowiedzi',
      sideB: 'Niski koszt infrastruktury',
      sourceFindingIds: ['f-main'],
      supportingFindingIds: ['f-main'],
      sourceMessageIds: ['u-main'],
      evidenceStatus: 'supported',
      relevanceStatus: 'unclear',
      lifecycleStatus: 'detected',
      semanticClusterId: 'cluster-existing',
      createdAt: '2026-09-08T10:00:00.000Z',
    }
    const applied = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({
        relatedTensionId: 'tension-existing',
        relevanceStatus: 'relevant',
        relevanceEvidence: {
          sourceMessageIds: ['u-answer'],
          evidenceText: 'krótszy czas odpowiedzi wymaga droższej infrastruktury',
          evidenceKind: 'explicit_relation',
        },
      })],
      existingTensions: [existing],
      existingClusters: [{ id: 'cluster-existing', tensionIds: ['tension-existing'] }],
      findings: [confirmedFinding()],
      history: [{ id: 'u-answer', role: 'user', content: 'krótszy czas odpowiedzi wymaga droższej infrastruktury', replyToQuestionId: 'q-existing', createdAt: '2026-09-08T10:02:00.000Z' }],
      questions: [{
        id: 'q-existing',
        targetContradictionId: 'tension-existing',
        answeredByMessageIds: ['u-answer'],
        createdAt: '2026-09-08T10:01:00.000Z',
      }],
      trialId: 'trial-existing-upgrade',
    })

    expect(applied.tensions).toHaveLength(1)
    expect(applied.appliedTensionCandidates[0]).toMatchObject({
      assignedTensionId: 'tension-existing',
      updatedExisting: true,
    })
    expect(applied.tensions[0]).toMatchObject({
      relevanceStatus: 'relevant',
      lifecycleStatus: 'active',
    })
  })

  it('resolves a same-cluster fresh candidate to an existing stable tension before relevance validation', () => {
    const existing = {
      id: 'engine2-tension-b8c18ab47c530de2dd6177b4',
      type: 'tradeoff_tension',
      semanticKey: 'easy_addition_of_options_vs_low_cost_and_short_time',
      semanticFingerprint: 'easy_options_cost_time',
      title: 'Opcje kontra koszt i czas',
      description: 'Łatwe dodawanie opcji może utrudniać niski koszt i krótki czas.',
      sideA: 'Łatwe dodawanie opcji',
      sideB: 'Niski koszt i krótki czas',
      sourceFindingIds: ['f-main'],
      supportingFindingIds: ['f-main'],
      sourceMessageIds: ['u-main'],
      evidenceStatus: 'supported',
      relevanceStatus: 'unclear',
      lifecycleStatus: 'detected',
      semanticClusterId: 'engine2-tension-cluster-b8c18ab47c530de2dd6177b4',
      createdAt: '2026-09-08T10:00:00.000Z',
    }
    const applied = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({
        candidateId: 'tc4',
        semanticKey: 'easy_addition_of_options_vs_low_cost_and_short_time',
        semanticFingerprint: 'easy_options_cost_time',
        clusterRelation: 'same_cluster',
        relatedClusterId: 'engine2-tension-cluster-b8c18ab47c530de2dd6177b4',
        relatedTensionId: null,
        relevanceStatus: 'relevant',
        relevanceEvidence: {
          sourceMessageIds: ['engine2-user-1788887217328-6'],
          evidenceText: 'opcje zwiększają koszt i wydłużają czas wdrożenia',
          evidenceKind: 'explicit_relation',
        },
      })],
      existingTensions: [existing],
      existingClusters: [{ id: existing.semanticClusterId, tensionIds: [existing.id] }],
      findings: [confirmedFinding()],
      history: [{
        id: 'engine2-user-1788887217328-6',
        role: 'user',
        content: 'Opcje zwiększają koszt i wydłużają czas wdrożenia.',
        replyToQuestionId: 'engine2-question-5f689814d50276cbf825',
        createdAt: '2026-09-08T10:02:00.000Z',
      }],
      questions: [{
        id: 'engine2-question-5f689814d50276cbf825',
        targetContradictionId: existing.id,
        answeredByMessageIds: ['engine2-user-1788887217328-6'],
        createdAt: '2026-09-08T10:01:00.000Z',
      }],
      trialId: 'trial-same-cluster-identity',
    })

    expect(applied.tensions).toHaveLength(1)
    expect(applied.appliedTensionCandidates[0]).toMatchObject({
      assignedTensionId: existing.id,
      updatedExisting: true,
    })
    expect(applied.tensions[0]).toMatchObject({
      id: existing.id,
      relevanceStatus: 'relevant',
      lifecycleStatus: 'active',
    })
    expect(applied.tensionDiagnostics).toMatchObject({
      relevanceConfirmedTensions: 1,
      activeCount: 1,
      rawRelevantCount: 1,
      appliedRelevantCount: 1,
      relevanceDemotedCount: 0,
    })
    expect(applied.tensionDiagnostics.relevanceDecisions[0]).toMatchObject({
      identityResolutionPath: 'same_cluster_relatedClusterId_semantic_identity',
      resolvedExistingTensionId: existing.id,
      relevanceDemoted: false,
    })
  })

  it('does not resolve same-cluster relevance through a different cluster or tension', () => {
    const existing = {
      id: 'tension-targeted',
      type: 'tradeoff_tension',
      semanticKey: 'targeted_tension',
      semanticFingerprint: 'targeted_tension',
      title: 'Targeted',
      description: 'Targeted tension.',
      evidenceStatus: 'supported',
      relevanceStatus: 'unclear',
      lifecycleStatus: 'detected',
      semanticClusterId: 'cluster-targeted',
      createdAt: '2026-09-08T10:00:00.000Z',
    }
    const applied = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({
        candidateId: 'tc-other',
        semanticKey: 'other_tension',
        semanticFingerprint: 'other_tension',
        clusterRelation: 'same_cluster',
        relatedClusterId: 'cluster-other',
        relevanceStatus: 'relevant',
        relevanceEvidence: {
          sourceMessageIds: ['u-answer'],
          evidenceText: 'opcje zwiększają koszt',
          evidenceKind: 'explicit_relation',
        },
      })],
      existingTensions: [existing],
      existingClusters: [
        { id: 'cluster-targeted', tensionIds: ['tension-targeted'] },
        { id: 'cluster-other', tensionIds: [] },
      ],
      findings: [confirmedFinding()],
      history: [{ id: 'u-answer', role: 'user', content: 'Opcje zwiększają koszt.', replyToQuestionId: 'q-targeted' }],
      questions: [{ id: 'q-targeted', targetContradictionId: 'tension-targeted', answeredByMessageIds: ['u-answer'] }],
      trialId: 'trial-wrong-cluster-identity',
    })

    expect(applied.tensions).toHaveLength(2)
    expect(applied.tensions.find((tension) => tension.semanticKey === 'other_tension')).toMatchObject({
      relevanceStatus: 'unclear',
      lifecycleStatus: 'detected',
    })
    expect(applied.tensionDiagnostics.relevanceDecisions[0]).toMatchObject({
      identityResolutionPath: null,
      resolvedExistingTensionId: null,
      relevanceDemoted: true,
      demotionReason: 'RELEVANCE_REQUIRES_ANSWERED_TARGETED_QUESTION',
    })
  })

  it('rejects supported tensions that reference missing findings', () => {
    const applied = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({ supportingFindingIds: ['f-missing'] })],
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding()],
      trialId: 'trial-invalid-finding',
    })
    expect(applied.tensions).toHaveLength(0)
    expect(applied.rejectedTensionCandidates[0].rejectionReason).toContain('SUPPORTED_TENSION_REQUIRES_CONFIRMED_FINDINGS')
  })

  it('rejects supported tensions that reference unconfirmed findings', () => {
    const applied = applyEngine2TensionCandidates({
      candidates: [tensionCandidate()],
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding({ status: 'pending' })],
      trialId: 'trial-pending-finding',
    })
    expect(applied.tensions).toHaveLength(0)
    expect(applied.rejectedTensionCandidates[0].rejectionReason).toContain('SUPPORTED_TENSION_REQUIRES_CONFIRMED_FINDINGS')
  })

  it('does not create a canonical duplicate for the same semantic fingerprint', () => {
    const first = applyEngine2TensionCandidates({
      candidates: [tensionCandidate()],
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding()],
      trialId: 'trial-dup',
    })
    const second = applyEngine2TensionCandidates({
      candidates: [tensionCandidate()],
      existingTensions: first.tensions,
      existingClusters: first.tensionClusters,
      findings: [confirmedFinding()],
      trialId: 'trial-dup',
    })
    expect(second.tensions).toHaveLength(1)
    expect(second.rejectedTensionCandidates[0]).toMatchObject({ rejectionReason: 'DUPLICATE_OF_EXISTING_TENSION' })
    expect(second.rejectedTensionCandidates[0].candidate.duplicateOfTensionId).toBe(first.tensions[0].id)
  })

  it('accepts an independent tension in the same semantic cluster', () => {
    const first = applyEngine2TensionCandidates({
      candidates: [tensionCandidate()],
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding()],
      trialId: 'trial-cluster',
    })
    const second = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({
        title: 'Koszt kontra skalowanie',
        description: 'Skalowanie ruchu może zwiększać koszt infrastruktury.',
        sideA: 'Skalowanie ruchu',
        sideB: 'Niski koszt infrastruktury',
        semanticKey: 'scale_vs_infrastructure_cost',
        semanticFingerprint: 'scale_cost_tradeoff',
        clusterRelation: 'same_cluster',
        relatedClusterId: first.tensionClusters[0].id,
      })],
      existingTensions: first.tensions,
      existingClusters: first.tensionClusters,
      findings: [confirmedFinding()],
      trialId: 'trial-cluster',
    })
    expect(second.tensions).toHaveLength(2)
    expect(second.tensionClusters).toHaveLength(1)
    expect(second.tensionClusters[0].tensionIds).toHaveLength(2)
  })

  it('creates separate clusters for independent tensions when the model marks a new cluster', () => {
    const first = applyEngine2TensionCandidates({
      candidates: [tensionCandidate()],
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding()],
      trialId: 'trial-two-clusters',
    })
    const second = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({
        type: 'contextual_tension',
        title: 'Biuro kontra magazyn',
        description: 'Ten sam proces ma działać w biurze i w magazynie o innych ograniczeniach.',
        sideA: 'Warunki biurowe',
        sideB: 'Warunki magazynowe',
        semanticKey: 'office_vs_warehouse_context',
        semanticFingerprint: 'office_warehouse_context',
        clusterRelation: 'new_cluster',
      })],
      existingTensions: first.tensions,
      existingClusters: first.tensionClusters,
      findings: [confirmedFinding()],
      trialId: 'trial-two-clusters',
    })
    expect(second.tensions).toHaveLength(2)
    expect(second.tensionClusters).toHaveLength(2)
  })

  it('rejects same-cluster candidates with invalid cluster references', () => {
    const applied = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({ clusterRelation: 'same_cluster', relatedClusterId: 'missing-cluster' })],
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding()],
      trialId: 'trial-invalid-cluster',
    })
    expect(applied.tensions).toHaveLength(0)
    expect(applied.rejectedTensionCandidates[0].rejectionReason).toContain('INVALID_CLUSTER_REFERENCE')
  })

  it('rejects duplicate candidates with invalid tension references', () => {
    const applied = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({ clusterRelation: 'duplicate_of_existing', duplicateOfTensionId: 'missing-tension' })],
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding()],
      trialId: 'trial-invalid-duplicate',
    })
    expect(applied.tensions).toHaveLength(0)
    expect(applied.rejectedTensionCandidates[0].rejectionReason).toContain('INVALID_TENSION_REFERENCE')
  })

  it('rejects duplicate candidates that do not point to a canonical tension', () => {
    const applied = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({ clusterRelation: 'duplicate_of_existing', duplicateOfTensionId: null, relatedTensionId: null })],
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding()],
      trialId: 'trial-duplicate-no-ref',
    })
    expect(applied.tensions).toHaveLength(0)
    expect(applied.rejectedTensionCandidates[0].rejectionReason).toContain('DUPLICATE_REFERENCE_REQUIRED')
  })

  it('preserves process tension source metadata without turning it into a visible checklist', () => {
    const applied = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({
        type: 'process_tension',
        title: 'Szybka walidacja kontra pełna kontrola',
        description: 'Proces wymaga krótkiej walidacji, ale część decyzji potrzebuje pełnej kontroli.',
        semanticKey: 'quick_validation_vs_full_control',
        semanticFingerprint: 'process_validation_control',
        processSource: { kind: 'apqp_inspired', label: 'internal process reasoning', reason: 'Wskazuje ryzyko braku bramki decyzyjnej.' },
      })],
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding()],
      trialId: 'trial-process',
    })
    expect(applied.tensions[0]).toMatchObject({
      type: 'process_tension',
      processSource: { kind: 'apqp_inspired', label: 'internal process reasoning' },
    })
  })

  it('keeps relevance mostly unclear unless explicitly supplied', () => {
    const applied = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({ relevanceStatus: 'unclear' })],
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding()],
      trialId: 'trial-relevance',
    })
    expect(applied.tensionDiagnostics.relevanceConfirmedTensions).toBe(0)
    expect(applied.tensionDiagnostics.distinctRelevantTensionClusters).toBe(0)
  })

  it('uses the technical candidate cap without limiting detection to three candidates', async () => {
    expect(ENGINE2_CONTRADICTION_DETECTION_SYSTEM_PROMPT).toContain('Find all clearly meaningful')
    expect(ENGINE2_CONTRADICTION_DETECTION_SYSTEM_PROMPT).toContain('Supported evidence for both sides does not automatically mean technical_contradiction')
    expect(ENGINE2_TENSION_CANDIDATE_LIMIT).toBeGreaterThan(3)
    const candidates = Array.from({ length: 6 }, (_, index) => tensionCandidate({
      title: `Napięcie ${index + 1}`,
      semanticKey: `candidate_${index + 1}`,
      semanticFingerprint: `candidate_fingerprint_${index + 1}`,
    }))
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      const data = {
        schemaVersion: 'engine2.contradiction_detection.v1',
        contradictionChanges: [],
        tensionCandidates: candidates,
      }
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, tokens: { input: 8, cachedInput: 2, output: 4, total: 12 } } }
    })

    const result = await detectEngine2Contradictions({
      input: {
        language: 'pl',
        confirmedFindings: [confirmedFinding()],
        allFindings: [confirmedFinding()],
        contradictions: [],
        tensions: [],
        tensionClusters: [],
        questions: [],
        history: [{ id: 'u-main', role: 'user', content: 'Szybko i tanio.' }],
      },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })

    expect(result.ok).toBe(true)
    expect(result.tensionCandidates).toHaveLength(6)
    expect(result.meta).toMatchObject({
      candidateLimit: ENGINE2_TENSION_CANDIDATE_LIMIT,
      rawCandidateCount: 6,
      appliedCandidateCount: 6,
      candidateLimitReached: false,
      outputTokenLimit: ENGINE2_CONTRADICTION_DETECTION_OUTPUT_TOKENS,
      candidateExtractionStatus: 'completed',
    })
    expect(runTask.mock.calls[0][0].maxOutputTokens).toBe(ENGINE2_CONTRADICTION_DETECTION_OUTPUT_TOKENS)
  })

  it('retries once when detector JSON is truncated by the output token limit', async () => {
    const retryCandidates = [0, 1, 2, 3].map((index) => tensionCandidate({
      title: `Napięcie ${index + 1}`,
      semanticKey: `retry_candidate_${index + 1}`,
      semanticFingerprint: `retry_candidate_fingerprint_${index + 1}`,
    }))
    const runTask = vi.fn()
      .mockImplementationOnce(async (options) => {
        options.onRawResponse?.({ content: '{"schemaVersion":"engine2.contradiction_detection.v1","contradictionChanges":[],"tensionCandidates":[{"evidenceReason":"Obie strony są pot' })
        return {
          ok: false,
          data: null,
          meta: {
            providerCalled: true,
            errorCategory: 'PARSE_ERROR',
            modelUsed: 'test',
            finishReason: 'length',
            outputTokenLimit: options.maxOutputTokens,
            responseTruncated: true,
            tokens: { input: 100, output: options.maxOutputTokens, total: 100 + options.maxOutputTokens },
          },
        }
      })
      .mockImplementationOnce(async (options) => {
        const data = {
          schemaVersion: 'engine2.contradiction_detection.v1',
          contradictionChanges: [],
          tensionCandidates: retryCandidates,
        }
        options.onRawResponse?.({ content: JSON.stringify(data) })
        return {
          ok: true,
          data,
          meta: {
            providerCalled: true,
            modelUsed: 'test',
            finishReason: 'stop',
            tokens: { input: 110, output: 900, total: 1010 },
          },
        }
      })

    const result = await detectEngine2Contradictions({
      input: {
        language: 'pl',
        confirmedFindings: [confirmedFinding()],
        allFindings: [confirmedFinding()],
        contradictions: [],
        tensions: [],
        tensionClusters: [],
        questions: [],
        history: [{ id: 'u-main', role: 'user', content: 'Szybko i tanio.' }],
      },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })

    expect(result.ok).toBe(true)
    expect(result.tensionCandidates).toHaveLength(4)
    expect(result.meta).toMatchObject({
      providerCalls: 2,
      repairRetry: true,
      firstAttemptTruncated: true,
      candidateExtractionStatus: 'completed',
      rawCandidateCount: 4,
      appliedCandidateCount: 4,
    })
    expect(result.meta.tokens.output).toBe(ENGINE2_CONTRADICTION_DETECTION_OUTPUT_TOKENS + 900)
    expect(result.attempts[0].validation.errors).toContain('PARSE_ERROR_AFTER_OUTPUT_TRUNCATION')
    expect(result.attempts[1].maxOutputTokens).toBe(ENGINE2_CONTRADICTION_DETECTION_OUTPUT_TOKENS)
    expect(runTask.mock.calls[1][0].task).toBe('engine2-detect-contradictions-retry')
  })

  it('reports truncated extraction instead of successful zero candidates when retry is still malformed', async () => {
    const truncated = '{"schemaVersion":"engine2.contradiction_detection.v1","contradictionChanges":[],"tensionCandidates":[{"evidenceReason":"Obie strony są pot'
    const runTask = vi.fn().mockImplementation(async (options) => {
      options.onRawResponse?.({ content: truncated })
      return {
        ok: false,
        data: null,
        meta: {
          providerCalled: true,
          errorCategory: 'PARSE_ERROR',
          modelUsed: 'test',
          finishReason: 'length',
          outputTokenLimit: options.maxOutputTokens,
          responseTruncated: true,
          tokens: { input: 100, output: options.maxOutputTokens, total: 100 + options.maxOutputTokens },
        },
      }
    })

    const result = await detectEngine2Contradictions({
      input: {
        language: 'pl',
        confirmedFindings: [confirmedFinding()],
        allFindings: [confirmedFinding()],
        contradictions: [],
        tensions: [],
        tensionClusters: [],
        questions: [],
        history: [{ id: 'u-main', role: 'user', content: 'Szybko i tanio.' }],
      },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })

    expect(result.ok).toBe(false)
    expect(result.tensionCandidates).toEqual([])
    expect(result.meta).toMatchObject({
      providerCalls: 2,
      repairRetry: true,
      candidateExtractionStatus: 'truncated',
      responseTruncated: true,
      outputTokenLimitReached: true,
      rawCandidateCount: 0,
      appliedCandidateCount: 0,
    })
    expect(result.validation.errors).toContain('PARSE_ERROR_AFTER_OUTPUT_TRUNCATION')
  })

  it('rejects detector output above the technical tension candidate cap', () => {
    const validation = validateEngine2ContradictionDetectionOutput({
      schemaVersion: 'engine2.contradiction_detection.v1',
      contradictionChanges: [],
      tensionCandidates: Array.from({ length: ENGINE2_TENSION_CANDIDATE_LIMIT + 1 }, (_, index) => tensionCandidate({
        title: `Napięcie ${index + 1}`,
        semanticKey: `over_limit_${index + 1}`,
        semanticFingerprint: `over_limit_fingerprint_${index + 1}`,
      })),
    }, {
      language: 'pl',
      findings: [confirmedFinding()],
      contradictions: [],
      history: [{ id: 'u-main', role: 'user', content: 'Szybko i tanio.' }],
    })

    expect(validation.ok).toBe(false)
    expect(validation.errors).toEqual(expect.arrayContaining([
      expect.stringContaining(`technical safety cap ${ENGINE2_TENSION_CANDIDATE_LIMIT}`),
    ]))
  })

  it('counts distinct supported clusters separately from raw supported tensions', () => {
    const first = applyEngine2TensionCandidates({
      candidates: [tensionCandidate()],
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding()],
      trialId: 'trial-supported-clusters',
    })
    const second = applyEngine2TensionCandidates({
      candidates: [tensionCandidate({
        title: 'Wydajność kontra budżet',
        semanticKey: 'performance_vs_budget',
        semanticFingerprint: 'performance_budget_tradeoff',
        clusterRelation: 'same_cluster',
        relatedClusterId: first.tensionClusters[0].id,
      })],
      existingTensions: first.tensions,
      existingClusters: first.tensionClusters,
      findings: [confirmedFinding()],
      trialId: 'trial-supported-clusters',
    })
    expect(second.tensionDiagnostics.evidenceConfirmedTensions).toBe(2)
    expect(second.tensionDiagnostics.distinctSupportedTensionClusters).toBe(1)
  })

  it('does not confuse a plain alternative with stored tension when the model returns no candidates', async () => {
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      const data = { schemaVersion: 'engine2.contradiction_detection.v1', contradictionChanges: [], tensionCandidates: [] }
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, tokens: { input: 3, cachedInput: 1, output: 2, total: 5 } } }
    })
    const result = await detectEngine2Contradictions({
      input: {
        language: 'pl',
        confirmedFindings: [confirmedFinding({ content: 'Może być bateria albo USB.' })],
        allFindings: [confirmedFinding({ content: 'Może być bateria albo USB.' })],
        contradictions: [],
        tensions: [],
        tensionClusters: [],
        questions: [],
        history: [{ id: 'u-main', role: 'user', content: 'Może być bateria albo USB.' }],
      },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })
    expect(result.tensionCandidates).toEqual([])
    expect(result.meta.detectedRawTensionCandidateCount).toBe(0)
  })

  it('returns model tension candidates from the existing detector call', async () => {
    const runTask = vi.fn().mockImplementationOnce(async (options) => {
      const data = {
        schemaVersion: 'engine2.contradiction_detection.v1',
        contradictionChanges: [],
        tensionCandidates: [tensionCandidate()],
      }
      options.onRawResponse?.({ content: JSON.stringify(data) })
      return { ok: true, data, meta: { providerCalled: true, tokens: { input: 8, cachedInput: 2, output: 4, total: 12 } } }
    })
    const result = await detectEngine2Contradictions({
      input: {
        language: 'pl',
        confirmedFindings: [confirmedFinding()],
        allFindings: [confirmedFinding()],
        contradictions: [],
        tensions: [],
        tensionClusters: [],
        questions: [],
        history: [{ id: 'u-main', role: 'user', content: 'Szybko i tanio.' }],
      },
      apiKey: 'test',
      aiSupportEnabled: true,
      runTask,
    })
    expect(result.meta.providerCalls).toBe(1)
    expect(result.meta.tokens.cachedInput).toBe(2)
    expect(result.tensionCandidates[0]).toMatchObject({ semanticKey: 'latency_vs_infrastructure_cost' })
  })

  it('summarizes detected, supported and relevant tension counters', () => {
    const summary = summarizeEngine2Tensions({
      tensions: [
        { id: 't1', evidenceStatus: 'detected', relevanceStatus: 'unclear', semanticClusterId: 'c1' },
        { id: 't2', evidenceStatus: 'supported', relevanceStatus: 'relevant', semanticClusterId: 'c2' },
        { id: 't3', evidenceStatus: 'supported', relevanceStatus: 'unclear', semanticClusterId: 'c2' },
        { id: 't4', evidenceStatus: 'supported', relevanceStatus: 'relevant', semanticClusterId: 'c3', lifecycleStatus: 'duplicate', duplicateOfTensionId: 't2' },
      ],
      tensionClusters: [{ id: 'c1', tensionIds: ['t1'] }, { id: 'c2', tensionIds: ['t2', 't3'] }],
    })
    expect(summary).toMatchObject({
      detectedTensions: 3,
      evidenceConfirmedTensions: 2,
      relevanceConfirmedTensions: 1,
      distinctRelevantTensionClusters: 1,
      distinctSupportedTensionClusters: 1,
    })
  })

  it('counts all active canonical tensions as detected when all are supported', () => {
    const applied = applyEngine2TensionCandidates({
      candidates: [0, 1, 2].map((index) => tensionCandidate({
        title: `Supported ${index + 1}`,
        semanticKey: `supported_${index + 1}`,
        semanticFingerprint: `supported_fingerprint_${index + 1}`,
      })),
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding()],
      trialId: 'trial-supported-detected-count',
    })

    expect(applied.tensionDiagnostics).toMatchObject({
      detectedTensions: 3,
      evidenceConfirmedTensions: 3,
      candidateLimit: ENGINE2_TENSION_CANDIDATE_LIMIT,
      rawCandidateCount: 3,
      appliedCandidateCount: 3,
      rejectedCandidateCount: 0,
      candidateLimitReached: false,
    })
  })

  it('counts mixed hypothesis and supported canonical tensions as detected', () => {
    const applied = applyEngine2TensionCandidates({
      candidates: [0, 1, 2, 3, 4].map((index) => tensionCandidate({
        title: `Mixed ${index + 1}`,
        semanticKey: `mixed_${index + 1}`,
        semanticFingerprint: `mixed_fingerprint_${index + 1}`,
        evidenceStatus: index < 2 ? 'detected' : 'supported',
        supportingFindingIds: index < 2 ? [] : ['f-main'],
      })),
      existingTensions: [],
      existingClusters: [],
      findings: [confirmedFinding()],
      trialId: 'trial-mixed-detected-count',
    })

    expect(applied.tensionDiagnostics).toMatchObject({
      detectedTensions: 5,
      evidenceConfirmedTensions: 3,
    })
  })

  it('does not count duplicate, dismissed or resolved tensions as current detected tensions', () => {
    const summary = summarizeEngine2Tensions({
      tensions: [
        { id: 't1', evidenceStatus: 'supported', relevanceStatus: 'relevant', semanticClusterId: 'c1', lifecycleStatus: 'active' },
        { id: 't2', evidenceStatus: 'detected', relevanceStatus: 'unclear', semanticClusterId: 'c2', lifecycleStatus: 'detected' },
        { id: 't3', evidenceStatus: 'supported', relevanceStatus: 'unclear', semanticClusterId: 'c3', lifecycleStatus: 'duplicate', duplicateOfTensionId: 't1' },
        { id: 't4', evidenceStatus: 'supported', relevanceStatus: 'unclear', semanticClusterId: 'c4', lifecycleStatus: 'dismissed' },
        { id: 't5', evidenceStatus: 'supported', relevanceStatus: 'unclear', semanticClusterId: 'c5', lifecycleStatus: 'resolved' },
      ],
      tensionClusters: [],
    })

    expect(summary.detectedTensions).toBe(2)
    expect(summary.evidenceConfirmedTensions).toBe(1)
  })
})
