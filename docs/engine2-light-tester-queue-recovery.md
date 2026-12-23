# Autonomous tester — kontynuacja bez jawnego pytania

2026-10-13. Analiza zakończonego `experiments/engine2-light-autonomous-runner/data/auto-first/`. Poprawka dotyczy wyłącznie testera/harnessu Engine 2 Light Natural E2E. Nie zmieniono produkcyjnego LPM, modeli, promptów, admission, transportu ani limitów. Nie uruchomiono LIVE ani żadnego nowego requestu API.

## Dokładna przyczyna zatrzymania

Pierwsza odpowiedź Mini zawierała pytanie o utratę kontaktu/docisku czujnika. Tester nie znalazł pasującej odpowiedzi w swoich regułach i wysłał: „Nie mam dodatkowych danych pozwalających odpowiedzieć na pozostałe pytania.” Nie wolno było zastępować tego wymyślonym wynikiem pomiaru kontaktu.

Druga odpowiedź Mini:

> Rozumiem — bez dodatkowych danych nie da się jeszcze rozstrzygnąć, czy to rzeczywista asymetria obciążenia, czy efekt geometrii stanowiska. Najbardziej użyteczne byłoby teraz sprawdzenie, czy ten „martwy” czujnik zawsze pozostaje po stronie przeciwnej do śruby, czy też „zero” podąża za położeniem śruby po zmianie orientacji zacisku.

To sugestia sprawdzenia, bez `?` ani obsługiwanej jawnej prośby „podaj/opisz/wyjaśnij”. `tester.mjs:questions()` zwrócił `[]`; `choose()` wykonywał bezwarunkowo `stop('TESTER_NO_EXPLICIT_QUESTION')`. Stało się to przed przygotowaniem trzeciej wiadomości. W przewodniku były jeszcze wszystkie siedem fragmentów faktów, w tym wyniki wykonanych obrotów, ale poprzedni tester nie miał kolejki umożliwiającej ich ujawnianie bez pytania.

Mini zwrócił także niepuste `question.purpose` i `expectedImpact`. Są to deklaracje metadanych, a nie pytanie widoczne w reply. Tester poprawnie nie traktował ich jako wypowiedzi użytkownika ani polecenia wykonania testu. Błąd projektu testera polegał na utożsamieniu braku rozpoznanego jawnego pytania z niemożliwością dalszej rozmowy.

Nie zatrzymały przebiegu API, budżet, admission ani gotowość. W obu turach `conversationReady=false`, `reliableForE2E=true`, brak errors/rejected. `partial` drugiej tury pochodzi z poprawnej klasyfikacji odpowiedzi bez danych jako `unclassified`; nie jest odrzuceniem operacji. Mini nie aktualizował wtedy problemu (`changes: []`), ale nie próbował też operacji, której backend odmówił.

| Pomiar z historycznych artefaktów | Wynik |
|---|---:|
| Tury | 2 z maks. 12 |
| Wywołania | 4, wszystkie zakończone poprawnie |
| Koszt według usage | 0,013710205 USD |
| Input / output / reasoning tokens | 14466 / 2712 / 1613 |
| Nierozliczone wywołania / zablokowane | 0 / 0 |
| Czas tur | 18392 ms / 13171 ms |
| Średnia latencja wywołania | 7516,5 ms |

Przed edycją wykonano pełny dotychczasowy replay: **2/2 tury, 4 calle, complete=true, testerVerified=2**, bez braków i nierozliczonych pozycji. Po edycji powtórzono niezmieniony replay bazowego Natural E2E: również **2/2, complete=true**, z odtworzeniem admission, requestów i kosztów. Pełny replay starej polityki testera wymaga jej zgodnych źródeł: nowy wrapper słusznie odmówi przy starym scopeHash. Nie osłabiono tego sprawdzenia i nie aktualizowano starych manifestów.

## Minimalna poprawka

Dotychczasowe odpowiedzi na rozpoznane pytania pozostają bez zmian. Zmieniono wyłącznie gałąź `questions.length === 0`:

1. Najpierw nadal obowiązują `MODEL_READY` i limit 12 tur; runner przed wywołaniem testera sprawdza admission, koszty i ciągłość.
2. Jeżeli nie ma jawnego pytania, tester wybiera **jeden** jeszcze nieujawniony fragment przewodnika ze stałej kolejki:

   `load-path → fuji-trials → fuji-reading → new-seal → rotation → diameter → placement`.

3. Pomija fakty już podane zarówno z kolejki, jak i w odpowiedzi na wcześniejsze pytania. Operuje na dokładnych ID ujawnionych fragmentów, bez semantycznego zgadywania, czy model je zapamiętał.
4. Wysyła dosłowny, wcześniej zatwierdzony fragment jako nowy kontekst; powód to `QUEUED_GUIDE_FACT`. Nie udaje, że Mini zadał pytanie, i nie dopisuje wyników pomiarów.
5. Zapisuje `remainingBefore`, `selectedFactId`, `remainingAfter`, pozycję w kolejce, źródło, wiersz oraz `NO_EXPLICIT_QUESTION_DETECTED` jako przyczynę wyboru tej ścieżki.
6. Dopiero brak kolejnych faktów w tej gałęzi oznacza `TESTER_FACT_QUEUE_EXHAUSTED`. Nie ma pustych wiadomości ani zapętlonego ponawiania faktów.

Kolejność jest częścią `POLICY` w wersji `tester-2`, objętej scopeHash. Materiały źródłowe pozostały niezmienione. Dopasowanie fragmentu do źródła nadal musi być dokładne i jednoznaczne. Gdy ID kolejki nie ma w materiałach, tester odmawia przez `TESTER_SOURCE_MISMATCH`.

Na zapisanym przypadku następna wiadomość to:

> Cała siła jest przenoszona przez powierzchnie trzech czujników, bez innej drogi.

To pierwszy nieujawniony fakt w kolejce, a nie heurystycznie dobrana odpowiedź o obrocie obejmy. Celowo nie dodano interpretatora sugestii Mini ani nowego modelu symulującego użytkownika. Ta trzecia wiadomość została zweryfikowana offline; nie wysłano jej do API.

Nadal obowiązują dotychczasowe zatrzymania dla powtarzanych jawnych pytań i kolejnych odpowiedzi bez danych. Poprawka nie rozwiązuje wszystkich ograniczeń leksykalnego doboru odpowiedzi.

## Diagnostyka jakości i kontynuacji

Nowy raport `natural-auto-report-2` rozdziela:

- `facilitatorObservation`: obecność reply, pytania wykryte leksykalnie, ich liczba, `quality: requires_review`. Sam brak `?` nie jest automatyczną negatywną oceną facylitacji.
- `testerContinuation`: faktyczna kolejna decyzja testera po danym reply, np. `send/QUEUED_GUIDE_FACT`, z danymi kolejki, albo powód STOP.
- `turnsWithoutDetectedQuestion`: tury, w których reply nie zawierało wykrytego pytania.
- `queuedFactContinuations`: kontynuacje z inicjatywy testera, z numerem poprzedniej tury i wybranym faktem.

Dotychczasowe `row.tester` nadal opisuje wiadomość wchodzącą w daną turę. Nowe `testerContinuation` opisuje reakcję na odpowiedź wychodzącą z tej tury, więc nie przesuwa oceny Mini o jedną turę. Pola jakościowe i oceny człowieka pozostają puste.

**Konsekwencja badawcza:** kolejka pomaga utrzymać rozmowę, ale może dostarczyć modelowi ważnych danych, o które sam nie zapytał. Gotowości osiągniętej po takich dopowiedzeniach nie wolno utożsamiać z poprawą jakości pytań. Przyszły raport powinien osobno ocenić trajektorię prowadzoną przez Mini i postęp dzięki inicjatywie testera. Test pozostaje kontrolowanym eksperymentem z bazą faktów, a nie dowodem jakości naturalnego czatu z człowiekiem.

## Zmienione pliki

W `experiments/engine2-light-autonomous-runner/`:

- `tester.mjs` — kolejka, wersja polityki, diagnostyka i nowy powód zakończenia.
- `report.mjs` — oddzielna obserwacja Mini, decyzja kontynuacji i liczniki.
- `cli.mjs` — rozpoznanie wyczerpania kolejki jako normalnego końca testu.
- `runner.test.mjs` — pięć nowych regresji i aktualizacja asercji starego zachowania.
- `README.md` — opis polityki oraz jawne komendy nowego zakresu `auto-second`.

Dodane:

- `fixtures/no-explicit-question.json` — dokładne historyczne decyzje testera i reply Mini, z identyfikatorem źródła oraz hashem reportu. To nowy fixture, bez zmian oryginalnych wyników.
- `prepared/auto-second/preflight.json` i `approval.NOT-APPROVED.json`.
- Niniejszy raport.

Nie zmieniono `runner.mjs`, `replay.mjs`, konfiguracji silnika ani modeli. Domyślne ścieżki CLI nadal wskazują poprzedni zakres, dlatego nowy zakres należy wskazywać jawnymi argumentami z README. Oryginalne `data/auto-first/` i jego zgoda pozostają zachowane.

## Testy i walidacja

Sam runner: **20/20 PASS**. Pełny zestaw:

```sh
node --test experiments/engine2-light-autonomous-runner/runner.test.mjs experiments/engine2-light-natural-e2e/*.test.mjs experiments/engine2-light-phase2b/*.test.mjs
```

**61/61 PASS**, 69,395 s: 20 runnera, 13 Natural E2E, 28 Phase 2B. Nie wykonano nowych wywołań API.

Nowe regresje:

1. Dokładny reply z tury 2: brak pytania pozostaje widoczny, a tester wybiera trzecią wiadomość ze źródła.
2. Kolejka pomija fakt ujawniony wcześniej przez odpowiedź na pytanie, nie powtarza faktów, zachowuje gotowość i limit; brak źródła powoduje odmowę.
3. Kontrolowana rozmowa z dwoma rzeczywistymi historycznymi reply Mini dochodzi do trzeciej tury. Operacje backendu i dalsza deklaracja ready są mockowane — to test ciągłości i diagnostyki, nie ponowne wykonanie historycznych modeli.
4. Ciągły brak pytań prowadzi do **8 tur / 16 calli mock**, ujawnienia siedmiu faktów dokładnie raz i końca `TESTER_FACT_QUEUE_EXHAUSTED`. Replay przechodzi bez modyfikacji danych; przyszłe fakty nie trafiają do wcześniejszych requestów.
5. Kolejka nie omija błędnego UUID źródła ani poprawnej decyzji ready.

Pozostałe regresje nadal sprawdzają limity ról/sesji/całości/calli przed POST, nierozliczony koszt, brak retry/fallbacku, niezgodne zgody, zakaz ponownego startu i niezmienność replay. Wyniki offline nie stanowią oceny semantycznej jakości Mini/Luny.

## Gotowość do kolejnego LIVE

**Tester jest gotowy technicznie do kolejnego kontrolowanego eksperymentu, po odrębnej zgodzie i przy dostępnym API.** Nie potwierdzono jeszcze jego skuteczności w nowej rozmowie LIVE.

Zachowane limity: **12 tur / 24 wywołania / 1,08 USD**, limit sesji 1,08 USD, Luna 0,14 USD, Mini 0,94 USD. Modele nadal `gpt-6-luna` i `gpt-5.4-mini`, medium. Maksymalna konserwatywna rezerwa: **1,075008 USD**.

Nowy scopeHash:

```text
7fe7517a89adc571705e0e6b8154e7f58f0e1f5db46256cfc8273c8ecf2842a8
```

Nowa zgoda `prepared/auto-second/approval.NOT-APPROVED.json` ma **approved: false**. Nie utworzono APPROVED ani katalogu wyników `data/auto-second/`. Zmiana polityki testera unieważnia poprzednią zgodę; nie wolno używać zgody `auto-first`.

Weryfikacja offline:

```sh
node experiments/engine2-light-autonomous-runner/cli.mjs verify --prepared experiments/engine2-light-autonomous-runner/prepared/auto-second
```

Po osobnej zgodzie na ten dokładny zakres — instrukcja przyszłego wykonania, nie uruchomiona:

```sh
node --env-file=.env.local experiments/engine2-light-autonomous-runner/cli.mjs auto-test --mode live --prepared experiments/engine2-light-autonomous-runner/prepared/auto-second --approval experiments/engine2-light-autonomous-runner/prepared/auto-second/approval.APPROVED.json
```

Procedura wyłącznego utworzenia nowego APPROVED jest w [README](../experiments/engine2-light-autonomous-runner/README.md). W tej pracy nie wykonywano testu sieciowego; dostęp API z bieżącej sesji musi być potwierdzony oddzielnie przed LIVE. Autoryzacja budżetu nie nadaje uprawnień sieciowych.
