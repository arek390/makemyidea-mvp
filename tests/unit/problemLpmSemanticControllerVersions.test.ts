import { describe, expect, it } from 'vitest'
import { assertRequestContract, controllerContract, LEGACY_CONTROLLER_VERSIONS, SEMANTIC_CONTROLLER_VERSIONS, SEMANTIC_CONTROLLER_VERSIONS_V1, resolveControllerVersions } from '../../src/lib/server/problem-lpm/controllerVersions'
import { OpenAIControllerProvider } from '../../src/lib/server/problem-lpm/controllerProvider'
import { buildControllerContext } from '../../src/lib/server/problem-lpm/controllerContext'
import { CONTROLLER_SCHEMA } from '../../src/lib/server/problem-lpm/controllerSchema'
import { SEMANTIC_DECISION_SCHEMA } from '../../src/lib/server/problem-lpm/semanticDecision'
import { initialSession } from '../../src/lib/server/problem-lpm/model'
import type { Attempt, ControllerRun } from '../../src/lib/server/problem-lpm/controllerTypes'
import { SEMANTIC_PROMPT, SEMANTIC_PROMPT_V1 } from '../../src/lib/server/problem-lpm/semanticPrompt'
const run = (): ControllerRun => ({ id: 'run', rootStepId: 'step', resumeOf: null, inputSequence: 0, status: 'needs_recovery', startedAt: 0, startedRevision: 1, deadlineAt: 45000, attempts: [], error: 'TIMEOUT', failureClass: 'transport' })
function recordedRequest(request: unknown): Attempt { return { number: 1, model: 'gpt-4.1-mini', startedAt: 0, reservedRevision: 2, reservationUsd: 0.01, requestHash: 'fixture', request, result: null, receipt: null, proposed: 0, accepted: 0, technicalErrors: 0, proposedStrategy: null, strategyApplied: false } }
describe('B3 explicit version registry and actual provider request preparation; no network', () => {
  it.each([SEMANTIC_CONTROLLER_VERSIONS, SEMANTIC_CONTROLLER_VERSIONS_V1, LEGACY_CONTROLLER_VERSIONS])('dispatches the exact pinned contract $contractVersion/$promptVersion into response_format and system prompt', versions => {
    const s = initialSession('lpm_versions', 'pl'), r = { ...run(), versions }
    const context = buildControllerContext(s, r)
    const prepared = new OpenAIControllerProvider({ apiKey: 'unused' }).prepare(context.messages, versions)
    expect(prepared.body.response_format).toEqual({ type: 'json_schema', json_schema: { name: controllerContract(versions).name, strict: true, schema: versions.compilerVersion ? SEMANTIC_DECISION_SCHEMA : CONTROLLER_SCHEMA } })
    expect(context.packet.contractVersion).toBe(versions.contractVersion); expect(context.packet.promptVersion).toBe(versions.promptVersion)
    expect(context.messages[0].content).toBe(controllerContract(versions).prompt)
  })
  it('clarifies null outside PLAN in a new prompt version while preserving historical exact dispatch', () => {
    expect(SEMANTIC_CONTROLLER_VERSIONS.promptVersion).toBe('lpm-semantic-strategy-2')
    expect(SEMANTIC_PROMPT).toContain('For ASK, DEEPEN, PROPOSE and CONFIRM output exactly "assessment": null')
    expect(SEMANTIC_PROMPT).toContain('Do not switch to PLAN merely')
    expect(controllerContract(SEMANTIC_CONTROLLER_VERSIONS_V1).prompt).toBe(SEMANTIC_PROMPT_V1)
    const r = run(), s = initialSession('lpm_versions', 'pl'), p = new OpenAIControllerProvider({ apiKey: 'unused' })
    const old = p.prepare(buildControllerContext(s, { ...r, versions: SEMANTIC_CONTROLLER_VERSIONS_V1 }).messages, SEMANTIC_CONTROLLER_VERSIONS_V1)
    assertRequestContract(old, SEMANTIC_CONTROLLER_VERSIONS_V1)
    r.attempts = [recordedRequest(old)]
    expect(resolveControllerVersions(r)).toEqual(SEMANTIC_CONTROLLER_VERSIONS_V1)
    expect(() => assertRequestContract(old, SEMANTIC_CONTROLLER_VERSIONS)).toThrow('REQUEST_PROMPT_MISMATCH')
    r.attempts.push(recordedRequest(p.prepare(buildControllerContext(s, { ...run(), versions: SEMANTIC_CONTROLLER_VERSIONS }).messages, SEMANTIC_CONTROLLER_VERSIONS)))
    expect(() => resolveControllerVersions(r)).toThrow('HISTORICAL_CONTRACT_NOT_IDENTIFIABLE')
    r.attempts.reverse()
    expect(() => resolveControllerVersions(r)).toThrow('HISTORICAL_CONTRACT_NOT_IDENTIFIABLE')
  })
  it('resolves metadata-free historical contract only from full exact known request, never the response shape', () => {
    const r = run(), s = initialSession('lpm_versions', 'pl')
    const legacy = { ...r, versions: LEGACY_CONTROLLER_VERSIONS }, context = buildControllerContext(s, legacy)
    const request = new OpenAIControllerProvider({ apiKey: 'unused' }).prepare(context.messages, LEGACY_CONTROLLER_VERSIONS)
    r.attempts = [recordedRequest(request)]
    expect(resolveControllerVersions(r)).toEqual(LEGACY_CONTROLLER_VERSIONS)
    r.attempts[0].request = { body: { ...request.body, response_format: { type: 'json_schema', json_schema: { name: 'old_unknown', strict: true, schema: CONTROLLER_SCHEMA } } } }
    expect(() => resolveControllerVersions(r)).toThrow('HISTORICAL_CONTRACT_NOT_IDENTIFIABLE')
  })
  it.each([{}, { response: { understanding: {}, decision: {}, response: {} } }, { body: { response_format: { type: 'json_object' } } }])('no schema/prompt evidence means migration error, no fallback (%j)', request => {
    const r = run(); r.attempts = [recordedRequest(request)]
    expect(() => resolveControllerVersions(r)).toThrow('HISTORICAL_CONTRACT_NOT_IDENTIFIABLE')
  })
  it('contradictory recorded versions and changed policy/compiler are rejected', () => {
    const r = run(), s = initialSession('lpm_versions', 'pl'), p = new OpenAIControllerProvider({ apiKey: 'unused' })
    r.attempts = [LEGACY_CONTROLLER_VERSIONS, SEMANTIC_CONTROLLER_VERSIONS].map(versions => recordedRequest(p.prepare(buildControllerContext(s, { ...r, attempts: [], versions }).messages, versions)))
    expect(() => resolveControllerVersions(r)).toThrow('HISTORICAL_CONTRACT_NOT_IDENTIFIABLE')
    expect(() => controllerContract({ ...SEMANTIC_CONTROLLER_VERSIONS, compilerVersion: 'other' })).toThrow('UNSUPPORTED_CONTROLLER_VERSION')
    expect(() => controllerContract({ ...SEMANTIC_CONTROLLER_VERSIONS, policyVersion: 'other' })).toThrow('UNSUPPORTED_CONTROLLER_VERSION')
  })
  it('semantic transport fields remain closed and do not require technical identifiers or offsets', () => {
    expect(Object.keys(SEMANTIC_DECISION_SCHEMA.properties!)).toEqual(['understanding', 'decision', 'response'])
    const serialized = JSON.stringify(SEMANTIC_DECISION_SCHEMA)
    for (const forbidden of ['opId', 'dependsOn', 'group', 'revision', 'start', 'end', 'expectation']) expect(serialized).not.toContain(`"${forbidden}"`)
  })
  it('semantic reservation rejects a provider using the old schema or a changed prompt before API', () => {
    const s = initialSession('lpm_versions', 'pl'), p = new OpenAIControllerProvider({ apiKey: 'unused' })
    const messages = buildControllerContext(s, { ...run(), versions: SEMANTIC_CONTROLLER_VERSIONS }).messages
    expect(() => assertRequestContract(p.prepare(messages, LEGACY_CONTROLLER_VERSIONS), SEMANTIC_CONTROLLER_VERSIONS)).toThrow('REQUEST_CONTRACT_MISMATCH')
    expect(() => assertRequestContract({ body: { messages } }, SEMANTIC_CONTROLLER_VERSIONS)).toThrow('REQUEST_CONTRACT_MISMATCH')
    const prepared = p.prepare(messages, SEMANTIC_CONTROLLER_VERSIONS)
    prepared.body.messages = [{ role: 'system', content: 'changed' }]
    expect(() => assertRequestContract(prepared, SEMANTIC_CONTROLLER_VERSIONS)).toThrow('REQUEST_PROMPT_MISMATCH')
  })
})
