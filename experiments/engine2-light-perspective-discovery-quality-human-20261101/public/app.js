import { DiscoveryClient } from './ui-state.mjs';
import { renderScreen, threadSheet } from './ui.mjs';

const $ = id => document.getElementById(id);
const { open: openSheet, close: closeSheet } = threadSheet(document);
let client, refreshBusy = false, listed = false;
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
  if (!listed && model.threads.length && !model.perspective && client.view.browserRun.status === 'active' && !client.view.busy) {
    listed = true; openSheet();
  }
}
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
  if (!client || client.posting || refreshBusy || document.hidden) return;
  refreshBusy = true;
  try { await client.refresh(); }
  catch (e) { notice(`Nie odczytano stanu: ${e.message}. Odczyt nie uruchamia modeli.`); }
  finally { refreshBusy = false; }
}
try {
  const config = await api('/api/config');
  if (config.facilitatorContract !== 'perspective-discovery-facilitator-1' || !config.humanSession?.sessionId) throw new Error('DISCOVERY_CONFIGURATION_REQUIRED');
  // Access can throw in restricted Safari contexts; the client keeps an explicit in-memory fallback.
  let storage; try { storage = window.localStorage; } catch { storage = { getItem() { throw new Error(); }, setItem() { throw new Error(); } }; }
  client = new DiscoveryClient({ sessionId: config.humanSession.sessionId, api, storage, changed: render });
  await client.refresh();
  $('experiment').open = client.view.browserRun.status === 'awaiting_start' || matchMedia('(min-width:800px)').matches;
  setInterval(refresh, 1000); document.addEventListener('visibilitychange', refresh);
} catch (e) { notice(`Nie uruchomiono interfejsu: ${e.message}.`); $('send').disabled = true; }
