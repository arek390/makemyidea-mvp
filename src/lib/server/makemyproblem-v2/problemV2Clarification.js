import { callProblemV2Llm, hasShape, isText, objectSchema, textSchema } from './problemV2Llm.js'

export async function clarifyProblemV2Question(session, message, options) {
  const question = session.questions.find((item) => item.id === message.replyToQuestionId)
  if (!question) throw new Error('INVALID_QUESTION_REFERENCE')
  const conversation = session.messages.map((item) => ({
    role: item.role, content: item.content,
    replyToQuestion: session.questions.find((entry) => entry.id === item.replyToQuestionId)?.text || null,
  }))
  const result = await callProblemV2Llm({
    ...options, language: session.language, operation: 'problem_v2_clarify',
    schema: objectSchema({ reply: textSchema }),
    context: { selectedQuestion: question.text, clarificationRequest: message.content, conversation },
    systemPrompt: 'Briefly clarify the meaning, scope or purpose of the selected assistant question in response to the user clarification request. '
      + 'Read the entire chronological conversation, including the first message and any earlier requirements lists. Explain what the selected question was trying to establish using that context. '
      + 'If the original wording leaves the scope ambiguous, acknowledge that ambiguity and explain the relevant distinction; do not pretend uncertain intent is certain. '
      + 'Do not echo the user request back as another question. Do not open a new exploration topic or generate contradictions or interpretations. '
      + 'Do not answer the original question on behalf of the user, guess their requirements or invent domain facts. '
      + 'Return only {"reply":"a short clarification"}, then wait for the user to answer the original question.',
  })
  if (!hasShape(result.data, ['reply']) || !isText(result.data.reply)) {
    result.call.success = false
    result.call.error ||= 'INVALID_CLARIFICATION'
  }
  return { ...result, reply: result.call.success ? result.data.reply : null }
}
