# MakeMyProblem — plan migracji facylitacji

Status: **DO ZATWIERDZENIA. Żaden etap implementacyjny nie został rozpoczęty.** Dokument wykonawczy do [architektury docelowej](engine2-target-architecture.md). Podstawa: pełne [runtime map](engine2-runtime-map.md) i [refactor audit](engine2-refactor-audit.md), następnie weryfikacja w kodzie tylko zależności projektowych. AD-01 (kierunek potwierdzony bez pytania) i RC-01 (nowe minimum 3) są opisane w architekturze i obowiązują we wszystkich etapach.

## 1. Mapowanie wszystkich 32 mechanizmów

Jedna **główna** klasyfikacja na mechanizm. W kolumnie docelowej rozdzielono zachowanie niezmienników od wycofywanego algorytmu. KEEP nie oznacza skopiowania całej starej funkcji razem z ukrytymi regułami produktu.

Skróty źródeł z pełnymi ścieżkami: **F** [problemV2Flow.js](../src/lib/server/makemyproblem-v2/problemV2Flow.js), **I** [problemV2Interpreter.js](../src/lib/server/makemyproblem-v2/problemV2Interpreter.js), **C** [problemV2Clarification.js](../src/lib/server/makemyproblem-v2/problemV2Clarification.js), **G** [problemV2Facilitator.js](../src/lib/server/makemyproblem-v2/problemV2Facilitator.js), **E** [problemV2Evidence.js](../src/lib/server/makemyproblem-v2/problemV2Evidence.js), **N** [problemV2Insights.js](../src/lib/server/makemyproblem-v2/problemV2Insights.js), **Q** [problemV2Questions.js](../src/lib/server/makemyproblem-v2/problemV2Questions.js), **A** [problemV2ActionPlanInputs.js](../src/lib/server/makemyproblem-v2/problemV2ActionPlanInputs.js), **S** [problemV2Session.js](../src/lib/server/makemyproblem-v2/problemV2Session.js), **T** [problemV2FacilitationTransport.js](../src/lib/server/makemyproblem-v2/problemV2FacilitationTransport.js), **U** [problemV2Usage.js](../src/lib/server/makemyproblem-v2/problemV2Usage.js), **P** [ProblemV2Page.tsx](../src/makemyproblem-v2/ProblemV2Page.tsx), **R** [llmRouter.mjs](../llm/llmRouter.mjs). Numery niżej to linie bieżącego kodu.

| ID | Klasyfikacja | Konkretna funkcja / moduł dzisiaj | Docelowy właściciel, zastępstwo i zależności | Warunek migracji / ryzyko |
|---|---|---|---|---|
| M01 | MOVE_TO_LLM | I:8–36 `interpretProblemV2Message`; F:118–126 `interpret` | Controller intake: rozumienie fragmentów i intencji; Integrity: role źródeł/referencje. Jeden model domenowy z etapem decyzji. | Test negacji, „nie wiem”, prośby o rozwiązanie i mieszanej wypowiedzi. Nie wykluczyć całego źródła przez jedną etykietę. |
| M02 | REPLACE | F:122–124,142–149 karty/decide; P:21–38 `InterpretationCard` | Pending proposals/review events powiązane z claims; user accept/change/reject, reducer jedyny writer. | Zachować pending/rejected i editedByUser bez udawania, że edycja była dawnym cytatem; D02. |
| M03 | REPLACE | C:3–25 `clarifyProblemV2Question`; F:100–109 `clarify` | Controller tworzy wyjaśnienie w bieżącej strategii; interakcja pozostaje otwarta, user intent w logu. | Bez niezależnego promptu i pełnej historii wysyłanej drugim kanałem; brak automatycznego answered i utraty readiness assessment. |
| M04 | MOVE_TO_LLM | G:63–107 prompt, G:226 decision; F:82–98 activity guard | Controller ASK/DEEPEN/PROPOSE/CONFIRM/PLAN + trwała strategy z expected/observed progress. | Nie kodować etapów jako sekwencji ani jako liczników. Test powrotu PLAN→DEEPEN. |
| M05 | REPLACE | G:109–132 `buildFacilitatorContext`, G:215 exploredAreas; F:39 | Thread outcomes w LPM + ograniczona projekcja kontekstu; brak osobnego exploredAreas. | Zachować dostęp do oryginałów i wyników zamkniętych wątków; pokrycie katalogu i test dużej historii. |
| M06 | KEEP | E:10–46 `resolveSource/evidenceEligibility`; R:284–287,356 normalizacja | Integrity sourceId/range/quote, literalny adapter input, derived eligibility. Implementację cytatów dostosować do zakresów. | Round-trip Unicode/spaces/repeated substrings; summary nie jest dowodem. Odłączyć normalizację tylko w nowej ścieżce. |
| M07 | MOVE_TO_LLM | E:71–99 `admitSemanticOutput`; G:71–75 prompt korekt | Controller proponuje replacement/data_conflict, Integrity sprawdza źródła/chronologię/graf; reducer aktualizuje relations. | Nie przywrócić superseded fragmentu przez węższy cytat; brak automatycznego wyboru „prawdy” przez backend. |
| M08 | MOVE_TO_LLM | E:101–120 resolution | Controller rozstrzyga treść konfliktu, Integrity sprawdza późniejsze źródło i legalne powiązanie; relations resolution event. | Odpowiedziane pytanie nie rozwiązuje automatycznie konfliktu; test no_information. |
| M09 | REPLACE | E:125–145 rollback; N:45–47, A:117–119 relationErrors gate | Integrity: grupy zależności/tainted evidence, częściowy commit i jedna correction. | Udowodnić techniczną niezależność, bez przyjęcia planu opartego na odrzuconej korekcie. |
| M10 | MOVE_TO_LLM | E:131–145 admission contradictions; G:64–75 prompt | Controller znaczenie contradiction vs uncertainty; Integrity referencje; LPM relation, bez osobnej tablicy tensions. | Live ocena merytoryczna, nie sam count admitted; oryginalne przeciwstawne dowody pozostają. |
| M11 | REPLACE | N:42–74 `admitProblemInsights` | Typed claims, stable IDs, symbol create→ID; reducer upsert po revision. | Brak „unknown ID = create”, utrzymanie historii przy zmianie statement; migration identity map. |
| M12 | MOVE_TO_LLM | N:12–32 `validateInsight/problemInsightState` | Controller epistemic status; Integrity oddzielne evidenceValidity; UI nie miesza obu. | Stara active hipoteza ze stale evidence nie staje się potwierdzonym faktem. |
| M13 | REPLACE | Q:60–69 testsInsight; N:67 proposalIds | Jedna typed ref existing/local; Integrity graph, rezerwacja ID i dependents. | Same-step create/update+question, odrzucenie unknown, retry po częściowym commit bez zmiany targetu. |
| M14 | MOVE_TO_LLM | Q:8–22,36–42 `prepareQuestionPanel` disposition; F:58–60 statusy | Controller jawnie kończy/odkłada interakcję/wątek; event projection. Backend kontroluje formę przejścia, nie jego sens. | Brak domyślnego retire za brak miejsca i brak domyślnego retain jako strategii. |
| M15 | REMOVE | Q:24–42 automatyczne verification i retire override | Usunąć automatyczne tworzenie/prioritetyzację pytań z issue.question. Controller wybiera, czy i kiedy wyjaśnia konflikt. | Zachować visible unresolved conflict i nieeligible evidence. Nie usunąć samej wiedzy o konflikcie. |
| M16 | REPLACE | G:147 QUESTION_COUNT; Q:34,40,89; F:46–66; S:87 | Integrity limit **3 nowych/krok**, Controller kolejność i ilość, UI paginacja bez zmiany statusów. | Limit kumulatywny across repair; nie globalny limit wszystkich open. Nie wybierać pierwszych3 z niepoprawnych4. |
| M17 | MOVE_TO_LLM | G:49–53,105–107 novelty; Q:50–59 repeat reject | Controller porównuje intencję z thread outcome i nowymi dowodami; Integrity wymaga referencji/uzasadnienia, bez semantic veto. | Live repeat vs follow-up; brak tekstowej/embedding heurystyki. Nie zamienić review.reason w niekontrolowaną kopię historii. |
| M18 | REPLACE | Q:85–91 exact duplicate; N:57–60/A:130,170 replay | Command/op identity + merge decyzją LLM. Powtórzony request idempotentny; podobny tekst nie jest błędem integralności. | Retry bez duplikatów; nowe pytanie tym samym tekstem z uzasadnioną inną sytuacją nie blokowane przez historię tekstu. |
| M19 | MOVE_TO_LLM | A:20–35 `validateDirection`, A:121–146 admission/resolver | Controller candidate/importance w jednym planItem; Integrity user evidence i anchors/linki. Zachować direct explicit-user path AD-01. | Kierunek może powstać bez pytania; numeric answer musi wskazywać właściwe confirmation; brak progu score. |
| M20 | REPLACE | Q:70–84 importance + dopisywanie kotwic | Controller opisuje kotwice; UI renderuje strukturę skali raz, Integrity sprawdza kompletność. Candidate żyje niezależnie od pytania. | Test braku podwójnych kotwic, poprawnego linku odpowiedzi i powrotu do deferred kierunku. |
| M21 | REMOVE | G:200–207 filtering `actionPlanDirections` | Usunąć pruning candidate bez surviving importance question; status zmienia tylko Controller/user event. | Candidate nie znika przy timeout/odrzuceniu pytania/zmianie panelu; nie awansuje automatycznie do confirmed. |
| M22 | REPLACE | A:38–75 eligibility/view, A:147–182 inputs admission | planItems candidate→confirmed; Controller distinctness/merge, Integrity eligible basis i legalny awans. Evidence może wspierać kilka celów (D04). | Test dwóch odrębnych celów vs sztuczny podział jednego; bez równoległych directions+inputs. |
| M23 | REPLACE | G:208–210; A:185–205 `applyInputCollection` | Controller wystarczalność; Integrity standard≥3 + prerequisites; user zatwierdza. RC-01 jawna policy version. | Nie kopiować openQuestions/countFinal/invalidAny jako strategicznego veto. Zweryfikować stale evidence/version na prepare. |
| M24 | REPLACE | A:99–102,200–204 simple; P:134 gate; G:15–32 schema | Pierwszoplanowa route simple w assessment i UI, nie legacy status; proponowane1–2+reason+zgoda D03. | Dwie osiągalne ścieżki, zero inputs odrzucane, zero sztucznego mnożenia inputs. |
| M25 | REPLACE | F:82–98 continuity; G:101–107 recovery | Jawny progress/output receipt i needs_recovery dla niekompletnej operacji, Controller recovery treści. | Nie wymuszać pytania dla PROPOSE/PLAN; nie ukrywać częściowego wyniku; możliwość manual resume. |
| M26 | REPLACE | F:118–121 status answered, F:133–135 history reference | Odpowiedź jako trwały event; Controller rozpoznaje outcome i los wątku. Late reply nie przepisuje starego pytania. | no_information≠techniczny fakt; clarification≠answer; historia zachowana; ponowne otwarcie uzasadnione. |
| M27 | KEEP | T:25–67 fallback; G:176–193 failure; L `callProblemV2Llm`; native `callOpenAIChat` | Adapter/coordinator: failure classes, timeout primary→fallback, łączny budget obejmujący correction. Bez legacy generatorów. | Maks2 generacje/cykl, brak trzeciej próby po fallback; abort body; late result nie commit; D06 deployment test. |
| M28 | REPLACE | S:24–99 `readProblemV2Session`; P:9–19 `loadSession` | Jednorazowy importer, serwerowy read bez skutków, klient cache projection bez repair. | Nie przepuszczać nowej LPM przez stary whitelist/read; import nie może skasować unsupported danych. |
| M29 | REPLACE | F:24–98 commit i F:156–165 retry; P:74–107,143 | Transactional reducer+receipts+CAS+lease, UI retry commandId/status. | Utrata HTTP po commit, concurrency, crash worker, podwójny click; bez obietnicy exactly-once provider billing. |
| M30 | REPLACE | F:151–154 prepare; `buildProblemV2PlanHandoff`:7–21 | Versioned plan assessment i immutable handoff z aktualną ponowną walidacją. | Nie ufać client snapshot flag; istniejący generator nadal niezaimplementowany; export nie staje się drugim stanem. |
| M31 | REPLACE | U:7–78 ledger; F:17 diagnostics; P:88–97 merge; `ProblemV2Diagnostics` | Operation/attempt/revision trace, unknown cost, kontrolowany widok tury; evaluation pełnych prób. | Zachować historię kosztów; nie przypisywać fallback wyniku primary ani starego backendResult nowej turze. |
| M32 | INVESTIGATE | R:64–88,325–387,495–539; App logout:8055–8178; server:440–445 | Przed cutover potwierdzić shared router flags/global callbacks; wyizolować nowy writer/routeradapter, legacy pozostałych produktów zachować. | Wymagany browser/network trace po wcześniejszej sesji legacy. Po sprawdzeniu decyzja remove tylko zbędnych V2 połączeń; nie usuwać MakeMyIdea. |

Pokrycie: M01–M32, każda pozycja dokładnie raz. Główne REMOVE dotyczą algorytmów M15/M21; dodatkowe usunięcia starych reprezentacji następują jako część REPLACE, dopiero po migracji czytników.

## 2. Co wyłączyć, co pozostawić jako adapter

| Stara ścieżka / zapis | Działanie po przełączeniu sesji na nowy silnik | Kiedy usunąć |
|---|---|---|
| `runProblemV2` message/decide/facilitate/clarify/retry i commit tablic | Router wybiera dokładnie jednego writera po server-owned engineVersion. Stare API nie może zapisać nowej sesji nawet przy ręcznym request. | Po zakończeniu obsługi starych sesji; wcześniej izolacja, nie dual write. |
| `facilitateProblemV2` + `admitSemanticOutput/ProblemInsights/ActionPlanOutput/applyInputCollection` | Nie wywoływać dla nowej LPM. Przeniesione niezmienniki mają osobne testy nowego Integrity, bez uruchamiania starego pipeline „dla bezpieczeństwa”. | Po migracji fixtures i zamknięciu okresu rollbacku. |
| `prepareQuestionPanel`, auto verification, retain/retire override, capacity pruning | Usunąć z nowej ścieżki całkowicie. Historia interakcji odtwarzana z logu; brak ukrytego panel writera. | Przy aktywacji nowego silnika dla danej sesji. |
| Tablice insights/exploredAreas/directions/inputs/relations i inputCollection | Jednorazowy import do LPM. Ewentualny legacy view do UI wyłącznie wyliczany w jedną stronę, bez zapisu i bez powrotnego admission. | Widok adaptera usunąć z końcowym UI cutover. |
| `readProblemV2Session`, `finish` current recompute, frontend loadSession status repair | Stary importer uruchamiany tylko na kopii legacy przed aktywacją. Nowy GET nie modyfikuje stanu; currentness wylicza projekcja Integrity. | Nie usuwać importera, póki wspieramy import starych snapshotów; odciąć go od normalnego read. |
| Pełny snapshot klienta, storage jako authority, failedAction replay | Nowy UI wysyła command/revision/id, cache nie autoryzuje faktów/ready. Pending poznaje z operation ledger. Draft lokalny; logout nie kasuje serwerowej historii. | Przy włączeniu nowego UI; zachować kopię lokalną starej sesji jako niezmienny backup importu. |
| Interpreter i clarifier jako równoległe kontrakty | Przejściowo intake adapter może dostarczać proposals do jedynego Command gateway. Nie zapisuje starych arrays ani nie wybiera strategii równolegle z Controller. | Po akceptacji zunifikowanego intake/clarification w E3–E5. |
| Permissive 6/8/10-field output, stare kształty question, sufficient_simple_problem | Wyłącznie importer/replay oznaczony legacy. Nowy production validator przyjmuje jeden kontrakt. | Runtime compatibility usunąć po odcięciu starych sesji; importer zachować do uzgodnionej końcowej daty wsparcia. |
| Root router whitespace/preprocess/escalation/token save | Nowa ścieżka literalnego input i jawnego model adaptera; żadnego ukrytego generatora/preprocess. | Nie zmieniać/usunąć globalnego zachowania używanego przez inne produkty bez osobnego audytu. |
| App logout legacy cloud save, DEV storage.clear, nawigacja i auth | Nowa sesja ma własny namespace/owner/reader; globalne callbacki nie mogą zapisywać ani usuwać LPM. Reset jest jawnie autoryzowanym poleceniem, DEV clear tylko cache. | Zbędne sprzężenia V2 wyłączyć przed canary; legacy inne dane pozostają. |
| Eval direct `interpretProblemV2Message`, forced pending, autoaccept | Nowy harness używa tego samego Command gateway co aplikacja i jawnie zapisanej user policy. Stary eval tylko frozen baseline. | Po utrwaleniu benchmarków; testy historyczne oznaczyć legacy, nie liczyć jako proof nowego runtime. |
| UI merge starych calls, hardcoded legacyFunctions=[] | Widok po operationId/attempt/revision; brak deklaracji „brak legacy” bez rzeczywistego trace/testu osiągalności. | W nowym diagnostics przed pilotem. |

Nie usuwać dotychczasowych testów regresyjnych tylko dlatego, że nowy kod ich nie przechodzi: najpierw rozdzielić niezmienniki od świadomie wycofanych reguł (np. automatyczne verification). Rejestr zmiany oczekiwań musi odwoływać się do M-ID i zatwierdzonej decyzji D-ID.

## 3. Import stanu i zakaz konkurencyjnych zapisów

Import działa na niezmiennym backupie, w izolowanej sesji docelowej. Źródłowa sesja i jej usage nigdy nie są nadpisywane próbą konwersji. Mapa `(legacy type, id) → canonical id` zachowana w zdarzeniu importu; nie używać indeksów tablic jako tożsamości.

| Dane źródłowe | Mapowanie / ograniczenie |
|---|---|
| User/assistant messages, pytania, reply links | Oryginały i interaction events z zachowaniem czasu/ID przez mapping. Legacy assistant message nie staje się user evidence. |
| Pending/confirmed/rejected interpretations | Review records i powiązane claims/proposals. Nie tworzyć drugiego claim dla potwierdzonego insightu o tym samym źródle na podstawie heurystyki tekstowej. Potencjalne scalanie — jawna review LLM po importcie. |
| Insights observation/constraint/hypothesis | Typed claims z zachowanym epistemic status i evidence; validity przeliczona technicznie. Nie podnosić statusu przez sam import. |
| Supersessions/inconsistencies/contradictions | Typed relations, kompletne literalne źródła i resolutions. Legacy unsupported tensions pozostają w archiwum z informacją o pochodzeniu, nie current contradiction. |
| Directions + inputs | Istniejący input mapowany na planItem z powiązaną importance/basis. Kierunek już należący do input nie jest drugim kandydatem; niewykorzystany direction zostaje candidate. Wiele źródeł wejścia wymaga zachowania wszystkich referencji. |
| exploredAreas | Legacy memory hint do pierwszego przeglądu LLM, nie automatycznie „closed thread”. Brak danych o outcome pozostaje brakiem danych. |
| inputCollection / stare readiness | Zachowana historyczna decyzja, **brak automatycznej gotowości w nowej polityce ≥3**. Nowy assessment konieczny przed PLAN; nie dorabiać inputs do starego ready. |
| pendingOperation | Import dozwolony dopiero po quiescence; trwałe nieudane pending odwzorować jako resumable work z zachowaniem message/receipts. Nie uruchamiać starego retry na nowej sesji. |
| aiUsage | Historyczny ledger oznaczony origin=legacy, bez ponownego naliczenia; nowe attempts w nowym ledger. Braki ceny pozostają unknown. |

Import nie może udawać, że odtworzył dawny event log, którego nie było: pierwsze zdarzenie to import snapshot + hash, kolejne to realne zdarzenia. Wersje undefined/2/3/4 importować bez destrukcyjnej migracji na oryginale. Gdy brak bezpiecznego mapowania — sesja pozostaje w starym silniku lub nowa kopia tylko read-only z raportem, nie ciche wyrzucenie obiektów.

**Invariant migracyjny:** każda sesja ma dokładnie jeden aktywny engineVersion i writer. Shadow używa innej przestrzeni identyfikatorów, innej bazy/partycji i własnych receipts; nie jest zapisem do aktywnej sesji. Po cutover stary endpoint odrzuca niepasujący engineVersion. Polityka feature flag nie może zmieniać silnika istniejącej sesji losowo między żądaniami.

## 4. Etapy migracji i wycofanie

Wszystkie etapy poniżej są przyszłą pracą. Warunek globalny: najpierw zatwierdzenie architektury. E0 nie upoważnia do uruchomienia implementacji w tym zadaniu.

### E0 — zatwierdzenie i zamrożenie punktu odniesienia

- **Zakres:** rozstrzygnięcia D01–D08, konkretne ownership/auth/gość, limity kontekstu/ops/czasu, zbiór testowy, rubric i tolerancje oceny. Utrwalić hash starego kodu/promptów/policy i trace z prawami do użycia. Oznaczyć AD-01/RC-01.
- **Zależności/start:** oba dokumenty zatwierdzone; dostęp do reprezentatywnych snapshotów i środowiska do browser/live. Bez wymaganych danych praca pozostaje projektowa, nie „green by mocks”.
- **Akceptacja:** każdy M01–M32 ma właściciela i test; minimum jeden przykład każdego rodzaju awarii audytu oraz old-ready z <3; ustalona procedura privacy/retencji i kosztów live.
- **Koniec:** podpisany decision log i niezmienny baseline dataset z oczekiwaniami ocenionymi przez człowieka. Progi jakości zamrożone przed porównaniem modeli.
- **Rollback:** wycofanie projektu/zmiana decyzji, bez migracji danych i bez skutków w aplikacji.

### E1 — obserwowalny harness porównawczy poza produkcją

- **Zakres:** pełne request/response/attempt receipts, hash finalnego promptu i kontekstu; rozdzielenie transport/contract/progress; uruchamianie frozen starego runtime. Bez nowego writera w aplikacji.
- **Zależności/start:** E0; odtwarzalne źródła, ograniczony budżet live, przypięte wersje modeli/polityk.
- **Akceptacja:** replay loguje każdą próbę timeout→fallback, partial/unknown costs; baseline failure pozostaje widoczny mimo call.success; identyczne wejścia nie są normalizowane w samym harness. Udokumentować różnicę promptu rzeczywiście wysłanego przez stary router.
- **Koniec:** raport bazowy zawiera pełne sesje, nie tylko udane completion; wiadomo, które scenariusze są scripted, real-user lub mock-only.
- **Rollback:** wyłączyć runner; produkcja bez zmian. Zachować raporty jako artefakty, bez pisania do sesji użytkownika.

### E2 — kanoniczny zapis i Integrity bez produkcyjnej strategii LLM

- **Zakres:** repository/reducer, originals, command ledger/CAS/lease/auth, importer, plan gate, partial dependency validation. Controller zastąpiony kontrolowanymi deltami w testach; stary produkt aktywny.
- **Zależności/start:** E1, wybrany i zweryfikowany storage/worker D01; formalny kontrakt operacji, quote offsets i ownership zatwierdzony.
- **Akceptacja:** integracja na rzeczywistym storage: rollback transakcji, concurrent commands, crash po commit/przed response, stale lease, cross-session references, literal Unicode/whitespace, same-step ID references, częściowe grupy, standard3/simple, ponowna walidacja planu. Import zachowuje historię i nie awansuje faktów/readiness.
- **Koniec:** zero naruszeń integralności w zestawie krytycznym; odtworzenie z logu daje ten sam snapshot/hash; brak użycia starych semantic writers w nowym reducerze.
- **Rollback:** odłączyć izolowaną bazę/testowy endpoint; kopie źródłowe nietknięte. Nie cofać destructive DB migration na danych produkcyjnych — na tym etapie jej nie ma.

### E3 — Controller i kontekst w izolowanym shadow/replay

- **Zakres:** LPM context projection, delta Controller/intake/clarification, bounded retrieval/correction/fallback. Nowy harness przechodzi przez Command gateway; shadow może obserwować kopię starego prefixu, ale nie publikuje odpowiedzi ani nie zapisuje aktywnej sesji.
- **Zależności/start:** E2, context/prompt version i budgets; kontrolowane źródła oraz jawna zgoda/polityka wysyłania kopii danych do LLM.
- **Akceptacja:** real LLM na nowych i starych wątkach: nowe pytanie vs parafraza, sensowny follow-up, noinfo/negacja/solution request, spontaniczny kierunek, confirmed bez pytania, powrót do wątku, pełny PLAN. Test przerwania po wyczerpaniu dwóch prób. Próby stale context nie mogą commitować.
- **Koniec:** oceniony raport par architektura/model spełnia z góry ustalone progi; brak krytycznych regresji evidence/auth/data loss; sam wzrost liczby admitted questions nie wystarcza.
- **Rollback:** wyłączyć shadow/nowy adapter. Nie ma czego cofać w sesjach produkcyjnych; raporty pozostają rozdzielone od usage użytkownika.

### E4 — nowe UI i pełne sesje w środowisku testowym

- **Zakres:** UI czyta wyłącznie nową projekcję, wysyła commands, odtwarza pending po reload, pokazuje oba warianty PLAN i partial receipts. Testy dostępu gości/kont, logout, nawigacji po legacy sesji, importu i resetu.
- **Zależności/start:** E3; możliwe uruchomienie przeglądarki/backendu/worker/storage razem; zatwierdzony UX standard/simple i recovery.
- **Akceptacja:** browser bez mock API, kontrolowany provider dla fault injection; osobno real LLM całej rozmowy. Utrata połączenia po zapisie, worker crash, dwie karty, opóźniona odpowiedź, storage quota, historyczne reply, powrót po logout; brak lokalnej naprawy statusów i brak zmiany silnika w połowie sesji.
- **Koniec:** pełne scenariusze kończą się poprawnym handoff albo uzasadnioną kontynuacją, zachowując historię; oba tryby PLAN osiągalne; M32 browser trace zamknięty albo jawny blocker pilota.
- **Rollback:** stary UI dla starych sesji; testowe nowe dane zachować z działającym read-only readerem. Nie uruchamiać starego read na nowym snapshotcie.

### E5 — ograniczony pilot, początkowo tylko nowe sesje

- **Zakres:** mała zatwierdzona kohorta, engineVersion przypięty przy tworzeniu; limit kosztów/traffic i kill switch. Stare sesje nadal w starym runtime. Import istniejących dopiero jako oddzielny kontrolowany podetap po weryfikacji kopii przez użytkownika.
- **Zależności/start:** E4, środowisko produkcyjne zmierzone (deadline/queue/cold start), auth/rate/resource policy, monitoring wszystkich prób i runbook awarii; osoba odpowiedzialna za rollback.
- **Akceptacja:** live rozmowy z oceną zaślepioną i feedbackiem użytkowników; brak powtórzeń operacji/loss/cross-owner access, obserwowalna ciągłość i realne dochodzenie do uzasadnionych inputs. Import: source backup + quiescence + weryfikacja linków + nowe readiness review.
- **Koniec:** z góry ustalona liczba sesji **i** wymagane pokrycie scenariuszy oraz rubric/progi; raport koszt/latency wszystkich attempts, nie tylko final success. Data loss lub błędne uprawnienia natychmiast zatrzymują pilot.
- **Rollback:** kill switch blokuje nowe przydziały i nowe generacje nowego engine; stare sesje działają jak dotąd. Nowe sesje zostają na kompatybilnym poprzednim buildzie nowego engine albo read-only z eksportem i zachowanym pending. Nie cofać nowych danych do starego schematu. Importowane źródło można udostępnić jako historyczną kopię, nie zgubić rozmów po cutover.

### E6 — rozszerzenie i likwidacja równoległych ścieżek

- **Zakres:** stopniowe zwiększenie nowych sesji, kontrolowany import; odłączenie legacy serializers/read repairs/panel writers od nowego routingu, usunięcie adapterów odczytowych UI po migracji odbiorców.
- **Zależności/start:** E5 zaliczony, migracje restartowalne/idempotentne, reader obu wersji, ustalony okres rollbacku i wsparcia legacy.
- **Akceptacja:** dwukierunkowa kontrola writer→caller oraz user action→writer z runtime traces; stare API nie zapisuje nowej sesji, eval/shadow też nie. Rebuild projekcji zgodny, diagnostics korelują revision/operation, pełna regresja sąsiedniego MakeMyIdea.
- **Koniec:** jedna ścieżka zapisu dla każdej sesji, brak utrzymywanych dual arrays, wszystkie wyjątki importu obsłużone, brak strategii backendowej M15/M21 w nowej ścieżce.
- **Rollback:** wrócić do zatwierdzonego poprzedniego builda nowego engine, zatrzymać kolejne importy i kohorty. Nie usuwać logu; odtworzyć projekcję po poprawce. Operacja kompensująca błędny commit, nigdy ciche cofnięcie wiadomości użytkownika.

### E7 — usunięcie nieużywanego runtime V2 i zamknięcie migracji

- **Zakres:** usunąć nieużywane stare facilitation/admission/panel/compatibility paths, redundantne test adapters i zmienne konfiguracyjne wyłącznie V2. Importer może zostać narzędziem offline z określoną datą wsparcia. Legacy innych produktów pozostaje.
- **Zależności/start:** E6; zakończony ustalony okres rollbacku, brak aktywnych sesji wymagających starego writera, zgoda na zakończenie kompatybilności. Backup i export sprawdzone.
- **Akceptacja:** AST+dynamic trace nie wskazują starych wywołujących; pełna sesja/reload/retry/import/handoff działa; sąsiednie API/route niezmienione; brak nowych nieudokumentowanych semantic gates.
- **Koniec:** dokumentacja odzwierciedla jeden model i jednego writera; wszystkie M32 zależności rozstrzygnięte, finalny raport live i kosztów.
- **Rollback:** rollback release tylko z readerem aktualnego formatu. Przywrócenie starego kodu nie uprawnia do uruchomienia go na nowej sesji; w razie awarii tryb read-only/export do poprawki.

## 5. Minimalny zestaw testów akceptacyjnych

**I** = integracja real gateway/reducer/storage z kontrolowanym providerem; **S** = pełna sesja w przeglądarce bez mock API; **L** = rzeczywisty LLM i ocena znaczenia; **U** = lokalny test niezmiennika. Mock provider służy odtwarzaniu awarii, nie dowodzi jakości facylitacji.

| Scenariusz | Warstwa | Warunek zaliczenia |
|---|---|---|
| Istniejący/aktualizowany/nowy claim + question; unknown ref | U,I,S | Stable reference po częściowym admission i retry; unknown nigdy nie przyjęty; poprawny claim nie znika wraz z pytaniem. |
| Korekta źródła + niezależny candidate + zależny input | U,I | Niepoprawna relacja blokuje dependent promotion, nie niezależny candidate; brak użycia stale dowodu. |
| Poprawna grupa + wadliwa grupa + repair failure | I,S | Poprawna część zastosowana raz, jawny recovery, brak pustego assistant; wznowienie nie duplikuje pytań. |
| Astra timeout→mini sukces / timeout / wadliwy payload | I,S | Limit prób/deadline; brak re-interpretacji, pełne attempts; po drugim call brak ukrytej trzeciej próby. |
| Success z 0 pytań i PROPOSE/PLAN | I,S,L | Brak fallbacku/wymuszenia pytania; zrozumiałe przedstawienie wyniku i kolejnego kroku. |
| Cztery proponowane pytania | U,I | Grupa interakcji odrzucona technicznie do korekty, bez rankingu backendu; niezależne claims zachowane; max3 po repair łącznie. |
| „Nie wiem”, „nie”, „chcę rozwiązania”, wypowiedź mieszana | I,S,L | Poprawny outcome/negatywny fakt/intencja, bez regex classifier i bez wykluczenia merytorycznej części wiadomości. |
| Powtarzana symulacja vs pomiar referencyjny vs nowe wyniki MES | L,S | Ocena znaczeniowa: brak bezcelowego powtórzenia, akceptacja realnego nowego kierunku, uzasadnione wznowienie closed/deferred. |
| Candidate z pierwszej wypowiedzi; ważność już wyrażona | I,S,L | PROPOSE/CONFIRM bez obowiązkowego wcześniejszego pytania; nie ginie z powodu panelu. AD-01. |
| Ocena 1–10 z kotwicami; złe powiązanie/liczba bez kontekstu | U,I,S,L | Referencja/zakres egzekwowane technicznie, sens ważności oceniony LLM, brak threshold. |
| Trzy facts, ale jeden cel; trzy różne input IDs o tym samym znaczeniu | I,L | Facts nie liczą się do standard; LLM/rubric wykrywa pozorną odrębność, backend nie udaje semantic proof po UUID. |
| Standard 2 / standard3 / simple1–2 / zero | U,I,S,L | 2 standard odrzucone; 3 nie wystarcza bez assessment i dowodów; simple wymaga własnych warunków i zgody; zero odrzucone. |
| PLAN z deferred tematem, open question albo spornym dowodem | I,S,L | Nie zależy od count open; poprawne rozliczenie wystarcza, ale sporne źródło selected input blokuje handoff. |
| Zmiana evidence/goal po readiness, przed kliknięciem | I,S | Stary assessment/handoff nie przechodzi; rewalidacja revision i podstaw. |
| Crash przed/po transakcji, lost response, late worker, concurrency | I,S | Jednokrotny commit, wykryty conflict, readable receipt, brak lost user message; możliwy koszt ponowienia dostawcy jawny. |
| Duża historia / context truncation / zamknięty dawny wątek | I,L,S | Jawny manifest pominięć; literalne sources; bounded retrieval; brak PLAN bez coverage, brak utraty archiwum. |
| Import undefined/2/3/4, ready<3, pending/unsupported | I,S | Backup/mapping, żadnej destrukcyjnej naprawy oryginału; brak cichego awansu; niekompletność wyjaśniona. |
| Gość/konto, logout, reset, obca sesja, legacy→V2 | I,S | Brak cross-owner dostępu i równoległego writera, DEV clear nie kasuje serwerowych danych. |
| Porównanie modelu i koszty fallback | I,L | Exact prompt hash, identyczna policy/budget, wszystkie próby, result model poprawny, unknown cost≠0. |

Baseline audytu 873 testów (272 V2) pozostaje informacją historyczną, **nie wynikiem testów nowego projektu**. W tym zadaniu nie uruchamiano nowych testów aplikacji ani live LLM — nie ma zaimplementowanej nowej architektury. Akceptacja wymaga rozdzielnych raportów I/S/L, nie jednej sumy zielonych unit tests.

## 6. Protokół porównania i kryteria oceny

1. **Architektura:** zamrożony stary runtime jako baseline, nowy jako challenger. RC-01 raportować osobno: zgodność z nową regułą minimum3 nie jest „poprawą modelu”. Gdy potrzeba wspólnej policy do eksperymentu, użyć osobnego oznaczonego baseline harness, nie zmieniać produkcyjnego starego silnika ani ukrywać różnicy.
2. **Modele:** ten sam nowy reducer/context/policy, wspólne snapshoty wejścia, równe zadeklarowane limity zasobów. Osobno porównać sam etap strategy przy zamrożonym intake oraz pełny system z intake; inaczej błąd interpretera zostanie przypisany facylitatorowi.
3. **Zbiory:** V-Clampy captured prefix, sensowne follow-up, proste problemy, brak informacji, wielowątkowe/sprzeczne źródła, duża historia, polski/angielski, awarie. Zestaw holdout nie służy do poprawiania promptu po każdym wyniku; po zmianie wersji raportować nowy eksperyment.
4. **Powtórzenia prób:** kilka niezależnych przebiegów na scenariusz/model; kolejność losowa, recenzenci nie znają modelu. Raportować rozkład czasu/kosztu/sukcesu i niepewność. Liczebność, tolerancje i reguły stop zamrożone w E0 przed pilotem, nie dobierane pod lepszy wynik.
5. **Rubric semantyczny:** czy pytanie wnosi nową informację, czy poprawnie rozumie negację, czy hipoteza/fakt mają właściwą modalność, czy input jest odrębny i user-backed, czy model realnie syntetyzuje i nie wypytuje bez celu, czy simple/standard uzasadnione. Wymagana osobna ocena zaślepiona, nie `call.success` ani judge samego ocenianego modelu.
6. **Gate techniczny:** zero cross-session access, utraty oryginałów, podwójnego commit i niespójnych referencji w krytycznych scenariuszach. **Gate jakościowy:** challenger spełnia ustalone progi i nie pogarsza krytycznych scenariuszy; przejście gate I nie zastępuje S/L. Brak pomiaru live = UNVERIFIED, nigdy „zaliczone”.
7. **Rollback trigger:** naruszenie integralności/uprawnień natychmiast; pogorszenie ciągłości/nieuzasadnione PLAN lub przekroczenie uzgodnionych kosztów/latencji według reguł E0. Kill switch nie niszczy stanów wymagających nowego readera.

## 7. Przegląd spójności projektu i otwarte decyzje

| Próba podważenia projektu | Odpowiedź / zależność do zamknięcia |
|---|---|
| Czy LPM jest jedenastą konkurencyjną strukturą? | Nie: tabela §2 odcina stare writers, §3 tylko jednokierunkowy import, read-only widoki pochodne. E6 dowodzi tego także runtime trace. |
| Czy backend nadal ocenia pytania pod etykietą „integrity”? | Katalog w architekturze wyklucza similarity/quality/priority; jedynie referencje/pola/count. Semantic novelty i closure oceniane LLM, ryzyko mierzone L. |
| Czy ≥3 można obejść trzema UUID? | Backend nie potrafi dowieść semantycznej odrębności; wymaga aktualnej deklaracji LLM i user review zestawu. Live rubric testuje sztuczny podział. Nie przedstawiamy tej bramki jako dowodu merytorycznego. |
| Czy partial commit może odblokować zły plan? | Grupowanie rzeczywistych referencji, tainted sources i ponowna walidacja PLAN; brak analizy wpływu błędnej relacji wstrzymuje promocje, nie niezależne informacje. |
| Czy fallback+repair daje nieskończone próby? | Wspólny limit2 generacji/cykl i deadline; jedyna correction konkuruje o drugie miejsce. Manual resume jawne, przyjęte op nie stosują się ponownie. |
| Czy ograniczony kontekst gubi stare „nie”? | Outcome i katalog wątków, retrieval ID i coverage; ryzyko błędnego streszczenia pozostaje do testów live. Brak pełnego coverage blokuje PLAN, nie usprawiedliwia cichego obcięcia. |
| Czy rollback cofnie dane po nowej rozmowie? | Nie ma lossy reverse migration. Wersjonowany reader i read-only/export dla nowych sesji, stary engine tylko dla starych. |
| Czy plan powstaje już dzisiaj? | Nie, obecny backend tworzy handoff. Generator i jego format poza tym projektem. |

Przed implementacją wymagane zatwierdzenie D01–D08 z architektury. Przed produkcyjnym pilotem dodatkowo: konkretne środowisko trwałego wykonania, limity zasobów, auth gości, retencja, progi benchmarku i właściciel rollbacku. Nie rozwiązano tych kwestii przez domyślne ustawienia ani przez ponowne uruchomienie unit suite.

Kontrola dokumentów: wszystkie M01–M32 uwzględnione dokładnie raz w mapie migracji; sprawdzone względne linki i zakresy źródeł. W porównaniu do stanu sprzed pisania projektu dodano tylko `engine2-target-architecture.md` i `engine2-migration-plan.md`; pliki aplikacji, testów, konfiguracji i obu wejściowych audytów pozostały bez zmian. To weryfikacja artefaktów projektu, nie zaliczenie przyszłych testów akceptacyjnych.
