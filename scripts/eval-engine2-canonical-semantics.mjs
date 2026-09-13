import { analyzeEngine2State, ENGINE2_STATE_ANALYSIS_OUTPUT_TOKENS } from '../src/lib/server/engine2StateAnalyzer.js'
import { buildBreadthFixture, semanticEvalFixtures } from '../tests/fixtures/engine2CanonicalSemantics.mjs'

// Offline sizing is a character-based estimate, not provider token usage or a bound.
if (process.argv.includes('--ab')) {
  const { runCanonicalAb } = await import('./engine2-canonical-ab.mjs')
  await runCanonicalAb()
} else if (!process.argv.includes('--live')) {
  const measurements = ['en', 'pl'].flatMap((language) => [5, 8, 10].map((count) => {
    const { output } = buildBreadthFixture(count, language)
    const raw = JSON.stringify(output)
    const charsPerToken = language === 'pl' ? [3, 2] : [4, 3]
    return {
      language, explorationCandidates: count, panelQuestions: 3,
      characters: raw.length, utf8Bytes: Buffer.byteLength(raw),
      estimatedTokens: charsPerToken.map((ratio) => Math.ceil(raw.length / ratio)),
    }
  }))
  console.log(JSON.stringify({
    mode: 'offline-sizing', outputTokenLimit: ENGINE2_STATE_ANALYSIS_OUTPUT_TOKENS,
    method: 'Compact fixture JSON. Heuristic chars/token: en 3-4, pl 2-3. Not actual tokenization or a guaranteed upper bound. Lifecycle deltas, missingEvidence text and longer prose add tokens.',
    measurements,
    semanticCases: semanticEvalFixtures.map(({ name, expected }) => ({ name, expected })),
  }, null, 2))
} else {
  if (!process.env.OPENAI_API_KEY) throw new Error('OPENAI_API_KEY is required for --live')
  let structurallyValid = true
  for (const fixture of semanticEvalFixtures) {
    const findings = fixture.facts.map((fact, index) => ({ id: `engine2-finding-eval-${index}`, text: fact, status: 'confirmed', sourceMessageIds: ['u-semantic-eval'] }))
    const result = await analyzeEngine2State({
      apiKey: process.env.OPENAI_API_KEY, aiSupportEnabled: true, requirePanel: true,
      input: {
        language: 'en', findings,
        history: [{ id: 'u-semantic-eval', role: 'user', content: fixture.facts.join(' ') }],
        tensions: fixture.existingTension ? [{ ...fixture.existingTension, sourceFindingIds: findings.slice(0, 2).map((finding) => finding.id) }] : [],
        questions: [],
      },
    })
    structurallyValid &&= result.ok
    console.log(JSON.stringify({
      name: fixture.name, expected: fixture.expected,
      forbiddenOrConditionalMechanismForReview: fixture.proposedMechanism || null,
      semanticVerdict: 'REQUIRES_REVIEW',
      validation: result.validation, output: result.output,
      providerCalls: result.meta.providerCalls, tokens: result.meta.tokens,
    }, null, 2))
  }
  // Successful schema validation must never be reported as semantic-eval success.
  if (!structurallyValid) process.exitCode = 1
}
