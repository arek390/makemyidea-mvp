import { COLUMNS } from './contracts.mjs';
import { recordValue } from './memory.mjs';

const key = r => JSON.stringify(recordValue(r));
// Exact comparison is ONLY a fixture assertion. A live paraphrase is not a semantic failure.
export function compareFixture(state, reference) {
  const missing = [], extra = [];
  for (const column of COLUMNS) {
    const remaining = state.matrix[column].map(key);
    for (const record of reference.matrix[column]) {
      const index = remaining.indexOf(key(record));
      if (index < 0) missing.push({ column, record }); else remaining.splice(index, 1);
    }
    extra.push(...remaining.map(record => ({ column, record: JSON.parse(record) })));
  }
  const signalDifferences = Object.keys(reference.signals).filter(k => JSON.stringify(state.signals[k]) !== JSON.stringify(reference.signals[k]));
  return { mode: 'exact_fixture_only', missing, extra, signalDifferences, passed: !missing.length && !extra.length && !signalDifferences.length };
}
export function reviewSheet(scenario, reference, actual, assistantMessages) {
  return { scenario: scenario.id, turn: reference.turn, reference, actual, assistantMessages,
    semanticReview: {
      status: 'unreviewed', lostStillValid: null, unauthorizedChanges: null, unsupportedFacts: null,
      importantMistakesMissed: null, falseMistakes: null, realContradictionsLost: null, falseContradictions: null,
      correctionsIncorrect: null, requiredFactsPresent: null, requiredFactsTotal: COLUMNS.reduce((n, c) => n + reference.matrix[c].length, 0),
      findings: [], // Each finding: criterion, expected text, actual text, source turn(s), severity.
    },
    facilitationReview: { status: 'unreviewed', relevantQuestion: null, repeatsAnsweredQuestion: null, questionFitsFixedUserDisclosure: null, notes: [], rubric: scenario.rubric.questions },
    actionPlanReview: { status: 'unreviewed', materialSufficient: null, unsupportedReadiness: null, missingInputs: [], notes: [], rubric: scenario.rubric.plan },
  };
}
