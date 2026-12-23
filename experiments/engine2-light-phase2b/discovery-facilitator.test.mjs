import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { validate } from '../../src/engine2-light/contract.mjs';
import { emptyDiscovery, applyDiscoveryOperation } from './discovery.mjs';
import { DISCOVERY_FACILITATOR_CONTRACT as contract, DISCOVERY_FACILITATOR_PROMPT_VERSION,
  DISCOVERY_FACILITATOR_SCHEMA_VERSION, DISCOVERY_FACILITATOR_SCHEMA_NAME, discoveryFacilitatorSchema,
  discoveryFacilitatorInstructions, buildDiscoveryFacilitatorRequest, validateDiscoveryFacilitatorResponse } from './discovery-facilitator.mjs';
import { FACILITATOR_VERSION_V3, facilitatorInstructionsV3, buildFacilitatorRequest } from './facilitator.mjs';
import { emptyPerspectives, facilitatorSchemaV3 } from './perspectives.mjs';
import { configuration } from './config.mjs';
import { bodyFor } from './transport.mjs';
import { composeAssistantText } from './problems.mjs';

// Independent prepared responses and state snapshots only; no provider, engine process or conversation runner.
globalThis.fetch = () => { throw new Error('NETWORK_FORBIDDEN_IN_DISCOVERY_FACILITATOR_TESTS'); };
const examples = JSON.parse(await fs.readFile(new URL('./fixtures/discovery-facilitator-responses.json', import.meta.url)));
const copy = value => structuredClone(value);
const response = (fields = {}) => ({ reply: 'Krótka reakcja.', perspectiveChanges: [], answeredQuestionId: null,
  userDirection: null, question: null, ...fields });
function fixture({ catalog = true, selected = false, questionCount = 0, userText = 'Zapisana odpowiedź użytkownika.' } = {}) {
  const state = { messages: [{ id: 'u1', role: 'user', text: 'Opis problemu i oczekiwanego rezultatu.', seq: 1 }],
    records: [{ id: 'r1', category: 'notWorking', status: 'active', text: 'Zaobserwowany problem.', context: 'Opis użytkownika.' },
      { id: 'old', category: 'asIs', status: 'superseded', text: 'Starsza wersja.', context: '' }], tensions: [],
    phase2b: { discovery: emptyDiscovery(), problems: { items: [], admissions: {} } } };
  let n = 0;
  const save = (role, text, id) => { const m = { id: id ?? `message-${state.messages.length + 1}`, role, text, seq: state.messages.length + 1 }; state.messages.push(m); return m; };
  const apply = (type, data, generatedId) => {
    const out = applyDiscoveryOperation(state.phase2b.discovery, { key: `operation-${++n}`, type, ...data },
      { messages: state.messages, at: '2026-10-30T21:00:00.000Z', id: () => generatedId ?? `generated-${n}` });
    state.phase2b.discovery = out.memory; return out.result;
  };
  if (catalog) for (const [i, p] of examples.initialization.perspectiveChanges.slice(0, 2).entries()) {
    const { op, rationale, ...data } = p; apply('add_perspective', data, `p${i + 1}`);
  }
  if (selected) {
    apply('start_cycle', { perspectiveId: 'p1' }, 'c1');
    for (let i = 1; i <= questionCount; i++) {
      const text = `Zapisane pytanie ${i}?`, assistant = save('assistant', `Reakcja.\n\n${text}`, `a${i}`);
      apply('record_question', { cycleId: 'c1', assistantMessageId: assistant.id, text }, `q${i}`);
    }
  }
  const current = save('user', userText, 'u2');
  if (selected) apply('record_user_message', { cycleId: 'c1', messageId: current.id });
  const event = { kind: 'user_message', messageId: current.id };
  return { state, event, apply, save };
}
const request = f => buildDiscoveryFacilitatorRequest({ contract, state: f.state, event: f.event });
const errors = (f, value) => validateDiscoveryFacilitatorResponse({ contract, state: f.state, event: f.event, value });
const control = (f, kind = 'select_perspective') => ({ ...f, event: { kind, perspectiveId: 'p1' } });
const direction = (action, quote, perspectiveId = null, newPerspectiveIndex = null) => ({ action, perspectiveId, newPerspectiveIndex, userDirectionQuote: quote });

// Authored mentoring examples verify instructions/context/schema only, not semantic model quality.
function mentorFixture(kind, userText, questionCount = 0) {
  const f = fixture({ selected: true, questionCount, userText });
  const organizational = kind === 'organization';
  f.state.messages[0].text = organizational
    ? 'Uzgodniliśmy dobrowolny limit przenoszenia 5 dni urlopu. Pracownik chce przenieść 7. Nie możemy wymusić tej zasady. Chcę zachować sens porozumienia i ustalić sposób działania na przyszłość.'
    : 'Przy nominalnym momencie czujnik naprzeciw śruby V-Clampa wskazuje zero. Nie znam przyczyny. Chcę wiarygodnie zweryfikować pomiar rozkładu siły osiowej.';
  f.state.records = [{ id: 'known-goal', category: 'shouldBe', status: 'active', sourceMessageId: 'u1',
    text: organizational ? 'Zachować sens dobrowolnego porozumienia i sposób reagowania na przyszłe odstępstwa.' : 'Uzyskać wiarygodną interpretację pomiaru siły osiowej.', context: 'Cel podany przez użytkownika.' },
  { id: 'known-condition', category: 'asIs', status: 'active', sourceMessageId: 'u1',
    text: organizational ? 'Według użytkownika limit jest dobrowolny i nie może być wymuszony.' : 'Zerowe wskazanie jest obserwacją; przyczyna pozostaje nieustalona.', context: 'Informacja użytkownika, nie ustalona diagnoza ani interpretacja prawa.' }];
  f.apply('update_perspective', { perspectiveId: 'p1', name: organizational ? 'Reagowanie na odstępstwa' : 'Weryfikacja pomiaru',
    purpose: organizational ? 'Porównać dobrowolne sposoby postępowania wobec odstępstw.' : 'Ustalić, jak zweryfikować wiarygodność pomiaru bez zakładania przyczyny.', sourceMessageIds: ['u1'] });
  return f;
}
const mentorOptions = {
  organization: 'Przy dobrowolności opisanej przez Ciebie widzę trzy podejścia: indywidualną rozmowę o powodzie odstępstwa; przejrzyste uzgodnienie obsługi wyjątków; ponowne uzgodnienie zasady z zespołem. Pierwsze dotyczy obecnego przypadku, pozostałe przyszłych sytuacji. Zaczęcie od rozmowy może pomóc poznać powód bez przesądzania reguły dla wszystkich.',
  technical: 'Możemy porównać trzy kierunki: kontrolowaną próbę po zmianie orientacji, która sprawdzi zależność wskazań od położenia; niezależny pomiar porównawczy, o ile jest dostępny, który pomoże ocenić wiarygodność; rozważenie zmiany konstrukcji stanowiska, jeśli dalsze dane potwierdzą jego wpływ. To możliwości weryfikacji, nie dowód uszkodzenia czujnika ani ustalonej przyczyny.',
};

test('the finding message retains its pending question even though Mini sees cycle_closed', () => {
  const f = fixture({ selected: true, questionCount: 1, userText: 'Preferuję rozmowę 1:1.' });
  f.apply('record_admission', { cycleId: 'c1', sourceMessageId: 'u2', kind: 'add', category: 'shouldBe', accepted: true });
  const before = copy(f.state), input = JSON.parse(request(f).messages[1].content);
  assert.equal(input.mode, 'cycle_closed'); assert.equal(input.currentCycle.endReason, 'finding');
  assert.deepEqual(input.pendingQuestion, { id: 'q1', number: 1, text: 'Zapisane pytanie 1?', assistantMessageId: 'a1' });
  assert.deepEqual(errors(f, response({ answeredQuestionId: 'q1' })), []);
  assert.deepEqual(errors(f, response()), []); // Model may still decide that the message is not an answer.
  assert(errors(f, response({ answeredQuestionId: 'q1', question: copy(examples.selection.question) })).some(e => e.code === 'DISCOVERY_EXPLORATION_NOT_ACTIVE'));
  assert.deepEqual(f.state, before);
});

test('finding context keeps the latest rephrasing under the same logical question ID', () => {
  const f = fixture({ selected: true, questionCount: 1 });
  f.save('assistant', 'Jaśniejsze pytanie?', 'a-revision');
  f.apply('revise_question', { cycleId: 'c1', questionId: 'q1', assistantMessageId: 'a-revision', text: 'Jaśniejsze pytanie?' });
  f.save('user', 'Odpowiadam na przeformułowane pytanie.', 'u3'); f.event = { kind: 'user_message', messageId: 'u3' };
  f.apply('record_user_message', { cycleId: 'c1', messageId: 'u3' });
  f.apply('record_admission', { cycleId: 'c1', sourceMessageId: 'u3', kind: 'add', category: 'shouldBe', accepted: true });
  const input = JSON.parse(request(f).messages[1].content);
  assert.deepEqual(input.pendingQuestion, { id: 'q1', number: 1, text: 'Jaśniejsze pytanie?', assistantMessageId: 'a-revision' });
  assert.deepEqual(errors(f, response({ answeredQuestionId: 'q1' })), []);
  assert.equal(f.state.phase2b.discovery.cycles[0].questionIds.length, 1);
});

test('a later message outside the finding cycle cannot inherit its pending-question context or answer it', () => {
  const f = fixture({ selected: true, questionCount: 1 });
  f.apply('record_admission', { cycleId: 'c1', sourceMessageId: 'u2', kind: 'add', category: 'shouldBe', accepted: true });
  f.save('user', 'Późniejsza wiadomość poza zakończonym cyklem.', 'u3'); f.event = { kind: 'user_message', messageId: 'u3' };
  assert.equal(JSON.parse(request(f).messages[1].content).pendingQuestion, null);
  assert(errors(f, response({ answeredQuestionId: 'q1' })).some(e => e.code === 'DISCOVERY_INVALID_ANSWERED_QUESTION'));
  f.apply('start_cycle', { perspectiveId: 'p2' }, 'c2');
  const input = JSON.parse(request({ ...f, event: { kind: 'select_perspective', perspectiveId: 'p2' } }).messages[1].content);
  assert.equal(input.pendingQuestion, null);
});

test('Mentor v7 instructions balance proposals and necessary questions without fixed stages, option quotas or inferred consent', () => {
  assert.equal(DISCOVERY_FACILITATOR_PROMPT_VERSION, 'engine2-light-facilitator-prompt-discovery-7');
  const text = discoveryFacilitatorInstructions;
  for (const rule of [
    /Użytkownik nie musi sam wymyślać możliwych rozwiązań/,
    /pytaj, gdy brakuje informacji istotnie wpływającej na rozwiązanie/,
    /rekomenduj najbardziej obiecujący kierunek z krótkim uzasadnieniem/,
    /Gdy cel i kryterium sukcesu są już wystarczająco jasne.*preferuj propozycje/,
    /czy odpowiedź zmieni dostępne opcje, wybór działania lub sposób jego wykonania/,
    /nie wymuszaj ich liczby, jedna dobra propozycja również wystarcza/,
    /Nie ma sztywnej sekwencji.*ani liczbowych progów gotowości/,
    /Sugestia Mini nie jest decyzją użytkownika, potwierdzonym faktem ani uzgodnionym wymaganiem/,
    /Nie twórz automatycznie perspektywy dla każdej alternatywy/,
    /Nie uznawaj własnej rekomendacji za userDirection/,
    /Nie wracaj bez wyraźnego powodu do porównywania odrzuconych opcji/i,
    /Nie ukrywaj w reply dodatkowych pytań/,
    /Nie wymuszaj pytania, gdy kontrakt pozwala na null/,
    /Generowanie Action Planu pozostaje osobnym etapem/,
    /Jeżeli użytkownik ujawnia, że nie zna możliwego rozwiązania, opcji lub postaci kompromisu/,
    /nie kończ samym podsumowaniem problemu, preferencji/,
    /tury zakończonej przez finding.*propozycjami w reply, zachowując question:null/,
    /finding nie jest powodem do pominięcia answeredQuestionId/,
  ]) assert.match(text, rule);
  assert.doesNotMatch(text, /nie generuj instrukcji wykonawczych/i);
  // v5 distinctions and epistemic safeguards remain in the instruction.
  for (const rule of [/stan docelowy/, /kryterium sukcesu/, /granice akceptacji/, /terminy i dostępny czas/,
    /rezultat końcowy od natychmiastowego/, /nie wymuszaj odpowiedzi i nie wymyślaj wartości/,
    /Hipotezy przedstawiaj jako hipotezy/, /interpretacji, w tym prawnych/]) assert.match(text, rule);
});

test('a prepared compromise reply gives concrete possibilities after a finding without a new question or user decision', () => {
  const f = mentorFixture('organization', '1 najlepsze, drugie niechętnie, 3 - nie wiem jak mógłby wyglądać', 1);
  f.apply('record_admission', { cycleId: 'c1', sourceMessageId: 'u2', kind: 'add', category: 'shouldBe', accepted: true });
  const value = response({ answeredQuestionId: 'q1', reply: 'Kompromis może polegać na wspólnym znalezieniu terminów urlopu, które ograniczą przenoszenie dni przy zachowaniu ciągłości pracy. Inna możliwość to indywidualne rozpatrywanie uzasadnionych przeszkód przy utrzymaniu ogólnej zasady. Pierwsza wymaga dostępnych terminów; druga potrzebuje przejrzystego uzasadnienia, aby nie wywołać poczucia nierównego traktowania.' });
  assert.equal(JSON.parse(request(f).messages[1].content).mode, 'cycle_closed');
  assert.deepEqual(errors(f, value), []);
  assert.equal(value.question, null); assert.equal(value.userDirection, null); assert.deepEqual(value.perspectiveChanges, []);
  assert.equal(composeAssistantText(value.reply, null), value.reply);
  assert.equal(f.state.phase2b.discovery.cycles[0].endReason, 'finding');
});

test('organizational mentoring fixture carries known goal and three concrete options in reply with one choice question', () => {
  const f = mentorFixture('organization', 'Cel pozostaje taki sam; potrzebuję pomocy w wyborze sposobu postępowania.');
  const before = copy(f.state), r = request(f), input = JSON.parse(r.messages[1].content);
  assert(input.activeMatrix.shouldBe.some(x => x.id === 'known-goal'));
  assert.equal(input.activePerspective.purpose, f.state.phase2b.discovery.items[0].purpose);
  assert.equal(input.history[0].text, f.state.messages[0].text);
  const value = response({ reply: mentorOptions.organization, question: { scope: 'exploration', rephraseOf: null,
    text: 'Który kierunek chcesz rozwinąć najpierw?', purpose: 'Wybrać podejście.', expectedImpact: 'Skupić dalszą rozmowę na wybranej możliwości.' } });
  assert.deepEqual(errors(f, value), []);
  assert.deepEqual(value.perspectiveChanges, []); assert.equal(value.userDirection, null);
  assert.deepEqual(f.state, before); // Suggestions cannot create user decisions or matrix records.
  assert.equal(composeAssistantText(value.reply, value.question).split(value.question.text).length, 2);
  assert.throws(() => bodyFor({ ...r, version: 'engine2-light-facilitator-prompt-discovery-6' }, 'facilitator',
    configuration({ LIGHT_FACILITATOR_CONTRACT: contract })), /CONTRACT_MISMATCH/);
});

test('one practical proposal may use question:null without reasking an already supplied goal or resolving a pending question', () => {
  const f = mentorFixture('organization', 'To nadal mój cel.', 1), before = copy(f.state);
  const value = response({ reply: 'Najbardziej obiecujące na początek jest indywidualne poznanie powodu odstępstwa. Pozwala szukać dobrowolnego porozumienia w obecnym przypadku bez przesądzania zasad dla całego zespołu.' });
  assert.deepEqual(errors(f, value), []); assert.equal(value.question, null);
  assert.equal(value.answeredQuestionId, null); assert.equal(value.userDirection, null);
  assert.equal(composeAssistantText(value.reply, null), value.reply);
  assert.deepEqual(f.state, before); assert.equal(f.state.phase2b.discovery.questions[0].answerState, 'pending');
});

test('technical mentoring fixture can compare diagnostic and conditional design options without asserting a cause', () => {
  const f = mentorFixture('technical', 'Nie znam przyczyny zerowego wskazania, ale cel weryfikacji pomiaru jest jasny.');
  const before = copy(f.state), value = response({ reply: mentorOptions.technical });
  assert.deepEqual(errors(f, value), []); assert.equal(value.question, null);
  assert.equal(value.userDirection, null); assert.deepEqual(value.perspectiveChanges, []);
  const input = JSON.parse(request(f).messages[1].content);
  assert(input.activeMatrix.asIs.some(x => x.text.includes('przyczyna pozostaje nieustalona')));
  assert.deepEqual(f.state, before);
});

test('a critical missing technical capability can still be asked as the only question alongside mentoring', () => {
  const f = mentorFixture('technical', 'Nie podałem jeszcze dostępnego wyposażenia porównawczego.');
  const value = response({ reply: mentorOptions.technical, question: { scope: 'exploration', rephraseOf: null,
    text: 'Czy dysponujesz niezależnym pomiarem porównawczym?', purpose: 'Ustalić dostępność jednej z metod.', expectedImpact: 'Wybrać wykonalny sposób weryfikacji.' } });
  assert.deepEqual(errors(f, value), []);
  assert(errors(f, { ...value, question: [value.question, value.question] }).length);
  assert(errors(f, { ...value, questions: [value.question] }).length);
  assert.equal(composeAssistantText(value.reply, value.question), `${value.reply}\n\n${value.question.text}`);
});

test('select and continue still require a new exploration question even when reply already contains practical options', () => {
  const selected = control(mentorFixture('technical', 'Opis dostępnych informacji.'));
  const continued = mentorFixture('technical', 'Zapisana odpowiedź.', 1);
  continued.apply('record_admission', { cycleId: 'c1', sourceMessageId: 'u2', kind: 'add', category: 'shouldBe', accepted: true });
  continued.apply('start_cycle', { perspectiveId: 'p1' }, 'c2');
  for (const f of [selected, control(continued, 'continue_cycle')]) {
    const value = response({ reply: mentorOptions.technical, question: copy(examples.selection.question) });
    assert.deepEqual(errors(f, value), []);
    assert(errors(f, { ...value, question: null }).length);
    assert.doesNotThrow(() => bodyFor(request(f), 'facilitator', configuration({ LIGHT_FACILITATOR_CONTRACT: contract })));
    const input = JSON.parse(request(f).messages[1].content);
    assert.equal(input.control.hasNewUserMessage, false); assert.equal(input.currentMessageId, null);
    assert.equal(value.answeredQuestionId, null); assert.equal(value.userDirection, null);
  }
});

test('finding and question_limit closures admit mentoring in reply but still forbid more questions in the closed cycle', () => {
  for (const endReason of ['finding', 'question_limit']) {
    const f = mentorFixture('technical', 'Zapisana odpowiedź użytkownika.', endReason === 'finding' ? 1 : 3);
    if (endReason === 'finding') f.apply('record_admission', { cycleId: 'c1', sourceMessageId: 'u2', kind: 'add', category: 'shouldBe', accepted: true });
    else f.apply('record_answer', { cycleId: 'c1', questionId: 'q3', messageId: 'u2' });
    const before = copy(f.state), value = response({ reply: mentorOptions.technical });
    assert.equal(f.state.phase2b.discovery.cycles[0].endReason, endReason);
    assert.deepEqual(errors(f, value), []);
    assert(errors(f, { ...value, question: copy(examples.selection.question) }).some(e => e.code === 'DISCOVERY_EXPLORATION_NOT_ACTIVE'));
    assert.deepEqual(f.state, before);
  }
});

test('an explicit solution choice stays in history for focused mentoring without inventing a new perspective or implied confirmation', () => {
  const f = mentorFixture('organization', 'Wybieram indywidualną rozmowę.'), before = copy(f.state);
  const value = response({ reply: 'Skupmy się na wybranej rozmowie; nie znamy jeszcze powodu odstępstwa.',
    question: { scope: 'exploration', rephraseOf: null, text: 'Czy pracownik podał już powód przeniesienia większej liczby dni?',
      purpose: 'Poznać informacje potrzebne w wybranym podejściu.', expectedImpact: 'Dopasować rozmowę do rzeczywistej trudności.' } });
  assert.deepEqual(errors(f, value), []); assert.equal(value.userDirection, null);
  assert.deepEqual(value.perspectiveChanges, []);
  assert.equal(JSON.parse(request(f).messages[1].content).history.at(-1).text, 'Wybieram indywidualną rozmowę.');
  const fabricated = response({ userDirection: direction('continue_cycle', 'Wybieram inną opcję.', 'p1') });
  assert(errors(f, fabricated).some(e => e.code === 'DISCOVERY_INVALID_DIRECTION_QUOTE'));
  assert.deepEqual(f.state, before);
});

test('a pending third question can be rephrased while a fourth new question remains forbidden', () => {
  const f = fixture({ selected: true, questionCount: 3, userText: 'Sformułuj to inaczej.' });
  const value = response({ question: { ...examples.selection.question, rephraseOf: 'q3' } });
  assert.deepEqual(errors(f, value), []);
  assert(errors(f, { ...value, question: { ...value.question, rephraseOf: null } }).some(e => e.code === 'DISCOVERY_RESPONSE_QUESTION_LIMIT'));
  assert(errors(f, { ...value, answeredQuestionId: 'q3' }).some(e => e.code === 'DISCOVERY_REPHRASE_ANSWER_CONFLICT'));
  assert(errors(f, { ...value, answeredQuestionId: 'q3', question: { ...value.question, rephraseOf: 'q2' } }).some(e => e.code === 'DISCOVERY_REPHRASE_AFTER_COMPLETION'));
  assert(errors(f, { ...value, question: { ...value.question, rephraseOf: 'missing' } }).some(e => e.code === 'DISCOVERY_INVALID_REPHRASE_TARGET'));
  assert.equal(f.state.phase2b.discovery.questions[2].answerState, 'pending');
});

test('revision references reject answered questions, another cycle and a simultaneous direction change', () => {
  const f = fixture({ selected: true, questionCount: 3, userText: 'Wybieram inny cel.' });
  f.apply('record_answer', { cycleId: 'c1', questionId: 'q1', messageId: 'u2' });
  assert(errors(f, response({ question: { ...examples.selection.question, rephraseOf: 'q1' } })).some(e => e.code === 'DISCOVERY_INVALID_REPHRASE_TARGET'));
  const value = response({ question: { ...examples.selection.question, rephraseOf: 'q3' }, userDirection: direction('select_perspective', 'Wybieram inny cel.', 'p2') });
  assert(errors(f, value).some(e => e.code === 'DISCOVERY_REPHRASE_AFTER_DIRECTION'));
  f.apply('start_cycle', { perspectiveId: 'p2' }, 'c2');
  assert(errors(f, response({ question: { ...examples.selection.question, rephraseOf: 'q3' } })).some(e => e.code === 'DISCOVERY_INVALID_REPHRASE_TARGET'));
});

test('selection/control require rephraseOf:null and leaving a topic remains possible at question 3 pending', () => {
  const f = fixture({ selected: true, questionCount: 3, userText: 'Nie drążmy tego tematu.' });
  assert.deepEqual(errors(f, response({ userDirection: direction('choose_perspective', 'Nie drążmy tego tematu.'),
    question: { ...examples.selection.question, scope: 'selection' } })), []);
  assert(errors(f, response({ userDirection: direction('choose_perspective', 'Nie drążmy tego tematu.'),
    question: { ...examples.selection.question, scope: 'selection', rephraseOf: 'q3' } })).length);
  const c = control(fixture({ selected: true }));
  assert(errors(c, { ...examples.selection, question: { ...examples.selection.question, rephraseOf: 'q3' } }).length);
});

test('focused context tracks the latest wording, retains original references and keeps initial facts accessible', () => {
  const f = fixture({ selected: true, questionCount: 3 });
  const message = f.save('assistant', 'Reakcja.\n\nProstsze pytanie?', 'revision-message');
  f.apply('revise_question', { cycleId: 'c1', questionId: 'q3', assistantMessageId: message.id, text: 'Prostsze pytanie?' });
  assert(errors(f, response({ answeredQuestionId: 'q3' })).some(e => e.code === 'DISCOVERY_INVALID_ANSWERED_QUESTION'));
  const user = f.save('user', 'Późniejsza odpowiedź.', 'u3'); f.event = { kind: 'user_message', messageId: user.id };
  const input = JSON.parse(request(f).messages[1].content);
  assert.deepEqual(input.pendingQuestion, { id: 'q3', number: 3, text: 'Prostsze pytanie?', assistantMessageId: 'revision-message' });
  assert.deepEqual(input.questionHistory[2].versionMessageIds, ['a3', 'revision-message']);
  assert.equal(input.initialDescriptionMessageId, 'u1'); assert.equal(input.history[0].text, f.state.messages[0].text);
  assert.deepEqual(input.activeMatrix.notWorking, [f.state.records[0]]);
  assert.deepEqual(errors(f, response({ answeredQuestionId: 'q3' })), []);
});

test('Discovery has separate versioned prompt/schema and requires explicit contract dispatch', () => {
  const f = fixture({ catalog: false });
  const r = request(f);
  assert.equal(r.version, DISCOVERY_FACILITATOR_PROMPT_VERSION);
  assert.equal(r.schemaVersion, DISCOVERY_FACILITATOR_SCHEMA_VERSION);
  assert.equal(r.response_format.json_schema.name, DISCOVERY_FACILITATOR_SCHEMA_NAME);
  assert.equal(r.messages[0].content, discoveryFacilitatorInstructions);
  for (const unsupported of [undefined, 'v2', 'v3', FACILITATOR_VERSION_V3]) {
    assert.throws(() => buildDiscoveryFacilitatorRequest({ contract: unsupported, state: f.state, event: f.event }), /CONTRACT_MISMATCH/);
    assert.throws(() => validateDiscoveryFacilitatorResponse({ contract: unsupported, state: f.state, event: f.event, value: response() }), /CONTRACT_MISMATCH/);
  }
});

test('the first prepared response can propose many perspectives without selecting or mutating memory', () => {
  const f = fixture({ catalog: false }), before = copy(f.state);
  assert.deepEqual(errors(f, examples.initialization), []);
  assert.equal(examples.initialization.perspectiveChanges.length, 6);
  const input = JSON.parse(request(f).messages[1].content);
  assert.equal(input.mode, 'initialize'); assert.equal(input.activePerspective, null);
  assert.deepEqual(f.state, before);
  assert.equal(f.state.phase2b.discovery.items.length, 0);
});

test('initialize schema excludes every update, including a mixed list of valid adds and an invented ID', () => {
  const f = fixture({ catalog: false }), before = copy(f.state), schema = request(f).response_format.json_schema.schema;
  assert.deepEqual(schema.properties.perspectiveChanges.items.properties.op.enum, ['add']);
  const proposal = copy(examples.initialization.perspectiveChanges[0]);
  const update = { ...proposal, op: 'update', perspectiveId: 'pending' };
  for (const perspectiveChanges of [[update], [proposal, copy(proposal), copy(proposal), update]]) {
    const value = response({ perspectiveChanges });
    assert(validate(value, schema).length); // Rejected by the model-facing schema, before ID admission.
    assert(errors(f, value).length);
    assert.equal(value.perspectiveChanges.at(-1).op, 'update'); // No automatic update → add repair.
  }
  assert.deepEqual(f.state, before);
});

test('transport requires the initialize add-only schema and rejects the general add/update schema there', () => {
  const f = fixture({ catalog: false }), cfg = configuration({ LIGHT_FACILITATOR_CONTRACT: contract }), r = request(f);
  assert.doesNotThrow(() => bodyFor(r, 'facilitator', cfg));
  const widened = copy(r); widened.response_format.json_schema.schema = copy(discoveryFacilitatorSchema);
  assert.throws(() => bodyFor(widened, 'facilitator', cfg), /CONTRACT_MISMATCH/);
});

test('all modes with an existing catalog retain add/update and backend validation of real perspective IDs', () => {
  const selected = fixture({ selected: true, questionCount: 1 }), closed = fixture({ selected: true, questionCount: 1 });
  closed.apply('record_admission', { cycleId: 'c1', sourceMessageId: 'u2', kind: 'add', category: 'shouldBe', accepted: true });
  const continued = fixture({ selected: true, questionCount: 1 });
  continued.apply('record_admission', { cycleId: 'c1', sourceMessageId: 'u2', kind: 'add', category: 'shouldBe', accepted: true });
  continued.apply('start_cycle', { perspectiveId: 'p1' }, 'c2');
  const modes = [fixture(), selected, control(fixture({ selected: true })), control(continued, 'continue_cycle'), closed];
  for (const f of modes) {
    const r = request(f), schema = r.response_format.json_schema.schema;
    assert.deepEqual(schema.properties.perspectiveChanges.items.anyOf.map(s => s.properties.op.enum[0]), ['add', 'update']);
    assert.doesNotThrow(() => bodyFor(r, 'facilitator', configuration({ LIGHT_FACILITATOR_CONTRACT: contract })));
    const update = { ...copy(examples.initialization.perspectiveChanges[0]), op: 'update', perspectiveId: 'p1' };
    const value = response({ perspectiveChanges: [update], ...(f.event.kind !== 'user_message' ? { question: copy(examples.selection.question) } : {}) });
    assert.deepEqual(errors(f, value), []);
    update.perspectiveId = 'missing';
    assert(errors(f, value).some(e => e.code === 'DISCOVERY_UNKNOWN_RESPONSE_PERSPECTIVE'));
  }
});

test('there is no fixed list size; insufficient input can produce a selection clarification', () => {
  const f = fixture({ catalog: false });
  for (const count of [1, 10]) {
    const value = copy(examples.initialization);
    value.perspectiveChanges = Array.from({ length: count }, (_, i) => ({ ...copy(value.perspectiveChanges[0]), name: `Cel ${i}` }));
    assert.deepEqual(errors(f, value), []);
  }
  const q = { ...examples.selection.question, scope: 'selection' };
  assert.deepEqual(errors(f, response({ question: q })), []);
  assert(errors(f, response()).some(e => e.code === 'DISCOVERY_INITIAL_RESPONSE_EMPTY'));
});

test('prepared add proposals map to stage-1 operations without replacing existing entries', () => {
  const f = fixture(), before = copy(f.state.phase2b.discovery.items);
  const value = response({ perspectiveChanges: [copy(examples.initialization.perspectiveChanges[2])] });
  assert.deepEqual(errors(f, value), []);
  const { op, rationale, ...data } = value.perspectiveChanges[0];
  f.apply('add_perspective', data, 'p3');
  assert.deepEqual(f.state.phase2b.discovery.items.slice(0, 2), before);
  assert.equal(f.state.phase2b.discovery.items.length, 3);
});

test('update uses an existing stable ID and preserves identity/order when applied by stage 1', () => {
  const f = fixture(), old = copy(f.state.phase2b.discovery.items[0]);
  const value = response({ perspectiveChanges: [{ op: 'update', perspectiveId: old.id, name: 'Nowa nazwa tego celu',
    purpose: old.purpose, sourceMessageIds: ['u2'], rationale: 'Doprecyzowanie nazwy.' }] });
  assert.deepEqual(errors(f, value), []);
  const { op, rationale, ...data } = value.perspectiveChanges[0]; f.apply('update_perspective', data);
  assert.equal(f.state.phase2b.discovery.items.length, 2);
  assert.equal(f.state.phase2b.discovery.items[0].id, old.id);
  assert.equal(f.state.phase2b.discovery.items[0].order, old.order);
});

test('unknown update IDs and multiple writes to the same ID fail technically', () => {
  const f = fixture(), update = { op: 'update', perspectiveId: 'missing', ...copy(examples.initialization.perspectiveChanges[0]) };
  update.op = 'update';
  assert(errors(f, response({ perspectiveChanges: [update] })).some(e => e.code === 'DISCOVERY_UNKNOWN_RESPONSE_PERSPECTIVE'));
  update.perspectiveId = 'p1';
  assert(errors(f, response({ perspectiveChanges: [update, copy(update)] })).some(e => e.code === 'DISCOVERY_MULTIPLE_RESPONSE_UPDATES'));
});

test('delete/withdraw/replacement and model-generated IDs cannot enter the contract', () => {
  const f = fixture();
  for (const op of ['delete', 'withdraw', 'replace']) assert(errors(f, response({ perspectiveChanges: [{ op, perspectiveId: 'p1' }] })).length);
  const add = { ...copy(examples.initialization.perspectiveChanges[0]), id: 'invented' };
  assert(errors(f, response({ perspectiveChanges: [add] })).length);
  assert(errors(f, { ...response(), perspectives: [] }).length);
});

test('sources must be nonempty distinct user-message IDs from the supplied conversation', () => {
  const f = fixture({ selected: true, questionCount: 1 });
  for (const sourceMessageIds of [[], ['a1'], ['missing'], ['u1', 'u1']]) {
    const change = { ...copy(examples.initialization.perspectiveChanges[0]), sourceMessageIds };
    assert(errors(f, response({ perspectiveChanges: [change] })).length);
  }
});

test('backend does not semantically deduplicate names or require an analytical score', () => {
  const f = fixture(), proposal = copy(examples.initialization.perspectiveChanges[0]);
  assert.deepEqual(errors(f, response({ perspectiveChanges: [proposal, copy(proposal)] })), []);
  for (const field of ['finding', 'findingScore', 'findingRationale', 'readiness', 'alternative', 'changes']) {
    assert(errors(f, { ...response(), [field]: null }).length);
    assert.equal(Object.hasOwn(discoveryFacilitatorSchema.properties, field), false);
  }
});

test('selection requires a nonempty exploration question directly under the known control context', () => {
  const f = control(fixture({ selected: true }));
  assert.deepEqual(errors(f, examples.selection), []);
  const input = JSON.parse(request(f).messages[1].content);
  assert.equal(input.currentMessageId, null);
  assert.equal(input.control.hasNewUserMessage, false); assert.equal(input.control.answersPreviousQuestion, false);
  assert.deepEqual(input.control.selectedPerspective, { id: 'p1', name: 'Warunki występowania', purpose: examples.initialization.perspectiveChanges[0].purpose });
  for (const q of [null, { ...examples.selection.question, text: ' ' }, { ...examples.selection.question, scope: 'selection' }]) {
    assert(errors(f, { ...copy(examples.selection), question: q }).length);
  }
});

test('Continue starts from a fresh cycle while previous questions remain available', () => {
  const f = fixture({ selected: true, questionCount: 1 });
  f.apply('record_admission', { cycleId: 'c1', sourceMessageId: 'u2', kind: 'add', category: 'shouldBe', accepted: true });
  f.apply('start_cycle', { perspectiveId: 'p1' }, 'c2');
  const continued = control(f, 'continue_cycle');
  assert.deepEqual(errors(continued, examples.continuation), []);
  const input = JSON.parse(request(continued).messages[1].content);
  assert.equal(input.currentCycle.id, 'c2'); assert.equal(input.currentCycle.questionCount, 0);
  assert.equal(input.cycleHistory.length, 2); assert.equal(input.questionHistory[0].id, 'q1');
  assert.equal(input.questionHistory[0].answerState, 'pending');
});

test('a control cannot be interpreted as a new answer or a new textual direction', () => {
  const f = control(fixture({ selected: true }));
  assert(errors(f, { ...copy(examples.selection), answeredQuestionId: 'q1' }).length);
  assert(errors(f, { ...copy(examples.selection), userDirection: direction('choose_perspective', 'Opis') }).length);
  assert.throws(() => request(control(fixture({ selected: true, questionCount: 1 }))), /INVALID_CONTROL_STATE/);
  assert.throws(() => request(control(fixture({ selected: true }), 'continue_cycle')), /INVALID_CONTROL_STATE/);
});

test('initial exploration and automatic selection are forbidden before the user chooses', () => {
  const f = fixture({ catalog: false });
  assert(errors(f, { ...copy(examples.initialization), question: copy(examples.selection.question) }).length);
  assert(errors(f, { ...copy(examples.initialization), userDirection: direction('select_perspective', 'Opis', null, 0) }).length);
  const selection = fixture();
  assert(errors(selection, copy(examples.selection)).some(e => e.code === 'DISCOVERY_EXPLORATION_NOT_ACTIVE'));
  assert.deepEqual(errors(selection, response({ question: { ...examples.selection.question, scope: 'selection' } })), []);
});

test('answeredQuestionId or null is accepted only for a preceding question in the current cycle', () => {
  const f = fixture({ selected: true, questionCount: 1 });
  assert.deepEqual(errors(f, response({ answeredQuestionId: 'q1' })), []);
  assert.deepEqual(errors(f, response()), []);
  assert(errors(f, response({ answeredQuestionId: 'missing' })).some(e => e.code === 'DISCOVERY_INVALID_ANSWERED_QUESTION'));
  const before = copy(f.state.phase2b.discovery);
  errors(f, response({ answeredQuestionId: 'q1' }));
  assert.deepEqual(f.state.phase2b.discovery, before); // Validation does not record an answer.
  f.apply('record_admission', { cycleId: 'c1', sourceMessageId: 'u2', kind: 'add', category: 'shouldBe', accepted: true });
  f.apply('start_cycle', { perspectiveId: 'p1' }, 'c2');
  const later = f.save('user', 'Nowa wiadomość.', 'u3');
  f.event = { kind: 'user_message', messageId: later.id };
  assert(errors(f, response({ answeredQuestionId: 'q1' })).some(e => e.code === 'DISCOVERY_INVALID_ANSWERED_QUESTION'));
});

test('prepared unavailable-data and clarification responses do not invoke a keyword classifier', () => {
  const unavailable = fixture({ selected: true, questionCount: 1, userText: 'Nie wiem.' });
  assert.deepEqual(errors(unavailable, response({ reply: 'Możemy zachować tę niewiadomą.', answeredQuestionId: 'q1' })), []);
  const unclear = fixture({ selected: true, questionCount: 1, userText: 'Nie rozumiem pytania.' });
  assert.deepEqual(errors(unclear, response({ reply: 'Chodzi o warunki występowania opisanego objawu.', answeredQuestionId: null })), []);
});

test('a prepared explicit direction change is sourced from the current user and does not mutate selection', () => {
  const f = fixture({ selected: true, questionCount: 1, userText: examples.directionChange.userDirection.userDirectionQuote });
  const before = copy(f.state);
  assert.deepEqual(errors(f, examples.directionChange), []);
  assert.deepEqual(f.state, before);
  assert.equal(f.state.phase2b.discovery.activeId, 'p1'); // Stage 3 will perform the selection.
});

test('direction quotes cannot be borrowed from old messages or fabricated; target IDs must exist', () => {
  const f = fixture({ selected: true, questionCount: 1 });
  assert(errors(f, examples.directionChange).some(e => e.code === 'DISCOVERY_INVALID_DIRECTION_QUOTE'));
  const value = response({ userDirection: direction('select_perspective', f.state.messages.at(-1).text, 'missing') });
  assert(errors(f, value).some(e => e.code === 'DISCOVERY_UNKNOWN_RESPONSE_PERSPECTIVE'));
});

test('leaving a topic permits selection clarification but forbids more exploration of that topic', () => {
  const quote = 'Nie drążmy tego tematu.', f = fixture({ selected: true, questionCount: 1, userText: quote });
  const value = response({ userDirection: direction('choose_perspective', quote) });
  assert.deepEqual(errors(f, value), []);
  assert.deepEqual(errors(f, { ...value, question: { ...examples.selection.question, scope: 'selection' } }), []);
  assert(errors(f, { ...value, question: copy(examples.selection.question) }).some(e => e.code === 'DISCOVERY_QUESTION_AFTER_LEAVING_TOPIC'));
});

test('selection scope cannot be used to disguise an ordinary exploration question', () => {
  const f = fixture({ selected: true, questionCount: 1 });
  assert(errors(f, response({ question: { ...examples.selection.question, scope: 'selection' } })).some(e => e.code === 'DISCOVERY_SELECTION_SCOPE_NOT_REQUESTED'));
});

test('a backend-completed cycle admits an acknowledgement, not another exploration question', () => {
  const f = fixture({ selected: true, questionCount: 1 });
  f.apply('record_admission', { cycleId: 'c1', sourceMessageId: 'u2', kind: 'add', category: 'notWorking', accepted: true });
  assert.equal(JSON.parse(request(f).messages[1].content).mode, 'cycle_closed');
  assert.deepEqual(errors(f, response({ answeredQuestionId: 'q1' })), []);
  assert(errors(f, examples.selection).some(e => e.code === 'DISCOVERY_EXPLORATION_NOT_ACTIVE'));
  const later = f.save('user', 'Wiadomość po zamknięciu cyklu.', 'u3');
  f.event = { kind: 'user_message', messageId: later.id };
  assert(errors(f, response({ answeredQuestionId: 'q1' })).some(e => e.code === 'DISCOVERY_INVALID_ANSWERED_QUESTION'));
});

test('three recorded questions cannot become four even when the third has no answer', () => {
  const f = fixture({ selected: true, questionCount: 3 });
  assert.deepEqual(errors(f, response()), []);
  assert.deepEqual(errors(f, response({ answeredQuestionId: 'q3' })), []);
  assert(errors(f, examples.selection).some(e => e.code === 'DISCOVERY_RESPONSE_QUESTION_LIMIT'));
});

test('an explicit new-cycle decision can open a new topic in the same Mini response after closure', () => {
  const f = fixture({ selected: true, questionCount: 1, userText: examples.directionChange.userDirection.userDirectionQuote });
  f.apply('record_admission', { cycleId: 'c1', sourceMessageId: 'u2', kind: 'add', category: 'shouldBe', accepted: true });
  assert.deepEqual(errors(f, examples.directionChange), []);
  const continued = fixture({ selected: true, questionCount: 1, userText: 'Kontynuuj ten wątek.' });
  continued.apply('record_admission', { cycleId: 'c1', sourceMessageId: 'u2', kind: 'add', category: 'shouldBe', accepted: true });
  const value = { ...copy(examples.continuation), userDirection: direction('continue_cycle', 'Kontynuuj ten wątek.', 'p1') };
  assert.deepEqual(errors(continued, value), []);
  assert(errors(continued, { ...value, question: null }).some(e => e.code === 'DISCOVERY_NEW_CYCLE_QUESTION_REQUIRED'));
});

test('selecting or continuing the already-open current topic does not reset its question cap', () => {
  const f = fixture({ selected: true, questionCount: 3, userText: 'Kontynuuj ten wątek.' });
  for (const action of ['continue_cycle', 'select_perspective']) {
    const value = { ...copy(examples.continuation), userDirection: direction(action, 'Kontynuuj ten wątek.', 'p1') };
    assert(errors(f, value).some(e => e.code === 'DISCOVERY_RESPONSE_QUESTION_LIMIT'));
  }
});

test('new-perspective references point only to a valid add in this response, never to an invented UUID', () => {
  const f = fixture({ selected: true, questionCount: 1, userText: 'Chcę zbadać inne ograniczenia.' });
  const value = response({ perspectiveChanges: [{ ...copy(examples.initialization.perspectiveChanges[1]), sourceMessageIds: ['u2'] }],
    userDirection: direction('select_perspective', 'Chcę zbadać inne ograniczenia.', null, 0), question: copy(examples.directionChange.question) });
  assert.deepEqual(errors(f, value), []);
  for (const i of [-1, 0.5, 5]) assert(errors(f, { ...value, userDirection: { ...value.userDirection, newPerspectiveIndex: i } }).length);
  const update = { ...value.perspectiveChanges[0], op: 'update', perspectiveId: 'p1' };
  assert(errors(f, { ...value, perspectiveChanges: [update] }).some(e => e.code === 'DISCOVERY_INVALID_NEW_PERSPECTIVE_INDEX'));
});

test('context retains history/matrix, compact version references and a focused pending question', () => {
  const f = fixture({ selected: true, questionCount: 1 });
  f.state.phase2b.discovery.history.push({ key: 'opaque', operation: { raw: `RAW_RECEIPT_${'x'.repeat(40000)}` }, result: {}, at: 'offline' });
  const r = request(f), context = JSON.parse(r.messages[1].content);
  assert.deepEqual(context.history, f.state.messages);
  assert.deepEqual(context.activeMatrix.notWorking, [f.state.records[0]]);
  assert.equal(Object.values(context.activeMatrix).flat().some(r => r.id === 'old'), false);
  assert.equal(context.questionHistory[0].assistantMessageId, 'a1');
  assert.equal(Object.hasOwn(context.questionHistory[0], 'text'), false);
  assert.equal(Object.hasOwn(context.cycleHistory[0], 'finding'), false);
  assert.equal(r.messages[1].content.includes('RAW_RECEIPT_'), false);
  assert.equal(context.pendingQuestion.text, 'Zapisane pytanie 1?');
  assert.equal(context.pendingQuestion.id, 'q1');
  assert.equal(context.initialDescriptionMessageId, 'u1');
  assert.equal(r.messages[1].content.split('Zapisane pytanie 1?').length - 1, 2); // History plus focused current question only.
});

test('request-size overflow is explicit and never truncates the stored conversation', () => {
  const f = fixture({ catalog: false }); f.state.messages.at(-1).text = 'x'.repeat(64000);
  const before = copy(f.state);
  assert.throws(() => request(f), /DISCOVERY_REQUEST_LIMIT/);
  assert.deepEqual(f.state, before);
});

test('unknown event types, stale user IDs, mismatched controls and stopped Discovery fail closed', () => {
  const f = fixture({ selected: true });
  assert.throws(() => request({ ...f, event: { kind: 'unknown' } }), /DISCOVERY_INVALID_EVENT/);
  assert.throws(() => request({ ...f, event: { kind: 'user_message', messageId: 'u1' } }), /DISCOVERY_INVALID_CURRENT_MESSAGE/);
  assert.throws(() => request({ ...f, event: { kind: 'select_perspective', perspectiveId: 'p2' } }), /DISCOVERY_INVALID_CONTROL_STATE/);
  const invalid = { ...f, state: copy(f.state) }; invalid.state.messages[1].id = invalid.state.messages[0].id;
  assert.throws(() => request(invalid), /DISCOVERY_INVALID_HISTORY/);
  f.apply('stop', { reason: 'BUDGET_LIMIT' });
  assert.throws(() => request(f), /DISCOVERY_STOPPED/);
});

test('old Matrix-2 builder/schema/transport remain separate and reject Discovery requests', () => {
  const f = fixture(), state = copy(f.state);
  state.phase2b.facilitatorContract = 'v3'; state.phase2b.perspectives = emptyPerspectives();
  const cfg = configuration({ LIGHT_FACILITATOR_CONTRACT: 'v3' });
  const old = buildFacilitatorRequest(state, state.messages.at(-1), { status: 'completed', diagnostics: {} });
  assert.equal(old.version, FACILITATOR_VERSION_V3);
  assert.equal(old.messages[0].content, facilitatorInstructionsV3);
  assert.deepEqual(old.response_format.json_schema.schema, facilitatorSchemaV3);
  assert.doesNotThrow(() => bodyFor(old, 'facilitator', cfg));
  assert.throws(() => bodyFor(request(f), 'facilitator', cfg), /CONTRACT_MISMATCH/);
  assert(validate(examples.initialization, facilitatorSchemaV3).length);
});

test('prompt/request/validation are pure operations with no added generation stage', async () => {
  const f = fixture({ selected: true, questionCount: 1 }), before = copy(f.state);
  request(f); errors(f, response({ answeredQuestionId: 'q1' }));
  assert.deepEqual(f.state, before);
  const source = await fs.readFile(new URL('./discovery-facilitator.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\.generate\s*\(|\bfetch\s*\(|paidCall\s*\(/);
});
