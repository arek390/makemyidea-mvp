import type { AcceptedResultsProjection, HistoricalItem } from '../../src/lib/server/problem-lpm/acceptedResultsProjection'
import type { Matrix } from '../../src/lib/server/problem-lpm/model'

/** Renders the backend history verbatim. Controls invoke existing user commands;
 * no ordinal interpretation, reordering, new questions or reconstructed prose. */
export function ConversationHistory({ history, matrix, disabled, onReply, onDirection, onPlan }: {
  history: AcceptedResultsProjection; matrix: Matrix; disabled: boolean
  onReply: (id: string) => void; onDirection: (id: string) => void
  onPlan: (route: 'standard' | 'simple') => void
}) {
  const itemView = (item: HistoricalItem) => {
    if (item.kind === 'interaction') {
      const q = history.questions.find(q => q.id === item.id)
      return <div key={`${item.kind}:${item.id}`} className="presented-question" data-question-id={item.id}>
        <p>{item.content.text}</p>
        {item.content.confirmation && <div className="anchors">1 — {item.content.confirmation.anchor1}<br/>10 — {item.content.confirmation.anchor10}</div>}
        <small>Stan pytania: {q?.status || 'unknown'}</small>
        {item.content.kind === 'question' && <button disabled={disabled} onClick={() => onReply(item.id)}>Odpowiedz na to pytanie{q?.answered ? ' (kolejna odpowiedź)' : ''}</button>}
      </div>
    }
    if (item.kind === 'planItem') {
      const current = matrix.planItems[item.id]
      return <article key={`${item.kind}:${item.id}`} className="direction" data-plan-item-id={item.id}>
        <h3>{item.content.target}</h3><span className="badge">{item.content.status}</span>
        {item.content.importance && <p>{item.content.importance.reason} · {item.content.importance.mode}</p>}
        <small>Przedstawiona wersja {item.entityRevision}{current && current.revision !== item.entityRevision ? ' · bieżąca wersja jest w panelu LPM' : ''}</small>
        <button disabled={disabled || !current || !['candidate', 'confirmed'].includes(current.data.status)} onClick={() => onDirection(item.id)}>Oceń znaczenie tego kierunku</button>
      </article>
    }
    return <article key={`${item.kind}:${item.id}`} className="review">
      <h3>Przedstawiona interpretacja</h3><p>{item.content.statement}</p>
      {item.kind === 'goal' && <p>Kryterium sukcesu: {item.content.successCriterion}</p>}
      <small>Wersja {item.entityRevision} · review w chwili prezentacji: {item.review || '—'}. Aktualne karty zatwierdzania są poniżej rozmowy.</small>
    </article>
  }
  return <div className="history" aria-live="polite">
    {!history.coverage.completeEventLog && <p className="warning">Historia zdarzeń jest niepełna. Nie odtwarzamy brakujących rezultatów z bieżącej LPM.</p>}
    {history.issues.map((issue, i) => <p role="alert" key={i} className="error">Historia rezultatu niedostępna: {issue.code}</p>)}
    {history.conversation.map(entry => {
      if (entry.type === 'source') {
        const q = history.questions.find(q => q.id === entry.source.replyToInteractionId)
        return <article key={entry.id} className="message user"><small>Ty{q ? ` · odpowiedź na: ${q.data.text}` : entry.source.aboutPlanItemId ? ' · wypowiedź o wskazanym kierunku' : ''}</small><p>{entry.source.content}</p>{entry.source.score !== null && <small>Ocena: {entry.source.score}/10</small>}</article>
      }
      if (entry.type === 'review') {
        const review = history.reviews.find(r => r.id === entry.reviewId)
        if (!review) return <p key={entry.id} role="alert">Brak historycznej decyzji użytkownika.</p>
        return <article key={entry.id} className="message user"><small>Decyzja o interpretacji: {review.action === 'accept' ? 'akceptacja' : review.action === 'reject' ? 'odrzucenie' : 'zmiana'}</small><p>{review.after.data.statement}</p></article>
      }
      if (entry.type === 'plan_approval') return <article key={entry.id} className="message user"><p>Zatwierdzono kontekst planu: {entry.approval.route}. Generator planu nie jest wdrożony.</p></article>
      if (entry.type === 'interaction') return <article key={entry.id} className="message assistant"><small>LLM · historyczna interakcja LPM</small>{itemView({ kind: 'interaction', id: entry.interaction.id, entityRevision: entry.interaction.revision, entityEventSequence: entry.interaction.eventSequence, content: entry.interaction.data, review: null })}</article>
      const r = history.results.find(r => r.resultId === entry.resultId)
      if (!r) return <p key={entry.id} role="alert">Brak historycznej wersji rezultatu.</p>
      return <article key={entry.id} className="message assistant" data-result-id={r.resultId}>
        <small>LLM · {r.strategy.data.mode} · {r.type} · przedstawiona revision {r.presentationRevision}</small>
        {r.orderedItems.filter(item => item.kind === 'planItem').length > 0 ? <ol className="presented-items">{r.orderedItems.map(item => <li key={`${item.kind}:${item.id}`}>{itemView(item)}</li>)}</ol> : r.orderedItems.map(itemView)}
        {r.nextAction.type === 'review_interpretations' && <p>Potwierdź, popraw lub odrzuć wskazane interpretacje przy użyciu kart poniżej rozmowy.</p>}
        {r.nextAction.type === 'confirm_direction' && <p>Możesz ocenić znaczenie wskazanych kierunków.</p>}
        {r.nextAction.type === 'prepare_plan' && <div>
          <p>Kontekst gotowy do planu: {r.nextAction.route}. {r.strategy.data.assessment?.reason}</p>
          <button disabled={disabled || matrix.matrixRevision !== r.presentationRevision} onClick={() => onPlan(r.nextAction.route!)}>{r.nextAction.route === 'simple' ? 'Zgadzam się na ścieżkę prostą i przygotowanie kontekstu planu' : 'Zatwierdzam zestaw i przygotowanie kontekstu planu'}</button>
          {matrix.matrixRevision !== r.presentationRevision && <small>Historyczna gotowość; aktualna ocena wymaga ponownego sprawdzenia.</small>}
        </div>}
      </article>
    })}
  </div>
}
