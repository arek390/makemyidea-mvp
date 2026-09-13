import { buildQuestionFirstState1Fixture } from './engine2CanonicalQuestionFirst.mjs'

export const buildFindingPairLiveRegressionFixture = () => {
  const { input, analysis } = buildQuestionFirstState1Fixture((index) => `Opaque question ${index + 1}?`)
  const pairs = [[0, 5], [2, 9], [4, 7]]
  analysis.explorationCandidates.forEach((candidate, index) => {
    const findingIds = pairs[index].map((findingIndex) => input.findings[findingIndex].id)
    candidate.groundedInFindingIds = findingIds
    candidate.question.subjectRef = { kind: 'finding_pair', findingIds: [...findingIds] }
  })
  // The old live shape tried to encode a pair through side=both; no text inference repairs it.
  const previousShape = structuredClone(analysis)
  previousShape.explorationCandidates.forEach((candidate) => {
    candidate.question.subjectRef = { kind: 'finding', findingId: candidate.groundedInFindingIds[0], side: 'both' }
  })
  return { input, analysis, previousShape }
}
