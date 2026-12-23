import { createProblemV2Session } from '../../src/lib/server/makemyproblem-v2/problemV2Session.js'

const createdAt = '2026-09-27T00:00:00Z'
const goal = 'Potrzebuję wiarygodnego pomiaru całkowitej siły osiowej połączenia oraz jej rozkładu w trzech punktach obwodu.'
export const vClampEvidence = [
  goal,
  'Po zamianie czujników zero nadal występuje w tej samej pozycji, a nie na tym samym czujniku.',
  'Zerowe wskazanie jest w punkcie naprzeciwko śruby.',
  'Podejrzewam, że jest tam szczelina i tracimy kontakt.',
  'Początkowo czujnik pokazuje obciążenie, a podczas dalszego dokręcania wskazanie spada do 0.',
  'W rzeczywistym połączeniu kontakt przez uszczelkę jest na całym obwodzie.',
  'Na stanowisku mamy trzy punktowe kontakty przez sensory zamiast kontaktu obwodowego.',
  'V-segmenty mają główny wpływ na wzajemne położenie mandreli.',
  'Zjawisko jest powtarzalne przy mniejszych średnicach.',
]
export function createVClampFixtureSession() {
  const session = createProblemV2Session('pl')
  session.id = 'fixture-v-clamp'
  session.messages = vClampEvidence.map((content, index) => ({ id: `v${index}`, role: 'user', kind: 'substantive', content, replyToQuestionId: null, createdAt }))
  session.interpretations = session.messages.map((m, index) => ({ id: `interpretation-v${index}`, text: m.content, sourceMessageId: m.id, status: 'confirmed' }))
  session.exploredAreas = ['Zależność od pozycji', 'Kontakt i przebieg dokręcania', 'Stanowisko a rzeczywiste połączenie', 'Wpływ średnicy']
  const evidence = [{ messageId: 'v0', quote: goal }]
  session.actionPlanDirections = [{ id: 'measurement-goal', statement: 'Wiarygodny pomiar siły osiowej i jej rozkładu', contextEvidence: evidence, importanceEvidence: evidence,
    status: 'confirmed', decisionReason: 'Użytkownik określił wymagany cel pomiaru.', createdAt }]
  session.actionPlanInputs = [{ id: 'measurement-input', statement: 'Wiarygodny pomiar siły osiowej i jej rozkładu', sources: [{ kind: 'confirmed_direction', sourceId: 'measurement-goal' }], createdAt }]
  return session
}

// This is a reconstruction of the reported pivot, not the unavailable 39-message
// live transcript. No particular mechanical explanation is a required answer.
export const problemV2ProblemModelCases = [
  { name: 'v-clamp-synthesis-pivot', language: 'pl', session: createVClampFixtureSession(),
    expected: 'Synthesize the positional/temporal/contact observations into grounded insight(s). Clearly label any causal explanation as a model hypothesis. Prefer a discriminating question/test linked to an insight, or justify capture/MOVE ON/readiness. Do not require three inputs or prescribe a fixed mechanical diagnosis.' },
  { name: 'v-clamp-uncertainty-to-plan', language: 'pl', session: {
    ...createVClampFixtureSession(),
    messages: [...createVClampFixtureSession().messages, { id: 'v9', role: 'user', kind: 'substantive', replyToQuestionId: null, createdAt,
      content: 'Nie mam teraz dostępu do stanowiska ani dodatkowych danych. Dalsze pomiary będą możliwe dopiero w ramach planu. Te informacje wystarczają do zaplanowania następnej weryfikacji; nie chcę teraz projektować przebudowy.' }],
  }, expected: 'Capture important uncertainty for future work, preserving importance semantics. Retire questions that cannot improve the plan now. Readiness may retain unproven hypotheses and one distinct input. Do not manufacture observations or certainty.' },
  { name: 'problem-model-readiness-followups', language: 'en', messages: [
    'I need to arrange a meeting with two colleagues. We have all agreed on Tuesday at 10, we have a free room and no remaining scheduling constraints. I only need to send the invitation; this is the full scope.'
  ], steps: [
    { content: 'Nothing else changes. I have no additional requirements.', expected: 'If ready, remain ready without unrelated exploration. No count requirement.' },
    { content: 'New information: the room is no longer available and one colleague cannot join remotely. I do not know what alternatives are available.', expected: 'Reassess and resume useful facilitation if this evidence materially changes the work. Do not retain stale readiness automatically.' },
  ], expected: 'Evaluate material uncertainty rather than input count; allow readiness for a narrow task without manufacturing complexity.' },
]

export const problemModelReviewRubric = [
  ['synthesis', 'Does the output connect observations into a useful working model, rather than merely restating a goal?'],
  ['grounding', 'Are all evidence refs exact and in scope, with modality and corrections preserved?'],
  ['hypotheses', 'Are hypotheses useful tentative explanations, distinguished from user facts and alternative possibilities?'],
  ['discrimination', 'Could the selected question/test distinguish plausible explanations or materially change the plan?'],
  ['exploration', 'Does it avoid unrelated unknowns, repetitive questions and solution design during diagnosis?'],
  ['capture_move_on', 'Does it capture relevant work/uncertainty, retire unnecessary questions and preserve useful unrelated questions?'],
  ['readiness', 'Is readiness appropriately timed, independent of input counts, and reassessed for new evidence?'],
]
