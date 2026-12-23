import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { createProblemV2Session } from '../src/lib/server/makemyproblem-v2/problemV2Session.js'
import { runProblemV2 } from '../src/lib/server/makemyproblem-v2/problemV2Flow.js'
import { buildFacilitatorContext, facilitatorPrompt, facilitatorSchema } from '../src/lib/server/makemyproblem-v2/problemV2Facilitator.js'
import { interpretProblemV2Message } from '../src/lib/server/makemyproblem-v2/problemV2Interpreter.js'
import { aggregateProblemV2Usage } from '../src/lib/server/makemyproblem-v2/problemV2Usage.js'
import { getProblemV2FacilitatorModel } from '../src/lib/server/makemyproblem-v2/problemV2Model.js'
import { problemV2SemanticCases, problemV2Phase11Scenario } from '../tests/fixtures/problemV2Semantics.mjs'
import { problemV2ActionPlanSemanticCases } from '../tests/fixtures/problemV2ActionPlanSemantics.mjs'
import { problemV2ProblemModelCases, problemModelReviewRubric } from '../tests/fixtures/problemV2ProblemModel.mjs'

const hash = (value) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex')
export function evalSession(fixture) {
  const createdAt = '2026-09-27T00:00:00Z'
  const session = createProblemV2Session(fixture.language || 'en')
  session.id = `eval-${fixture.name}`
  session.messages = (fixture.messages || []).map((content, index) => ({ id: `u${index + 1}`, role: 'user', kind: 'substantive', content, replyToQuestionId: null, createdAt }))
  session.questions = (fixture.questions || []).map((question, index) => ({ id: `q${index + 1}`, ...question, createdAt }))
  session.currentQuestionIds = session.questions.filter(({ status }) => status === 'open').map(({ id }) => id)
  session.exploredAreas = fixture.exploredAreas || []
  if (fixture.session) Object.assign(session, structuredClone(fixture.session))
  return session
}
export function contextComparison(session) {
  const after = buildFacilitatorContext(session)
  // Same semantic context on both sides; only reinstate the two removed copies.
  const before = { ...after, actionPlanDirections: session.actionPlanDirections || [], actionPlanInputs: session.actionPlanInputs || [] }
  return { beforeDeduplicationChars: JSON.stringify(before).length, afterDeduplicationChars: JSON.stringify(after).length,
    savedChars: JSON.stringify(before).length - JSON.stringify(after).length,
    inputTokens: null, tokenMeasurement: 'Provider usage required; characters are not token counts.', contextHash: hash(after) }
}
export async function evaluateFixture(fixture, options) {
  let session = evalSession(fixture)
  const initialContext = contextComparison(session)
  const turns = [], calls = []
  const collect = (response, expected) => {
    session = response.session
    const d = response.diagnostics
    for (const call of [d.interpreterCall, d.clarificationCall, d.facilitatorCall].filter(Boolean)) calls.push(call)
    if (d.facilitatorCall) turns.push({ expected, context: d.facilitatorCall.context, rawOutput: d.facilitatorCall.rawOutput,
      decision: d.backendResult?.facilitationDecision, admission: d.backendResult,
      insights: session.problemInsights, questions: session.questions.filter((q) => session.currentQuestionIds.includes(q.id)),
      inputCollection: session.inputCollection, actionPlan: d.actionPlan,
      review: problemModelReviewRubric.map(([criterion, question]) => ({ criterion, question, verdict: 'REQUIRES_REVIEW', notes: null })) })
  }
  if (fixture.operation === 'interpret') {
    const result = await interpretProblemV2Message(session, session.messages.at(-1), options)
    calls.push(result.call)
    turns.push({ expected: fixture.expected, output: result.data, semanticVerdict: 'REQUIRES_REVIEW' })
  } else {
    let response = await runProblemV2({ action: 'retry', session: { ...session, pendingOperation: { operation: 'facilitate' } } }, options)
    collect(response, fixture.expected)
    for (const step of fixture.steps || []) {
      if (!response.ok) break
      response = await runProblemV2({ action: 'message', session, content: step.content, replyToQuestionId: step.replyToQuestionId || null }, options)
      collect(response, step.expected)
      // Explicit scripted eval policy, not application behavior: accept extracted
      // summaries to advance through the normal confirmation-card pipeline.
      while (response.ok && session.interpretations.some(({ status }) => status === 'pending')) {
        const item = session.interpretations.find(({ status }) => status === 'pending')
        response = await runProblemV2({ action: 'decide', session, interpretationId: item.id, decision: 'accept' }, options)
        collect(response, step.expected)
      }
    }
  }
  const ledger = calls.map((call) => ({ ...call, estimatedCostUsd: call.estimatedCostUsd ?? null }))
  const usage = aggregateProblemV2Usage(ledger)
  return { name: fixture.name, requestedFacilitatorModel: getProblemV2FacilitatorModel(), initialContext,
    success: calls.every((call) => call.success), semanticVerdict: 'REQUIRES_REVIEW', turns,
    facilitatorTurns: calls.filter(({ operation }) => operation === 'problem_v2_facilitate').length,
    usage, totalLatencyMs: calls.reduce((sum, call) => sum + call.latencyMs, 0),
    calls: calls.map(({ context, rawOutput, ...call }) => call), finalSession: session }
}

async function main() {
  const arg = (name) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3)
  const selected = arg('case')
  const all = [...problemV2SemanticCases, ...problemV2ActionPlanSemanticCases, ...problemV2ProblemModelCases]
  const cases = all.filter(({ name }) => !selected || name === selected)
  if (!cases.length) throw new Error('UNKNOWN_SEMANTIC_CASE')
  const models = (arg('models') || getProblemV2FacilitatorModel()).split(',').map((s) => s.trim()).filter(Boolean)
  if (!models.length || new Set(models).size !== models.length) throw new Error('INVALID_EVAL_MODELS')
  const report = { mode: process.argv.includes('--live') ? 'live-semantic-review' : 'offline-fixture-review',
    generatedAt: new Date().toISOString(), models, semanticVerdict: 'NOT_EVALUATED', liveCalls: 0,
    promptHash: hash(facilitatorPrompt), schemaHash: hash(facilitatorSchema), results: [],
    reviewRubric: problemModelReviewRubric, manualScenario: problemV2Phase11Scenario }
  if (report.mode === 'offline-fixture-review') {
    report.cases = cases.map((fixture) => ({ ...fixture, contextComparison: contextComparison(evalSession(fixture)) }))
  } else if (!process.env.OPENAI_API_KEY) {
    report.error = 'OPENAI_API_KEY_NOT_CONFIGURED'
    process.exitCode = 1
  } else {
    const previous = process.env.PROBLEM_V2_FACILITATOR_MODEL
    try {
      for (const model of models) {
        process.env.PROBLEM_V2_FACILITATOR_MODEL = model
        for (const fixture of cases) {
          const result = await evaluateFixture(fixture, { apiKey: process.env.OPENAI_API_KEY, aiSupportEnabled: true })
          report.results.push(result)
          report.liveCalls += result.calls.length
          if (!result.success) process.exitCode = 1
        }
      }
      report.semanticVerdict = report.results.every(({ success }) => success) ? 'REQUIRES_REVIEW' : 'PROVIDER_OR_CONTRACT_FAILURE'
    } finally {
      if (previous === undefined) delete process.env.PROBLEM_V2_FACILITATOR_MODEL
      else process.env.PROBLEM_V2_FACILITATOR_MODEL = previous
    }
  }
  const serialized = JSON.stringify(report, null, 2)
  if (arg('output')) fs.writeFileSync(arg('output'), serialized + '\n')
  else console.log(serialized)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
