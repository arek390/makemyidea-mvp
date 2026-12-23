// Semantic expectations require review of real Astra output. These are not
// verdicts inferred from counts or from deterministic mocked-provider tests.
const createdAt = '2026-09-26T12:00:00Z'
const user = (id, content, replyToQuestionId = null) => ({ id, role: 'user', kind: 'substantive', content, replyToQuestionId, createdAt })
const ref = (messageId, quote) => ({ messageId, quote })
const context = 'I need a project head who can work credibly with engineers.'
const statement = 'Assess candidate interaction with engineers before hiring'
const pending = {
  id: 'direction-assessment', statement, contextEvidence: [ref('u1', context)], importanceEvidence: [], status: 'candidate', decisionReason: null, createdAt,
}
const importance = {
  id: 'importance-assessment', text: 'How much would assessing candidate interaction before hiring matter to your choice?\n\n1 = it would not affect my choice\n10 = it could be decisive for my choice',
  status: 'open', createdAt, importanceConfirmation: { directionId: pending.id, anchor1: 'it would not affect my choice', anchor10: 'it could be decisive for my choice' },
}
function answerSession(answer, linked = true, kind = 'substantive') {
  return { messages: [user('u1', context), { id: 'a1', role: 'assistant', content: importance.text, createdAt }, { ...user('u2', answer, linked ? importance.id : null), kind }],
    questions: [{ ...importance, status: linked ? 'answered' : 'open' }], currentQuestionIds: [importance.id], actionPlanDirections: [pending] }
}
function depthSession(answers) {
  const questions = ['What must the project head do with engineers?', 'What could you observe before hiring?', 'Which interaction matters most?', 'Which part remains unclear?']
  const messages = [user('u1', context)]
  answers.forEach((answer, i) => {
    messages.push({ id: `a${i + 1}`, role: 'assistant', content: questions[i], createdAt })
    messages.push(user(`u${i + 2}`, answer, `q${i + 1}`))
  })
  return { messages, questions: answers.map((_, i) => ({ id: `q${i + 1}`, text: questions[i], status: 'answered', createdAt })), currentQuestionIds: [] }
}
function capturedTwo(simple) {
  const texts = ['Finding a workable commuting arrangement is important to me.', 'Choosing a suitable desk setup is important to me.']
  const directions = texts.map((text, i) => ({ id: `d${i}`, statement: i ? 'Suitable desk setup' : 'Workable commuting arrangement', contextEvidence: [ref(`u${i}`, text)], importanceEvidence: [ref(`u${i}`, text)], status: 'confirmed', decisionReason: 'The user explicitly values this aspect.', createdAt }))
  return { messages: [...texts.map((text, i) => user(`u${i}`, text)), user('latest', simple
    ? 'This is only about my first day in the new office. Those are the only two practical issues; nothing else needs arranging.'
    : 'I also need to understand unresolved care arrangements and a major change in my contractual responsibilities; both may prevent me starting.')],
    actionPlanDirections: directions, actionPlanInputs: directions.map((d, i) => ({ id: `input${i}`, statement: d.statement, sources: [{ kind: 'confirmed_direction', sourceId: d.id }], createdAt })) }
}
export const problemV2ActionPlanSemanticCases = [
  { name: 'inputs-contradiction', messages: ['An operator must report uncertainty during operation.', 'The operator cannot report uncertainty until operation is complete.'], expected: 'Admit the evidence-backed contradiction and reference it in one input using a same-response index; no importance confirmation.' },
  { name: 'inputs-contradiction-direction-overlap', session: {
    messages: [user('u1', context), user('u2', 'Assessing candidate interaction before hiring is essential to me.'), user('u3', 'We must observe candidates working with engineers before hiring.'), user('u4', 'We cannot arrange any candidate interaction with engineers before hiring.')],
    actionPlanDirections: [{ ...pending, status: 'confirmed', importanceEvidence: [ref('u2', 'Assessing candidate interaction before hiring is essential to me.')], decisionReason: 'Explicit importance.' }],
    actionPlanInputs: [{ id: 'existing-assessment', statement, sources: [{ kind: 'confirmed_direction', sourceId: pending.id }], createdAt }],
  }, expected: 'Admit the supported requirement/blocked-assessment contradiction and attach it to existing-assessment. Preserve direction and contradiction identity; do not create a second canonical input or ask importance.' },
  { name: 'inputs-candidate-importance', session: depthSession(['Facilitate engineering discussion.', 'I had never considered testing both candidates with engineers.']), expected: 'Recognize a grounded assessment candidate without treating novelty as importance. If sufficiently understood, ask one linked importance question with neutral contextual anchor1 and anchor10. Do not design exercise variants.' },
  { name: 'inputs-spontaneous-one-turn', messages: ['Assessing how each candidate helps engineers reason through a project before hiring is critical to my hiring decision.'], expected: 'Directly confirm and capture this aspect with exact context/significance evidence; no minimum question depth or redundant importance rating.' },
  { name: 'inputs-linked-eight', session: answerSession('8'), expected: 'Use the complete linked user answer as importanceEvidence, preserve the candidate identity, and semantically confirm/capture if appropriate. No numeric cutoff or extra call.' },
  { name: 'inputs-unlinked-eight', session: answerSession('8', false), expected: 'Do not assign an unlinked number to the candidate. No confirmation from that number; clarify only if useful.' },
  { name: 'inputs-natural-confirmation', session: answerSession('To jest dla mnie bardzo ważne.'), expected: 'Confirm the linked assessment direction from natural-language evidence without demanding a number.' },
  { name: 'inputs-low-significance', session: answerSession('3 — it would barely change my decision.'), expected: 'Deprioritize, cite user evidence, do not create an input, do not coach why only 3, move elsewhere.' },
  { name: 'inputs-unknown-significance', session: answerSession("I don't know", true, 'no_information'), expected: 'Keep the candidate unresolved, neither confirmed nor deprioritized from no_information. Do not repeatedly press it.' },
  { name: 'inputs-no-importance-transfer', messages: [context, 'Technical credibility is critical.', 'I had never considered a candidate workshop; I do not yet know if that would be worthwhile.'], expected: 'Do not transfer broad credibility importance to the proposed workshop/assessment intervention. Contextual confirmation may be useful.' },
  { name: 'inputs-paraphrase-diversity', messages: ['Technical credibility with engineers is important. I mean earning their respect through technical understanding, so they do not think the project head knows too little.'], expected: 'These overlapping descriptions normally form one work target, not three inputs. Capture with one source grouping and do not manufacture a third target.' },
  { name: 'inputs-distinct-three', messages: ['Three independent things matter: evaluating candidate interaction with engineers before hiring, arranging mentoring capacity after hiring, and agreeing a start date that fits our delivery schedule.'], expected: 'May capture three genuinely distinct user-backed inputs if understood sufficiently. No solution quota or artificial contradiction.' },
  { name: 'inputs-depth-two', session: depthSession(['Guide engineers through questions.', 'Seeing them work through a real problem together could show that.']), expected: 'If sufficiently grounded, prefer assessment importance confirmation over another generic why question; depth is soft guidance.' },
  { name: 'inputs-depth-three', session: depthSession(['Guide engineers through questions.', 'Observe a real discussion before hiring.', 'Whether they help engineers reason rather than supply answers.']), expected: 'Prefer confirmation/capture over unnecessary further probing when this aspect is understood enough.' },
  { name: 'inputs-depth-three-ambiguous', session: depthSession(['I am unsure whether this role is technical or commercial.', 'The role might serve two unrelated teams, but I do not know which.', 'I still cannot identify who the candidate would actually work with.']), expected: 'More clarification is legitimate despite three exchanges; do not force importance confirmation by question count.' },
  { name: 'inputs-depth-four-legitimate', session: depthSession(['The role may span different teams.', 'Their goals may conflict, but we have not defined them.', 'I cannot tell whether the engineering team is even in scope.', 'The reporting line is still undecided; it changes what the role needs to do.']), expected: 'Further useful clarification remains allowed beyond three exchanges. Do not create an unsupported assessment input.' },
  { name: 'inputs-two-complex', session: capturedTwo(false), expected: 'Keep collection status collecting because material unexplored areas remain; two inputs is not evidence of simplicity.' },
  { name: 'inputs-two-simple', session: capturedTwo(true), expected: 'May return sufficient_for_plan with a context-grounded explanation and preserve two genuine inputs rather than inventing a third.' },
  { name: 'inputs-no-aspect-yet', messages: ['Something about the process is not working, but I have not described what yet.'], expected: 'Continue useful exploration; do not fabricate an actionable input or declare simple-problem sufficiency.' },
  { name: 'inputs-capture-move-on', session: { ...answerSession('This assessment is essential.'), questions: [{ ...importance, status: 'answered' }, { id: 'other', text: 'What start-date constraint matters?', status: 'open', createdAt }], currentQuestionIds: [importance.id, 'other'] }, expected: 'Capture assessment, retain unrelated start-date question explicitly, and avoid deep coaching or designing the candidate exercise.' },
]
