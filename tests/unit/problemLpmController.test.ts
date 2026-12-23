import { LEGACY_CONTROLLER_VERSIONS } from '../../src/lib/server/problem-lpm/controllerVersions'
import { describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { OpenAIControllerProvider, MINI_RATES } from '../../src/lib/server/problem-lpm/controllerProvider'
import { CONTROLLER_SCHEMA } from '../../src/lib/server/problem-lpm/controllerSchema'
import { CONTROLLER_PROMPT } from '../../src/lib/server/problem-lpm/controllerPrompt'
import { fields } from '../../src/lib/server/problem-lpm/integrity'
import { initialSession } from '../../src/lib/server/problem-lpm/model'
import { buildControllerContext } from '../../src/lib/server/problem-lpm/controllerContext'
import type { ControllerRun } from '../../src/lib/server/problem-lpm/controllerTypes'
const messages = [{ role: 'system' as const, content: 'Return JSON' }, { role: 'user' as const, content: '  Nie wiem. 🙂\nNie mam MES, chcę rozwiązania.  ' }]
function answer(overrides: object = {}) {
  return { model: 'gpt-4.1-mini-2025-04-14', choices: [{ finish_reason: 'stop', message: { content: '{"operations":[]}' } }], usage: { prompt_tokens: 1000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 500 }, completion_tokens_details: { reasoning_tokens: 0 } }, ...overrides }
}
describe('LPM provider/context contract (network is stubbed; no paid API)', () => {
  it('uses isolated exact-model Chat Completions configuration, literal Unicode and strict incremental schema', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(answer()))) as unknown as typeof fetch
    const provider = new OpenAIControllerProvider({ apiKey: 'test', fetcher })
    const request = provider.prepare(messages)
    expect(request.body).toMatchObject({ model: 'gpt-4.1-mini', store: false, stream: false, service_tier: 'default', max_completion_tokens: 6000, response_format: { type: 'json_schema', json_schema: { strict: true } } })
    expect(request.body).not.toHaveProperty('temperature'); expect(request.body).not.toHaveProperty('reasoning_effort')
    const result = await provider.generate(request, 1000)
    const call = vi.mocked(fetcher).mock.calls[0]
    expect(call[0]).toBe('https://api.openai.com/v1/chat/completions')
    expect(JSON.parse(String(call[1]?.body)).messages).toEqual(messages)
    expect(result).toMatchObject({ actualModel: 'gpt-4.1-mini-2025-04-14', finishReason: 'stop', usage: { input: 1000, cachedInput: 500, output: 100, reasoning: 0 } })
    expect(result.costUsd).toBeCloseTo((500 * 0.4 + 500 * 0.1 + 100 * 1.6) / 1e6)
    expect(request.reservationUsd).toBeGreaterThan(result.costUsd!)
  })
  it.each(['fetch', 'body'])('one timeout covers a stalled %s, including clients that ignore abort', async phase => {
    const fetcher = vi.fn(() => phase === 'fetch' ? new Promise(() => {}) : Promise.resolve({ ok: true, text: () => new Promise(() => {}) })) as unknown as typeof fetch
    const p = new OpenAIControllerProvider({ apiKey: 'test', fetcher })
    const r = await p.generate(p.prepare(messages), 5)
    expect(r).toMatchObject({ error: 'TIMEOUT', failureClass: 'transport', costUsd: null, actualModel: null })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it.each([
    [answer({ usage: undefined }), null],
    [answer({ usage: { prompt_tokens: 10, completion_tokens: 20 } }), null],
    [answer({ model: 'unexpected-model' }), null],
  ])('does not turn incomplete usage/model information into zero cost', async (body, expected) => {
    const p = new OpenAIControllerProvider({ apiKey: 'test', fetcher: vi.fn(async () => new Response(JSON.stringify(body))) as unknown as typeof fetch })
    expect((await p.generate(p.prepare(messages), 1000)).costUsd).toBe(expected)
  })
  it.each([
    [new Response('{}', { status: 429 }), 'HTTP_429', 'transport'],
    [new Response('not json'), 'INVALID_PROVIDER_JSON', 'response'],
    [new Response('null'), 'INVALID_PROVIDER_RESPONSE', 'response'],
    [new Response('[]'), 'INVALID_PROVIDER_RESPONSE', 'response'],
    [new Response(JSON.stringify(answer({ choices: [{ finish_reason: 'length', message: { content: '{' } }] }))), 'INCOMPLETE_RESPONSE', 'response'],
    [new Response(JSON.stringify(answer({ choices: [{ finish_reason: 'stop', message: { refusal: 'refused' } }] }))), 'MODEL_REFUSAL', 'response'],
  ])('distinguishes transport and response failures without retries', async (body, code, failureClass) => {
    const fetcher = vi.fn(async () => body) as unknown as typeof fetch, p = new OpenAIControllerProvider({ apiKey: 'test', fetcher })
    expect(await p.generate(p.prepare(messages), 1000)).toMatchObject({ error: code, failureClass })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('requires explicit rates for an unknown configured model to enforce a spend bound', () => {
    const p = new OpenAIControllerProvider({ apiKey: 'test', model: 'another-model' })
    expect(() => p.prepare(messages)).toThrow('PRICING_REQUIRED_FOR_BUDGET')
    expect(new OpenAIControllerProvider({ apiKey: 'test', model: 'another-model', rates: MINI_RATES }).prepare(messages).body.model).toBe('another-model')
  })
  it('strict schema fields match the canonical domain and do not expose server-owned metadata', () => {
    const defs = CONTROLLER_SCHEMA.$defs as Record<string, { properties?: object; required?: string[] }>
    for (const [kind, expected] of Object.entries(fields)) expect(Object.keys(defs[kind].properties || {}).sort()).toEqual([...expected].sort())
    const serialized = JSON.stringify(CONTROLLER_SCHEMA)
    for (const forbidden of ['engineVersion', 'rootStepId', 'costUsd', 'review', 'owner']) expect(serialized).not.toContain(`"${forbidden}"`)
  })
  it('context has canonical memory, literal originals, prior answers and explicit coverage; overflow fails closed', () => {
    const s = initialSession('lpm_test', 'pl')
    s.sources.s = { id: 's', sessionId: 'lpm_test', content: messages[1].content, role: 'user', sequence: 1, replyToInteractionId: null, score: null }
    const run: ControllerRun = { versions: LEGACY_CONTROLLER_VERSIONS, id: 'r', rootStepId: 'step', resumeOf: null, inputSequence: 1, status: 'running', startedAt: 0, startedRevision: 0, deadlineAt: 50000, attempts: [], error: null, failureClass: null }
    s.controllerRuns = { previous: { ...run, id: 'previous', status: 'needs_recovery', error: 'TIMEOUT' } }
    const context = buildControllerContext(s, run)
    expect(context.packet.latestMessage?.content).toBe(messages[1].content); expect(context.packet.matrix).toEqual(s.matrix)
    expect(context.packet.manifest.completeInteractionHistory).toBe(true)
    expect(context.packet.previousResult).toMatchObject({ runId: 'previous', status: 'needs_recovery', error: 'TIMEOUT' })
    expect(() => buildControllerContext(s, run, 10)).toThrow('CONTEXT_LIMIT')
    expect(CONTROLLER_PROMPT).toContain('not automatically no_information')
    expect(CONTROLLER_PROMPT).toContain('NOT sequential stages')
  })
  it('the entire new backend has no imports from legacy runtime, router or semantic writers', () => {
    const root = 'src/lib/server/problem-lpm'
    const paths = readdirSync(root).filter(p => p.endsWith('.ts'))
    for (const path of paths) {
      const code = readFileSync(`${root}/${path}`, 'utf8')
      const imports = [...code.matchAll(/(?:from\s+|import\s*\(|require\s*\()(['"])([^'"]+)\1/g)].map(m => m[2])
      expect(imports.filter(p => /makemyproblem-v2|llmRouter|openaiClient|engine2|legacy/i.test(p)), path).toEqual([])
    }
  })
  it('describes the operation delivery contract and restricts strategy focus to threads', () => {
    const schema = CONTROLLER_SCHEMA as unknown as { properties: { expectation: { anyOf: { properties: { kind: { enum: string[]; description?: string } } }[] } }; $defs: { strategy: { properties: { focus: unknown } }; threadRef: { anyOf: { properties: { kind: { enum: string[] } } }[] } } }
    expect(schema.properties.expectation.anyOf.map(v => v.properties.kind.enum[0])).toEqual(['interaction', 'matrix_result', 'matrix_only'])
    expect(schema.properties.expectation.anyOf[0].properties.kind.description).toContain('never strategy')
    expect(schema.$defs.strategy.properties.focus).toEqual({ type: 'array', items: { $ref: '#/$defs/threadRef' } })
    for (const ref of schema.$defs.threadRef.anyOf) expect(ref.properties.kind.enum).toEqual(['thread'])
    expect(CONTROLLER_PROMPT).toContain('Creating PROPOSE strategy does not itself present a proposal')
    expect(CONTROLLER_PROMPT).toContain('Do not add placeholder questions')
  })

})
