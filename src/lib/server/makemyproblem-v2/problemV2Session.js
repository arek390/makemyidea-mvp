import { validateProblemInsights } from './problemV2Insights.js'
import { aggregateProblemV2Usage, readProblemV2Usage } from './problemV2Usage.js'
import { validateActionPlanState } from './problemV2ActionPlanInputs.js'
import { randomUUID } from 'node:crypto'
import { contradictionEligibility, validateSemanticState } from './problemV2Evidence.js'

const fail = () => { throw new Error('INVALID_SESSION') }
const string = (value) => typeof value === 'string' && value.trim() ? value : fail()
const choice = (value, values) => values.includes(value) ? value : fail()
const list = (value, map) => Array.isArray(value) ? value.map(map) : fail()
export const newId = () => randomUUID()

export function createProblemV2Session(language = 'en') {
  return {
    schemaVersion: 4, migrationNotice: null, id: newId(), language: choice(language, ['pl', 'en']),
    messages: [], interpretations: [], questions: [], contradictions: [], supersessions: [], inconsistencies: [], exploredAreas: [],
    problemInsights: [], actionPlanDirections: [], actionPlanInputs: [], inputCollection: { status: 'collecting', reason: null },
    aiUsage: aggregateProblemV2Usage(),
    // Transport bookkeeping only: retain question history and a resumable failed operation.
    currentQuestionIds: [], pendingOperation: null,
  }
}

export function readProblemV2Session(value) {
  if (!value || typeof value !== 'object') return fail()
  if (value.engineVersion !== undefined || value.id?.startsWith?.('lpm_') || value.matrix?.sessionId?.startsWith?.('lpm_')) throw new Error('ENGINE_VERSION_MISMATCH')
  if (value.schemaVersion !== undefined && ![2, 3, 4].includes(value.schemaVersion)) return fail()
  const migrated = value.schemaVersion === undefined
  const oldInputs = ![3, 4].includes(value.schemaVersion)
  const session = {
    schemaVersion: 4,
    migrationNotice: migrated ? 'UNSUPPORTED_TENSIONS_RESET' : (value.migrationNotice === 'UNSUPPORTED_TENSIONS_RESET' ? value.migrationNotice : null),
    id: string(value.id), language: choice(value.language, ['pl', 'en']),
    messages: list(value.messages, (item) => ({
      id: string(item.id), role: choice(item.role, ['user', 'assistant']), content: string(item.content),
      ...(item.kind === undefined ? {} : { kind: choice(item.kind, ['substantive', 'clarification_request', 'no_information']) }),
      replyToQuestionId: item.replyToQuestionId == null ? null : string(item.replyToQuestionId), createdAt: string(item.createdAt),
    })),
    interpretations: list(value.interpretations, (item) => ({
      id: string(item.id), text: string(item.text), sourceMessageId: string(item.sourceMessageId),
      status: choice(item.status, ['pending', 'confirmed', 'rejected']),
      ...(item.editedByUser === true ? { editedByUser: true } : {}),
    })),
    questions: list(value.questions, (item) => ({
      id: string(item.id), text: string(item.text), status: choice(item.status, ['open', 'answered', 'retired']), createdAt: string(item.createdAt),
      ...(item.inconsistencyId === undefined ? {} : { inconsistencyId: string(item.inconsistencyId) }),
      ...(value.schemaVersion === 4 && item.testsInsightId !== undefined ? { testsInsightId: string(item.testsInsightId) } : {}),
      ...(!oldInputs && item.importanceConfirmation !== undefined ? { importanceConfirmation: structuredClone(item.importanceConfirmation) } : {}),
    })),
    contradictions: migrated ? [] : list(value.contradictions, (item) => ({
      id: string(item.id), sideA: string(item.sideA), sideB: string(item.sideB), reason: string(item.reason),
      evidenceForSideA: structuredClone(item.evidenceForSideA), evidenceForSideB: structuredClone(item.evidenceForSideB), createdAt: string(item.createdAt),
    })),
    supersessions: migrated ? [] : list(value.supersessions, (item) => ({
      id: string(item.id), oldSource: structuredClone(item.oldSource), newSource: structuredClone(item.newSource), createdAt: string(item.createdAt),
    })),
    inconsistencies: migrated ? [] : list(value.inconsistencies, (item) => ({
      id: string(item.id), sources: structuredClone(item.sources), question: string(item.question), createdAt: string(item.createdAt),
      resolution: item.resolution === null ? null : { evidence: structuredClone(item.resolution?.evidence), explanation: string(item.resolution?.explanation), createdAt: string(item.resolution?.createdAt) },
    })),
    exploredAreas: migrated ? [] : list(value.exploredAreas, string).slice(0, 10),
    problemInsights: value.schemaVersion === 4 ? structuredClone(value.problemInsights) : [],
    actionPlanDirections: oldInputs ? [] : structuredClone(value.actionPlanDirections),
    actionPlanInputs: oldInputs ? [] : structuredClone(value.actionPlanInputs),
    inputCollection: oldInputs ? { status: 'collecting', reason: null } : structuredClone(value.inputCollection),
    aiUsage: readProblemV2Usage(value.aiUsage),
    currentQuestionIds: list(value.currentQuestionIds, string),
    pendingOperation: value.pendingOperation == null ? null : {
      operation: choice(value.pendingOperation.operation, ['interpret', 'facilitate', 'clarify']),
      ...(['interpret', 'clarify'].includes(value.pendingOperation.operation) ? { messageId: string(value.pendingOperation.messageId) } : {}),
    },
  }
  if (session.pendingOperation?.operation === 'facilitate' && value.pendingOperation.recovery !== undefined) {
    const recovery = value.pendingOperation.recovery
    if (!recovery || recovery.reason !== 'REJECTED_EXPLORATION_QUESTIONS') fail()
    session.pendingOperation.recovery = {
      reason: recovery.reason, activity: choice(recovery.activity, ['EXPLORE', 'TEST']),
      rejectedQuestions: list(recovery.rejectedQuestions, (item) => ({ text: typeof item.text === 'string' ? item.text : fail(), reason: string(item.reason) })),
      insightErrors: list(recovery.insightErrors, string), dispositionErrors: list(recovery.dispositionErrors, string),
    }
  }
  const ids = [...session.messages, ...session.interpretations, ...session.questions, ...session.contradictions, ...session.supersessions, ...session.inconsistencies, ...(session.actionPlanDirections || []), ...(session.actionPlanInputs || []), ...(session.problemInsights || [])].map((item) => item.id)
  if (new Set(ids).size !== ids.length) fail()
  const questionIds = new Set(session.questions.map((item) => item.id))
  const userMessageIds = new Set(session.messages.filter((item) => item.role === 'user').map((item) => item.id))
  if (session.messages.some((item) => item.replyToQuestionId && !questionIds.has(item.replyToQuestionId))
    || session.interpretations.some((item) => !userMessageIds.has(item.sourceMessageId))
    || session.currentQuestionIds.length > 3 || new Set(session.currentQuestionIds).size !== session.currentQuestionIds.length || session.currentQuestionIds.some((id) => !questionIds.has(id))
    || (['interpret', 'clarify'].includes(session.pendingOperation?.operation) && !userMessageIds.has(session.pendingOperation.messageId))) fail()
  if (session.pendingOperation?.operation === 'clarify'
    && !session.messages.find((item) => item.id === session.pendingOperation.messageId)?.replyToQuestionId) fail()
  if (session.questions.some((item) => item.inconsistencyId && !session.inconsistencies.some(({ id }) => id === item.inconsistencyId))) fail()
  // Repair the append-only open statuses in existing Phase 1 snapshots.
  for (const question of session.questions) {
    if (question.status === 'open' && !session.currentQuestionIds.includes(question.id)) question.status = 'retired'
    if (question.status === 'retired' && session.currentQuestionIds.includes(question.id)) fail()
  }
  try { validateSemanticState(session); validateActionPlanState(session); validateProblemInsights(session) } catch { return fail() }
  session.contradictions = session.contradictions.map((item) => ({ ...item, current: contradictionEligibility(session, item).current }))
  return session
}

export function summarizeProblemV2Session(session) {
  return {
    sessionId: session.id, messages: session.messages.length,
    confirmedInterpretations: session.interpretations.filter((item) => item.status === 'confirmed').length,
    pendingInterpretations: session.interpretations.filter((item) => item.status === 'pending').length,
    questionsOpen: session.questions.filter((item) => item.status === 'open' && session.currentQuestionIds.includes(item.id)).length,
    questionsAnswered: session.questions.filter((item) => item.status === 'answered').length,
    contradictions: session.contradictions.length,
    currentContradictions: session.contradictions.filter((item) => contradictionEligibility(session, item).current).length,
    unresolvedInconsistencies: session.inconsistencies.filter((item) => !item.resolution).length,
    supersessions: session.supersessions.length,
    exploredAreasCount: session.exploredAreas.length,
    problemInsights: session.problemInsights.length,
  }
}
