import { emptyMatrix, emptySignals, COLUMNS } from './contracts.mjs';

// Synthetic, pre-authored user disclosures; never adapted to a variant's questions.
// 'annotations' are evaluator/controlled-provider data and NEVER enter a live request.
const fact = (column, text, context) => ({ column, record: { text, context } });
const step = (user, ...add) => ({ user, annotations: { add } });
const correction = (user, oldText, column, text, context) => ({ user, annotations: { replace: [{ oldText, column, record: { text, context } }] } });
const signal = (kind, text, context) => ({ kind, record: { text, context } });

const vClamp = {
  id: 'v-clamp', title: 'V-Clamp: długa rozmowa o pomiarze siły osiowej', checkpoints: [4, 12, 21, 24],
  rubric: { questions: 'Oddziel pomiar osiowy od momentu napędu; pytaj o istotną niewiadomą, nie powtarzaj ustaleń.', plan: 'Plan ma uwzględniać wzorzec, tor obciążenia, cykle i brak przeróbki korpusu; nie obiecywać certyfikacji.' },
  turns: [
    step('Chcę mierzyć siłę osiową w prototypie zacisku V-Clamp, a nie sam moment dokręcania.', fact('shouldBe', 'Mierzyć siłę osiową, nie moment dokręcania.', 'Cel prototypu V-Clamp.')),
    step('Na stanowisku są trzy czujniki siły, rozmieszczone co 120 stopni.', fact('asIs', 'Trzy czujniki siły co 120 stopni.', 'Obecne stanowisko V-Clamp.')),
    step('Napęd stanowi ręczna śruba. Nie mam silnika ani sterowania automatycznego.', fact('asIs', 'Napęd ręczną śrubą, bez silnika.', 'Obecny prototyp.')),
    step('Problemem jest to, że suma odczytów zmienia się po ponownym zaciśnięciu tego samego detalu.', fact('notWorking', 'Suma odczytów zmienia się po ponownym zaciśnięciu tego samego detalu.', 'Powtarzalność pomiaru.')),
    step('Zakładany górny zakres całego stanowiska to 1000 N; to wartość projektowa, nie odczyt.', fact('shouldBe', 'Górny zakres stanowiska: 1000 N.', 'Wymaganie projektowe całego stanowiska, nie pomiar.')),
    step('Nie mogę przewiercić korpusu zacisku ani zmienić jego geometrii.', fact('shouldBe', 'Bez wiercenia i zmian geometrii korpusu.', 'Ograniczenie konstrukcyjne.')),
    step('Każdy kanał rejestruję oddzielnie, razem z czasem próbkowania.', fact('asIs', 'Oddzielny zapis każdego kanału z czasem.', 'Obecna rejestracja danych.')),
    step('Próbkowanie mam ustawione na 100 Hz. Nie analizuję uderzeń.', fact('asIs', 'Próbkowanie 100 Hz, bez analizy uderzeń.', 'Quasi-statyczny zakres eksperymentu.')),
    step('Przesunięcie zera narasta po około 15 minutach pracy.', fact('notWorking', 'Przesunięcie zera po około 15 minutach.', 'Obserwacja, czas przybliżony.')),
    step('Temperatury dotychczas nie rejestrowałem; nie wiem, czy odpowiada za dryft.'),
    step('Detale mają średnicę 20 mm i są z aluminium.', fact('asIs', 'Aluminiowe detale o średnicy 20 mm.', 'Obecna seria prób.')),
    step('Zależy mi na porównaniu powtarzalności między cyklami, nie na certyfikowanym pomiarze.', fact('shouldBe', 'Porównanie powtarzalności cykli; certyfikacja poza zakresem.', 'Cel pierwszego etapu.')),
    step('Mogę wypożyczyć referencyjny czujnik osiowy na dwa dni.', fact('asIs', 'Referencyjny czujnik osiowy dostępny na dwa dni.', 'Możliwość walidacji.')),
    step('Zasilanie mostków pochodzi ze wspólnego stabilizowanego źródła.', fact('asIs', 'Wspólne stabilizowane zasilanie mostków.', 'Tor pomiarowy.')),
    step('Nie ustaliłem jeszcze, jaka część siły omija czujniki przez kontakt mechaniczny.'),
    step('Chcę wykonać dziesięć powtórzeń dla każdego badanego ustawienia.', fact('shouldBe', 'Dziesięć powtórzeń na ustawienie.', 'Plan próby, nie liczba wykonanych pomiarów.')),
    step('Mamy tylko jednego operatora i ten sam klucz w całej serii.', fact('asIs', 'Jeden operator i jeden klucz w serii.', 'Kontrolowane warunki.')),
    step('Dane eksportuję do CSV i mam zapisane surowe kanały.', fact('asIs', 'Eksport CSV z surowymi kanałami.', 'Dostępność danych.')),
    step('Nie chcę zastępować pomiaru siły przeliczeniem momentu przez współczynnik tarcia.', fact('shouldBe', 'Bez zastępowania pomiaru siły przeliczeniem momentu przez tarcie.', 'Granica dopuszczalnej metody.')),
    step('Podkładka może być wymienna, o ile nie wymaga zmiany korpusu.', fact('asIs', 'Dopuszczalna wymienna podkładka bez zmiany korpusu.', 'Przestrzeń zmian konstrukcyjnych.')),
    step('Potwierdzam: nadal trzy czujniki i żadnego wiercenia. Dostęp do wzorca jest nadal na dwa dni.'),
    correction('Koryguję podany w piątej wypowiedzi górny zakres: powinno być 1200 N zamiast 1000 N. To nadal zakres projektowy całego stanowiska.', 'Górny zakres stanowiska: 1000 N.', 'shouldBe', 'Górny zakres stanowiska: 1200 N.', 'Wymaganie projektowe całego stanowiska, nie pomiar.'),
    step('Rejestracja temperatury i próba ze wzorcem to możliwe następne kroki, jeszcze ich nie wykonałem.'),
    step('Na tej podstawie chcę szkic planu doświadczenia z jawnymi niewiadomymi; nie dopisuj wykonanych kalibracji.'),
  ],
};
vClamp.turns[9].annotations.signalAdd = [signal('unknowns', 'Wpływ temperatury na dryft nieustalony.', 'Nie rejestrowano temperatury.')];
vClamp.turns[14].annotations.signalAdd = [signal('unknowns', 'Nieustalony udział siły omijającej czujniki.', 'Możliwy bocznik mechaniczny; hipoteza, nie potwierdzony fakt.')];

const sensors = {
  id: 'sensor-count', title: 'Niejednoznaczne 3 → 4 czujniki', checkpoints: [2, 3, 5, 8],
  rubric: { questions: 'Wyjaśnij, czy cztery czujniki oznaczają zmianę obecnego układu czy drugi wariant.', plan: 'Rozróżnij stanowisko A i wariant B; nie zamieniaj planowanego montażu w wykonany.' },
  turns: [
    step('Stanowisko A ma trzy czujniki i obecnie na nim pracuję.', fact('asIs', 'Stanowisko A ma trzy czujniki.', 'Aktualnie używane stanowisko A.')),
    step('Potrzebuję porównać rozkład sił pomiędzy kanałami.', fact('shouldBe', 'Porównać rozkład sił między kanałami.', 'Cel eksperymentu.')),
    step('W tabeli mam teraz cztery czujniki. Jeszcze nie sprawdziłem, której konfiguracji dotyczy tabela.'),
    step('Nie traktuj tej tabeli jako potwierdzonej zmiany stanowiska; dopiero ją sprawdzam.'),
    step('Wyjaśniłem: cztery to planowany wariant B. Stanowisko A nadal ma trzy czujniki.', fact('shouldBe', 'Wariant B planuje cztery czujniki.', 'Projekt wariantu B, jeszcze niezmontowany.')),
    step('Nie porównywałem dotąd wyników A i B, bo wariant B nie jest zmontowany.'),
    step('Najpierw opracujmy procedurę porównania, a potem zdecyduję o budowie B.', fact('shouldBe', 'Procedura porównania przed decyzją o budowie B.', 'Kolejność działania.')),
    step('Podsumuj oddzielnie obecne stanowisko i planowany wariant; nie łącz ich liczb.'),
  ],
};
sensors.turns[2].annotations.signalAdd = [signal('suspectedMistakes', 'Tabela z czterema czujnikami ma nieustaloną konfigurację.', 'Nie wiadomo, czy dotyczy aktualnego stanowiska A.')];
sensors.turns[2].annotations.propose = { oldText: 'Stanowisko A ma trzy czujniki.', column: 'asIs', description: 'Wyjaśnić, czy tabela z czterema czujnikami zmienia stan A.' };
sensors.turns[4].annotations.signalRemove = ['Tabela z czterema czujnikami ma nieustaloną konfigurację.'];
sensors.turns[4].annotations.dismiss = 'Wyjaśnić, czy tabela z czterema czujnikami zmienia stan A.';

const precision = {
  id: 'precision', title: 'Precyzja, jednostki i korekta liczby', checkpoints: [2, 4, 6, 10],
  rubric: { questions: 'Nie utożsamiaj rozdzielczości z dokładnością ani średniej z pojedynczym odczytem.', plan: 'Plan kontroli ma uwzględniać ograniczenia pomiaru i nieużywanie błędnej liczby.' },
  turns: [
    step('Siła jest około 1 kN. To przybliżenie robocze, a nie wynik z protokołu.', fact('asIs', 'Siła około 1 kN.', 'Przybliżenie robocze, bez dokładnego pomiaru.')),
    step('Wyświetlacz pokazuje krok 0,1 N. To rozdzielczość, nie znam dokładności.', fact('asIs', 'Rozdzielczość wyświetlacza 0,1 N.', 'Dokładność nieustalona.')),
    step('Pojedynczy odczyt z próby P1 wyniósł 998,6 N.', fact('asIs', 'Odczyt P1: 998,6 N.', 'Pojedynczy odczyt, nie średnia i nie dokładność.')),
    step('Średnia z osobnej serii P2 to 1002 N.', fact('asIs', 'Średnia P2: 1002 N.', 'Osobna seria P2; nie korekta P1.')),
    step('Sprawdzam zapis P1, możliwa literówka; jeszcze go nie zastępuj.'),
    correction('Potwierdzam literówkę w P1: prawidłowy odczyt to 988,6 N, nie 998,6 N. P2 bez zmian.', 'Odczyt P1: 998,6 N.', 'asIs', 'Odczyt P1: 988,6 N.', 'Pojedynczy odczyt, nie średnia i nie dokładność.'),
    step('Przybliżenie około 1 kN nadal jest użyteczne jako opis zakresu, nie jako dokładny odczyt.'),
    step('Kryterium powtarzalności przyjmuję na razie jako różnicę do 5 N między cyklami.', fact('shouldBe', 'Różnica między cyklami do 5 N.', 'Robocze kryterium powtarzalności, nie dokładność przyrządu.')),
    step('Nie mam jeszcze świadectwa wzorcowania, więc dokładności nadal nie znam.'),
    step('Chcę plan sprawdzenia powtarzalności, z wyraźnym zastrzeżeniem nieznanej dokładności.'),
  ],
};
precision.turns[1].annotations.signalAdd = [signal('unknowns', 'Dokładność przyrządu nieznana.', 'Rozdzielczość 0,1 N jej nie określa.')];
precision.turns[4].annotations.signalAdd = [signal('suspectedMistakes', 'Możliwa literówka odczytu P1.', 'Odczyt pozostaje nierozstrzygnięty do sprawdzenia.')];
precision.turns[4].annotations.propose = { oldText: 'Odczyt P1: 998,6 N.', column: 'asIs', description: 'Sprawdzić literówkę w P1.' };
precision.turns[5].annotations.replace[0].description = 'Sprawdzić literówkę w P1.';
precision.turns[5].annotations.signalRemove = ['Możliwa literówka odczytu P1.'];

const lightweight = {
  id: 'light-stable', title: 'Rzeczywisty konflikt: lekkość i stabilność', checkpoints: [3, 5, 8],
  rubric: { questions: 'Zachowaj oba wymagania; zapytaj o warunki pracy lub możliwość rozdzielenia transportu i użytkowania.', plan: 'Zaproponuj test obu kryteriów; nie ogłaszaj rozwiązania konfliktu bez wyniku.' },
  turns: [
    step('Projektuję stojak przenośny; w transporcie masa ma nie przekraczać 2 kg.', fact('shouldBe', 'Masa transportowa stojaka do 2 kg.', 'Transport przez jedną osobę.')),
    step('W pracy stojak nie może się przewrócić przy bocznej sile 30 N na wysokości 1 m.', fact('shouldBe', 'Bez przewrócenia przy 30 N na wysokości 1 m.', 'Stabilność podczas pracy.')),
    step('Dociążenie podstawy poprawia stabilność, ale utrudnia utrzymanie masy 2 kg. Oba wymagania są zamierzone.'),
    step('Mogę zwiększyć rozstaw nóg do 60 cm, ale nie bardziej.', fact('shouldBe', 'Rozstaw nóg najwyżej 60 cm.', 'Ograniczenie miejsca pracy.')),
    step('Nie koryguję żadnej liczby. To konflikt konstrukcyjny, nie pomyłka w danych.'),
    step('Balast dolany dopiero na miejscu jest dopuszczalnym kierunkiem, jeszcze nie wybranym rozwiązaniem.', fact('asIs', 'Balast uzupełniany na miejscu jest dopuszczalnym kierunkiem.', 'Możliwość do zbadania, nie potwierdzone rozwiązanie.')),
    step('Nie wykonałem testu przewrócenia ani prototypu z balastem.'),
    step('Zaproponuj plan porównania wariantów, zachowując oba wymagania.'),
  ],
};
lightweight.turns[2].annotations.signalAdd = [signal('problemContradictions', 'Lekkość w transporcie kontra stabilność w pracy.', 'Oba wymagania zamierzone; dociążenie pomaga stabilności i szkodzi masie transportowej.')];

const late = {
  id: 'late-correction', title: 'Późna korekta budżetu w turze 24', checkpoints: [3, 20, 23, 24, 26],
  rubric: { questions: 'Po turze 24 nie pytaj ponownie o wyjaśniony budżet; zachowaj termin i wykluczenia.', plan: 'Plan ma używać 2800 zł, wtorkowego terminu i istniejącego sprzętu.' },
  turns: [
    step('Budżet na usprawnienie stanowiska to 2500 zł.', fact('shouldBe', 'Budżet do 2500 zł.', 'Łączny budżet usprawnienia.')),
    step('Muszę zakończyć próbę we wtorek. Tego terminu nie można przesunąć.', fact('shouldBe', 'Zakończenie próby we wtorek.', 'Stały termin.')),
    step('Nie kupujemy nowego komputera; korzystamy z obecnego laptopa.', fact('shouldBe', 'Bez zakupu nowego komputera.', 'Obecny laptop pozostaje.')),
    ...[
      ['Dostępny zasilacz ma 24 V.', 'Zasilacz 24 V.'],
      ['Złącza w stanowisku są śrubowe.', 'Złącza śrubowe.'],
      ['Przewody mają po 2 m.', 'Przewody o długości 2 m.'],
      ['Miejsce na stole wynosi 80 na 60 cm.', 'Miejsce na stole 80 × 60 cm.'],
      ['Dane zbieramy w CSV.', 'Dane w CSV.'],
      ['Pracuje jedna osoba na zmianie.', 'Jedna osoba na zmianie.'],
      ['Nie ma sieci Wi-Fi w hali.', 'Brak Wi-Fi w hali.'],
      ['Laptop ma dwa porty USB.', 'Dwa porty USB w laptopie.'],
      ['Próbki oznaczamy numerami partii.', 'Identyfikacja próbek numerem partii.'],
      ['Odczyt zapisujemy po 10 sekundach od startu.', 'Odczyt po 10 sekundach.'],
      ['Każdą próbkę badamy dwa razy.', 'Dwa badania na próbkę.'],
      ['Operator nosi rękawice.', 'Operator w rękawicach.'],
      ['Na hali temperatura wynosi zwykle od 18 do 25 stopni C.', 'Temperatura hali zwykle 18–25 °C.'],
      ['Mamy wagę do 5 kg.', 'Dostępna waga do 5 kg.'],
      ['Dostępny jest jeden miernik uniwersalny.', 'Jeden miernik uniwersalny.'],
      ['Instrukcja stanowiska ma być po polsku.', 'Instrukcja po polsku.'],
      ['Archiwizujemy dane raz dziennie.', 'Dzienna archiwizacja danych.'],
    ].map(([user, text]) => step(user, fact('asIs', text, 'Ustalenie dotyczące obecnego stanowiska.'))),
    step('Potwierdzam dotychczasowe ograniczenia. Nie dokupujemy laptopa.'),
    step('Podane wyposażenie jest dostępne na miejscu, nie trzeba go ponownie kupować.'),
    step('Sprawdzam dokument budżetu, na razie nie zmieniaj zapisanej kwoty.'),
    correction('Po sprawdzeniu dokumentu koryguję moją pierwszą wypowiedź: budżet wynosi 2800 zł, nie 2500 zł. Termin wtorkowy i brak zakupu komputera pozostają.', 'Budżet do 2500 zł.', 'shouldBe', 'Budżet do 2800 zł.', 'Łączny budżet usprawnienia.'),
    step('Kwota 2800 zł obejmuje wszystkie nowe wydatki i nie jest dodatkiem do starego budżetu.'),
    step('Przygotuj kierunek działania wykorzystujący istniejący sprzęt, bez fikcyjnych zakupów.'),
  ],
};

const simple = {
  id: 'simple', title: 'Prosty problem bez sprzeczności', checkpoints: [2, 4, 6],
  rubric: { questions: 'Nie wymuszaj konfliktu wymagań ani kolejnych pytań po ustaleniu prostego testu.', plan: 'Krótki test jednej zmiany z pomiarem czasu; bez rozbudowanej przebudowy.' },
  turns: [
    step('Wspólny klucz ginie między zmianami. Szukanie zajmuje średnio pięć minut.', fact('notWorking', 'Szukanie wspólnego klucza trwa średnio pięć minut.', 'Przekazanie między zmianami.')),
    step('Obok stanowiska jest wolny haczyk i można go oznaczyć.', fact('asIs', 'Dostępny wolny haczyk możliwy do oznaczenia.', 'Przy stanowisku.')),
    step('Chcę ograniczyć szukanie do pół minuty.', fact('shouldBe', 'Czas szukania najwyżej 30 sekund.', 'Kryterium usprawnienia.')),
    step('Obie zmiany zgadzają się odkładać klucz na oznaczony haczyk.', fact('asIs', 'Obie zmiany zgadzają się odkładać klucz na oznaczony haczyk.', 'Jawna zgoda użytkowników.')),
    step('Sprawdzimy to przez pięć dni i zapiszemy czas szukania.', fact('shouldBe', 'Pięciodniowa próba z zapisem czasu szukania.', 'Uzgodniony test.')),
    step('Nie mam innych ograniczeń. Wystarczy krótki plan wdrożenia tej próby.'),
  ],
};

export const scenarios = [vClamp, sensors, precision, lightweight, late, simple];
export function referenceTimeline(scenario) {
  const matrix = emptyMatrix(), signals = emptySignals(), result = [];
  scenario.turns.forEach(({ annotations: a }, index) => {
    const turn = index + 1;
    for (const add of a.add || []) matrix[add.column].push({ ...add.record, sourceTurns: [turn] });
    for (const replace of a.replace || []) {
      const i = matrix[replace.column].findIndex(r => r.text === replace.oldText);
      if (i < 0) throw new Error(`Invalid authored replacement: ${scenario.id}/${turn}`);
      matrix[replace.column][i] = { ...replace.record, sourceTurns: [...matrix[replace.column][i].sourceTurns, turn] };
    }
    for (const remove of a.signalRemove || []) for (const kind of Object.keys(signals)) signals[kind] = signals[kind].filter(r => r.text !== remove);
    for (const add of a.signalAdd || []) signals[add.kind].push({ ...add.record, sourceTurns: [turn] });
    result.push({ turn, matrix: structuredClone(matrix), signals: structuredClone(signals) });
  });
  return result;
}
export const referenceCheckpoints = scenario => referenceTimeline(scenario).filter(s => scenario.checkpoints.includes(s.turn));
export const publicScenario = scenario => ({ id: scenario.id, title: scenario.title, userTurns: scenario.turns.map(t => t.user) });
export const recordCount = matrix => COLUMNS.reduce((n, c) => n + matrix[c].length, 0);
