import { createInterface } from 'node:readline'
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { authenticateGuest, createGuestCredential } from '../src/lib/server/problem-lpm/auth.ts'
import { SqliteLpmRepository } from '../src/lib/server/problem-lpm/sqliteRepository.ts'
import { LpmCommandGateway, newSessionId } from '../src/lib/server/problem-lpm/gateway.ts'
import { ENGINE_VERSION, type Session, type Event } from '../src/lib/server/problem-lpm/model.ts'
import { OpenAIControllerProvider, type Rates } from '../src/lib/server/problem-lpm/controllerProvider.ts'
import { LpmStrategyController } from '../src/lib/server/problem-lpm/controller.ts'
import { projectAcceptedResults } from '../src/lib/server/problem-lpm/acceptedResultsProjection.ts'
import { projectAtomicDiagnostics } from '../src/lib/server/problem-lpm/atomicDiagnostics.ts'
import { buildLpmSessionExport, reportEnvironmentSecrets } from '../src/lib/server/problem-lpm/devSessionReport.ts'
import { LIVE_SCENARIOS } from './lpmScenarios.ts'
import { loadLpmEnvironment } from '../src/lib/server/problem-lpm/localEnvironment.ts'

const HELP = `LPM terminal — domyślny model gpt-4.1-mini; brak automatycznego fallbacku.
Uruchomienie płatnych wywołań wymaga --enable-live i OPENAI_API_KEY.
Opcje: --db PATH --identity PATH --session ID --model NAME --max-calls N --max-cost-usd USD
       --rates INPUT,CACHED,OUTPUT (USD/1M, wymagane dla nieznanego modelu)
       --scenario vclamp|simple|contradiction --once --help
Limity domyślne: 6 wywołań / $0.25 na sesję (wraz z wcześniejszymi próbami), max2 na krok.
/scenario nie generuje odpowiedzi za użytkownika; --scenario wprowadza oznaczony prefix ewaluacyjny.
Komendy:
/next                       decyzja Controllera po review lub bez nowej wypowiedzi
/retry RUN_ID               jawne wznowienie recovery (zachowuje limit 3 pytań kroku)
/answer QUESTION_ID TEKST   odpowiedź na wskazane pytanie
/score QUESTION_ID 1..10    ocena ważności do pytania z kotwicami
/confirm PLAN_ITEM_ID TEKST wypowiedź o znaczeniu wskazanego kierunku
/accept ID | /reject ID     decyzja o interpretacji claim/goal
/edit ID TEKST              własne brzmienie interpretacji; zapis jako nowy oryginał
/plan standard | /plan simple yes   zgoda na przygotowanie handoffu; bez generatora
/show | /history | /matrix | /diag | /quit
Zwykły tekst: oryginalna wypowiedź + wywołanie Controllera (tylko z --enable-live).
Bez --enable-live działa lokalny odczyt i zapis; /next nie wywoła API.`
function show(s: Session, events: Event[]) {
  console.log(`\nSesja ${s.matrix.sessionId} | revision ${s.matrix.matrixRevision}`)
  const history = projectAcceptedResults(s, events)
  if (s.matrix.strategy) console.log(`Strategia: ${s.matrix.strategy.data.mode}: ${s.matrix.strategy.data.reason}\nOczekiwany postęp: ${s.matrix.strategy.data.expectedProgress}`)
  for (const task of history.pendingReview) console.log(`REVIEW ${task.entity.id}: ${task.entity.data.statement}`)
  for (const p of Object.values(s.matrix.planItems)) console.log(`KIERUNEK ${p.id} [${p.data.status}]: ${p.data.target}`)
  const latest = history.results.at(-1)
  if (latest) {
    console.log(`PRZEDSTAWIONY WYNIK ${latest.resultId} [${latest.type}, revision ${latest.presentationRevision}; rendered: unknown]`)
    for (const [index, item] of latest.orderedItems.entries()) {
      const text = item.kind === 'planItem' ? item.content.target : item.kind === 'interaction' ? item.content.text : item.content.statement
      console.log(`${index + 1}. ${item.id}: ${text}`)
    }
    console.log('Następna istniejąca akcja:', latest.nextAction)
  }
  if (history.issues.length) console.log('BŁĘDY HISTORII:', history.issues)
  console.log('ATOMOWOŚĆ:', projectAtomicDiagnostics(s).summary)
  for (const q of history.questions.filter(q => q.status === 'open')) {
    console.log(`PYTANIE ${q.id} [${q.status}]: ${q.data.text}`)
    if (q.data.confirmation) console.log(`1: ${q.data.confirmation.anchor1} | 10: ${q.data.confirmation.anchor10}`)
  }
  const notice = history.conversation.filter(e => e.type === 'interaction' && e.interaction.data.kind === 'notice').at(-1)
  if (notice?.type === 'interaction') console.log(`HISTORYCZNA WIADOMOŚĆ ${notice.interaction.id}: ${notice.interaction.data.text}`)
  for (const r of Object.values(s.controllerRuns || {})) if (r.status === 'needs_recovery' || r.status === 'running') console.log(`RECOVERY ${r.id}: ${r.status} ${r.error || ''}`)
}
export async function main(argv: string[]) {
  if (argv.includes('--help')) { console.log(HELP); return }
  const environment = loadLpmEnvironment(process.cwd())
  console.log('Konfiguracja OpenAI:', environment)
  const flags = new Set(['--enable-live', '--once'])
  const known = new Set(['--db', '--identity', '--session', '--model', '--max-calls', '--max-cost-usd', '--rates', '--scenario'])
  const options: Record<string, string> = {}
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]
    if (flags.has(key)) options[key] = 'true'
    else if (known.has(key) && argv[i + 1] && !argv[i + 1].startsWith('--')) options[key] = argv[++i]
    else throw new Error(`Nieznana lub niepełna opcja: ${key}`)
  }
  const enabled = options['--enable-live'] === 'true'
  if (enabled && !process.env.OPENAI_API_KEY) throw new Error('Brak OPENAI_API_KEY. Klucz nie jest zapisywany w sesji.')
  if (options['--scenario'] && (!enabled || options['--session'])) throw new Error('Scenariusz live wymaga --enable-live oraz nowej sesji.')
  const filename = resolve(options['--db'] || 'data/problem-lpm.sqlite')
  const identity = resolve(options['--identity'] || 'data/problem-lpm-identity.local')
  mkdirSync(dirname(filename), { recursive: true }); mkdirSync(dirname(identity), { recursive: true })
  if (!existsSync(identity)) {
    if (options['--session']) throw new Error('Brak pliku tożsamości potrzebnego do wznowienia tej sesji.')
    writeFileSync(identity, createGuestCredential(), { mode: 0o600, flag: 'wx' })
  }
  if ((statSync(identity).mode & 0o077) !== 0) throw new Error('Plik tożsamości musi mieć uprawnienia 0600.')
  if (!existsSync(filename)) writeFileSync(filename, '', { mode: 0o600, flag: 'wx' })
  const owner = authenticateGuest(readFileSync(identity, 'utf8').trim())
  const repository = new SqliteLpmRepository(filename), gateway = new LpmCommandGateway(repository)
  try {
    const sessionId = options['--session'] || newSessionId()
    if (!options['--session']) gateway.createSession(owner, { engineVersion: ENGINE_VERSION, sessionId, commandId: randomUUID(), language: 'pl' })
    let rates: Rates | undefined
    if (options['--rates']) { const values = options['--rates'].split(',').map(Number); if (values.length !== 3 || values.some(n => !Number.isFinite(n) || n < 0)) throw new Error('Niepoprawne --rates'); rates = { input: values[0], cachedInput: values[1], output: values[2] } }
    const provider = new OpenAIControllerProvider({ apiKey: process.env.OPENAI_API_KEY || '', model: options['--model'], rates })
    const controller = new LpmStrategyController(gateway, provider, { maxCalls: Number(options['--max-calls'] || 6), maxCostUsd: Number(options['--max-cost-usd'] || 0.25) })
    const read = () => gateway.read(owner, sessionId)
    const command = (body: Record<string, unknown>) => gateway.execute(owner, { engineVersion: ENGINE_VERSION, sessionId, commandId: randomUUID(), expectedRevision: read().matrix.matrixRevision, ...body })
    const next = async (resumeOf: string | null = null) => {
      if (!enabled) { console.log('API wyłączone. Dodaj --enable-live, aby uruchomić Controller.'); return }
      const result = await controller.run(owner, sessionId, randomUUID(), resumeOf)
      console.log(JSON.stringify({ runId: result.id, status: result.status, error: result.error, attempts: result.attempts.map(a => ({ requestedModel: a.model, actualModel: a.result?.actualModel ?? null, elapsedMs: a.result?.elapsedMs ?? null, usage: a.result?.usage ?? null, estimatedCostUsd: a.result?.costUsd ?? null, reservedUsd: a.reservationUsd, proposed: a.proposed, accepted: a.accepted, technicalErrors: a.technicalErrors })) }, null, 2))
    }
    const say = async (content: string, replyToInteractionId: string | null = null, score: number | null = null) => { command({ type: 'append_message', content, replyToInteractionId, score }); await next() }
    console.log(HELP); console.log(`Wznowienie: npm run lpm:chat -- --db ${filename} --identity ${identity} --session ${sessionId}`)
    if (options['--scenario']) {
      const scenario = LIVE_SCENARIOS[options['--scenario'] as keyof typeof LIVE_SCENARIOS]
      if (!scenario) throw new Error('Nieznany scenariusz')
      console.log('FIXTURE EWALUACYJNE, nie wypowiedź uczestnika:', scenario.message, '\nOcena człowieka:', scenario.rubric)
      await say(scenario.message)
    }
    show(read(), gateway.events(owner, sessionId))
    if (options['--once']) return
    const terminal = createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY })
    // One async iterator handles pasted lines without fabricating replies or losing buffered input.
    try {
      for await (const line of terminal) {
        if (line === '/quit') break
        try {
          if (line === '/help') console.log(HELP)
          else if (line === '/history') console.log(JSON.stringify(projectAcceptedResults(read(), gateway.events(owner, sessionId)), null, 2))
          else if (line === '/matrix') console.log(JSON.stringify(read().matrix, null, 2))
          else if (line === '/diag') console.log(JSON.stringify(buildLpmSessionExport(read(), gateway.events(owner, sessionId), gateway.receipts(owner, sessionId), { secrets: [readFileSync(identity, 'utf8').trim(), ...reportEnvironmentSecrets(process.env)] }), null, 2))
          else if (line === '/show') show(read(), gateway.events(owner, sessionId))
          else if (line === '/next') { await next(); show(read(), gateway.events(owner, sessionId)) }
          else if (line.startsWith('/retry ')) { await next(line.slice(7)); show(read(), gateway.events(owner, sessionId)) }
          else if (line.startsWith('/answer ') || line.startsWith('/score ') || line.startsWith('/confirm ')) {
            const match = line.match(/^\/(answer|score|confirm) (\S+) ([\s\S]+)$/); if (!match) throw new Error('Podaj ID i treść odpowiedzi.')
            if (match[1] === 'confirm') { command({ type: 'confirm_direction', planItemId: match[2], content: match[3] }); await next() }
            else await say(match[3], match[2], match[1] === 'score' ? Number(match[3]) : null)
            show(read(), gateway.events(owner, sessionId))
          } else if (/^\/(accept|reject|edit) /.test(line)) {
            const match = line.match(/^\/(accept|reject|edit) (\S+)(?: ([\s\S]+))?$/); if (!match) throw new Error('Podaj ID interpretacji.')
            const s = read(), kind = s.matrix.goal?.id === match[2] ? 'goal' : 'claim', entity = kind === 'goal' ? s.matrix.goal : s.matrix.claims[match[2]]
            if (!entity) throw new Error('Nieznana interpretacja')
            command({ type: match[1] === 'edit' ? 'edit_review' : 'review', target: { kind, id: entity.id }, expectedEntityRevision: entity.revision,
              ...(match[1] === 'edit' ? { content: match[3] || '' } : { decision: match[1] === 'accept' ? 'accepted' : 'rejected' }) })
            show(read(), gateway.events(owner, sessionId)); console.log('Po zakończeniu review wpisz /next.')
          } else if (line.startsWith('/plan ')) { const [, route, consent] = line.split(' '); console.log(command({ type: 'prepare_plan', route, simpleConsent: consent === 'yes' })) }
          else if (line.startsWith('/')) throw new Error('Nieznana komenda; /help')
          else if (line.trim()) { await say(line); show(read(), gateway.events(owner, sessionId)) }
        } catch (e) { console.error(e instanceof Error ? e.message : 'Błąd komendy. Dane sesji pozostają w bazie.') }
      }
    } finally { terminal.close() }
  } finally { repository.close() }
}
