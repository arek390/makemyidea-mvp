import type { DataByKind, EntityKind, Evidence, Ref, StrategyData } from './model.ts'
import { canonical } from './primitives.ts'

/** Versioned semantic transport. B3 pins this schema/parser to each new Controller run. */
export const SEMANTIC_CONTRACT_VERSION = 'lpm-semantic-decision-1' as const
export type UnderstandingKind = 'goal' | 'claim' | 'thread' | 'relation' | 'planItem'
export type SemanticRef<K extends EntityKind = EntityKind> = { kind: K; id: string } | { kind: K; new: string }
export type ExistingRef<K extends EntityKind = EntityKind> = { kind: K; id: string }
export type SourceEvidence = { sourceId: string; quote: string | null }
export type EvidenceField = SourceEvidence[] | { retain: true }
type SemanticValue<T, Retain extends boolean> = T extends Evidence[] ? (Retain extends true ? EvidenceField : SourceEvidence[])
  : T extends Ref<infer K> ? SemanticRef<K>
  : T extends (infer U)[] ? SemanticValue<U, Retain>[]
  : T extends object ? { [P in keyof T]: SemanticValue<T[P], Retain> } : T
export type SemanticContent<K extends UnderstandingKind, Retain extends boolean = true> = SemanticValue<DataByKind[K], Retain>
export type RecordChange<K extends UnderstandingKind> =
  | { subject: { new: string }; content: SemanticContent<K, false> }
  | { subject: { id: string }; content: SemanticContent<K> }
export type SemanticAssessment = Omit<SemanticValue<NonNullable<StrategyData['assessment']>, false>, 'dispositions'> & {
  dispositions: { target: SemanticRef<'planItem' | 'thread' | 'relation'>; disposition: 'included' | 'deferred' | 'closed' | 'blocker'; reason: string }[]
}
export type QuestionItem = {
  name: string; text: string; thread: SemanticRef<'thread'>; tests: SemanticRef<'claim'>[]
  intent: string; expectedInformationGain: string; noveltyReason: string
  previousInteractions: ExistingRef<'interaction'>[]
  confirmation: { planItem: SemanticRef<'planItem'>; anchor1: string; anchor10: string } | null
}
export type AwaitAction =
  | { type: 'answer_existing'; interactions: ExistingRef<'interaction'>[] }
  | { type: 'review_interpretations'; targets: SemanticRef<'goal' | 'claim'>[] }
  | { type: 'confirm_existing_direction'; planItems: ExistingRef<'planItem'>[] }
  | { type: 'prepare_plan' }
export type SemanticResponse =
  | { type: 'questions'; questions: QuestionItem[] }
  | { type: 'directions'; planItems: SemanticRef<'planItem'>[]; questions: QuestionItem[] }
  | { type: 'confirmation'; planItems: SemanticRef<'planItem'>[]; questions: QuestionItem[] }
  | { type: 'await_user'; action: AwaitAction }
export type SemanticDecision = {
  understanding: { goal: RecordChange<'goal'> | null; claims: RecordChange<'claim'>[]; threads: RecordChange<'thread'>[]; relations: RecordChange<'relation'>[]; planItems: RecordChange<'planItem'>[] }
  decision: { strategy: StrategyData['mode']; focus: SemanticRef<'thread'>[]; reason: string; expectedProgress: string; observedProgress: string; unresolvedNeeds: string[]; assessment: SemanticAssessment | null }
  response: SemanticResponse
}

export class SemanticContractError extends Error {
  readonly code: string
  readonly path: string
  readonly detail: string
  constructor(code: string, path: string, detail: string) {
    super(`${code} at ${path || '/'}: ${detail}`); this.code = code; this.path = path; this.detail = detail; this.name = 'SemanticContractError'
  }
}
export function semanticDemand(value: unknown, code: string, path: string, detail: string): asserts value {
  if (!value) throw new SemanticContractError(code, path, detail)
}
export type JsonSchema = {
  type?: 'object' | 'array' | 'string' | 'integer' | 'boolean' | 'null'; properties?: Record<string, JsonSchema>
  required?: string[]; additionalProperties?: false; items?: JsonSchema; anyOf?: JsonSchema[]
  enum?: (string | number | boolean)[]; minLength?: number; maxLength?: number; minItems?: number; maxItems?: number
  minimum?: number; maximum?: number; $ref?: string; $defs?: Record<string, JsonSchema>; description?: string
}
const str: JsonSchema = { type: 'string', minLength: 1, maxLength: 16000 }
const symbol: JsonSchema = { ...str, maxLength: 128 }
const en = (...values: (string | boolean)[]): JsonSchema => ({ type: typeof values[0] === 'boolean' ? 'boolean' : 'string', enum: values })
const obj = (properties: Record<string, JsonSchema>): JsonSchema => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const arr = (items: JsonSchema, minItems = 0, maxItems = 256): JsonSchema => ({ type: 'array', items, minItems, maxItems })
const nullable = (schema: JsonSchema): JsonSchema => ({ anyOf: [schema, { type: 'null' }] })
const def = (name: string): JsonSchema => ({ $ref: `#/$defs/${name}` })
const kinds: EntityKind[] = ['goal', 'claim', 'thread', 'relation', 'planItem', 'strategy', 'interaction']
const ref = (allowed: EntityKind[], existing = false): JsonSchema => ({ anyOf: [obj({ kind: en(...allowed), id: symbol }), ...(existing ? [] : [obj({ kind: en(...allowed), new: symbol })])] })
const evidenceList = arr(def('sourceEvidence'))
const evidence = (retain: boolean): JsonSchema => retain ? { anyOf: [evidenceList, obj({ retain: en(true) })] } : evidenceList
const importance = (retain: boolean): JsonSchema => ({ anyOf: [
  obj({ mode: en('explicit_user'), evidence: evidence(retain), decision: en('important', 'not_now', 'unclear'), reason: str }),
  obj({ mode: en('anchored_answer'), evidence: evidence(retain), decision: en('important', 'not_now', 'unclear'), reason: str, interaction: ref(['interaction']), score: { type: 'integer', minimum: 1, maximum: 10 } }),
  obj({ mode: en('contradiction'), relation: ref(['relation']), reason: str }),
] })
function content(kind: UnderstandingKind, retain: boolean): JsonSchema {
  const e = evidence(retain)
  switch (kind) {
    case 'goal': return obj({ statement: str, successCriterion: str, evidence: e })
    case 'claim': return { anyOf: [
      obj({ kind: en('fact', 'constraint'), statement: str, evidence: e, status: en('asserted', 'withdrawn') }),
      obj({ kind: en('hypothesis'), statement: str, evidence: e, status: en('proposed', 'supported', 'weakened', 'rejected') }),
    ] }
    case 'thread': return obj({ focus: str, status: en('potential', 'active', 'deferred', 'closed'), linked: arr(ref(kinds)), outcome: nullable(str), evidence: e, reopenReason: nullable(str), triggerEvidence: e })
    case 'relation': return obj({ kind: en('replacement', 'data_conflict', 'contradiction'), endpoints: arr(ref(['claim']), 2), evidence: e, reason: str, status: en('open', 'resolved', 'withdrawn'), resolutionEvidence: e })
    case 'planItem': return obj({ target: str, basis: arr(ref(['claim', 'relation']), 1), threads: arr(ref(['thread'])), status: en('candidate', 'confirmed', 'deferred', 'withdrawn', 'merged'), importance: nullable(importance(retain)), distinctnessReason: nullable(str), mergedInto: nullable(ref(['planItem'])) })
  }
}
const change = (kind: UnderstandingKind): JsonSchema => ({ anyOf: [
  obj({ subject: obj({ new: symbol }), content: content(kind, false) }),
  obj({ subject: obj({ id: symbol }), content: content(kind, true) }),
] })
const questions = arr(def('question'), 0, 3)
const commonAssessment = { sufficient: en(true), reason: str, distinctnessReason: str, dispositions: arr(obj({ target: ref(['planItem', 'thread', 'relation']), disposition: en('included', 'deferred', 'closed', 'blocker'), reason: str })) }
/** Static closed schema; IDs are never dynamic enums. Runtime cross-field checks are below. */
export const SEMANTIC_DECISION_SCHEMA: JsonSchema = {
  ...obj({
    understanding: obj({ goal: nullable(change('goal')), claims: arr(change('claim')), threads: arr(change('thread')), relations: arr(change('relation')), planItems: arr(change('planItem')) }),
    decision: obj({ strategy: en('ASK', 'DEEPEN', 'PROPOSE', 'CONFIRM', 'PLAN'), focus: arr(ref(['thread'])), reason: str, expectedProgress: str, observedProgress: str, unresolvedNeeds: arr(str), assessment: nullable(def('assessment')) }),
    response: { anyOf: [
      obj({ type: en('questions'), questions: arr(def('question'), 1, 3) }),
      obj({ type: en('directions'), planItems: arr(ref(['planItem']), 1), questions }),
      obj({ type: en('confirmation'), planItems: arr(ref(['planItem']), 1), questions }),
      obj({ type: en('await_user'), action: { anyOf: [
        obj({ type: en('answer_existing'), interactions: arr(ref(['interaction'], true), 1) }),
        obj({ type: en('review_interpretations'), targets: arr(ref(['goal', 'claim']), 1) }),
        obj({ type: en('confirm_existing_direction'), planItems: arr(ref(['planItem'], true), 1) }),
        obj({ type: en('prepare_plan') }),
      ] } }),
    ] },
  }),
  $defs: {
    sourceEvidence: obj({ sourceId: symbol, quote: nullable(str) }),
    question: obj({ name: symbol, text: str, thread: ref(['thread']), tests: arr(ref(['claim'])), intent: str, expectedInformationGain: str, noveltyReason: str, previousInteractions: arr(ref(['interaction'], true)), confirmation: nullable(obj({ planItem: ref(['planItem']), anchor1: str, anchor10: str })) }),
    assessment: { anyOf: [
      obj({ route: en('standard'), ...commonAssessment, selected: arr(ref(['planItem']), 3), complexity: nullable(obj({ simple: { type: 'boolean' }, reason: str })) }),
      obj({ route: en('simple'), ...commonAssessment, selected: arr(ref(['planItem']), 1, 2), complexity: obj({ simple: en(true), reason: str }) }),
    ] },
  },
}
const pointer = (key: string) => key.replaceAll('~', '~0').replaceAll('/', '~1')
/** Interpreter for this static schema's small JSON-Schema vocabulary, not an Integrity validator. */
function check(value: unknown, schema: JsonSchema, path: string): void {
  if (schema.$ref) return check(value, SEMANTIC_DECISION_SCHEMA.$defs![schema.$ref.slice('#/$defs/'.length)], path)
  if (schema.anyOf) {
    const failures: SemanticContractError[] = []
    for (const branch of schema.anyOf) {
      try { check(value, branch, path); return } catch (error) { if (!(error instanceof SemanticContractError)) throw error; failures.push(error) }
    }
    // Prefer the exact declared discriminator, solely to report a useful structural error.
    const index = schema.anyOf.findIndex(branch => branch.type === 'object' && value !== null && typeof value === 'object' && ['type', 'mode', 'route', 'kind'].some(key => branch.properties?.[key]?.enum?.includes((value as Record<string, string>)[key])))
    if (index >= 0) throw failures[index]
    // RecordChange variants are explicitly distinguished by subject.new/id.
    // Report that branch's exact field error; do not flatten it into a variant
    // error or choose a branch by how many unrelated fields happen to match.
    const subject = value !== null && typeof value === 'object' ? (value as { subject?: unknown }).subject : null
    if (subject && typeof subject === 'object' && !Array.isArray(subject) && Object.keys(subject).length === 1) {
      const key = Object.keys(subject)[0]
      const subjectIndex = schema.anyOf.findIndex(branch => branch.properties?.subject?.properties && Object.hasOwn(branch.properties.subject.properties, key))
      if (subjectIndex >= 0) throw failures[subjectIndex]
    }
    const nonNullBranches = schema.anyOf.flatMap((branch, i) => branch.type !== 'null' ? [i] : [])
    if (value !== null && nonNullBranches.length === 1) throw failures[nonNullBranches[0]]
    throw new SemanticContractError('INVALID_VARIANT', path, failures.map(f => f.message).join(' | '))
  }
  if (schema.type === 'object') {
    semanticDemand(value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype, 'INVALID_OBJECT', path, 'Expected a JSON object')
    const v = value as Record<string, unknown>
    for (const key of Object.keys(v)) semanticDemand(Object.hasOwn(schema.properties!, key), 'FORBIDDEN_FIELD', `${path}/${pointer(key)}`, 'Field is outside the closed semantic contract')
    for (const key of schema.required!) semanticDemand(Object.hasOwn(v, key), 'MISSING_FIELD', `${path}/${pointer(key)}`, 'Required semantic field is missing')
    for (const [key, property] of Object.entries(schema.properties!)) check(v[key], property, `${path}/${pointer(key)}`)
  } else if (schema.type === 'array') {
    semanticDemand(Array.isArray(value), 'INVALID_LIST', path, 'Expected a JSON array')
    semanticDemand(value.length >= (schema.minItems || 0) && value.length <= (schema.maxItems ?? 256), 'INVALID_LIST_LENGTH', path, 'Array does not satisfy the declared cardinality')
    value.forEach((v, i) => check(v, schema.items!, `${path}/${i}`))
  } else if (schema.type === 'string') {
    semanticDemand(typeof value === 'string' && value.length >= (schema.minLength || 0) && value.length <= (schema.maxLength ?? 16000), 'INVALID_TEXT', path, 'Expected nonempty text within UTF-16 limits; text is never rewritten')
  } else if (schema.type === 'integer') {
    semanticDemand(Number.isSafeInteger(value) && (value as number) >= (schema.minimum ?? 0) && (value as number) <= (schema.maximum ?? Number.MAX_SAFE_INTEGER), 'INVALID_INTEGER', path, 'Expected an integer within the declared range')
  } else if (schema.type === 'boolean') semanticDemand(typeof value === 'boolean', 'INVALID_BOOLEAN', path, 'Expected boolean')
  else if (schema.type === 'null') semanticDemand(value === null, 'INVALID_NULL', path, 'Expected null')
  if (schema.enum) semanticDemand(schema.enum.includes(value as string), 'INVALID_ENUM', path, 'Value is outside the closed enum')
}

export function parseSemanticDecision(raw: unknown, version: string): SemanticDecision {
  semanticDemand(version === SEMANTIC_CONTRACT_VERSION, 'UNSUPPORTED_SEMANTIC_VERSION', '/', 'No version guessing or fallback')
  let value = raw
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw) } catch { throw new SemanticContractError('MALFORMED_JSON', '/', 'Regenerate the complete semantic response within the existing correction budget') }
  }
  // Reject non-JSON values/prototypes, including values that JSON.stringify would silently drop.
  try { canonical(value) } catch { throw new SemanticContractError('INVALID_JSON_VALUE', '/', 'Expected literal JSON data') }
  check(value, SEMANTIC_DECISION_SCHEMA, '')
  const result = value as SemanticDecision
  const planResponse = result.response.type === 'await_user' && result.response.action.type === 'prepare_plan'
  if (result.decision.strategy === 'PLAN') {
    semanticDemand(result.decision.assessment !== null, 'MISSING_PLAN_ASSESSMENT', '/decision/assessment', 'PLAN requires the complete existing assessment')
    semanticDemand(planResponse, 'INVALID_PLAN_RESPONSE', '/response', 'PLAN supports only await_user.prepare_plan; pending review needs another LLM-selected strategy')
  } else {
    semanticDemand(result.decision.assessment === null, 'UNEXPECTED_PLAN_ASSESSMENT', '/decision/assessment', `Only PLAN supplies assessment. For ${result.decision.strategy}, set /decision/assessment to null and return the complete corrected decision; preserve the selected strategy and substantive content. Do not switch to PLAN to make this object legal.`)
    semanticDemand(!planResponse, 'INVALID_PLAN_RESPONSE', '/response', 'prepare_plan requires PLAN')
  }
  if (result.decision.strategy === 'PROPOSE') semanticDemand(result.response.type === 'directions' || (result.response.type === 'await_user' && result.response.action.type === 'review_interpretations'), 'MISSING_PROPOSE_DIRECTIONS', '/response', 'Provide directions referencing actual planItems, or use review_interpretations as preparation; the LLM may choose another strategy')
  return structuredClone(result)
}
