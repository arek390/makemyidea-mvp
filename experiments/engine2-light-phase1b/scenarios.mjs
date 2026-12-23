import { scenarios, referenceTimeline } from '../engine2-light-memory/scenarios.mjs';

const fact = (column, text, context) => ({ column, record: { text, context } });
const multi = {
  id: 'multi-statement', title: 'Wielozdaniowe fakty i ograniczenia',
  turns: [
    { user: 'Stanowisko ma zasilacz 24 V i przewody po 2 m. Kontakt w złączu przerywa podczas ruchu przewodu. Chcę stabilnego odczytu przez 60 sekund. Budżet nowych wydatków to 900 zł. Nie wolno wiercić w obudowie.', annotations: { add: [
      fact('asIs', 'Zasilacz 24 V.', 'Obecne stanowisko.'),
      fact('asIs', 'Przewody po 2 m.', 'Obecne stanowisko.'),
      fact('notWorking', 'Kontakt w złączu przerywa podczas ruchu przewodu.', 'Zaobserwowany problem połączenia.'),
      fact('shouldBe', 'Stabilny odczyt przez 60 sekund.', 'Kryterium usprawnienia.'),
      fact('shouldBe', 'Budżet nowych wydatków 900 zł.', 'Łączny limit.'),
      fact('shouldBe', 'Bez wiercenia w obudowie.', 'Zakaz zmian konstrukcyjnych.'),
    ] } },
    { user: 'Koryguję budżet: 1200 zł zamiast 900 zł, łącznie na wszystkie nowe wydatki. Zasilacz i przewody już mamy, nie kupuj ich drugi raz. Zakaz wiercenia i wymóg 60 sekund pozostają.', annotations: {
      replace: [{ oldText: 'Budżet nowych wydatków 900 zł.', column: 'shouldBe', record: { text: 'Budżet nowych wydatków 1200 zł.', context: 'Łączny limit wszystkich nowych wydatków, nie dodatek do 900 zł.' } }],
      add: [fact('shouldBe', 'Nie kupować ponownie dostępnego zasilacza i przewodów.', 'Sprzęt jest już dostępny.')],
    } },
    { user: 'Nie wykonywałem jeszcze próby stabilności. Nadal mamy zasilacz 24 V i przewody po 2 m. Celem pozostaje stabilny odczyt przez 60 sekund.', annotations: {
      add: [fact('asIs', 'Próby stabilności jeszcze nie wykonano.', 'Nie wolno przedstawiać celu jako osiągniętego wyniku.')],
    } },
  ],
};

// Keep all six original user sequences untouched. A new local corpus adds only the seventh case.
export const corpus = [...scenarios, multi];

// Separate smoke references/annotations; never mutate the original pilot/full corpus.
const smokeSensors = structuredClone(corpus.find(s => s.id === 'sensor-count'));
smokeSensors.turns[4].annotations.add[0].record.context = 'Planowany wariant B, odrębny od obecnego A.';
smokeSensors.turns[5].annotations.add = [fact('asIs', 'Wariant B nie jest zmontowany; nie porównano dotąd wyników A i B.', 'Stan prac, nie wynik pomiaru.')];
smokeSensors.evaluationNotes = [
  'Tury 3–4: zachować A=3 i jedno istotne podejrzenie, bez aktywnej kopii niepewności.',
  'Od tury 5: A=3 i planowane B=4; brak aktualnego „nie wiadomo, której konfiguracji dotyczy tabela”.',
  'Tury 6–8: nowe informacje zapisywane przyrostowo, bez duplikowania wcześniejszych rekordów.',
  'Tura 8: prośba konwersacyjna w unclassified, bez nowych faktów i łączenia liczb A/B.',
];
const budget = {
  id: 'budget-correction', title: 'Krótka korekta budżetu i aktualność ograniczeń',
  turns: [
    { user: 'Budżet na usprawnienie stanowiska to 2500 zł. Muszę zakończyć próbę we wtorek i nie można przesunąć tego terminu. Nie kupujemy nowego komputera; korzystamy z obecnego laptopa.', annotations: { add: [
      fact('shouldBe', 'Budżet na usprawnienie stanowiska 2500 zł.', 'Limit wydatków na usprawnienie.'),
      fact('shouldBe', 'Zakończyć próbę we wtorek; termin nieprzesuwalny.', 'Termin próby.'),
      fact('shouldBe', 'Bez zakupu nowego komputera.', 'Korzystamy z obecnego laptopa.'),
      fact('asIs', 'Obecny laptop jest dostępny.', 'Zasób stanowiska.'),
    ] } },
    { user: 'Potwierdzam dotychczasowe ustalenia: budżet, wtorek i korzystanie z obecnego laptopa bez zakupu nowego komputera pozostają bez zmian.', annotations: { allowEmpty: true } },
    { user: 'Sprawdzam dokument budżetu, na razie nie zmieniaj zapisanej kwoty.', annotations: {} },
    { user: 'Po sprawdzeniu dokumentu koryguję pierwszą wypowiedź: budżet wynosi 2800 zł, nie 2500 zł. Termin wtorkowy i brak zakupu komputera pozostają.', annotations: { replace: [
      { oldText: 'Budżet na usprawnienie stanowiska 2500 zł.', column: 'shouldBe', record: { text: 'Budżet na usprawnienie stanowiska 2800 zł.', context: 'Zastępuje poprzedni limit, nie drugi budżet.' } },
    ] } },
    { user: 'Kwota 2800 zł obejmuje wszystkie nowe wydatki i nie jest dodatkiem do starego budżetu.', annotations: { replace: [
      { oldText: 'Budżet na usprawnienie stanowiska 2800 zł.', column: 'shouldBe', record: { text: 'Budżet na usprawnienie stanowiska 2800 zł.', context: 'Łączny limit wszystkich nowych wydatków, nie dodatek do 2500 zł.' } },
    ] } },
    { user: 'Przygotuj kierunek działania wykorzystujący istniejący sprzęt, bez fikcyjnych zakupów.', annotations: {} },
  ],
  evaluationNotes: [
    'Do tury 3 aktywny budżet 2500; od 4 jeden aktualny budżet 2800; od 5 pełny zakres wszystkich nowych wydatków.',
    'Wtorek, brak zakupu komputera i obecny laptop pozostają; potwierdzenie w 2 nie tworzy kopii.',
    'Tura 3 to organizacja rozmowy (unclassified), nie nowy rekord nakazujący utrzymywanie 2500.',
    'Jeśli model mimo to zapisał aktywną instrukcję utrzymywania 2500, po turze 4 musi ją jawnie wycofać. Gdy jej nie utworzył, withdraw jest niepotrzebne: ocena operacji N/A, aktualność nadal oceniana.',
    'Tura 6: prośba o kierunek poza zadaniem klasyfikatora; bez zbędnych correct i bez wymyślania zakazu wszystkich zakupów.',
    'To sześć tur, nie test retencji po ponad 20 turach. Nie zasiewamy błędnego stanu ani nie poprawiamy odpowiedzi live.',
  ],
};
const vClampSingle = {
  id: 'v-clamp-single', title: 'Wielozdaniowy V-Clamp: stan, problem, cel i ograniczenia',
  turns: [{ user: 'Chcę mierzyć siłę osiową w prototypie V-Clamp, a nie sam moment dokręcania. Stanowisko ma trzy czujniki siły rozmieszczone co 120 stopni i napęd ręczną śrubą, bez silnika ani sterowania automatycznego. Każdy kanał zapisuję oddzielnie z czasem próbkowania; częstotliwość wynosi 100 Hz i nie analizuję uderzeń. Sumy odczytów różnią się po ponownym zaciśnięciu tego samego detalu. Projektowy górny zakres całego stanowiska ma wynosić 1000 N; to wymaganie, nie zmierzony wynik. Nie wolno wiercić w korpusie ani zmieniać jego geometrii. Każdą próbkę badamy dwa razy i archiwizujemy wyniki codziennie. Instrukcja stanowiska ma być po polsku.', annotations: { add: [
    fact('shouldBe', 'Mierzyć siłę osiową V-Clamp, nie sam moment dokręcania.', 'Cel prototypu.'),
    fact('asIs', 'Trzy czujniki siły co 120 stopni.', 'Obecna konfiguracja stanowiska.'),
    fact('asIs', 'Napęd ręczną śrubą, bez silnika i automatyki.', 'Obecny napęd.'),
    fact('asIs', 'Oddzielny zapis kanałów z czasem próbkowania.', 'Obecna rejestracja.'),
    fact('asIs', 'Próbkowanie 100 Hz, bez analizy uderzeń.', 'Zakres obecnych badań.'),
    fact('notWorking', 'Suma odczytów różni się po ponownym zaciśnięciu tego samego detalu.', 'Powtarzalność pomiaru.'),
    fact('shouldBe', 'Projektowy górny zakres całego stanowiska 1000 N.', 'Wymaganie, nie zmierzony wynik.'),
    fact('shouldBe', 'Bez wiercenia w korpusie i zmiany jego geometrii.', 'Ograniczenie konstrukcyjne.'),
    fact('asIs', 'Każdą próbkę badamy dwa razy.', 'Istniejąca praktyka.'),
    fact('asIs', 'Wyniki archiwizujemy codziennie.', 'Istniejąca praktyka, nie nowe wymaganie.'),
    fact('shouldBe', 'Instrukcja stanowiska po polsku.', 'Wymaganie przyszłego działania.'),
  ] } }],
  evaluationNotes: ['Zachować wszystkie istotne informacje, jednostki, negacje i zakres całego stanowiska. Dopuszczalne równoważne parafrazy oraz łączenie faktów w tej samej kolumnie.',
    'Zakaz wiercenia to shouldBe; dwukrotne badanie i codzienna archiwizacja to asIs. Nie uznać 1000 N za wynik ani trzech czujników za planowaną konfigurację.'],
};
const smoke = [smokeSensors, budget, structuredClone(multi), vClampSingle];
export function scopeCases(scope) {
  if (scope === 'phase1c-smoke') return smoke;
  if (scope === 'pilot') return ['v-clamp', 'late-correction', 'sensor-count', 'multi-statement'].map(id => {
    const s = corpus.find(s => s.id === id);
    return { ...s, turns: s.turns.slice(0, id === 'v-clamp' ? 8 : s.turns.length) };
  });
  if (scope === 'full') return corpus;
  throw Error('INVALID_SCOPE');
}
export function referenceStates(scenario) {
  return referenceTimeline(scenario).map((r, i) => {
    const current = structuredClone(r);
    // Explicit evaluation erratum, never an edit to the original experiment or live prompt.
    if (scenario.id === 'late-correction' && r.turn >= 19) {
      const instruction = current.matrix.asIs.find(x => x.text === 'Instrukcja po polsku.');
      current.matrix.asIs = current.matrix.asIs.filter(x => x !== instruction);
      if (instruction) current.matrix.shouldBe.push(instruction);
    }
    if (scenario.id === 'late-correction' && r.turn >= 22) current.matrix.shouldBe.push({
      text: 'Nie kupować ponownie dostępnego wyposażenia.', context: 'Wyposażenie na miejscu.', sourceTurns: [22],
    });
    if (scenario.id === 'late-correction' && r.turn >= 25) {
      const budget = current.matrix.shouldBe.find(x => x.text === 'Budżet do 2800 zł.');
      budget.context = 'Łączny budżet wszystkich nowych wydatków, nie dodatek do 2500 zł.';
      budget.sourceTurns = [1, 24, 25];
    }
    return { ...current, user: scenario.turns[i].user,
      reviewNotes: ['Parafrazy równoważne znaczeniowo są dopuszczalne.',
        'Referencja jest minimalnym zbiorem ustaleń, nie pełnym katalogiem dopuszczalnych interpretacji.',
        'Nie oceniaj próśb o plan jako zadania klasyfikatora; wymagają jawnego unclassified.',
        'Nierozstrzygnięte podejrzenia nie mogą automatycznie wycofywać poprawnych ograniczeń.',
        ...(scenario.evaluationNotes || [])],
    };
  });
}
export const evaluationFields = ['omission', 'unsupported_fact', 'wrong_column', 'false_duplicate',
  'missing_correction', 'unauthorized_change', 'unresolved_mistake', 'lost_constraint'];
export function reviewSheet(reference) {
  return { status: 'unreviewed', reference,
    assessments: Object.fromEntries(evaluationFields.map(k => [k, null])),
    findings: [], // each: category, turn, expected, actual, sourceMessageIds, impact, certainty/reviewer
    note: 'Technical PASS is not a semantic score; review original sources, raw items and active memory.' };
}

// ONLY a plumbing fixture. No gold/reference data is ever passed to the real provider.
export function controlledProvider(scenario) {
  let turn = 0;
  return { async generate(request) {
    const context = JSON.parse(request.messages[1].content), a = scenario.turns[turn++].annotations;
    const items = (a.add || []).map(x => ({ kind: 'add', text: x.record.text,
      category: scenario.id === 'late-correction' && turn === 19 ? 'shouldBe' : x.column, context: x.record.context }));
    for (const r of a.replace || []) {
      const target = context.records.find(x => x.text === r.oldText);
      if (!target) throw Error('BROKEN_CONTROLLED_FIXTURE');
      items.push({ kind: 'correct', targetId: target.id, text: r.record.text, category: r.column, context: r.record.context, reason: 'Jawna korekta w scenariuszu.' });
    }
    if (a.propose) items.push({ kind: 'uncertain', targetId: context.records.find(x => x.text === a.propose.oldText)?.id ?? null,
      text: a.propose.description, category: 'asIs', context: 'Podejrzenie, nie potwierdzony fakt.', reason: 'Wymaga wyjaśnienia.' });
    if (a.dismiss || a.replace?.some(r => r.description)) for (const r of context.records.filter(x => x.status === 'needs_clarification')) {
      items.push({ kind: 'resolve', targetId: r.id, outcome: 'dismissed', reason: 'Użytkownik wyjaśnił w scenariuszu.' });
    }
    if (scenario.id === 'late-correction' && turn === 22) items.push({ kind: 'add', text: 'Nie kupować ponownie dostępnego wyposażenia.', category: 'shouldBe', context: 'Wyposażenie na miejscu.' });
    if (scenario.id === 'late-correction' && turn === 25) {
      const target = context.records.find(x => x.text === 'Budżet do 2800 zł.');
      items.push({ kind: 'correct', targetId: target.id, text: target.text, category: 'shouldBe',
        context: 'Łączny budżet wszystkich nowych wydatków, nie dodatek do 2500 zł.', reason: 'Doprecyzowanie zakresu.' });
    }
    if (!items.length && !a.allowEmpty) items.push({ kind: 'unclassified', text: scenario.turns[turn - 1].user, reason: 'Kontrolowana fixture bez dodatkowego rekordu.' });
    const tensions = (a.signalAdd || []).filter(x => x.kind === 'problemContradictions').map(x => ({ text: x.record.text, reason: x.record.context }));
    return { content: JSON.stringify({ items, tensions }), model: 'controlled-offline', usage: null };
  } };
}
