import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildCanonicalAbStates } from '../fixtures/engine2CanonicalAb.mjs'
import { EVAL_AB_TIMEOUT_MS, measureAbOutput, prepareAbRequest, runCanonicalAb } from '../../scripts/engine2-canonical-ab.mjs'
import { ENGINE2_STATE_ANALYSIS_TIMEOUT_MS } from '../../src/lib/server/engine2StateAnalyzer.js'

vi.mock('node:dns/promises', () => ({ lookup: vi.fn(async () => ({ address: '127.0.0.1' })) }))
const originalArgv = process.argv
const directories: string[] = []
afterEach(async () => {
  process.argv = originalArgv
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  for (const path of directories.splice(0)) await rm(path, { recursive: true, force: true })
})

describe('canonical A/B dry-run protocol', () => {
  it('freezes 11 exact requirements and an independent later state', () => {
    const [initial, refinement] = buildCanonicalAbStates()
    expect(initial.input.findings).toHaveLength(11)
    expect(initial.input.findings.at(-1)).toMatchObject({
      id: 'engine2-finding-d90481f29500da29745f',
      text: 'Produkt powinien mieć krótki czas rozwoju oraz uruchomienia produkcji seryjnej.',
    })
    expect(initial.input.tensions).toEqual([])
    expect(initial.input.questions).toEqual([])
    expect(refinement.input.findings).toHaveLength(12)
    expect(refinement.input.findings.slice(0, 11)).toEqual(initial.input.findings)
    expect(refinement.input.tensions.every((tension) => tension.identityStatus === 'resolved')).toBe(true)
    expect(refinement.input.questions.filter((question) => question.status === 'answered')).toHaveLength(2)
    initial.input.findings[0].text = 'Mutated run input'
    expect(refinement.input.findings[0].text).not.toBe('Mutated run input')
    expect(buildCanonicalAbStates()[0].input.findings[0].text).not.toBe('Mutated run input')
  })

  it('keeps final semantic messages and schema identical, changing only required transport fields', async () => {
    for (const state of buildCanonicalAbStates()) {
      const a = await prepareAbRequest(state.input, 'gpt-4.1-mini')
      const b = await prepareAbRequest(state.input, 'gpt-5-mini')
      expect(a.semanticRequestHash).toBe(b.semanticRequestHash)
      expect(a.body.messages).toEqual(b.body.messages)
      expect(a.body.response_format).toEqual(b.body.response_format)
      expect(a.body.max_tokens).toBe(b.body.max_completion_tokens)
      expect(b.body).not.toHaveProperty('temperature')
      expect(b.body).not.toHaveProperty('reasoning_effort')
      expect(a.timeoutMs).toBe(b.timeoutMs)
    }
  })

  it('measures answered context duplicates without changing the frozen input', () => {
    const state = buildCanonicalAbStates()[1].input
    const before = JSON.stringify(state)
    const answered = state.questions[1]
    const output = { schemaVersion: 'engine2.state_analysis.v2', tensionChanges: [], explorationCandidates: [{
      tension: null, groundedInFindingIds: answered.groundedInFindingIds,
      uncertainty: { key: 'different_key', description: 'Same exploration target.' },
      question: { text: 'A paraphrase?', reason: 'Context.', intentKind: answered.intentKind, facetKind: answered.facetKind, subjectRef: answered.subjectRef },
    }] }
    const measured = measureAbOutput(output, state)
    expect(measured.answeredQuestionDuplicateAttempts).toBe(1)
    expect(measured.panelQuestionCount).toBe(1)
    expect(measured.validation.ok).toBe(false)
    expect(JSON.stringify(state)).toBe(before)
  })

  it('executes exactly 12 single-attempt requests with no fallback and refuses an accidental rerun', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'engine2-ab-test-'))
    directories.push(directory)
    process.argv = ['node', 'eval', '--ab', '--live', `--out=${directory}`]
    vi.stubEnv('OPENAI_API_KEY', 'unit-test-only')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      error: { message: 'Deliberate provider rejection in offline test.' },
    }), { status: 400 }))
    vi.stubGlobal('fetch', fetchMock)
    await runCanonicalAb()
    expect(fetchMock).toHaveBeenCalledTimes(12)
    const summary = JSON.parse(await readFile(join(directory, 'summary.json'), 'utf8'))
    expect(summary.providerCalls).toBe(12)
    expect(summary.runs).toHaveLength(12)
    expect(summary.runs.every((run: { valid: boolean }) => !run.valid)).toBe(true)
    await expect(runCanonicalAb()).rejects.toMatchObject({ code: 'EEXIST' })
    expect(fetchMock).toHaveBeenCalledTimes(12)
  })

  it.each([200, 429])('resumes only six client timeouts once, preserves original files and merges HTTP %i results', async (status) => {
    const directory = await mkdtemp(join(tmpdir(), 'engine2-ab-resume-test-'))
    directories.push(directory)
    vi.stubEnv('OPENAI_API_KEY', 'unit-test-only')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const parsed = {
      schemaVersion: 'engine2.state_analysis.v2', tensionChanges: [],
      explorationCandidates: ['usage_condition', 'boundary', 'priority'].map((facetKind) => ({
        tension: null, groundedInFindingIds: ['F1'],
        uncertainty: { key: facetKind, description: 'An unresolved facet.' },
        question: { text: 'What is the constraint?', reason: 'Identify the constraint.',
          intentKind: 'describe_context', facetKind,
          subjectRef: { kind: 'finding', findingId: 'F1' } },
      })),
    }
    const success = () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(parsed) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 50, completion_tokens_details: { reasoning_tokens: 20 } },
    }), { status: 200 })
    const fetchMock = vi.fn(async (_url, options) => {
      const body = JSON.parse(options.body)
      if (body.model === 'gpt-4.1-mini') return success()
      return await new Promise<Response>((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new DOMException('Aborted by client timer', 'AbortError')), { once: true }))
    })
    vi.stubGlobal('fetch', fetchMock)
    process.argv = ['node', 'eval', '--ab', '--live', '--timeout-ms', '1', `--out=${directory}`]
    await runCanonicalAb()
    const manifestRaw = await readFile(join(directory, 'manifest.json'), 'utf8')
    const manifest = JSON.parse(manifestRaw)
    const originals = new Map<string, string>()
    for (const entry of manifest.cases) {
      originals.set(entry.id, await readFile(join(directory, `${entry.id}.json`), 'utf8'))
      if (entry.model === 'gpt-5-mini') expect(JSON.parse(originals.get(entry.id)!)).toMatchObject({ timeoutSource: 'eval-runner.setTimeout', finishReason: null })
    }
    fetchMock.mockClear()
    fetchMock.mockImplementation(async () => status === 200 ? success() : new Response(JSON.stringify({ error: { code: 'rate_limit_exceeded' } }), { status }))
    process.argv = ['node', 'eval', '--ab', '--live', '--resume', '--model', 'gpt-5-mini', '--timeout-ms', '120000', `--out=${directory}`]
    await runCanonicalAb()
    expect(fetchMock).toHaveBeenCalledTimes(6)
    const expected = manifest.cases.filter((entry) => entry.model === 'gpt-5-mini')
    for (const [index, call] of fetchMock.mock.calls.entries()) expect(call[1].body).toBe(JSON.stringify(expected[index].request.body))
    expect(await readFile(join(directory, 'manifest.json'), 'utf8')).toBe(manifestRaw)
    for (const entry of manifest.cases) expect(await readFile(join(directory, `${entry.id}.json`), 'utf8')).toBe(originals.get(entry.id))
    const summary = JSON.parse(await readFile(join(directory, 'summary.json'), 'utf8'))
    expect(summary.providerCallsThisInvocation).toBe(6)
    expect(summary.providerCalls).toBe(18)
    expect(summary.runs).toHaveLength(12)
    expect(summary.runs.filter((run) => run.valid)).toHaveLength(status === 200 ? 12 : 6)
    const resumed = JSON.parse(await readFile(join(directory, 'resume-gpt-5-mini', `${expected[0].id}.json`), 'utf8'))
    expect(resumed.timeoutMs).toBe(120000)
    expect(resumed.frozenTimeoutMs).toBe(35000)
    if (status === 200) expect(resumed).toMatchObject({ inputTokens: 100, outputTokens: 50, reasoningTokens: 20, finishReason: 'stop', estimatedCostUsd: 0.000125 })
    else expect(resumed.providerError.code).toBe('rate_limit_exceeded')
    expect(ENGINE2_STATE_ANALYSIS_TIMEOUT_MS).toBe(35000)
    expect(EVAL_AB_TIMEOUT_MS).toBe(120000)
    await expect(runCanonicalAb()).rejects.toMatchObject({ code: 'EEXIST' })
    expect(fetchMock).toHaveBeenCalledTimes(6)
  })

  it.each(['stop', 'length'])('raises only the GPT-5-mini eval budget once and records %s without escalation', async (finishReason) => {
    const directory = await mkdtemp(join(tmpdir(), 'engine2-ab-budget-test-'))
    directories.push(directory)
    vi.stubEnv('OPENAI_API_KEY', 'unit-test-only')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const output = { schemaVersion: 'engine2.state_analysis.v2', tensionChanges: [], explorationCandidates:
      ['existence', 'boundary', 'usage_condition'].map((facetKind) => ({
        tension: null, groundedInFindingIds: ['F1'],
        uncertainty: { key: facetKind, description: 'Context.' },
        question: { text: 'Which constraint applies?', reason: 'Context.', intentKind: 'describe_context', facetKind,
          subjectRef: { kind: 'finding', findingId: 'F1' } },
      })) }
    const response = (reason: string, tokens = 3600) => new Response(JSON.stringify({
      choices: [{ message: { content: reason === 'length' ? '' : JSON.stringify(output) }, finish_reason: reason }],
      usage: { prompt_tokens: 100, completion_tokens: tokens, completion_tokens_details: { reasoning_tokens: reason === 'length' ? tokens : 4000 } },
    }), { status: 200 })
    const fetchMock = vi.fn(async (_url, options) => {
      if (JSON.parse(options.body).model === 'gpt-5-mini') throw new DOMException('Client timeout', 'AbortError')
      return response('stop', 7000)
    })
    vi.stubGlobal('fetch', fetchMock)
    process.argv = ['node', 'eval', '--ab', '--live', `--out=${directory}`]
    await runCanonicalAb()
    fetchMock.mockImplementation(async () => response('length'))
    process.argv.push('--resume', '--model', 'gpt-5-mini')
    await runCanonicalAb()
    const manifestRaw = await readFile(join(directory, 'manifest.json'), 'utf8')
    const manifest = JSON.parse(manifestRaw)
    const protectedFiles = manifest.cases.map((entry) => `${entry.id}.json`)
      .concat(manifest.cases.filter((entry) => entry.model === 'gpt-5-mini').map((entry) => `resume-gpt-5-mini/${entry.id}.json`))
    const previousContents = await Promise.all(protectedFiles.map((path) => readFile(join(directory, path), 'utf8')))
    fetchMock.mockClear()
    fetchMock.mockImplementation(async () => response(finishReason, finishReason === 'length' ? 12000 : 7000))
    process.argv.push('--max-output-tokens', '12000')
    await runCanonicalAb()
    expect(fetchMock).toHaveBeenCalledTimes(6)
    const expected = manifest.cases.filter((entry) => entry.model === 'gpt-5-mini')
    fetchMock.mock.calls.forEach((call, index) => {
      expect(JSON.parse(call[1].body)).toEqual({ ...expected[index].request.body, max_completion_tokens: 12000 })
      expect(JSON.parse(call[1].body)).not.toHaveProperty('reasoning_effort')
    })
    expect(await readFile(join(directory, 'manifest.json'), 'utf8')).toBe(manifestRaw)
    expect(await Promise.all(protectedFiles.map((path) => readFile(join(directory, path), 'utf8')))).toEqual(previousContents)
    const summary = JSON.parse(await readFile(join(directory, 'summary.json'), 'utf8'))
    expect(summary.providerCalls).toBe(24)
    expect(summary.providerCallsThisInvocation).toBe(6)
    expect(summary.runs).toHaveLength(12)
    const resultFile = summary.runs.find((run) => run.id === expected[0].id).resultFile
    expect(resultFile).toBe(`resume-gpt-5-mini-tokens-12000/${expected[0].id}.json`)
    const result = JSON.parse(await readFile(join(directory, resultFile), 'utf8'))
    expect(result).toMatchObject({ maxOutputTokens: 12000, frozenMaxOutputTokens: 3600,
      inputTokens: 100, outputTokens: finishReason === 'length' ? 12000 : 7000,
      reasoningTokens: finishReason === 'length' ? 12000 : 4000, finishReason,
      valid: finishReason === 'stop', timeoutMs: 120000 })
    expect(result.estimatedCostUsd).toBeCloseTo(finishReason === 'length' ? 0.024025 : 0.014025)
    await expect(runCanonicalAb()).rejects.toMatchObject({ code: 'EEXIST' })
    expect(fetchMock).toHaveBeenCalledTimes(6)
  })

  it.each(['0', '12001', 'invalid'])('rejects unsupported output budget %s before any call', async (limit) => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    process.argv = ['node', 'eval', '--ab', '--live', '--resume', '--model', 'gpt-5-mini', '--max-output-tokens', limit]
    await expect(runCanonicalAb()).rejects.toThrow('Eval --max-output-tokens')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
