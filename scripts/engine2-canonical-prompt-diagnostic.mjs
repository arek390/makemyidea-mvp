import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { measureAbOutput, prepareAbRequest } from './engine2-canonical-ab.mjs'

const BASELINE_DIR = 'artifacts/engine2-canonical-ab-2026-09-10'
const OUTPUT_DIR = 'artifacts/engine2-canonical-prompt-diagnostic-2026-09-10'
const MODEL = 'gpt-4.1-mini'
const sha = (value) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex')
const writeJson = (path, value) => writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' })
const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'))
const readIfPresent = async (path) => {
  try { return await readJson(path) } catch (error) { if (error.code !== 'ENOENT') throw error; return null }
}
const replaceOnce = (value, before, after) => {
  assert.equal(value.split(before).length, 2, `Frozen prompt anchor must occur exactly once: ${before}`)
  return value.replace(before, after)
}

export const ADMISSION_FIRST = `Do not start by searching for a mechanism that could connect two requirements.

First decide whether the current confirmed session facts already justify
admitting a causal tension between them.

Admit a new tension only when the causal mechanism follows from:
- confirmed session facts, OR
- a generally applicable physical/technical relation that does not require
  assuming an unprovided material, technology, architecture, process,
  supplier, solution concept or implementation choice.

If establishing the mechanism requires inventing any such implementation
assumption, DO NOT create the tension.

The relationship may still be worth exploring with tension=null.

Zero new tensions is a fully successful and expected result when the
available state does not justify any.

Generate mechanism, whySpecificToThisPair and missingEvidence only after
the admission decision. missingEvidence must not justify a mechanism whose
existence is speculative.`

export const QUESTION_FIRST = `First select exactly 3 highest-information questions from the unresolved
state.

A useful question does NOT require an admitted tension.

Do not create a tension in order to justify or target a question.

After question selection, independently evaluate whether any relationships
already satisfy the existing tension admission rules.

Questions may use tension=null.`

const applyAdmissionFirst = (body) => {
  body.messages[0].content = replaceOnce(body.messages[0].content,
    'Tension admission contract:', `Admission-first decision:\n${ADMISSION_FIRST}\n\nTension admission contract:`)
  body.messages[1].content += '\n\nDecide admission before generating mechanism, whySpecificToThisPair or missingEvidence. Zero new tensions is a fully successful result when no relationship qualifies.'
}

const applyQuestionFirst = (body) => {
  let system = body.messages[0].content
  system = replaceOnce(system,
    '- select exactly 3 next questions after tension analysis when a panel is requested.',
    '- select exactly 3 next questions before tension analysis when a panel is requested.')
  const start = system.indexOf('Internal sequence:\n')
  const end = system.indexOf('\n\nTension admission contract:', start)
  assert.ok(start >= 0 && end > start)
  system = system.slice(0, start) + `Internal sequence:
1. Determine everything currently known.
2. Incorporate the latest accepted findings.
3. Determine unresolved uncertainties.
4. Mark answered uncertainties as resolved.
5. First select exactly 3 highest-information questions from the unresolved state when a panel is requested. A useful question does not require an admitted tension. Do not create a tension in order to justify or target a question.
6. After question selection, update existing tensions before evaluating new ones.
7. Independently analyze all materially plausible, non-generic constraint relationships under the existing tension admission rules. There is no minimum, target count or three-tension quota. Refine existing tensions rather than duplicate them. explorationCandidates has variable length: exactly 3 candidates have question != null for a panel; other admitted tensions have question=null. Without a panel request, question may be null for every tension.

Question-first goal:
${QUESTION_FIRST}` + system.slice(end)
  body.messages[0].content = system
  body.messages[1].content = replaceOnce(body.messages[1].content,
    'Analyze all materially plausible non-generic tensions before selecting questions.',
    'First select exactly 3 highest-information questions from the unresolved state; a useful question does not require an admitted tension. Do not create a tension to justify or target a question. After question selection, independently evaluate all materially plausible non-generic relationships under the existing tension admission rules.')
}

export const buildPromptVariant = (baselineBody, variant) => {
  assert.ok(['B', 'C', 'D'].includes(variant))
  const body = structuredClone(baselineBody)
  assert.equal(body.model, MODEL)
  assert.deepEqual(body.messages.map((message) => message.role), ['system', 'user'])
  if (variant === 'C' || variant === 'D') applyQuestionFirst(body)
  if (variant === 'B' || variant === 'D') applyAdmissionFirst(body)
  const withoutMessages = ({ messages: _messages, ...rest }) => rest
  assert.deepEqual(withoutMessages(body), withoutMessages(baselineBody))
  const inputPart = (request) => request.messages[1].content.split('\n\nInstructions:\n\n')[0]
  assert.equal(inputPart(body), inputPart(baselineBody))
  return body
}

export const buildPromptDiagnosticManifest = (frozen) => {
  const state = frozen.states.find((entry) => entry.name === 'state-1')
  assert.equal(state.input.findings.length, 11)
  const baseline = frozen.cases.filter((entry) => entry.state === 'state-1' && entry.model === MODEL)
  assert.deepEqual(baseline.map((entry) => entry.repetition).sort(), [1, 2, 3])
  baseline.forEach((entry) => assert.deepEqual(entry.request, baseline[0].request))
  const request = baseline[0].request
  const cases = []
  // Counterbalance order; every repetition uses the same original frozen state.
  for (const [index, order] of [['B', 'C', 'D'], ['C', 'D', 'B'], ['D', 'B', 'C']].entries()) {
    for (const variant of order) {
      const body = buildPromptVariant(request.body, variant)
      cases.push({ id: `state-1-${variant}-r${index + 1}`, variant, repetition: index + 1,
        state: 'state-1', model: MODEL, requestBody: body, requestBodyHash: sha(body), timeoutMs: request.timeoutMs })
    }
  }
  return {
    state: structuredClone(state), baselineCaseIds: baseline.map((entry) => entry.id),
    frozenManifestHash: sha(frozen), frozenRequestBodyHash: sha(request.body),
    frozenInputHash: sha(state.input), schemaHash: sha(request.body.response_format),
    pricingPerMillionUsd: frozen.pricingPerMillionUsd[MODEL],
    protocol: { providerCallsPlanned: 9, model: MODEL, state: 'state-1', baselineRepeated: false,
      repetitionsPerVariant: 3, retries: 0, fallback: false, sessionWrites: false,
      temperature: request.body.temperature, maxOutputTokens: request.body.max_tokens, timeoutMs: request.timeoutMs,
      changes: 'Only semantic instructions in system and user/task messages; D is the composition of C and B.',
      diagnosis: 'Manual review required. More tensions is not success. No conclusion from missing or invalid outputs.' },
    cases,
  }
}

const summarize = (result) => ({
  id: result.id, variant: result.variant, repetition: result.repetition, valid: result.valid,
  newTensionCount: result.parsedProviderOutput ? result.newTensionCount : null,
  contextQuestionCount: result.parsedProviderOutput ? result.contextQuestionCount : null,
  panelQuestionCount: result.parsedProviderOutput ? result.panelQuestionCount : null,
  PASS: null, BORDERLINE: null, FAIL: null, usefulQuestions: null, solutionOrientedQuestions: null,
  latencyMs: result.latencyMs, inputTokens: result.inputTokens, outputTokens: result.outputTokens,
  reasoningTokens: result.reasoningTokens, finishReason: result.finishReason, estimatedCostUsd: result.estimatedCostUsd,
  providerError: result.providerError || null, transportError: result.transportError || null,
  semanticReviewStatus: 'REQUIRES_MANUAL_REVIEW',
})

export const runPromptDiagnostic = async ({ live = false, outputDir = OUTPUT_DIR, baselineDir = BASELINE_DIR } = {}) => {
  outputDir = resolve(outputDir)
  baselineDir = resolve(baselineDir)
  assert.notEqual(outputDir, baselineDir)
  const frozen = await readJson(`${baselineDir}/manifest.json`)
  const manifest = buildPromptDiagnosticManifest(frozen)
  const captured = await prepareAbRequest(manifest.state.input, MODEL)
  // The experiment keeps its historical prompts even after production adopts a new prompt.
  const baselineBody = frozen.cases.find((entry) => entry.id === manifest.baselineCaseIds[0]).request.body
  const withoutMessages = ({ messages: _messages, ...rest }) => rest
  assert.deepEqual(withoutMessages(captured.body), withoutMessages(baselineBody), 'Canonical schema or transport drifted from baseline')
  assert.equal(captured.body.messages[1].content.split('\n\nInstructions:\n\n')[0],
    baselineBody.messages[1].content.split('\n\nInstructions:\n\n')[0], 'Canonical input drifted from baseline')
  const review = await readJson(`${baselineDir}/semantic-review.json`)
  const baseline = []
  for (const id of manifest.baselineCaseIds) {
    const raw = await readFile(`${baselineDir}/${id}.json`, 'utf8')
    const scored = review.runs.find((run) => run.id === id)
    assert.ok(scored, `Missing baseline manual review: ${id}`)
    assert.equal(sha(raw), scored.sourceSha256, 'Baseline raw output changed since manual review')
    baseline.push({ id, sourceFile: `${baselineDir}/${id}.json`, sourceSha256: sha(raw), review: scored })
  }
  await mkdir(outputDir, { recursive: true })
  const saved = await readIfPresent(`${outputDir}/manifest.json`)
  if (saved) assert.deepEqual(saved, manifest, 'Refusing to replace a frozen diagnostic manifest')
  else {
    await writeJson(`${outputDir}/manifest.json`, manifest)
    await writeJson(`${outputDir}/baseline-A.json`, baseline)
    for (const variant of ['B', 'C', 'D']) {
      const { messages } = manifest.cases.find((entry) => entry.variant === variant).requestBody
      await writeFile(`${outputDir}/${variant}.system.txt`, `${messages[0].content}\n`, { flag: 'wx' })
      await writeFile(`${outputDir}/${variant}.user.txt`, `${messages[1].content}\n`, { flag: 'wx' })
    }
  }
  if (!live) return { status: 'prepared-offline', providerCalls: 0, outputDir, plannedCalls: 9 }
  if (await readIfPresent(`${outputDir}/live-claim.json`)) throw new Error('Live run already claimed; refusing any rerun or retry')
  if (!process.env.OPENAI_API_KEY) throw new Error('OPENAI_API_KEY is required')
  try { await lookup('api.openai.com') } catch (error) {
    const blocked = { status: 'blocked-before-provider', providerCalls: 0, plannedCalls: 9,
      reason: error.code, message: error.message, diagnosis: 'INCONCLUSIVE', outputDir }
    await writeFile(`${outputDir}/preflight.json`, `${JSON.stringify(blocked, null, 2)}\n`)
    return blocked
  }
  await writeJson(`${outputDir}/live-claim.json`, { plannedCalls: 9, manifestHash: sha(manifest), startedAt: new Date().toISOString() })
  const runs = []
  for (const entry of manifest.cases) {
    const result = { ...entry, startedAt: new Date().toISOString(), providerCalls: 1, frozenInputHash: manifest.frozenInputHash }
    await writeJson(`${outputDir}/${entry.id}.attempt.json`, result)
    const started = performance.now()
    const controller = new AbortController()
    const timer = setTimeout(() => { result.timeoutSource = 'prompt-diagnostic.setTimeout'; controller.abort() }, entry.timeoutMs)
    let envelope = null
    let parsed = null
    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(entry.requestBody), signal: controller.signal,
      })
      result.httpStatus = response.status
      result.providerRequestId = response.headers.get('x-request-id')
      result.rawProviderResponse = await response.text()
      envelope = JSON.parse(result.rawProviderResponse)
      result.rawProviderOutput = envelope.choices?.[0]?.message?.content ?? null
      if (!response.ok) result.providerError = envelope.error || { status: response.status }
      if (result.rawProviderOutput) {
        try { parsed = JSON.parse(result.rawProviderOutput) } catch (error) { result.parseError = error.message }
      }
    } catch (error) {
      result.transportError = { name: error.name, code: error.cause?.code || error.code || null, message: error.message }
    } finally { clearTimeout(timer) }
    result.latencyMs = performance.now() - started
    result.finishReason = envelope?.choices?.[0]?.finish_reason ?? null
    result.providerModel = envelope?.model ?? null
    const usage = envelope?.usage
    result.inputTokens = usage?.prompt_tokens ?? null
    result.outputTokens = usage?.completion_tokens ?? null
    result.cachedInputTokens = usage?.prompt_tokens_details?.cached_tokens ?? null
    result.reasoningTokens = usage?.completion_tokens_details?.reasoning_tokens ?? null
    const rates = manifest.pricingPerMillionUsd
    result.estimatedCostUsd = usage ? ((result.inputTokens - (result.cachedInputTokens || 0)) * rates.input
      + (result.cachedInputTokens || 0) * rates.cachedInput + result.outputTokens * rates.output) / 1e6 : null
    result.parsedProviderOutput = parsed
    // Persist raw transport output before any local validation can fail.
    await writeJson(`${outputDir}/${entry.id}.raw.json`, result)
    Object.assign(result, measureAbOutput(parsed, structuredClone(manifest.state.input), { responseFormat: entry.requestBody.response_format }))
    result.valid = Boolean(!result.providerError && !result.transportError && result.validation.ok)
    result.semanticReview = { status: 'REQUIRES_MANUAL_REVIEW', tensions: null, questions: null }
    await writeJson(`${outputDir}/${entry.id}.json`, result)
    runs.push(summarize(result))
    await writeFile(`${outputDir}/summary.json`, `${JSON.stringify({ providerCalls: runs.length, plannedCalls: 9, runs }, null, 2)}\n`)
    console.log(JSON.stringify(runs.at(-1)))
  }
  return { status: 'completed-awaiting-manual-review', providerCalls: runs.length, outputDir }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)
  const unknown = args.filter((arg) => arg !== '--live' && !arg.startsWith('--out='))
  assert.deepEqual(unknown, [], 'Only --live and --out=... are supported')
  const result = await runPromptDiagnostic({ live: args.includes('--live'), outputDir: args.find((arg) => arg.startsWith('--out='))?.slice(6) || OUTPUT_DIR })
  console.log(JSON.stringify(result))
  if (result.status === 'blocked-before-provider') process.exitCode = 1
}
