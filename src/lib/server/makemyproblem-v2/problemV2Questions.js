import { evidenceEligibility } from './problemV2Evidence.js'
import { hasShape, isText } from './problemV2Llm.js'

// Semantic novelty is decided inside the existing facilitator call. This layer
// only checks exact text identity and gives admitted verification priority.
export function prepareQuestionPanel(session, semantic, proposals, disposition, actionPlan, insights) {
  const questions = [], rejectedQuestions = [], dispositions = []
  const explicit = disposition !== undefined
  const retire = new Set()
  const currentOpen = session.questions.filter((q) => q.status === 'open' && session.currentQuestionIds.includes(q.id))
  if (explicit) {
    if (!disposition || !Array.isArray(disposition.retain) || !Array.isArray(disposition.retire)
      || Object.keys(disposition).length !== 2) dispositions.push({ type: 'rejected', reason: 'INVALID_QUESTION_DISPOSITION' })
    else {
      for (const id of [...disposition.retain, ...disposition.retire]) {
        const question = currentOpen.find((q) => q.id === id)
        // Already answered/retired IDs can occur on an exact replay; never reopen.
        if (!question) { dispositions.push({ type: 'rejected', questionId: id, reason: 'QUESTION_NOT_CURRENT_OPEN' }); continue }
        if (disposition.retain.includes(id) && disposition.retire.includes(id)) { dispositions.push({ type: 'rejected', questionId: id, reason: 'CONFLICTING_DISPOSITION' }); continue }
        if (disposition.retire.includes(id)) retire.add(id)
      }
    }
  }
  const ignoredTexts = new Set(semantic.ignoredInconsistencies.map(({ proposal }) => proposal.question.trim()))
  const previousIssueIds = new Set((session.inconsistencies || []).map(({ id }) => id))
  const unresolved = semantic.state.inconsistencies.filter((issue) => !issue.resolution)
  const ordered = [...unresolved.filter(({ id }) => !previousIssueIds.has(id)), ...unresolved.filter(({ id }) => previousIssueIds.has(id))]
  for (const issue of ordered) {
    const previous = session.questions.find((question) => question.inconsistencyId === issue.id || question.text.trim() === issue.question.trim())
    // Keep an already current/open verification under its original ID. Never
    // reopen answered (including no_information) or retired history by default.
    if (previous && (previous.status !== 'open' || !session.currentQuestionIds.includes(previous.id))) continue
    if (questions.some(({ text }) => text.trim() === issue.question.trim())) continue
    if (questions.length < 3) questions.push({ ...(previous ? { id: previous.id } : {}), text: issue.question, inconsistencyId: issue.id })
  }
  if (explicit) for (const question of currentOpen) {
    if (questions.some(({ id }) => id === question.id)) {
      retire.delete(question.id) // Current unresolved verification has priority.
      continue
    }
    if (!retire.has(question.id) && questions.length < 3) questions.push({ ...question })
  }
  for (const [index, proposal] of proposals.entries()) {
    let importanceConfirmation
    let testsInsightId
    let text = proposal.text.trim()
    // Meaning is judged by the facilitator, never by token overlap or a topic
    // blacklist. Enforce its explicit review and validate the historical link.
    // Older captured response shapes remain replayable without this metadata.
    if (Object.hasOwn(proposal, 'novelty')) {
      const review = proposal.novelty
      let reason = null
      if (!hasShape(review, ['relation', 'previousQuestionId', 'reason']) || !isText(review.reason)
        || !['new', 'follow_up', 'repeat'].includes(review.relation)) reason = 'INVALID_QUESTION_NOVELTY'
      else if (review.relation === 'new' ? review.previousQuestionId !== null
        : !session.questions.some(({ id }) => id === review.previousQuestionId)) reason = 'INVALID_QUESTION_NOVELTY_REFERENCE'
      else if (review.relation === 'repeat') reason = 'SEMANTIC_QUESTION_ALREADY_ASKED'
      if (reason) { rejectedQuestions.push({ index, text: proposal.text, reason }); continue }
    }
    if (proposal.testsInsightId != null || proposal.testsInsightIndex != null) {
      try {
        if (typeof proposal.testsInsightId === 'string' && proposal.testsInsightIndex === null) testsInsightId = proposal.testsInsightId
        else if (proposal.testsInsightId === null && Number.isInteger(proposal.testsInsightIndex) && proposal.testsInsightIndex >= 0) testsInsightId = insights?.proposalIds.get(proposal.testsInsightIndex)
        else throw new Error('INVALID_TEST_INSIGHT_REFERENCE')
        const insight = semantic.state.problemInsights?.find(({ id }) => id === testsInsightId)
        if (!insight) throw new Error('UNKNOWN_TEST_INSIGHT')
        if (insight.status === 'retired') throw new Error('RETIRED_TEST_INSIGHT')
      } catch (error) { rejectedQuestions.push({ index, text: proposal.text, reason: error.message }); continue }
    }
    if (proposal.importanceConfirmation != null) {
      try {
        const meta = proposal.importanceConfirmation
        if (!meta || Object.keys(meta).length !== 4 || !['directionId', 'directionIndex', 'anchor1', 'anchor10'].every((key) => Object.hasOwn(meta, key))
          || typeof meta.anchor1 !== 'string' || !meta.anchor1.trim() || typeof meta.anchor10 !== 'string' || !meta.anchor10.trim()) throw new Error('INVALID_IMPORTANCE_ANCHORS')
        const directionId = actionPlan?.resolveDirection(meta.directionId, meta.directionIndex)
        const direction = semantic.state.actionPlanDirections?.find(({ id }) => id === directionId)
        if (!direction || direction.status !== 'candidate') throw new Error('IMPORTANCE_REQUIRES_CANDIDATE')
        if (direction.contextEvidence.some((ref) => !evidenceEligibility(semantic.state, ref).eligible)) throw new Error('INELIGIBLE_DIRECTION_CONTEXT')
        if (session.questions.some((q) => q.importanceConfirmation?.directionId === directionId && q.status === 'open' && session.currentQuestionIds.includes(q.id) && !retire.has(q.id))
          || questions.some((q) => q.importanceConfirmation?.directionId === directionId)) throw new Error('IMPORTANCE_ALREADY_ASKED')
        importanceConfirmation = { directionId, anchor1: meta.anchor1.trim(), anchor10: meta.anchor10.trim() }
        text = `${text}\n\n1 = ${importanceConfirmation.anchor1}\n10 = ${importanceConfirmation.anchor10}`
      } catch (error) { rejectedQuestions.push({ index, text: proposal.text, reason: error.message }); continue }
    }
    const previous = session.questions.find((question) => question.text.trim() === text)
    const reason = ignoredTexts.has(text) ? 'PAIR_ALREADY_SUPERSEDED'
      : questions.some((question) => question.text.trim() === text) ? 'ALREADY_IN_PANEL'
        : previous ? 'EXACT_QUESTION_ALREADY_ASKED'
          : questions.length >= 3 ? 'VERIFICATION_PRIORITY_OR_PANEL_LIMIT' : null
    if (reason) rejectedQuestions.push({ index, text: proposal.text, reason, ...(previous ? { questionId: previous.id } : {}) })
    else questions.push({ text, ...(importanceConfirmation ? { importanceConfirmation } : {}), ...(testsInsightId ? { testsInsightId } : {}) })
  }
  if (explicit) {
    for (const question of currentOpen) dispositions.push({ type: questions.some(({ id }) => id === question.id) ? 'retained' : 'retired', questionId: question.id })
  }
  return { questions, rejectedQuestions, dispositions, explicit }
}

export function questionState(session) {
  return {
    currentQuestionIds: session.currentQuestionIds,
    questions: session.questions.map(({ id, status, inconsistencyId, importanceConfirmation, testsInsightId }) => ({ id, status, ...(inconsistencyId ? { inconsistencyId } : {}), ...(importanceConfirmation ? { importanceConfirmation } : {}), ...(testsInsightId ? { testsInsightId } : {}) })),
    surfacedVerifications: session.questions
      .filter((question) => question.status === 'open' && session.currentQuestionIds.includes(question.id) && question.inconsistencyId)
      .map(({ id, inconsistencyId }) => ({ questionId: id, inconsistencyId })),
  }
}
