export const categoryLabels = { asIs: 'Jak jest?', notWorking: 'Co nie działa?', shouldBe: 'Jak powinno być?' };
export const threadLabels = { available: 'Do zbadania', active: 'Aktywny',
  explored_with_finding: 'Zapisano nowe ustalenie', explored_without_finding: 'Cykl bez nowego ustalenia' };
export const limitLabels = { TURN_LIMIT: 'Osiągnięto limit wiadomości eksperymentu.',
  LLM_CALL_LIMIT: 'Osiągnięto limit wywołań eksperymentu.', BUDGET_LIMIT: 'Zatrzymano eksperyment przez limit kosztów.' };
export function draftContext(view) {
  const memory = view?.session.phase2b.discovery, id = memory?.activeId ?? null;
  return { slot: id ?? 'selection', perspectiveId: id, cycleId: memory?.currentCycleId ?? null,
    name: memory?.items.find(p => p.id === id)?.name ?? 'Przed wyborem wątku' };
}
export function screenModel(view) {
  const d = view.discovery, cycle = d.cycles.find(c => c.id === d.currentCycleId) ?? null;
  const perspective = d.items.find(p => p.id === d.activeId) ?? null;
  const questions = d.questions.filter(q => q.cycleId === cycle?.id), latestQuestion = questions.at(-1);
  const turn = view.session.phase2b.turns.at(-1), receipt = view.session.phase2b.discoveryAdmissions?.[turn?.id];
  const classifier = turn?.messageId && view.session.classifications[turn.messageId];
  const errors = [...new Set([turn?.error, ...(receipt?.errors ?? []).map(e => e.code),
    ...(classifier?.diagnostics?.errors ?? []).map(e => e.code)].filter(Boolean))];
  const stopReason = view.browserRun?.endReason ?? d.stop?.reason ?? null;
  const limit = limitLabels[stopReason] ? stopReason
    : limitLabels[view.continuation?.reason] ? view.continuation.reason : null;
  const done = cycle?.status === 'completed' && d.phase === 'awaiting_cycle_decision';
  let status = 'Opisz swój problem.';
  if (view.browserRun?.status === 'awaiting_start') status = 'Rozpocznij ręczną rozmowę. Samo rozpoczęcie nie wywołuje modeli.';
  else if (view.browserRun?.status === 'ended') status = `Eksperyment zakończony: ${stopReason}.`;
  else if (view.busy) status = 'Przetwarzam wiadomość lub wybór. Zaczekaj na wynik.';
  else if (!perspective && d.items.length) status = 'Wybierz wątek z listy. Eksploracja jeszcze się nie rozpoczęła.';
  else if (!perspective && receipt?.value?.question?.scope === 'selection') status = 'Doprecyzuj opis lub wybór wątku, odpowiadając na pytanie Mini.';
  else if (done) status = cycle.endReason === 'finding'
    ? `Zapisano nowe ustalenie w kolumnie „${categoryLabels[cycle.finding.category]}”.`
    : 'Cykl zakończony po odpowiedzi na trzecie pytanie.';
  else if (latestQuestion?.number === 3 && latestQuestion.answerState === 'pending') status = 'Pytanie 3/3 czeka na Twoją odpowiedź. Cykl jeszcze trwa.';
  else if (perspective && !questions.length) status = 'Cykl otwarty. Nie ma jeszcze zapisanego pytania Mini.';
  else if (perspective) status = 'Możesz odpowiedzieć na pytanie lub wskazać inny kierunek.';
  if (limit) status = `${limitLabels[limit]} ${limit === 'TURN_LIMIT' && view.continuation?.canControl
    ? 'Możesz nadal wybierać wątki w ramach pozostałego budżetu i wywołań.' : 'To ograniczenie eksperymentu, a nie decyzja Mini o rozwiązaniu problemu.'}`;
  if (!limit && view.continuation?.reason === 'UNSETTLED_PREVIOUS_CALL') {
    status = 'Koszt poprzedniego wywołania nie został rozliczony. Kolejne płatne operacje są zablokowane.';
  }
  return { perspective, cycle, questions, latestQuestion, done, status, errors, limit,
    progress: questions.length ? `Pytanie ${questions.length}/3` : perspective ? 'Nowy cykl' : 'Wybór wątku',
    threads: d.items, canSend: view.continuation?.canSend === true && !view.busy,
    canControl: view.continuation?.canControl === true && !view.busy,
    interruptions: d.cycles.filter(c => c.status === 'interrupted'),
    findingNotice: done && cycle.endReason === 'finding' ? 'To ustalenie zapisane z rozmowy, nie niezależnie zweryfikowany fakt.' : null };
}

// Local state only. No model, timer, semantic interpretation or automatic POST.
export class DiscoveryClient {
  constructor({ sessionId, api, storage, uuid = () => crypto.randomUUID(), changed = () => {} }) {
    Object.assign(this, { sessionId, api, storage, uuid, changed }); this.view = null; this.posting = false;
    this.prefix = `perspective-discovery:${sessionId}:`; this.fallback = new Map(); this.storageWarning = '';
  }
  read(name, fallback) {
    if (this.storageWarning && this.fallback.has(name)) return this.fallback.get(name);
    try { return JSON.parse(this.storage.getItem(this.prefix + name) ?? 'null') ?? fallback; }
    catch { this.storageWarning = 'Pamięć przeglądarki jest niedostępna. Szkice pozostają tylko w tej karcie.'; return this.fallback.get(name) ?? fallback; }
  }
  write(name, value) {
    this.fallback.set(name, value);
    try { this.storage.setItem(this.prefix + name, JSON.stringify(value)); }
    catch { this.storageWarning = 'Pamięć przeglądarki jest niedostępna. Szkice pozostają tylko w tej karcie.'; }
  }
  get pending() { return this.read('pending', null); }
  get drafts() { return this.read('drafts', {}); }
  get draft() { return this.drafts[draftContext(this.view).slot] ?? { text: '' }; }
  setDraft(text) {
    const context = draftContext(this.view), drafts = this.drafts;
    drafts[context.slot] = { ...context, text }; this.write('drafts', drafts);
  }
  restoreDraft(slot) { const saved = this.drafts[slot]; if (saved) { this.setDraft(saved.text); this.changed(); } }
  apply(view) {
    this.view = view;
    const incomplete = view.session.phase2b.turns.find(t => t.error === 'STORAGE_OR_PROCESS_ERROR');
    if (!this.pending && incomplete) this.write('pending', { endpoint: incomplete.kind === 'discovery_control' ? 'discovery-controls' : 'turns',
      body: incomplete.kind === 'discovery_control' ? { key: incomplete.key, action: incomplete.action, perspectiveId: incomplete.perspectiveId }
        : { key: incomplete.key, text: incomplete.text }, draftSlot: null });
    const pending = this.pending;
    if (pending) {
      const turn = view.session.phase2b.turns.find(t => t.key === pending.body.key);
      const finalized = turn && ['completed', 'partial', 'failed', 'interrupted'].includes(turn.status)
        && turn.error !== 'STORAGE_OR_PROCESS_ERROR' && view.session.phase2b.discoveryAdmissions?.[turn.id]?.finalized !== false;
      const accepted = pending.endpoint === 'turns' ? Boolean(turn?.messageId && finalized)
        : pending.endpoint === 'discovery-controls' ? turn?.kind === 'discovery_control' && finalized
          : pending.endpoint === 'start' ? view.browserRun.status === 'active'
            : pending.endpoint === 'finish' ? view.browserRun.status === 'ended' : false;
      if (accepted) {
        const drafts = this.drafts;
        if (pending.endpoint === 'turns' && drafts[pending.draftSlot]?.text === pending.body.text) {
          delete drafts[pending.draftSlot]; this.write('drafts', drafts);
        }
        this.write('pending', null);
      }
    }
    this.changed(); return view;
  }
  async refresh() { return this.apply(await this.api(`/api/sessions/${this.sessionId}`)); }
  async perform(endpoint, body, retry = false) {
    if (this.posting || this.view?.busy) return false;
    if (this.pending && !retry) throw new Error('PENDING_ACKNOWLEDGEMENT');
    if (!retry && endpoint === 'turns' && !this.view?.continuation.canSend) return false;
    if (!retry && endpoint === 'discovery-controls' && !this.view?.continuation.canControl) return false;
    const pending = retry ? this.pending : { endpoint, body, draftSlot: draftContext(this.view).slot };
    if (!pending) return false;
    this.write('pending', pending); this.posting = true; this.changed();
    try { return this.apply(await this.api(`/api/sessions/${this.sessionId}/${pending.endpoint}`, pending.body)); }
    catch (e) {
      if (['TURN_LIMIT', 'LLM_CALL_LIMIT', 'BUDGET_LIMIT', 'RUN_ENDED', 'RUN_NOT_STARTED',
        'DISCOVERY_INVALID_CONTROL', 'DISCOVERY_UNKNOWN_PERSPECTIVE', 'INVALID_BODY', 'INVALID_MESSAGE'].includes(e.message)) this.write('pending', null);
      throw e;
    }
    finally { this.posting = false; this.changed(); }
  }
  send() { return this.draft.text.trim() ? this.perform('turns', { key: this.uuid(), text: this.draft.text }) : false; }
  control(action, perspectiveId = null) { return this.perform('discovery-controls', { key: this.uuid(), action, perspectiveId }); }
  start() { return this.perform('start', { key: this.uuid() }); }
  finish() { return this.perform('finish', { key: this.uuid() }); }
  retry() { const p = this.pending; return p ? this.perform(p.endpoint, p.body, true) : false; }
}
