# MakeMyProblem LPM — B3: Semantic Decision w rzeczywistym Controllerze

Data: 2026-10-10. Zakres: `problem-lpm-v1`, wyłącznie B3. Dokumenty B1/B2 opisują stan swoich etapów; nie zostały przepisane.

Nowe operacje rzeczywistego `LpmStrategyController` używają `lpm-semantic-decision-1`. Odpowiedź przechodzi przez parser B1, deterministyczny Compiler B1, admission B2 oraz istniejący Gateway i trwały SQLite. Przyjęta delta, receipt, ledger, manifest rezultatu i assessment PLAN trafiają do jednej transakcji. Błąd pakietu pozostawia zero semantycznej delty.

**Potwierdzono techniczną ścieżkę offline. Nie wykonano płatnego API ani browser E2E. Wyniki nie dowodzą jakości facylitacji ani akceptacji schema przez usługę OpenAI.**

## 1. Pliki

Ścieżki modułów w poniższej tabeli są względne do `src/lib/server/problem-lpm/`.

| Plik | Zmiana B3 |
|---|---|
| Nowy `controllerVersions.ts` | Jawny rejestr obsługiwanych kontraktów, zgodność wszystkich wersji, deterministyczne ustalenie historycznej wersji wyłącznie z zachowanego exact request/schema/prompt |
| Nowy `semanticPrompt.ts` | Instrukcje nowego transportu, strategia jako decyzja modelu, rzeczywisty rezultat, formalne QuestionItems, complete correction |
| Nowy `semanticControllerLedger.ts` | Parser → Compiler → admission B2, pending/retirement/blockery, zapis przyjętego manifestu, odrzucenie bez częściowej delty |
| Nowy `semanticControllerCorrection.ts` | Raw odrzuconej decyzji, code/path/detail, bindings/graf/scope, wcześniejsze wymagane propozycje, trwałe blockery |
| `controllerTypes.ts` | Wersje run, opcjonalne techniczne metadata semantic attempt/result, lifecycle i właściciel rezerwacji |
| `controller.ts` | Semantic begin, dziedziczenie wersji przy resume, restart po begin, version dispatch, zabezpieczenie równoległego reserve |
| `controllerProvider.ts` | Właściwy rzeczywisty `response_format` przez registry; dotychczasowy model, endpoint, koszt i timeout |
| `controllerContext.ts` | Wersjonowany prompt/correction, literalne źródła także z odrzuconych propozycji, jawny blocker historycznej projekcji B5 |
| `controllerLedger.ts` | Trwałe wersje przed API, rezerwacja kontekstu, rozdzielenie legacy/semantic finish, wspólny limit correction, brak późniejszego revision bump PLAN |
| `reducer.ts` | Supersede technicznych nieprzyjętych metadata po nowym źródle; zachowanie relation blockers |
| `semanticDecision.ts` | Dokładny błąd pola wariantu RecordChange wybranego przez jawne `subject.new/id`; przyjmowany język schema nie został rozszerzony |

Testy i fixtures:

- Nowy `tests/integration/problem-lpm/semanticController.test.ts`: 32 testy nowej ścieżki przez rzeczywisty adapter OpenAI z HTTP stubem i plikowy SQLite.
- Nowy `tests/unit/problemLpmSemanticControllerVersions.test.ts`: 9 testów registry, request body i zakazu fallbacku.
- Nowy `tests/fixtures/problemLpmHistoricalController.ts`: wyłącznie testowe rozpoczęcie dawnych fixtures na jawnej wersji v3. Produkcyjny Controller nie otrzymał przełącznika na dawny kontrakt dla nowego run.
- `tests/integration/problem-lpm/controller.test.ts`, `devHttp.test.ts`: dawne odpowiedzi operations jawnie testowane jako historyczna wersja, bez zmiany ich oczekiwanego zachowania.
- `tests/unit/problemLpmController.test.ts`, `problemLpmSecondLive.test.ts`: jawne historyczne wersje fixtures.
- `tests/unit/problemLpmSemanticSchema.test.ts`: dokładniejszy wymagany kod/path przy zakazanym retain na create; odrzucenie nadal obowiązuje.
- `tests/unit/problemLpmSemanticIntegrationContract.test.ts`: trzy TODO Gateway/provider/ledger mają wykonane kryteria w nowych testach; pozostawiono TODO wspólnej projekcji B5. Testy samego Compilera nadal nie deklarują commitu.
- Niniejszy raport.

Porównano hashe 200 plików stanu początkowego. Zmieniło się 13 istniejących plików wymienionych wyżej. Legacy Engine 2, produkcyjne UI, DEV UI, routing, skrypty, SQLite repository, Gateway, Integrity B2, Compiler B1 i historyczny JSON drugiego live pozostały niezmienione. Nowych plików jest osiem, wliczając raport. Nie wykonano migracji bazy.

## 2. Version dispatch

| Część | Nowy run | Wspierany historyczny run |
|---|---|---|
| contractVersion | `lpm-semantic-decision-1` | `lpm-controller-3` |
| promptVersion | `lpm-semantic-strategy-1` | `lpm-strategy-3` |
| compilerVersion | `lpm-semantic-compiler-1` | `null` — dawny transport typed operations |
| admissionVersion | `lpm-semantic-admission-1` | `lpm-operations-admission-3` |
| policyVersion | `lpm-semantic-lifecycle-1` | `lpm-operations-lifecycle-3` |
| OpenAI schema name | `lpm_semantic_decision_1` | `lpm_controller_delta` |

`begin` zapisuje cały zestaw do `ControllerRun.versions`, zanim powstanie pierwsze `reserve` i zanim zostanie wywołane API. `resume` dziedziczy zestaw rodzica. Konflikt jawnej wersji resume jest odrzucany. Po restarcie run rozpoczęty bez rezerwacji kontynuuje ten sam kontrakt i commandId.

`OpenAIControllerProvider.prepare(messages, versions)` wybiera schema z registry. Rzeczywiste body zawiera `response_format.type=json_schema`, właściwe name/schema oraz `strict:true`. Semantic reserve dodatkowo sprawdza dokładne schema i system prompt przed wywołaniem `generate`; adapter ignorujący przekazane wersje nie uruchomi API. Standalone `prepare` zachowuje dawny domyślny argument dla istniejących wywołań; rzeczywisty Controller zawsze przekazuje zapisane wersje jawnie.

Historyczne metadata-free runs są obsługiwane tylko wtedy, gdy wszystkie zachowane requests mają exact wspierane schema/name/strict i exact system prompt. Odpowiedź modelu, deklaracja w starym kontekście albo `json_object` nie są dowodem wersji. Brak dowodu daje `HISTORICAL_CONTRACT_NOT_IDENTIFIABLE`; nieznana zapisana wersja/policy/compiler daje `UNSUPPORTED_CONTROLLER_VERSION`, bez API i bez fallbacku.

**Granica kompatybilności:** w repozytorium dostępny kompletny dawny kontrakt to v3. Nie zrekonstruowano promptów/schema v1/v2 z opisu odpowiedzi. Zachowany raport drugiego live deklaruje `lpm-controller-2` w context, ale nie zawiera request body. Jest testowany jako niezmieniony zapis awarii, a nie dowód możliwości bezpiecznego API resume v2. Starsza niewspierana wersja wymaga autentycznych artefaktów i jawnego wpisu registry. Odczyt i replay istniejących events nie wymagają nowych schema i nie rewalidują historycznych deltas.

Format API sprawdzono również w [oficjalnej dokumentacji Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=chat). Obsługę Structured Outputs dla modelu opisuje [oficjalna strona GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini). Dokumentacja oraz inspect body nie zastępują testu akceptacji tego konkretnego schema przez API.

## 3. Ścieżka przyjęcia

1. Controller odczytuje autoryzowaną sesję przez Gateway i zapisuje `begin` z wersjami.
2. Context Builder przygotowuje bieżącą LPM, interakcje/odpowiedzi, ostatnią dosłowną wypowiedź i wymagane oryginalne źródła. Nie zmienia whitespace, Unicode ani zakresów historycznego evidence.
3. Provider przygotowuje rzeczywiste body. `reserve` utrwala request, koszt maksymalny, wersje oraz kontekst kompilacji związany z post-reserve revision/hash/retain bindings. API działa poza transakcją.
4. `finish`, wewnątrz callbacku istniejącego Gateway/repository, parsuje raw według przypiętej wersji. Nowy model zwraca tylko `understanding`, `decision`, `response`.
5. Compiler tworzy stabilne opIds/entity IDs, graf, zakresy evidence i typed Batch. Nie zmienia pytań, strategii, statusów wątków ani kierunków.
6. `reduceCompiledSemanticDecision` sprawdza snapshot i uruchamia `reduceBatch` z profilem B2. Stosowane są istniejące Integrity, reguły user review/currentness/importance/readiness oraz final guard całego candidate.
7. Po poprawnym admission manifest wskazuje rzeczywiście przyjęte obiekty, ich entityRevision/entityEventSequence i dokładny porządek. Dla nowych wersji wskazana operacja musi mieć rzeczywisty admission; istniejący rezultat musi mieć exact revision/event. Manifest jest metadata ledger, nie drugą kopią treści semantycznej.
8. SQLite zapisuje delta, event, snapshot, receipt, controllerRun, step i manifest w jednej istniejącej transakcji CAS. SQL failure wycofuje całość. PLAN assessment nie jest następnie postarzany osobnym zapisem telemetry.

Przykład ASK tworzy goal, thread wskazujący nowy goal, strategy ASK z focus na thread oraz formalną interaction.question. Test potwierdza cztery przyjęte operacje, exact tekst pytania, rozwiązaną evidence całego źródła, accepted manifest i zgodność event replay z odczytem SQLite.

PROPOSE directions zapisuje actual candidate planItem z podstawą i accepted ordered manifest, bez question i bez notice. Sam strategy PROPOSE nie jest prezentacją propozycji. PROPOSE `review_interpretations` jest przygotowaniem: run kończy się `awaiting_review`, nie gotowymi kierunkami. CONFIRM zachowuje formalne pytanie z planItem oraz anchor1/anchor10. PLAN standard/simple przechodzi dotychczasowy Integrity i późniejszy osobny user command `prepare_plan`, w tym simpleConsent. PLAN z pending review jest odrzucany bez zmiany mode przez backend.

Compiler nadal zwraca `integration.commitReady:false`: jego wynik sam w sobie nie dowodzi trwałego commitu. Dopiero przyjęta, zapisana transakcja B3 tworzy accepted manifest. Pełne renderowanie tego manifestu pozostaje B5.

## 4. Correction, scope i recovery

Odrzucony raw pozostaje w attempt. Trwała diagnostyka zawiera primary `code/path/detail`, bindings, dependencyGraph, graphComplete, nieprzyjęte slots i receipt. Dla niepełnego parsera/Compilera nie dopisuje się wymyślonego grafu ani częściowych typed operations.

Model otrzymuje completeSemanticDecisionRequired, poprzedni raw, błędy, bindings/graf, wymagane understanding subjects i wcześniejsze raw potrzebne do ich odtworzenia, relation blockers oraz faktyczny questionCount. Po malformed correction nie ginie wcześniejsza parsowalna propozycja. Oryginalne źródła z odrzuconych JSON proposals są dołączane nawet po wyjściu poza osiem ostatnich wiadomości; to odczyt canonical sources, nie nowa pamięć semantyczna.

Correction zawsze wymaga wszystkich trzech części. Sam response bez decision daje `MISSING_FIELD /decision`. Model nie odtwarza opIds, dependsOn ani grup. Może poprawić nieprzyjęte pytanie/referencję lub pominąć nieprzyjęte response QuestionItems, jeśli rezultat pozostaje legalny. Backend ponownie kompiluje kompletny pakiet; nie tworzy brakującego pytania ani planItem.

**Jawna rozbieżność dokument–B1:** dokument dopuszcza wycofanie nieprzyjętego understanding przy jawnym powodzie i bez konsumentów, ale zamknięty schema B1 nie zawiera pola takiej deklaracji. Zgłoszono to przed zmianami. B3 nie interpretuje reason jako instrukcji usunięcia: rozpoznane nieprzyjęte understanding subjects muszą pozostać w kompletnej correction. Pominięcie daje `INCOMPLETE_SEMANTIC_CORRECTION`, a pominięcie/niejednoznaczna zmiana relacji daje `AMBIGUOUS_RELATION_SLOT_RENAME`. Pełne wycofanie understanding wymaga osobnego jawnego kontraktu; nie wprowadzono cichego obejścia ani rozszerzenia transportu.

Syntaktycznie jednoznaczne subject/new/id oraz nazwy QuestionItems mogą zostać zarejestrowane jako techniczne identities przy schema failure. Nie są operation postimages ani dowodem poprawności; graphComplete pozostaje false. Pozwala to jawnie rozliczyć nieprzyjęte czwarte pytanie i zachować relation quarantine przed kompilacją. Nieistniejący `id` nie staje się create, a zakres nieznanej relacji pozostaje globalny.

Mapowanie rename relacji zachowuje slot tylko przy jednej nierozliczonej nowej relacji, jednym nowym symbolu i zachowanym błędzie pola identyfikującym tę konkretną relację. Związek wynika z exact bindings/error path; nie z podobieństwa treści. Brak takiego dowodu wymaga jawnej korekty. Pominięcie relacji w kolejnej nieudanej odpowiedzi nie usuwa jej z wymaganej historii ani z blockerów.

Najwyżej dwie generacje na run: pierwsza oraz jedna automatyczna correction. Zachowano deadline całego cyklu, dotychczasowe timeouty prób, limit calls i wspólny koszt sesji. Transport/refusal/deadline/budget nie otrzymują dodatkowej trzeciej generacji. Po nieudanej correction run ma `needs_recovery`, semantyczna delta wynosi zero, nie ma publikacji pytania i źródło użytkownika pozostaje zapisane. Jawny manual resume zachowuje rootStep, wersje, slots i koszt poprzednich attempts.

## 5. Lifecycle i idempotencja

Attempt przechowuje lifecycle reserved/rejected/corrected/applied/superseded. `needs_recovery` jest stanem run/step, a nie dodatkowym stanem semantycznym w LPM. Historyczna odrzucona wersja pozostaje w ledger; przyjęcie lub retirement kolejnej wersji tego slotu jest zapisane w późniejszym attempt.

Retirement usuwa tylko nieprzyjęte pytanie z pending/requiredInteractions. Nie odejmuje questionCount ani deliveredInteractions, nie usuwa opublikowanej interaction i nie czyści relation blockers. Także nieudana correction może wycofać wadliwe opcjonalne pytanie, pozostawiając żywe understanding do recovery. Cztery odrzucone QuestionItems poprawione przez model do trzech publikują dokładnie trzy pytania, bez pending czwartego.

Nowe źródło supersede nieprzyjęty run/slots, zachowując blockers w istniejącym step. Naprawa jest przyjmowana przez istniejący mechanizm tej samej relation operation identity. Test obejmuje pominięcie relacji, reopen SQLite, dziesięć nowych źródeł, zachowanie starego oryginału w context i przyjętą naprawę z nową symboliczną nazwą pod tym samym opId.

Zakończony run pod tym samym commandId jest odczytywany z SQLite bez API i bez nowego eventu; receipt jest dostępny przez istniejący Gateway. Retry run z aktywną rezerwacją nie powtarza wywołania modelu. Po crash przed API trwale zarezerwowane wywołanie pozostaje zużyte/niepewne i wymaga jawnego recovery, zgodnie z istniejącym budżetem.

**Wyścig wykryty przez regresję:** dwa jednoczesne wznowienia po begin mogły otrzymać ten sam cached reserve receipt i oba uruchomić API. Reserve commandId nadal jest stabilny, ale każde wykonanie ma losowy server-owned `reservationId`. Przegrane wykonanie otrzymuje konflikt i odczytuje zapisany run zamiast uruchamiać API albo zapisywać failure niszczący wynik zwycięzcy. Test zamraża zegar, aby jednakowe timestampy nie maskowały problemu.

Właścicielstwo/credentials i autoryzacja Gateway/repository nie zostały zmienione; obcy owner jest odrzucany przed begin/API.

## 6. Testy i odtworzenie V-Clampy

Końcowe wykonania:

| Sprawdzenie | Wynik |
|---|---|
| 13 plików unit LPM i istniejących regresji UI/routingu/reportu | **193 PASS, 1 TODO** |
| 5 plików integracji Gateway/file SQLite | **95 PASS** |
| Nowe unit B3 — registry/request | **9 PASS**, zawarte wyżej |
| Nowa integracja semantic Controller | **32 PASS**, zawarte wyżej |
| Regresje B1 schema/Compiler/pure boundary | **20 + 25 + 10 PASS**, 1 TODO B5 |
| Admission B2 | **29 unit + 8 integracyjnych PASS** |
| Niezmienione odpowiedzi drugiego live | **17 unit PASS** |
| `tsc -p tsconfig.lpm-runner.json --noEmit` | **PASS** |
| Strict TS nowych tests/fixture bez emit | **PASS** |

Nie sumować podzbiorów drugi raz. Łącznie **288 zaliczonych testów**, jedno niezaliczone TODO: wspólna historyczna projekcja PROPOSE B,A → reload → „ten drugi”. Dawne controller/HTTP fixtures używają testowo przypiętego v3; ich zaliczenie nie jest dowodem nowego semantic UI.

```sh
npx vitest run tests/unit/problemLpm*.test.ts tests/unit/lpmUiOperationFlow.test.ts tests/unit/lpmSessionReport.test.ts tests/unit/lpmDevRouting.test.ts tests/unit/lpmDevLauncher.test.ts
npx vitest run --config vitest.lpm.config.ts
npx tsc -p tsconfig.lpm-runner.json --noEmit
npx tsc --noEmit --strict --skipLibCheck --target ES2022 --module ESNext --moduleResolution Bundler --allowImportingTsExtensions --types node --noUnusedLocals --noUnusedParameters tests/integration/problem-lpm/semanticController.test.ts tests/unit/problemLpmSemanticControllerVersions.test.ts tests/fixtures/problemLpmHistoricalController.ts
```

| Historyczna rodzina błędu | Odtworzenie i wynik |
|---|---|
| Pierwszy live: PROPOSE strategy wskazana jako interaction, brak rzeczywistej propozycji | Autorska semantic rekonstrukcja: goal/thread + PROPOSE + sam response.questions → `MISSING_PROPOSE_DIRECTIONS /response`, zero delty. Complete correction zachowuje goal/thread i tworzy rzeczywisty candidate/directions, bez question/expectation; commit poprawny. To fixture rodziny awarii, nie nowa odpowiedź LLM ani pełny raw pierwszego live |
| Drugi live: offset 494 dla pełnego źródła 808, zależności g1/s1, brak n1, response-only correction | Niezmieniony `problemLpmSecondLive.json` nadal odtwarza obie oryginalne odpowiedzi i ich odrzucenia. Osobna semantic rekonstrukcja przechodzi rzeczywisty Controller: zły dokładny cytat → `QUOTE_NOT_FOUND` z evidence path; brak decision w correction → `MISSING_FIELD /decision`, pusta LPM. Manual complete ASK zapisuje exact całe źródło `[0,808)`, zależności nadaje Compiler, publikuje jedno pytanie |
| Zapis wypowiedzi bez uruchomienia modelu | Autorska rekonstrukcja granicy backendu: jeden append pozostawia 0 runs/pustą LPM; jeden jawny Controller call przyjmuje ASK i jedną interaction, bez drugiego źródła. Nie jest to browser test przycisku |

Nowe semantic fixtures są świadomie przygotowanymi odpowiedziami testowymi. Nie przedstawiono ich jako wyników `gpt-4.1-mini` wygenerowanych na nowym schema. Surowy historyczny fixture drugiego live i jego hashe nie zostały zmienione.

Testy nowej ścieżki obejmują wszystkie strategie, aktualizację istniejącego thread/retain, rzeczywiste request body, begin/restart, v3 resume po reopen, metadata-free request proof, błędny reference/path, jedną correction, nieudaną correction/recovery, malformed scope, limits/deadline/refusal, SQL rollback, retry po utracie odpowiedzi, równoległe reserve, relation blockers i brak ghost pending. Adapter wykonuje swoje prawdziwe `prepare/generate` z podstawionym fetch; sieć OpenAI nie jest używana.

## 7. Nierozwiązane zależności i dalsza weryfikacja

**Blocker B5: accepted history.** Przyjęty manifest directions/confirmation/await_user albo kilku pytań wymaga wspólnej odczytowej projekcji exact historycznych treści, porządku i wersji dla UI i Context Buildera. B3 jej nie tworzy. Następny nowy root po takim rezultacie kończy się `B5_ACCEPTED_RESULT_HISTORY_REQUIRED` przed API. Nie powstaje tymczasowa pamięć, a bieżący matrix nie jest przedstawiany jako historyczna prezentacja użytkownika.

Wyjątek technicznie bezpieczny: pojedyncze immutable pytanie z response.questions jest już w pełni reprezentowane przez istniejący interactionView. Test ASK → odpowiedź użytkownika → DEEPEN przechodzi, z exact replyToInteractionId. Inne postacie zaakceptowanych rezultatów pozostają zablokowane do B5. UI nie otrzymało renderer nowych manifestów/nextAction; zapisanie manifestu nie jest deklaracją jego wyświetlenia.

**B4:** nie wdrożono dry collateral proofs, own/dependency/collateral/unknown classification, metryk distinct roots ani eksportu skutków atomowości. Zapisano minimum potrzebne do przyjęcia/recovery: primary error, wersje, raw, snapshot context, bindings, graf z flagą kompletności, receipt/lifecycle/result. Nie przypisuje się poprawnym nieprzyjętym operacjom wartości semantycznej na podstawie receipt `blocked`.

Pozostaje jawna luka deklaracji wycofania understanding opisana w §4. Nie rozszerzono schema w B3 i nie wywnioskowano wycofania z uzasadnienia modelu.

Live LLM będzie potrzebny do sprawdzenia akceptacji i praktycznego wypełniania strict schema, długości odpowiedzi, latency/kosztu oraz jakości pytań, ważności i odrębności kierunków. Browser E2E będzie potrzebny po implementacji prezentacji B5 do potwierdzenia widoczności wyniku i pełnego UX. Testy SQLite nie dowodzą działania wieloprocesowego hostingu, PostgreSQL/Supabase ani generowania Action Planu. Nic z tych zakresów nie zostało uruchomione ani zadeklarowane jako zaliczone.

Praca zatrzymana po B3. B4/B5 nie rozpoczęto.
