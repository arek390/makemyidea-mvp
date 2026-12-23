import { threadLabels, categoryLabels, screenModel } from './ui-state.mjs';
export function element(document, tag, text = '', className = '') {
  const node = document.createElement(tag); node.textContent = text; node.className = className; return node;
}
export function threadSheet(document) {
  const $ = id => document.getElementById(id), sheet = $('thread-sheet');
  let returnFocus = null, selection = null;
  const open = () => {
    if (sheet.open) return;
    returnFocus = document.activeElement;
    selection = returnFocus === $('message') ? [$('message').selectionStart, $('message').selectionEnd] : null;
    returnFocus?.blur(); sheet.showModal(); $('threads').setAttribute('aria-expanded', 'true');
    $('sheet-title').focus({ preventScroll: true });
  };
  const close = () => { if (sheet.open) sheet.close(); };
  sheet.addEventListener('close', () => {
    $('threads').setAttribute('aria-expanded', 'false'); returnFocus?.focus({ preventScroll: true });
    if (selection) $('message').setSelectionRange(...selection);
    returnFocus = null; selection = null;
  });
  sheet.addEventListener('click', event => {
    if (event.target !== sheet) return;
    const r = sheet.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) close();
  });
  $('threads').addEventListener('click', open); $('close-sheet').addEventListener('click', close);
  return { open, close };
}
// Keyed, append-only list: polling updates existing cards without losing focus or older entries.
export function renderThreads(document, list, cache, model, choose, locked) {
  for (const p of model.threads) {
    let card = cache.get(p.id);
    if (!card) {
      const button = element(document, 'button', '', 'thread'); button.type = 'button'; button.dataset.perspectiveId = p.id;
      const name = element(document, 'strong'), purpose = element(document, 'span', '', 'thread-purpose'), status = element(document, 'span', '', 'thread-status');
      button.append(name, purpose, status); card = { button, name, purpose, status }; cache.set(p.id, card); list.append(button);
      button.addEventListener('click', () => choose(p.id));
    }
    card.name.textContent = p.name; card.purpose.textContent = p.purpose;
    card.status.textContent = threadLabels[p.status]; card.button.dataset.status = p.status;
    card.button.setAttribute('aria-pressed', p.status === 'active' ? 'true' : 'false');
    card.button.disabled = locked; // Availability only; explored status never disables a card.
  }
}
export function renderMessages(document, list, cache, view) {
  const nearEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 100;
  let added = false;
  for (const m of view.session.messages) if (!cache.has(m.id)) {
    const item = element(document, 'article', '', `message ${m.role}`); item.dataset.messageId = m.id;
    item.append(element(document, 'span', m.role === 'user' ? 'Ty' : 'Mini', 'speaker'), element(document, 'p', m.text));
    list.append(item); cache.set(m.id, item); added = true;
  }
  if (added && nearEnd) list.scrollTop = list.scrollHeight;
}
export function renderMatrix(document, root, view) {
  root.replaceChildren();
  for (const [key, name] of Object.entries(categoryLabels)) {
    const column = element(document, 'section'); column.append(element(document, 'h3', name));
    for (const record of view.activeMatrix[key]) column.append(element(document, 'p', record.text, 'matrix-record'));
    root.append(column);
  }
}
export function renderScreen(document, client, caches, choose) {
  const view = client.view; if (!view) return;
  const $ = id => document.getElementById(id), model = screenModel(view);
  const locked = client.posting || Boolean(client.pending), run = view.browserRun;
  $('active-name').textContent = model.perspective?.name ?? 'Wybierz kierunek analizy';
  $('progress').textContent = model.progress; $('cycle-status').textContent = model.status;
  $('finding-note').textContent = model.findingNotice ?? '';
  $('decisions').hidden = !model.done;
  $('continue').disabled = locked || !model.canControl; $('choose-new').disabled = locked || !model.canControl;
  $('start').hidden = run.status !== 'awaiting_start'; $('start').disabled = client.posting || Boolean(client.pending);
  $('finish').disabled = locked || view.busy || (run.status === 'ended' && run.exportSaved);
  $('finish').textContent = run.status === 'ended' && !run.exportSaved ? 'Dokończ zapis wyników' : 'Zakończ eksperyment';
  $('send').disabled = locked || !model.canSend;
  $('message').readOnly = locked || !model.canSend;
  if ($('message').value !== client.draft.text) $('message').value = client.draft.text;
  const context = view.session.phase2b.discovery.currentCycleId;
  $('draft-note').textContent = client.draft.text && client.draft.cycleId !== context
    ? 'Zachowany szkic z wcześniejszego cyklu. Wyślij go tylko, jeśli odpowiada obecnemu pytaniu.' : 'Szkic jest zachowywany osobno dla każdego wątku.';
  $('retry').hidden = !client.pending; $('retry').disabled = client.posting || view.busy;
  $('failure').textContent = model.errors.length
    ? `Wystąpił błąd: ${model.errors.join(', ')}. Zapisane wiadomości i przyjęte ustalenia zachowano. Otwarte pytania nie zostały automatycznie rozstrzygnięte.` : '';
  $('storage-warning').textContent = client.storageWarning;
  $('empty').hidden = view.session.messages.length > 0;
  renderMessages(document, $('messages'), caches.messages, view);
  renderThreads(document, $('thread-list'), caches.threads, model, choose, locked || !model.canControl);
  $('thread-empty').hidden = model.threads.length > 0;
  const counters = view.counters, l = view.session.phase2b.config.limits;
  $('experiment-status').textContent = `Human LIVE · wiadomości ${counters.userTurns}/${view.session.phase2b.config.maxTurns} · sterowania ${counters.controlEvents} · wywołania ${counters.llmCalls}/${l.totalCalls} · koszt ${view.totals.knownUsd.toFixed(7)} USD · rezerwy ${view.totals.reservedUnknownUsd.toFixed(7)} USD · limit ${l.totalUsd.toFixed(2)} USD`;
  $('observation-warning').textContent = view.observationFailures?.length ? 'Część diagnostyki nie została zapisana. Szczegóły są w eksporcie.' : '';
  const signature = JSON.stringify([view.activeMatrix, view.pending, model.interruptions]);
  if (signature !== caches.matrixSignature) {
    renderMatrix(document, $('matrix'), view);
    $('uncertainties').textContent = view.pending.map(r => r.text).join('\n') || 'Brak zapisanych niepewności.';
    $('interruptions').textContent = model.interruptions.map(c => `Cykl ${c.number}: ${c.endReason}. Nieudzielone odpowiedzi pozostają otwarte.`).join('\n');
    caches.matrixSignature = signature;
  }
  const draftOptions = Object.entries(client.drafts).filter(([, d]) => d.text);
  const draftSignature = JSON.stringify(draftOptions.map(([key, d]) => [key, d.name]));
  if (caches.draftSignature !== draftSignature) {
    $('drafts').replaceChildren();
    for (const [key, draft] of draftOptions) { const option = element(document, 'option', draft.name); option.value = key; $('drafts').append(option); }
    caches.draftSignature = draftSignature;
  }
  $('restore-draft').disabled = !draftOptions.length || locked || !model.canSend;
  return model;
}
