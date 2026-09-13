import { createHash } from 'node:crypto'
import { canonicalQuestionIdentityKey, canonicalTensionPairKey } from '../../src/lib/server/engine2StateAnalyzer.js'

// Exact IDs and requirement texts supplied by the benchmark owner.
const requirements = [
  ['engine2-finding-efe4931c8e3bb220be66', 'Produkt musi być zastępowalny z istniejącymi obecnie stosowanymi produktami.'],
  ['engine2-finding-cfbe327664c2373de001', 'Produkt powinien rozwiązywać przynajmniej jeden istotny problem klienta (pain point).'],
  ['engine2-finding-017726f86f7ffc933859', 'Produkt powinien mieć niską wagę.'],
  ['engine2-finding-be8275963bb3a21d3791', 'Nie jest wymagana zmiana istniejącego wyposażenia linii produkcyjnej po stronie klienta.'],
  ['engine2-finding-44cf22a2e1cdf5764e96', 'Projekt powinien wymagać niskich nakładów inwestycyjnych.'],
  ['engine2-finding-0595c5bdde71ff1f0633', 'Produkt powinien wyróżniać się innowacyjnością i odróżniać się od konkurencyjnych rozwiązań.'],
  ['engine2-finding-c8d673a39b7fe306e825', 'Produkt musi mieć gwarancję niezawodności.'],
  ['engine2-finding-ac8517d03af5c1b5e2f0', 'Produkt powinien umożliwiać łatwe skalowanie i zapewniać wysoką wydajność produkcyjną.'],
  ['engine2-finding-7c2fbeb4f8c84a7c173b', 'Produkt powinien umożliwiać łatwe dołożenie funkcjonalnych opcji, jeśli takie istnieją u konkurencji lub są na liście życzeń klienta.'],
  ['engine2-finding-2fff3df7be77cef754ec', 'Produkt powinien mieć przystępną cenę sprzedaży, co oznacza niskie koszty wytworzenia.'],
  ['engine2-finding-d90481f29500da29745f', 'Produkt powinien mieć krótki czas rozwoju oraz uruchomienia produkcji seryjnej.'],
]

export const buildCanonicalAbStates = () => {
  const trialId = 'engine2-canonical-ab-frozen-v1'
  const createdAt = '2026-09-10T10:00:00.000Z'
  const findings = requirements.map(([id, text]) => ({ id, text, status: 'confirmed', sourceMessageIds: ['u-ab-requirements'] }))
  const initial = {
    trialId, language: 'pl', findings,
    history: [{ id: 'u-ab-requirements', role: 'user', content: requirements.map(([, text]) => text).join('\n') }],
    tensions: [], questions: [], latestAcceptedFindingIds: findings.map(({ id }) => id),
  }
  const tension = (a, b, mechanism, whySpecificToThisPair, missingEvidence) => {
    const pairKey = canonicalTensionPairKey({ trialId, coreSideAFindingId: findings[a].id, coreSideBFindingId: findings[b].id })
    return {
      id: `engine2-tension-${createHash('sha256').update(pairKey).digest('hex').slice(0, 24)}`,
      coreSideAFindingId: findings[a].id, coreSideBFindingId: findings[b].id,
      pairKey, identityStatus: 'resolved', status: 'hypothesis', hypothesisStrength: 'plausible',
      sideA: findings[a].text, sideB: findings[b].text, mechanism, whySpecificToThisPair, missingEvidence,
      sourceFindingIds: [findings[a].id, findings[b].id], evidenceMessageIds: ['u-ab-requirements'], evidenceQuestionIds: [],
      createdAt, updatedAt: createdAt,
    }
  }
  // Hand-authored historical hypotheses; neither is the output of a STATE 1 run.
  const substitutability = tension(0, 5,
    'Jeśli oczekiwana innowacja wymaga zmiany interfejsu z aplikacją, pełna zastępowalność może wykluczać tę zmianę.',
    'Hipoteza dotyczy granicy dopuszczalnych zmian produktu zastępującego obecnie stosowany produkt.',
    'Które interfejsy muszą pozostać niezmienione i czy oczekiwana innowacja wymaga ich zmiany?')
  const investment = tension(4, 7,
    'Jeśli wymagana wydajność przekracza dostępną zdolność produkcyjną, limit nakładów może zablokować potrzebne zwiększenie tej zdolności.',
    'Hipoteza wiąże nakłady projektu z docelową wydajnością tego produktu, bez wskazywania technologii.',
    'Jaka jest wymagana wydajność, dostępna zdolność produkcyjna i dopuszczalny limit nakładów?')
  const question = (id, targetRef, intentKind, subjectRef, facetKind, text, status) => ({
    id, targetRef, targetTensionId: targetRef, intentKind, subjectRef, facetKind,
    identityKey: canonicalQuestionIdentityKey({ targetRef, intentKind, subjectRef, facetKind }),
    question: text, text, status, presentation: status === 'open' ? 'panel' : 'hidden',
    groundedInFindingIds: subjectRef.kind === 'finding' ? [subjectRef.findingId] : substitutability.sourceFindingIds,
    answeredByMessageIds: status === 'answered' ? ['u-ab-interfaces'] : [], createdAt, updatedAt: createdAt,
  })
  const answered = question('engine2-question-ab-interface-boundary', substitutability.id, 'specify_constraint',
    { kind: 'tension', side: 'sideA', findingId: null }, 'boundary',
    'Które interfejsy z aplikacją muszą pozostać niezmienione przy wprowadzaniu innowacji?', 'answered')
  const contextAnswered = question('engine2-question-ab-context-interface-change', null, 'describe_context',
    { kind: 'finding', side: null, findingId: findings[0].id }, 'change_allowed',
    'Czy innowacje mogą wpływać na najważniejsze interfejsy z aplikacją?', 'answered')
  const open = question('engine2-question-ab-innovation-evidence', substitutability.id, 'obtain_evidence',
    { kind: 'tension', side: 'sideB', findingId: null }, 'observed_result',
    'Czy masz przykład oczekiwanej innowacji, która wymaga zmiany jednego z tych interfejsów?', 'open')
  const evidence = {
    id: 'engine2-finding-ab-interface-boundary', status: 'confirmed',
    text: 'Innowacje nie mogą wpływać na najważniejsze interfejsy z aplikacją.',
    sourceMessageIds: ['u-ab-interfaces'], sourceQuestionIds: [answered.id, contextAnswered.id],
  }
  const refinement = {
    ...structuredClone(initial),
    findings: [...structuredClone(findings), evidence], tensions: [substitutability, investment],
    questions: [answered, contextAnswered, open], latestAcceptedFindingIds: [evidence.id],
    history: [...structuredClone(initial.history),
      { id: 'a-ab-interface-question', role: 'assistant', content: answered.question },
      { id: 'u-ab-interfaces', role: 'user', content: evidence.text, replyToQuestionId: answered.id },
    ],
  }
  return [{ name: 'state-1', input: initial }, { name: 'state-2', input: refinement }]
}
