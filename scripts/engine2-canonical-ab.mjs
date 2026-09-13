import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { buildGenerationUserPrompt } from '../llm/llmPrompts.mjs'
import { buildCanonicalAbStates } from '../tests/fixtures/engine2CanonicalAb.mjs'
import { analyzeEngine2State, applyEngine2StateAnalysis, buildEngine2StateAnalysisInput, canonicalQuestionIdentityKey, canonicalTensionPairKey, validateEngine2StateAnalysisTransport } from '../src/lib/server/engine2StateAnalyzer.js'
import { buildEngine2ReferenceTransport } from '../src/lib/server/engine2ReferenceCatalog.js'

const sha = (value) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex')
const writeJson = (path, value) => writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' })
const readJsonIfPresent = async (path) => {
  try { return JSON.parse(await readFile(path, 'utf8')) } catch (error) { if (error.code !== 'ENOENT') throw error; return null }
}
export const EVAL_AB_TIMEOUT_MS = 120_000

const cliOption = (name) => {
  const inline = process.argv.find((arg) => arg.startsWith(`${name}=`))
  if (inline) return inline.slice(name.length + 1)
  const index = process.argv.indexOf(name)
  if (index < 0) return null
  const value = process.argv[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`)
  return value
}

const isClientTimeout = (result) => Boolean(result?.transportError && !result.rawProviderResponse && !result.httpStatus
  && (result.timeoutSource === 'eval-runner.setTimeout' || result.transportError.name === 'AbortError'))

const updateTransportReport = async (outputDir, manifest, results, status) => {
  const path = `${outputDir}/REPORT.md`
  let previous = ''
  try { previous = await readFile(path, 'utf8') } catch (error) { if (error.code !== 'ENOENT') throw error }
  const marker = '<!-- latest-ab-transport -->'
  const rows = manifest.cases.map((entry) => {
    const result = results.get(entry.id)
    const error = result?.providerError ? `provider: ${result.providerError.code || result.httpStatus}`
      : result?.transportError ? `client: ${result.transportError.name}` : '-'
    return `| ${entry.id} | ${result?.latencyMs?.toFixed(1) ?? '-'} | ${result?.finishReason ?? '-'} | ${result?.inputTokens ?? '-'} / ${result?.outputTokens ?? '-'} / ${result?.reasoningTokens ?? '-'} | ${result ? result.validation?.ok ? 'PASS' : 'FAIL' : '-'} | ${result?.estimatedCostUsd?.toFixed(6) ?? '-'} | ${error} |`
  })
  const report = `${previous.split(marker)[0].trimEnd()}\n\n${marker}\n## Latest Transport Status\n\n${status}\n\nOriginal result files remain unchanged. Resumed results, when present, are in the model's resume folder; summary.json selects the latest result for each case. No semantic scoring was performed. Unknown tokens and cost are shown as '-', not zero.\n\n| Case | Latency ms | finishReason | Input / output / reasoning | Validation | Cost USD | Error |\n| --- | ---: | --- | --- | --- | ---: | --- |\n${rows.join('\n')}\n`
  await writeFile(path, report)
}
const models = ['gpt-4.1-mini', 'gpt-5-mini']
const pricing = {
  'gpt-4.1-mini': { input: 0.40, cachedInput: 0.10, output: 1.60 },
  'gpt-5-mini': { input: 0.25, cachedInput: 0.025, output: 2.00 },
}

// Capture the canonical task and reproduce the router's skipPreprocess message construction.
export const prepareAbRequest = async (input, model) => {
  let options
  await analyzeEngine2State({ input: structuredClone(input), requirePanel: true, runTask: async (captured) => {
    options = captured
    return { ok: false, meta: { providerCalled: false, errorCategory: 'OFFLINE_PREPARATION' } }
  } })
  const messages = [
    { role: 'system', content: options.systemPrompt },
    { role: 'user', content: buildGenerationUserPrompt({
      task: options.task, language: options.language, summary: '', instructions: options.taskInstructions,
      cleanedInput: options.input.slice(0, options.maxInputChars).replace(/\s+/g, ' ').trim(),
    }) },
  ]
  const body = { model, messages, response_format: options.responseFormat }
  if (model === 'gpt-5-mini') body.max_completion_tokens = options.maxOutputTokens
  else { body.max_tokens = options.maxOutputTokens; body.temperature = options.temperature }
  return { body, timeoutMs: options.timeoutMs, semanticRequestHash: sha({ messages, response_format: options.responseFormat }) }
}

export const measureAbOutput = (parsed, state, { responseFormat = null } = {}) => {
  // Frozen historical requests retain their original contract. Select decoding
  // from the request schema, never by guessing what a model-returned ID resembles.
  const usesAliases = responseFormat?.json_schema?.schema?.properties?.explorationCandidates?.items?.properties?.groundedInFindingIds?.items?.pattern === '^F[1-9][0-9]*$'
  let transportValidation = null
  if (usesAliases) {
    const context = buildEngine2StateAnalysisInput(state)
    const { catalog } = buildEngine2ReferenceTransport(context)
    transportValidation = validateEngine2StateAnalysisTransport(parsed, context, catalog, { requirePanel: true })
    parsed = transportValidation.ok ? transportValidation.output : null
  }
  const applied = applyEngine2StateAnalysis({ analysis: parsed, existingTensions: structuredClone(state.tensions),
    ...structuredClone(state), nowIso: '2026-09-10T11:00:00.000Z', requirePanel: !usesAliases })
  const candidates = Array.isArray(parsed?.explorationCandidates) ? parsed.explorationCandidates : []
  const existingPairs = new Map(state.tensions.map((tension) => [tension.pairKey, tension.id]))
  const seenPairs = new Set()
  const seenQuestions = new Set()
  const duplicateCreates = []
  const duplicateQuestions = []
  for (const [index, candidate] of candidates.entries()) {
    let targetRef = candidate.tension?.targetTensionId || null
    if (candidate.tension?.mode === 'create') {
      const pairKey = canonicalTensionPairKey({ trialId: state.trialId, ...candidate.tension })
      if (existingPairs.has(pairKey) || seenPairs.has(pairKey)) duplicateCreates.push({ index, pairKey, existing: existingPairs.has(pairKey), withinDelta: seenPairs.has(pairKey) })
      seenPairs.add(pairKey)
      targetRef = existingPairs.get(pairKey) || `engine2-tension-${sha(pairKey).slice(0, 24)}`
    }
    if (candidate.question) {
      const identityKey = canonicalQuestionIdentityKey({ targetRef, ...candidate.question })
      const previous = state.questions.find((question) => question.identityKey === identityKey)
      if (previous || seenQuestions.has(identityKey)) duplicateQuestions.push({ index, identityKey, previousId: previous?.id || null, previousStatus: previous?.status || null, withinDelta: seenQuestions.has(identityKey) })
      seenQuestions.add(identityKey)
    }
  }
  return {
    validation: transportValidation || applied.validation, parsedCanonicalOutput: applied.validation.output,
    explorationCandidateCount: candidates.length,
    newTensionCount: candidates.filter((candidate) => candidate.tension?.mode === 'create').length,
    refinedTensionCount: applied.tensionDiagnostics.refinedTensionCount || 0,
    refineAttemptCount: candidates.filter((candidate) => candidate.tension?.mode === 'refine').length,
    strongTensionCount: candidates.filter((candidate) => candidate.tension?.hypothesisStrength === 'strong').length,
    plausibleTensionCount: candidates.filter((candidate) => candidate.tension?.hypothesisStrength === 'plausible').length,
    contextQuestionCount: candidates.filter((candidate) => candidate.question && !candidate.tension).length,
    tensionProbeQuestionCount: candidates.filter((candidate) => candidate.question && candidate.tension).length,
    panelQuestionCount: candidates.filter((candidate) => candidate.question).length,
    duplicateCreates, duplicateQuestions,
    openQuestionReuseAttempts: duplicateQuestions.filter((entry) => entry.previousStatus === 'open').length,
    answeredQuestionDuplicateAttempts: duplicateQuestions.filter((entry) => entry.previousStatus === 'answered').length,
    dryRunApplication: { ok: applied.ok, tensions: applied.tensions, tensionDiagnostics: applied.tensionDiagnostics },
  }
}

export const runCanonicalAb = async () => {
  const live = process.argv.includes('--live')
  const resume = process.argv.includes('--resume')
  const onlyModel = cliOption('--model')
  const outputLimitOption = cliOption('--max-output-tokens')
  const maxOutputTokens = outputLimitOption === null ? null : Number(outputLimitOption)
  if (maxOutputTokens !== null && (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens <= 0 || maxOutputTokens > 12000)) throw new Error('Eval --max-output-tokens must be an integer from 1 to 12000; no automatic budget escalation')
  if (maxOutputTokens !== null && (!resume || onlyModel !== 'gpt-5-mini')) throw new Error('--max-output-tokens requires --resume --model gpt-5-mini')
  const timeoutMs = Number(cliOption('--timeout-ms') ?? EVAL_AB_TIMEOUT_MS)
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) throw new Error('Invalid eval-only timeout')
  if (onlyModel && !models.includes(onlyModel)) throw new Error('Unknown --model')
  if (resume && (!live || !onlyModel)) throw new Error('--resume requires --live and --model')
  if (onlyModel && !resume) throw new Error('--model requires --resume')
  const outputDir = resolve(cliOption('--out') || 'artifacts/engine2-canonical-ab-2026-09-10')
  await mkdir(outputDir, { recursive: true })
  const states = buildCanonicalAbStates()
  const cases = []
  // Alternate model order by repetition; no run contributes to a later input.
  for (let repetition = 1; repetition <= 3; repetition++) {
    for (const state of states) {
      for (const model of repetition === 2 ? [...models].reverse() : models) {
        cases.push({ id: `${state.name}-${model}-r${repetition}`, state: state.name, model, repetition,
          request: await prepareAbRequest(state.input, model) })
      }
    }
  }
  for (const state of states) {
    if (new Set(cases.filter((entry) => entry.state === state.name).map((entry) => entry.request.semanticRequestHash)).size !== 1) throw new Error('Semantic requests must be identical within each state')
  }
  const manifest = {
    states, cases, pricingPerMillionUsd: pricing,
    pricingSources: models.map((model) => `https://developers.openai.com/api/docs/models/${model}`),
    pricingCheckedAt: '2026-09-10',
    protocol: { providerCallsPlanned: 12, repetitions: 3, retries: 0, fallback: false, sessionWrites: false,
      reasoningEffort: 'provider default (not overridden)',
      transportDifference: 'gpt-5-mini: omit unsupported temperature; use max_completion_tokens instead of max_tokens.',
      tokenBudgetCaveat: 'The unchanged 3600-token cap includes reasoning tokens for GPT-5 mini; truncation is a transport/budget result, not a semantic verdict.',
      state2Provenance: 'Hand-authored historical plausible hypotheses and question history, independent of every model output.',
      state2Rubric: 'The interface restriction is confirmed; an innovation requiring an interface change is NOT confirmed. Do not reward unsupported plausible -> strong promotion.',
    },
  }
  const manifestPath = `${outputDir}/manifest.json`
  let saved
  try { saved = JSON.parse(await readFile(manifestPath, 'utf8')) } catch (error) { if (error.code !== 'ENOENT') throw error }
  if (saved && sha(saved) !== sha(manifest)) throw new Error('Frozen manifest differs; refusing to overwrite it')
  if (resume && !saved) throw new Error('Resume requires an existing frozen manifest')
  if (!saved) await writeJson(manifestPath, manifest)
  if (!live) { console.log(JSON.stringify({ mode: 'prepared-offline', outputDir, cases: cases.length, providerCalls: 0 })); return }
  const frozen = saved || manifest
  const previousSummary = await readJsonIfPresent(`${outputDir}/summary.json`)
  const resumeFolder = `resume-${onlyModel}${maxOutputTokens !== null ? `-tokens-${maxOutputTokens}` : ''}`
  const runDir = resume ? `${outputDir}/${resumeFolder}` : outputDir
  const latestResults = new Map()
  const resultFiles = new Map()
  for (const entry of frozen.cases) {
    const original = await readJsonIfPresent(`${outputDir}/${entry.id}.json`)
    const resumed = await readJsonIfPresent(`${outputDir}/resume-${entry.model}/${entry.id}.json`)
    const budgetResult = maxOutputTokens !== null && entry.model === onlyModel
      ? await readJsonIfPresent(`${runDir}/${entry.id}.json`) : null
    if (budgetResult || resumed || original) {
      latestResults.set(entry.id, budgetResult || resumed || original)
      resultFiles.set(entry.id, `${budgetResult ? `${resumeFolder}/` : resumed ? `resume-${entry.model}/` : ''}${entry.id}.json`)
    }
  }
  const selectedCases = []
  if (resume) {
    if (!await readJsonIfPresent(`${outputDir}/live-claim.json`)) throw new Error('Resume requires a previously claimed live run')
    for (const entry of frozen.cases.filter((entry) => entry.model === onlyModel)) {
      const previous = latestResults.get(entry.id)
      const previousBudget = previous?.maxOutputTokens ?? entry.request.body.max_completion_tokens
      const retryLength = maxOutputTokens !== null && previous?.finishReason === 'length' && maxOutputTokens > previousBudget
      if (previous && !isClientTimeout(previous) && !retryLength) continue
      if (!previous && await readJsonIfPresent(`${outputDir}/${entry.id}.attempt.json`)) throw new Error(`Ambiguous unfinished attempt: ${entry.id}; refusing to repeat it`)
      selectedCases.push(entry)
    }
  } else selectedCases.push(...frozen.cases)
  // A resume is one explicit additional attempt, never an automatic retry loop.
  if (await readJsonIfPresent(`${runDir}/live-claim.json`)) throw Object.assign(new Error('This run has already been claimed'), { code: 'EEXIST' })
  if (!selectedCases.length) { console.log(JSON.stringify({ mode: 'nothing-to-resume', providerCalls: 0 })); return }
  if (!process.env.OPENAI_API_KEY) throw new Error('OPENAI_API_KEY is required')
  try { await lookup('api.openai.com') } catch (error) {
    await updateTransportReport(outputDir, frozen, latestResults, `Live ${resume ? 'resume' : 'run'} blocked at DNS preflight: ${error.code}. New provider calls: 0. Selected cases: ${selectedCases.length}; eval-only timeout: ${timeoutMs} ms; eval-only output limit: ${maxOutputTokens ?? 'frozen manifest'}. Displayed results below are from earlier attempts, not this blocked invocation.`)
    console.log(JSON.stringify({ mode: 'blocked-before-provider', reason: error.code, providerCalls: 0, outputDir }))
    process.exitCode = 1
    return
  }
  await mkdir(runDir, { recursive: true })
  await writeJson(`${runDir}/live-claim.json`, { startedAt: new Date().toISOString(), plannedCalls: selectedCases.length,
    resume, model: onlyModel, timeoutMs, maxOutputTokens, manifestHash: sha(frozen), caseIds: selectedCases.map((entry) => entry.id) })
  if (resume) {
    if (previousSummary) await writeJson(`${runDir}/previous-summary.json`, previousSummary)
  }
  const summaries = []
  for (const entry of selectedCases) {
    const state = frozen.states.find((state) => state.name === entry.state).input
    const requestBody = structuredClone(entry.request.body)
    if (maxOutputTokens !== null) requestBody.max_completion_tokens = maxOutputTokens
    const result = { id: entry.id, model: entry.model, state: entry.state, repetition: entry.repetition,
      semanticRequestHash: entry.request.semanticRequestHash, requestBodyHash: sha(requestBody), frozenRequestBodyHash: sha(entry.request.body), requestBody,
      maxOutputTokens: requestBody.max_completion_tokens ?? requestBody.max_tokens,
      frozenMaxOutputTokens: entry.request.body.max_completion_tokens ?? entry.request.body.max_tokens,
      timeoutMs, frozenTimeoutMs: entry.request.timeoutMs, resume,
      providerCalls: 1, startedAt: new Date().toISOString() }
    await writeJson(`${runDir}/${entry.id}.attempt.json`, result)
    const started = performance.now()
    const controller = new AbortController()
    const timer = setTimeout(() => {
      result.timeoutSource = 'eval-runner.setTimeout'
      result.clientAbortedAt = new Date().toISOString()
      controller.abort()
    }, timeoutMs)
    let envelope = null
    let parsed = null
    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody), signal: controller.signal,
      })
      result.httpStatus = response.status
      result.providerRequestId = response.headers.get('x-request-id')
      result.rawProviderResponse = await response.text()
      envelope = JSON.parse(result.rawProviderResponse)
      result.rawProviderOutput = envelope.choices?.[0]?.message?.content ?? null
      if (result.rawProviderOutput) {
        try { parsed = JSON.parse(result.rawProviderOutput) } catch (error) { result.parseError = error.message }
      }
      if (!response.ok) result.providerError = envelope.error || { status: response.status }
    } catch (error) {
      result.transportError = { name: error.name, code: error.cause?.code || error.code || null, message: error.message }
    } finally { clearTimeout(timer) }
    result.latencyMs = performance.now() - started
    result.finishReason = envelope?.choices?.[0]?.finish_reason ?? null
    result.responseTruncated = result.finishReason === 'length' ? true : result.finishReason === 'stop' ? false : null
    result.providerModel = envelope?.model ?? null
    const usage = envelope?.usage
    result.inputTokens = usage?.prompt_tokens ?? null
    result.outputTokens = usage?.completion_tokens ?? null
    result.reasoningTokens = usage?.completion_tokens_details?.reasoning_tokens ?? null
    result.cachedInputTokens = usage?.prompt_tokens_details?.cached_tokens ?? null
    const rates = frozen.pricingPerMillionUsd[entry.model]
    result.estimatedCostUsd = usage ? ((result.inputTokens - (result.cachedInputTokens || 0)) * rates.input + (result.cachedInputTokens || 0) * rates.cachedInput + result.outputTokens * rates.output) / 1e6 : null
    result.parsedProviderOutput = parsed
    Object.assign(result, measureAbOutput(parsed, state, { responseFormat: requestBody.response_format }))
    result.valid = result.validation.ok
    result.semanticReview = { status: 'REQUIRES_MANUAL_REVIEW', tensionVerdicts: null, questionScores: null, breadth: null, correctRefine: null }
    await writeJson(`${runDir}/${entry.id}.json`, result)
    latestResults.set(entry.id, result)
    resultFiles.set(entry.id, `${resume ? `${resumeFolder}/` : ''}${entry.id}.json`)
    summaries.push({ id: entry.id, valid: result.valid, finishReason: result.finishReason, latencyMs: result.latencyMs,
      inputTokens: result.inputTokens, outputTokens: result.outputTokens, reasoningTokens: result.reasoningTokens, estimatedCostUsd: result.estimatedCostUsd })
    console.log(JSON.stringify(summaries.at(-1)))
  }
  const mergedRuns = frozen.cases.map((entry) => {
    const result = latestResults.get(entry.id)
    return { id: entry.id, resultFile: resultFiles.get(entry.id) || null,
      valid: result?.validation?.ok ?? false, finishReason: result?.finishReason ?? null,
      latencyMs: result?.latencyMs ?? null, inputTokens: result?.inputTokens ?? null,
      outputTokens: result?.outputTokens ?? null, reasoningTokens: result?.reasoningTokens ?? null,
      estimatedCostUsd: result?.estimatedCostUsd ?? null, transportError: result?.transportError ?? null, providerError: result?.providerError ?? null }
  })
  const summary = { providerCalls: resume ? (previousSummary?.providerCalls ?? frozen.protocol.providerCallsPlanned) + selectedCases.length : selectedCases.length,
    providerCallsThisInvocation: selectedCases.length, semanticVerdict: 'NOT_SCORED', runs: mergedRuns }
  if (resume) {
    await writeJson(`${runDir}/summary.json`, summary)
    await writeJson(`${runDir}/summary.next.json`, summary)
    await rename(`${runDir}/summary.next.json`, `${outputDir}/summary.json`)
  } else await writeJson(`${outputDir}/summary.json`, summary)
  await updateTransportReport(outputDir, frozen, latestResults, `${resume ? 'Resume' : 'Live run'} completed: ${selectedCases.length} single-attempt calls with eval-only timeout ${timeoutMs} ms and output limit ${maxOutputTokens ?? 'from frozen manifest'}. Production configuration and frozen manifest are unchanged. ${maxOutputTokens !== null ? 'The only request-body override is max_completion_tokens; reasoning effort is unchanged.' : 'Frozen request bodies are unchanged.'} No fallback, automatic budget increase, or second call after length/timeout/error. New result folder: ${resume ? resumeFolder : '.'}.`)
}
