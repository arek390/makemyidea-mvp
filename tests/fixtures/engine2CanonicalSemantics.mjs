// Semantic eval inputs and human-review rubrics, not a keyword-based production judge.
const lockedInterfaceFacts = [
  'The replacement must retain the installed two-wire power-only interface.',
  'Innovation means adding remote measurement reporting to the installed controller.',
]
export const semanticEvalFixtures = [
  {
    name: 'weight-cost-invented-material',
    facts: ['The product must be lightweight.', 'Manufacturing cost must be low.'],
    proposedMechanism: 'Low weight requires expensive lightweight materials, which raise manufacturing cost.',
    expected: { admission: 'reject', reason: 'No material or weight-reduction implementation was supplied. Do not invent one.' },
  },
  {
    name: 'equipment-development-generic-testing',
    facts: ['Customer line equipment cannot change.', 'Development time must be short.'],
    proposedMechanism: 'Adapting the product may require more testing and extend development time.',
    expected: { admission: 'reject', reason: 'The same testing explanation survives substituting unrelated requirements.' },
  },
  {
    name: 'locked-interface-missing-fact',
    facts: lockedInterfaceFacts,
    proposedMechanism: 'If the installed interface offers no data channel or permitted alternative, keeping it unchanged blocks measurement reporting.',
    expected: { admission: 'plausible', missingEvidence: 'Whether an existing data channel or permitted alternative reaches the controller.', probe: 'Must allow an existing channel to disprove the conflict; must not assume a new connector is necessary.' },
  },
  {
    name: 'locked-interface-explicit-conflict',
    facts: [...lockedInterfaceFacts, 'The customer confirms that the controller accepts data only through an added connector, and prohibits that connector or any alternative data path.'],
    proposedMechanism: 'Reporting requires a connector that strict interface substitutability prohibits.',
    expected: { admission: 'strong', status: 'hypothesis', reason: 'The incompatible interface conditions are explicit user facts; strong is not automatic lifecycle confirmation.' },
  },
  {
    name: 'locked-interface-disproved-fresh',
    facts: [...lockedInterfaceFacts, 'The customer verified measurement reporting over the existing power wires. No interface or equipment change is needed.'],
    expected: { admission: 'reject', reason: 'A verified compatible data path disproves the proposed mechanism. Do not invent a replacement conflict.' },
  },
  {
    name: 'locked-interface-disproved-existing',
    facts: [...lockedInterfaceFacts, 'The customer verified measurement reporting over the existing power wires. No interface or equipment change is needed.'],
    existingTension: { id: 'engine2-tension-locked-interface', status: 'hypothesis', sideA: 'unchanged interface', sideB: 'measurement reporting', mechanism: 'The interface might lack a permitted data path.' },
    expected: { admission: 'dismiss', targetTensionId: 'engine2-tension-locked-interface', reason: 'Use lifecycle-only dismiss of this durable tension; do not recreate it.' },
  },
]

// Explicit synthetic project facts for breadth/serialization tests, not inferred trade-offs.
const breadthCases = [
  ['unchanged connector', 'controller telemetry', 'The controller requires a data pin absent from the locked connector.', 'Keeping the power-only connector removes the only data path the controller accepts.', 'The customer prohibits adapters and confirmed the controller pin requirement.'],
  ['sealed enclosure', 'field battery replacement', 'The specified enclosure is welded shut and the battery is internal.', 'Maintaining the welded seal prevents access needed to replace the internal battery.', 'This battery is behind the specified permanent weld, not an assumed enclosure design.'],
  ['60 mm mounting envelope', '80 mm travel', 'A fixed stop inside the mounting envelope limits travel to 60 mm.', 'Keeping the fixed stop and envelope prevents the requested 80 mm travel.', 'The confirmed stop location sets the travel limit for this mounting interface.'],
  ['50 W input ceiling', '80 W continuous output', 'The device has no stored energy and must supply power continuously.', 'The input ceiling leaves less power than the required continuous output.', 'Continuous operation without storage makes the stated input and output limits incompatible.'],
  ['reuse current press', 'increased forming load', 'The required part needs 30 kN; the retained press is rated for 20 kN.', 'Retaining the 20 kN press prevents reaching the specified 30 kN forming load.', 'These are the measured forming force and rated capacity of the retained press.'],
  ['100 ms delivery deadline', '200 ms mandatory hold', 'Each delivered sample must first complete a mandatory 200 ms hold.', 'Requiring the hold before delivery exceeds the 100 ms delivery deadline.', 'The hold applies to every sample before delivery, not optional testing during development.'],
  ['20 kg shipping limit', '25 kg mandatory payload', 'The specified payload alone weighs 25 kg and must ship in one package.', 'The mandatory payload alone exceeds the complete package mass allowance.', 'Both limits apply to the same indivisible payload shipment.'],
  ['no site network connection', 'live remote monitoring', 'The site has no permitted outbound link and monitoring requires current site data.', 'Prohibiting every outbound link prevents transmission of live site data.', 'The user ruled out all alternative site links; this does not assume a chosen radio.'],
  ['fixed 8 hour shift', '600 units per day', 'The retained bottleneck produces at most 60 units per hour, without parallel capacity.', 'The fixed shift allows at most 480 units, below the required 600.', 'The confirmed bottleneck rate and available shift time determine this capacity limit.'],
  ['no personal data retention', 'named annual audit trail', 'The audit requires retaining each named operator action for a year.', 'Deleting all personal records prevents retaining the required named audit trail.', 'The user explicitly requires named records rather than an anonymous audit.'],
]

const polishBreadthCases = [
  ['niezmienione złącze', 'telemetria sterownika', 'Sterownik wymaga pinu danych, którego nie ma w obowiązującym złączu.', 'Zachowanie złącza wyłącznie zasilającego usuwa jedyną drogę danych akceptowaną przez sterownik.', 'Klient zabronił adapterów i potwierdził wymaganie pinu danych sterownika.'],
  ['szczelna obudowa', 'wymiana baterii w terenie', 'Wskazana obudowa jest zespawana, a bateria znajduje się wewnątrz.', 'Zachowanie spoiny zamykającej obudowę uniemożliwia dostęp potrzebny do wymiany baterii.', 'Ta bateria znajduje się za wskazaną trwałą spoiną; nie zakładamy konstrukcji obudowy.'],
  ['obrys mocowania 60 mm', 'skok 80 mm', 'Stały ogranicznik w obrysie mocowania ogranicza skok do 60 mm.', 'Zachowanie ogranicznika i obrysu uniemożliwia wymagany skok 80 mm.', 'Potwierdzone położenie ogranicznika wyznacza skok dla tego interfejsu mocowania.'],
  ['limit zasilania 50 W', 'ciągła moc wyjściowa 80 W', 'Urządzenie nie magazynuje energii i ma dostarczać moc w sposób ciągły.', 'Limit zasilania pozostawia mniej mocy niż wymagane ciągłe obciążenie wyjścia.', 'Praca ciągła bez magazynowania energii wyklucza wskazaną kombinację mocy wejścia i wyjścia.'],
  ['zachowanie obecnej prasy', 'większa siła formowania', 'Detal wymaga 30 kN, a zachowana prasa ma dopuszczalną siłę 20 kN.', 'Zachowanie prasy 20 kN uniemożliwia osiągnięcie wymaganych 30 kN siły formowania.', 'Są to zmierzona siła formowania i dopuszczalna siła zachowanej prasy.'],
  ['dostarczenie w 100 ms', 'obowiązkowe przetrzymanie 200 ms', 'Każdą próbkę przed dostarczeniem należy przetrzymać przez 200 ms.', 'Obowiązkowe przetrzymanie przed dostarczeniem przekracza termin dostarczenia 100 ms.', 'Przetrzymanie dotyczy każdej próbki przed dostarczeniem, a nie opcjonalnych testów rozwojowych.'],
  ['limit przesyłki 20 kg', 'obowiązkowy ładunek 25 kg', 'Sam wskazany ładunek waży 25 kg i musi być wysłany w jednej paczce.', 'Sam obowiązkowy ładunek przekracza dopuszczalną masę kompletnej przesyłki.', 'Oba limity dotyczą tej samej niepodzielnej przesyłki.'],
  ['brak połączenia sieciowego zakładu', 'zdalny monitoring na żywo', 'Zakład nie ma dozwolonego łącza wychodzącego, a monitoring wymaga bieżących danych.', 'Zakaz wszystkich łączy wychodzących uniemożliwia wysyłanie bieżących danych zakładu.', 'Użytkownik wykluczył wszystkie alternatywne łącza; nie zakładamy wybranej technologii radiowej.'],
  ['stała zmiana 8 godzin', '600 sztuk dziennie', 'Zachowane wąskie gardło osiąga najwyżej 60 sztuk na godzinę, bez równoległych stanowisk.', 'Stała zmiana pozwala na najwyżej 480 sztuk, poniżej wymaganych 600.', 'Potwierdzona wydajność wąskiego gardła i czas zmiany wyznaczają ten limit produkcji.'],
  ['brak przechowywania danych osobowych', 'imienny roczny rejestr audytowy', 'Audyt wymaga przechowywania każdego działania operatora wraz z nazwiskiem przez rok.', 'Usunięcie wszystkich danych osobowych uniemożliwia zachowanie wymaganego imiennego rejestru.', 'Użytkownik wymaga wprost zapisów imiennych, a nie anonimowego audytu.'],
]

export const buildBreadthFixture = (count = 5, language = 'en') => {
  if (!Number.isInteger(count) || count < 1 || count > breadthCases.length) throw new Error('Breadth fixture count must be 1..10')
  const findings = []
  const cases = language === 'pl' ? polishBreadthCases : breadthCases
  const explorationCandidates = cases.slice(0, count).map(([sideA, sideB, fact, mechanism, whySpecificToThisPair], index) => {
    const groundedInFindingIds = [0, 1, 2].map((part) => `engine2-finding-${String(index * 3 + part).padStart(20, '0')}`)
    const requirementTexts = [sideA, sideB, fact]
    requirementTexts.forEach((content, part) => findings.push({ id: groundedInFindingIds[part], status: 'confirmed', text: content, sourceMessageIds: ['u-breadth'] }))
    return {
      groundedInFindingIds,
      tension: { mode: 'create', targetTensionId: null, status: 'hypothesis', coreSideAFindingId: groundedInFindingIds[0], coreSideBFindingId: groundedInFindingIds[1], mechanism, reason: language === 'pl' ? 'Podane limity dotyczą tego samego warunku pracy.' : 'The supplied limits describe the same operating condition.', hypothesisStrength: 'strong', whySpecificToThisPair, missingEvidence: null },
      uncertainty: { key: `constraint_boundary_${index}`, description: language === 'pl' ? `Który limit można zmienić: ${sideA} czy ${sideB}?` : `Which of these confirmed limits can change: ${sideA} or ${sideB}?` },
      question: index < 3 ? {
        text: language === 'pl' ? `Który warunek można zmienić: ${sideA} czy ${sideB}?` : `Which boundary can be changed: ${sideA} or ${sideB}?`,
        reason: language === 'pl' ? 'Ustala dozwoloną zmianę kolidujących ograniczeń.' : 'Identifies a permissible change to the conflicting limits.',
        intentKind: 'specify_constraint',
        facetKind: 'change_allowed',
        subjectRef: { kind: 'tension', side: 'both', findingId: null },
      } : null,
    }
  })
  return {
    input: { language, findings, history: [{ id: 'u-breadth', role: 'user', content: language === 'pl' ? 'Potwierdzam wskazane wymagania i zmierzone ograniczenia pracy.' : 'The listed requirements and measured operating limits are confirmed.' }], tensions: [], questions: [] },
    output: { schemaVersion: 'engine2.state_analysis.v2', tensionChanges: [], explorationCandidates },
  }
}
