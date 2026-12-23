// Transport schema: updates contain only the changed entity, never the whole matrix.
// Full entity fields in `changes` keep the strict provider schema small and unambiguous.
type Schema = Record<string, unknown>
const string: Schema = { type: 'string' }, integer: Schema = { type: 'integer' }
const object = (properties: Record<string, Schema>): Schema => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const array = (items: Schema): Schema => ({ type: 'array', items })
const nullable = (v: Schema): Schema => ({ anyOf: [v, { type: 'null' }] })
const en = (...values: string[]): Schema => ({ type: 'string', enum: values })
const def = (name: string): Schema => ({ $ref: `#/$defs/${name}` })
const reference = def('ref'), evidence = array(def('evidence')), refs = array(reference)
const data: Record<string, Schema> = {
  goal: object({ statement: string, successCriterion: string, evidence }),
  claim: object({ kind: en('fact', 'constraint', 'hypothesis'), statement: string, evidence, status: en('asserted', 'withdrawn', 'proposed', 'supported', 'weakened', 'rejected') }),
  thread: object({ focus: string, status: en('potential', 'active', 'deferred', 'closed'), linked: refs, outcome: nullable(string), evidence, reopenReason: nullable(string), triggerEvidence: evidence }),
  relation: object({ kind: en('replacement', 'data_conflict', 'contradiction'), endpoints: refs, evidence, reason: string, status: en('open', 'resolved', 'withdrawn'), resolutionEvidence: evidence }),
  planItem: object({ target: string, basis: refs, threads: refs, status: en('candidate', 'confirmed', 'deferred', 'withdrawn', 'merged'), importance: nullable(def('importance')), distinctnessReason: nullable(string), mergedInto: nullable(reference) }),
  strategy: object({ mode: en('ASK', 'DEEPEN', 'PROPOSE', 'CONFIRM', 'PLAN'), focus: array(def('threadRef')), reason: string, expectedProgress: string, observedProgress: string, unresolvedNeeds: array(string), assessment: nullable(def('assessment')) }),
  interaction: object({ kind: en('question', 'notice'), text: string, thread: nullable(reference), tests: refs, intent: string, expectedInformationGain: string, noveltyReason: string, previousInteractions: refs, confirmation: nullable(object({ planItem: reference, anchor1: string, anchor10: string })) }),
}
const base = { opId: string, dependsOn: { ...array(string), description: 'Operation opIds only, never local symbols or entity IDs. Example: create goal opId=s1 local=g1 => dependsOn:[s1], reference:{kind:goal,local:g1}.' }, group: nullable(string) }
export const CONTROLLER_SCHEMA = {
  ...object({ operations: array({ anyOf: Object.keys(data).flatMap(entity => [
    object({ ...base, type: en('create'), entity: en(entity), local: string, data: def(entity) }),
    ...(entity === 'interaction' ? [] : [object({ ...base, type: en('update'), entity: en(entity), target: reference, expectedRevision: integer, changes: def(entity) })]),
  ]) }), expectation: { anyOf: [object({ kind: { ...en('interaction'), description: 'opIds must identify create interaction operations (question or notice), never strategy operations.' }, opIds: array(string) }), object({ kind: { ...en('matrix_result'), description: 'opIds identify create/update planItem operations shown as direction cards to the user. Strategy alone is not a result.' }, opIds: array(string) }), object({ kind: en('matrix_only'), reason: string })] } }),
  $defs: { ...data,
    threadRef: { anyOf: [object({ kind: en('thread'), id: string }), object({ kind: en('thread'), local: string })] },
    ref: { description: 'id is an existing persisted ID; local is an exact create symbol in this response. Never put a local symbol in id.', anyOf: [object({ kind: en(...Object.keys(data)), id: string }), object({ kind: en(...Object.keys(data)), local: string })] },
    evidence: { ...object({ sourceId: string, quote: string }), description: 'Exact verbatim substring of the original source, with exactly one occurrence. The backend computes start/end; never output or count offsets.' },
    importance: { anyOf: [object({ mode: en('explicit_user'), evidence, decision: en('important', 'not_now', 'unclear'), reason: string }),
      object({ mode: en('anchored_answer'), evidence, decision: en('important', 'not_now', 'unclear'), reason: string, interaction: reference, score: integer }),
      object({ mode: en('contradiction'), relation: reference, reason: string })] },
    assessment: object({ route: en('standard', 'simple'), sufficient: { type: 'boolean' }, reason: string, distinctnessReason: string, selected: refs,
      complexity: nullable(object({ simple: { type: 'boolean' }, reason: string })),
      dispositions: array(object({ target: reference, disposition: en('included', 'deferred', 'closed', 'blocker'), reason: string })) }),
  },
}
export const CONTROLLER_CONTRACT_VERSION = 'lpm-controller-3'
