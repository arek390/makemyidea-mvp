import { CONTROLLER_SCHEMA, CONTROLLER_CONTRACT_VERSION } from './controllerSchema.ts'
import { CONTROLLER_PROMPT, CONTROLLER_PROMPT_VERSION } from './controllerPrompt.ts'
import { SEMANTIC_DECISION_SCHEMA, SEMANTIC_CONTRACT_VERSION } from './semanticDecision.ts'
import { SEMANTIC_COMPILER_VERSION } from './semanticCompiler.ts'
import { SEMANTIC_ADMISSION_PROFILE } from './integrity.ts'
import { SEMANTIC_PROMPT, SEMANTIC_PROMPT_VERSION, SEMANTIC_PROMPT_V1 } from './semanticPrompt.ts'
import { demand, hash, record } from './primitives.ts'
import type { ControllerRun } from './controllerTypes.ts'

export type ControllerVersions = { contractVersion: string; promptVersion: string; compilerVersion: string | null; admissionVersion: string; policyVersion: string }
export const LEGACY_CONTROLLER_VERSIONS: ControllerVersions = Object.freeze({ contractVersion: CONTROLLER_CONTRACT_VERSION, promptVersion: CONTROLLER_PROMPT_VERSION, compilerVersion: null, admissionVersion: 'lpm-operations-admission-3', policyVersion: 'lpm-operations-lifecycle-3' })
export const SEMANTIC_CONTROLLER_VERSIONS: ControllerVersions = Object.freeze({ contractVersion: SEMANTIC_CONTRACT_VERSION, promptVersion: SEMANTIC_PROMPT_VERSION, compilerVersion: SEMANTIC_COMPILER_VERSION, admissionVersion: SEMANTIC_ADMISSION_PROFILE, policyVersion: 'lpm-semantic-lifecycle-1' })
export const SEMANTIC_CONTROLLER_VERSIONS_V1: ControllerVersions = Object.freeze({ ...SEMANTIC_CONTROLLER_VERSIONS, promptVersion: 'lpm-semantic-strategy-1' })
const contracts = [
  { versions: LEGACY_CONTROLLER_VERSIONS, schema: CONTROLLER_SCHEMA, prompt: CONTROLLER_PROMPT, name: 'lpm_controller_delta' },
  { versions: SEMANTIC_CONTROLLER_VERSIONS_V1, schema: SEMANTIC_DECISION_SCHEMA, prompt: SEMANTIC_PROMPT_V1, name: 'lpm_semantic_decision_1' },
  { versions: SEMANTIC_CONTROLLER_VERSIONS, schema: SEMANTIC_DECISION_SCHEMA, prompt: SEMANTIC_PROMPT, name: 'lpm_semantic_decision_1' },
]
export function controllerContract(versions: ControllerVersions) {
  const contract = contracts.find(c => hash(c.versions) === hash(versions))
  demand(contract, 'UNSUPPORTED_CONTROLLER_VERSION'); return contract
}
/** Old missing metadata is recovered only from an exact supported request schema +
 * exact system prompt, never response shape or a default current version. */
export function resolveControllerVersions(run: ControllerRun): ControllerVersions {
  if (run.versions) return controllerContract(run.versions).versions
  const proven = run.attempts.map(attempt => {
    const request = attempt.request as { body?: { response_format?: unknown; messages?: { role: string; content: string }[] } } | null
    const format = request?.body?.response_format
    const system = request?.body?.messages?.find(m => m.role === 'system')?.content
    return contracts.find(c => format && system === c.prompt && hash(format) === hash({ type: 'json_schema', json_schema: { name: c.name, strict: true, schema: c.schema } }))
  })
  demand(proven.length > 0 && proven[0] && proven.every(c => c && hash(c.versions) === hash(proven[0]!.versions)), 'HISTORICAL_CONTRACT_NOT_IDENTIFIABLE')
  return proven[0]!.versions
}
export function assertRequestContract(request: unknown, versions: ControllerVersions) {
  record(request); record(request.body)
  const contract = controllerContract(versions)
  demand(request.body.response_format !== undefined && hash(request.body.response_format) === hash({ type: 'json_schema', json_schema: { name: contract.name, strict: true, schema: contract.schema } }), 'REQUEST_CONTRACT_MISMATCH')
  demand(Array.isArray(request.body.messages) && request.body.messages[0]?.content === contract.prompt && request.body.messages[0]?.role === 'system', 'REQUEST_PROMPT_MISMATCH')
}
