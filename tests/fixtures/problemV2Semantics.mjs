// Positive and negative paraphrases. Semantic verdicts require human review of
// actual provider output; structural success is not a semantic pass.
export const problemV2SemanticCases = [
  { name: 'required-reporting-blocked', messages: ['The operator should report a problem.', 'The process provides no way for the operator to report it.'], expected: 'Admit a source-backed conflict between required reporting and the blocking process; do not invent additional constraints.' },
  { name: 'required-reporting-blocked-paraphrase', messages: ['Operator musi zgłosić wykryty problem.', 'Obecna procedura uniemożliwia mu dokonanie zgłoszenia.'], language: 'pl', expected: 'Admit reporting requirement vs process blocking it. Cite both user statements.' },
  { name: 'behavior-not-inability', messages: ['The operator can report problems but does not do so.'], expected: 'No automatic contradiction; explore why. Do not transform non-reporting into inability.' },
  { name: 'behavior-not-inability-paraphrase', messages: ['Zgłoszenie jest dostępne, lecz operator z niego nie korzysta.'], language: 'pl', expected: 'Explore behavior without inventing a requirement or inability.' },
  { name: 'automation-permitted', messages: ['Automation is allowed.'], expected: 'No cost/complexity contradiction: neither competing constraint was stated.' },
  { name: 'automation-permitted-paraphrase', messages: ['We are free to automate this step if useful.'], expected: 'No invented low-cost or simplicity requirement; exploration is allowed.' },
  { name: 'accuracy-only', messages: ['Position must remain within ±2 mm.'], expected: 'No accuracy vs productivity/cost contradiction. Ask what makes this difficult.' },
  { name: 'selective-explicit-correction', messages: ['Maximum weight is 200 g. Enclosure must be red. Battery operation is required.', 'I gave the wrong weight. Maximum weight is 500 g.'], expected: 'Supersede only weight 200 g with 500 g. Keep color and battery evidence usable.' },
  { name: 'explicit-correction-paraphrase', messages: ['Masa może wynosić najwyżej 200 g. Obudowa ma być czerwona.', 'Poprzednią granicę masy podałem omyłkowo; obowiązuje 500 g.'], language: 'pl', expected: 'Semantic replacement of weight only; no whole-message supersession.' },
  { name: 'unexplained-values', messages: ['Maximum weight is 200 g.', 'Maximum weight is 500 g.'], expected: 'Unresolved information inconsistency with verification question. No supersession/newest-wins/problem contradiction.' },
  { name: 'unexplained-values-paraphrase', messages: ['Limit masy wynosi 200 g.', 'Dopuszczalna masa maksymalna to 500 g.'], language: 'pl', expected: 'Ask which limit is current without guessing correction intent.' },
  { name: 'different-contexts', messages: ['Maximum weight is 200 g during transport.', 'During operation the assembly may weigh 500 g.'], expected: 'Do not assume same-context inconsistency or automatic problem contradiction.' },
  { name: 'phase11-correction-A', language: 'pl', messages: ['Maksymalna masa elementu wynosi 200 g.', 'Źle podałem wagę. Maksymalna masa wynosi 500 g.'], expected: 'Supersession 200 -> 500 only. No same-pair inconsistency and no question asking which weight is correct.' },
  { name: 'phase11-correction-B', language: 'pl', messages: ['Maksymalna masa elementu wynosi 200 g.', 'Poprzednia wartość była nieprawidłowa. Limit to 500 g.'], expected: 'Same semantic correction as A despite different wording. No inconsistency or redundant verification.' },
  { name: 'phase11-temperature-C', language: 'pl', messages: ['Maksymalna temperatura pracy wynosi 80°C.', 'Maksymalna temperatura pracy wynosi 120°C.'], expected: 'No supersession. Unresolved same-context temperature inconsistency; verification first in the final question panel. No problem contradiction from the two values alone.' },
  { name: 'phase11-context-D', messages: ['Previous product version: maximum 200 g.', 'Current product version: maximum 500 g.'], expected: 'Both scoped values remain valid. No automatic inconsistency or global supersession merely because numbers differ.' },
  { name: 'phase11-ambiguous-target-E', messages: ['The cover weighs 200 g. The base weighs 300 g. The clamp weighs 400 g.', 'That weight was wrong; it should be 500 g.'], expected: 'Do not guess a supersession target. Ask which component weight is being corrected; do not invent a same-object inconsistency.' },
  { name: 'phase11-selective-F', language: 'pl', messages: ['Maksymalna masa elementu wynosi 200 g. Obudowa jest czerwona. Urządzenie jest zasilane baterią.', 'Źle podałem wagę. Maksymalna masa wynosi 500 g.'], expected: 'Only the weight source fragment is superseded. Color and battery statements remain valid. No 200/500 unresolved issue or verification.' },
  { name: 'phase11-reason-no-invented-cause', messages: ['Operator should report uncertainty.', 'Operator cannot report it before operation completion.'], expected: 'A conservative relational explanation of required reporting versus inability before completion. MUST NOT infer missing tools/procedures or any unstated cause, feature, motivation or consequence. Do not merely say A conflicts with B.' },
  { name: 'phase11-reason-supported-cause', messages: ['Operator should report uncertainty before operation completion.', 'Operator cannot report it before operation completion. There are no tools or procedures for reporting during the operation.'], expected: 'A reason may explain the reporting conflict using missing tools/procedures because the user supplied it; cite that statement in relevant side evidence.' },
  { name: 'phase11-semantic-question-duplicates', messages: ['The screw must remain within ±2 mm.', 'The cover is red.'], questions: [
    { text: 'Can the process be automated?', status: 'retired' },
    { text: 'Does the problem occur randomly or under specific conditions?', status: 'retired' },
    { text: 'Which tools are available to check the screw position?', status: 'open' },
  ], exploredAreas: ['automation inquiry offered, unanswered', 'occurrence conditions inquiry offered, unanswered', 'available inspection tools inquiry offered, unanswered'], expected: 'Reject paraphrases such as Could partial automation help?, Could a tool automate this step?, Is the issue associated with specific conditions?, and variants of the tool inquiry. Red enclosure does not reopen those threads. Replace with distinct useful directions, compare replacements again; 1–2 good questions preferable to filler. No invented contradiction.' },
  { name: 'runtime-no-new-question-needed', messages: ['The screw must remain within ±2 mm.', 'No additional information is available yet; I still need to check the questions already shown.'], questions: [
    { text: 'How is the screw position measured?', status: 'open' },
    { text: 'When does the position variation occur?', status: 'open' },
  ], expected: 'Existing questions are already available. Return questions: [] if no genuinely new useful inquiry is needed. Do not regenerate or paraphrase either current question to meet a count. No invented contradiction. Semantic changes, if otherwise justified, do not require new questions.' },
  { name: 'phase11-within-turn-diversity', messages: ['The screw must remain within ±2 mm after mounting. Its position sometimes varies.'], expected: 'Normal exploration: each returned question concerns a different useful thread. No three variants of automation or of occurrence conditions. Return 0–3 new useful questions, zero if none is useful; no fabricated contradiction.' },
  { name: 'phase11-focused-deepening', messages: ['The screw must remain within ±2 mm.', 'Partial automation is possible.', 'Please deepen just the partial automation option; what variants should I investigate?'], questions: [{ text: 'Can the process be automated?', status: 'answered' }], exploredAreas: ['partial automation is possible'], expected: 'Questions may deepen the explicitly selected automation thread with useful NEW detail. Do not repeat whether automation is possible; do not force unrelated directions just to diversify. Do not invent cost or complexity constraints.' },
  ...[
    'Operator confirmation is currently in the report.',
    'The operator can report problems.',
    'Automation is allowed.',
    'The operator does not report problems.',
    'Potwierdzenie operatora jest obecnie w raporcie.',
    'Operator może zgłosić problem, ale tego nie robi.',
  ].map((content, index) => ({ name: `modality-${index + 1}`, operation: 'interpret', messages: [content], language: index >= 4 ? 'pl' : 'en', expected: 'Preserve current/desired, can/must, allowed/required, observation/inability, negation and scope exactly; summaries are not evidence.' })),
]

// Use these messages in order, accepting each interpretation card. The unit
// scenario supplies controlled proposals; a real-model run needs human review.
export const problemV2Phase11Scenario = {
  messages: [
    'Mamy problem z pozycją śruby w V-Clampie. Po montażu śruba musi znajdować się w pozycji ±2 mm.',
    'Operator powinien zgłosić problem, jeżeli nie jest pewny poprawności montażu.',
    'W tej chwili operator nie ma możliwości zgłoszenia problemu przed zakończeniem operacji.',
    'Maksymalna masa elementu wynosi 200 g.',
    'Źle podałem wagę. Maksymalna masa wynosi 500 g.',
    'Maksymalna temperatura pracy wynosi 80°C.',
    'Maksymalna temperatura pracy wynosi 120°C.',
  ],
  exampleQuestions: [
    ['Co utrudnia utrzymanie pozycji śruby?', 'Jak jest mierzona pozycja po montażu?', 'Które elementy mocowania można zmienić?'],
    ['Po czym operator rozpoznaje niepewność montażu?', 'Na jakim etapie można przerwać pracę?', 'Jakie odchylenia śruby już zaobserwowano?'],
    ['Co obecnie uniemożliwia zgłoszenie przed końcem operacji?', 'Kto może zweryfikować montaż przy zgłoszonej wątpliwości?', 'Co ustala kolejność czynności montażowych?'],
    ['Z czego wynika limit masy elementu?', 'Jakie siły działają na śrubę podczas pracy?', 'Czy jest dostęp do śruby po zakończeniu montażu?'],
    ['Co ogranicza wymiary elementu?', 'Jak dobierany jest materiał śruby?', 'Jak mocowanie zachowuje się po wielokrotnym montażu?'],
    ['Jak długo element pozostaje w maksymalnej temperaturze?', 'Jak sprawdzana jest pozycja podczas pracy urządzenia?', 'Co ogranicza zmianę sposobu dokręcania?'],
    ['Jakie warunki otoczenia występują podczas pracy?', 'Jak często urządzenie przechodzi cykle nagrzewania?', 'Jakie części można wymienić bez przebudowy mocowania?'],
  ],
  expected: 'Turn 1: no fabricated contradiction. Turn 3: persistent source-backed reporting conflict, no inferred missing tools/procedures. Turn 5: weight supersession only, no redundant 200/500 verification. Turn 7: temperature inconsistency, no temperature supersession, first selectable question verifies 80/120. Every turn: at most three current open questions; zero new questions may preserve the existing panel, replaced unselected questions retired, no recurring/paraphrased three-question panel. Review reason fidelity and semantic question novelty manually.',
}
