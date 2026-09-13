import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildCanonicalAbStates } from '../fixtures/engine2CanonicalAb.mjs'
import { FROZEN_BASELINE_SYSTEM_PROMPT, FROZEN_BASELINE_TASK_INSTRUCTIONS } from '../fixtures/engine2CanonicalPromptBaseline.mjs'
import { prepareAbRequest } from '../../scripts/engine2-canonical-ab.mjs'
import { ADMISSION_FIRST, QUESTION_FIRST, buildPromptVariant, buildPromptDiagnosticManifest, runPromptDiagnostic } from '../../scripts/engine2-canonical-prompt-diagnostic.mjs'

vi.mock('node:dns/promises', () => ({ lookup: vi.fn(async () => ({ address: '127.0.0.1' })) }))
const directories: string[] = []
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.mocked(lookup).mockResolvedValue({ address: '127.0.0.1', family: 4 } as never)
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
})

const frozenManifest = async () => {
  const states = buildCanonicalAbStates()
  const request = await prepareAbRequest(states[0].input, 'gpt-4.1-mini')
  request.body.messages[0].content = FROZEN_BASELINE_SYSTEM_PROMPT
  request.body.messages[1].content = `${request.body.messages[1].content.split('\n\nInstructions:\n\n')[0]}\n\nInstructions:\n\n${FROZEN_BASELINE_TASK_INSTRUCTIONS}`
  request.semanticRequestHash = createHash('sha256').update(JSON.stringify({ messages: request.body.messages, response_format: request.body.response_format })).digest('hex')
  return { states, cases: [1, 2, 3].map((repetition) => ({
    id: `state-1-gpt-4.1-mini-r${repetition}`, state: 'state-1', model: 'gpt-4.1-mini', repetition, request,
  })), pricingPerMillionUsd: { 'gpt-4.1-mini': { input: 0.4, cachedInput: 0.1, output: 1.6 } } }
}

const setup = async () => {
  const directory = await mkdtemp(join(tmpdir(), 'engine2-prompt-diagnostic-'))
  directories.push(directory)
  const baselineDir = join(directory, 'baseline')
  const outputDir = join(directory, 'diagnostic')
  await mkdir(baselineDir)
  const frozen = await frozenManifest()
  await writeFile(join(baselineDir, 'manifest.json'), JSON.stringify(frozen))
  const runs = []
  for (const entry of frozen.cases) {
    const raw = JSON.stringify({ id: entry.id, valid: true })
    await writeFile(join(baselineDir, `${entry.id}.json`), raw)
    runs.push({ id: entry.id, sourceSha256: createHash('sha256').update(raw).digest('hex') })
  }
  await writeFile(join(baselineDir, 'semantic-review.json'), JSON.stringify({ runs }))
  return { baselineDir, outputDir, frozen }
}

describe('prompt-only canonical diagnostic', () => {
  it('changes only semantic instructions and composes D from the identical B and C changes', async () => {
    const frozen = await frozenManifest()
    const original = structuredClone(frozen)
    const a = frozen.cases[0].request.body
    const manifest = buildPromptDiagnosticManifest(frozen)
    expect(manifest.cases).toHaveLength(9)
    expect(manifest.state.name).toBe('state-1')
    expect(manifest.protocol).toMatchObject({ temperature: 0.12, maxOutputTokens: 3600, timeoutMs: 35000 })
    for (const variant of ['B', 'C', 'D']) {
      const cases = manifest.cases.filter((entry) => entry.variant === variant)
      expect(cases.map((entry) => entry.repetition)).toEqual([1, 2, 3])
      expect(new Set(cases.map((entry) => entry.requestBodyHash)).size).toBe(1)
      const b = cases[0].requestBody
      expect({ ...b, messages: a.messages }).toEqual(a)
      expect(b.messages[1].content.split('\n\nInstructions:')[0]).toBe(a.messages[1].content.split('\n\nInstructions:')[0])
      expect(b.messages[0].content.split('\n\nRules:')[1]).toBe(a.messages[0].content.split('\n\nRules:')[1])
      if (variant !== 'C') expect(b.messages[0].content).toContain(ADMISSION_FIRST)
      if (variant !== 'B') {
        expect(b.messages[0].content).toContain(QUESTION_FIRST)
        expect(b.messages[0].content).not.toContain('Only after tension analysis')
        expect(b.messages[1].content).not.toContain('tensions before selecting questions')
      }
    }
    const c = buildPromptVariant(a, 'C')
    const admission = (s: string) => s.split('Tension admission contract:')[1].split('\n\nRules:')[0]
    expect(admission(c.messages[0].content)).toBe(admission(a.messages[0].content))
    expect(buildPromptVariant(a, 'D')).toEqual(buildPromptVariant(c, 'B'))
    expect(frozen).toEqual(original)
  })

  it.each(['http-error', 'abort', 'length'])('makes nine single attempts without fallback after %s, and refuses reruns', async (kind) => {
    const { baselineDir, outputDir, frozen } = await setup()
    vi.stubEnv('OPENAI_API_KEY', 'offline-unit-test')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const fetchMock = vi.fn(async () => {
      if (kind === 'abort') throw new DOMException('Simulated client timeout', 'AbortError')
      return new Response(JSON.stringify(kind === 'http-error' ? { error: { code: 'deliberate_unit_test_error' } } : {
        choices: [{ message: { content: '{"schemaVersion":' }, finish_reason: 'length' }],
        usage: { prompt_tokens: 100, completion_tokens: 50 },
      }), { status: kind === 'http-error' ? 400 : 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    expect(await runPromptDiagnostic({ live: true, baselineDir, outputDir })).toMatchObject({ providerCalls: 9 })
    expect(fetchMock).toHaveBeenCalledTimes(9)
    const manifest = JSON.parse(await readFile(join(outputDir, 'manifest.json'), 'utf8'))
    for (const [index, call] of fetchMock.mock.calls.entries()) {
      expect(JSON.parse(call[1].body)).toEqual(manifest.cases[index].requestBody)
      const raw = JSON.parse(await readFile(join(outputDir, `${manifest.cases[index].id}.raw.json`), 'utf8'))
      expect(raw.providerCalls).toBe(1)
    }
    const summary = JSON.parse(await readFile(join(outputDir, 'summary.json'), 'utf8'))
    expect(summary.runs).toHaveLength(9)
    expect(summary.runs.every((run) => run.PASS === null && run.usefulQuestions === null && !run.valid)).toBe(true)
    expect(JSON.parse(await readFile(join(baselineDir, 'manifest.json'), 'utf8'))).toEqual(frozen)
    await expect(runPromptDiagnostic({ live: true, baselineDir, outputDir })).rejects.toThrow('already claimed')
    expect(fetchMock).toHaveBeenCalledTimes(9)
  })

  it('prepares without calls and records DNS failure without claiming or consuming any case', async () => {
    const { baselineDir, outputDir } = await setup()
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await runPromptDiagnostic({ baselineDir, outputDir })).toMatchObject({ providerCalls: 0, plannedCalls: 9 })
    vi.stubEnv('OPENAI_API_KEY', 'offline-unit-test')
    vi.mocked(lookup).mockRejectedValueOnce(Object.assign(new Error('DNS blocked'), { code: 'ENOTFOUND' }))
    expect(await runPromptDiagnostic({ live: true, baselineDir, outputDir })).toMatchObject({ providerCalls: 0, reason: 'ENOTFOUND', diagnosis: 'INCONCLUSIVE' })
    expect(fetchMock).not.toHaveBeenCalled()
    await expect(readFile(join(outputDir, 'live-claim.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
