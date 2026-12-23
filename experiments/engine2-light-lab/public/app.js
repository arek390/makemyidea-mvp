import { DiscoveryClient } from '/ui-state.mjs';
import { renderScreen, threadSheet } from '/ui.mjs';

const $ = id => document.getElementById(id);
const { open: openSheet, close: closeSheet } = threadSheet(document);
let client, refreshBusy = false, listed = false, lab, storage, creating = false, newKey = null;
const caches = { messages: new Map(), threads: new Map() };
async function api(url, body) {
  const response = await fetch(url, { method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), cache: 'no-store' });
  const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'HTTP_ERROR'); return result;
}
function notice(text) { $('notice').textContent = text; }
async function action(work) {
  notice('');
  try { await work(); }
  catch (e) { notice(`Nie potwierdzono operacji: ${e.message}. Nie ponawiamy jej automatycznie. Historia i szkic pozostają zachowane.`); }
}
function choose(id) { closeSheet(); return action(() => client.control('select_perspective', id)); }
function render() {
  const model = renderScreen(document, client, caches, choose); if (!model) return;
  const view = client.view;
  $('experiment-status').textContent = `Wiadomości ${view.counters.userTurns}/12 · sterowania ${view.counters.controlEvents} · wywołania ${view.counters.llmCalls}/26 · koszt rozmowy ${view.totals.knownUsd.toFixed(7)} USD · rezerwy ${view.totals.reservedUnknownUsd.toFixed(7)} USD · limity rozmowy: 1,24 USD (Luna 0,14; Mini 1,10)`;
  $('finish').textContent = client.view.browserRun.status === 'ended' && !client.view.browserRun.exportSaved ? 'Dokończ zapis wyników' : 'Zakończ rozmowę';
  if (client.view.lab) renderLab({ ...lab, budget: client.view.lab.budget });
  if (!listed && model.threads.length && !model.perspective && client.view.browserRun.status === 'active' && !client.view.busy) {
    listed = true; openSheet();
  }
}
function renderLab(value) {
  lab = value;
  const b = value.budget, session = client?.view;
  $('lab-cost').textContent = `Łącznie: ${b.knownUsd.toFixed(7)} USD · rezerwy: ${b.reservedUnknownUsd.toFixed(7)} USD · limit: ${b.limitUsd.toFixed(2)} USD`
    + (session ? ` · ta rozmowa: ${session.totals.knownUsd.toFixed(7)} USD + ${session.totals.reservedUnknownUsd.toFixed(7)} USD rezerw` : '')
    + (b.blocked ? ` · blokada: ${b.blocked}` : '');
  const v = value.versions;
  $('lab-versions').textContent = `gpt-6-luna · ${v.classifierPrompt} | gpt-5.4-mini · ${v.facilitatorPrompt} | ${v.schemaName}`;
  const selected = client?.sessionId ?? '';
  const signature = JSON.stringify(value.sessions.map(s => [s.id, s.title, s.run.status]));
  if (caches.sessionSignature !== signature) {
    $('sessions').replaceChildren(new Option('Wybierz rozmowę', ''));
    for (const session of value.sessions) $('sessions').append(new Option(`${session.title} · ${session.run.status}`, session.id));
    caches.sessionSignature = signature;
  }
  $('sessions').value = selected;
}
async function selectSession(id, view) {
  closeSheet(); listed = false;
  for (const node of caches.messages.values()) node.remove();
  $('thread-list').replaceChildren(); caches.messages.clear(); caches.threads.clear();
  caches.matrixSignature = null; caches.draftSignature = null;
  const next = new DiscoveryClient({ sessionId: id, api, storage, changed: () => { if (client === next) render(); } });
  client = next;
  if (view) client.apply(view); else await client.refresh();
  $('export').disabled = false;
  $('experiment').open = client.view.browserRun.status === 'awaiting_start' || matchMedia('(min-width:800px)').matches;
}
$('new-session').addEventListener('click', () => action(async () => {
  if (creating) return; creating = true; $('new-session').disabled = true;
  try {
    newKey ??= crypto.randomUUID();
    const view = await api('/api/sessions', { key: newKey }); newKey = null;
    renderLab(await api('/api/lab')); await selectSession(view.session.id, view);
  } finally { creating = false; $('new-session').disabled = false; }
}));
$('sessions').addEventListener('change', () => { if ($('sessions').value) action(() => selectSession($('sessions').value)); });
$('message').addEventListener('input', () => client?.setDraft($('message').value));
$('composer').addEventListener('submit', event => { event.preventDefault(); if (client) action(() => client.send()); });
$('continue').addEventListener('click', () => action(() => client.control('continue_cycle', client.view.discovery.activeId)));
// Panel navigation is local: no control request and no change to cycle/question state.
$('choose-new').addEventListener('click', openSheet);
$('start').addEventListener('click', () => action(() => client.start()));
$('finish').addEventListener('click', () => action(() => client.finish()));
$('retry').addEventListener('click', () => action(() => client.retry()));
$('restore-draft').addEventListener('click', () => client.restoreDraft($('drafts').value));
$('export').addEventListener('click', () => action(async () => {
  const report = await api(`/api/sessions/${client.sessionId}/diagnostics`);
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = `perspective-discovery-${client.sessionId}.json`;
  document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}));
function viewport() {
  document.documentElement.style.setProperty('--app-height', `${window.visualViewport?.height ?? window.innerHeight}px`);
}
window.visualViewport?.addEventListener('resize', viewport); window.addEventListener('resize', viewport); viewport();
async function refresh() {
  if (client?.posting || refreshBusy || document.hidden) return;
  refreshBusy = true;
  try { if (client) await client.refresh(); renderLab(await api('/api/lab')); }
  catch (e) { notice(`Nie odczytano stanu: ${e.message}. Odczyt nie uruchamia modeli.`); }
  finally { refreshBusy = false; }
}
try {
  const config = await api('/api/config');
  if (config.facilitatorContract !== 'perspective-discovery-facilitator-1') throw new Error('DISCOVERY_CONFIGURATION_REQUIRED');
  // Access can throw in restricted Safari contexts; the client keeps an explicit in-memory fallback.
  try { storage = window.localStorage; } catch { storage = { getItem() { throw new Error(); }, setItem() { throw new Error(); } }; }
  $('export').disabled = true;
  const state = await api('/api/lab'); renderLab(state);
  if (state.sessions.length) await selectSession(state.sessions[0].id);
  else { $('cycle-status').textContent = 'Kliknij „Nowa rozmowa”. Możesz zacząć od jednego słowa.'; $('finish').disabled = true; $('start').hidden = true; }
  setInterval(refresh, 1000); document.addEventListener('visibilitychange', refresh);
} catch (e) { notice(`Nie uruchomiono interfejsu: ${e.message}.`); $('send').disabled = true; }
