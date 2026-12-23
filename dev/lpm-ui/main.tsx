import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { LpmDevView } from '../../src/lib/server/problem-lpm/devProjection'
import type { Entity } from '../../src/lib/server/problem-lpm/model'
import { copySessionReport, downloadSessionReport, type SessionReport } from './sessionReport'
import { executeOperation, type PendingOperation } from './operationFlow'
import { ConversationHistory } from './ConversationHistory'
import { lpmRequestTimeoutMs } from './requestTimeout'
import './styles.css'

const API = '/api/lpm-dev'
const LAST = 'lpm-dev-session', PENDING = 'lpm-dev-pending'
type Pending = PendingOperation
type Config = { model: string; configured: boolean; apiKeySource: string; conflictingKey: boolean; fixture: string; limits: { maxCalls: number; maxCostUsd: number; cycleMs: number } }
const loadPending = (): Pending | null => { try { return JSON.parse(sessionStorage.getItem(PENDING) || 'null') } catch { return null } }
const explain = (code: string) => ({
  HTTP_401: 'OpenAI odrzuciło autoryzację (HTTP 401). Sprawdź klucz i konfigurację procesu serwera, następnie uruchom serwer ponownie i ponów operację. To błąd API, nie ocena facylitacji.',
  MISSING_API_KEY: 'Serwer nie ma OPENAI_API_KEY. Uzupełnij konfigurację środowiska i uruchom serwer ponownie.',
  CONTROLLER_BUSY: 'Controller już analizuje tę sesję. Poczekaj na wynik lub odśwież stan.',
  LLM_NOT_ENABLED: 'Zaznacz zezwolenie na wywołania OpenAI.',
  TIMEOUT: 'Przekroczono czas wywołania OpenAI. Dane zostały zachowane; możesz ponowić operację.',
  TRANSPORT_ERROR: 'Nie udało się połączyć z OpenAI. Dane zostały zachowane.',
  NETWORK_ERROR: 'Utracono połączenie z lokalnym serwerem. Sprawdź zapisany stan lub ponów tę samą komendę.',
  LOCAL_REQUEST_TIMEOUT: 'Upłynął czas oczekiwania przeglądarki na lokalny serwer. Sprawdź zapisany stan; to nie potwierdza timeoutu OpenAI. Ponowienie tej samej komendy odczyta zapisany wynik.',
  VERSION_CONFLICT: 'Stan sesji zmienił się. Odśwież stan przed wysłaniem kolejnej komendy.',
  CALL_BUDGET_EXHAUSTED: 'Wyczerpano limit wywołań tej sesji. Limit zmienia się wyłącznie w konfiguracji lokalnego serwera.',
  COST_BUDGET_EXHAUSTED: 'Pozostały budżet nie wystarcza na rezerwację kolejnej próby.',
  CONTEXT_LIMIT: 'Pakiet kontekstu przekroczył limit Controllera. Historia pozostaje w bazie; samo retry nie zmniejszy kontekstu.',
  ACCEPTED_RESULT_HISTORY_UNAVAILABLE: 'Nie można odtworzyć pełnej historii przyjętych rezultatów. Sprawdź diagnostykę i eksport; nie zastępujemy dawnych wersji aktualną treścią.',
} as Record<string, string>)[code] || code
const cost = (n: number | null) => n === null ? 'nieznany' : `$${n.toFixed(6)}`

function ReviewCard({ entity, kind, onCommand }: { entity: Entity<'claim'> | Entity<'goal'>; kind: 'claim' | 'goal'; onCommand: (v: Record<string, unknown>) => Promise<void> }) {
  const [edit, setEdit] = useState(entity.data.statement)
  const base = { target: { kind, id: entity.id }, expectedEntityRevision: entity.revision }
  return <article className="review"><h3>Interpretacja do potwierdzenia</h3><p>{entity.data.statement}</p>
    <div className="buttons"><button onClick={() => void onCommand({ ...base, type: 'review', decision: 'accepted' })}>Akceptuję</button><button onClick={() => void onCommand({ ...base, type: 'review', decision: 'rejected' })}>Odrzucam</button></div>
    <label>Moje brzmienie interpretacji<textarea value={edit} onChange={e => setEdit(e.target.value)}/></label>
    <button onClick={() => void onCommand({ ...base, type: 'edit_review', content: edit })}>Zapisz zmianę</button>
  </article>
}
function App() {
  const [config, setConfig] = useState<Config | null>(null), csrf = useRef('')
  const [view, setView] = useState<LpmDevView | null>(null)
  const [sessionId, setSessionId] = useState(localStorage.getItem(LAST) || '')
  const selected = useRef(sessionId)
  const [draft, setDraft] = useState(sessionStorage.getItem('lpm-dev-draft') || '')
  const [reply, setReply] = useState(''), [score, setScore] = useState(''), [direction, setDirection] = useState('')
  const [live, setLive] = useState(false), [busy, setBusy] = useState(false), locked = useRef(false)
  const [error, setError] = useState(''), [pending, setPending] = useState(loadPending)
  const [confirmation, setConfirmation] = useState<Record<string, string>>({})
  const [approval, setApproval] = useState('')
  const [copying, setCopying] = useState(false)
  const [exportResult, setExportResult] = useState<{ status: 'success' | 'error'; message: string; report: SessionReport | null } | null>(null)
  const request = async (path: string, body?: Record<string, unknown>) => {
    let response: Response
    const signal = AbortSignal.timeout(lpmRequestTimeoutMs(path, config?.limits.cycleMs))
    try { response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', signal, ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Lpm-Csrf': csrf.current }, body: JSON.stringify(body) } : {}) }) }
    catch { throw new Error(signal.aborted ? 'LOCAL_REQUEST_TIMEOUT' : 'NETWORK_ERROR') }
    let data
    try { data = await response.json() } catch { throw new Error(signal.aborted ? 'LOCAL_REQUEST_TIMEOUT' : 'NETWORK_ERROR') }
    if (!response.ok) throw new Error(data.error || `LOCAL_HTTP_${response.status}`)
    return data
  }
  const acceptView = (v: LpmDevView) => {
    if (selected.current !== v.matrix.sessionId) return
    setView(previous => !previous || previous.matrix.sessionId !== v.matrix.sessionId || v.matrix.matrixRevision >= previous.matrix.matrixRevision ? v : previous)
    localStorage.setItem(LAST, v.matrix.sessionId)
  }
  const refresh = async (id = selected.current) => { if (id) acceptView((await request(`${API}/sessions/${encodeURIComponent(id)}`)).view) }
  const exclusive = async (work: () => Promise<void>) => {
    if (locked.current) return
    locked.current = true; setBusy(true); setError('')
    try { await work() } catch (e) { setError(e instanceof Error ? e.message : 'LOCAL_ERROR'); try { await refresh() } catch { /* original error remains visible */ } }
    finally { locked.current = false; setBusy(false) }
  }
  const persistPending = (operation: Pending | null) => {
    if (operation) sessionStorage.setItem(PENDING, JSON.stringify(operation))
    else sessionStorage.removeItem(PENDING)
    setPending(operation)
  }
  const makeRun = (v: LpmDevView, resumeOf: string | null = null): Pending => {
    if (v.runs.some(r => r.status === 'running' && !r.canResume)) throw new Error('CONTROLLER_BUSY')
    return { path: `${API}/sessions/${v.matrix.sessionId}/run`, body: {
      commandId: crypto.randomUUID(), expectedRevision: v.matrix.matrixRevision, resumeOf,
    } }
  }
  const perform = (path: string, body: Record<string, unknown>, analyzeAfterSave = false) => executeOperation({ path, body, analyzeAfterSave }, {
    persist: persistPending,
    request,
    onResult: (data, operation) => {
      if (data.view) {
        selected.current = data.view.matrix.sessionId; setSessionId(selected.current)
        acceptView(data.view)
      }
      if (operation.path.endsWith('/run')) {
        const completed = data.view.runs.find(r => r.id === operation.body.commandId)
        if (completed?.status === 'needs_recovery' && completed.error) setError(completed.error)
      }
      if (data.receipt?.planApproval) setApproval(JSON.stringify(data.receipt.planApproval, null, 2))
    },
    onMessageSaved: () => {
      sessionStorage.removeItem('lpm-dev-draft'); setDraft(''); setScore(''); setReply(''); setDirection('')
    },
    makeRun,
  })
  const run = async (v: LpmDevView, resumeOf: string | null = null) => {
    if (!live) throw new Error('LLM_NOT_ENABLED')
    const operation = makeRun(v, resumeOf)
    await perform(operation.path, operation.body)
  }
  const command = async (body: Record<string, unknown>, continueAfter = false) => {
    if (!view) return
    const v = await perform(`${API}/sessions/${view.matrix.sessionId}/commands`, { engineVersion: 'problem-lpm-v1', sessionId: view.matrix.sessionId,
      commandId: crypto.randomUUID(), expectedRevision: view.matrix.matrixRevision, ...body })
    if (continueAfter && live) await run(v)
  }
  useEffect(() => {
    let active = true
    void request(`${API}/bootstrap`).then(async data => { if (!active) return; csrf.current = data.csrf; setConfig(data.config); await refresh() }).catch(e => { if (active) setError(e.message) })
    return () => { active = false }
    // Bootstrap is intentionally read-only and never starts LLM on reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => { sessionStorage.setItem('lpm-dev-draft', draft) }, [draft])
  useEffect(() => { setExportResult(null) }, [view?.matrix.sessionId])
  useEffect(() => {
    if (!view?.runs.some(r => r.status === 'running')) return
    const timer = setInterval(() => { void refresh().catch(() => {}) }, 1500)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view?.runs.some(r => r.status === 'running')])
  const controllerRunning = !!view?.runs.some(r => r.status === 'running' && !r.canResume)
  const llmEnabled = live && !!config?.configured
  const disabledReason = busy ? 'Trwa zapis lub analiza…' : pending ? (pending.path.endsWith('/run') ? 'Wypowiedź zapisana. Analiza oczekuje na potwierdzenie; ponów tę samą komendę.' : 'Zapis oczekuje na potwierdzenie; ponów tę samą komendę.') : controllerRunning ? 'Controller analizuje wypowiedź. Poczekaj na wynik.' : !view ? 'Utwórz lub otwórz sesję.' : !config?.configured ? 'Brak klucza OpenAI na serwerze.' : !live ? 'Zaznacz zezwolenie na wywołania OpenAI, aby wysłać i analizować.' : ''
  const questions = view?.acceptedHistory.questions || []
  const chosen = questions.find(q => q.id === reply)
  return <div className="shell">
    <header><div><span className="tag">LOCAL · problem-lpm-v1</span><h1>Rozmowa LPM</h1></div><span>{config?.model || 'Łączenie…'}</span></header>
    <div className="sessionbar"><button disabled={busy || !config || !!pending} onClick={() => void exclusive(async () => {
      const id = `lpm_${crypto.randomUUID()}`; selected.current = id; setSessionId(id); setView(null); setReply(''); setDirection(''); setApproval('')
      await perform(`${API}/sessions`, { sessionId: id, commandId: crypto.randomUUID(), language: 'pl' })
    })}>Nowa sesja</button>
      <label>ID sesji<input aria-label="ID sesji" value={sessionId} onChange={e => setSessionId(e.target.value)}/></label>
      <button disabled={busy || !config || !!pending} onClick={() => void exclusive(async () => { selected.current = sessionId.trim(); setView(null); setReply(''); setDirection(''); await refresh() })}>Otwórz sesję</button>
      <button disabled={busy || !view} onClick={() => void exclusive(() => refresh())}>Odśwież stan</button>
    </div>
    <div className="statusline"><label><input type="checkbox" checked={live} onChange={e => setLive(e.target.checked)} disabled={!config?.configured}/> Zezwalam na wywołania OpenAI przy wysłaniu lub kontynuacji</label>
      <span>Limit sesji: {config?.limits.maxCalls ?? '—'} prób / ${config?.limits.maxCostUsd ?? '—'}. Koszt szacowany.</span>
    </div>
    {config && <p className="config">Klucz na serwerze: {config.configured ? 'skonfigurowany' : 'brak'} · źródło: {config.apiKeySource}{config.conflictingKey ? ' · UWAGA: pliki zawierają inną wartość niż aktywne środowisko' : ''}</p>}
    {error && <div role="alert" className="error">{(pending?.path.endsWith('/run') || view?.runs.at(-1)?.error === error) && <p>Wypowiedź jest zapisana. Analiza LLM nie została potwierdzona lub wymaga odzyskania. Ponowienie analizy nie zapisze jej drugi raz.</p>}<strong>{error}</strong><p>{explain(error)}</p></div>}
    {pending && <div className="warning"><p>Komenda oczekuje na potwierdzenie. Ponowienie zachowuje jej ID i nie tworzy duplikatu.</p>
      <button disabled={busy || !config || ((pending.path.endsWith('/run') || pending.analyzeAfterSave) && !llmEnabled)} onClick={() => void exclusive(async () => { await perform(pending.path, pending.body, pending.analyzeAfterSave) })}>Ponów tę samą komendę</button>
      <button disabled={busy} onClick={() => { persistPending(null); setError(''); }}>Zamknij próbę w przeglądarce</button><small>Nie wycofuje zapisu w bazie. Najpierw sprawdź stan sesji.</small>
    </div>}
    <main><section className="chat" aria-label="Rozmowa">
      {!view && <p className="empty">Utwórz sesję lub otwórz ją po ID. Rozmowa i matryca zapisują się w lokalnej bazie SQLite.</p>}
      {view && <ConversationHistory history={view.acceptedHistory} matrix={view.matrix} disabled={busy || !!pending || controllerRunning}
        onReply={id => { setReply(id); setDirection(''); setScore('') }}
        onDirection={id => { setDirection(id); setReply(''); setScore('') }}
        onPlan={route => void exclusive(() => command({ type: 'prepare_plan', route, simpleConsent: route === 'simple' }))}/>}
      <fieldset disabled={busy || !!pending || !view || controllerRunning} className="reviewlist">
        {view?.acceptedHistory.pendingReview.map(task => <ReviewCard key={`${task.kind}:${task.entity.id}:${task.entity.revision}`} entity={task.entity} kind={task.kind} onCommand={b => exclusive(() => command(b))}/>)}
      </fieldset>
      <fieldset disabled={busy || !!pending || !view || controllerRunning} className="composer">
        <label>Odpowiadam na<select value={reply} onChange={e => { setReply(e.target.value); setDirection(''); setScore('') }}><option value="">Swobodna wypowiedź</option>{questions.map(q => <option key={q.id} value={q.id}>{q.status === 'answered' ? '[odpowiedziane] ' : q.status === 'withdrawn' ? '[wątek zamknięty/odłożony] ' : ''}{q.data.text}</option>)}</select></label>
        {direction && <p>Piszę o kierunku: {view?.matrix.planItems[direction]?.data.target}<button onClick={() => setDirection('')}>Wróć do swobodnej wypowiedzi</button></p>}
        {chosen?.data.confirmation && <label>Ważność 1–10 <span className="anchors">1 — {chosen.data.confirmation.anchor1}<br/>10 — {chosen.data.confirmation.anchor10}</span><input aria-label="Ocena ważności" type="number" min="1" max="10" step="1" value={score} onChange={e => setScore(e.target.value)}/></label>}
        <label>Twoja wypowiedź<textarea value={draft} onChange={e => setDraft(e.target.value)} placeholder="Wklej opis problemu albo odpowiedz na pytanie…"/></label>
        <div className="buttons"><button className="primary" disabled={!llmEnabled || (!draft.trim() && !score)} onClick={() => void exclusive(async () => {
          if (!view || !llmEnabled || controllerRunning) return
          const content = draft.trim() ? draft : score
          await perform(`${API}/sessions/${view.matrix.sessionId}/commands`, { engineVersion: 'problem-lpm-v1', sessionId: view.matrix.sessionId, commandId: crypto.randomUUID(), expectedRevision: view.matrix.matrixRevision,
            ...(direction ? { type: 'confirm_direction', planItemId: direction, content } : { type: 'append_message', content, replyToInteractionId: reply || null, score: chosen?.data.confirmation && score ? Number(score) : null }) }, true)
        })}>Wyślij i analizuj</button>
          <button disabled={!llmEnabled || !!draft.trim() || !!score || !view?.sources.length} onClick={() => void exclusive(async () => { if (view) await run(view, [...view.runs].reverse().find(r => r.canResume)?.id || null) })}>Kontynuuj z LLM</button>
          <button onClick={() => { setDraft(`[FIXTURE EWALUACYJNE V-Clamp — syntetyczny opis]\n${config?.fixture || ''}`); setReply(''); setDirection(''); setScore('') }}>Wstaw fixture V-Clamp</button></div>
        <small>{disabledReason || '„Wyślij i analizuj” zapisuje wypowiedź, a następnie uruchamia LLM. Po akceptacji interpretacji użyj „Kontynuuj z LLM” bez nowego tekstu.'}</small>
      </fieldset>
      {approval && <details open><summary>Handoff zatwierdzony — bez generatora planu</summary><pre>{approval}</pre></details>}
    </section><aside aria-label="Matryca i diagnostyka">
      <section className="card"><h2>Strategia <span className="badge">{view?.matrix.strategy?.data.mode || '—'}</span></h2><p>{view?.matrix.strategy?.data.reason}</p><p><strong>Oczekiwany postęp:</strong> {view?.matrix.strategy?.data.expectedProgress}</p>
        <small>Revision {view?.matrix.matrixRevision ?? '—'} · pytania: {view?.questionsTotal ?? 0}, bez odpowiedzi w bieżących wątkach: {view?.questionsUnanswered ?? 0}</small></section>
      <section className="card"><h2>Diagnostyka techniczna</h2>
        <button disabled={!view || copying} onClick={() => {
          if (!view) return
          const id = view.matrix.sessionId
          setCopying(true); setExportResult(null)
          void copySessionReport(() => request(`${API}/sessions/${encodeURIComponent(id)}/report`), text => navigator.clipboard.writeText(text))
            .then(result => { if (selected.current === id) setExportResult(result) })
            .finally(() => setCopying(false))
        }}>{copying ? 'Pobieranie sesji…' : 'Kopiuj sesję'}</button>
        <button disabled={!view || copying} onClick={() => {
          if (!view) return
          const id = view.matrix.sessionId
          setCopying(true)
          void request(`${API}/sessions/${encodeURIComponent(id)}/report`).then(report => {
            if (selected.current === id) downloadSessionReport(report, 'json')
          }).catch(() => setExportResult({ status: 'error', message: 'Nie udało się pobrać eksportu JSON.', report: null })).finally(() => setCopying(false))
        }}>Pobierz pełny JSON</button>
        {exportResult && (!exportResult.report || exportResult.report.sessionId === view?.matrix.sessionId) && <div>
          <p role={exportResult.status === 'error' ? 'alert' : 'status'}>{exportResult.message}</p>
          {exportResult.report && <button onClick={() => {
            try { downloadSessionReport(exportResult.report!) }
            catch { setExportResult({ ...exportResult, status: 'error', message: 'Nie udało się pobrać pliku. Spróbuj ponownie.' }) }
          }}>Pobierz raport .md (stan z chwili eksportu)</button>}
        </div>}
        {view?.atomicDiagnostics && <section aria-label="Diagnostyka atomowości">
          <p>Atomic decisions rejected: {view.atomicDiagnostics.summary.atomicDecisionsRejected} · pierwsza próba: {view.atomicDiagnostics.summary.firstAttemptRejected} · końcowe niepowodzenie: {view.atomicDiagnostics.summary.finalFailure}</p>
          <p>Collateral operations: {view.atomicDiagnostics.summary.atomicCollateralOperations} · odzyskane: {view.atomicDiagnostics.summary.collateralRecovered} · nadal niezapisane: {view.atomicDiagnostics.summary.collateralStillUncommitted}</p>
          <p>Collateral planItems: candidate {view.atomicDiagnostics.summary.atomicCollateralPlanItems.candidate} / confirmed {view.atomicDiagnostics.summary.atomicCollateralPlanItems.confirmed}</p>
          <p>Recovered decisions: {view.atomicDiagnostics.summary.atomicRecoverySucceeded} · Last decision status: {view.atomicDiagnostics.summary.lastDecisionStatus || 'w toku / brak decyzji'}</p>
          <p>Niepełny dowód (unknown): {view.atomicDiagnostics.summary.unknownDecisions}. Przyjęty rezultat oznacza dostępność do prezentacji; doręczenie użytkownikowi nie jest mierzone.</p>
          {[...view.atomicDiagnostics.roots].reverse().map(root => <details key={root.rootStepId}>
            <summary>Krok {root.rootStepId}: {root.outcome || 'w toku'} · coverage: {root.coverage}</summary>
            <p>Rezultat przyjęty: {root.resultAvailable ? 'tak' : 'nie'}. Dostępny w projekcji UI: {view.acceptedHistory.availability.some(a => a.rootStepId === root.rootStepId && a.available_to_ui) ? 'tak' : 'nie'}. Renderowanie: unknown. Correction: {root.correctionResult}</p>
            <pre>{JSON.stringify(root, null, 2)}</pre>
          </details>)}
        </section>}
        {[...(view?.runs || [])].reverse().map(r => <details key={r.id} open={r === view?.runs.at(-1)}>
        <summary>{r.status} {r.error ? `· ${r.error}` : ''}</summary><small>run: {r.id} · kategoria: {r.failureClass || 'brak błędu'}</small>
        {r.error && <p className="error">{explain(r.error)}</p>}
        {r.canResume && <button disabled={busy || !!pending || !llmEnabled || controllerRunning} onClick={() => void exclusive(async () => { if (view) await run(view, r.id) })}>Ponów operację LLM</button>}
        {r.attempts.map(a => <article className="attempt" key={a.number}><strong>Próba {a.number}: {a.actualModel || 'model wyniku nieznany'}</strong><p>Żądany: {a.requestedModel} · strategia: {a.strategy || '—'} {a.strategyApplied ? '(przyjęta)' : ''}</p>
          <p>Operacje: {a.proposed} proponowanych / {a.accepted} przyjętych · pytania zapisane: {a.questionsApplied}</p>
          <p>Czas: {a.elapsedMs === null ? 'nieznany' : `${a.elapsedMs} ms`} · koszt: {cost(a.costUsd)} · rezerwacja: {cost(a.reservationUsd)}</p>
          <p>finish_reason: {a.finishReason || '—'} · błąd: {a.error || 'brak'} ({a.failureClass || '—'})</p>
          <details><summary>Tokeny i operacje ({a.technicalErrors} błędów)</summary><pre>{JSON.stringify({ usage: a.usage, operations: a.operations }, null, 2)}</pre></details>
          <details><summary>Zmiany wątków i planItems ({a.changes.length})</summary><pre>{JSON.stringify(a.changes, null, 2)}</pre></details>
        </article>)}
      </details>)}</section>
      <section className="card"><h2>Cel użytkownika</h2><p>{view?.matrix.goal?.data.statement || 'Jeszcze nie zapisano'}</p><small>{view?.matrix.goal?.review}</small></section>
      <section className="card"><h2>Wątki</h2>{Object.values(view?.matrix.threads || {}).map(t => <article key={t.id}><strong>{t.data.focus}</strong> <span className="badge">{t.data.status}</span><p>{t.data.outcome || 'Brak outcome'}</p>{t.data.reopenReason && <p>Wznowienie: {t.data.reopenReason}</p>}</article>)}</section>
      <section className="card"><h2>Fakty, ograniczenia i hipotezy</h2>{Object.values(view?.matrix.claims || {}).map(c => <article key={c.id}><small>{c.data.kind} · {c.data.status} · review: {c.review}</small><p>{c.data.statement}</p></article>)}</section>
      <section className="card"><h2>Sprzeczności i relacje</h2>{Object.values(view?.matrix.relations || {}).map(r => <article key={r.id}><small>{r.data.kind} · {r.data.status}</small><p>{r.data.reason}</p></article>)}</section>
      <section className="card"><h2>Kandydaci i ActionPlanInputs</h2><fieldset disabled={busy || !!pending || !view || controllerRunning}>{Object.values(view?.matrix.planItems || {}).map(p => <article key={p.id}><strong>{p.data.target}</strong> <span className="badge">{p.data.status}</span><p>{p.data.importance?.reason}</p>
        <label>Znaczenie tego kierunku<input value={confirmation[p.id] || ''} onChange={e => setConfirmation({ ...confirmation, [p.id]: e.target.value })} placeholder="Opisz własnymi słowami…"/></label>
        <button disabled={!confirmation[p.id]?.trim()} onClick={() => void exclusive(() => command({ type: 'confirm_direction', planItemId: p.id, content: confirmation[p.id] }, true))}>Zapisz znaczenie{live ? ' i przekaż LLM' : ''}</button>
      </article>)}
        {view?.matrix.strategy?.data.mode === 'PLAN' && <button disabled={view.matrix.strategy.revision !== view.matrix.matrixRevision} onClick={() => void exclusive(() => command({ type: 'prepare_plan', route: view.matrix.strategy?.data.assessment?.route, simpleConsent: view.matrix.strategy?.data.assessment?.route === 'simple' }))}>Zatwierdzam wybrany zestaw i ścieżkę {view.matrix.strategy.data.assessment?.route} (handoff)</button>}
      </fieldset></section>
      <details className="card"><summary>Pełna LPM (odczyt)</summary><pre>{JSON.stringify(view?.matrix || {}, null, 2)}</pre></details>
    </aside></main>
  </div>
}
createRoot(document.getElementById('root')!).render(<App/> )
