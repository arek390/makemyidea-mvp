import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { DiscoveryClient, screenModel, draftContext } from './public/ui-state.mjs';
import { renderScreen, renderThreads, threadSheet } from './public/ui.mjs';

// DOM doubles only; no browser engine, conversation runner, fetch or model calls.
globalThis.fetch = () => { throw new Error('NETWORK_FORBIDDEN_IN_UI_TESTS'); };
const html = await fs.readFile(new URL('./public/index.html', import.meta.url), 'utf8');
const copy = value => structuredClone(value);
function view({ active = true, count = 1, completed = false, finding = false, error = null, selection = false, stopped = null } = {}) {
  const items = [{ id: 'p1', name: 'Warunki występowania', purpose: 'Zbadać warunki.', status: active ? 'active' : 'available' },
    { id: 'p2', name: 'Oczekiwany wynik', purpose: 'Ustalić oczekiwania.', status: 'available' }];
  const cycles = active ? [{ id: 'c1', perspectiveId: 'p1', number: 1, status: stopped ? 'stopped' : completed ? 'completed' : 'open',
    endReason: stopped ?? (completed ? finding ? 'finding' : 'question_limit' : null),
    questionIds: Array.from({ length: count }, (_, i) => `q${i + 1}`),
    finding: finding ? { category: 'shouldBe', sourceMessageId: 'u1' } : null }] : [];
  if (completed) items[0].status = finding ? 'explored_with_finding' : 'explored_without_finding';
  if (stopped) items[0].status = 'available';
  const questions = cycles.flatMap(c => c.questionIds.map((id, i) => ({ id, cycleId: c.id, number: i + 1,
    answerState: completed ? 'answered' : 'pending', text: `Pytanie ${i + 1}?`, assistantMessageId: `a${i + 1}`, answerMessageIds: [] })));
  const d = { version: 'perspective-discovery-1', phase: stopped ? 'stopped' : completed ? 'awaiting_cycle_decision' : active ? 'exploring' : 'awaiting_selection',
    activeId: active ? 'p1' : null, currentCycleId: active ? 'c1' : null, items, cycles, questions, history: [], stop: stopped ? { reason: stopped } : null };
  const messages = [{ id: 'u1', role: 'user', text: 'Opis problemu.', seq: 1 }, { id: 'a1', role: 'assistant', text: 'Reakcja.\n\nDokładne pytanie?', seq: 2 }];
  const state = { id: 'session-1', messages, records: [], classifications: {}, phase2b: { config: { maxTurns: 12, limits: { totalUsd: 1.24, totalCalls: 26 } },
    discovery: d, turns: [{ id: 't1', key: 'fixture-key', messageId: 'u1', status: 'completed', error }], discoveryAdmissions: {} } };
  if (selection) { d.items = []; state.phase2b.discoveryAdmissions.t1 = { finalized: true, value: { question: { scope: 'selection' } } }; }
  return { session: state, discovery: d, activeMatrix: { asIs: [], notWorking: [], shouldBe: [] }, pending: [], busy: false,
    browserRun: { status: stopped ? 'ended' : 'active', endReason: stopped, exportSaved: false },
    continuation: { canSend: !stopped, reason: stopped, canControl: !stopped, controlReason: stopped },
    counters: { userTurns: 1, controlEvents: 0, llmCalls: 2 }, totals: { knownUsd: 0.001, reservedUnknownUsd: 0 }, observationFailures: [] };
}
class Storage {
  data = new Map(); getItem(key) { return this.data.get(key) ?? null; } setItem(key, value) { this.data.set(key, value); }
}
class Node {
  constructor(document, tag = 'div') { this.document = document; this.tagName = tag; this.children = []; this.events = {}; this.dataset = {};
    this.attributes = {}; this.value = ''; this.hidden = false; this.disabled = false; this.scrollTop = 0; this.scrollHeight = 100; this.clientHeight = 100; }
  set textContent(text) { this.text = String(text); this.children = []; }
  get textContent() { return (this.text ?? '') + this.children.map(c => c.textContent).join(''); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; this.text = ''; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, listener) { (this.events[name] ??= []).push(listener); }
  async fire(name, event = {}) { for (const fn of this.events[name] ?? []) await fn({ target: this, ...event }); }
  focus() { this.document.activeElement = this; } blur() { this.document.activeElement = null; }
  showModal() { this.open = true; } close() { this.open = false; for (const fn of this.events.close ?? []) fn(); }
  setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
  getBoundingClientRect() { return { left: 0, right: 390, top: 200, bottom: 800 }; }
}
function documentDouble() {
  const nodes = new Map(), doc = { activeElement: null, createElement(tag) { return new Node(doc, tag); }, getElementById(id) {
    assert(nodes.has(id), `Missing actual HTML element: ${id}`); return nodes.get(id);
  } };
  for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) nodes.set(id, new Node(doc));
  return doc;
}
function client(initial = view(), options = {}) {
  let n = 0; const calls = [], storage = options.storage ?? new Storage();
  const c = new DiscoveryClient({ sessionId: initial.session.id, storage, uuid: () => `request-${++n}`,
    api: options.api ?? (async (url, body) => { calls.push({ url, body }); return copy(initial); }) });
  c.apply(initial); return { c, calls, storage };
}
const caches = () => ({ messages: new Map(), threads: new Map() });

test('initial list remains unselected; selection clarification is not an exploration question', () => {
  const initial = screenModel(view({ active: false }));
  assert.equal(initial.perspective, null); assert.equal(initial.threads.length, 2); assert.match(initial.status, /Wybierz wątek/);
  const selection = screenModel(view({ active: false, selection: true }));
  assert.match(selection.status, /Doprecyzuj/); assert.equal(selection.progress, 'Wybór wątku'); assert.equal(selection.questions.length, 0);
});

for (const count of [1, 2, 3]) test(`question ${count}/3 uses persisted question count and exact canonical text`, () => {
  const { c } = client(view({ count })), doc = documentDouble();
  renderScreen(doc, c, caches(), () => {});
  assert.equal(doc.getElementById('progress').textContent, `Pytanie ${count}/3`);
  assert.match(doc.getElementById('messages').textContent, /Reakcja\.\n\nDokładne pytanie\?/);
  assert.equal(doc.getElementById('messages').textContent.split('Dokładne pytanie?').length - 1, 1);
  assert.equal(doc.getElementById('decisions').hidden, true);
  if (count === 3) assert.match(doc.getElementById('cycle-status').textContent, /czeka na Twoją odpowiedź/);
});

for (const finding of [false, true]) test(`completion ${finding ? 'with finding' : 'by third answer'} exposes both decisions without claiming resolution`, () => {
  const { c } = client(view({ count: 3, completed: true, finding })), doc = documentDouble();
  renderScreen(doc, c, caches(), () => {});
  assert.equal(doc.getElementById('decisions').hidden, false);
  assert.equal(doc.getElementById('continue').disabled, false); assert.equal(doc.getElementById('choose-new').disabled, false);
  if (finding) {
    assert.match(doc.getElementById('cycle-status').textContent, /Jak powinno być/);
    assert.match(doc.getElementById('finding-note').textContent, /nie niezależnie zweryfikowany fakt/);
  } else assert.match(doc.getElementById('cycle-status').textContent, /po odpowiedzi na trzecie/);
});

test('all four perspective statuses remain selectable; older nodes retain identity/order while new ones append', async () => {
  const doc = documentDouble(), list = doc.getElementById('thread-list'), cache = new Map(), chosen = [];
  const threads = Object.keys({ available: 1, active: 1, explored_with_finding: 1, explored_without_finding: 1 })
    .map((status, i) => ({ id: `p${i}`, name: `Cel ${i}`, purpose: 'Odrębny cel.', status }));
  renderThreads(doc, list, cache, { threads }, id => chosen.push(id), false);
  const first = list.children[0];
  for (const node of list.children) { assert.equal(node.disabled, false); await node.fire('click'); }
  assert.equal(chosen.length, 4);
  renderThreads(doc, list, cache, { threads: [{ ...threads[0], name: 'Nowa nazwa' }, { id: 'new', name: 'Nowy wątek', purpose: 'Inny cel.', status: 'available' }] }, () => {}, false);
  assert.equal(list.children.length, 5); assert.equal(list.children[0], first); assert.equal(first.children[0].textContent, 'Nowa nazwa');
  assert.equal(list.children.at(-1).dataset.perspectiveId, 'new');
});

test('opening, closing and reopening the native sheet preserves draft, selection and focus, without any request', () => {
  const doc = documentDouble(), field = doc.getElementById('message');
  field.value = 'Niewysłany szkic'; field.setSelectionRange(2, 7); field.focus();
  const panel = threadSheet(doc); panel.open(); panel.open();
  assert.equal(doc.getElementById('thread-sheet').open, true); assert.equal(doc.activeElement, doc.getElementById('sheet-title'));
  panel.close(); assert.equal(doc.activeElement, field); assert.equal(field.value, 'Niewysłany szkic');
  assert.deepEqual([field.selectionStart, field.selectionEnd], [2, 7]);
  panel.open(); panel.close(); assert.equal(field.value, 'Niewysłany szkic');
});

test('rephrasing pending question 3 keeps progress at 3/3, original history and the thread picker available', async () => {
  const initial = view({ count: 3 }), question = initial.discovery.questions[2];
  question.versions = [{ assistantMessageId: question.assistantMessageId, text: question.text }, { assistantMessageId: 'revision', text: 'Prościej?' }];
  initial.session.messages.push({ id: 'revision', role: 'assistant', text: 'Reakcja.\n\nProściej?', seq: 3 });
  const { c } = client(initial), doc = documentDouble(), chosen = [];
  renderScreen(doc, c, caches(), id => chosen.push(id));
  assert.equal(doc.getElementById('progress').textContent, 'Pytanie 3/3');
  assert.match(doc.getElementById('messages').textContent, /Prościej\?/);
  assert.equal(doc.getElementById('thread-list').children[1].disabled, false);
  await doc.getElementById('thread-list').children[1].fire('click'); assert.deepEqual(chosen, ['p2']);
  const panel = threadSheet(doc); panel.open(); panel.close();
  assert.equal(question.answerState, 'pending'); assert.equal(initial.discovery.questions.length, 3);
});

test('selection and continuation use the actual discovery-controls contract, with no user-message POST', async () => {
  const { c, calls } = client();
  await c.control('select_perspective', 'p2');
  assert.match(calls[0].url, /discovery-controls$/);
  assert.deepEqual(calls[0].body, { key: 'request-1', action: 'select_perspective', perspectiveId: 'p2' });
  assert.equal(Object.hasOwn(calls[0].body, 'text'), false);
  c.write('pending', null); await c.control('continue_cycle', 'p1');
  assert.equal(calls[1].body.action, 'continue_cycle');
});

test('refresh and reconstruction of a client only GET; pending choices are never sent automatically', async () => {
  const f = client(); f.c.setDraft('Zapisany szkic');
  f.c.write('pending', { endpoint: 'discovery-controls', body: { key: 'lost-key', action: 'select_perspective', perspectiveId: 'p2' } });
  const reopened = client(view(), { storage: f.storage }); await reopened.c.refresh(); await reopened.c.refresh();
  assert.equal(reopened.c.draft.text, 'Zapisany szkic'); assert(reopened.c.pending);
  assert(reopened.calls.every(call => call.body === undefined));
});

test('switching threads archives the previous draft, returning restores it and no draft is submitted automatically', async () => {
  const f = client(); f.c.setDraft('Szkic dla pierwszej perspektywy.');
  const other = view(); other.discovery.activeId = 'p2'; other.discovery.currentCycleId = 'c2';
  f.c.apply(other); assert.equal(f.c.draft.text, ''); f.c.setDraft('Szkic dla drugiej.');
  f.c.apply(view()); assert.equal(f.c.draft.text, 'Szkic dla pierwszej perspektywy.');
  assert.equal(f.c.drafts.p2.text, 'Szkic dla drugiej.'); assert.equal(f.calls.length, 0);
  f.c.restoreDraft('p2'); assert.equal(f.c.draft.text, 'Szkic dla drugiej.'); assert.equal(f.calls.length, 0);
});

test('same-perspective continuation preserves the unsent draft and labels its previous cycle origin', () => {
  const { c } = client(); c.setDraft('Niewysłana odpowiedź.');
  const next = view(); next.discovery.currentCycleId = 'c2'; next.discovery.cycles = [{ ...next.discovery.cycles[0], id: 'c2' }]; c.apply(next);
  const doc = documentDouble(); renderScreen(doc, c, caches(), () => {});
  assert.equal(doc.getElementById('message').value, 'Niewysłana odpowiedź.');
  assert.match(doc.getElementById('draft-note').textContent, /wcześniejszego cyklu/);
});

test('a lost acknowledgement retries the same key, coalesces repeated clicks and clears only the acknowledged draft', async () => {
  let release; const gate = new Promise(resolve => { release = resolve; }); let n = 0; const posts = [];
  const initial = view();
  const { c } = client(initial, { api: async (_url, body) => {
    posts.push(copy(body)); n++;
    if (n === 1) throw new Error('NETWORK_LOST');
    await gate; const accepted = view(); accepted.session.phase2b.turns.push({ id: 't2', key: body.key, messageId: 'u2', status: 'completed' }); return accepted;
  } });
  c.setDraft('Dokładny szkic.'); await assert.rejects(c.send(), /NETWORK_LOST/);
  assert.equal(c.draft.text, 'Dokładny szkic.'); const key = c.pending.body.key;
  const retry = c.retry(); assert.equal(await c.retry(), false); release(); await retry;
  assert.equal(posts.length, 2); assert(posts.every(p => p.key === key)); assert.equal(c.pending, null); assert.equal(c.draft.text, '');
});

test('GET can confirm the saved request without a second POST; unresolved storage receipt keeps its original key', async () => {
  const { c, calls } = client(); c.setDraft('Wysłany tekst.');
  c.write('pending', { endpoint: 'turns', body: { key: 'saved-key', text: 'Wysłany tekst.' }, draftSlot: 'p1' });
  const pending = view(); pending.session.phase2b.turns.push({ id: 't2', key: 'saved-key', text: 'Wysłany tekst.', messageId: 'u2', status: 'partial', error: 'STORAGE_OR_PROCESS_ERROR' });
  c.apply(pending); assert.equal(c.pending.body.key, 'saved-key');
  const done = copy(pending); done.session.phase2b.turns.at(-1).error = null; c.apply(done);
  assert.equal(c.pending, null); assert.equal(c.draft.text, ''); assert.equal(calls.length, 0);
  const fresh = client(pending); assert.equal(fresh.c.pending.body.key, 'saved-key'); assert.equal(fresh.calls.length, 0);
});

test('storage quota failures retain drafts in memory and surface the limitation', () => {
  const storage = { getItem() { return null; }, setItem() { throw new Error('QUOTA'); } };
  const { c } = client(view(), { storage }); c.setDraft('Nie zgub tego.');
  assert.equal(c.draft.text, 'Nie zgub tego.'); assert.match(c.storageWarning, /tylko w tej karcie/);
});

for (const reason of ['BUDGET_LIMIT', 'LLM_CALL_LIMIT', 'TURN_LIMIT']) test(`${reason} is labelled as an experiment limit and preserves pending questions`, () => {
  const initial = view({ stopped: reason, count: 2 }), { c } = client(initial), doc = documentDouble();
  renderScreen(doc, c, caches(), () => {});
  assert.match(doc.getElementById('cycle-status').textContent, /eksperyment/); assert.equal(doc.getElementById('send').disabled, true);
  assert.equal(doc.getElementById('decisions').hidden, true); assert.equal(screenModel(initial).threads[0].status, 'available');
  assert.equal(initial.discovery.questions[1].answerState, 'pending');
});

test('Mini API and schema errors remain visible without converting an open cycle to explored', () => {
  for (const error of ['API_ERROR', 'SCHEMA_REQUIRED']) {
    const initial = view({ error }), { c } = client(initial), doc = documentDouble();
    initial.session.phase2b.turns[0].facilitatorStatus = 'failed';
    renderScreen(doc, c, caches(), () => {});
    assert.match(doc.getElementById('failure').textContent, new RegExp(error));
    assert.equal(doc.getElementById('decisions').hidden, true); assert.equal(initial.discovery.questions[0].answerState, 'pending');
    assert.equal(screenModel(initial).threads[0].status, 'active');
  }
});

test('an unknown-cost reservation explains the financial block instead of inviting a new answer', () => {
  const initial = view({ error: 'API_ERROR' }); initial.continuation = { canSend: false, canControl: false, reason: 'UNSETTLED_PREVIOUS_CALL' };
  const { c } = client(initial), doc = documentDouble(); renderScreen(doc, c, caches(), () => {});
  assert.match(doc.getElementById('cycle-status').textContent, /Koszt poprzedniego wywołania nie został rozliczony/);
  assert.equal(doc.getElementById('send').disabled, true); assert.equal(initial.discovery.questions[0].answerState, 'pending');
});

test('safe text rendering treats user/model content as text and keyed history is stable across polling', () => {
  const initial = view(), { c } = client(initial), doc = documentDouble(), cache = caches();
  initial.session.messages[1].text = '<script>unsafe()</script>\nDokładny tekst';
  renderScreen(doc, c, cache, () => {}); const message = doc.getElementById('messages').children[1];
  renderScreen(doc, c, cache, () => {});
  assert.equal(doc.getElementById('messages').children.length, 2); assert.equal(doc.getElementById('messages').children[1], message);
  assert.match(message.textContent, /<script>/); assert.equal(message.children[1].tagName, 'p');
});

test('mobile structure exposes a native modal, viewport/safe-area support and local panel navigation', async () => {
  const css = await fs.readFile(new URL('./public/style.css', import.meta.url), 'utf8');
  const app = await fs.readFile(new URL('./public/app.js', import.meta.url), 'utf8');
  assert.match(html, /viewport-fit=cover/); assert.match(html, /<dialog id="thread-sheet" aria-labelledby=/);
  assert.match(css, /safe-area-inset-bottom/); assert.match(css, /min-height:44px/); assert.match(css, /100dvh/);
  assert.match(css, /overscroll-behavior:contain/); assert.match(app, /visualViewport/);
  assert.match(app, /\$\('choose-new'\)\.addEventListener\('click', openSheet\)/);
  assert.doesNotMatch(app, /innerHTML|\.start\(\).*\.send\(/);
  assert.equal(draftContext(view()).slot, 'p1');
});
