import { problemInsightState } from './problemV2Insights.js'
import { recordProblemV2Usage } from './problemV2Usage.js'
import { buildProblemV2PlanHandoff } from './problemV2PlanHandoff.js'
import { createProblemV2Session, newId, readProblemV2Session, summarizeProblemV2Session } from './problemV2Session.js'
import { interpretProblemV2Message } from './problemV2Interpreter.js'
import { facilitateProblemV2 } from './problemV2Facilitator.js'
import { clarifyProblemV2Question } from './problemV2Clarification.js'
import { contradictionEligibility } from './problemV2Evidence.js'
import { questionState } from './problemV2Questions.js'
import { actionPlanState } from './problemV2ActionPlanInputs.js'
import { isText } from './problemV2Llm.js'
import { PROBLEM_V2_REQUEST_BUDGET_MS } from './problemV2FacilitationTransport.js'

export async function runProblemV2(body, options = {}) {
  if (body?.engineVersion !== undefined) throw new Error('ENGINE_VERSION_MISMATCH')
  const requestDeadlineAt = options.requestDeadlineAt ?? Date.now() + PROBLEM_V2_REQUEST_BUDGET_MS
  const session = body.session ? readProblemV2Session(body.session) : createProblemV2Session(body.language)
  const diagnostics = { semanticPath: 'makemyproblem_v2', legacySemanticFunctionsCalled: [], interpreterKind: null, interpreterCall: null, clarificationCall: null, facilitatorCall: null, backendResult: null }
  const finish = (error = null) => {
    session.contradictions = session.contradictions.map((item) => ({ ...item, current: contradictionEligibility(session, item).current }))
    return ({ ok: !error, error, session, diagnostics: { ...diagnostics, problemInsights: problemInsightState(session), actionPlan: actionPlanState(session), questionState: questionState(session), session: summarizeProblemV2Session(session), semanticState: { contradictions: session.contradictions.map((item) => ({ ...item, ...contradictionEligibility(session, item) })), supersessions: session.supersessions, inconsistencies: session.inconsistencies, migrationNotice: session.migrationNotice } } })
  }
  const pending = () => session.interpretations.some((item) => item.status === 'pending')
  const recordUsage = (call) => recordProblemV2Usage(session, call)
  const facilitate = async () => {
    if (pending()) return finish('PENDING_INTERPRETATIONS')
    const recovery = session.pendingOperation?.operation === 'facilitate' ? session.pendingOperation.recovery : null
    session.pendingOperation = { operation: 'facilitate', ...(recovery ? { recovery } : {}) }
    const result = await facilitateProblemV2(session, { ...options, requestDeadlineAt })
    diagnostics.facilitatorCall = result.call
    diagnostics.backendResult = result.backendResult
    const lastMessage = session.messages.at(-1)
    const importanceQuestion = session.questions.find((q) => q.id === lastMessage?.replyToQuestionId && q.importanceConfirmation)
    if (importanceQuestion) diagnostics.backendResult.actionPlan.events.push({ type: 'importance_answer_received', messageId: lastMessage.id, questionId: importanceQuestion.id, directionId: importanceQuestion.importanceConfirmation.directionId, kind: lastMessage.kind })
    for (const attempt of result.call.attempts) recordUsage(attempt)
    if (!result.call.success) return finish(result.call.error)
    session.contradictions = result.semantic.state.contradictions
    session.supersessions = result.semantic.state.supersessions
    session.inconsistencies = result.semantic.state.inconsistencies
    session.exploredAreas = result.exploredAreas
    session.problemInsights = result.insights.insights
    session.actionPlanDirections = result.actionPlan.state.actionPlanDirections
    session.actionPlanInputs = result.actionPlan.state.actionPlanInputs
    session.inputCollection = result.actionPlan.state.inputCollection
    // Questions form an independent panel delta. A duplicate-only/empty delta
    // must neither undo semantic admission nor clear the existing panel.
    const hasNewQuestion = result.questions.some((question) => !question.id)
    if (hasNewQuestion || result.panel.explicit) {
      const questions = result.questions.map(({ id, text, inconsistencyId, importanceConfirmation, testsInsightId }) => {
        const existing = session.questions.find((question) => question.id === id)
        if (existing) {
          if (inconsistencyId) existing.inconsistencyId = inconsistencyId
          return existing
        }
        return { id: newId(), text, status: 'open', createdAt: new Date().toISOString(), ...(inconsistencyId ? { inconsistencyId } : {}), ...(importanceConfirmation ? { importanceConfirmation } : {}), ...(testsInsightId ? { testsInsightId } : {}) }
      })
      // With an explicit delta, preserve answered cards while capacity permits.
      const answered = result.panel.explicit ? session.currentQuestionIds.flatMap((id) => session.questions.filter((q) => q.id === id && q.status === 'answered')) : []
      session.currentQuestionIds = [...questions, ...answered].slice(0, 3).map(({ id }) => id)
      for (const question of session.questions) {
        if (question.status === 'open' && !session.currentQuestionIds.includes(question.id)) question.status = 'retired'
      }
      const added = questions.filter((question) => !session.questions.some(({ id }) => id === question.id))
      session.questions.push(...added)
      const displayed = result.panel.explicit ? added : questions
      if (displayed.length) session.messages.push({ id: newId(), role: 'assistant', content: displayed.map(({ text }) => text).join('\n\n'), replyToQuestionId: null, createdAt: new Date().toISOString() })
      diagnostics.backendResult.questionsApplied = result.panel.explicit ? added.length : questions.length
      for (const question of added) {
        diagnostics.backendResult.questionDispositions.push({ type: 'added', questionId: question.id })
        if (question.importanceConfirmation) diagnostics.backendResult.actionPlan.events.push({ type: 'importance_requested', questionId: question.id, directionId: question.importanceConfirmation.directionId })
      }
    } else {
      // Preserve existing verification links without replacing the panel or
      // appending an empty/repeated assistant message.
      for (const { id, inconsistencyId } of result.questions) {
        const existing = session.questions.find((question) => question.id === id)
        if (existing && inconsistencyId) existing.inconsistencyId = inconsistencyId
      }
    }
    diagnostics.backendResult.contradictionsAdmitted = result.semantic.admittedIds.length
    // A valid empty delta is allowed. Only surface a retry when the model meant
    // to explore/test but rejection of all proposed questions left no open one.
    const questionsOpen = session.questions.filter((q) => q.status === 'open' && session.currentQuestionIds.includes(q.id)).length
    const activity = result.backendResult.facilitationDecision?.activity
    if (session.inputCollection.status === 'collecting' && questionsOpen === 0
      && result.backendResult.questionsApplied === 0 && result.backendResult.questionsGenerated > 0
      && result.backendResult.rejectedQuestions.length > 0 && ['EXPLORE', 'TEST'].includes(activity)) {
      const recovery = {
        reason: 'REJECTED_EXPLORATION_QUESTIONS', activity,
        rejectedQuestions: result.backendResult.rejectedQuestions.map(({ text, reason }) => ({ text, reason })),
        insightErrors: result.insights.errors.map(({ reason }) => reason),
        dispositionErrors: result.panel.dispositions.filter(({ type }) => type === 'rejected').map(({ reason }) => reason),
      }
      session.pendingOperation = { operation: 'facilitate', recovery }
      diagnostics.backendResult.continuity = recovery
      return finish('FACILITATION_CONTINUITY_REQUIRED')
    }
    session.pendingOperation = null
    return finish()
  }
  const clarify = async (message) => {
    session.pendingOperation = { operation: 'clarify', messageId: message.id }
    diagnostics.interpreterKind = 'clarification_request'
    const result = await clarifyProblemV2Question(session, message, options)
    diagnostics.clarificationCall = result.call
    recordUsage(result.call)
    if (!result.call.success) return finish(result.call.error)
    session.messages.push({ id: newId(), role: 'assistant', content: result.reply, replyToQuestionId: message.replyToQuestionId, createdAt: new Date().toISOString() })
    session.pendingOperation = null
    return finish()
  }
  const interpret = async (message) => {
    session.pendingOperation = { operation: 'interpret', messageId: message.id }
    const result = await interpretProblemV2Message(session, message, options)
    diagnostics.interpreterCall = result.call
    diagnostics.interpreterKind = result.kind
    recordUsage(result.call)
    if (!result.call.success) return finish(result.call.error)
    message.kind = result.kind
    if (result.kind === 'clarification_request') return clarify(message)
    const question = session.questions.find((item) => item.id === message.replyToQuestionId)
    if (question) question.status = 'answered'
    session.interpretations.push(...result.interpretations.map(({ text }) => ({
      id: newId(), text, sourceMessageId: message.id, status: 'pending',
    })))
    session.pendingOperation = null
    return pending() ? finish() : facilitate()
  }

  if (body.action === 'message') {
    if (pending()) return finish('PENDING_INTERPRETATIONS')
    if (session.pendingOperation) return finish('RETRY_REQUIRED')
    if (!isText(body.content)) return finish('EMPTY_MESSAGE')
    const question = body.replyToQuestionId == null ? null : session.questions.find((item) => item.id === body.replyToQuestionId)
    if (body.replyToQuestionId != null && !question) return finish('INVALID_QUESTION_REFERENCE')
    const message = { id: newId(), role: 'user', content: body.content.trim(), replyToQuestionId: question?.id || null, createdAt: new Date().toISOString() }
    session.messages.push(message)
    // Readiness is suspended until the normal interpreter/facilitator pipeline
    // has evaluated this new evidence; no special appendix path.
    session.inputCollection = { status: 'collecting', reason: null }
    return interpret(message)
  }
  if (body.action === 'decide') {
    const item = session.interpretations.find((entry) => entry.id === body.interpretationId)
    if (!item || item.status !== 'pending') return finish('INVALID_INTERPRETATION')
    if (!['accept', 'change', 'reject'].includes(body.decision)) return finish('INVALID_DECISION')
    if (body.decision === 'change' && !isText(body.text)) return finish('EMPTY_INTERPRETATION')
    if (body.decision === 'change') { item.text = body.text.trim(); item.editedByUser = true }
    item.status = body.decision === 'reject' ? 'rejected' : 'confirmed'
    return pending() ? finish() : facilitate()
  }
  if (body.action === 'prepare_plan') {
    if (pending() || session.pendingOperation) return finish('ANALYSIS_PENDING')
    if (session.inputCollection.status !== 'sufficient_for_plan') return finish('PLAN_NOT_READY')
    return { ...finish(), planPreparation: { status: 'generator_not_implemented', input: buildProblemV2PlanHandoff(session) } }
  }
  if (body.action === 'retry') {
    if (pending()) return finish('PENDING_INTERPRETATIONS')
    if (session.pendingOperation?.operation === 'interpret') {
      return interpret(session.messages.find((item) => item.id === session.pendingOperation.messageId))
    }
    if (session.pendingOperation?.operation === 'facilitate') return facilitate()
    if (session.pendingOperation?.operation === 'clarify') {
      return clarify(session.messages.find((item) => item.id === session.pendingOperation.messageId))
    }
    return finish('NOTHING_TO_RETRY')
  }
  return finish('INVALID_ACTION')
}
