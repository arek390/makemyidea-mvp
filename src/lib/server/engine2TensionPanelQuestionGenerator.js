import { createHash } from 'node:crypto'
import { runLlmTask } from '../../../llm/llmRouter.mjs'
import {
  canonicalizeEngine2ContradictionDetectionOutput,
  ENGINE2_TENSION_CANDIDATE_LIMIT,
  ENGINE2_CONTRADICTION_DETECTION_SCHEMA_VERSION,
  ENGINE2_TENSION_TYPES,
  ENGINE2_TENSION_EVIDENCE_STATUSES,
  ENGINE2_TENSION_RELEVANCE_STATUSES,
  validateEngine2ContradictionDetectionOutput,
} from './engine2ContradictionDetector.js'
import {
  buildEngine2QuestionSetDiversityCheck,
  canonicalizeEngine2PanelQuestions,
  diversifyEngine2PanelQuestionCandidates,
  ENGINE2_PANEL_QUESTION_SCHEMA_VERSION,
  selectValidEngine2PanelQuestionCandidates,
  validateEngine2PanelQuestions,
} from './engine2PanelQuestionGenerator.js'
import { buildEngine2ContradictionMatrixReference } from './engine2ContradictionMatrix.js'

export const ENGINE2_TENSION_PANEL_QUESTION_SCHEMA_VERSION = 'engine2.tension_panel_questions.v1'
export const ENGINE2_TENSION_PANEL_QUESTION_TIMEOUT_MS = 35_000
export const ENGINE2_TENSION_PANEL_QUESTION_OUTPUT_TOKENS = 3600

const text = (value, max = 0) => {
  const normalized = String(value ?? '').replace(/\s+/g, ' ').trim()
  return max ? normalized.slice(0, max) : normalized
}
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const parseObject = (raw) => { try { const parsed = JSON.parse(raw); return isObject(parsed) ? parsed : null } catch { return null } }
const hash = (value) => createHash('sha256').update(String(value || '')).digest('hex').slice(0, 24)
const inputHash = (value) => createHash('sha256').update(String(value || '')).digest('hex').slice(0, 24)
const idArray = (value) => [...new Set((Array.isArray(value) ? value : []).map((entry) => text(entry, 120)).filter(Boolean))]
const normalizeKey = (value) => text(value, 120)
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '_')
  .replace(/^_+|_+$/g, '')
  .slice(0, 120)

const stringIdArray = {
  type: 'array',
  maxItems: 12,
  items: { type: 'string', minLength: 1, maxLength: 120 },
}

const compactTensionCandidateSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'candidateId', 'type', 'semanticKey', 'description', 'sideA', 'sideB',
    'sideAFindingIds', 'sideBFindingIds', 'supportingFindingIds',
    'evidenceStatus', 'evidenceReason', 'relevanceStatus', 'clusterRelation',
    'relevanceEvidence', 'relatedTensionId', 'relatedClusterId', 'duplicateOfTensionId',
  ],
  properties: {
    candidateId: { type: 'string', minLength: 1, maxLength: 80 },
    type: { type: 'string', enum: ENGINE2_TENSION_TYPES },
    semanticKey: { type: 'string', minLength: 1, maxLength: 120 },
    description: { type: 'string', minLength: 1, maxLength: 260 },
    sideA: { type: 'string', minLength: 1, maxLength: 160 },
    sideB: { type: 'string', minLength: 1, maxLength: 160 },
    sideAFindingIds: stringIdArray,
    sideBFindingIds: stringIdArray,
    supportingFindingIds: stringIdArray,
    evidenceStatus: { type: 'string', enum: ENGINE2_TENSION_EVIDENCE_STATUSES },
    evidenceReason: { type: 'string', minLength: 1, maxLength: 260 },
    relevanceStatus: { type: 'string', enum: ENGINE2_TENSION_RELEVANCE_STATUSES },
    relevanceEvidence: {
      anyOf: [{
        type: 'object',
        additionalProperties: false,
        required: ['sourceMessageIds', 'evidenceText', 'evidenceKind'],
        properties: {
          sourceMessageIds: { type: 'array', minItems: 1, maxItems: 4, items: { type: 'string', minLength: 1, maxLength: 120 } },
          evidenceText: { type: 'string', minLength: 1, maxLength: 220 },
          evidenceKind: { type: 'string', enum: ['explicit_relation', 'case_specific_constraint'] },
        },
      }, { type: 'null' }],
    },
    clusterRelation: { type: 'string', enum: ['new_cluster', 'same_cluster', 'duplicate_of_existing', 'unclear'] },
    relatedTensionId: { type: ['string', 'null'], maxLength: 120 },
    relatedClusterId: { type: ['string', 'null'], maxLength: 120 },
    duplicateOfTensionId: { type: ['string', 'null'], maxLength: 120 },
  },
}

const compactQuestionCandidateSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'clientRef', 'semanticKey', 'question', 'intent', 'reason',
    'groundedInFindingIds', 'uncertaintyToResolve', 'targetType',
    'targetTensionCandidateId', 'targetTensionId', 'targetContradictionId',
    'nonTensionExplorationTarget', 'semanticExplorationKey',
  ],
  properties: {
    clientRef: { type: 'string', minLength: 1, maxLength: 80 },
    semanticKey: { type: 'string', minLength: 1, maxLength: 120 },
    question: { type: 'string', minLength: 1, maxLength: 280 },
    intent: { type: 'string', minLength: 1, maxLength: 220 },
    reason: { type: 'string', minLength: 1, maxLength: 260 },
    groundedInFindingIds: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'string', minLength: 1, maxLength: 120 } },
    uncertaintyToResolve: { type: 'string', minLength: 1, maxLength: 200 },
    targetType: { type: 'string', enum: ['contradiction_probe', 'observation', 'priority', 'boundary', 'usage_example', 'success_test'] },
    targetTensionCandidateId: { type: ['string', 'null'], maxLength: 120 },
    targetTensionId: { type: ['string', 'null'], maxLength: 120 },
    targetContradictionId: { type: ['string', 'null'], maxLength: 120 },
    nonTensionExplorationTarget: { type: ['string', 'null'], maxLength: 160 },
    semanticExplorationKey: { type: 'string', minLength: 1, maxLength: 120 },
  },
}

export const ENGINE2_TENSION_PANEL_QUESTION_RESPONSE_FORMAT = {
  type: 'json_schema',
  json_schema: {
    name: 'engine2_tension_panel_questions',
    strict: true,
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['schemaVersion', 'tensionCandidates', 'questionCandidates'],
      properties: {
        schemaVersion: { type: 'string', const: ENGINE2_TENSION_PANEL_QUESTION_SCHEMA_VERSION },
        tensionCandidates: { type: 'array', maxItems: ENGINE2_TENSION_CANDIDATE_LIMIT, items: compactTensionCandidateSchema },
        questionCandidates: { type: 'array', minItems: 3, maxItems: 3, items: compactQuestionCandidateSchema },
      },
    },
  },
}

export const ENGINE2_TENSION_PANEL_QUESTION_SYSTEM_PROMPT = `You run one combined Engine 2 operation with two separate phases.
Return compact strict JSON with schemaVersion, tensionCandidates and questionCandidates.
Do not evaluate readiness. Do not score. Do not generate findings, assistant messages or chatQuestion.

PHASE A - broad tension discovery:
Analyze all confirmed findings, existing tensions, existing clusters, legacy contradictions, open questions and relevant conversation context.
Return all clearly meaningful, non-duplicate tension hypotheses up to ${ENGINE2_TENSION_CANDIDATE_LIMIT}. Do not stop after finding enough tensions for 3 questions. Do not optimize tension discovery around question count.
A tension candidate requires both sides grounded in confirmed findings and a plausible mechanism explaining why preserving or improving one side may make the other side harder. Use sideAFindingIds and sideBFindingIds to show the two-sided grounding.
Do not infer a tension from simple co-occurrence. Do not create weak tension candidates to fill question slots.
Use relevanceStatus=relevant only when a later user answer to an existing question targeting that same tension confirms that the mechanism applies here. Generic domain reasoning and an original requirements list mentioning both sides are not enough.
If relevanceStatus=relevant, include relevanceEvidence with sourceMessageIds from that targeted user answer, evidenceText as a short user-provided extract, and evidenceKind explicit_relation or case_specific_constraint. If relevance is unclear or not relevant, set relevanceEvidence=null. Do not put the plausible mechanism, generic engineering reasoning, or a first-message co-mention of both sides in relevanceEvidence.
If relevance to this user's case is unclear, keep relevanceStatus=unclear and treat it as a hypothesis to investigate.
evidenceStatus=supported means confirmed findings support the hypothesis. It is not proof that the tension relation is confirmed.

PHASE B - question selection:
After broad discovery is complete, select exactly 3 diverse panel questions.
Prioritize useful unresolved tension hypotheses, then existing unresolved tensions, then important missing boundary conditions or context when fewer than 3 good tension questions exist.
Questions may reference targetTensionCandidateId from this same response, targetTensionId from existing persisted tensions, targetContradictionId from legacy contradictions, or nonTensionExplorationTarget for an explicit non-tension exploration target.
Not all 3 questions must target tensions.
Each question must be grounded in confirmed findings, answerable from the user's experience, natural and user-facing.
When a question targets a tension whose relevanceStatus is unclear or not_relevant, ask whether the relationship/mechanism actually applies in this case and what specific constraint or fact creates it. Do not ask what compromise the user accepts, and do not call it a confirmed tension, key tension, confirmed contradiction or key conflict.
Keep the three semanticExplorationKey values meaningfully different. Avoid duplicate exploration areas and avoid asking variants of the same topic.
Treat confirmed findings as settled; ask only about unresolved boundaries, feasibility, usage context, success tests, risks or trade-offs.
Use recentUserDerivedMechanismFindings when formulating questions. If confirmed knowledge already explains part of a causal mechanism for a related area, do not ask the broad "does X cause Y and why" question from zero. Ask only for the smallest missing link, for example whether the new side also uses the known mechanism. This narrows question wording only: do not transfer relevance evidence across tensions, do not activate another tension automatically, and do not treat a mechanism from one context as proof in another context.
Do not expose TRIZ, Contradiction Matrix, matrix parameter names, principle numbers or matrix terminology in user-facing text unless the user used those terms first.
When language=Polish, every user-facing field must be Polish, concise, natural and technical. Do not address the user with Wy, wy, Wasz, wasz, Wasza, wasza, Wasze, wasze, Waszym, waszym, w Waszym projekcie, w waszym przypadku, Czy możecie opisać, Czy możecie, or Jakie są Wasze doświadczenia. Do not use Państwo or Państwa. Ask directly about the product, project, constraint or relationship, for example: Czy X wpływa na Y? Jeśli tak, z czego to wynika? Co ogranicza możliwość X? Na czym polega problem z X? Czy w tym przypadku X rzeczywiście utrudnia Y? Use "w tym projekcie" only when project context must be explicit.`

const recentConversation = (history) => (Array.isArray(history) ? history : [])
  .slice(-8)
  .map((message) => ({
    id: text(message?.id, 120),
    role: ['user', 'assistant'].includes(message?.role) ? message.role : null,
    content: text(message?.content || message?.text, 900),
    questionId: text(message?.questionId, 120) || null,
    replyToQuestionId: text(message?.replyToQuestionId || message?.questionId, 120) || null,
    replyToQuestionText: text(message?.replyToQuestionText, 360) || null,
  }))
  .filter((message) => message.id && message.role && message.content)

const latestUserAnswer = (input) => {
  const history = recentConversation(input.history)
  const latest = [...history].reverse().find((message) => message.role === 'user') || null
  if (!latest) return null
  return {
    id: latest.id,
    content: latest.content,
    replyToQuestionId: latest.replyToQuestionId || text(input.activeQuestionId || input.replyToQuestionId || input.replyToGapId, 120) || null,
    replyToQuestionText: latest.replyToQuestionText || null,
  }
}

const questionLedgerEntry = (question) => ({
  id: text(question?.id, 120),
  semanticKey: text(question?.semanticKey || question?.gapKey, 120),
  question: text(question?.question || question?.text, 360),
  status: text(question?.status, 80) || 'open',
  presentation: text(question?.presentation, 80) || 'hidden',
  targetType: text(question?.targetType, 80) || null,
  targetContradictionId: text(question?.targetContradictionId, 120) || null,
  semanticExplorationKey: text(question?.semanticExplorationKey || question?.semanticKey || question?.gapKey, 120) || null,
})

const userReplyMessageIds = (input) => {
  const ids = new Set()
  const latest = latestUserAnswer(input)
  if (latest?.id) ids.add(latest.id)
  for (const message of recentConversation(input.history)) {
    if (message.role === 'user' && message.replyToQuestionId) ids.add(message.id)
  }
  return ids
}

const recentUserDerivedMechanismFindings = (input) => {
  const replyIds = userReplyMessageIds(input)
  if (!replyIds.size) return []
  const findings = Array.isArray(input.allFindings) && input.allFindings.length
    ? input.allFindings
    : input.confirmedFindings
  return (Array.isArray(findings) ? findings : [])
    .filter((finding) => finding?.status === 'confirmed' || !finding?.status)
    .map((finding) => ({
      id: text(finding?.id, 120),
      semanticKey: text(finding?.semanticKey, 120),
      text: text(finding?.displayText || finding?.text || finding?.content, 700),
      sourceMessageIds: idArray(finding?.sourceMessageIds),
    }))
    .filter((finding) => finding.id && finding.text && finding.sourceMessageIds.some((id) => replyIds.has(id)))
    .slice(0, 8)
}

const findingMaps = (findings) => {
  const byId = new Map()
  for (const finding of Array.isArray(findings) ? findings : []) {
    const id = text(finding?.id, 120)
    if (id) byId.set(id, finding)
  }
  return { byId }
}

const sourceMessagesForFindingIds = (findingIds, findings) => {
  const { byId } = findingMaps(findings)
  return idArray(findingIds.flatMap((id) => byId.get(id)?.sourceMessageIds || []))
}

const concreteAnchorForFindingIds = (findingIds, findings) => {
  const { byId } = findingMaps(findings)
  const finding = findingIds.map((id) => byId.get(id)).find(Boolean)
  return text(finding?.displayText || finding?.text || finding?.content, 220) || 'Potwierdzone ustalenie z rozmowy.'
}

const expandCompactTensionCandidates = (candidates, input) => (Array.isArray(candidates) ? candidates : [])
  .map((candidate, index) => {
    const sideAFindingIds = idArray(candidate?.sideAFindingIds)
    const sideBFindingIds = idArray(candidate?.sideBFindingIds)
    const supportingFindingIds = idArray([
      ...(candidate?.supportingFindingIds || []),
      ...sideAFindingIds,
      ...sideBFindingIds,
    ])
    const semanticKey = normalizeKey(candidate?.semanticKey || candidate?.candidateId || `tension_${index + 1}`)
    return {
      candidateId: text(candidate?.candidateId, 120) || `candidate_${index + 1}`,
      type: ENGINE2_TENSION_TYPES.includes(candidate?.type) ? candidate.type : 'tradeoff_tension',
      title: text(candidate?.title || candidate?.description || semanticKey, 160),
      description: text(candidate?.description, 500),
      sideA: text(candidate?.sideA, 260) || null,
      sideB: text(candidate?.sideB, 260) || null,
      supportingFindingIds,
      sourceMessageIds: sourceMessagesForFindingIds(supportingFindingIds, input.allFindings || input.confirmedFindings),
      evidenceStatus: ENGINE2_TENSION_EVIDENCE_STATUSES.includes(candidate?.evidenceStatus) ? candidate.evidenceStatus : 'detected',
      evidenceReason: text(candidate?.evidenceReason, 500) || 'Ocena modelu oparta na potwierdzonych ustaleniach.',
      semanticKey,
      semanticFingerprint: normalizeKey(candidate?.semanticFingerprint || `${candidate?.type || ''}_${candidate?.sideA || ''}_${candidate?.sideB || ''}_${candidate?.description || ''}`) || semanticKey,
      clusterRelation: ['new_cluster', 'same_cluster', 'duplicate_of_existing', 'unclear'].includes(candidate?.clusterRelation)
        ? candidate.clusterRelation
        : 'unclear',
      relatedTensionId: text(candidate?.relatedTensionId, 120) || null,
      relatedClusterId: text(candidate?.relatedClusterId, 120) || null,
      clusterTitle: text(candidate?.clusterTitle || candidate?.description || semanticKey, 160) || null,
      relevanceStatus: ENGINE2_TENSION_RELEVANCE_STATUSES.includes(candidate?.relevanceStatus) ? candidate.relevanceStatus : 'unclear',
      relevanceEvidence: candidate?.relevanceEvidence ?? null,
      distinctnessReason: text(candidate?.distinctnessReason, 500) || 'Kandydat ma odrębny semanticKey lub odrębne strony napięcia.',
      duplicateOfTensionId: text(candidate?.duplicateOfTensionId, 120) || null,
      processSource: null,
      rejectionReason: text(candidate?.rejectionReason, 300) || null,
    }
  })

const expandCompactQuestionCandidates = (candidates, input) => (Array.isArray(candidates) ? candidates : [])
  .map((candidate, index) => {
    const groundedInFindingIds = idArray(candidate?.groundedInFindingIds)
    const semanticKey = normalizeKey(candidate?.semanticKey || candidate?.clientRef || `question_${index + 1}`)
    const semanticExplorationKey = normalizeKey(candidate?.semanticExplorationKey || candidate?.nonTensionExplorationTarget || semanticKey)
    const targetsTension = Boolean(candidate?.targetTensionCandidateId || candidate?.targetTensionId || candidate?.targetContradictionId)
    return {
      clientRef: text(candidate?.clientRef, 120) || `question_${index + 1}`,
      semanticKey,
      question: text(candidate?.question, 320),
      intent: text(candidate?.intent, 320),
      presentation: 'panel',
      reason: text(candidate?.reason, 500),
      groundedInFindingIds,
      concreteAnchorText: text(candidate?.concreteAnchorText, 240) ||
        concreteAnchorForFindingIds(groundedInFindingIds, input.allFindings || input.confirmedFindings),
      uncertaintyToResolve: text(candidate?.uncertaintyToResolve, 240),
      userCanAnswerFromExperience: candidate?.userCanAnswerFromExperience !== false,
      forbiddenGenericCategoryQuestion: false,
      targetType: text(candidate?.targetType, 80) || (targetsTension ? 'contradiction_probe' : 'observation'),
      targetContradictionId: text(candidate?.targetContradictionId, 120) || null,
      targetTensionCandidateId: text(candidate?.targetTensionCandidateId, 120) || null,
      targetTensionId: text(candidate?.targetTensionId, 120) || null,
      nonTensionExplorationTarget: text(candidate?.nonTensionExplorationTarget, 160) || null,
      explorationArea: text(candidate?.explorationArea || semanticExplorationKey, 160),
      semanticExplorationKey,
      contradictionHypothesis: text(candidate?.contradictionHypothesis, 360) || (targetsTension ? text(candidate?.reason, 360) : null),
      matrixInspiration: text(candidate?.matrixInspiration, 220) || 'not_supplied_by_compact_combined_candidate',
      matrixInspirationIsHypothesis: candidate?.matrixInspirationIsHypothesis !== false,
      noveltyReason: text(candidate?.noveltyReason, 500) || 'Sprawdza niewiadomą niewynikającą z istniejących pytań.',
      diversityReason: text(candidate?.diversityReason, 500) || 'Kandydat ma osobny semanticExplorationKey.',
      whyNotDuplicate: text(candidate?.whyNotDuplicate, 500) || 'Brak identycznego semanticKey w bieżącym zestawie.',
      questionPurpose: text(candidate?.questionPurpose, 500) || text(candidate?.intent, 500),
    }
  })

const expandCompactCombinedOutput = (output, input) => ({
  schemaVersion: output?.schemaVersion,
  tensionCandidates: expandCompactTensionCandidates(output?.tensionCandidates, input),
  questionCandidates: expandCompactQuestionCandidates(output?.questionCandidates, input),
})

const normalizedPhraseText = (value) => text(value)
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')

const presupposesUnclearTension = (candidate) => {
  const combinedText = normalizedPhraseText([
    candidate?.question,
    candidate?.intent,
    candidate?.reason,
    candidate?.uncertaintyToResolve,
    candidate?.contradictionHypothesis,
    candidate?.questionPurpose,
  ].filter(Boolean).join(' '))
  return /potwierdzone napiecie|potwierdzona sprzecznosc|potwierdzony konflikt|kluczowe napiecie|confirmed tension|confirmed contradiction|key tension|key conflict/.test(combinedText) ||
    /jakie kompromisy|jaki kompromis|ktore kompromisy|gotow\w* zaakceptowac|akceptowaln\w* kompromis|what compromises|acceptable compromise|willing to accept/.test(combinedText) ||
    /^jakie sa g[lł]owne ograniczenia\b/.test(normalizedPhraseText(candidate?.question))
}

const hasPolishSecondPersonPluralAddress = (candidate) => {
  const combinedText = normalizedPhraseText([
    candidate?.question,
    candidate?.intent,
    candidate?.reason,
    candidate?.uncertaintyToResolve,
    candidate?.contradictionHypothesis,
    candidate?.questionPurpose,
  ].filter(Boolean).join(' '))
  return /\b(wy|wasz\w*|wasz[aey]?\w*|waszym|wasze|wasza|wasz|mozecie|panstwo|panstwa)\b/.test(combinedText) ||
    /w\s+waszym\s+(projekcie|przypadku)|wasze\s+doswiadczenia|czy\s+mozecie/.test(combinedText)
}

const unverifiedTensionRefMap = ({ tensionCandidates = [], existingTensions = [] } = {}) => {
  const refs = new Map()
  const addRefs = (entry) => {
    for (const ref of [entry?.candidateId, entry?.id, entry?.semanticKey]) {
      const key = text(ref, 120)
      if (key) refs.set(key, entry)
    }
  }
  for (const candidate of Array.isArray(tensionCandidates) ? tensionCandidates : []) {
    if (candidate?.relevanceStatus !== 'relevant') addRefs(candidate)
  }
  for (const tension of Array.isArray(existingTensions) ? existingTensions : []) {
    if (tension?.relevanceStatus !== 'relevant') addRefs(tension)
  }
  return refs
}

const questionUnverifiedTension = (candidate, refs) => [candidate?.targetTensionCandidateId, candidate?.targetTensionId, candidate?.targetContradictionId]
  .map((ref) => refs.get(text(ref, 120)))
  .find(Boolean) || null

const verificationQuestionForUnclearTension = ({ candidate, tension, language }) => {
  const sideA = text(tension?.sideA, 120)
  const sideB = text(tension?.sideB, 120)
  if (language === 'pl') {
    const question = sideA && sideB
      ? `Czy w tym przypadku ${sideA} rzeczywiście utrudnia ${sideB}? Jeśli tak, z czego to wynika?`
      : 'Czy ta hipoteza napięcia rzeczywiście ma tu zastosowanie? Jeśli tak, z czego to wynika?'
    return {
      ...candidate,
      question,
      intent: 'Sprawdzić, czy hipoteza napięcia rzeczywiście dotyczy tego przypadku.',
      reason: 'Sprawdza, czy relacja między potwierdzonymi wymaganiami ma konkretne znaczenie.',
      uncertaintyToResolve: 'Czy mechanizm napięcia rzeczywiście występuje w tym przypadku.',
      targetType: 'contradiction_probe',
      contradictionHypothesis: 'Hipoteza napięcia do weryfikacji.',
      questionPurpose: 'Zweryfikować mechanizm przed przejściem do dalszych decyzji projektowych.',
    }
  }
  const question = sideA && sideB
    ? `Do ${sideA} and ${sideB} actually conflict in this project? If so, what causes that conflict here?`
    : 'Does this tension hypothesis actually apply in this project? If so, what causes it?'
  return {
    ...candidate,
    question,
    intent: 'Check whether the tension hypothesis actually applies to this project.',
    reason: 'Verifies whether the relationship between confirmed requirements has case-specific relevance.',
    uncertaintyToResolve: 'Whether the tension mechanism actually occurs in this project.',
    targetType: 'contradiction_probe',
    contradictionHypothesis: 'Tension hypothesis to verify.',
    questionPurpose: 'Verify the mechanism before moving to further project decisions.',
  }
}

const repairQuestionsThatPresupposeUnclearTensions = ({ questionCandidates = [], tensionCandidates = [], existingTensions = [], language = 'pl' } = {}) => {
  const refs = unverifiedTensionRefMap({ tensionCandidates, existingTensions })
  const candidates = []
  const repaired = []
  for (const [index, candidate] of (Array.isArray(questionCandidates) ? questionCandidates : []).entries()) {
    const tension = questionUnverifiedTension(candidate, refs)
    const shouldRepair = tension && (
      presupposesUnclearTension(candidate) ||
      (language === 'pl' && hasPolishSecondPersonPluralAddress(candidate))
    )
    if (shouldRepair) {
      const repairedCandidate = verificationQuestionForUnclearTension({ candidate, tension, language })
      repaired.push({ index, candidate: repairedCandidate, repairReason: 'UNCLEAR_TENSION_QUESTION_REFRAMED_AS_MECHANISM_VERIFICATION' })
      candidates.push(repairedCandidate)
      continue
    }
    candidates.push(candidate)
  }
  return { candidates, repaired }
}

export const buildEngine2TensionPanelQuestionInput = (input) => ({
  language: input.language,
  contradictionMatrixReference: input.contradictionMatrixReference || buildEngine2ContradictionMatrixReference(),
  confirmedFindings: (Array.isArray(input.confirmedFindings) ? input.confirmedFindings : [])
    .map((finding) => ({
      id: text(finding?.id, 120),
      semanticKey: text(finding?.semanticKey, 120),
      text: text(finding?.displayText || finding?.text || finding?.content, 900),
      subject: text(finding?.subject, 80) || null,
      perspective: text(finding?.perspective, 80) || null,
      sourceMessageIds: idArray(finding?.sourceMessageIds),
    }))
    .filter((finding) => finding.id && finding.text),
  recentUserDerivedMechanismFindings: recentUserDerivedMechanismFindings(input),
  recentConversation: recentConversation(input.history),
  latestUserAnswer: latestUserAnswer(input),
  existingContradictions: (Array.isArray(input.contradictions) ? input.contradictions : [])
    .map((contradiction) => ({
      id: text(contradiction?.id, 120),
      semanticKey: text(contradiction?.semanticKey, 120),
      status: text(contradiction?.status, 80),
      description: text(contradiction?.description, 320),
      sideA: text(contradiction?.sideA, 180) || null,
      sideB: text(contradiction?.sideB, 180) || null,
      sourceFindingIds: idArray(contradiction?.sourceFindingIds || contradiction?.findingIds),
    }))
    .filter((contradiction) => contradiction.id || contradiction.semanticKey || contradiction.description),
  existingTensions: (Array.isArray(input.tensions) ? input.tensions : [])
    .map((tension) => ({
      id: text(tension?.id, 120),
      semanticKey: text(tension?.semanticKey, 120),
      status: text(tension?.lifecycleStatus, 80) || 'detected',
      evidenceStatus: text(tension?.evidenceStatus, 80) || 'detected',
      relevanceStatus: text(tension?.relevanceStatus, 80) || 'unclear',
      description: text(tension?.description, 320),
      semanticClusterId: text(tension?.semanticClusterId, 120) || null,
      duplicateOfTensionId: text(tension?.duplicateOfTensionId, 120) || null,
    }))
    .filter((tension) => tension.id || tension.semanticKey || tension.description),
  existingTensionClusters: (Array.isArray(input.tensionClusters) ? input.tensionClusters : [])
    .map((cluster) => ({
      id: text(cluster?.id, 120),
      title: text(cluster?.title || cluster?.label, 140) || null,
      semanticKey: text(cluster?.semanticKey, 120) || null,
      tensionIds: idArray(cluster?.tensionIds),
    }))
    .filter((cluster) => cluster.id),
  questionHistory: (Array.isArray(input.questions) ? input.questions : [])
    .slice(-30)
    .map(questionLedgerEntry),
  guidanceForNextQuestions: text(input.guidanceForNextQuestions, 900) || null,
  readinessGuidance: input.readinessGuidance && typeof input.readinessGuidance === 'object' ? {
    criticalMissing: (Array.isArray(input.readinessGuidance.criticalMissing) ? input.readinessGuidance.criticalMissing : [])
      .map((entry) => text(entry, 160)).filter(Boolean).slice(0, 3),
    incompleteComponents: (Array.isArray(input.readinessGuidance.incompleteComponents) ? input.readinessGuidance.incompleteComponents : [])
      .map((entry) => text(entry, 80)).filter(Boolean).slice(0, 6),
  } : null,
})

const modelInput = (input) => JSON.stringify(buildEngine2TensionPanelQuestionInput(input))
const finishReason = (attempt) =>
  text(attempt?.meta?.finishReason || attempt?.meta?.providerDiagnostics?.finishReason, 80) || null
const outputTokensUsed = (attempt) => Number(attempt?.meta?.tokens?.output || 0)
const isOutputTokenLimitTruncation = (attempt) => {
  const reason = finishReason(attempt)
  if (reason) return ['length', 'max_tokens', 'output_limit'].includes(reason)
  return attempt?.meta?.errorCategory === 'PARSE_ERROR' &&
    outputTokensUsed(attempt) >= Number(attempt?.maxOutputTokens || 0)
}

const runCombinedAttempt = async ({
  input,
  serializedInput,
  apiKey,
  aiSupportEnabled,
  rateLimiter,
  rateLimitKey,
  runTask,
}) => {
  let rawOutput = null
  const result = await runTask({
    apiKey,
    aiSupportEnabled,
    task: 'engine2-tension-panel-questions',
    input: serializedInput,
    language: input.language === 'pl' ? 'Polish' : 'English',
    taskInstructions: `Return tensionCandidates from broad discovery and exactly three questionCandidates. Keep tension discovery independent from the three-question limit.`,
    parseResponse: parseObject,
    fallbackData: null,
    skipPreprocess: true,
    useDefaultModelWhenSkippingPreprocess: true,
    maxOutputTokens: ENGINE2_TENSION_PANEL_QUESTION_OUTPUT_TOKENS,
    maxInputChars: 45_000,
    temperature: 0.12,
    timeoutMs: ENGINE2_TENSION_PANEL_QUESTION_TIMEOUT_MS,
    responseFormat: ENGINE2_TENSION_PANEL_QUESTION_RESPONSE_FORMAT,
    systemPrompt: ENGINE2_TENSION_PANEL_QUESTION_SYSTEM_PROMPT,
    rateLimiter,
    rateLimitKey,
    onRawResponse: ({ content }) => { rawOutput = content },
  })
  return { ...result, rawOutput, maxOutputTokens: ENGINE2_TENSION_PANEL_QUESTION_OUTPUT_TOKENS }
}

const tensionQuestionRefs = ({ output, input }) => {
  const detectionOutput = canonicalizeEngine2ContradictionDetectionOutput({
    schemaVersion: ENGINE2_CONTRADICTION_DETECTION_SCHEMA_VERSION,
    contradictionChanges: [],
    tensionCandidates: output?.tensionCandidates || [],
  })
  const candidateRefs = detectionOutput.tensionCandidates.flatMap((candidate) => [
    candidate.candidateId,
    candidate.semanticKey,
  ]).filter(Boolean)
  const existingTensionRefs = (Array.isArray(input.tensions) ? input.tensions : []).flatMap((tension) => [
    text(tension?.id, 120),
    text(tension?.semanticKey, 120),
  ]).filter(Boolean)
  return [...new Set([...candidateRefs, ...existingTensionRefs])]
}

const questionValidationContext = ({ output, input }) => {
  const tensionRefs = tensionQuestionRefs({ output, input })
  const tensionContradictionRefs = tensionRefs.map((ref) => ({
    id: ref,
    semanticKey: ref,
    status: 'active',
    description: `Tension reference ${ref}`,
  }))
  return {
    allFindings: input.allFindings,
    questions: input.questions,
    activeContradictions: [...(input.activeContradictions || input.contradictions || []), ...tensionContradictionRefs],
    contradictions: [...(input.contradictions || []), ...tensionContradictionRefs],
    language: input.language,
  }
}

export const mapEngine2QuestionTensionReferences = ({
  questionCandidates = [],
  appliedTensionCandidates = [],
  existingTensions = [],
} = {}) => {
  const candidateIdToTensionId = new Map()
  const semanticKeyToTensionId = new Map()
  for (const applied of Array.isArray(appliedTensionCandidates) ? appliedTensionCandidates : []) {
    const candidate = applied?.candidate || {}
    const assignedTensionId = text(applied?.assignedTensionId, 120)
    if (!assignedTensionId) continue
    for (const ref of [candidate.candidateId, candidate.semanticKey]) {
      const key = text(ref, 120)
      if (key) candidateIdToTensionId.set(key, assignedTensionId)
    }
    const semanticKey = text(candidate.semanticKey, 120)
    if (semanticKey) semanticKeyToTensionId.set(semanticKey, assignedTensionId)
  }
  for (const tension of Array.isArray(existingTensions) ? existingTensions : []) {
    const id = text(tension?.id, 120)
    const semanticKey = text(tension?.semanticKey, 120)
    if (id) candidateIdToTensionId.set(id, id)
    if (semanticKey && id) semanticKeyToTensionId.set(semanticKey, id)
  }
  return (Array.isArray(questionCandidates) ? questionCandidates : []).map((candidate) => {
    const targetTensionRef = text(candidate?.targetTensionId ?? candidate?.targetTensionCandidateId, 120)
    const mappedTensionId = targetTensionRef
      ? candidateIdToTensionId.get(targetTensionRef) || semanticKeyToTensionId.get(targetTensionRef) || null
      : null
    return {
      ...candidate,
      targetContradictionId: mappedTensionId || text(candidate?.targetContradictionId, 120) || null,
      targetTensionId: mappedTensionId || text(candidate?.targetTensionId, 120) || null,
      targetTensionCandidateId: text(candidate?.targetTensionCandidateId, 120) || null,
    }
  })
}

export const generateEngine2TensionPanelQuestions = async ({
  input, apiKey, aiSupportEnabled, rateLimiter = null, rateLimitKey = null, runTask = runLlmTask,
}) => {
  const startedAt = Date.now()
  const builtInput = buildEngine2TensionPanelQuestionInput(input)
  const serializedInput = JSON.stringify(builtInput)
  const attempts = []
  const first = await runCombinedAttempt({
    input, serializedInput, apiKey, aiSupportEnabled, rateLimiter, rateLimitKey, runTask,
  })
  attempts.push(first)
  const result = attempts.at(-1)
  const rawOutput = result.ok && isObject(result.data) ? result.data : {}
  const expandedOutput = result.ok ? expandCompactCombinedOutput(rawOutput, input) : {}
  const schemaErrors = []
  if (result.ok && rawOutput.schemaVersion !== ENGINE2_TENSION_PANEL_QUESTION_SCHEMA_VERSION) {
    schemaErrors.push(`schemaVersion must equal ${ENGINE2_TENSION_PANEL_QUESTION_SCHEMA_VERSION}`)
  }
  if (!result.ok && result.meta?.errorCategory === 'PARSE_ERROR') {
    schemaErrors.push(isOutputTokenLimitTruncation(result)
      ? 'PARSE_ERROR_AFTER_OUTPUT_TRUNCATION'
      : 'response is not valid structured JSON')
  } else if (!result.ok) {
    schemaErrors.push(result.meta?.errorCategory || 'combined tension panel question generation failed')
  }
  const tensionValidation = result.ok
    ? validateEngine2ContradictionDetectionOutput({
        schemaVersion: ENGINE2_CONTRADICTION_DETECTION_SCHEMA_VERSION,
        contradictionChanges: [],
        tensionCandidates: expandedOutput.tensionCandidates || [],
      }, {
        findings: input.allFindings,
        contradictions: input.contradictions,
        history: input.history,
        questions: input.questions,
        existingTensions: input.tensions,
        latestUserAnswer: builtInput.latestUserAnswer,
        language: input.language,
      })
    : { ok: false, errors: schemaErrors, output: { tensionCandidates: [] } }
  const questionContext = result.ok ? questionValidationContext({ output: rawOutput, input }) : {}
  const questionValidation = result.ok
    ? validateEngine2PanelQuestions({
        schemaVersion: ENGINE2_PANEL_QUESTION_SCHEMA_VERSION,
        questionCandidates: expandedOutput.questionCandidates || [],
      }, questionContext)
    : { ok: false, errors: schemaErrors, output: { questionCandidates: [] } }
  const partialQuestionSelection = result.ok
    ? selectValidEngine2PanelQuestionCandidates({
        schemaVersion: ENGINE2_PANEL_QUESTION_SCHEMA_VERSION,
        questionCandidates: expandedOutput.questionCandidates || [],
      }, questionContext)
    : { valid: [], invalid: [], skipped: [], output: null }
  const canonicalTensions = result.ok ? tensionValidation.output?.tensionCandidates || [] : []
  const relevanceDecisions = canonicalTensions.map((candidate, index) => ({
    index,
    candidateId: candidate.candidateId || null,
    semanticKey: candidate.semanticKey || null,
    requestedRelevanceStatus: candidate.relevanceDiagnostics?.requestedRelevanceStatus || candidate.relevanceStatus || 'unclear',
    appliedRelevanceStatus: candidate.relevanceStatus || 'unclear',
    relevanceEvidencePresent: Boolean(candidate.relevanceEvidence),
    evidenceSourceMessageIds: candidate.relevanceEvidence?.sourceMessageIds || [],
    relevanceDemoted: Boolean(candidate.relevanceDiagnostics?.relevanceDemoted),
    demotionReason: candidate.relevanceDiagnostics?.demotionReason || null,
    identityResolutionPath: candidate.relevanceDiagnostics?.identityResolutionPath || candidate.identityResolutionPath || null,
    resolvedExistingTensionId: candidate.relevanceDiagnostics?.resolvedExistingTensionId || candidate.resolvedExistingTensionId || null,
  }))
  const rawRelevantCount = relevanceDecisions.filter((entry) => entry.requestedRelevanceStatus === 'relevant').length
  const appliedRelevantCount = relevanceDecisions.filter((entry) => entry.appliedRelevanceStatus === 'relevant').length
  const relevanceDemotedCount = relevanceDecisions.filter((entry) => entry.relevanceDemoted).length
  const canonicalQuestions = result.ok
    ? canonicalizeEngine2PanelQuestions({ questionCandidates: expandedOutput.questionCandidates || [] }).questionCandidates
    : []
  const diversified = questionValidation.ok
    ? diversifyEngine2PanelQuestionCandidates(canonicalQuestions, questionContext)
    : partialQuestionSelection.diversification || { candidates: partialQuestionSelection.valid, skipped: [], needsContradictionQuestion: false, hasContradictionQuestion: false }
  const questionWordingRepair = repairQuestionsThatPresupposeUnclearTensions({
    questionCandidates: diversified.candidates,
    tensionCandidates: canonicalTensions,
    existingTensions: input.tensions,
    language: input.language,
  })
  const selectedDiversified = { ...diversified, candidates: questionWordingRepair.candidates }
  const questionSetDiversity = buildEngine2QuestionSetDiversityCheck(selectedDiversified.candidates)
  const questionCandidates = selectedDiversified.candidates.slice(0, 3)
  const questionCandidateCount = Array.isArray(rawOutput.questionCandidates) ? rawOutput.questionCandidates.length : 0
  const ok = Boolean(result.ok && questionCandidates.length > 0 && schemaErrors.length === 0)
  return {
    ok,
    tensionCandidates: result.ok ? canonicalTensions : [],
    questionCandidates: ok ? questionCandidates : [],
    output: {
      schemaVersion: ENGINE2_TENSION_PANEL_QUESTION_SCHEMA_VERSION,
      tensionCandidates: result.ok ? canonicalTensions : [],
      questionCandidates: ok ? questionCandidates : [],
    },
    validation: {
      ok: schemaErrors.length === 0 && tensionValidation.ok && questionValidation.ok,
      errors: [...schemaErrors, ...(tensionValidation.errors || []), ...(questionValidation.errors || [])],
      sections: {
        response: { ok: schemaErrors.length === 0, errors: schemaErrors },
        tensionCandidates: tensionValidation,
        questionCandidates: questionValidation,
      },
    },
    partialValidation: {
      tension: {
        validCandidateCount: canonicalTensions.length,
        invalidCandidateCount: 0,
        errors: tensionValidation.errors || [],
        relevanceDecisions,
        rawRelevantCount,
        appliedRelevantCount,
        relevanceDemotedCount,
        unclearCount: relevanceDecisions.filter((entry) => entry.appliedRelevanceStatus === 'unclear').length,
        activeCount: canonicalTensions.filter((candidate) =>
          candidate.evidenceStatus === 'supported' && candidate.relevanceStatus === 'relevant'
        ).length,
      },
      questions: {
        validCandidateCount: partialQuestionSelection.valid.length,
        invalidCandidateCount: partialQuestionSelection.invalid.length,
        invalidCandidates: partialQuestionSelection.invalid,
        repairedCandidateCount: questionWordingRepair.repaired.length,
        repairedCandidates: questionWordingRepair.repaired,
        skippedCandidateCount: (partialQuestionSelection.skipped || []).length,
        skippedCandidates: partialQuestionSelection.skipped || [],
        semanticDiversification: selectedDiversified,
        ...questionSetDiversity,
      },
    },
    attempts: attempts.map((attempt) => ({
      ok: attempt.ok,
      rawOutput: attempt.rawOutput,
      parsedOutput: attempt.data || null,
      validation: attempt === result ? { tensionValidation, questionValidation, schemaErrors } : null,
      meta: attempt.meta,
      maxOutputTokens: attempt.maxOutputTokens,
    })),
    meta: {
      startedAt,
      finishedAt: Date.now(),
      durationMs: Date.now() - startedAt,
      inputBytes: Buffer.byteLength(serializedInput, 'utf8'),
      inputHash: inputHash(serializedInput),
      inputPreview: serializedInput.slice(0, 800),
      outputBytes: Buffer.byteLength(String(result.rawOutput || ''), 'utf8'),
      attemptCount: attempts.length,
      timeoutMs: ENGINE2_TENSION_PANEL_QUESTION_TIMEOUT_MS,
      providerCalls: attempts.filter((attempt) => attempt?.meta?.providerCalled !== false).length,
      tokens: attempts.reduce((sum, attempt) => ({
        input: sum.input + Number(attempt?.meta?.tokens?.input || 0),
        cachedInput: sum.cachedInput + Number(attempt?.meta?.tokens?.cachedInput || attempt?.meta?.tokens?.cached_input || attempt?.meta?.tokens?.cached_input_tokens || 0),
        output: sum.output + Number(attempt?.meta?.tokens?.output || 0),
        total: sum.total + Number(attempt?.meta?.tokens?.total || 0),
      }), { input: 0, cachedInput: 0, output: 0, total: 0 }),
      modelUsed: result.meta?.modelUsed || result.meta?.attemptedModel || null,
      providerRequestIds: attempts.map((attempt) => attempt?.meta?.providerRequestId).filter(Boolean),
      providerAttemptUsage: attempts.map((attempt) => attempt?.meta || {}),
      providerDiagnostics: result.meta?.providerDiagnostics || null,
      providerCallStartedAt: result.meta?.providerCallStartedAt || null,
      providerCallResolvedAt: result.meta?.providerCallResolvedAt || null,
      providerCallAbortedAt: result.meta?.providerCallAbortedAt || null,
      abortReason: result.meta?.abortReason || null,
      timeoutSource: result.meta?.timeoutSource || null,
      finishReason: finishReason(result),
      outputTokenLimit: ENGINE2_TENSION_PANEL_QUESTION_OUTPUT_TOKENS,
      outputTokensUsed: outputTokensUsed(result),
      outputTokenLimitReached: isOutputTokenLimitTruncation(result),
      responseTruncated: isOutputTokenLimitTruncation(result),
      responseFormatName: result.meta?.responseFormatName || ENGINE2_TENSION_PANEL_QUESTION_RESPONSE_FORMAT.json_schema.name,
      errorCategory: ok ? null : result.meta?.errorCategory || schemaErrors[0] || 'TENSION_PANEL_QUESTION_GENERATION_FAILED',
      candidateExtractionStatus: result.ok ? 'completed' : isOutputTokenLimitTruncation(result) ? 'truncated' : 'parse_failed',
      repairRetry: false,
      outputHash: hash(result.rawOutput || ''),
      rawTensionCandidateCount: Array.isArray(rawOutput.tensionCandidates) ? rawOutput.tensionCandidates.length : 0,
      acceptedTensionCandidateCount: canonicalTensions.length,
      relevanceDecisions,
      rawRelevantCount,
      appliedRelevantCount,
      relevanceDemotedCount,
      unclearCount: relevanceDecisions.filter((entry) => entry.appliedRelevanceStatus === 'unclear').length,
      activeCount: canonicalTensions.filter((candidate) =>
        candidate.evidenceStatus === 'supported' && candidate.relevanceStatus === 'relevant'
      ).length,
      questionCandidateCount,
      appliedQuestionCount: questionCandidates.length,
      validationFailuresBySection: {
        response: schemaErrors,
        tensionCandidates: tensionValidation.errors || [],
        questionCandidates: questionValidation.errors || [],
      },
      broadDiscoveryCandidateCount: Array.isArray(rawOutput.tensionCandidates) ? rawOutput.tensionCandidates.length : 0,
      selectedQuestionTargetCount: questionCandidates.filter((candidate) =>
        candidate.targetTensionCandidateId || candidate.targetTensionId || candidate.targetContradictionId
      ).length,
      questionSelectionDidNotTruncateDiscovery: (Array.isArray(rawOutput.tensionCandidates) ? rawOutput.tensionCandidates.length : 0) >=
        questionCandidates.filter((candidate) => candidate.targetTensionCandidateId || candidate.targetTensionId || candidate.targetContradictionId).length,
      ...questionSetDiversity,
    },
  }
}
