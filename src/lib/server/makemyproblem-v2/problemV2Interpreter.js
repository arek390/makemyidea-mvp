import { callProblemV2Llm, hasShape, isText, objectSchema, textSchema } from './problemV2Llm.js'

export const interpretationSchema = objectSchema({
  kind: { type: 'string', enum: ['substantive', 'clarification_request', 'no_information'] },
  interpretations: { type: 'array', items: objectSchema({ text: textSchema }) },
})

export async function interpretProblemV2Message(session, message, options) {
  const question = session.questions.find((item) => item.id === message.replyToQuestionId)
  const result = await callProblemV2Llm({
    ...options, language: session.language, operation: 'problem_v2_interpret', schema: interpretationSchema,
    systemPrompt: 'Classify the user message as substantive, clarification_request or no_information. '
      + 'Use clarification_request ONLY when a selected question is provided and the user asks what that assistant question means, its scope or what it is trying to establish. '
      + 'For example, replying to a question about production startup with "Do you mean startup in our factory or the customer\'s?" is a clarification_request, not a new domain fact. '
      + 'For clarification_request return an empty interpretations array. Do not reinterpret this request as a requirement or fact. '
      + 'Use no_information ONLY when the user clearly states that they do not know the answer to the selected question: for example "nie wiem", "nie mam takich danych", "nie potrafię powiedzieć", or an equivalent in their language. '
      + 'For no_information return an empty interpretations array. Do not create a fact or requirement such as "the user does not know". A message that provides substantive information is not merely no_information. '
      + 'A bare "nie" / "no" answering a yes/no question is normally a substantive negative answer, not lack of information. For "Have you considered modelling or simulation?" -> "No", preserve only that the user has not considered/used the named approach; do not infer inability, unwillingness or lack of importance. If the question bundles alternatives and the answer is ambiguous, do not invent a more specific claim. '
      + '"Chcę rozwiązania" / "I want a solution" is a substantive request about the next conversational step, never no_information or clarification_request merely because it does not answer the selected domain question. Preserve the request without inventing a technical requirement. '
      + 'Otherwise use substantive and extract short factual interpretations: facts, goals, requirements or constraints. A substantive message may also have an empty interpretations array. '
      + 'Use the replied-to question and its earlier assistant clarification replies only to understand the answer; those replies are not user-provided facts. Do not invent facts or infer contradictions. Preserve semantic modality exactly: current state != desired state; can != must; allowed != required; observed behavior != inability; possible != necessary; present != future. Preserve negation, scope and operating conditions. “Operator confirmation is currently in the report” must not become “operator confirmation should be in the report”. Summaries are for confirmation cards, never authoritative source quotations. '
      + 'The user will accept, edit or reject each substantive interpretation. Return only kind and interpretations with text, no IDs.',
    context: {
      message: message.content, replyToQuestion: question?.text || null,
      clarificationReplies: question ? session.messages
        .filter((item) => item.role === 'assistant' && item.replyToQuestionId === question.id)
        .map((item) => item.content) : [],
    },
  })
  if (!hasShape(result.data, ['kind', 'interpretations']) || !['substantive', 'clarification_request', 'no_information'].includes(result.data.kind)
    || !Array.isArray(result.data.interpretations)
    || (['clarification_request', 'no_information'].includes(result.data.kind) && (!question || result.data.interpretations.length !== 0))
    || !result.data.interpretations.every((item) => hasShape(item, ['text']) && isText(item.text))) {
    result.call.success = false
    result.call.error ||= 'INVALID_INTERPRETATIONS'
    return { ...result, kind: null, interpretations: null }
  }
  return { ...result, kind: result.data.kind, interpretations: result.data.interpretations }
}
