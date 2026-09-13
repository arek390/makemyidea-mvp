import { buildCanonicalAbStates } from './engine2CanonicalAb.mjs'

// Structural counterexample to a tension quota; question wording is supplied by the test.
export const buildQuestionFirstState1Fixture = (questionText) => {
  const input = buildCanonicalAbStates()[0].input
  return {
    input,
    analysis: {
      schemaVersion: 'engine2.state_analysis.v2',
      tensionChanges: [],
      explorationCandidates: [0, 5, 9].map((findingIndex, index) => ({
        groundedInFindingIds: [input.findings[findingIndex].id],
        tension: null,
        uncertainty: { key: `unresolved_${index}`, description: `Unresolved requirement ${index + 1}.` },
        question: {
          text: questionText(index), reason: 'Establish a missing requirement boundary.',
          intentKind: 'specify_constraint', facetKind: 'boundary',
          subjectRef: { kind: 'finding', findingId: input.findings[findingIndex].id },
        },
      })),
    },
  }
}
