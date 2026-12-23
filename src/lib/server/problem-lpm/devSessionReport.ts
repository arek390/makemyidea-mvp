import type { Event, Receipt, Session } from './model.ts'
import { validatePlanAssessment } from './integrity.ts'
import { IntegrityError } from './primitives.ts'
import { projectAtomicDiagnostics } from './atomicDiagnostics.ts'
import { parseSemanticDecision } from './semanticDecision.ts'
import { projectAcceptedResults } from './acceptedResultsProjection.ts'

const REDACTED = '[USUNIĘTO SEKRET]'
const sensitiveKey = /authorization|cookie|password|passwd|secret|credential|api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|csrf|private[_-]?key|service[_-]?role[_-]?key|anon[_-]?key|signing[_-]?key|lpm_dev_owner|^(token|sessionToken)$/i
const excludedKey = /^(system_?prompt|systemPrompt|prompt|prompts|headers|request|raw|rawResponse|rawRequest|transport)$/i

/** Export only. Never mutates evidence or stored originals. */
export function reportSanitizer(secrets: string[] = []) {
  let redactions = 0
  const replace = () => { redactions++; return REDACTED }
  const known = [...new Set(secrets.filter(Boolean))].sort((a, b) => b.length - a.length)
  const cleanText = (input: string) => {
    let text = input
    for (const secret of known) if (text.includes(secret)) text = text.split(secret).join(replace())
    return text
      .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, replace)
      .replace(/\b(?:sk-(?:proj-|svcacct-)?[\w-]{8,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/g, replace)
      .replace(/\b(?:Bearer|Basic)\s+[^\s"'<>]+/gi, replace)
      .replace(/["']?\b(?:Set-Cookie|Cookie|Authorization)["']?\s*:[^\r\n]*/gi, replace)
      .replace(/(["']?(?:[\w-]*(?:api[_-]?key|secret|password|credential|access[_-]?token|refresh[_-]?token|auth[_-]?token|csrf)|token)["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;}&]+)/gi, (_match, prefix: string) => prefix + replace())
      .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, (_match, scheme: string) => scheme + replace() + '@')
  }
  const clean = (value: unknown): unknown => {
    if (typeof value === 'string') return cleanText(value)
    if (Array.isArray(value)) return value.map(clean)
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      cleanText(key), sensitiveKey.test(key) ? replace() : excludedKey.test(key) ? '[POMINIĘTO DANE TRANSPORTOWE / PROMPT]' : clean(item),
    ]))
    return value
  }
  return { clean, redactions: () => redactions }
}

/** One safe snapshot projection shared by Markdown and JSON. No request, prompt,
 * raw model content or HTTP headers. Append-only reads are bounded to the snapshot. */
export function buildLpmSessionExport(s: Session, allEvents: Event[], allReceipts: Receipt[], options: { exportedAt?: string; secrets?: string[]; now?: number } = {}) {
  const events = allEvents.filter(e => e.sequence <= s.matrix.lastEventSequence).sort((a, b) => a.sequence - b.sequence)
  const receipts = allReceipts.filter(r => r.resultRevision <= s.matrix.matrixRevision).sort((a, b) => a.resultRevision - b.resultRevision)
  const runs = Object.values(s.controllerRuns || {}).sort((a, b) => a.startedRevision - b.startedRevision)
  let assessmentCheck = 'NOT_REQUESTED'
  if (s.matrix.strategy?.data.mode === 'PLAN') {
    try { validatePlanAssessment(s, s.matrix.strategy.data.assessment); assessmentCheck = 'VALID' }
    catch (e) { if (!(e instanceof IntegrityError)) throw e; assessmentCheck = e.code }
  }
  const sanitizer = reportSanitizer(options.secrets)
  const projection = {
    metadata: { sessionId: s.matrix.sessionId, exportedAt: options.exportedAt || new Date().toISOString(), engineVersion: s.engineVersion,
      matrixRevision: s.matrix.matrixRevision, lastEventSequence: s.matrix.lastEventSequence,
      sourceCount: Object.keys(s.sources).length, interactionCount: Object.keys(s.interactions).length, eventCount: events.length, commandCount: receipts.length },
    matrix: s.matrix, sources: s.sources, interactions: s.interactions,
    recovery: { assessment: s.matrix.strategy?.data.assessment ?? null, assessmentCheck,
      assessmentCurrent: s.matrix.strategy?.revision === s.matrix.matrixRevision,
      controllerBlockers: runs.filter(r => ['running', 'needs_recovery'].includes(r.status)).map(r => r.id),
      steps: s.steps, approvals: receipts.filter(r => r.planApproval).map(r => ({ commandId: r.commandId, resultRevision: r.resultRevision, ...r.planApproval })) },
    atomicDiagnostics: projectAtomicDiagnostics(s, options.now), acceptedHistory: projectAcceptedResults(s, events),
    events: events.map(event => event.type === 'created' ? event : {
      type: event.type, sequence: event.sequence, revision: event.revision, commandId: event.commandId,
      changes: event.changes, step: event.step, proposedBatch: event.proposedBatch ?? null,
      controller: event.controllerRun ? { id: event.controllerRun.id, status: event.controllerRun.status, resumeOf: event.controllerRun.resumeOf,
        attempt: event.controllerRun.attempts.at(-1)?.number ?? null, error: event.controllerRun.error, failureClass: event.controllerRun.failureClass,
        atomicDiagnostic: event.controllerRun.attempts.at(-1)?.atomicDiagnostic ?? null } : null,
    }), receipts,
    runs: runs.map(run => ({ id: run.id, rootStepId: run.rootStepId, resumeOf: run.resumeOf, versions: run.versions ?? null,
      inputSequence: run.inputSequence, status: run.status, startedAt: run.startedAt, startedRevision: run.startedRevision,
      deadlineAt: run.deadlineAt, error: run.error, failureClass: run.failureClass,
      attempts: run.attempts.map(a => {
        let uncommittedDecision: unknown = null
        let semanticProposal: unknown = null
        if (a.semantic && a.result?.content && run.versions) {
          try { semanticProposal = parseSemanticDecision(a.result.content, run.versions.contractVersion) }
          catch { /* Never export partially parsed or malformed semantic envelopes. */ }
        }
        const recorded = events.some(e => e.type === 'committed' && e.proposedBatch && e.controllerRun?.id === run.id && e.controllerRun.attempts.at(-1)?.number === a.number)
        if (!a.semantic && !recorded && a.result?.content) {
          try { const d = JSON.parse(a.result.content); if (d && Array.isArray(d.operations)) uncommittedDecision = { operations: d.operations, expectation: d.expectation } }
          catch { /* Malformed content is never exported. */ }
        }
        return { number: a.number, model: a.model, startedAt: a.startedAt, reservedRevision: a.reservedRevision, reservationUsd: a.reservationUsd,
          requestHash: a.requestHash, result: a.result ? { actualModel: a.result.actualModel, elapsedMs: a.result.elapsedMs, finishReason: a.result.finishReason,
            usage: a.result.usage, costUsd: a.result.costUsd, error: a.result.error, failureClass: a.result.failureClass } : null,
          receiptCommandId: a.receipt?.commandId ?? null, proposed: a.proposed, accepted: a.accepted, technicalErrors: a.technicalErrors,
          proposedStrategy: a.proposedStrategy, strategyApplied: a.strategyApplied, uncommittedDecision,
          semanticProposal, acceptedResultManifest: a.semantic?.acceptedResult ?? null,
          atomicDiagnostic: a.atomicDiagnostic ?? null }
      }),
    })),
  }
  const safe = sanitizer.clean(projection) as typeof projection
  return { ...safe, redactions: sanitizer.redactions() }
}
export type LpmSessionExport = ReturnType<typeof buildLpmSessionExport>

export function renderLpmSessionMarkdown(data: LpmSessionExport) {
  const json = (value: unknown) => {
    const text = JSON.stringify(value, null, 2)
    let length = 3
    for (const match of text.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1)
    const fence = '`'.repeat(length)
    return `${fence}json\n${text}\n${fence}`
  }
  const chunks = ['# MakeMyProblem — pełny raport sesji LPM', json(data.metadata),
    'Data oznacza eksport. Kolejność określa sequence. Brak kosztu/tokenów/czasu = null, nie zero. Rezerwacja budżetu nie jest kosztem. Pominięto pełne prompty, requesty i surowe odpowiedzi transportowe. Redakcje dotyczą wyłącznie eksportu; offsety cytatów odnoszą się do oryginałów w bazie.',
    '## Aktualna Living Problem Matrix', json(data.matrix),
    '## Stan przygotowania do PLAN i recovery', json(data.recovery),
    '## Atomowość, correction i recovery',
    'Collateral oznacza udowodnioną poprawność techniczną domknięcia zależności. Unknown nie oznacza poprawności. ResultAvailable oznacza przyjęty rezultat dostępny do prezentacji, bez dowodu doręczenia lub przeczytania.', json(data.atomicDiagnostics),
    '## Zaakceptowana historia rezultatów i rozmowy — dokładne historyczne wersje i kolejność', json(data.acceptedHistory),
    '## Pełna chronologiczna historia rozmowy, decyzji użytkownika i zmian']
  for (const event of data.events) chunks.push(`### Zdarzenie ${event.sequence}`, json(event))
  chunks.push('## Operation ledger — przyjęte, odrzucone, zablokowane operacje i powody', json(data.receipts),
    '## Wszystkie wywołania LLM — strategie, próby, retry, czas, tokeny i koszty')
  data.runs.forEach(run => chunks.push(json(run)))
  chunks.push(`Redakcje pól lub fragmentów zawierających dane uwierzytelniające: ${data.redactions}. Pełne requesty i surowe odpowiedzi są zawsze pomijane.`)
  return chunks.join('\n\n') + '\n'
}
export function buildLpmSessionReport(s: Session, events: Event[], receipts: Receipt[], options: { exportedAt?: string; secrets?: string[] } = {}) {
  return renderLpmSessionMarkdown(buildLpmSessionExport(s, events, receipts, options))
}

/** Include active secrets for exact-value redaction even if embedded without a label. */
export function reportEnvironmentSecrets(env: NodeJS.ProcessEnv) {
  return Object.entries(env).filter(([key, value]) => value && sensitiveKey.test(key)).map(([, value]) => value!)
}
