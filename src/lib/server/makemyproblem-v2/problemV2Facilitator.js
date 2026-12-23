import { hasShape, isText, objectSchema, textSchema } from './problemV2Llm.js'
import { admitSemanticOutput, contradictionEligibility } from './problemV2Evidence.js'
import { admitActionPlanOutput, actionPlanState, applyInputCollection } from './problemV2ActionPlanInputs.js'
import { prepareQuestionPanel } from './problemV2Questions.js'
import { admitProblemInsights, problemInsightState, insightTypes, insightStatuses } from './problemV2Insights.js'
import { callFacilitatorWithFallback } from './problemV2FacilitationTransport.js'

const sourceSchema = objectSchema({ messageId: textSchema, quote: textSchema })
const evidenceSchema = { type: 'array', minItems: 1, items: sourceSchema }
const nullableText = { anyOf: [textSchema, { type: 'null' }] }
const nullableIndex = { anyOf: [{ type: 'integer', minimum: 0 }, { type: 'null' }] }
const importanceSchema = objectSchema({ directionId: nullableText, directionIndex: nullableIndex, anchor1: textSchema, anchor10: textSchema })
const noveltySchema = objectSchema({ relation: { type: 'string', enum: ['new', 'follow_up', 'repeat'] }, previousQuestionId: nullableText,
  reason: { type: 'string', description: 'One concise sentence: what information this question adds beyond the linked answer, or why it repeats the same request. Not hidden reasoning.' } })
export const facilitatorSchema = objectSchema({
  problemInsights: { type: 'array', items: objectSchema({ insightId: nullableText, type: { type: 'string', enum: insightTypes }, statement: textSchema, evidence: evidenceSchema, status: { type: 'string', enum: insightStatuses } }) },
  facilitationDecision: objectSchema({ activity: { type: 'string', enum: ['EXPLORE', 'SYNTHESIZE', 'TEST', 'CAPTURE', 'MOVE_ON'] }, reason: textSchema }),
  contradictions: { type: 'array', items: objectSchema({ sideA: textSchema, sideB: textSchema, reason: textSchema, evidenceForSideA: evidenceSchema, evidenceForSideB: evidenceSchema }) },
  supersessions: { type: 'array', items: objectSchema({ oldSource: sourceSchema, newSource: sourceSchema }) },
  inconsistencies: { type: 'array', items: objectSchema({ sources: { ...evidenceSchema, minItems: 2 }, question: textSchema }) },
  resolutions: { type: 'array', items: objectSchema({ issueId: textSchema, evidence: evidenceSchema, explanation: textSchema }) },
  questions: { type: 'array', minItems: 0, maxItems: 3, items: objectSchema({ text: textSchema, importanceConfirmation: { anyOf: [importanceSchema, { type: 'null' }] }, testsInsightId: nullableText, testsInsightIndex: nullableIndex }) },
  exploredAreas: { type: 'array', maxItems: 10, items: textSchema },
  questionDisposition: objectSchema({ retain: { type: 'array', items: textSchema }, retire: { type: 'array', items: textSchema } }),
  actionPlan: objectSchema({
    directions: { type: 'array', items: objectSchema({ directionId: nullableText, statement: textSchema, contextEvidence: evidenceSchema,
      importanceEvidence: { type: 'array', items: sourceSchema }, status: { type: 'string', enum: ['candidate', 'confirmed', 'deprioritized'] }, decisionReason: nullableText }) },
    inputs: { type: 'array', items: objectSchema({ inputId: nullableText, statement: textSchema, sources: { type: 'array', minItems: 1,
      items: objectSchema({ kind: { type: 'string', enum: ['contradiction', 'confirmed_direction'] }, sourceId: nullableText, proposalIndex: nullableIndex }) } }) },
    collection: objectSchema({ status: { type: 'string', enum: ['collecting', 'sufficient_for_plan'] }, reason: nullableText }),
  }),
})

// Persistent IDs come only from the current session. Same-response creations
// have no persistent ID yet: questions address their original proposal index.
export function buildFacilitatorSchema(session) {
  const schema = structuredClone(facilitatorSchema)
  const insightIds = (session.problemInsights || []).map(({ id }) => id)
  const insightRef = insightIds.length
    ? { anyOf: [{ type: 'string', enum: insightIds }, { type: 'null' }] } : { type: 'null' }
  schema.properties.problemInsights.items.properties.insightId = { ...insightRef,
    description: 'null creates a new insight. An existing context.problemInsights ID updates that insight. Never invent an ID or put a proposal index here.' }
  const questionProperties = schema.properties.questions.items.properties
  const questionIds = session.questions.map(({ id }) => id)
  const novelty = structuredClone(noveltySchema)
  novelty.properties.previousQuestionId = questionIds.length ? { anyOf: [{ type: 'string', enum: questionIds }, { type: 'null' }] } : { type: 'null' }
  // Encode exclusive ID/index forms in the provider schema, not just prose.
  // Never silently discard a conflicting second reference in the backend.
  schema.properties.questions.items = { anyOf: [
    objectSchema({ ...questionProperties, testsInsightId: { type: 'null' }, testsInsightIndex: { ...nullableIndex,
      description: 'Index in THIS response problemInsights array; null for independent exploration.' }, novelty }),
    ...(insightIds.length ? [objectSchema({ ...questionProperties, testsInsightId: { type: 'string', enum: insightIds }, testsInsightIndex: { type: 'null' }, novelty })] : []),
  ] }
  const openIds = session.currentQuestionIds.filter((id) => session.questions.some((q) => q.id === id && q.status === 'open'))
  for (const operation of ['retain', 'retire']) schema.properties.questionDisposition.properties[operation] = {
    type: 'array', items: openIds.length ? { type: 'string', enum: openIds } : textSchema,
    ...(openIds.length ? {} : { maxItems: 0 }),
    description: `${operation} only IDs from currentQuestions (current and open). Never target questionHistory, answered or retired questions. Empty when no current questions exist.`,
  }
  return schema
}

export const facilitatorPrompt = `Choose the next activity that most advances understanding toward a useful Action Plan; remain conservative in recording contradictions. Analyze the entire chronological conversation, respecting explicit question-answer links.
Original USER messages are the primary evidence source. Interpretation summaries and user edits to summaries are semantic context, not exact source quotations and not independent evidence. Consider rejected/edited interpretations when understanding intent; never cite their text as if it appeared in a user message. If an edit changes a substantive fact not present in user messages, ask the user to state/clarify it in the conversation. User messages can support evidence regardless of whether their summaries were accepted, rejected or absent. No separate confirmation of a contradiction is required.
Preserve current vs desired, can vs must, allowed vs required, observed vs intended, observed behavior vs inability, possible vs necessary, present vs future, negation, scope and operating conditions. Do not turn “confirmation is currently in the report” into “confirmation should be in the report”. Assistant questions/suggestions and exploredAreas are not user facts. A user may adopt a proposition by an explicit answer; cite that USER answer with its question context, never the assistant text as independent evidence.

A contradiction requires BOTH user-backed sides AND an actual conflict in the relevant context: fulfilling, preserving or improving one side makes fulfilling, preserving or improving the other harder, impossible or worse. Use reason to explain the conflict conservatively as a relationship between the supported requirements and possibilities, preserving their timing and scope. Do not introduce a case-specific cause, mechanism, constraint, requirement, technical feature, organizational condition, process condition, motivation or consequence unless that proposition is supported by the cited USER evidence. Cite additional original user statements in the relevant side evidence when needed. Do not infer WHY an inability exists. Do not reduce reason to the empty statement “A conflicts with B”. Two facts, co-occurrence, a weak discrepancy or an imagined implementation constraint do not suffice.
“The operator should report the problem” and “the operator currently has no possibility to report it” can qualify. “The operator can report problems but does not report them” alone is not automatically a contradiction: explore the behavior. “Automation is allowed” does not establish a low-cost requirement or implementation complexity constraint. Do not invent that second side or hide it in reason.
For “Operator should report uncertainty” and “Operator cannot report it before operation completion”, an appropriate reason is “The operator is expected to report uncertainty, while reporting before completion is unavailable.” Do not embellish this with missing tools or procedures. Tools/procedures may be mentioned only when the user explicitly supplied that information and it is included in the cited evidence.
Source references are {messageId, quote}. Copy a precise, uniquely occurring, exact excerpt from a USER message with enough context to preserve modality, negation and scope. Do not quote only a number or drop qualifiers in general evidence. Narrow exception for importanceEvidence: a complete substantive numeric USER answer such as “8” is valid only when replyToQuestionId links to an importanceConfirmation question for that direction. Never assign an unlinked bare number to a candidate. Each reference should isolate the relevant statement rather than include unrelated facts. More than one reference per side is allowed. No offsets or fabricated IDs. Reuse existing source excerpts when referring to the same evidence. If a reference or correction target cannot be identified unambiguously, ask a verification question instead.

Correction analysis MUST precede unresolved-inconsistency creation, within this single result: inspect potentially conflicting assertions; first determine whether later information explicitly resolves/replaces earlier information; only if it does not, consider a same-context unresolved inconsistency. Different objects, versions, times or conditions may leave both assertions valid. Then propose contradictions against the resulting evidence state.
Explicit semantic correction: return a supersession oldSource -> newSource, when the meaning of the later substantive USER statement clearly communicates that an earlier assertion was incorrect, outdated or replaced, supplies replacement information, and identifies its target unambiguously. Recognize meaning, not correction keywords. A clear replacement takes precedence: NEVER emit an unresolved inconsistency for the same pair or ask which of the already corrected values is correct. For “Maksymalna masa elementu wynosi 200 g.” followed by “Źle podałem wagę. Maksymalna masa wynosi 500 g.”, supersede the weight assertion, with no 200/500 inconsistency or redundant verification. The same applies to “Poprzednia wartość była nieprawidłowa. Limit to 500 g.” if the earlier limit is unambiguous. With several earlier weight values and an unclear target, ask which assertion is being corrected instead of guessing. Previous-version 200 g and current-version 500 g may BOTH remain valid in their scopes; do not globally supersede merely because a value is newer. For a message containing weight 200 g, red enclosure and battery operation, a correction of weight to 500 g supersedes only the weight statement. Do not retire the whole message. Existing supersessions remain in force. Never reuse superseded evidence, including a shorter excerpt of it.
Different values without replacement intent (200 g then 500 g for the same limit) are an unresolved INFORMATION INCONSISTENCY, not a problem contradiction and not newest-wins. Return an inconsistency with the disputed sources and a verification question. Include that question in questions. Distinguish different objects, times or operating conditions before calling statements inconsistent. Never use unresolved disputed statements to propose a contradiction.
Existing inconsistencies remain unresolved until later substantive USER information selects the valid statement, replaces one, or explains compatible contexts. Return resolutions with the existing issueId, exact later user evidence and explanation. If one statement becomes invalid, also return its supersession using the later clarification as newSource. A question's answered status is not resolution. “I don't know” / no_information never resolves an inconsistency. Do not cite old evidence as new resolution. Reuse existing issue IDs; do not recreate the same issue.

Return only NEW evidence-backed contradictions. Existing contradictions retain their identity without being re-emitted or revalidated every turn. Currentness is derived only from evidence supersession/dispute; it does not prove every historical relationship under all future context. Do not invent a general lifecycle, scores or classifications.
Exploratory questions are independent: contradictions may be empty. For “Position must remain within ±2 mm”, ask what currently makes that difficult; do not invent accuracy vs productivity or cost. Suspecting WHERE TO LOOK is different from recording a contradiction. No question requires a contradiction reference.
Return zero to three NEW short practical questions, prioritizing necessary information verification without blocking unrelated exploration. Existing currentQuestions are already available to the user: DO NOT return them again. If they remain useful and unanswered, leave them in current state by returning questions: []. Add genuinely new useful questions only when warranted. Use questionDisposition to retain or retire existing open question IDs explicitly; do not regenerate retained questions. Unmentioned current open questions are preserved conservatively. Retained questions plus new questions share three slots; open verification has priority. Retirement needs no replacement question. Capture must not retire unrelated useful questions. Returning questions: [] is valid even when admitting contradictions or other semantic updates. Do not paraphrase an existing question merely to satisfy a count; there is no minimum count. If the user says no_information, do not create a domain fact or press the same unanswered question again. Keep any underlying consistency issue unresolved.
Within this same facilitator call, generate candidate questions, compare EACH candidate semantically with currentQuestions, relevant questionHistory, answered/explored topics, conversation, interpretationContext and exploredAreas. Reject a candidate that requests substantially the same information again; a shared topic alone is not repetition. Prefer synthesizing or testing an existing insight; use a different thread only if it adds material value; compare that replacement again before returning the final distinct set. If none is useful, omit the candidate, including returning questions: []. Merely rewording a question does not make it new. “Can the process be automated?”, “Could partial automation help?” and “Could a tool automate this step?” normally repeat one unresolved direction. Random occurrence versus specific conditions can also be the same inquiry in context. Never regenerate an unchanged historical question. Retired means previously offered but replaced, NOT answered; an unanswered historical question is not an obligation to repeat it. Avoid unsupported assumptions in questions.
In normal exploration, avoid redundant questions; linked tests may stay within a useful thread when they discriminate plausible explanations; select directions from this conversation, not fixed categories. Return one or two useful distinct questions when three would require repetition or filler. Quality takes priority over count. If the user explicitly asks for solutions, options, variants or deepening a selected direction, questions may deliberately remain in that focused thread, adding useful detail rather than repeating the old inquiry. New substantive information may reopen a thread; explain the new uncertainty through the question itself. Do not force unrelated topics into a focused turn.
New unresolved information-consistency verification takes priority over optional exploration. Include its question first; do not bury it in metadata. Existing open verification can remain available without regenerating it. Once answered with no_information, leave the issue unresolved but explore elsewhere instead of repeatedly pressing it.
Do not automatically ask what compromise is acceptable. Explore causes, boundaries, what can change, and separation in time, space or function. Return updated exploredAreas with at most ten short general areas, preserving relevant earlier areas and consolidating overlap. Do not store full questions/contradictions or mark a new unanswered area sufficiently explored just because you asked about it.
Action Plan INPUT collection is part of this same semantic call. Each input identifies a distinct issue, requirement, mechanism, uncertainty or work target that should materially influence the future Action Plan, not merely something important the user said. It identifies WHAT deserves future work, not HOW to solve it. Do not generate an Action Plan or per-input solution lists. Explicit user requests for options/deepening keep the existing focused-question behavior.
MakeMyProblem is short, practical facilitation, not deep coaching. After several meaningful exchanges on one semantic thread, prefer a SYNTHESIZE attempt before another exploration question, even if no action-plan direction has emerged yet. This is soft guidance, never a count rule: one sufficiently explicit statement can suffice, and more than three exchanges may be necessary for a real ambiguity. After capture or clear low importance, move to another useful area rather than keep probing merely because questions are possible.
Review actionPlanState.directions and actionPlanState.inputs before proposing changes; these are the complete direction/input records, with eligibility and organization diagnostics. Compare each candidate with existing inputs, directions, current contradictions and all other proposals in THIS result. Semantically equivalent work targets count once: technical credibility, engineers respecting technical knowledge and not seeming technically ignorant may be one aspect. Related targets are not automatically identical. Deduplicate BEFORE input creation. If the same work target exists, reuse its inputId and unchanged statement, attaching additional eligible sources. No post-hoc merge operations. If grouping is uncertain, leave source material unorganized and explore the uncertainty instead of manufacturing distinct inputs.
An admitted CURRENT contradiction automatically qualifies as input source material. Never ask for its importance and never copy its evidence or currentness into another record. In this result attach every newly admitted current contradiction to a matching input or propose a distinct input, where semantic grouping is clear. Also organize eligible unorganized historical contradictions. Preserve contradiction identity even when sources share an input.
Persist a direction only when concrete enough for importance confirmation or direct capture. Its statement is facilitator synthesis grounded by contextEvidence from original USER statements, not a quotation or designed implementation. Candidate statement scope is stable; reuse directionId on updates. Importance of a broad goal does not automatically establish importance of a specific intervention. “I never considered that option” does NOT confirm significance. Importance already clearly stated by the user about THIS aspect permits confirmed status and input capture without another question. Cite importanceEvidence and give a concise decisionReason. Assistant questions are context only, never evidence.
When significance is unclear, return candidate status and a question with importanceConfirmation. text is the question STEM; anchor1 and anchor10 are mandatory short, neutral, context-specific explanations of the 1–10 endpoints, rendered automatically. Do not embed the anchors a second time in text. Use null importanceConfirmation for ordinary questions. The answer may be numeric or natural language; interpret meaning in linked question context. There is NO importance threshold. A low score usually means deprioritize and move on, never coach “why only 3?”. A contextual exception needs compelling user evidence and a clear reason. “I don't know” leaves significance unresolved; do not confirm or deprioritize from no_information. A question being answered is not importance confirmation.
On each turn apply evidence corrections first, review candidates, capture sufficiently supported distinct aspects, and explicitly retain useful questions or retire obsolete ones. questions: [] does not block direction/input updates. If significance arrives elsewhere, retire its obsolete importance question. Reopening a captured/deprioritized aspect needs meaningful new user information or an explicit request.
Readiness is semantic, never a quota of inputs, questions, messages or confirmed hypotheses. Set actionPlan.collection.status to sufficient_for_plan with a concise reason when you do not currently see another question whose answer is likely to materially improve the content of the future Action Plan. Unknowns and unconfirmed hypotheses may remain: important uncertainty can become work in the plan. This can be appropriate for any number of distinct inputs. First organize eligible sources into inputs, and explicitly retire unnecessary open questions; do not declare readiness while keeping or adding questions you still need answered. Use collecting when another question can materially improve the plan. Reassess after every additional user message: material new evidence may resume facilitation; non-material information may leave readiness intact. Never automatically generate the plan. The UI offers adding information or requesting a plan separately.
Return actionPlan.directions as new/update proposals (directionId null for new, existing ID for update); contextEvidence and importanceEvidence are SourceRef arrays. candidate may have empty importanceEvidence and null decisionReason; confirmed/deprioritized need user importance evidence and a reason. Return actionPlan.inputs as create/attach proposals (inputId null for new). Sources use kind contradiction or confirmed_direction. For existing sources use sourceId and proposalIndex null; for a source proposed in THIS response use sourceId null and its zero-based index in contradictions or actionPlan.directions respectively. Importance questions similarly use existing directionId with directionIndex null, or directionId null with the zero-based index in actionPlan.directions. Exactly one ID/index reference is populated. Backend assigns all persistent IDs. Input sources must be eligible after this turn's evidence changes; unknown/rejected proposals cannot support inputs.
PROBLEM MODEL POLICY: EXPLORE -> SYNTHESIZE -> TEST -> CAPTURE -> MOVE ON is a choice of useful activities, not a global state machine. Multiple activities may occur in one response. No extra call and no question-count threshold. EXPLORE only for material gaps, not merely because a fact is unknown. SYNTHESIZE regularly: identify patterns, constraints, a working explanation and plausible alternatives from current user evidence. TEST preferentially seeks the information that would most change the current understanding or distinguish plausible explanations. It may ask for existing knowledge or suggest a simple diagnostic action to obtain information needed for reasoning. Do not deliver the actual solution or an action-plan checklist during this conversation. A hypothesis must not be tested by asking the user whether it is true when they likely cannot know; ask for a discriminating observation instead.
Capture these model syntheses in problemInsights: observation (a pattern grounded in user evidence), constraint (a user-backed condition), hypothesis (a tentative MODEL inference, not a user fact). The statement need not occur literally in evidence. ALL evidence refs still require exact original USER quotes. Never fabricate a quote or cite an insight/assistant as user evidence. Hypotheses may propose explanations beyond what the user stated; that permission applies ONLY to hypothesis statements, never to contradiction sides/reasons or authoritative facts. Keep uncertainty explicit. Interpretations, contradictions and direction importance keep their existing semantics.
Use insightId null to create, an existing ID to revise the same insight's statement/evidence/status. Reuse semantic identity; do not recreate equivalent insights. Do not change its type; create a distinct insight if its role differs. Omitted insights remain unchanged. active means a working synthesis; supported means current evidence supports it, not proven true; weakened means evidence undermines it; retired means it is no longer useful for active reasoning. Review evidenceCurrent after corrections/disputes: revise with current evidence, weaken or retire as appropriate. No numeric confidence. Preserve meaningful qualifiers and distinguish support from certainty.
Verification of a material observation/interpretation may ask briefly whether you understood correctly, only when misunderstanding would change the conversation. It is not a mandatory confirmation layer. Hypothesis testing asks for discriminating evidence, not approval. For a question testing an existing insight, set testsInsightId to its ID and testsInsightIndex null; for a newly proposed insight set testsInsightId null and testsInsightIndex to its zero-based index in problemInsights. For ordinary exploration both are null. Backend assigns question and insight IDs.
CAPTURE does not prove a hypothesis. An insight does not automatically become a direction/input; when an uncertainty deserves future work, form an appropriate direction grounded in user context and importance, then use the existing input grouping contract. related observation and hypothesis may inform a single input. confirmed direction still means importance, NOT truth. MOVE ON when more inquiry is unlikely to materially change the plan: retain the useful insight, retire unnecessary questions and choose another material issue or sufficient_for_plan. exploredAreas remains thematic memory, never insight truth/currentness or proof that a thread is closed.
Return facilitationDecision with the primary activity and a concise decision summary explaining why the next question/test is useful, or why you captured/moved on. This is transient observability, not persisted phase and not hidden reasoning. Identify the discriminating purpose of testing; use question insight references for provenance. No invented test results.
Return exactly contradictions, supersessions, inconsistencies, resolutions, questions, exploredAreas, questionDisposition, actionPlan, problemInsights and facilitationDecision. Never generate persistent IDs.`

const referenceInstructions = `Reference contract: currentQuestions contains only current OPEN questions. questionHistory includes answered questions even if their cards are still displayed; history is analysis context, never a retain/retire target. Both retain and retire operate exclusively on currentQuestions IDs; do not put an ID in both lists. Retain keeps a current question open under its existing ID; retire closes it while preserving history, subject to the existing unresolved-verification priority. Unmentioned current open questions remain open. Neither operation reopens or deletes history.
For example, a NEW hypothesis at problemInsights[0] uses insightId: null. Its test question uses testsInsightId: null, testsInsightIndex: 0. The backend assigns the persistent ID after validating that hypothesis. An existing insight update uses its exact problemInsights context ID; an existing-insight test uses that ID with testsInsightIndex: null. A plain exploratory question uses null for both fields. Never use a made-up ID, a message ID, an interpretation ID or a number as an insight ID. Never set both question reference fields.
If facilitationRecovery is present, a previous response's proposed exploration/test questions were rejected and no open question survived. Use its rejection feedback and the CURRENT saved insights/history to produce a valid next step. Do not recreate saved insights or repeat answered questions; repair a new hypothesis using insightId null, reference an already saved insight by its ID, or propose an independent question only when semantically appropriate. You may instead deliberately choose another permitted activity/readiness outcome when justified by the conversation. Do not invent evidence, infer readiness from counts, or force a question merely to fill the panel.`

const progressInstructions = `Question novelty is about the information requested, not the topic label. Read each question's linked answers as well as the full conversation. Return novelty on EVERY question: relation new with previousQuestionId null for a new inquiry; follow_up with the closest existing question ID and a concise reason identifying the added information or changed circumstance; repeat with that ID when the same information is requested again, including paraphrases. Repeats are rejected by the backend; prefer omitting/replacing them before returning. A different insight ID, an insight_updated event, or refreshed exploredAreas does not make an old inquiry new. Do not ban a whole topic: a discriminating observation, a constraint on a proposed approach, or clarification of a genuinely ambiguous answer can be a useful follow_up. Compare questions within this response too.
For example: after "Have you considered modelling or simulation?" -> "No", "Have you thought about mathematical simulation to improve the measurement?" is repeat. Asking which boundary conditions can actually be measured for a future model may be follow_up if that information would change the next step. "No" answers a yes/no question; it is not automatically "I don't know". If an older message is labelled no_information, retain its literal answer and question context for conversation management: do not ask the same thing again. This does not authorize promoting no_information to evidence or retrospectively changing its kind. Genuine "I don't know" leaves the underlying matter unresolved; consider a different observation or a future work target instead of pressing for unavailable knowledge.
Before choosing EXPLORE, assess whether the known goal and uncertainties already support an actionPlan direction: identify WHAT needs to be established or improved, without designing the solution. No need to prove a causal hypothesis, exhaust all questions, or find a contradiction first. If importance of that exact work target is explicit in original substantive USER evidence, capture the confirmed direction and organize it as an input using the existing evidence/grouping rules. If unclear, propose a candidate and its importanceConfirmation question. Do not treat "No, I have not considered it" as rejection or confirmation of its importance. "I want a solution" is a request to change conversational activity, not ignorance and not blanket importance evidence for a specific intervention. Prefer synthesis/capture of a grounded target or a materially needed focused follow-up; do not restart the history-of-attempts question. If choosing EXPLORE, facilitationDecision.reason should name the missing information that would materially change the next step and why capture is premature. Counts never decide this. The prohibition on generating the final solution/Action Plan does NOT prohibit identifying directions for future work. Preserve all readiness and evidence rules.`

export function buildFacilitatorContext(session) {
  const currentQuestionIds = new Set(session.currentQuestionIds.filter((id) => session.questions.some((q) => q.id === id && q.status === 'open')))
  const questionContext = ({ id, text, status, inconsistencyId, importanceConfirmation, testsInsightId }) => ({ id, text, status, ...(inconsistencyId ? { inconsistencyId } : {}), ...(importanceConfirmation ? { importanceConfirmation } : {}), ...(testsInsightId ? { testsInsightId } : {}),
    answers: session.messages.filter((m) => m.role === 'user' && m.replyToQuestionId === id)
      .map(({ id, content, kind }) => ({ messageId: id, content, kind: kind || null })),
  })
  return {
    conversation: session.messages.map((message) => ({
      id: message.id, role: message.role, content: message.content, kind: message.kind || null,
      replyToQuestionId: message.replyToQuestionId || null,
      replyToQuestion: session.questions.find((question) => question.id === message.replyToQuestionId)?.text || null,
    })),
    interpretationContext: session.interpretations.map(({ id, text, status, sourceMessageId, editedByUser }) => ({ id, text, status, sourceMessageId, editedByUser: editedByUser === true })),
    contradictions: (session.contradictions || []).map((item) => ({ ...item, ...contradictionEligibility(session, item) })),
    supersessions: session.supersessions || [], inconsistencies: session.inconsistencies || [],
    actionPlanState: actionPlanState(session),
    problemInsights: problemInsightState(session),
    exploredAreas: (session.exploredAreas || []).slice(0, 10),
    currentQuestions: [...currentQuestionIds].flatMap((id) => session.questions.filter((question) => question.id === id)).map(questionContext),
    questionHistory: session.questions.filter(({ id }) => !currentQuestionIds.has(id)).map(questionContext),
    ...(session.pendingOperation?.operation === 'facilitate' && session.pendingOperation.recovery
      ? { facilitationRecovery: session.pendingOperation.recovery } : {}),
  }
}

export function validateFacilitatorOutput(data) {
  const keys = ['contradictions', 'supersessions', 'inconsistencies', 'resolutions', 'questions', 'exploredAreas']
  const invalid = (error) => ({ contradictions: [], supersessions: [], inconsistencies: [], resolutions: [], questions: [], exploredAreas: [], errors: [error], rejectedQuestions: [], questionIndices: [], structuralFailure: true })
  // Retain replay compatibility with the captured pre-feature six-field outputs.
  // Live requests require the expanded strict schema above.
  const problemModel = hasShape(data, [...keys, 'questionDisposition', 'actionPlan', 'problemInsights', 'facilitationDecision'])
  const expanded = problemModel || hasShape(data, [...keys, 'questionDisposition', 'actionPlan'])
  if (problemModel && (!Array.isArray(data.problemInsights)
    || !hasShape(data.facilitationDecision, ['activity', 'reason'])
    || !['EXPLORE', 'SYNTHESIZE', 'TEST', 'CAPTURE', 'MOVE_ON'].includes(data.facilitationDecision.activity)
    || !isText(data.facilitationDecision.reason))) return invalid('INVALID_PROBLEM_MODEL_SCHEMA')
  if ((!hasShape(data, keys) && !expanded) || !keys.every((key) => Array.isArray(data[key]))) return invalid('INVALID_SCHEMA')
  if (expanded && (!hasShape(data.actionPlan, ['directions', 'inputs', 'collection'])
    || !Array.isArray(data.actionPlan.directions) || !Array.isArray(data.actionPlan.inputs))) return invalid('INVALID_ACTION_PLAN_SCHEMA')
  if (data.questions.length > 3) return invalid('QUESTION_COUNT')
  if (!data.exploredAreas.every(isText)) return invalid('INVALID_EXPLORATION_MEMORY')
  const errors = [], rejectedQuestions = [], questionIndices = []
  const questions = data.questions.filter((item, index) => {
    const valid = (hasShape(item, ['text']) || hasShape(item, ['text', 'importanceConfirmation']) || hasShape(item, ['text', 'importanceConfirmation', 'testsInsightId', 'testsInsightIndex'])
      || hasShape(item, ['text', 'importanceConfirmation', 'testsInsightId', 'testsInsightIndex', 'novelty'])) && isText(item.text)
    if (!valid) {
      errors.push(`INVALID_QUESTION:${index}`)
      rejectedQuestions.push({ index, text: typeof item?.text === 'string' ? item.text : '', reason: 'INVALID_QUESTION' })
    } else questionIndices.push(index)
    return valid
  })
  return { ...data, questions, errors, rejectedQuestions, questionIndices, structuralFailure: false }
}

export async function facilitateProblemV2(session, options) {
  const started = Date.now()
  if (session.interpretations.some((item) => item.status === 'pending')) throw new Error('PENDING_INTERPRETATIONS')
  const result = await callFacilitatorWithFallback({
    ...options, startedAt: started, language: session.language, operation: 'problem_v2_facilitate',
    context: buildFacilitatorContext(session), schema: buildFacilitatorSchema(session), systemPrompt: `${facilitatorPrompt}\n${referenceInstructions}\n${progressInstructions}`,
  })
  const finishCall = () => {
    result.call.operationLatencyMs = Date.now() - started
    result.call.resultModel = result.call.success ? result.call.model : null
    const lastAttempt = result.call.attempts.at(-1)
    if (lastAttempt) Object.assign(lastAttempt, { success: result.call.success, error: result.call.error, validation: { ...result.call.validation } })
  }
  const failed = (errors = []) => {
    finishCall()
    return { ...result, questions: [], errors, structuralFailure: result.call.validation.structure === 'failed', backendResult: {
      questionsGenerated: Array.isArray(result.data?.questions) ? result.data.questions.length : 0,
      questionsApplied: 0, contradictionCandidates: [], contradictionsAdmitted: 0, admittedIds: [],
      rejectedContradictions: [], relationErrors: [], ignoredInconsistencies: [], rejectedQuestions: [],
      validationErrors: errors, validation: result.call.validation, facilitationDecision: null,
      problemInsights: { events: [], errors: [] }, actionPlan: { events: [], errors: [] }, questionDispositions: [],
    } }
  }
  // Transport/JSON failures have no semantic payload to validate or stage.
  if (!result.call.success) return failed()
  const validated = validateFacilitatorOutput(result.data)
  result.call.validation.structure = validated.structuralFailure ? 'failed' : 'passed'
  if (validated.structuralFailure) {
    result.call.success = false
    result.call.error = 'INVALID_FACILITATOR_OUTPUT'
    return failed(validated.errors)
  }
  const semantic = admitSemanticOutput(session, validated)
  const insights = admitProblemInsights(semantic.state, validated.problemInsights, semantic.relationErrors)
  semantic.state.problemInsights = insights.insights
  const actionPlan = admitActionPlanOutput(session, semantic, validated)
  const panel = prepareQuestionPanel(session, { ...semantic, state: actionPlan.state }, validated.questions, validated.questionDisposition, actionPlan, insights)
  // Discard newly proposed unresolved candidates whose linked question did not survive.
  const survivingDirections = new Set(panel.questions.map((q) => q.importanceConfirmation?.directionId))
  actionPlan.state.actionPlanDirections = actionPlan.state.actionPlanDirections.filter((direction) => {
    if (direction.status !== 'candidate' || session.actionPlanDirections?.some(({ id }) => id === direction.id) || survivingDirections.has(direction.id)) return true
    actionPlan.errors.push({ kind: 'direction', directionId: direction.id, reason: 'NO_ADMITTED_IMPORTANCE_QUESTION' })
    return false
  })
  actionPlan.events = actionPlan.events.filter((event) => !event.directionId || actionPlan.state.actionPlanDirections.some(({ id }) => id === event.directionId))
  if (!semantic.relationErrors.length) applyInputCollection(actionPlan.state, validated.actionPlan?.collection, actionPlan.errors, {
    openQuestions: panel.questions.length, invalidProposals: insights.errors.length + actionPlan.errors.length + panel.rejectedQuestions.length + validated.errors.length + semantic.rejected.length,
  })
  const beforeSources = actionPlanState(session).eligibleSources
  const afterSources = actionPlanState(actionPlan.state).eligibleSources
  for (const source of afterSources.filter(({ kind }) => kind === 'contradiction')) actionPlan.events.push({ type: 'contradiction_source_eligible', ...source })
  for (const source of beforeSources) if (!afterSources.some((item) => item.kind === source.kind && item.sourceId === source.sourceId)) actionPlan.events.push({ type: 'source_became_ineligible', ...source })
  const nextExploredAreas = validated.exploredAreas.slice(0, 10)
  // Candidate rejection stays local. The flow may surface a continuity retry
  // after applying independent valid results when exploration has no question.
  result.call.validation.semantic = semantic.relationErrors.length || semantic.rejected.length || insights.errors.length
    || actionPlan.errors.length || panel.rejectedQuestions.length || validated.errors.length
    || panel.dispositions.some(({ type }) => type === 'rejected') ? 'with_rejections' : 'passed'
  finishCall()
  return {
    ...result, ...validated, questions: panel.questions, panel, actionPlan, semantic, insights, exploredAreas: nextExploredAreas,
    backendResult: {
      problemInsights: { events: insights.events, errors: insights.errors },
      facilitationDecision: validated.facilitationDecision || null,
      questionsGenerated: Array.isArray(result.data?.questions) ? result.data.questions.length : 0,
      questionsApplied: 0,
      contradictionCandidates: Array.isArray(result.data?.contradictions) ? result.data.contradictions : [],
      contradictionsAdmitted: 0, admittedIds: result.call.success ? semantic.admittedIds : [],
      rejectedContradictions: semantic.rejected,
      relationErrors: semantic.relationErrors,
      ignoredInconsistencies: semantic.ignoredInconsistencies,
      rejectedQuestions: [...validated.rejectedQuestions, ...panel.rejectedQuestions.map((item) => ({ ...item, index: validated.questionIndices[item.index] }))].sort((a, b) => a.index - b.index),
      validationErrors: validated.errors,
      validation: result.call.validation,
      actionPlan: { events: actionPlan.events, errors: actionPlan.errors }, questionDispositions: panel.dispositions,
    },
  }
}
