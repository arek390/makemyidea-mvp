const $ = id => document.getElementById(id);
const storageKey = 'engine2-light-matrix-final-20261030-session';
let sessionId = localStorage.getItem(storageKey), current = null, posting = false, refreshing = false, browserPilot = null;
const labels = { asIs: 'Jak jest?', notWorking: 'Co nie działa?', shouldBe: 'Jak powinno być?' };
const statusLabels = { saving: 'Zapisywanie wiadomości…', classifying: 'Klasyfikowanie pamięci…',
  facilitating: 'Facylitator przygotowuje odpowiedź…',
  completed: 'Odpowiedź zapisana', partial: 'Zapisano dostępną historię · możesz kontynuować',
  failed: 'Tura zakończona błędem', interrupted: 'Tura przerwana', not_started: 'Nie uruchomiono', skipped: 'Pominięto', processing: 'W toku' };
const notice = text => { $('notice').textContent = text; };
const continuationLabels = { PERSPECTIVE_DECISION_REQUIRED: 'Wybierz perspektywę, aby kontynuować.',
  TURN_LIMIT: 'Eksperyment zatrzymany: osiągnięto limit wiadomości użytkownika.',
  LLM_CALL_LIMIT: 'Eksperyment zatrzymany: osiągnięto limit wywołań LLM.',
  BUDGET_LIMIT: 'Eksperyment zatrzymany: osiągnięto limit budżetu lub brak środków na rezerwację kolejnego wywołania.',
  RUN_ENDED: 'Rozmowa zakończona.', RUN_NOT_STARTED: 'Rozpocznij rozmowę.', E2E_UNRELIABLE_STOP: 'Eksperyment zatrzymany. Sprawdź diagnostykę.',
  CRITICAL_RUNTIME_STOP: 'Rozmowa zatrzymana po błędzie wykonania. Sprawdź diagnostykę.',
  UNSETTLED_PREVIOUS_CALL: 'Poprzednie wywołanie wymaga rozliczenia.', INVALID_PERSPECTIVE_STATE: 'Nie można potwierdzić stanu wyboru perspektywy.' };
const pendingKey = () => `phase2b-pending:${sessionId}`;
const draftKey = () => `phase2b-draft:${sessionId}`;
function pending() { try { return JSON.parse(localStorage.getItem(pendingKey()) || 'null'); } catch { return null; } }
async function api(url, body) {
  const response = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'LOCAL_SERVER_ERROR');
  return result;
}
const node = (tag, text, className) => { const n = document.createElement(tag); n.textContent = text; if (className) n.className = className; return n; };
function records(element, values, empty = 'Brak') {
  element.replaceChildren();
  if (!values.length) element.append(node('p', empty, 'fine'));
  for (const r of values) { const n = node('div', r.text, 'record'); if (r.context) n.append(node('small', r.context)); element.append(n); }
}
function render(view) {
  current = view;
  const state = view.session, turn = state.phase2b.turns.at(-1), remembered = pending();
  const run = view.browserRun, locked = Boolean(run && run.status !== 'active');
  const cannotSend = view.continuation?.canSend === false;
  if (remembered && state.phase2b.turns.some(t => t.key === remembered.key)) {
    localStorage.removeItem(pendingKey());
    if ($('message').value === remembered.text) { $('message').value = ''; localStorage.removeItem(draftKey()); }
  }
  const history = $('messages'), nearEnd = history.scrollHeight - history.scrollTop - history.clientHeight < 90;
  const previousCount = history.querySelectorAll('.message').length;
  history.replaceChildren();
  if (!state.messages.length) history.append(node('p', 'Opisz sytuację, którą chcesz zmienić. Możesz zacząć od tego, co Ci przeszkadza.', 'empty'));
  for (const message of state.messages) {
    const n = node('article', '', `message ${message.role}`);
    n.append(node('span', message.role === 'user' ? 'Ty' : 'Facylitator', 'role'), node('div', message.text)); history.append(n);
  }
  for (const decision of state.phase2b.perspectives?.decisions ?? []) {
    // Place the durable control event immediately before its assistant response.
    const t = state.phase2b.turns.find(t => t.id === decision.turnId);
    const assistant = state.messages.find(m => m.id === t?.assistantMessageId);
    const event = node('p', decision.choice === 'continue' ? 'Ty: Kontynuuj obecny temat' : `Ty: Zbadaj ${decision.name}`, 'control-event');
    const index = assistant ? state.messages.indexOf(assistant) : -1;
    if (index >= 0) history.insertBefore(event, history.querySelectorAll('.message')[index]); else history.append(event);
  }
  const offer = state.phase2b.perspectives?.offer;
  if (offer) {
    const panel = node('section', '', 'perspective-offer'); panel.setAttribute('aria-label', 'Wybór perspektywy');
    panel.append(node('p', offer.contrast));
    for (const [choice, label] of [['continue', 'Kontynuuj obecny temat'], ['explore', `Zbadaj ${offer.name}`]]) {
      const button = node('button', label); button.type = 'button';
      const decisions = state.phase2b.perspectives?.decisions ?? [];
      button.disabled = posting || view.busy || Boolean(pending()) || locked
        || (cannotSend && view.continuation?.reason !== 'PERSPECTIVE_DECISION_REQUIRED')
        || Boolean(run && browserPilot?.interaction === 'fixed-replay' && choice !== ['continue', 'explore'][decisions.length]);
      button.addEventListener('click', () => sendBody({ key: crypto.randomUUID(), offerId: offer.id, choice })); panel.append(button);
    }
    history.append(panel);
  }
  if (nearEnd || previousCount !== state.messages.length) history.scrollTop = history.scrollHeight;
  $('generation').textContent = posting ? 'Zapisuję…' : continuationLabels[run?.endReason] || continuationLabels[view.continuation?.reason] || statusLabels[turn?.status] || 'Gotowy';
  $('send').disabled = posting || view.busy || locked || cannotSend;
  $('send').textContent = pending() && !view.busy ? 'Ponów zapis' : 'Wyślij';
  $('message').disabled = posting || view.busy || Boolean(pending()) || locked || cannotSend;
  $('new').disabled = posting || view.busy; $('sessions').disabled = posting || view.busy;
  if (run) {
    $('new').hidden = true; $('sessions').disabled = true;
    $('browser-pilot').hidden = false;
    $('pilot-start').hidden = run.status !== 'awaiting_start';
    $('pilot-start').disabled = posting;
    $('pilot-finish').disabled = posting || view.busy || run.status === 'ended';
    const limit = ['TURN_LIMIT', 'LLM_CALL_LIMIT', 'BUDGET_LIMIT'].includes(run.endReason) ? run.endReason
      : ['TURN_LIMIT', 'LLM_CALL_LIMIT', 'BUDGET_LIMIT'].includes(view.continuation?.reason) ? view.continuation.reason : null;
    const status = limit ? `${continuationLabels[limit]} Zatrzymanie wynika z limitu eksperymentu; otwarte pytania pozostają nierozstrzygnięte.`
      : run.status === 'awaiting_start' ? 'Oczekuje na rozpoczęcie' : run.status === 'active' ? 'Rozmowa aktywna' : `Zakończono: ${run.endReason}`;
    $('pilot-status').textContent = `${status} · Wiadomości użytkownika ${view.counters.userTurns}/${state.phase2b.config.maxTurns} · Wybory Explore/Continue ${view.counters.controlEvents} · Wywołania LLM ${view.counters.llmCalls}/${state.phase2b.config.limits.totalCalls} · Koszt ${view.totals.knownUsd.toFixed(7)} USD · Rezerwy ${view.totals.reservedUnknownUsd.toFixed(7)} USD · Limit ${state.phase2b.config.limits.totalUsd} USD${run.exportSaved ? ' · Wyniki zapisane' : ''}`;
  }
  $('failure').textContent = turn?.error ? `${turn.error}. Historia i przyjęta pamięć pozostają zapisane. Nie wykonano automatycznego ponowienia.`
    : '';
  $('statuses').textContent = `Klasyfikator: ${turn?.classifierStatus || 'not_started'} · Facylitator: ${turn?.facilitatorStatus || 'not_started'}`;
  const diagnostics = Object.values(state.classifications).map(a => a.diagnostics);
  const errorCount = diagnostics.reduce((n, d) => n + (d?.errors?.length || 0), 0);
  const outsideCount = diagnostics.reduce((n, d) => n + (d?.unclassified?.length || 0), 0);
  $('freshness').textContent = `Pamięć: ${state.memoryDiagnostics.current ? 'przetworzona technicznie' : 'status partial lub niepełne przetwarzanie'}. Błędy admission/analizy: ${errorCount}. Fragmenty poza matrycą (np. prośby o poradę): ${outsideCount}. Kompletność semantyczna: niezweryfikowana.`;
  $('problems').replaceChildren();
  const problems = state.phase2b.problems.items.filter(p => !p.withdrawn);
  if (!problems.length) $('problems').append(node('p', 'Nie zidentyfikowano jeszcze konkretnych problemów.', 'fine'));
  for (const p of problems) {
    const card = node('article', '', 'record'); card.dataset.problemId = p.id;
    card.append(node('strong', p.description), node('p', p.kind === 'contradiction' ? 'Sprzeczność' : 'Problem'),
      node('p', p.rationale), node('p', p.missing.length ? `Brakujące informacje: ${p.missing.join('; ')}` : 'Brak wskazanych istotnych niewiadomych.'));
    $('problems').append(card);
  }
  $('count').textContent = `${state.records.filter(r => r.status === 'active').length} aktywnych`;
  $('matrix').replaceChildren();
  for (const [key, label] of Object.entries(labels)) { const column = node('section', '', 'column'); column.append(node('h3', label));
    const list = document.createElement('div'); records(list, view.activeMatrix[key]); column.append(list); $('matrix').append(column); }
  records($('pending'), view.pending, 'Brak zapisanych niepewności.'); records($('tensions'), state.tensions, 'Brak zapisanych sprzeczności.');
  const t = view.totals;
  $('usage').textContent = `Zakończone z usage: ${t.knownUsd.toFixed(7)} USD · nierozliczone rezerwy: ${t.reservedUnknownUsd.toFixed(4)} USD · input ${t.inputTokens}, output ${t.outputTokens} (reasoning ${t.reasoningTokens}). Limit sesji: ${state.phase2b.config.limits.sessionUsd} USD.`;
  for (const role of ['classifier', 'facilitator']) $('usage').append(node('p', `${role}: ${state.phase2b.config.models[role]} · ${view.roleTotals[role].knownUsd.toFixed(7)} / ${state.phase2b.config.limits[`${role}Usd`]} USD na sesję.`));
  $('calls').replaceChildren();
  for (const call of view.calls) $('calls').append(node('li', `${call.order}. ${call.role} · ${call.configuredModel} · ${call.status}${call.error ? ` / ${call.error}` : ''} · ${call.elapsedMs ?? '—'} ms · ${call.billed ? call.billed.usd.toFixed(7) + ' USD' : 'koszt nieustalony'}`));
}
async function sessionList() {
  const list = await api('/api/sessions'); $('sessions').replaceChildren();
  for (const item of list) { const option = node('option', item.title); option.value = item.id; $('sessions').append(option); }
  $('sessions').value = sessionId || '';
}
async function loadSession(id) {
  sessionId = id; localStorage.setItem(storageKey, id);
  $('message').value = pending()?.text ?? localStorage.getItem(draftKey()) ?? '';
  render(await api(`/api/sessions/${sessionId}`));
  if (pending()) notice('Nie potwierdzono zapisu poprzedniego żądania. „Ponów zapis” użyje tego samego klucza i nie uruchomi ponownie zakończonej tury.');
}
async function newSession() {
  const view = await api('/api/sessions', { key: crypto.randomUUID() });
  await loadSession(view.session.id); await sessionList(); notice('Nowa sesja. Poprzednie rozmowy pozostają zapisane.');
}
$('new').addEventListener('click', () => newSession().catch(e => notice(e.message)));
$('sessions').addEventListener('change', e => loadSession(e.target.value).catch(e => notice(e.message)));
$('message').addEventListener('input', () => localStorage.setItem(draftKey(), $('message').value));
for (const [button, action] of [['pilot-start', 'start'], ['pilot-finish', 'finish']]) {
  $(button).addEventListener('click', async () => {
    if (posting || !current) return;
    posting = true; render(current);
    try {
      render(await api(`/api/sessions/${sessionId}/${action}`, { key: crypto.randomUUID() }));
      notice(action === 'finish'
        ? `Rozmowa zakończona. ${current.browserRun.exportSaved ? 'Wyniki zapisano na serwerze.' : 'Nie udało się zapisać wszystkich raportów.'} Dostępny jest również Eksport JSON.`
        : browserPilot?.interaction === 'fixed-replay' ? 'Rozpoczęto odtwarzanie scenariusza. Wpisz pierwszą historyczną wiadomość.' : 'Rozmowa rozpoczęta. Opisz swój problem.');
    }
    catch (e) { notice(`Nie potwierdzono operacji: ${e.message}. Nie wykonujemy automatycznego ponowienia.`); }
    finally { posting = false; render(current); }
  });
}
$('composer').addEventListener('submit', async event => {
  event.preventDefault(); if (posting || current?.busy || !sessionId || current?.continuation?.canSend === false || (current?.browserRun && current.browserRun.status !== 'active')) return;
  const body = pending() || { key: crypto.randomUUID(), text: $('message').value };
  if (!body.choice && !body.text?.trim()) return;
  await sendBody(body);
});
async function sendBody(body) {
  if (posting || current?.busy || !sessionId || (current?.browserRun && current.browserRun.status !== 'active')) return;
  if (!body.choice && current?.continuation?.canSend === false) return;
  localStorage.setItem(pendingKey(), JSON.stringify(body)); posting = true; render(current); notice('');
  try { render(await api(`/api/sessions/${sessionId}/${body.choice ? 'perspective-choices' : 'turns'}`, body)); await sessionList(); }
  catch (e) {
    if (['TURN_IN_PROGRESS', 'STALE_PERSPECTIVE_OFFER', 'INVALID_PERSPECTIVE_CHOICE'].includes(e.message)) { localStorage.removeItem(pendingKey()); notice('Inna tura jest w toku. Twoja wersja tekstu pozostaje w polu.'); }
    else if (['SCENARIO_MESSAGE_MISMATCH', 'CONTROL_ORDER_MISMATCH', 'RUN_NOT_STARTED', 'RUN_ENDED', 'SCENARIO_COMPLETE', 'PERSPECTIVE_DECISION_REQUIRED', 'BUDGET_LIMIT', 'LLM_CALL_LIMIT', 'TURN_LIMIT', 'CRITICAL_RUNTIME_STOP', 'E2E_UNRELIABLE_STOP', 'UNSETTLED_PREVIOUS_CALL', 'INVALID_PERSPECTIVE_STATE'].includes(e.message)) {
      localStorage.removeItem(pendingKey());
      notice(e.message === 'SCENARIO_MESSAGE_MISMATCH' ? 'Wiadomość nie odpowiada kolejnemu krokowi scenariusza Fixed Replay. Nie wykonano wywołania modelu.' : `${continuationLabels[e.message] || `Operacja zatrzymana: ${e.message}.`} Nie wykonano nowego wywołania modelu.`);
    }
    else notice(`Nie potwierdzono żądania: ${e.message}. Sprawdź status; zapis można ponowić tym samym kluczem.`);
  } finally { posting = false; if (current) render(current); }
}
async function diagnosticText() { return JSON.stringify(await api(`/api/sessions/${sessionId}/diagnostics`), null, 2); }
$('copy').addEventListener('click', async () => {
  try {
    const text = await diagnosticText();
    try { await navigator.clipboard.writeText(text); notice('Diagnostyka skopiowana do schowka.'); }
    catch { $('diagnostic-text').value = text; $('copy-fallback').showModal(); $('diagnostic-text').select(); }
  } catch (e) { notice(`Nie pobrano diagnostyki: ${e.message}`); }
});
$('export').addEventListener('click', async () => {
  try { const url = URL.createObjectURL(new Blob([await diagnosticText()], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = `phase2b-${sessionId}.json`; link.click(); URL.revokeObjectURL(url); }
  catch (e) { notice(`Eksport nie powiódł się: ${e.message}`); }
});
$('close-dialog').addEventListener('click', () => $('copy-fallback').close());
async function refresh() {
  if (refreshing || !sessionId || posting) return; refreshing = true;
  try { const id = sessionId, view = await api(`/api/sessions/${id}`); if (id === sessionId) render(view); }
  catch (e) { notice(`Brak odczytu: ${e.message}. Nie ponawiamy wywołań modelu.`); }
  finally { refreshing = false; }
}
try {
  const config = await api('/api/config');
  browserPilot = config.browserPilot ?? null;
  $('mode').textContent = config.mode === 'mock' ? 'DEMO · bez API' : 'LIVE · płatne wywołania';
  $('pilot-start').textContent = config.mode === 'mock' ? 'Rozpocznij DEMO' : 'Rozpocznij LIVE';
  $('memory-panel').open = matchMedia('(min-width: 901px)').matches;
  if (browserPilot) {
    sessionId = browserPilot.sessionId;
    await loadSession(sessionId); await sessionList();
    notice(`${browserPilot.interaction === 'fixed-replay' ? 'Fixed Replay: wiadomości i decyzje zgodne ze scenariuszem.' : 'Human Chat: swobodne wiadomości i wybory perspektywy.'} Rozpoczęcie samo nie wywołuje modelu; wywołania uruchamia Wyślij lub wybór perspektywy.`);
  } else {
    await sessionList();
    if (sessionId) { try { await loadSession(sessionId); } catch { sessionId = null; } }
    if (!sessionId) await newSession();
  }
  setInterval(refresh, 900);
} catch (e) { notice(`Nie uruchomiono interfejsu: ${e.message}`); $('send').disabled = true; }
