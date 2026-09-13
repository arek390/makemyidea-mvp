import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as detector from '../../src/lib/server/engine2ContradictionDetector.js'
import * as combined from '../../src/lib/server/engine2TensionPanelQuestionGenerator.js'
import * as panel from '../../src/lib/server/engine2PanelQuestionGenerator.js'
import * as evidence from '../../src/lib/server/engine2ContradictionEvidence.js'
import * as readiness from '../../src/lib/server/engine2ReadinessEvaluator.js'
import * as planner from '../../src/lib/server/engine2LlmTurnPlanner.js'
import { handleEngine2Public, validateEngine2Request } from '../../src/lib/server/handlers/engine2Public.js'
import { aliasCanonicalFixture } from '../fixtures/engine2AliasTransport.mjs'
import { buildBreadthFixture } from '../fixtures/engine2CanonicalSemantics.mjs'

const { runTask } = vi.hoisted(() => ({ runTask: vi.fn() }))
vi.mock('../../llm/llmRouter.mjs', () => ({
  runLlmTask: runTask,
  createRateLimiter: () => () => ({ allowed: true, remaining: 99, resetAt: Date.now() + 60_000 }),
}))
vi.mock('../../src/lib/server/supabaseAdmin.js', () => ({ getSupabaseAdmin: () => ({}) }))
vi.mock('../../src/lib/server/openaiPricing.js', () => ({
  calculateOpenAIUsageCostDetailed: async () => ({ costUsd: 0, costPln: 0, pricingStatus: 'priced', pricingSource: 'test' }),
  calculateOpenAIUsageCostFromSnapshot: () => null,
  getLocalOpenAIModelPrice: () => null,
  resolveFxUsdPln: () => 4,
}))

// Observe real module boundaries. Utility-only calls (ledger, validation,
// serialization, counters and diagnostic diversity summaries) remain available.
const semanticWriters = () => [
  ['inferEngine2SoftTensionSignals', vi.spyOn(detector, 'inferEngine2SoftTensionSignals')],
  ['inferEngine2TensionContradictionChanges', vi.spyOn(detector, 'inferEngine2TensionContradictionChanges')],
  ['detectEngine2Contradictions', vi.spyOn(detector, 'detectEngine2Contradictions')],
  ['applyEngine2TensionCandidates', vi.spyOn(detector, 'applyEngine2TensionCandidates')],
  ['canonicalizeEngine2ContradictionDetectionOutput', vi.spyOn(detector, 'canonicalizeEngine2ContradictionDetectionOutput')],
  ['generateEngine2TensionPanelQuestions', vi.spyOn(combined, 'generateEngine2TensionPanelQuestions')],
  ['mapEngine2QuestionTensionReferences', vi.spyOn(combined, 'mapEngine2QuestionTensionReferences')],
  ['generateEngine2PanelQuestions', vi.spyOn(panel, 'generateEngine2PanelQuestions')],
  ['diversifyEngine2PanelQuestionCandidates', vi.spyOn(panel, 'diversifyEngine2PanelQuestionCandidates')],
  ['selectValidEngine2PanelQuestionCandidates', vi.spyOn(panel, 'selectValidEngine2PanelQuestionCandidates')],
  ['normalizeEngine2ContradictionEvidence', vi.spyOn(evidence, 'normalizeEngine2ContradictionEvidence')],
  ['evaluateEngine2ReportReadiness', vi.spyOn(readiness, 'evaluateEngine2ReportReadiness')],
  ['calculateEngine2ReadinessDecision', vi.spyOn(readiness, 'calculateEngine2ReadinessDecision')],
  ['canonicalizeEngine2ReadinessEvaluation', vi.spyOn(readiness, 'canonicalizeEngine2ReadinessEvaluation')],
  ['applyEngine2TurnDelta', vi.spyOn(planner, 'applyEngine2TurnDelta')],
] as const

let watchers: ReturnType<typeof semanticWriters>
let requestNumber = 0
beforeEach(() => {
  runTask.mockReset()
  vi.stubEnv('OPENAI_API_KEY', 'runtime-isolation-test')
  vi.stubEnv('ENGINE2_FORCE_LEGACY_TENSION_PANEL_GENERATOR', 'false')
  watchers = semanticWriters()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

const fixture = () => {
  const { input, output } = buildBreadthFixture(5)
  // This prose provokes the actual legacy soft detector if serialization calls it.
  input.history.push({ id: 'runtime-soft-trigger', role: 'user', content: 'Lampa ma być tania, ale jednocześnie solidna i premium.' })
  const body = {
    version: 1, action: 'generate_tension_panel_questions', language: 'en',
    trialId: `canonical-runtime-${++requestNumber}`, turnId: 'continue-after-decisions',
    history: input.history, findings: input.findings, decisions: [], rejectedFingerprints: [],
    sessionSnapshot: {
      schemaVersion: 'engine2.session.v6', conversation: input.history, findings: input.findings,
      findingEvents: [], contradictions: [], tensions: [], tensionEvents: [], tensionClusters: [],
      questions: [], questionEvents: [], activeQuestionId: null, pendingDecisionPackageId: null,
      pendingQuestionTransition: null, softTensionSignals: [],
      readiness: { status: 'evaluated', materialScore: 65, reportScore: 40, criticalMissing: ['existing_blocker'], reportAvailable: false },
    },
  }
  return { input, output, body }
}

const respond = (data) => runTask.mockImplementationOnce(async (options) => {
  options.onRawResponse?.({ content: JSON.stringify(data) })
  return { ok: true, data, meta: { providerCalled: false } }
})
const call = async (body, debug = true) => {
  const res = { statusCode: 200, payload: null, status(code) { this.statusCode = code; return this }, json(payload) { this.payload = payload; return this } }
  await handleEngine2Public({ method: 'POST', body, headers: { 'x-ai-support': 'on', ...(debug ? { 'x-engine2-debug': '1' } : {}) }, socket: { remoteAddress: '127.0.0.1' } }, res)
  expect(res.statusCode).toBe(200)
  return res.payload
}
const expectIsolated = (payload, applied, debug = true) => {
  const actualLegacyCalls = watchers.filter(([, spy]) => spy.mock.calls.length > 0).map(([name]) => name)
  expect(actualLegacyCalls, 'canonical route executed a legacy semantic function').toEqual([])
  const runtime = { semanticPath: 'canonical_state_analyzer', legacyForced: false, legacySemanticFunctionsCalled: actualLegacyCalls, canonicalSemanticApply: applied }
  expect(payload).toMatchObject(runtime)
  expect(payload.combinedTensionPanelDiagnostics).toMatchObject(runtime)
  if (debug) expect(payload.engine2Trace).toMatchObject(runtime)
}

describe('canonical runtime isolation', () => {
  it.each([false, true])('success uses only canonical delta, including response serialization (debug=%s)', async (debug) => {
    const { input, output, body } = fixture()
    respond(aliasCanonicalFixture(output, input))
    const payload = await call(body, debug)
    expectIsolated(payload, true, debug)
    expect(payload.panelQuestions).toHaveLength(3)
    expect(payload.sessionSnapshot.tensions).toHaveLength(5)
    expect(payload.softTensionSignals).toEqual([])
    expect(payload.sessionSnapshot.softTensionSignals).toEqual([])
    expect(payload.sessionSnapshot.contradictions).toEqual([])
    expect(runTask.mock.calls.map(([options]) => options.task)).toEqual(['engine2-state-analysis-v2'])
  })

  it.each(['validation', 'provider', 'exception'])('%s failure preserves semantic state without legacy fallback or repair', async (failure) => {
    const { input, body } = fixture()
    const previous = {
      id: 'engine2-tension-previous', sideA: 'A', sideB: 'B', mechanism: 'Existing mechanism',
      status: 'hypothesis', sourceFindingIds: input.findings.slice(0, 2).map((finding) => finding.id),
    }
    Object.assign(body.sessionSnapshot, {
      tensions: [previous], tensionClusters: [{ id: 'previous-cluster', tensionIds: [previous.id] }],
      softTensionSignals: [{ id: 'stored-signal', description: 'Stored diagnostic', confidence: 0.6 }],
      questions: [{ id: 'old-question', semanticKey: 'old_question', question: 'Already stored question?', status: 'open', presentation: 'panel' }],
    })
    const before = validateEngine2Request(body).data
    if (failure === 'validation') respond({ schemaVersion: 'invalid', tensionChanges: [], explorationCandidates: [] })
    else if (failure === 'provider') runTask.mockResolvedValueOnce({ ok: false, meta: { providerCalled: false, errorCategory: 'TIMEOUT' } })
    else runTask.mockRejectedValueOnce(new Error('Simulated provider exception'))
    const payload = await call(body)
    expectIsolated(payload, false)
    expect(payload.diagnosticCode).toBe('ENGINE2_STATE_ANALYSIS_FAILED')
    expect(payload.retryableQuestionGeneration).toBe(true)
    for (const key of ['tensions', 'tensionEvents', 'tensionClusters', 'contradictions', 'questions', 'questionEvents']) expect(payload.sessionSnapshot[key]).toEqual(before[key])
    expect(payload.sessionSnapshot.readiness).toMatchObject(before.readiness)
    expect(payload.sessionSnapshot.softTensionSignals).toEqual(body.sessionSnapshot.softTensionSignals)
    expect(runTask).toHaveBeenCalledTimes(1)
  })

  it('partial candidate acceptance keeps canonical A/C without legacy fill', async () => {
    const { input, output, body } = fixture()
    const raw = aliasCanonicalFixture(output, input)
    raw.explorationCandidates[1].question.subjectRef = { kind: 'finding', findingId: 'F999' }
    respond(raw)
    const payload = await call(body)
    expectIsolated(payload, true)
    expect(payload.combinedTensionPanelDiagnostics.partiallyAcceptedAnalysis).toBe(true)
    expect(payload.sessionSnapshot.questions).toHaveLength(2)
    expect(payload.sessionSnapshot.tensions).toHaveLength(4)
    expect(payload.panelQuestions).toEqual([])
    expect(payload.retryableQuestionGeneration).toBe(true)
    expect(payload.questionRefreshDiagnostics).toMatchObject({ panelFilledFromExistingCount: 0, deterministicFallbackInjected: false })
    expect(runTask).toHaveBeenCalledTimes(1)
  })

  it('explicit rollback still runs the complete legacy route and cannot replay canonical cache', async () => {
    const { input, output, body } = fixture()
    respond(aliasCanonicalFixture(output, input))
    const canonical = await call(body)
    expectIsolated(canonical, true)
    vi.stubEnv('ENGINE2_FORCE_LEGACY_TENSION_PANEL_GENERATOR', 'true')
    respond({
      schemaVersion: 'engine2.tension_panel_questions.v1', tensionCandidates: [],
      questionCandidates: output.explorationCandidates.slice(0, 3).map((candidate, index) => ({
        clientRef: `legacy_${index}`, semanticKey: `legacy_${index}`, question: candidate.question.text,
        intent: candidate.question.reason, reason: candidate.question.reason, groundedInFindingIds: candidate.groundedInFindingIds,
        uncertaintyToResolve: candidate.uncertainty.description, targetType: 'observation',
        targetTensionCandidateId: null, targetTensionId: null, targetContradictionId: null,
        nonTensionExplorationTarget: `legacy_${index}`, semanticExplorationKey: `legacy_${index}`,
      })),
    })
    const legacy = await call(body)
    expect(legacy).toMatchObject({ semanticPath: 'legacy_tension_panel_generator', legacyForced: true, cacheStatus: 'miss', continueApplied: true })
    expect(legacy.panelQuestions).toHaveLength(3)
    expect(detector.inferEngine2SoftTensionSignals).toHaveBeenCalled()
    expect(combined.generateEngine2TensionPanelQuestions).toHaveBeenCalledTimes(1)
    expect(detector.applyEngine2TensionCandidates).toHaveBeenCalledTimes(1)
    expect(combined.mapEngine2QuestionTensionReferences).toHaveBeenCalledTimes(1)
    expect(runTask.mock.calls.map(([options]) => options.task)).toEqual(['engine2-state-analysis-v2', 'engine2-tension-panel-questions'])
    watchers.forEach(([, spy]) => spy.mockClear())
    vi.stubEnv('ENGINE2_FORCE_LEGACY_TENSION_PANEL_GENERATOR', 'false')
    const replay = await call(body)
    expectIsolated(replay, false)
    expect(replay.cacheStatus).toBe('hit')
    expect(replay.sessionSnapshot.tensions).toEqual(canonical.sessionSnapshot.tensions)
    expect(runTask).toHaveBeenCalledTimes(2)
  })

  it('readiness cannot write contradictions, evidence, questions or blockers in canonical generation', async () => {
    const { input, output, body } = fixture()
    // Poison both entry points: any future readiness call is observed even if
    // the route catches its exception. Normal readiness scoring stays untouched.
    vi.mocked(readiness.evaluateEngine2ReportReadiness).mockImplementation(async ({ input }) => {
      input.allFindings[0].text = 'Readiness semantic mutation'
      throw new Error('Readiness semantic writer executed')
    })
    vi.mocked(readiness.calculateEngine2ReadinessDecision).mockImplementation(() => {
      throw new Error('Readiness blockers recomputed in canonical generation')
    })
    const before = validateEngine2Request(body).data
    respond(aliasCanonicalFixture(output, input))
    const payload = await call(body)
    expectIsolated(payload, true)
    expect(payload.skippedReadinessBecause).toBe('canonical_state_analysis_returned_questions_first')
    expect(payload.sessionSnapshot.readiness).toMatchObject(before.readiness)
    expect(payload.sessionSnapshot.findings).toEqual(before.findings)
    expect(payload.sessionSnapshot.contradictions).toEqual(before.contradictions)
    expect(payload.sessionSnapshot.tensionClusters).toEqual(before.tensionClusters)
    expect(payload.sessionSnapshot.questions.map((question) => question.question)).toEqual(output.explorationCandidates.slice(0, 3).map((candidate) => candidate.question.text))
  })
})
