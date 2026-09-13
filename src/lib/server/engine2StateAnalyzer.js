import { createHash } from 'node:crypto'
import { runLlmTask } from '../../../llm/llmRouter.mjs'
import {
  buildEngine2ReferenceTransport, engine2AliasResponseSchema,
  resolveEngine2ReferenceOutput, validateEngine2StructuredValue,
} from './engine2ReferenceCatalog.js'

export const ENGINE2_STATE_ANALYSIS_SCHEMA_VERSION = 'engine2.state_analysis.v2'
export const ENGINE2_STATE_ANALYSIS_TIMEOUT_MS = 35_000
export const ENGINE2_STATE_ANALYSIS_OUTPUT_TOKENS = 3600
export const ENGINE2_STATE_ANALYZER_FLAG = 'ENGINE2_CANONICAL_STATE_ANALYZER'

const text = (value, max = 0) => {
  const normalized = String(value ?? '').replace(/\s+/g, ' ').trim()
  return max > 0 ? normalized.slice(0, max) : normalized
}
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const parseObject = (raw) => { try { const parsed = JSON.parse(raw); return isObject(parsed) ? parsed : null } catch { return null } }
const hash = (value) => createHash('sha256').update(String(value ?? '')).digest('hex').slice(0, 24)
const idArray = (value, max = 24) => [...new Set((Array.isArray(value) ? value : [])
  .map((entry) => text(entry, 120))
  .filter(Boolean))]
  .slice(0, max)
const normalizeKey = (value) => text(value, 120)
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '_')
  .replace(/^_+|_+$/g, '')
  .slice(0, 120)

const stringIdArray = {
  type: 'array',
  maxItems: 24,
  items: { type: 'string', minLength: 1, maxLength: 120 },
}

const durableTensionIdSchema = {
  type: 'string',
  minLength: 1,
  maxLength: 120,
  pattern: '^engine2-tension-[A-Za-z0-9_-]+$',
}

const questionIntentKindSchema = {
  type: 'string',
  enum: ['test_tension', 'specify_constraint', 'obtain_evidence', 'set_priority', 'describe_context'],
}

const questionFacetKindSchema = {
  type: 'string',
  enum: [
    'existence', 'boundary', 'minimum_value', 'maximum_value', 'change_allowed',
    'observed_result', 'measurement_method', 'usage_condition', 'priority',
  ],
}

const findingSubjectRefSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'findingId'],
  properties: {
    kind: { type: 'string', const: 'finding' },
    findingId: { type: 'string', minLength: 1, maxLength: 120 },
  },
}

const findingPairSubjectRefSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'findingIds'],
  properties: {
    kind: { type: 'string', const: 'finding_pair' },
    findingIds: { type: 'array', minItems: 2, maxItems: 2, items: findingSubjectRefSchema.properties.findingId },
  },
}

const tensionSubjectRefSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'side', 'findingId'],
  properties: {
    kind: { type: 'string', const: 'tension' },
    side: { type: ['string', 'null'], enum: ['sideA', 'sideB', 'both', null] },
    findingId: { type: 'null' },
  },
}

const questionSubjectRefSchema = {
  anyOf: [findingSubjectRefSchema, findingPairSubjectRefSchema, tensionSubjectRefSchema],
}

const tensionChangeSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'operation', 'targetTensionId', 'status', 'sideA', 'sideB', 'mechanism',
    'sourceFindingIds', 'evidenceMessageIds', 'evidenceQuestionIds', 'reason',
  ],
  properties: {
    operation: { type: 'string', enum: ['update', 'dismiss'] },
    targetTensionId: durableTensionIdSchema,
    status: { type: 'string', enum: ['hypothesis', 'confirmed', 'dismissed'] },
    sideA: { type: 'string', minLength: 1, maxLength: 220 },
    sideB: { type: 'string', minLength: 1, maxLength: 220 },
    mechanism: { type: ['string', 'null'], maxLength: 600 },
    sourceFindingIds: stringIdArray,
    evidenceMessageIds: stringIdArray,
    evidenceQuestionIds: stringIdArray,
    reason: { type: 'string', minLength: 1, maxLength: 400 },
  },
}

const explorationCreateTensionSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['mode', 'targetTensionId', 'status', 'coreSideAFindingId', 'coreSideBFindingId', 'mechanism', 'reason', 'hypothesisStrength', 'whySpecificToThisPair', 'missingEvidence'],
  properties: {
    mode: { type: 'string', const: 'create' },
    targetTensionId: { type: 'null' },
    status: { type: 'string', const: 'hypothesis' },
    coreSideAFindingId: { type: 'string', minLength: 1, maxLength: 120 },
    coreSideBFindingId: { type: 'string', minLength: 1, maxLength: 120 },
    mechanism: { type: 'string', minLength: 1, maxLength: 600 },
    reason: { type: 'string', minLength: 1, maxLength: 400 },
    hypothesisStrength: { type: 'string', enum: ['strong', 'plausible'] },
    whySpecificToThisPair: { type: 'string', minLength: 1, maxLength: 400 },
    missingEvidence: { type: ['string', 'null'], minLength: 1, maxLength: 320 },
  },
}

const explorationExistingTensionSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['mode', 'targetTensionId'],
  properties: {
    mode: { type: 'string', const: 'existing' },
    targetTensionId: durableTensionIdSchema,
  },
}

const explorationRefineTensionSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['mode', 'targetTensionId', 'mechanism', 'hypothesisStrength', 'whySpecificToThisPair', 'missingEvidence', 'reason'],
  properties: {
    mode: { type: 'string', const: 'refine' },
    targetTensionId: durableTensionIdSchema,
    mechanism: explorationCreateTensionSchema.properties.mechanism,
    hypothesisStrength: explorationCreateTensionSchema.properties.hypothesisStrength,
    whySpecificToThisPair: explorationCreateTensionSchema.properties.whySpecificToThisPair,
    missingEvidence: explorationCreateTensionSchema.properties.missingEvidence,
    reason: explorationCreateTensionSchema.properties.reason,
  },
}

const explorationCandidateSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['groundedInFindingIds', 'tension', 'uncertainty', 'question'],
  properties: {
    groundedInFindingIds: stringIdArray,
    tension: { anyOf: [explorationCreateTensionSchema, explorationExistingTensionSchema, explorationRefineTensionSchema, { type: 'null' }] },
    uncertainty: {
      type: 'object',
      additionalProperties: false,
      required: ['key', 'description'],
      properties: {
        key: { type: 'string', minLength: 1, maxLength: 120 },
        description: { type: 'string', minLength: 1, maxLength: 320 },
      },
    },
    question: {
      type: ['object', 'null'],
      additionalProperties: false,
      required: ['text', 'reason', 'intentKind', 'facetKind', 'subjectRef'],
      properties: {
        text: { type: 'string', minLength: 1, maxLength: 320 },
        reason: { type: 'string', minLength: 1, maxLength: 400 },
        intentKind: questionIntentKindSchema,
        facetKind: questionFacetKindSchema,
        subjectRef: questionSubjectRefSchema,
      },
    },
  },
}

export const ENGINE2_STATE_ANALYSIS_BACKEND_RESPONSE_FORMAT = {
  type: 'json_schema',
  json_schema: {
    name: 'engine2_state_analysis',
    strict: true,
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['schemaVersion', 'tensionChanges', 'explorationCandidates'],
      properties: {
        schemaVersion: { type: 'string', const: ENGINE2_STATE_ANALYSIS_SCHEMA_VERSION },
        tensionChanges: { type: 'array', maxItems: 12, items: tensionChangeSchema },
        explorationCandidates: { type: 'array', items: explorationCandidateSchema },
      },
    },
  },
}

export const ENGINE2_STATE_ANALYSIS_RESPONSE_FORMAT = {
  ...ENGINE2_STATE_ANALYSIS_BACKEND_RESPONSE_FORMAT,
  json_schema: {
    ...ENGINE2_STATE_ANALYSIS_BACKEND_RESPONSE_FORMAT.json_schema,
    schema: engine2AliasResponseSchema(ENGINE2_STATE_ANALYSIS_BACKEND_RESPONSE_FORMAT.json_schema.schema),
  },
}

export const ENGINE2_STATE_ANALYSIS_SYSTEM_PROMPT = `You are Engine 2's canonical semantic state analyzer and the only semantic owner for this canonical path.
Do not evaluate report readiness. Do not generate findings. Do not use semantic keys, fingerprints or clusters for identity.

Question selection:
Determine everything currently known from the whole conversation and confirmed state, incorporate the latest accepted findings, and mark answered uncertainties as resolved.
When a panel is requested, select exactly 3 highest-information questions before analyzing tensions.

First identify the three pieces of information whose answers would most reduce
uncertainty about the problem and its important constraints.

A useful question does not require an admitted tension.

Do not create a tension in order to justify, target or explain a question.

Prefer questions that establish concrete facts, boundaries, constraints,
priorities, interfaces, measurable limits, operating conditions or evidence.

Avoid generic questions such as asking whether two requirements are compatible
when the user does not yet have the facts needed to answer that directly.

Use the whole unresolved state, not only potential tension pairs. Questions may use tension=null.
The 3 questions should concern meaningfully distinct issues. Do not define diversity through semanticKey equality.
Do not ask again for information already present in conversation, confirmed findings or confirmed mechanisms.
A question testing a possible relationship must permit evidence against the conflict, not presuppose it exists.
Without a panel request, skip question selection.

Tension admission:
After question selection, independently evaluate existing tensions and all materially plausible, non-generic constraint relationships. Refine existing tensions rather than duplicate them.
There is no minimum, target count or three-tension quota. Do not force 3 tension probes.
Before creating each new tension, decide whether the current confirmed facts justify admitting the causal relationship.

Do not search for a plausible mechanism merely because two requirements could
conflict in some implementation.

Admit a new tension only when the current confirmed session facts already
provide a specific causal basis for the relationship, or when the relationship
follows from a generally applicable physical/technical constraint without
inventing an implementation choice.

If a mechanism requires assuming an unprovided material, technology, process,
architecture, tooling concept, supplier, design concept or other implementation
choice, do not create the tension.

The area may still be explored through one of the three questions with
tension=null.

Zero new tensions is a valid and successful result.

- A new finding does not automatically mean a new tension.
- A tension hypothesis exists only when tightening one confirmed requirement creates a credible and specific mechanism that materially makes another confirmed requirement harder to satisfy, without assuming an implementation choice not provided by the user.
- Reject generic mechanisms such as "may cost more", "may require more testing" or "may extend development", and mechanisms dependent on invented implementation choices. Low weight does not imply expensive materials. Unchanged customer equipment does not itself imply extra testing or longer development.
- Before emitting a tension, apply the substitution test: if replacing one side with several unrelated confirmed requirements leaves essentially the same mechanism valid, reject the tension as generic. Do not emit rejected pairings as tensions.

Existing tension decisions:
existing:
use when new information does not materially change the semantic interpretation.

refine:
use when new confirmed information changes mechanism, hypothesisStrength,
whySpecificToThisPair or missingEvidence while the core pair remains the same.

dismiss:
use only when confirmed information shows that the proposed causal mechanism
does not apply or that the relationship itself was mistaken.

Learning where a tension is constrained, managed or avoided does not by itself
mean that the tension should be dismissed.

Tension justification:
Only after admitting a new tension, generate mechanism, hypothesisStrength, whySpecificToThisPair and missingEvidence.
These fields describe an admitted relationship; do not use them to justify a pair selected before admission.
missingEvidence must not justify a mechanism whose existence is speculative. Do not disguise an invented solution as missing evidence.
- Explain the direction: tightening sideA -> specific causal mechanism -> material difficulty satisfying sideB. Mere association is not a tension.
- hypothesisStrength=strong means the specific collision mechanism is supported by current session facts. hypothesisStrength=plausible means a specific conditional mechanism with a clearly identified missing fact needed to confirm or reject it; missingEvidence must name that fact.
- Both strong and plausible creates have status=hypothesis. Never promote strong to confirmed automatically. Existing lifecycle confirmation rules are unchanged.
- Confirm tensions only when user-confirmed project-specific evidence explains how/why the two sides constrain each other.
- mechanism must be non-empty. whySpecificToThisPair must explain what ties this causal mechanism to these requirements and session facts, not merely repeat the pair names. Write concise causal statements, not repeated descriptions.

Output formatting:
Return strict JSON with schemaVersion, lifecycle-only tensionChanges, and explorationCandidates.
All entity references, including fields named Id/Ids, use only request-local aliases from referenceAliasesByType: F for findings, T for tensions, M for messages, Q for questions. Input entity id fields contain these aliases. They expire after this response; canonical backend IDs are not part of this transport contract.
explorationCandidates has variable length: exactly 3 candidates have question != null for a requested panel; other admitted tensions have question=null. Without a panel request, question may be null for every tension.
After independent tension analysis, attach selected questions only to the final post-update tension state when applicable; otherwise use tension=null. Do not invent or retain a tension to support a selected question.
- tensionChanges is only for lifecycle-only update or dismiss of existing tensions. Do not put create operations in tensionChanges.
- For tensionChanges update or dismiss, targetTensionId must be an existing tension alias.
- Lifecycle operations must repeat the existing sideA, sideB and mechanism unchanged. Semantic changes require an explicit refine in a separate delta.
- All new admitted tensions belong inside explorationCandidates[].tension with mode=create, including tensions not selected for this panel (question=null).
- explorationCandidates[].tension.mode=create must set targetTensionId=null and include status=hypothesis, coreSideAFindingId, coreSideBFindingId, mechanism, reason, hypothesisStrength, whySpecificToThisPair and missingEvidence. The backend derives sideA/sideB text from those confirmed findings.
- explorationCandidates[].tension.mode=existing must set targetTensionId to an existing tension alias and must not include sideA, sideB, mechanism or status.
- explorationCandidates[].tension.mode=refine must contain only mode, targetTensionId, mechanism, hypothesisStrength, whySpecificToThisPair, missingEvidence and reason. The target must have resolved identity; grounding must include both of its existing core finding IDs. Refine replaces semantic content, preserves core pair, direction and lifecycle, and may strengthen or weaken hypothesisStrength. plausible requires non-empty missingEvidence; strong requires missingEvidence=null. Do not combine refine with a lifecycle operation or another refine for the same target in one delta. Duplicate create only merges evidence and never refines semantic content.
- Put grounding once at explorationCandidates[].groundedInFindingIds. Do not repeat grounding inside uncertainty or question.
- uncertainty contains only key and description. Use distinct uncertainty keys across candidates; these identify uncertainties, not cross-candidate references.
- question is null or contains only text, reason, intentKind, facetKind and subjectRef. For context/finding-gap or pair-level exploration questions set tension=null, without inventing a tension. tension and question cannot both be null.
- If a question explores one confirmed finding, use subjectRef={kind:"finding",findingId:<confirmed finding alias>}.
- If a question explores the relationship between two confirmed findings without admitting a tension, use subjectRef={kind:"finding_pair",findingIds:[<confirmed finding alias>,<different confirmed finding alias>]}.
- Include every subject finding ID in groundedInFindingIds. Neither finding nor finding_pair has a side field. Do not create a tension merely to represent a pair-level exploration question. Without suitable confirmed finding anchors, omit that question.
- Use subjectRef={kind:"tension",side:<sideA|sideB|both|null>,findingId:null} only when the question refers to an existing/admitted tension and its sides. Never use free text, uncertainty.key, question text, turnId or sourceMessageId for identity. If that targetRef/intentKind/subjectRef/facetKind identity was answered, choose another unresolved facet or intention.
- Do not invent aliases or clientRef fields; select entity aliases only from the supplied catalog.
- confirmed status requires a non-empty mechanism, confirmed source findings and at least one real user evidence message.
- When language=Polish, user-facing questions must be natural, concise, technical Polish. Do not use Wy/Wasz/Państwo forms.`

export const engine2CanonicalStateAnalyzerEnabled = () =>
  ['1', 'true', 'on', 'yes'].includes(String(process.env[ENGINE2_STATE_ANALYZER_FLAG] || '').toLowerCase())

export const engine2CanonicalStateAnalyzerFlagRaw = () =>
  Object.prototype.hasOwnProperty.call(process.env, ENGINE2_STATE_ANALYZER_FLAG)
    ? String(process.env[ENGINE2_STATE_ANALYZER_FLAG])
    : null

const normalizeFinding = (finding) => ({
  id: text(finding?.id, 120),
  status: text(finding?.status, 80) || 'confirmed',
  text: text(finding?.displayText || finding?.text || finding?.content, 900),
  sourceMessageIds: idArray(finding?.sourceMessageIds, 12),
  sourceQuestionIds: idArray(finding?.sourceQuestionIds || finding?.coveredQuestionIds || finding?.questionIds, 12),
})

const normalizeCanonicalTension = (tension) => {
  const legacyStatus = text(tension?.lifecycleStatus, 80)
  const status = ['hypothesis', 'confirmed', 'dismissed'].includes(tension?.status)
    ? tension.status
    : legacyStatus === 'active'
      ? 'confirmed'
      : legacyStatus === 'dismissed'
        ? 'dismissed'
        : 'hypothesis'
  return {
    id: text(tension?.id, 120),
    status,
    sideA: text(tension?.sideA, 220),
    sideB: text(tension?.sideB, 220),
    mechanism: text(tension?.mechanism || tension?.relevanceEvidence?.evidenceText || '', 600) || null,
    ...(['strong', 'plausible'].includes(tension?.hypothesisStrength) ? { hypothesisStrength: tension.hypothesisStrength } : {}),
    ...(typeof tension?.whySpecificToThisPair === 'string' ? { whySpecificToThisPair: text(tension.whySpecificToThisPair, 400) } : {}),
    ...(typeof tension?.missingEvidence === 'string' || tension?.missingEvidence === null ? { missingEvidence: text(tension.missingEvidence, 320) || null } : {}),
    sourceFindingIds: idArray(tension?.sourceFindingIds || tension?.supportingFindingIds, 24),
    coreSideAFindingId: text(tension?.coreSideAFindingId, 120) || null,
    coreSideBFindingId: text(tension?.coreSideBFindingId, 120) || null,
    pairKey: text(tension?.pairKey, 320) || null,
    identityStatus: text(tension?.identityStatus, 80) || null,
    evidenceMessageIds: idArray(tension?.evidenceMessageIds || tension?.relevanceEvidence?.sourceMessageIds, 24),
    evidenceQuestionIds: idArray(tension?.evidenceQuestionIds, 24),
    createdAt: text(tension?.createdAt, 80) || null,
    updatedAt: text(tension?.updatedAt, 80) || null,
  }
}

const normalizeQuestion = (question) => ({
  id: text(question?.id, 120),
  status: text(question?.status, 80) || 'open',
  question: text(question?.question || question?.text, 420),
  targetTensionId: text(question?.targetTensionId || question?.targetContradictionId, 120) || null,
  groundedInFindingIds: idArray(question?.groundedInFindingIds, 12),
  identityKey: normalizePersistedQuestionIdentityKey(question?.identityKey),
  targetRef: text(question?.targetRef || question?.targetTensionId || question?.targetContradictionId, 160) || null,
  intentKind: text(question?.intentKind, 80) || null,
  facetKind: text(question?.facetKind, 80) || null,
  subjectRef: normalizeQuestionSubjectRef(question?.subjectRef),
  answeredByMessageIds: idArray(question?.answeredByMessageIds, 12),
  createdAt: text(question?.createdAt, 80) || null,
  updatedAt: text(question?.updatedAt, 80) || null,
})

const normalizeMessage = (message) => ({
  id: text(message?.id, 120),
  role: ['user', 'assistant'].includes(message?.role) ? message.role : null,
  content: text(message?.content || message?.text, 1200),
  replyToQuestionId: text(message?.replyToQuestionId || message?.questionId, 120) || null,
})

export const buildEngine2StateAnalysisInput = (input) => {
  const allFindings = Array.isArray(input.findings) ? input.findings : Array.isArray(input.allFindings) ? input.allFindings : []
  const confirmedFindings = allFindings.map(normalizeFinding).filter((finding) => finding.id && finding.text && finding.status === 'confirmed')
  const conversation = (Array.isArray(input.history) ? input.history : [])
    .map(normalizeMessage)
    .filter((message) => message.id && message.role && message.content)
  const latestUserMessage = [...conversation].reverse().find((message) => message.role === 'user') || null
  return {
    language: input.language || 'pl',
    trialId: text(input.trialId, 160) || null,
    conversation,
    confirmedFindings,
    canonicalTensions: (Array.isArray(input.tensions) ? input.tensions : [])
      .map(normalizeCanonicalTension)
      .filter((tension) => tension.id && tension.sideA && tension.sideB)
      .map((tension) => tension.coreSideAFindingId && tension.coreSideBFindingId
        ? { ...tension, pairKey: tension.pairKey || canonicalTensionPairKey({ trialId: input.trialId, coreSideAFindingId: tension.coreSideAFindingId, coreSideBFindingId: tension.coreSideBFindingId }), identityStatus: tension.identityStatus || 'resolved' }
        : { ...tension, identityStatus: tension.identityStatus || 'legacy_unresolved' }),
    questionHistory: (Array.isArray(input.questions) ? input.questions : [])
      .map(normalizeQuestion)
      .filter((question) => question.id && question.question),
    latestAcceptedFindingIds: idArray(input.latestAcceptedFindingIds, 20),
    latestUserMessage,
    explicitReplyToQuestionId: text(input.replyToQuestionId || latestUserMessage?.replyToQuestionId, 120) || null,
  }
}

const canonicalizeOutput = (output) => ({
  schemaVersion: text(output?.schemaVersion, 80),
  tensionChanges: (Array.isArray(output?.tensionChanges) ? output.tensionChanges : []).map((change) => ({
    operation: text(change?.operation, 40),
    targetTensionId: text(change?.targetTensionId, 120) || null,
    status: ['hypothesis', 'confirmed', 'dismissed'].includes(change?.status) ? change.status : 'hypothesis',
    sideA: text(change?.sideA, 220),
    sideB: text(change?.sideB, 220),
    mechanism: text(change?.mechanism, 600) || null,
    sourceFindingIds: idArray(change?.sourceFindingIds, 24),
    evidenceMessageIds: idArray(change?.evidenceMessageIds, 24),
    evidenceQuestionIds: idArray(change?.evidenceQuestionIds, 24),
    reason: text(change?.reason, 400),
  })),
  explorationCandidates: (Array.isArray(output?.explorationCandidates) ? output.explorationCandidates : []).map((candidate) => {
    const tension = candidate?.tension && typeof candidate.tension === 'object' ? candidate.tension : {}
    const uncertainty = candidate?.uncertainty && typeof candidate.uncertainty === 'object' ? candidate.uncertainty : {}
    const question = candidate?.question && typeof candidate.question === 'object' ? candidate.question : {}
    return {
      groundedInFindingIds: idArray(candidate?.groundedInFindingIds, 24),
      tension: candidate?.tension === null ? null : tension.mode === 'existing' ? {
        ...tension,
        targetTensionId: text(tension.targetTensionId, 120) || null,
      } : tension.mode === 'refine' ? {
        ...tension,
        targetTensionId: text(tension.targetTensionId, 120) || null,
        mechanism: text(tension.mechanism, 600) || null,
        hypothesisStrength: text(tension.hypothesisStrength, 40),
        whySpecificToThisPair: text(tension.whySpecificToThisPair, 400),
        missingEvidence: tension.missingEvidence === null ? null : text(tension.missingEvidence, 320),
        reason: text(tension.reason, 400),
      } : {
        mode: text(tension?.mode, 40),
        targetTensionId: text(tension?.targetTensionId, 120) || null,
        status: ['hypothesis', 'confirmed'].includes(tension?.status) ? tension.status : null,
        coreSideAFindingId: text(tension?.coreSideAFindingId, 120),
        coreSideBFindingId: text(tension?.coreSideBFindingId, 120),
        mechanism: text(tension?.mechanism, 600) || null,
        reason: text(tension?.reason, 400),
        hypothesisStrength: text(tension?.hypothesisStrength, 40),
        whySpecificToThisPair: text(tension?.whySpecificToThisPair, 400),
        missingEvidence: text(tension?.missingEvidence, 320) || null,
      },
      uncertainty: {
        key: normalizeKey(uncertainty?.key),
        description: text(uncertainty?.description, 320),
      },
      question: candidate?.question === null ? null : {
        text: text(question?.text ?? question?.question, 320),
        reason: text(question?.reason, 400),
        intentKind: text(question?.intentKind, 80),
        facetKind: text(question?.facetKind, 80),
        subjectRef: normalizeQuestionSubjectRef(question?.subjectRef),
      },
    }
  }),
})

export const canonicalTensionPairKey = ({ trialId, coreSideAFindingId, coreSideBFindingId } = {}) =>
  JSON.stringify([trialId || 'trial', ...[coreSideAFindingId, coreSideBFindingId].map((id) => text(id, 120)).sort()])

export const normalizeQuestionSubjectRef = (value) => {
  if (!isObject(value)) return null
  if (value.kind === 'finding') {
    if (Object.hasOwn(value, 'side') && value.side !== null) return null
    return { kind: 'finding', findingId: text(value.findingId, 120) || null }
  }
  if (value.kind === 'finding_pair') return {
    kind: 'finding_pair',
    findingIds: Array.isArray(value.findingIds) ? value.findingIds.map((id) => text(id, 120)) : [],
  }
  const kind = ['tension', 'context', 'none'].includes(value.kind) ? value.kind : null
  const side = value.side === null || ['sideA', 'sideB', 'both'].includes(value.side) ? value.side : null
  const findingId = text(value.findingId, 120) || null
  return kind ? { kind, side, findingId } : null
}

export const canonicalQuestionIdentityKey = ({ targetRef, intentKind, subjectRef, facetKind } = {}) => {
  const subject = normalizeQuestionSubjectRef(subjectRef)
  return JSON.stringify([
    text(targetRef, 160) || null,
    text(intentKind, 80) || null,
    subject?.kind === 'finding_pair' ? { kind: 'finding_pair', findingIds: [...subject.findingIds].sort() } : subject,
    text(facetKind, 80) || null,
  ])
}

export const normalizePersistedQuestionIdentityKey = (value) => {
  const key = text(value, 520) || null
  if (!key) return null
  // Only migrate the old, explicit single-finding tuple. Never infer identity from question text or grounding.
  try {
    const tuple = JSON.parse(key)
    const subject = Array.isArray(tuple) && tuple.length === 4 ? tuple[2] : null
    if (isObject(subject) && subject.kind === 'finding' && subject.side === null
      && Object.keys(subject).length === 3 && typeof subject.findingId === 'string' && subject.findingId.trim()
      && (tuple[0] === null || typeof tuple[0] === 'string') && typeof tuple[1] === 'string' && typeof tuple[3] === 'string') {
      return canonicalQuestionIdentityKey({ targetRef: tuple[0], intentKind: tuple[1], subjectRef: subject, facetKind: tuple[3] })
    }
  } catch { /* Non-canonical legacy keys remain unresolved; there is no text fallback. */ }
  return key
}

export const summarizeEngine2ExplorationCandidates = (candidates = []) => ({
  explorationCandidateCount: candidates.length,
  newTensionCount: candidates.filter((candidate) => candidate.tension?.mode === 'create').length,
  strongTensionCount: candidates.filter((candidate) => candidate.tension?.mode === 'create' && candidate.tension.hypothesisStrength === 'strong').length,
  plausibleTensionCount: candidates.filter((candidate) => candidate.tension?.mode === 'create' && candidate.tension.hypothesisStrength === 'plausible').length,
  contextQuestionCount: candidates.filter((candidate) => candidate.question && !candidate.tension).length,
  tensionProbeQuestionCount: candidates.filter((candidate) => candidate.question && candidate.tension).length,
  questionCandidateCount: candidates.filter((candidate) => candidate.question).length,
})

export const validateEngine2StateAnalysisOutput = (output, context = {}, { requirePanel = false } = {}) => {
  const canonical = canonicalizeOutput(output)
  const errors = []
  if (canonical.schemaVersion !== ENGINE2_STATE_ANALYSIS_SCHEMA_VERSION) errors.push(`schemaVersion must equal ${ENGINE2_STATE_ANALYSIS_SCHEMA_VERSION}`)
  if (!Array.isArray(output?.explorationCandidates)) errors.push('explorationCandidates must be an array')
  if (!Array.isArray(output?.tensionChanges)) errors.push('tensionChanges must be an array')
  const checkFields = (value, properties, path) => {
    if (!isObject(value)) { errors.push(`${path} must be an object`); return }
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(properties, key)) errors.push(`${path}.${key} is not allowed`)
    }
    for (const key of Object.keys(properties)) {
      if (!Object.hasOwn(value, key)) errors.push(`${path}.${key} is required`)
    }
  }
  checkFields(output, ENGINE2_STATE_ANALYSIS_RESPONSE_FORMAT.json_schema.schema.properties, 'stateAnalysis')
  const questionCount = canonical.explorationCandidates.filter((candidate) => candidate.question !== null).length
  if (requirePanel && questionCount !== 3) errors.push('panel generation requires exactly 3 candidates with question != null')
  const confirmedFindingIds = new Set((context.confirmedFindings || []).map((finding) => finding.id))
  const confirmedFindingById = new Map((context.confirmedFindings || []).map((finding) => [finding.id, finding]))
  const userMessageIds = new Set((context.conversation || []).filter((message) => message.role === 'user').map((message) => message.id))
  const questionIds = new Set((context.questionHistory || []).map((question) => question.id))
  const tensionIds = new Set((context.canonicalTensions || []).map((tension) => tension.id))
  const tensionById = new Map((context.canonicalTensions || []).map((tension) => [tension.id, tension]))
  const lifecycleTargetIds = new Set(canonical.tensionChanges.map((change) => change.targetTensionId))
  canonical.tensionChanges.forEach((change, index) => {
    checkFields(output.tensionChanges[index], tensionChangeSchema.properties, `tensionChanges[${index}]`)
    if (!['update', 'dismiss'].includes(change.operation)) errors.push(`tensionChanges[${index}].operation must be update or dismiss`)
    if (['update', 'dismiss'].includes(change.operation) && !tensionIds.has(change.targetTensionId)) errors.push(`tensionChanges[${index}].targetTensionId must reference an existing tension`)
    if (!change.sideA || !change.sideB) errors.push(`tensionChanges[${index}] requires sideA and sideB`)
    const target = tensionById.get(change.targetTensionId)
    if (target && ['sideA', 'sideB', 'mechanism'].some((field) => change[field] !== target[field])) errors.push(`tensionChanges[${index}] must preserve sideA, sideB and mechanism; semantic changes require refine`)
    const invalidFindingIds = change.sourceFindingIds.filter((id) => !confirmedFindingIds.has(id))
    if (invalidFindingIds.length) errors.push(`tensionChanges[${index}].sourceFindingIds must reference confirmed findings`)
    if (change.status === 'confirmed') {
      if (!change.mechanism) errors.push(`tensionChanges[${index}] confirmed tension requires mechanism`)
      if (!change.sourceFindingIds.length) errors.push(`tensionChanges[${index}] confirmed tension requires sourceFindingIds`)
      if (!change.evidenceMessageIds.some((id) => userMessageIds.has(id))) errors.push(`tensionChanges[${index}] confirmed tension requires user evidenceMessageIds`)
    }
    const invalidEvidenceQuestionIds = change.evidenceQuestionIds.filter((id) => !questionIds.has(id))
    if (invalidEvidenceQuestionIds.length) errors.push(`tensionChanges[${index}].evidenceQuestionIds must reference existing questions`)
  })
  const uncertaintyKeys = new Set()
  const deltaPairKeys = new Set()
  const refinedTargetIds = new Set()
  let duplicateCreateWithinDeltaCount = 0
  canonical.explorationCandidates.forEach((candidate, index) => {
    const raw = output.explorationCandidates[index]
    const path = `explorationCandidates[${index}]`
    checkFields(raw, explorationCandidateSchema.properties, path)
    if (!Array.isArray(raw?.groundedInFindingIds) || raw.groundedInFindingIds.some((id) => typeof id !== 'string' || !id.trim())) errors.push(`${path}.groundedInFindingIds must be an array of finding IDs`)
    checkFields(raw?.uncertainty, explorationCandidateSchema.properties.uncertainty.properties, `${path}.uncertainty`)
    if (raw?.question !== null) checkFields(raw?.question, explorationCandidateSchema.properties.question.properties, `${path}.question`)
    if (!candidate.tension && !candidate.question) errors.push(`${path} requires tension or question`)
    const invalidFindingIds = candidate.groundedInFindingIds.filter((id) => !confirmedFindingIds.has(id))
    if (candidate.tension && !candidate.groundedInFindingIds.length) errors.push(`explorationCandidates[${index}].groundedInFindingIds is required for tension`)
    if (invalidFindingIds.length) errors.push(`explorationCandidates[${index}].groundedInFindingIds must reference confirmed findings`)
    if (!candidate.uncertainty.key || !candidate.uncertainty.description) errors.push(`explorationCandidates[${index}].uncertainty requires key and description`)
    if (uncertaintyKeys.has(candidate.uncertainty.key)) errors.push(`${path}.uncertainty.key must be unique after normalization`)
    uncertaintyKeys.add(candidate.uncertainty.key)
    if (candidate.question && (!candidate.question.text || !candidate.question.reason)) errors.push(`explorationCandidates[${index}].question requires text and reason`)
    if (candidate.tension?.mode === 'create') {
      checkFields(raw?.tension, explorationCreateTensionSchema.properties, `${path}.tension`)
      if (candidate.tension.targetTensionId) errors.push(`explorationCandidates[${index}].tension.targetTensionId must be null for create`)
      if (candidate.tension.status !== 'hypothesis') errors.push(`${path}.tension create status must be hypothesis, regardless of hypothesisStrength`)
      if (!candidate.tension.coreSideAFindingId || !candidate.tension.coreSideBFindingId || !candidate.tension.reason) errors.push(`explorationCandidates[${index}].tension create requires coreSideAFindingId, coreSideBFindingId and reason`)
      if (candidate.tension.coreSideAFindingId === candidate.tension.coreSideBFindingId) errors.push(`${path}.tension coreSideAFindingId and coreSideBFindingId must be different`)
      for (const field of ['coreSideAFindingId', 'coreSideBFindingId']) {
        const id = candidate.tension[field]
        if (id && !confirmedFindingById.has(id)) errors.push(`${path}.tension.${field} must reference a confirmed finding`)
        if (id && !candidate.groundedInFindingIds.includes(id)) errors.push(`${path}.tension.${field} must be included in groundedInFindingIds`)
      }
      if (candidate.tension.coreSideAFindingId && candidate.tension.coreSideBFindingId) {
        const pairKey = canonicalTensionPairKey({
          trialId: context.trialId,
          coreSideAFindingId: candidate.tension.coreSideAFindingId,
          coreSideBFindingId: candidate.tension.coreSideBFindingId,
        })
        if (deltaPairKeys.has(pairKey)) {
          duplicateCreateWithinDeltaCount += 1
          errors.push(`${path}.tension duplicate pair within delta`)
        }
        deltaPairKeys.add(pairKey)
      }
      if (!candidate.tension.mechanism) errors.push(`${path}.tension create requires mechanism`)
      if (!candidate.tension.whySpecificToThisPair) errors.push(`${path}.tension requires whySpecificToThisPair`)
      if (!['strong', 'plausible'].includes(candidate.tension.hypothesisStrength)) errors.push(`${path}.tension requires hypothesisStrength strong or plausible`)
      if (candidate.tension.hypothesisStrength === 'plausible' && !candidate.tension.missingEvidence) errors.push(`${path}.tension plausible hypothesis requires missingEvidence`)
    } else if (candidate.tension?.mode === 'refine') {
      checkFields(raw?.tension, explorationRefineTensionSchema.properties, `${path}.tension`)
      const target = tensionById.get(candidate.tension.targetTensionId)
      if (!/^engine2-tension-[A-Za-z0-9_-]+$/.test(candidate.tension.targetTensionId || '')) errors.push(`${path}.tension.targetTensionId must be a durable tension ID`)
      if (!target || target.identityStatus !== 'resolved' || !target.pairKey || !target.coreSideAFindingId || !target.coreSideBFindingId || target.coreSideAFindingId === target.coreSideBFindingId) {
        errors.push(`${path}.tension refine target must reference an existing canonical tension with resolved identity`)
      } else {
        for (const id of [target.coreSideAFindingId, target.coreSideBFindingId]) {
          if (!confirmedFindingIds.has(id) || !candidate.groundedInFindingIds.includes(id)) errors.push(`${path}.tension refine grounding must include both confirmed core findings of the target`)
        }
      }
      if (lifecycleTargetIds.has(candidate.tension.targetTensionId)) errors.push(`${path}.tension refine cannot share a target with a lifecycle operation`)
      if (refinedTargetIds.has(candidate.tension.targetTensionId)) errors.push(`${path}.tension duplicate refine target within delta`)
      refinedTargetIds.add(candidate.tension.targetTensionId)
      for (const field of ['mechanism', 'whySpecificToThisPair', 'reason']) {
        if (typeof raw?.tension?.[field] !== 'string' || !candidate.tension[field]) errors.push(`${path}.tension refine requires non-empty ${field}`)
      }
      if (!['strong', 'plausible'].includes(candidate.tension.hypothesisStrength)) errors.push(`${path}.tension requires hypothesisStrength strong or plausible`)
      if (candidate.tension.hypothesisStrength === 'plausible' && (typeof raw?.tension?.missingEvidence !== 'string' || !candidate.tension.missingEvidence)) errors.push(`${path}.tension plausible hypothesis requires missingEvidence`)
      if (candidate.tension.hypothesisStrength === 'strong' && raw?.tension?.missingEvidence !== null) errors.push(`${path}.tension strong hypothesis requires missingEvidence = null`)
    } else if (candidate.tension?.mode === 'existing') {
      checkFields(raw?.tension, explorationExistingTensionSchema.properties, `${path}.tension`)
      if (!tensionIds.has(candidate.tension.targetTensionId)) errors.push(`explorationCandidates[${index}].tension.targetTensionId must reference an existing tension`)
      if (!/^engine2-tension-[A-Za-z0-9_-]+$/.test(candidate.tension.targetTensionId || '')) errors.push(`${path}.tension.targetTensionId must be a durable tension ID`)
    } else if (candidate.tension) {
      errors.push(`${path}.tension.mode must be create, existing or refine`)
    }
    if (candidate.question) {
      const rawSubject = raw?.question?.subjectRef
      const subjectSchema = questionSubjectRefSchema.anyOf.find((schema) => schema.properties.kind.const === rawSubject?.kind)
      if (subjectSchema) checkFields(rawSubject, subjectSchema.properties, `${path}.question.subjectRef`)
      else errors.push(`${path}.question.subjectRef.kind must be finding, finding_pair or tension`)
      const subjectRef = normalizeQuestionSubjectRef(candidate.question.subjectRef)
      if (!['test_tension', 'specify_constraint', 'obtain_evidence', 'set_priority', 'describe_context'].includes(candidate.question.intentKind)) errors.push(`${path}.question.intentKind is invalid`)
      if (!['existence', 'boundary', 'minimum_value', 'maximum_value', 'change_allowed', 'observed_result', 'measurement_method', 'usage_condition', 'priority'].includes(candidate.question.facetKind)) errors.push(`${path}.question.facetKind is invalid`)
      if (!subjectRef) errors.push(`${path}.question.subjectRef is invalid`)
      const validIdShape = (id) => typeof id === 'string' && id.trim().length > 0 && id.length <= 120
      if (rawSubject?.kind === 'finding' && !validIdShape(rawSubject.findingId)) errors.push(`${path}.question.subjectRef.findingId must be a non-empty finding ID`)
      if (rawSubject?.kind === 'finding_pair') {
        if (!Array.isArray(rawSubject.findingIds) || rawSubject.findingIds.length !== 2 || !rawSubject.findingIds.every(validIdShape)) errors.push(`${path}.question.subjectRef.findingIds must contain exactly two finding IDs`)
        if (subjectRef?.findingIds?.length === 2 && subjectRef.findingIds[0] === subjectRef.findingIds[1]) errors.push(`${path}.question.subjectRef.findingIds must be different`)
      }
      const subjectFindingIds = subjectRef?.kind === 'finding' ? [subjectRef.findingId] : subjectRef?.kind === 'finding_pair' ? subjectRef.findingIds : []
      for (const id of subjectFindingIds) {
        if (!confirmedFindingIds.has(id)) errors.push(`${path}.question.subjectRef must reference confirmed findings`)
        if (!candidate.groundedInFindingIds.includes(id)) errors.push(`${path}.question.subjectRef finding IDs must be included in groundedInFindingIds`)
      }
      if (rawSubject?.kind === 'tension') {
        if (!['sideA', 'sideB', 'both', null].includes(rawSubject.side) || rawSubject.findingId !== null) errors.push(`${path}.question.subjectRef tension requires a valid side and findingId=null`)
        if (!candidate.tension) errors.push(`${path}.question.subjectRef tension requires an existing/admitted tension target`)
      }
      if (!candidate.tension && !['finding', 'finding_pair'].includes(subjectRef?.kind)) errors.push(`${path}.question context requires a confirmed finding subjectRef or finding_pair`)
    }
  })
  return { ok: errors.length === 0, errors, output: canonical, diagnostics: { duplicateCreateWithinDeltaCount } }
}

// Transport validation isolates candidates, while the canonical validator remains the
// strict, reusable guard for backend deltas. Cross-candidate conflicts still fail closed.
export const validateEngine2StateAnalysisTransport = (raw, context, catalog, { requirePanel = false } = {}) => {
  const schema = ENGINE2_STATE_ANALYSIS_RESPONSE_FORMAT.json_schema.schema
  const resolved = resolveEngine2ReferenceOutput(raw, catalog)
  const rejectedCandidates = []
  const diagnostics = {
    ...catalog.diagnostics,
    referenceResolutionFailures: resolved.failures,
    invalidReferenceAliases: [...new Set(resolved.failures.map((failure) => failure.alias))],
    candidateValidationRejectedCount: 0,
    candidateReferenceRejectedCount: 0,
    partiallyAcceptedAnalysis: false,
    analysisEnvelopeFailed: false,
  }
  const fail = (errors, output = canonicalizeOutput(null)) => ({
    ok: false, errors, output, rejectedCandidates,
    diagnostics: { ...diagnostics, analysisEnvelopeFailed: true, analysisDisposition: 'analysis envelope failed' },
  })
  // Validate the envelope and lifecycle delta independently of candidate contents.
  const envelope = isObject(raw) ? { ...raw, explorationCandidates: [] } : raw
  const envelopeErrors = validateEngine2StructuredValue(envelope, schema)
  if (!Array.isArray(raw?.explorationCandidates)) envelopeErrors.push('explorationCandidates must be an array')
  const lifecycleFailures = resolved.failures.filter((failure) => !failure.path.startsWith('stateAnalysis.explorationCandidates['))
  if (lifecycleFailures.length) envelopeErrors.push(...lifecycleFailures.map((failure) => `${failure.path}: unknown ${failure.expectedType} alias`))
  if (envelopeErrors.length) return fail(envelopeErrors)
  const lifecycle = validateEngine2StateAnalysisOutput({ ...resolved.output, explorationCandidates: [] }, context)
  if (!lifecycle.ok) return fail(lifecycle.errors)
  const generatedQuestionCount = raw.explorationCandidates.filter((candidate) => candidate?.question !== null).length
  if (requirePanel && generatedQuestionCount !== 3) return fail(['panel generation requires exactly 3 candidates with question != null'])
  const accepted = []
  const acceptedCandidateIndexes = []
  raw.explorationCandidates.forEach((candidate, index) => {
    const prefix = `stateAnalysis.explorationCandidates[${index}]`
    const failures = resolved.failures.filter((failure) => failure.path.startsWith(`${prefix}.`))
    let errors = failures.map((failure) => `${failure.path}: unknown ${failure.expectedType} alias`)
    const rejectionReason = failures.length ? 'candidate reference resolution failed' : 'candidate validation failed'
    if (!errors.length) errors = validateEngine2StructuredValue(candidate, schema.properties.explorationCandidates.items, prefix)
    if (!errors.length) {
      const checked = validateEngine2StateAnalysisOutput({
        ...resolved.output, explorationCandidates: [resolved.output.explorationCandidates[index]],
      }, context)
      errors = checked.errors.map((error) => error.replaceAll('explorationCandidates[0]', `explorationCandidates[${index}]`))
    }
    if (errors.length) {
      rejectedCandidates.push({ index, rejectionReason, errors, referenceResolutionFailures: failures })
      diagnostics[failures.length ? 'candidateReferenceRejectedCount' : 'candidateValidationRejectedCount'] += 1
    } else {
      accepted.push(resolved.output.explorationCandidates[index])
      acceptedCandidateIndexes.push(index)
    }
  })
  const validation = validateEngine2StateAnalysisOutput({ ...resolved.output, explorationCandidates: accepted }, context)
  if (!validation.ok) return fail(validation.errors, validation.output)
  const analysisUsable = accepted.length > 0 || lifecycle.output.tensionChanges.length > 0 || raw.explorationCandidates.length === 0
  diagnostics.partiallyAcceptedAnalysis = analysisUsable && rejectedCandidates.length > 0
  diagnostics.analysisDisposition = diagnostics.partiallyAcceptedAnalysis ? 'candidate rejected but analysis usable'
    : analysisUsable ? 'analysis usable' : 'candidate validation failed'
  diagnostics.generatedQuestionCount = generatedQuestionCount
  diagnostics.acceptedQuestionCount = accepted.filter((candidate) => candidate.question !== null).length
  diagnostics.panelContractSatisfied = !requirePanel || diagnostics.acceptedQuestionCount === 3
  return {
    ...validation, ok: analysisUsable,
    errors: analysisUsable ? [] : ['no usable candidates remain'],
    rejectedCandidates, acceptedCandidateIndexes,
    diagnostics: { ...validation.diagnostics, ...diagnostics },
  }
}

const projectedLegacyFields = (tension) => {
  if (tension.status === 'confirmed') return {
    lifecycleStatus: 'active',
    relevanceStatus: 'relevant',
    evidenceStatus: 'supported',
  }
  if (tension.status === 'dismissed') return {
    lifecycleStatus: 'dismissed',
    relevanceStatus: 'not_relevant',
    evidenceStatus: 'dismissed',
  }
  return {
    lifecycleStatus: 'detected',
    relevanceStatus: 'unclear',
    evidenceStatus: 'detected',
  }
}

export const projectCanonicalTensionForLegacyEngine2 = (tension) => ({
  ...tension,
  identityStatus: tension.identityStatus || (tension.coreSideAFindingId && tension.coreSideBFindingId ? 'resolved' : 'legacy_unresolved'),
  type: tension.type || 'tradeoff_tension',
  semanticKey: tension.semanticKey || normalizeKey(`${tension.sideA}_${tension.sideB}`) || tension.id,
  title: tension.title || `${tension.sideA} / ${tension.sideB}`,
  description: tension.description || tension.mechanism || `${tension.sideA} / ${tension.sideB}`,
  supportingFindingIds: tension.sourceFindingIds || [],
  sourceMessageIds: tension.evidenceMessageIds || [],
  relevanceEvidence: tension.status === 'confirmed'
    ? {
        sourceMessageIds: tension.evidenceMessageIds || [],
        evidenceText: tension.mechanism,
        evidenceKind: 'case_specific_constraint',
      }
    : null,
  source: 'canonical_v2',
  ...projectedLegacyFields(tension),
})

export const applyEngine2StateAnalysis = ({
  analysis,
  existingTensions = [],
  findings = [],
  history = [],
  questions = [],
  trialId = null,
  turnId = null,
  nowIso = new Date().toISOString(),
  requirePanel = false,
} = {}) => {
  const context = buildEngine2StateAnalysisInput({ findings, history, questions, tensions: existingTensions, trialId })
  const validation = validateEngine2StateAnalysisOutput(analysis, context, { requirePanel })
  if (!validation.ok) return {
    ok: false,
    validation,
    tensions: existingTensions,
    tensionEvents: [],
    appliedTensionChanges: [],
    questionCandidates: [],
    remainingUncertainties: [],
    tensionDiagnostics: {
      canonicalAnalyzer: true,
      duplicateCreateWithinDeltaCount: validation.diagnostics?.duplicateCreateWithinDeltaCount || 0,
      duplicateCreateResolvedToExistingCount: 0,
      refinedTensionCount: 0,
      refinedTensionIds: [],
      strengthTransitions: [],
    },
    rejectedTensionChanges: validation.output.tensionChanges.map((change, index) => ({ index, change, rejectionReason: 'INVALID_STATE_ANALYSIS_OUTPUT' })),
  }
  const nextTensions = (Array.isArray(existingTensions) ? existingTensions : []).map((tension) => {
    const hasPairIdentity = tension?.coreSideAFindingId && tension?.coreSideBFindingId
    return {
      ...tension,
      pairKey: hasPairIdentity
        ? tension.pairKey || canonicalTensionPairKey({ trialId, coreSideAFindingId: tension.coreSideAFindingId, coreSideBFindingId: tension.coreSideBFindingId })
        : tension.pairKey || null,
      identityStatus: tension.identityStatus || (hasPairIdentity ? 'resolved' : 'legacy_unresolved'),
    }
  })
  const confirmedFindingById = new Map((context.confirmedFindings || []).map((finding) => [finding.id, finding]))
  const tensionByPairKey = new Map(nextTensions
    .filter((tension) => tension?.coreSideAFindingId && tension?.coreSideBFindingId)
    .map((tension) => [
      tension.pairKey || canonicalTensionPairKey({ trialId, coreSideAFindingId: tension.coreSideAFindingId, coreSideBFindingId: tension.coreSideBFindingId }),
      tension,
    ]))
  const applied = []
  const events = []
  const refinedTensionIds = []
  const strengthTransitions = []
  let duplicateCreateResolvedToExistingCount = 0
  for (const [index, change] of validation.output.tensionChanges.entries()) {
    const id = change.targetTensionId
    const existingIndex = nextTensions.findIndex((tension) => tension.id === id)
    const previous = existingIndex >= 0 ? nextTensions[existingIndex] : null
    const canonical = projectCanonicalTensionForLegacyEngine2({
      ...(previous || {}),
      id,
      status: change.status,
      sourceFindingIds: change.sourceFindingIds,
      evidenceMessageIds: change.evidenceMessageIds,
      evidenceQuestionIds: change.evidenceQuestionIds,
      createdAt: previous?.createdAt || nowIso,
      updatedAt: nowIso,
    })
    if (existingIndex >= 0) nextTensions[existingIndex] = canonical
    else nextTensions.push(canonical)
    if (canonical.pairKey) tensionByPairKey.set(canonical.pairKey, canonical)
    applied.push({ index, operation: change.operation, assignedTensionId: id, change })
    events.push({
      id: `engine2-tension-event-${hash(`${turnId || nowIso}:${id}:${change.operation}`)}`,
      entityId: id,
      operation: change.operation,
      messageId: turnId || null,
      createdAt: nowIso,
      reason: change.reason,
    })
  }
  const remainingUncertainties = []
  const questionCandidates = []
  for (const [index, candidate] of validation.output.explorationCandidates.entries()) {
    const pairKey = candidate.tension?.mode === 'create'
      ? canonicalTensionPairKey({ trialId, coreSideAFindingId: candidate.tension.coreSideAFindingId, coreSideBFindingId: candidate.tension.coreSideBFindingId })
      : null
    const existingPairTension = pairKey ? tensionByPairKey.get(pairKey) || null : null
    const id = candidate.tension?.mode === 'create'
      ? existingPairTension?.id || `engine2-tension-${hash(pairKey)}`
      : candidate.tension?.targetTensionId || null
    if (candidate.tension?.mode === 'refine') {
      const existingIndex = nextTensions.findIndex((tension) => tension.id === id)
      const previous = nextTensions[existingIndex]
      const groundedFindings = candidate.groundedInFindingIds.map((findingId) => confirmedFindingById.get(findingId))
      const refined = {
        ...previous,
        mechanism: candidate.tension.mechanism,
        hypothesisStrength: candidate.tension.hypothesisStrength,
        whySpecificToThisPair: candidate.tension.whySpecificToThisPair,
        missingEvidence: candidate.tension.missingEvidence,
        sourceFindingIds: [...new Set([...(previous.sourceFindingIds || previous.supportingFindingIds || []), ...candidate.groundedInFindingIds])],
        evidenceMessageIds: [...new Set([...(previous.evidenceMessageIds || previous.sourceMessageIds || []), ...groundedFindings.flatMap((finding) => finding.sourceMessageIds || [])])],
        evidenceQuestionIds: [...new Set([...(previous.evidenceQuestionIds || []), ...groundedFindings.flatMap((finding) => finding.sourceQuestionIds || [])])],
        updatedAt: nowIso,
      }
      refined.supportingFindingIds = refined.sourceFindingIds
      refined.sourceMessageIds = refined.evidenceMessageIds
      if (previous.relevanceEvidence) refined.relevanceEvidence = { ...previous.relevanceEvidence, evidenceText: refined.mechanism, sourceMessageIds: refined.evidenceMessageIds }
      nextTensions[existingIndex] = refined
      tensionByPairKey.set(refined.pairKey, refined)
      refinedTensionIds.push(id)
      strengthTransitions.push({ targetTensionId: id, from: previous.hypothesisStrength || null, to: refined.hypothesisStrength })
      applied.push({ index, operation: 'refine', assignedTensionId: id, source: 'exploration_candidate', change: candidate.tension })
      events.push({
        id: `engine2-tension-event-${hash(`${turnId || nowIso}:${id}:refine`)}`,
        entityId: id,
        operation: 'refine',
        messageId: turnId || null,
        createdAt: nowIso,
        reason: candidate.tension.reason,
      })
    }
    if (candidate.tension?.mode === 'create') {
      const sideAFinding = confirmedFindingById.get(candidate.tension.coreSideAFindingId)
      const sideBFinding = confirmedFindingById.get(candidate.tension.coreSideBFindingId)
      const sideA = text(sideAFinding?.text || sideAFinding?.displayText, 220)
      const sideB = text(sideBFinding?.text || sideBFinding?.displayText, 220)
      if (existingPairTension) {
        const existingIndex = nextTensions.findIndex((tension) => tension.id === existingPairTension.id)
        const mergedSourceFindingIds = [...new Set([...(existingPairTension.sourceFindingIds || existingPairTension.supportingFindingIds || []), ...candidate.groundedInFindingIds])]
        const mergedEvidenceMessageIds = [...new Set([...(existingPairTension.evidenceMessageIds || existingPairTension.sourceMessageIds || []), ...(context.confirmedFindings || [])
          .filter((finding) => candidate.groundedInFindingIds.includes(finding.id))
          .flatMap((finding) => finding.sourceMessageIds || [])])]
        const merged = projectCanonicalTensionForLegacyEngine2({
          ...existingPairTension,
          sourceFindingIds: mergedSourceFindingIds,
          evidenceMessageIds: mergedEvidenceMessageIds,
          supportingFindingIds: mergedSourceFindingIds,
          coreSideAFindingId: existingPairTension.coreSideAFindingId,
          coreSideBFindingId: existingPairTension.coreSideBFindingId,
          pairKey,
          identityStatus: 'resolved',
          updatedAt: nowIso,
        })
        if (existingIndex >= 0) nextTensions[existingIndex] = merged
        tensionByPairKey.set(pairKey, merged)
        duplicateCreateResolvedToExistingCount += 1
        applied.push({
          index,
          operation: 'create',
          assignedTensionId: existingPairTension.id,
          resolvedToExisting: true,
          source: 'exploration_candidate',
          change: {
            operation: 'create',
            targetTensionId: null,
            status: candidate.tension.status,
            coreSideAFindingId: candidate.tension.coreSideAFindingId,
            coreSideBFindingId: candidate.tension.coreSideBFindingId,
            sideA,
            sideB,
            pairKey,
            mechanism: candidate.tension.mechanism,
            hypothesisStrength: candidate.tension.hypothesisStrength,
            whySpecificToThisPair: candidate.tension.whySpecificToThisPair,
            missingEvidence: candidate.tension.missingEvidence,
            sourceFindingIds: candidate.groundedInFindingIds,
            evidenceMessageIds: mergedEvidenceMessageIds,
            evidenceQuestionIds: [],
            reason: candidate.tension.reason,
          },
        })
      } else {
        const canonical = projectCanonicalTensionForLegacyEngine2({
        id,
        status: candidate.tension.status,
        sideA,
        sideB,
        mechanism: candidate.tension.mechanism,
        sourceFindingIds: candidate.groundedInFindingIds,
        hypothesisStrength: candidate.tension.hypothesisStrength,
        whySpecificToThisPair: candidate.tension.whySpecificToThisPair,
        missingEvidence: candidate.tension.missingEvidence,
        coreSideAFindingId: candidate.tension.coreSideAFindingId,
        coreSideBFindingId: candidate.tension.coreSideBFindingId,
        pairKey,
        identityStatus: 'resolved',
        evidenceMessageIds: (context.confirmedFindings || [])
          .filter((finding) => candidate.groundedInFindingIds.includes(finding.id))
          .flatMap((finding) => finding.sourceMessageIds || []),
        evidenceQuestionIds: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      nextTensions.push(canonical)
      tensionByPairKey.set(pairKey, canonical)
      applied.push({
        index,
        operation: 'create',
        assignedTensionId: id,
        source: 'exploration_candidate',
        change: {
          operation: 'create',
          targetTensionId: null,
          status: candidate.tension.status,
          coreSideAFindingId: candidate.tension.coreSideAFindingId,
          coreSideBFindingId: candidate.tension.coreSideBFindingId,
          sideA,
          sideB,
          pairKey,
          mechanism: candidate.tension.mechanism,
          hypothesisStrength: candidate.tension.hypothesisStrength,
          whySpecificToThisPair: candidate.tension.whySpecificToThisPair,
          missingEvidence: candidate.tension.missingEvidence,
          sourceFindingIds: candidate.groundedInFindingIds,
          evidenceMessageIds: canonical.evidenceMessageIds || [],
          evidenceQuestionIds: [],
          reason: candidate.tension.reason,
        },
      })
      events.push({
        id: `engine2-tension-event-${hash(`${turnId || nowIso}:${id}:create`)}`,
        entityId: id,
        operation: 'create',
        messageId: turnId || null,
        createdAt: nowIso,
        reason: candidate.tension.reason,
      })
      }
    }
    remainingUncertainties.push({
      key: candidate.uncertainty.key,
      description: candidate.uncertainty.description,
      relatedTensionId: id,
      groundedInFindingIds: candidate.groundedInFindingIds,
    })
    if (candidate.question) questionCandidates.push({
      semanticKey: candidate.uncertainty.key || `canonical_question_${index + 1}`,
      question: candidate.question.text,
      intent: candidate.question.reason || 'Rozstrzygnąć aktualną niewiadomą.',
      reason: candidate.question.reason,
      identityKey: canonicalQuestionIdentityKey({
        targetRef: id,
        intentKind: candidate.question.intentKind,
        subjectRef: candidate.question.subjectRef,
        facetKind: candidate.question.facetKind,
      }),
      targetRef: id,
      intentKind: candidate.question.intentKind,
      facetKind: candidate.question.facetKind,
      subjectRef: candidate.question.subjectRef,
      groundedInFindingIds: candidate.groundedInFindingIds,
      targetType: id ? 'contradiction_probe' : 'observation',
      targetTensionId: id,
      targetContradictionId: id,
      uncertaintyKey: candidate.uncertainty.key,
      uncertaintyToResolve: candidate.uncertainty.description,
      userCanAnswerFromExperience: true,
      forbiddenGenericCategoryQuestion: false,
      presentation: 'panel',
      explorationArea: candidate.uncertainty.key,
      semanticExplorationKey: candidate.uncertainty.key,
      questionPurpose: candidate.question.reason,
    })
  }
  const diagnostics = {
    detectedTensions: nextTensions.filter((tension) => tension.status !== 'dismissed').length,
    evidenceConfirmedTensions: nextTensions.filter((tension) => tension.status === 'confirmed').length,
    relevanceConfirmedTensions: nextTensions.filter((tension) => tension.status === 'confirmed').length,
    distinctRelevantTensionClusters: nextTensions.filter((tension) => tension.status === 'confirmed').length,
    distinctSupportedTensionClusters: nextTensions.filter((tension) => tension.status === 'confirmed').length,
    lifecycleActive: false,
    clusterCount: 0,
    candidateLimit: null,
    rawCandidateCount: validation.output.tensionChanges.length + validation.output.explorationCandidates.filter((candidate) => ['create', 'refine'].includes(candidate.tension?.mode)).length,
    appliedCandidateCount: applied.length,
    rejectedCandidateCount: 0,
    duplicateCreateResolvedToExistingCount,
    refinedTensionCount: refinedTensionIds.length,
    refinedTensionIds,
    strengthTransitions,
    duplicateCreateWithinDeltaCount: validation.diagnostics?.duplicateCreateWithinDeltaCount || 0,
    candidateLimitReached: false,
    canonicalAnalyzer: true,
    ...summarizeEngine2ExplorationCandidates(validation.output.explorationCandidates),
  }
  return {
    ok: true,
    validation,
    tensions: nextTensions,
    tensionEvents: events,
    appliedTensionChanges: applied,
    rejectedTensionChanges: [],
    questionCandidates,
    remainingUncertainties,
    tensionDiagnostics: diagnostics,
  }
}

export const analyzeEngine2State = async ({
  input, apiKey, aiSupportEnabled, rateLimiter = null, rateLimitKey = null, runTask = runLlmTask, requirePanel = true,
}) => {
  const startedAt = Date.now()
  const builtInput = buildEngine2StateAnalysisInput(input)
  const transport = buildEngine2ReferenceTransport(builtInput)
  const serializedInput = JSON.stringify(transport.input)
  let rawOutput = null
  const result = await runTask({
    apiKey,
    aiSupportEnabled,
    task: 'engine2-state-analysis-v2',
    input: serializedInput,
    language: input.language === 'pl' ? 'Polish' : 'English',
    taskInstructions: `${requirePanel ? 'Question selection: first select exactly 3 highest-information questions from the whole unresolved state; useful questions do not require admitted tensions. Do not create a tension to justify, target or explain a question.' : 'No panel is requested; skip question selection.'} Tension admission: independently evaluate relationships after question selection; do not admit tensions requiring unprovided implementation choices. Zero new tensions is a valid and successful result. Tension justification: only after admission, generate mechanism, hypothesisStrength, whySpecificToThisPair and missingEvidence. Output formatting: return lifecycle-only tensionChanges and variable-length self-contained explorationCandidates. ${requirePanel ? 'Exactly 3 candidates must have question != null; tension may be null.' : 'Tensions may have question=null.'}`,
    parseResponse: parseObject,
    fallbackData: null,
    skipPreprocess: true,
    useDefaultModelWhenSkippingPreprocess: true,
    maxOutputTokens: ENGINE2_STATE_ANALYSIS_OUTPUT_TOKENS,
    maxInputChars: 45_000,
    temperature: 0.12,
    timeoutMs: ENGINE2_STATE_ANALYSIS_TIMEOUT_MS,
    responseFormat: ENGINE2_STATE_ANALYSIS_RESPONSE_FORMAT,
    systemPrompt: ENGINE2_STATE_ANALYSIS_SYSTEM_PROMPT,
    rateLimiter,
    rateLimitKey,
    onRawResponse: ({ content }) => { rawOutput = content },
  })
  const validation = result.ok
    ? validateEngine2StateAnalysisTransport(result.data, builtInput, transport.catalog, { requirePanel })
    : { ok: false, errors: [result.meta?.errorCategory || 'state analysis failed'], output: canonicalizeOutput(null), diagnostics: { ...transport.catalog.diagnostics, analysisEnvelopeFailed: true, analysisDisposition: 'analysis envelope failed' } }
  return {
    ok: Boolean(result.ok && validation.ok),
    output: validation.output,
    validation,
    attempts: [{
      ok: result.ok,
      rawOutput,
      parsedOutput: result.data || null,
      validation,
      meta: result.meta,
      maxOutputTokens: ENGINE2_STATE_ANALYSIS_OUTPUT_TOKENS,
    }],
    meta: {
      startedAt,
      finishedAt: Date.now(),
      durationMs: Date.now() - startedAt,
      inputBytes: Buffer.byteLength(serializedInput, 'utf8'),
      inputHash: hash(serializedInput),
      inputPreview: serializedInput.slice(0, 800),
      outputBytes: Buffer.byteLength(String(rawOutput || ''), 'utf8'),
      timeoutMs: ENGINE2_STATE_ANALYSIS_TIMEOUT_MS,
      providerCalls: result?.meta?.providerCalled === false ? 0 : 1,
      tokens: result?.meta?.tokens || { input: 0, output: 0, total: 0 },
      modelUsed: result?.meta?.modelUsed || result?.meta?.attemptedModel || result?.meta?.model || null,
      providerCalled: result?.meta?.providerCalled !== false,
      errorCategory: result?.meta?.errorCategory || null,
    },
  }
}
