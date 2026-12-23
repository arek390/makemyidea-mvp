export function ProblemV2Readiness({ pl, onAdd, onPrepare, preparing, prepared }: {
  pl: boolean; onAdd: () => void; onPrepare: () => void; preparing: boolean; prepared: boolean
}) {
  return <section className="pv2-card" aria-label={pl ? 'Gotowość do planu' : 'Ready for a plan'}>
    <p>{pl ? 'Mam już wystarczająco dużo informacji, żeby przygotować plan działania.' : 'I have enough information to prepare an action plan.'}</p>
    <p>{pl ? 'Jeśli jest jeszcze coś, co uważasz za ważne, możesz dodać to teraz.' : 'If there is anything else you consider important, you can add it now.'}</p>
    <div className="pv2-header-actions">
      <button type="button" disabled={preparing} onClick={onAdd}>{pl ? 'Dodaj informację' : 'Add information'}</button>
      <button type="button" disabled={preparing} onClick={onPrepare}>{pl ? 'Przygotuj plan' : 'Prepare plan'}</button>
    </div>
    {prepared && <p role="status">{pl
      ? 'Kontekst do planu jest gotowy. Generowanie planu nie jest jeszcze dostępne. Możesz nadal dodać ważne informacje.'
      : 'The plan context is ready. Plan generation is not available yet. You can still add important information.'}</p>}
  </section>
}
