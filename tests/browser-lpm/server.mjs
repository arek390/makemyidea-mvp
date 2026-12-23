// Dedicated E2E server. Real HTTP/Gateway/SQLite/Controller; only OpenAI is scripted.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.OPENAI_API_KEY = 'e2e-placeholder-never-sent'
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.lpm-runner.json'], { stdio: 'inherit' })
const { startLpmBrowser } = await import('../../node_modules/.cache/problem-lpm/scripts/lpmBrowserServer.js')
const { OpenAIControllerProvider } = await import('../../node_modules/.cache/problem-lpm/src/lib/server/problem-lpm/controllerProvider.js')
const dir = mkdtempSync(join(tmpdir(), 'lpm-browser-'))
let rejectedOnce = false
const make = (entity, local, data) => ({ type: 'create', entity, local, data, opId: local, dependsOn: [], group: null })
const provider = new OpenAIControllerProvider({ apiKey: 'e2e-placeholder-never-sent', fetcher: async (_url, request) => {
  const c = JSON.parse(JSON.parse(request.body).messages[1].content)
  if (c.latestMessage?.content === 'TEST_HTTP_401' && !rejectedOnce) { rejectedOnce = true; return new Response('{"error":"e2e-auth-rejection"}', { status: 401 }) }
  const strategy = { mode: c.matrix.strategy ? 'DEEPEN' : 'PROPOSE', focus: [], reason: 'Kontrolowana decyzja E2E', expectedProgress: 'Test zapisu kierunku', observedProgress: 'Odebrano wypowiedź', unresolvedNeeds: [], assessment: null }
  const interaction = { kind: 'notice', text: 'Kontynuacja zapisana przez backend.', thread: null, tests: [], intent: 'Test', expectedInformationGain: 'Test', noveltyReason: 'Test', previousInteractions: [], confirmation: null }
  let ops, opIds
  if (c.matrix.strategy) {
    ops = [{ type: 'update', entity: 'strategy', target: { kind: 'strategy', id: c.matrix.strategy.id }, expectedRevision: c.matrix.strategy.revision, changes: strategy, opId: 's', dependsOn: [], group: null }, make('interaction', 'n', interaction)]; opIds = ['n']
  } else {
    ops = [make('claim', 'h', { kind: 'hypothesis', statement: 'Interpretacja testowa', status: 'proposed', evidence: [{ sourceId: c.latestMessage.id, start: 0, end: c.latestMessage.content.length, quote: c.latestMessage.content }] }),
      make('thread', 't', { focus: 'Wątek testowy', status: 'active', linked: [], outcome: null, evidence: [], reopenReason: null, triggerEvidence: [] }),
      make('planItem', 'p', { target: 'Kierunek testowy', basis: [{ kind: 'claim', local: 'h' }], threads: [], status: 'candidate', importance: null, distinctnessReason: null, mergedInto: null }),
      make('strategy', 's', strategy), make('interaction', 'q', { ...interaction, kind: 'question', text: 'Jak ważny jest kierunek testowy?', thread: { kind: 'thread', local: 't' }, confirmation: { planItem: { kind: 'planItem', local: 'p' }, anchor1: 'Może poczekać', anchor10: 'Kluczowe dla celu' } })]; opIds = ['q']
  }
  return new Response(JSON.stringify({ model: 'gpt-4.1-mini-2025-04-14', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ operations: ops, expectation: c.matrix.strategy ? { kind: 'interaction', opIds } : { kind: 'matrix_result', opIds: ['p'] } }) } }], usage: { prompt_tokens: 100, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 0 } } }))
} })
try {
  const app = await startLpmBrowser({ port: 5176, db: join(dir, 'test.sqlite'), identity: join(dir, 'identity.local'), provider })
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void app.close().then(() => { rmSync(dir, { recursive: true, force: true }); process.exit(0) }) })
} catch (e) { rmSync(dir, { recursive: true, force: true }); throw e }
