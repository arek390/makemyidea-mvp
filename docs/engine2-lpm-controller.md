# MakeMyProblem LPM — etap 2: Strategy Controller

Status: zaimplementowany izolowany Controller i terminal; **jakość realnej facylitacji UNVERIFIED**. Weryfikacja: 2026-10-10. Nie wykonano płatnych wywołań ani wdrożenia.

Podstawa: [architektura](engine2-target-architecture.md), [migracja](engine2-migration-plan.md), [etap 1](engine2-lpm-vertical-slice.md). Ich wcześniejsze stwierdzenia „Controller nie istnieje” opisują stan sprzed tego etapu. Domyślny model w tym zadaniu to **gpt-4.1-mini**, zgodnie z bieżącym poleceniem; proponowany wcześniej fallback do Astry nie obowiązuje. D01–D08, AD-01 i RC-01 zachowują znaczenie domenowe. Produkcyjny coordinator, worker i HTTP auth pozostają poza tym etapem.

## 1. Przepływ i odpowiedzialność

```mermaid
flowchart LR
  H[Terminal / przyszłe UI] --> G[Command Gateway]
  G --> DB[SQLite: snapshot + originals + events + receipts]
  H --> C[LpmStrategyController]
  C --> P[Projekcja LPM i źródeł]
  P --> O[OpenAI Chat Completions]
  O --> C
  C --> G
  G --> I[Integrity + reducer]
  I --> DB
```

`LpmStrategyController.run(principal, sessionId, commandId, resumeOf?)` jest komponentem aplikacyjnym, niezależnym od terminala. Gateway pozostaje jedynym writerem. Wywołanie sieciowe odbywa się **po commit rezerwacji, poza transakcją SQL**. Controller nie importuje starego interpretera, facylitatora, routera modeli ani panelu pytań.

Przebieg: odczyt → trwały `begin` → budowa kontekstu → trwały `reserve` z CAS → API → walidacja odpowiedzi → atomowe zapisanie delty i diagnostyki przez `finish`. Przy naprawialnym błędzie jedna korekta przez ten sam model; w przeciwnym razie jawny recovery. Model nie dostaje uprawnienia do zapisania źródeł, zaakceptowania interpretacji za użytkownika ani zatwierdzenia planu.

| Właściciel | Decyzje |
|---|---|
| LLM | ASK/DEEPEN/PROPOSE/CONFIRM/PLAN, sens pytania, nowość informacji, znaczenie negacji, wyniki wątków i wznowienie, kandydaci, semantyczna odrębność i wystarczalność. |
| Integrity/reducer | Cytaty UTF-16, źródła, referencje i revision, zależne grupy, stan review, max3 nowych pytań na rootStep, techniczne warunki standard/simple. |
| Controller/ledger | Identyfikacja logicznego kroku, budżet, rezerwacja, pojedyncza korekta, ochrona przed spóźnioną odpowiedzią, diagnostyka i jawny status. |
| Użytkownik | Oryginalne wypowiedzi, accept/edit/reject interpretacji, znaczenie kierunków, ostateczna zgoda na zestaw/ścieżkę handoffu. |

Nie dodano semantycznej deduplikacji, rankingu pytań, progu importance ani automatycznej kolejności strategii. Renderer terminala pokazuje przyjęte interakcje; ukrycie odpowiedzianego pytania z widoku bieżącego nie usuwa go z historii ani kontekstu modelu.

## 2. Kontrakt LLM i pamięć

Kontrakt transportowy `lpm-controller-1`, prompt `lpm-strategy-1`. Wejście zawiera:

- pełną aktualną kanoniczną LPM, w tym zamknięte/deferred wątki i outcomes;
- pełny rejestr przyjętych interakcji z ID oryginalnych odpowiedzi;
- ostatnią wypowiedź oraz interakcję, na którą odpowiada;
- dosłowne źródła cytowane przez matrycę, wszystkie odpowiedzi na interakcje i ostatnie osiem oryginałów;
- poprzednią strategię i rezultat wcześniejszego uruchomienia, licznik pytań aktualnego kroku;
- przy korekcie: receipt, błędną odpowiedź, przyjęte/pending opIds oraz trwałe blockery;
- manifest pominiętych niepowiązanych starszych źródeł. Nie są usuwane ze storage.

Limit serializowanego pakietu wynosi 64 000 bajtów. Po przekroczeniu następuje `CONTEXT_LIMIT`, bez API i bez cichego przycinania historii czy dowodów. Nie zaimplementowano jeszcze stronicowania ani retrieval. Źródła i historia nie są kopiowane do drugiej pamięci semantycznej; projekcja istnieje wyłącznie dla konkretnego requestu.

Wyjście strict JSON Schema ma dwa pola: `operations` i `expectation`. Strategia jest zwykłą operacją na **jedynym** rekordzie `matrix.strategy`, z `reason`, `expectedProgress`, `observedProgress`, `unresolvedNeeds` i opcjonalnym assessment. Interakcje są operacjami `interaction.create`. Nowa decyzja wymaga jednej operacji strategy; korekta może pominąć już przyjętą strategię.

Transport dopuszcza create/update dla goal, claim, thread, relation, planItem i strategy oraz create dla interaction. Zmiana dotyczy pojedynczego rekordu: strict schema wymaga kompletu pól **zmienianego rekordu**, nie całej matrycy. Wewnętrzny reducer nadal przyjmuje częściowe updates. Zachowano opId, dependsOn, group, lokalne symbole oraz expectedRevision. Referencja jest jednoznaczna: `{kind,id}` albo `{kind,local}`; nie ma indeksów tablic insights.

Prompt nakazuje odróżnić „nie wiem” od negacji, uwzględnić intencję „chcę rozwiązania” oraz rozdzielić fragmenty mieszanej wypowiedzi. Powtórzenia ocenia LLM na podstawie pytań, odpowiedzi i outcomes. Wznowienie wątku wymaga podania przesłanki i nowego evidence. **Obecność instrukcji i test z zaprogramowaną odpowiedzią nie dowodzą, że realny model wykona je poprawnie.**

## 3. Review, kierunki i handoff

Nowe claims/goal nadal wymagają user review. `edit_review` zapisuje nowy oryginał wypowiedzi użytkownika, aktualizuje statement/evidence i zatwierdza jego własne brzmienie; stary oryginał pozostaje niezmienny. `confirm_direction` zapisuje wypowiedź z `aboutPlanItemId`; samo wykonanie komendy **nie** ustawia importance. Znaczenie tekstu interpretuje Controller.

Ścieżka do planu jest osiągalna: pierwsza wypowiedź → kandydat planItem → review podstaw → jawnie wyrażona ważność lub odpowiedź na skalę z kotwicami → LLM aktualizuje ten sam planItem → assessment PLAN → user `prepare_plan`. Model może łączyć kroki, gdy aktualne podstawy już istnieją. Nie trzeba najpierw zadać pytania o kierunek wynikający z wypowiedzi (AD-01).

Standard wymaga co najmniej trzech odrębnych confirmed inputs oraz aktualnego assessment. Simple wymaga 1–2, osobnej semantycznej oceny małej złożoności/wystarczalności i późniejszej jawnej zgody użytkownika. Liczba faktów nie jest readiness. Skala 1–10 nie ma backendowego progu akceptacji; kotwice zapisuje LLM, a score i źródło — użytkownik. Zachowano także istniejącą podstawę contradiction→input.

PLAN nie generuje Action Planu. `prepare_plan` zwraca receipt z zatwierdzonym zestawem i wersjami. Zaległy recovery, nieaktualne źródła/assessment i nierozstrzygnięte blockery integralności nadal blokują ten handoff.

## 4. Trwałość, błędy i wznowienie

`controllerRuns` to **ledger wykonania poza LPM**, zapisany w snapshot i zdarzeniach tej samej transakcyjnej bazy. Przechowuje model/request/hash, rezerwację budżetu, rezultat, usage, koszt, strategię, liczbę operacji, receipt i status. API key pozostaje wyłącznie w pamięci adaptera; nie w request body/ledgerze. Trwałe requesty zawierają dane rozmowy i wymagają takiej samej ochrony jak oryginały.

| Sytuacja | Zachowanie |
|---|---|
| Poprawna delta i dostarczona interakcja | `complete`; dopuszczalne zero pytań, np. notice przy PROPOSE/PLAN. |
| Poprawne nowe karty review bez błędów | `awaiting_review`; nie udajemy zakończenia rozmowy. |
| Sama strategia, bez interakcji i nowych kart | `NO_USER_INTERACTION`; jedna korekta LLM może dostarczyć brakującą interakcję. |
| Wadliwy JSON/struktura, referencja, cytat lub zależność | Oddzielne `response`/`integrity`; maksymalnie jedna korekta. Bezpieczne niezależne grupy zostają zapisane. |
| Nieudana korekta lub brak budżetu | `needs_recovery`; zapisane źródła i przyjęte operacje pozostają. `/retry RUN_ID` jest jawne. |
| Timeout fetch/body, sieć, HTTP error | `transport`, bez automatycznej ponownej próby i bez Astry. Koszt bez usage jest `null`. |
| Odmowa modelu | `MODEL_REFUSAL`, recovery bez automatycznej korekty odmowy. |
| Ten sam commandId ponownie | Zwrócenie zapisanego run, bez kolejnego API. Zmienione resumeOf pod tym ID jest konfliktem. |
| Crash po reserve | Próba i jej konserwatywna rezerwacja pozostają. Po upływie deadline możliwe jawne resume; brak automatycznego workera. |
| Nowa wiadomość podczas API | Stare niedokończone run/step stają się superseded. Spóźniona odpowiedź zapisuje diagnostykę, nie semantyczną deltę. |
| Konflikt revision | CAS nie pozwala zastosować odpowiedzi do innego stanu. Nie następuje niejawne przepisanie oczekiwanej wersji. |
| Przepełniony kontekst | Jawny recovery przed API; historia nie jest tracona. |

Korekta zachowuje rootStepId, opIds, lokalne symbole i łączny limit trzech pytań. Przyjęte operacje nie są modyfikowane w ramach korekty. Nowy tekst unieważnia stare nieprzyjęte propozycje, ale **nie kasuje trwałego blockera błędnej relacji**. Taki blocker można jawnie naprawić przez resume pierwotnego kroku z aktualnym kontekstem i wersjami; test obejmuje tę ścieżkę po ponownym zapisie/odczycie.

Klasy błędów: transport, response, integrity, context, budget, concurrency, execution. Przy każdym wywołaniu dostępne są requested/actual model, czas, finish_reason, input/output/cached/reasoning tokens, nullable estimated cost, proposed/accepted operations, liczba błędów oraz receipt. Brak informacji nie staje się kosztem zerowym.

Ograniczenia techniczne obecnej realizacji:

- Gwarantujemy jednokrotne zastosowanie przyjętych operacji, nie exactly-once naliczenie opłaty przez dostawcę. Timeout może oznaczać pracę już wykonaną po stronie API.
- Maksymalnie dwie generacje na automatyczny cykl. Ręczne resume rozpoczyna nowy ograniczony cykl, nadal pod tym samym rootStep i wspólnym budżetem sesji.
- Ledger nie ma jeszcze jawnej operacji wycofania wadliwej propozycji. Pominięcie failed op nie czyści pending. Np. przy czterech proponowanych pytaniach redukcja listy do trzech przez samo pominięcie czwartego nie kończy recovery. Kolejna wypowiedź rozpoczyna nową decyzję; blockery relacji wymagają osobnej naprawy. Nie dodano automatycznego wyboru pytań.
- Commity metadanych również zwiększają matrixRevision. Opóźniony zapis diagnostyki konkurencyjnej próby może spowodować konserwatywny konflikt nowego requestu. Brak utraty danych, ale nie jest to jeszcze optymalny coordinator wielu workerów.

## 5. Adapter, limity i koszt

Izolowany adapter używa `POST https://api.openai.com/v1/chat/completions`, `store:false`, `stream:false`, `service_tier:default`, strict `response_format:json_schema` i domyślnie `max_completion_tokens:6000`. Bez parametrów reasoning/temperature, SDK retries ani globalnego routera. Model jest konfigurowalny; kompatybilność dowolnego innego modelu z tym endpointem/schema nie jest obiecywana.

Obsługę Chat Completions/Structured Outputs i parametry sprawdzono w oficjalnej dokumentacji: [gpt-4.1-mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini), [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=chat), [Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create). Akceptacja konkretnego requestu przez konto pozostaje UNVERIFIED bez live call.

| Limit domyślny | Wartość i zakres |
|---|---|
| Cykl | 45 s, w tym 5 s rezerwy na zapis/zwrot. |
| Pierwsze API / korekta | 25 s / 15 s, dodatkowo ograniczone pozostałym czasem cyklu. Ten sam deadline obejmuje fetch i treść odpowiedzi. |
| Generacje | Maksymalnie 2 na cykl; korekta tylko błędu technicznego. |
| Budżet sesji | Maksymalnie 6 wywołań i $0.25, włącznie z wcześniejszymi zapisanymi próbami. |
| Kontekst / output | 64 000 bajtów pakietu / 6000 output tokens. |

Limity czasu i rozmiarów są konfigurowalne przez `ControllerLimits`/opcje providera; runner eksponuje model, stawki i budżet wywołań/kosztu. Jest to lokalny harness, a nie gwarancja SLA funkcji Vercel. Blokada SQL, opóźnienie procesu czy awaria dysku mogą przekroczyć rezerwę końcową.

Stawki mini według podanej strony modelu: input $0.40, cached input $0.10, output $1.60 / milion tokenów. Koszt w diagnostyce jest estymacją z usage i zapisanych stawek, nie odczytem faktury. Nieznany model wymaga jawnych stawek. Nieznany actual model lub niepełne usage oznacza `null`.

Przed API rezerwowane jest oszacowanie konserwatywne: bajty całego requestu (w tym schema), dodatkowy zapas 16 384 jednostek wejścia oraz maksymalny output. Do kolejnego preflight przy znanym usage używany jest oszacowany koszt; przy braku danych pozostaje rezerwacja. Restart jej nie zeruje. Ten mechanizm ogranicza wywołania według skonfigurowanych stawek; nie stanowi niezależnego od zmian cen twardego limitu rozliczeniowego u dostawcy.

## 6. Terminal i testy live

Pomoc/tryb bez płatnych wywołań:

```sh
npm run lpm:chat -- --help
npm run lpm:chat
```

Sesja live wymaga jawnego uruchomienia i klucza w środowisku. Aktualizacja w etapie interfejsu developerskiego: runner wczytuje wybrane ustawienia LPM i `OPENAI_API_KEY` z `.env` / `.env.local`, z pierwszeństwem środowiska procesu. Nie importuje flag wdrożenia z tych plików. Szczegóły: [interfejs lokalny](engine2-lpm-dev-ui.md).

```sh
node scripts/run-lpm.mjs --enable-live --max-calls 6 --max-cost-usd 0.25
```

Domyślne pliki: `data/problem-lpm.sqlite` oraz `data/problem-lpm-identity.local`. Nowe pliki mają 0600; tożsamość gościa jest odczytywana przy wznowieniu i nie jest drukowana. Nie wolno usuwać jej, chcąc zachować dostęp do sesji. Runner pokazuje komendę wznowienia; dodaj `--enable-live` i limity, aby ponownie zezwolić na API. Bez tej flagi odczyt/zapis lokalny działa, a Controller jest wyłączony.

Komendy: `/answer ID TEKST`, `/score ID 1..10`, `/confirm PLAN_ITEM_ID TEKST`, `/accept ID`, `/reject ID`, `/edit ID TEKST`, `/next`, `/retry RUN_ID`, `/plan standard`, `/plan simple yes`, `/show`, `/history`, `/matrix`, `/diag`, `/quit`. Po review użytkownik uruchamia `/next`; zatwierdzanie kart nie powoduje ukrytych płatnych wywołań. Zwykła wypowiedź jest zapisywana dosłownie, a następnie — tylko w trybie live — uruchamia Controller.

Pierwszy ograniczony smoke live:

```sh
node scripts/run-lpm.mjs --enable-live --scenario vclamp --once --max-calls 2 --max-cost-usd 0.10
```

Analogiczne scenariusze: `simple` i `contradiction`. Każdy tworzy nową sesję i jawnie oznaczony syntetyczny **prefix ewaluacyjny**, wyświetla rubric i wykonuje jeden cykl. Nie tworzy fikcyjnych odpowiedzi na pytania. Aby ocenić rozmowę wieloturową, pomiń `--once` albo wznów wskazaną sesję; dalsze odpowiedzi wpisuje człowiek. `npm run lpm:live -- --enable-live ...` jest skrótem trybu `--once`.

W ocenie live zapisać sessionId, wersję promptu/kontraktu, requested/actual model, wszystkie próby i koszty, a osobno ocenę człowieka:

1. V-Clampy: sensowna propozycja kierunków po wypowiedzi mieszanej; kontekstowe „nie”, „nie wiem”, „chcę rozwiązania”; brak powtarzania braku MES; sensowne pogłębienie i wznowienie po nowym wyniku.
2. Simple: brak sztucznego mnożenia kierunków, uzasadniona mała złożoność, review i odrębna zgoda; osiągalny PLAN handoff.
3. Sprzeczność: dwie rzeczywiste podstawy konfliktu wymagań, brak mylenia z brakiem danych, kierunek oparty na tych podstawach.

Wynik „JSON przyjęty” raportować niezależnie od jakości strategii i osiągniętego postępu. Zmienność modelu wymaga kilku kontrolowanych przebiegów z porównywalnymi wypowiedziami; nie zastępuje jej liczba unit tests.

## 7. Wyniki weryfikacji

| Warstwa | Wynik | Co potwierdza / czego nie potwierdza |
|---|---|---|
| `npm run test:unit` | **922/922**, 55 plików | W tym 16 testów nowego adaptera/kontekstu/schema i izolacji. Sieć stubowana. Zachowane testy MakeMyIdea/Engine 2. |
| `npm run test:lpm:integration` | **39/39** | 17 testów storage etapu 1 + 22 Controllera. Rzeczywiste plikowe SQLite, Gateway, transakcje, reopen/replay, CAS i ledger; odpowiedzi providera kontrolowane w testach. |
| Smoke terminala, dwa osobne procesy | **PASS** | Zapis oryginału, restart, odczyt tej samej sesji, prywatne pliki, brak prób providera w trybie offline. |
| `npm run build` | **PASS** | Istniejące ostrzeżenie o wielkości bundle. Osobna kompilacja runnera również PASS. |
| Browser E2E | **Nie uruchamiano w etapie 2** | Nie ma nowego UI ani trasy produkcyjnej. |
| Live API / jakość modelu | **NOT RUN / UNVERIFIED** | Czas i koszt rzeczywistych wywołań: nie dotyczy; nie raportujemy nieznanego kosztu jako 0. |

Nowe integracje obejmują tworzenie i aktualizację LPM, hipotezę i pytanie w tym samym kroku, kandydat bez wcześniejszego pytania, contextual replies, wznowienie zamkniętego wątku, ważność, standard/simple, wadliwy JSON i referencję, częściowy commit, jedną korektę, odmowę, timeout, budget, crash po rezerwacji, równoczesne starty, spóźniony wynik, ręczne resume i trwały blocker po nowej wypowiedzi. Testy „nie wiem/nie/chcę rozwiązania” dowodzą przekazania kontekstu i zastosowania **zadanej** decyzji modelu, nie jego zdolności do samodzielnego wybrania tej decyzji.

Testy uruchomiono na dostępnym lokalnie Node **20.19.0**; repo deklaruje Node **24.x**. Powtórzenie na docelowym Node 24 i platformie produkcyjnej jest UNVERIFIED, pomimo lokalnego sukcesu kompilacji i rzeczywistego SQLite.

## 8. Pliki tego etapu i konieczne rozszerzenia kontraktu

| Pliki | Zmiana |
|---|---|
| `src/lib/server/problem-lpm/controller.ts` | Orkiestracja, limity, jedno wywołanie i opcjonalna korekta. |
| `src/lib/server/problem-lpm/controllerTypes.ts`, `controllerLedger.ts` | Trwały protokół wykonania i atomowy commit diagnostyki/delty. |
| `src/lib/server/problem-lpm/controllerContext.ts`, `controllerPrompt.ts`, `controllerSchema.ts` | Projekcja, instrukcje i ścisły kontrakt delty. |
| `src/lib/server/problem-lpm/controllerProvider.ts` | Izolowany rzeczywisty adapter OpenAI. |
| `src/lib/server/problem-lpm/model.ts` | Opcjonalny ledger poza LPM, source→planItem, status superseded. |
| `src/lib/server/problem-lpm/gateway.ts` | Wewnętrzny recordController; user edit_review/confirm_direction; guard recovery przed handoffem. |
| `src/lib/server/problem-lpm/reducer.ts` | Replay diagnostyki oraz unieważnienie niedokończonego kroku po nowym źródle, bez kasowania dowodów i blockerów. |
| `src/lib/server/problem-lpm/auth.ts`, `integrity.ts`, `repository.ts`, `sqliteRepository.ts` | Wyłącznie jawne rozszerzenia `.ts` w lokalnych importach dla kompilowanego Node ESM; bez zmiany reguł integralności/storage. Analogiczna zmiana importów w model/reducer/gateway. |
| `scripts/run-lpm.mjs`, `scripts/lpmRunner.ts`, `scripts/lpmScenarios.ts` | Terminal, kompilacja startowa i jawne prefixy/rubric live. |
| `tsconfig.lpm-runner.json`, `package.json` | Kompilacja izolowanego runnera i skrypty lpm:chat/lpm:live. test:lpm:integration pochodzi z etapu 1. |
| `tests/unit/problemLpmController.test.ts`, `tests/integration/problem-lpm/controller.test.ts` | Nowe testy deterministyczne adaptera i integracji na prawdziwym storage. |
| `docs/engine2-lpm-controller.md` | Ten raport. |

Nie zmieniono w tym etapie kodu produkcyjnej facylitacji Engine 2, konfiguracji globalnych modeli ani testów poprzedniego etapu. Istniejące wcześniej zmiany workspace w innych plikach nie są częścią tej implementacji. Nie dodano zależności npm ani migracji SQL; dodatkowe dane mieszczą się w istniejącym event/snapshot kontrakcie JSON. Odtworzenie starszej sesji bez controllerRuns jest obsługiwane.

## 9. Gotowość i UNVERIFIED

**Controller jest gotowy technicznie do jawnych, limitowanych testów live z terminala na trwałym lokalnym storage. Nie ma jeszcze dowodu skutecznej wieloturowej facylitacji realnego modelu.** Gotowość techniczną wspierają także rzeczywiste transakcje/restarty i smoke procesów, a nie tylko unit tests.

Przed produkcyjnym wykorzystaniem pozostają: live akceptacja schema/latencja/quality, długie sesje i retrieval, jawne wycofywanie wadliwych propozycji, wydajność rosnącego ledgeru requestów, runtime Node 24, trwały worker/coordinator i PostgreSQL, HTTP auth/gość oraz retencja danych. SQLite zachowuje wcześniejszy zakaz użycia na Vercel. Nie włączano żadnej pracy po zakończeniu requestu HTTP.

Końcowy przegląd szczególnie sprawdził: trwałość rezerwacji po crash, brak powtórnego API przy tym samym commandId, konflikt nowej wypowiedzi ze spóźnionym wynikiem, zachowanie blockera relacji mimo superseded, korektę brakującej interakcji przez LLM, atomiczność PLAN i diagnostyki oraz rozróżnienie błędnego provider JSON od transportu. Otwarte ograniczenia wymieniono jawnie powyżej.
