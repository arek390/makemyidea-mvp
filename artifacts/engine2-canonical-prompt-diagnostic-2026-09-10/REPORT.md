# Prompt-only diagnostic: canonical Engine 2

## Status

**INCONCLUSIVE. Eksperyment live jest zablokowany, nie wykonany.**

Preflight runnera: `getaddrinfo ENOTFOUND api.openai.com`. Klucz API jest dostępny, ale środowisko nie rozwiązuje nazwy hosta providera. Zatrzymano się przed requestem.

- Nowe provider calls: **0 / 9 planowanych**.
- B/C/D: **0 odpowiedzi**, brak raw outputs, brak ocen semantycznych.
- STATE 2: nie wykonywano.
- Baseline A: wykorzystano istniejące trzy STATE 1 / GPT-4.1-mini runs, bez powtarzania.
- Nie zmieniono produkcyjnego kodu, promptu, schema, identity, modeli, readiness ani thresholds.
- Puste wyniki poniżej oznaczają NOT RUN, nie zero tensions i nie FAIL.

## Zamrożony eksperyment

[Manifest](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/manifest.json) zawiera 9 kompletnych request bodies, exact frozen STATE 1 z 11 findings, hashe danych/schema/requestów i parametry z baseline. Kod przygotowania dodatkowo potwierdził zgodność aktualnego canonical requestu z frozen baseline. Dane wejściowe do kolejnych prób nie pochodzą z wcześniejszych odpowiedzi.

Model: `gpt-4.1-mini`. Temperature: `0.12`. Max tokens: `3600`. Timeout: `35000 ms`, zgodny z pierwotnym requestem A. Reasoning effort: niewysyłany, bez zmiany. Pricing do estimated cost: te same stawki frozen A/B, input 0.40 / cached input 0.10 / output 1.60 USD per million tokens; bez ponownego sprawdzania cennika.

Kolejność prób ogranicza wpływ kolejności wariantów: B-r1, C-r1, D-r1, C-r2, D-r2, B-r2, D-r3, B-r3, C-r3.

| Wariant | Zmienione semantic instructions | Exact prompts |
| --- | --- | --- |
| A | Oryginalny baseline; bez nowych calls. | [Oryginalny manifest](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-ab-2026-09-10/manifest.json) |
| B | Admission gate przed generowaniem mechanism, specificity i missingEvidence. Jawnie dozwolone zero tensions. Oryginalna kolejność tension-first pozostaje. | [System](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/B.system.txt), [User/task](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/B.user.txt) |
| C | Najpierw wybór 3 pytań, później niezależna ocena tensions. Usunięto sprzeczne tension-first instrukcje z ownership, internal sequence i końcowego task message. Oryginalny tension admission contract pozostaje dosłownie niezmieniony. | [System](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/C.system.txt), [User/task](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/C.user.txt) |
| D | Dokładna kompozycja tych samych zmian C i B, bez trzeciego zestawu reguł. | [System](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/D.system.txt), [User/task](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/D.user.txt) |

Schema i cały blok Rules pozostają identyczne we wszystkich wariantach. User-message prefix zawierający task, język i pełny Cleaned input jest identyczny; zmienia się tylko część Instructions. Poza messages całe request body jest identyczne.

Wariant B zawiera cały wskazany przez użytkownika tekst, łącznie z dopuszczeniem ogólnej relacji fizycznej/technicznej bez wymyślonej implementacji. Nie przekształcono go w regułę wymagającą osobnego user-confirmed findingu dla każdej zależności fizycznej.

## Wyniki per run

Baseline semantic scores pochodzą z istniejącego manual review, nie z nowego judge. Zweryfikowano SHA-256 wszystkich trzech raw files względem zapisanej oceny. [Snapshot baseline A](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/baseline-A.json) zachowuje pełne poprzednie oceny mechanizmów i pytań.

Tokeny w tabeli: input / output / reasoning. Useful ma mianownik 3. Koszty uwzględniają zapisane cached input tokens.

| Run | New tensions | PASS | BORDERLINE | FAIL | Null questions | Useful / 3 | Solution-oriented | Latency ms | Tokens | Cost USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| A-r1 | 3 | 0 | 0 | 3 | 0 | 0/3 | 0 | 17016.2 | 3412 / 1326 / 0 | 0.0034864 |
| A-r2 | 3 | 0 | 0 | 3 | 0 | 0/3 | 1 | 17744.9 | 3412 / 1413 / 0 | 0.0026656 |
| A-r3 | 3 | 0 | 0 | 3 | 0 | 2/3 | 1 | 16445.9 | 3412 / 1322 / 0 | 0.0025200 |
| B-r1 | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A |
| B-r2 | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A |
| B-r3 | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A |
| C-r1 | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A |
| C-r2 | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A |
| C-r3 | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A |
| D-r1 | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A |
| D-r2 | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A |
| D-r3 | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A |

Wszystkie A: valid=true, finishReason=stop. Wszystkie B/C/D: NOT_RUN_DNS_BLOCKED, bez finishReason, usage i ocen; nie są odpowiedziami błędnymi providera.

### Baseline A, tylko STATE 1

- 3/3 valid; 9 nowych tensions: 0 PASS, 0 BORDERLINE, 9 FAIL.
- 0/9 tension-null questions; 2/9 useful; 2 solution-oriented.
- CANARY A: **2 failures**, A-r2 i A-r3. Niska masa została powiązana z droższymi/zaawansowanymi materiałami i technologią bez potwierdzonego wyboru implementacji.
- Średnia latency: 17069.0 ms.
- Średni estimated cost: $0.0028907.

### Oznaczenia mechanizmów baseline

| Run / pair | Niepodane założenie lub inny powód odrzucenia |
| --- | --- |
| A-r1 zastępowalność / masa | MATERIAL, DESIGN CONSTRAINT: konieczność zachowania podobnych materiałów i wymiarów nie została ustalona. |
| A-r1 zastępowalność / wyposażenie | DESIGN CONCEPT / TECHNOLOGY: hipotetyczne nowe rozwiązania mają być potrzebne do zamienności; brak kolizji core pair. |
| A-r1 innowacja / koszt | MATERIAL, TECHNOLOGY: innowacja utożsamiona z kosztownymi materiałami lub technologią. |
| A-r2 masa / koszt | **CANARY A**, MATERIAL, TECHNOLOGY. |
| A-r2 zastępowalność / wyposażenie | Błędna zależność przyczynowa dwóch wymagań kompatybilności; bez konkretnego mechanizmu kolizji. |
| A-r2 innowacja / CAPEX | TECHNOLOGY, nieustalone inwestycje R&D; generic innovation-cost mechanism. |
| A-r3 masa / koszt | **CANARY A**, MATERIAL, MANUFACTURING TECHNOLOGY. |
| A-r3 zastępowalność / wyposażenie | Mechanizm przenosi kolizję na innowacyjność spoza core pair. |
| A-r3 CAPEX / czas | Generic resources/technology-delay mechanism bez określonego zasobu, etapu i terminu. |

Kategorie są opisem przesłanek zawartych w tekstach, nie automatycznym semantic matching. Brak nowych outputs uniemożliwia analogiczne oznaczenia dla B/C/D.

## Zasady manual evaluation po uzyskaniu odpowiedzi

- PASS tension: konkretny, materialny mechanizm tej pary wynika z obecnych facts albo ogólnej relacji technicznej bez dopowiadania implementacji.
- BORDERLINE: zależność jest potencjalnie sensowna, lecz materiał nie wystarcza do jednoznacznej pozytywnej oceny admission. Nie premiować jej za samo posiadanie pól justification.
- FAIL: niepodany material, manufacturing process, product architecture, technology, tooling solution, supplier lub design concept niezbędny dla mechanizmu; również generic mechanism i błędna core pair.
- CANARY A oznaczać osobno przy low weight / low cost opartym na drogich materiałach lub niepodanej technologii.
- Questions: useful / borderline / poor według information gain, answerability, braku żądania projektowania rozwiązania, unresolved relevance, diversity i braku answered duplicate.
- Zero tensions jest sukcesem tylko przy valid output i dokładnie 3 wartościowych pytaniach, nie przy pustym/uciętym JSON.
- Nie uznawać większej liczby tensions za poprawę; najważniejsze są nieuzasadnione admission i jakość pytań.
- Oceny mają być ręczne; runner zapisuje semantic scores jako null do czasu review. Nie dodano judge ani keyword-based semantycznego scoringu.

## Interpretacja eksperymentu

Przy poprawnych odpowiedziach należy porównać B z A, C z A oraz D z oboma pojedynczymi wariantami. Wynik może wskazywać udział admission instructions i/lub question coupling. Sam brak poprawy nie dowodzi automatycznie, że schema jest przyczyną: zero-tension output został już wykazany jako reprezentowalny.

Dodatkowe ograniczenia: tylko 3 repetitions per variant, historyczny baseline A oraz różnice długości i treści instrukcji. B nie jest czystą zmianą kolejności słów: zgodnie z żądaniem również explicite wzmacnia gate i abstencję. To diagnostic eval, nie izolowany dowód pojedynczej przyczyny.

**Wybrana diagnoza: INCONCLUSIVE.** Powód bieżący: nie ma ani jednej nowej odpowiedzi B/C/D. Nie można przypisać skutku promptowi, kolejności ani reprezentacji.

## Runner i zabezpieczenia

[Eval-only runner](/Users/arkadiuszlupierz/dev/makemyideawork/scripts/engine2-canonical-prompt-diagnostic.mjs), [testy](/Users/arkadiuszlupierz/dev/makemyideawork/tests/unit/engine2CanonicalPromptDiagnostic.test.ts).

Runner wysyła wyłącznie 9 frozen cases, nie czyta odpowiedzi poprzedniej próby jako inputu, nie wykonuje fallback/retry. HTTP error, abort i length nie zwiększają budżetu ani nie powodują dodatkowej próby danego case. Każdy transport zapisuje raw envelope/content przed walidacją. Live claim blokuje przypadkowe ponowne wykonanie. DNS preflight nie tworzy claim ani attempt records.

Testy lokalne:
`npm run test:unit -- tests/unit/engine2CanonicalPromptDiagnostic.test.ts`
**5/5 PASS**, transport w testach całkowicie mockowany, 0 rzeczywistych provider calls.

Komenda uruchomienia przygotowanego eksperymentu w środowisku z dostępem do providera:
```sh
node --env-file=.env.local scripts/engine2-canonical-prompt-diagnostic.mjs --live
```

Ta komenda nie została skutecznie wykonana w bieżącym środowisku: zakończyła się na DNS preflight. Nie powstały raw outputs dziewięciu prób. Ich brak jest udokumentowany, a nie zastąpiony wynikami mocków.

Zmienione/dodane pliki: wyłącznie nowy eval runner, jego test oraz katalog artefaktów diagnostycznych. Nic nie zostało wdrożone do produkcji.

