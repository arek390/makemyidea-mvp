import { ProblemV2Usage } from './ProblemV2Usage'
import { ProblemV2Readiness } from './ProblemV2Readiness'
import { useEffect, useRef, useState } from 'react'
import { ProblemV2Diagnostics } from './ProblemV2Diagnostics'
import type { ProblemV2Action, ProblemV2Diagnostics as Diagnostics, ProblemV2Interpretation, ProblemV2Response, ProblemV2Session } from './types'

// A separate V2 browser session; no legacy runtime state imports.
const STORAGE_KEY = 'makemyproblem.v2.session.v1'
function loadSession(): ProblemV2Session | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || 'null')
    if (!value?.id || !value.aiUsage
      || !['messages', 'interpretations', 'questions', 'currentQuestionIds'].every((key) => Array.isArray(value[key]))) return null
    const session = value as ProblemV2Session
    session.questions = session.questions.map((question) => question.status === 'open' && !session.currentQuestionIds.includes(question.id)
      ? { ...question, status: 'retired' } : question)
    return session
  } catch { return null }
}

function InterpretationCard({ item, busy, pl, decide }: {
  item: ProblemV2Interpretation; busy: boolean; pl: boolean; decide: (action: ProblemV2Action) => void
}) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(item.text)
  const action = (decision: 'accept' | 'change' | 'reject') => decide({ action: 'decide', interpretationId: item.id, decision, text })
  return <article className="pv2-interpretation">
    {editing ? <textarea aria-label={pl ? 'Zmień interpretację' : 'Edit interpretation'} value={text} onChange={(event) => setText(event.target.value)} disabled={busy} /> : <p>{item.text}</p>}
    <div className="pv2-header-actions">
      {editing ? <>
        <button type="button" disabled={busy || !text.trim()} onClick={() => action('change')}>{pl ? 'Zapisz' : 'Save'}</button>
        <button type="button" disabled={busy} onClick={() => setEditing(false)}>{pl ? 'Anuluj' : 'Cancel'}</button>
      </> : <>
        <button type="button" disabled={busy} onClick={() => action('accept')}>{pl ? 'Akceptuj' : 'Accept'}</button>
        <button type="button" disabled={busy} onClick={() => setEditing(true)}>{pl ? 'Zmień' : 'Change'}</button>
        <button type="button" disabled={busy} onClick={() => action('reject')}>{pl ? 'Odrzuć' : 'Reject'}</button>
      </>}
    </div>
  </article>
}

export function ProblemV2Page({ language, welcome, hint, aiSupportEnabled, getAccessToken }: {
  language: 'pl' | 'en'; welcome: string; hint: string; aiSupportEnabled: boolean; getAccessToken: () => Promise<string>
}) {
  const [session, setSession] = useState<ProblemV2Session | null>(loadSession)
  const pl = (session?.language || language) === 'pl'
  const [planPrepared, setPlanPrepared] = useState(false)
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null)
  const [showDiagnostics, setShowDiagnostics] = useState(false)
  const [draft, setDraft] = useState('')
  const [replyId, setReplyId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const [error, setError] = useState('')
  const [failedAction, setFailedAction] = useState<ProblemV2Action | null>(null)
  const history = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const pending = session?.interpretations.filter((item) => item.status === 'pending') || []
  const confirmed = session?.interpretations.filter((item) => item.status === 'confirmed') || []
  const questions = session?.currentQuestionIds.flatMap((id) => session.questions.filter((item) => item.id === id)) || []
  const replyOptions = questions.filter((item) => item.status === 'open')
  const replyQuestion = session?.questions.find((item) => item.id === replyId)
  const blocked = busy || pending.length > 0 || Boolean(session?.pendingOperation) || Boolean(failedAction)
  const continuityRecovery = session?.pendingOperation?.operation === 'facilitate' && session.pendingOperation.recovery

  useEffect(() => {
    try {
      if (session) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session))
      else sessionStorage.removeItem(STORAGE_KEY)
    } catch { /* The in-memory session remains usable when browser storage is unavailable. */ }
  }, [session])
  useEffect(() => { history.current?.scrollTo({ top: history.current.scrollHeight }) }, [session?.messages.length, busy])

  const run = async (action: ProblemV2Action) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true); setError(''); setFailedAction(null); setPlanPrepared(false)
    try {
      const token = await getAccessToken()
      const response = await fetch('/api/problem_v2', {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ ...action, session, language, aiSupportEnabled }),
      })
      const result = await response.json() as ProblemV2Response
      if (!result.session) throw new Error(result.error || 'REQUEST_FAILED')
      setSession(result.session)
      if (result.planPreparation?.status === 'generator_not_implemented') setPlanPrepared(true)
      if (result.diagnostics) {
        const next = result.diagnostics
        setDiagnostics((previous) => ({
          ...next,
          interpreterKind: next.interpreterKind ?? previous?.interpreterKind ?? null,
          interpreterCall: next.interpreterCall || previous?.interpreterCall || null,
          clarificationCall: next.clarificationCall || previous?.clarificationCall || null,
          facilitatorCall: next.facilitatorCall || previous?.facilitatorCall || null,
          backendResult: next.backendResult || previous?.backendResult || null,
        }))
      }
      if (action.action === 'message' && result.session.messages.length > (session?.messages.length || 0)) {
        setDraft('')
        setReplyId(result.diagnostics?.interpreterKind === 'clarification_request' ? action.replyToQuestionId : null)
      }
      if (!result.ok) setError(pl ? 'Nie udało się zakończyć operacji. Twoje dane zostały zachowane.' : 'The operation could not finish. Your data has been retained.')
    } catch {
      setFailedAction(action)
      setError(pl ? 'Nie udało się połączyć z serwerem. Spróbuj ponownie.' : 'The request failed. Please try again.')
    } finally { inFlight.current = false; setBusy(false) }
  }
  const reset = () => {
    setPlanPrepared(false); setSession(null); setDiagnostics(null); setDraft(''); setReplyId(null); setError(''); setFailedAction(null)
  }

  return <main className={`pv2-main${showDiagnostics ? ' pv2-main--diagnostics' : ''}`} data-testid="problem-v2" aria-label="MakeMyProblem V2">
    <section className="pv2-panel pv2-chat-panel" aria-labelledby="pv2-chat-title">
      <header className="pv2-panel-header">
        <h1 id="pv2-chat-title">{pl ? 'Rozmowa' : 'Conversation'}</h1>
        <div className="pv2-header-actions">
          <button type="button" aria-expanded={showDiagnostics} onClick={() => setShowDiagnostics(!showDiagnostics)}>{pl ? 'Diagnostyka' : 'Diagnostics'}</button>
          <button type="button" disabled={busy} onClick={reset}>{pl ? 'Nowa rozmowa' : 'New conversation'}</button>
        </div>
        <ProblemV2Usage usage={session?.aiUsage} pl={pl} />
      </header>
      <div className="pv2-chat-history" ref={history} aria-live="polite">
        <div className="pv2-message-row"><div className="pv2-message pv2-message--assistant"><p>{welcome}</p></div></div>
        <p className="pv2-chat-hint">{hint}</p>
        {session?.messages.map((message) => <div className={`pv2-message-row pv2-message-row--${message.role}`} key={message.id}>
          <div className={`pv2-message pv2-message--${message.role}`}>
            {message.replyToQuestionId && <p className="pv2-message-reply-context">{pl ? 'Odpowiedź na:' : 'Reply to:'} <strong>{session.questions.find((item) => item.id === message.replyToQuestionId)?.text}</strong></p>}
            <p>{message.content}</p>
          </div>
        </div>)}
        {busy && <p role="status">{pl ? 'Chwila, pracuję nad odpowiedzią…' : 'Working on your response…'}</p>}
      </div>
      {session?.inputCollection?.status === 'sufficient_for_plan' && !blocked && <ProblemV2Readiness pl={pl}
        preparing={busy} prepared={planPrepared}
        onAdd={() => { setReplyId(null); setPlanPrepared(false); composer.current?.focus() }}
        onPrepare={() => void run({ action: 'prepare_plan' })} />}
      <form className="pv2-composer" onSubmit={(event) => { event.preventDefault(); if (!blocked && draft.trim()) void run({ action: 'message', content: draft, replyToQuestionId: replyId }) }}>
        {(error || session?.pendingOperation) && <div className="pv2-composer-notice" role="alert">
          <p>{continuityRecovery
            ? (pl ? 'Nie udało się przygotować poprawnego pytania do dalszej rozmowy. Twoje informacje są zachowane. Wybierz „Spróbuj ponownie”, aby przygotować dalszy krok.' : 'The next question could not be prepared correctly. Your information is saved. Select Retry to prepare the next step.')
            : error || (pl ? 'Operacja wymaga ponowienia.' : 'Please retry the operation.')}</p>
          {(failedAction || session?.pendingOperation) && <button type="button" disabled={busy} onClick={() => void run(failedAction || { action: 'retry' })}>{pl ? 'Spróbuj ponownie' : 'Retry'}</button>}
        </div>}
        {pending.length > 0 && <section className="pv2-composer-review" aria-label={pl ? 'Potwierdź interpretacje' : 'Confirm interpretations'}>
          <h3>{pl ? 'Tak rozumiem Twój wpis:' : 'Here is how I understand your message:'}</h3>
          {pending.map((item) => <InterpretationCard key={item.id} item={item} busy={busy || Boolean(failedAction)} pl={pl} decide={(action) => void run(action)} />)}
        </section>}
        {replyOptions.length > 0 && <div className="pv2-reply-picker">
          <label htmlFor="pv2-reply-question">{pl ? 'Na które pytanie odpowiadasz?' : 'Which question are you answering?'}</label>
          <select id="pv2-reply-question" value={replyId || ''} disabled={blocked} onChange={(event) => setReplyId(event.target.value || null)}>
            <option value="">{pl ? 'Nowy wpis — bez odpowiedzi na pytanie' : 'New message — not answering a question'}</option>
            {replyOptions.map((item) => <option key={item.id} value={item.id}>{item.text}</option>)}
          </select>
        </div>}
        {replyQuestion && <div className="pv2-selected-question"><p>{pl ? 'Odpowiadasz na:' : 'Replying to:'} <strong>{replyQuestion.text}</strong></p><button type="button" disabled={busy || Boolean(failedAction)} onClick={() => setReplyId(null)}>{pl ? 'Anuluj' : 'Cancel'}</button></div>}
        <textarea ref={composer} className="pv2-composer-input" aria-label={pl ? 'Twoja wiadomość' : 'Your message'} placeholder={pl ? 'Opisz swój problem lub odpowiedz na pytanie…' : 'Describe your problem or answer a question…'} value={draft} onChange={(event) => setDraft(event.target.value)} disabled={blocked} />
        <button className="pv2-send-button" type="submit" disabled={blocked || !draft.trim()}>{pl ? 'Wyślij' : 'Send'}</button>
      </form>
    </section>
    {showDiagnostics && <div className="pv2-diagnostics-panel"><ProblemV2Diagnostics pl={pl} session={session} diagnostics={diagnostics} onClear={() => setDiagnostics(null)} /></div>}
    <aside className="pv2-panel pv2-context" aria-label={pl ? 'Kontekst problemu' : 'Problem context'}>
      <section><h2>{pl ? 'Co już wiemy' : 'What we know'}</h2>{confirmed.length ? confirmed.map((item) => <p className="pv2-card" key={item.id}>{item.text}</p>) : <p className="muted">{pl ? 'Tutaj pojawią się potwierdzone informacje.' : 'Confirmed information will appear here.'}</p>}</section>
      {session && (![2, 3, 4].includes(session.schemaVersion) || session.migrationNotice) && <p role="status">{pl ? 'Zachowano rozmowę. Dawne hipotezy napięć nie są traktowane jako udokumentowane sprzeczności.' : 'Your conversation is retained. Earlier tension hypotheses are not treated as evidence-backed contradictions.'}</p>}
      <section><h2>{pl ? 'Sprzeczności' : 'Contradictions'}</h2>{session?.contradictions?.length ? session.contradictions.map((item) => <article className="pv2-card" key={item.id}><p>{item.sideA}</p><p>{item.sideB}</p><p className="muted">{item.reason}</p><p>{item.current ? (pl ? 'Dowody aktualne' : 'Evidence current') : (pl ? 'Historyczna — dowody zastąpione lub sporne' : 'Historical — evidence superseded or disputed')}</p></article>) : <p className="muted">{pl ? 'Tutaj pojawią się sprzeczności poparte Twoimi informacjami.' : 'Contradictions supported by your information will appear here.'}</p>}</section>
      {Boolean(session?.inconsistencies?.some((item) => !item.resolution)) && <section><h2>{pl ? 'Informacje do wyjaśnienia' : 'Information to clarify'}</h2>{session?.inconsistencies?.filter((item) => !item.resolution).map((item) => <p className="pv2-card" key={item.id}>{item.question}</p>)}</section>}
      <section><h2>{pl ? 'Co warto jeszcze sprawdzić' : 'What to explore next'}</h2>{questions.length ? questions.map((item) => <article className={`pv2-card${replyId === item.id ? ' pv2-card--selected' : ''}`} key={item.id} data-testid="pv2-question"><p>{item.text}</p>{item.status === 'answered' ? <span className="muted">{pl ? 'Odpowiedziano' : 'Answered'}</span> : <button type="button" disabled={blocked} aria-pressed={replyId === item.id} onClick={() => { setReplyId(item.id); composer.current?.focus() }}>{replyId === item.id ? (pl ? 'Wybrano do odpowiedzi' : 'Selected for reply') : (pl ? 'Odpowiedz' : 'Reply')}</button>}</article>) : <p className="muted">{pl ? 'Pytania pojawią się po potwierdzeniu interpretacji.' : 'Questions will appear after you confirm the interpretations.'}</p>}</section>
    </aside>
  </main>
}
