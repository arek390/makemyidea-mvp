import { afterEach, describe, expect, it, vi } from 'vitest'
import { aliasCanonicalFixture } from '../fixtures/engine2AliasTransport.mjs'
import { buildQuestionFirstState1Fixture } from '../fixtures/engine2CanonicalQuestionFirst.mjs'
import { buildCanonicalAbStates } from '../fixtures/engine2CanonicalAb.mjs'
import { prepareAbRequest } from '../../scripts/engine2-canonical-ab.mjs'
import {
  analyzeEngine2State, applyEngine2StateAnalysis, buildEngine2StateAnalysisInput,
  validateEngine2StateAnalysisOutput, ENGINE2_STATE_ANALYSIS_RESPONSE_FORMAT,
} from '../../src/lib/server/engine2StateAnalyzer.js'
import { applyCanonicalQuestionCandidatesToLedger } from '../../src/lib/server/handlers/engine2Public.js'

afterEach(() => vi.unstubAllGlobals())

const expectOrderedStages = (instructions: string) => {
  const positions = ['Question selection:', 'Tension admission:', 'Tension justification:', 'Output formatting:']
    .map((heading) => instructions.indexOf(heading))
  expect(positions.every((position) => position >= 0)).toBe(true)
  expect(positions).toEqual([...positions].sort((a, b) => a - b))
}

describe('canonical question-first and admission-first prompt', () => {
  it.each(['Unresolved fact', 'Missing boundary'])('allows three tension-null questions regardless of wording: %s', async (label) => {
    const { input, analysis } = buildQuestionFirstState1Fixture((index: number) => `${label} ${index + 1}?`)
    expect(input).toEqual(buildCanonicalAbStates()[0].input)
    expect(input.findings).toHaveLength(11)
    const fetchMock = vi.fn(() => { throw new Error('Provider calls forbidden in this regression') })
    vi.stubGlobal('fetch', fetchMock)
    const runTask = vi.fn(async () => ({ ok: true, data: aliasCanonicalFixture(analysis, input), meta: { providerCalled: false } }))
    const result = await analyzeEngine2State({ input, requirePanel: true, runTask })
    expect(runTask).toHaveBeenCalledTimes(1)
    expect(result.ok).toBe(true)
    expect(result.output.schemaVersion).toBe('engine2.state_analysis.v2')
    expect(result.output.explorationCandidates).toHaveLength(3)
    expect(result.output.explorationCandidates.every((candidate) => candidate.tension === null && candidate.question !== null)).toBe(true)
    const applied = applyEngine2StateAnalysis({ ...input, existingTensions: input.tensions, analysis, requirePanel: true })
    expect(applied.ok).toBe(true)
    expect(applied.tensions).toHaveLength(0)
    expect(applied.questionCandidates.every((question) => question.targetRef === null)).toBe(true)
    const ledger = applyCanonicalQuestionCandidatesToLedger({
      questions: input.questions, questionEvents: [], candidates: applied.questionCandidates,
      trialId: input.trialId, turnId: 'question-first-regression',
    })
    expect(ledger.openQuestions).toHaveLength(3)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([2, 4])('still requires exactly three questions, rejecting %i', (count) => {
    const { input, analysis } = buildQuestionFirstState1Fixture((index: number) => `Unresolved fact ${index + 1}?`)
    analysis.explorationCandidates = Array.from({ length: count }, (_, index) => ({
      ...analysis.explorationCandidates[index % 3],
      uncertainty: { key: `gap_${index}`, description: 'Missing fact.' },
    }))
    const result = validateEngine2StateAnalysisOutput(analysis, buildEngine2StateAnalysisInput(input), { requirePanel: true })
    expect(result.ok).toBe(false)
    expect(result.errors).toContain('panel generation requires exactly 3 candidates with question != null')
  })

  it('orders final system and task instructions without a tension quota or invented implementation prerequisite', async () => {
    const { input } = buildQuestionFirstState1Fixture((index: number) => `Unresolved fact ${index + 1}?`)
    const request = await prepareAbRequest(input, 'gpt-4.1-mini')
    const system = request.body.messages[0].content
    const task = request.body.messages[1].content.split('\n\nInstructions:\n\n')[1]
    expectOrderedStages(system)
    expectOrderedStages(task)
    expect(system).toContain('First identify the three pieces of information whose answers would most reduce')
    expect(system).toContain('A useful question does not require an admitted tension.')
    expect(system).toContain('Do not create a tension in order to justify, target or explain a question.')
    expect(system).toContain('There is no minimum, target count or three-tension quota.')
    expect(system).toContain('Zero new tensions is a valid and successful result.')
    expect(system).toContain('Questions may use tension=null.')
    expect(system).toContain('If a mechanism requires assuming an unprovided material, technology, process,\narchitecture, tooling concept, supplier, design concept or other implementation\nchoice, do not create the tension.')
    expect(system).toContain('Only after admitting a new tension, generate mechanism, hypothesisStrength, whySpecificToThisPair and missingEvidence.')
    expect(system).toContain('missingEvidence must not justify a mechanism whose existence is speculative.')
    expect(system).toContain('Avoid generic questions such as asking whether two requirements are compatible')
    for (const obsolete of ['Only after tension analysis', 'next questions after tension analysis', 'tensions before selecting questions', 'Update existing tensions first.', 'one exploration candidate per tension']) {
      expect(system + task).not.toContain(obsolete)
    }
    expect(request.body).toMatchObject({ model: 'gpt-4.1-mini', temperature: 0.12, max_tokens: 3600 })
    expect(request.body).not.toHaveProperty('reasoning_effort')
    expect(request.timeoutMs).toBe(35000)
    expect(request.body.response_format).toEqual(ENGINE2_STATE_ANALYSIS_RESPONSE_FORMAT)
  })

  it('clarifies existing, refine and dismiss without changing lifecycle or no-panel behavior', async () => {
    const { input, analysis } = buildQuestionFirstState1Fixture((index: number) => `Unresolved fact ${index + 1}?`)
    analysis.explorationCandidates = []
    let captured
    const runTask = vi.fn(async (options) => {
      captured = options
      return { ok: true, data: aliasCanonicalFixture(analysis, input), meta: { providerCalled: false } }
    })
    const result = await analyzeEngine2State({ input, requirePanel: false, runTask })
    expect(result.ok).toBe(true)
    expect(runTask).toHaveBeenCalledTimes(1)
    expect(captured.taskInstructions).toContain('No panel is requested; skip question selection.')
    expect(captured.taskInstructions).not.toContain('Exactly 3 candidates')
    expect(captured.systemPrompt).toContain('use when new information does not materially change the semantic interpretation.')
    expect(captured.systemPrompt).toContain('use when new confirmed information changes mechanism, hypothesisStrength,\nwhySpecificToThisPair or missingEvidence while the core pair remains the same.')
    expect(captured.systemPrompt).toContain('Learning where a tension is constrained, managed or avoided does not by itself\nmean that the tension should be dismissed.')
    expect(captured.systemPrompt).toContain('Never promote strong to confirmed automatically.')
    expect(captured.skipPreprocess).toBe(true)
    expect(captured.useDefaultModelWhenSkippingPreprocess).toBe(true)
  })
})
