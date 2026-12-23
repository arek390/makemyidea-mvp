const $ = id => document.getElementById(id);
const storageKey = 'engine2-light-phase2a-session';
let sessionId = localStorage.getItem(storageKey), current = null, posting = false, refreshing = false;
const labels = { asIs: 'Jak jest?', notWorking: 'Co nie działa?', shouldBe: 'Jak powinno być?' };
const statusLabels = { saving: 'Zapisywanie wiadomości…', classifying: 'Klasyfikowanie pamięci…',
  facilitating: 'Facylitator przygotowuje odpowiedź…', completed: 'Odpowiedź zapisana', partial: 'Odpowiedź zapisana · pamięć partial',
  failed: 'Tura zakończona błędem', interrupted: 'Tura przerwana', not_started: 'Nie uruchomiono', skipped: 'Pominięto', processing: 'W toku' };
const notice = text => { $('notice').textContent = text; };
const pendingKey = () => `phase2a-pending:${sessionId}`;
const draftKey = () => `phase2a-draft:${sessionId}`;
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
  const state = view.session, turn = state.phase2a.turns.at(-1), remembered = pending();
  if (remembered && state.phase2a.turns.some(t => t.key === remembered.key)) {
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
  if (nearEnd || previousCount !== state.messages.length) history.scrollTop = history.scrollHeight;
  $('generation').textContent = posting ? 'Zapisuję…' : statusLabels[turn?.status] || 'Gotowy';
  $('send').disabled = posting || view.busy;
  $('send').textContent = pending() && !view.busy ? 'Ponów zapis' : 'Wyślij';
  $('message').disabled = posting || view.busy || Boolean(pending());
  $('new').disabled = posting || view.busy; $('sessions').disabled = posting || view.busy;
  $('failure').textContent = turn?.error ? `${turn.error}. Historia i przyjęta pamięć pozostają zapisane. Nie wykonano automatycznego ponowienia.`
    : turn?.classifierStatus === 'partial' ? 'Klasyfikacja partial. Sprawdź niepewności i diagnostykę; odpowiedź uwzględnia ograniczenia pamięci.' : '';
  $('statuses').textContent = `Klasyfikator: ${turn?.classifierStatus || 'not_started'} · Facylitator: ${turn?.facilitatorStatus || 'not_started'}`;
  $('freshness').textContent = `Pamięć: ${state.memoryDiagnostics.current ? 'przetworzona technicznie' : 'wymaga uwagi (partial, błąd lub nieprzetworzone wiadomości)'}. Kompletność semantyczna: niezweryfikowana.`;
  $('count').textContent = `${state.records.filter(r => r.status === 'active').length} aktywnych`;
  $('matrix').replaceChildren();
  for (const [key, label] of Object.entries(labels)) { const column = node('section', '', 'column'); column.append(node('h3', label));
    const list = document.createElement('div'); records(list, view.activeMatrix[key]); column.append(list); $('matrix').append(column); }
  records($('pending'), view.pending, 'Brak zapisanych niepewności.'); records($('tensions'), state.tensions, 'Brak zapisanych sprzeczności.');
  const t = view.totals;
  $('usage').textContent = `Zakończone z usage: ${t.knownUsd.toFixed(7)} USD · nierozliczone rezerwy: ${t.reservedUnknownUsd.toFixed(4)} USD · input ${t.inputTokens}, output ${t.outputTokens} (reasoning ${t.reasoningTokens}). Limit sesji: ${state.phase2a.config.limits.sessionUsd} USD.`;
  for (const role of ['classifier', 'facilitator']) $('usage').append(node('p', `${role}: ${state.phase2a.config.models[role]} · ${view.roleTotals[role].knownUsd.toFixed(7)} / ${state.phase2a.config.limits[`${role}Usd`]} USD na sesję.`));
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
$('composer').addEventListener('submit', async event => {
  event.preventDefault(); if (posting || current?.busy || !sessionId) return;
  const body = pending() || { key: crypto.randomUUID(), text: $('message').value };
  if (!body.text.trim()) return;
  localStorage.setItem(pendingKey(), JSON.stringify(body)); posting = true; render(current); notice('');
  try { render(await api(`/api/sessions/${sessionId}/turns`, body)); await sessionList(); }
  catch (e) {
    if (e.message === 'TURN_IN_PROGRESS') { localStorage.removeItem(pendingKey()); notice('Inna tura jest w toku. Twoja wersja tekstu pozostaje w polu.'); }
    else notice(`Nie potwierdzono żądania: ${e.message}. Sprawdź status; zapis można ponowić tym samym kluczem.`);
  } finally { posting = false; if (current) render(current); }
});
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
    const link = document.createElement('a'); link.href = url; link.download = `phase2a-${sessionId}.json`; link.click(); URL.revokeObjectURL(url); }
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
  $('mode').textContent = config.mode === 'mock' ? 'DEMO · bez API' : 'LIVE · płatne wywołania';
  $('memory-panel').open = matchMedia('(min-width: 901px)').matches;
  await sessionList();
  if (sessionId) { try { await loadSession(sessionId); } catch { sessionId = null; } }
  if (!sessionId) await newSession();
  setInterval(refresh, 900);
} catch (e) { notice(`Nie uruchomiono interfejsu: ${e.message}`); $('send').disabled = true; }
