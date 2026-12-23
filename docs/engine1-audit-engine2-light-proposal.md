# Audyt Engine 1 i propozycja Engine 2 Light

Data: 2026-10-11. Zakres: aktualny lokalny kod, również istniejące zmiany niezatwierdzone w Git. Raport opisuje implementację w workspace, nie potwierdza wersji wdrożonej na produkcji.

**Rekomendacja:** dla opisanego produktu wystarczy niezależny silnik oparty na trwałej historii rozmowy, wersjonowanej pamięci roboczej z trzema kolumnami i osobnym przygotowaniu Action Planu. Nie ma wykazanej potrzeby utrzymywania grafu claims–relations–threads–planItems. Prostota będzie jednak wynikać ze zmiany modelu danych i zakresu gwarancji, nie z samego skrócenia promptu.

Historia przechowuje dokładnie to, co użytkownik napisał i co zobaczył. Matryca jest korygowalnym podsumowaniem tej historii. Backend zapewnia trwałość, autoryzację, kolejność, idempotencję i limity. LLM odpowiada za interpretację, wybór kolejnego kroku i merytoryczną ocenę gotowości.

To rekomendacja architektoniczna. Analiza kodu nie dowodzi, że konkretny model będzie dobrze facylitował rozmowę lub tworzył wartościowe plany. Do tego potrzebne są oceniane rozmowy live.

Oznaczenia w raporcie: **Fakt** oznacza zachowanie potwierdzone kodem; **Ocena** — wniosek z tego zachowania; **Projekt** — propozycję dla Light. Nie uruchamiano płatnego API, przeglądarki ani nowego serwera. Nie zmieniano aplikacji.

## A. Mapa rzeczywistego działania Engine 1

### A1. Gdzie znajduje się silnik i co oznacza matryca

**Fakt.** Znaczna część sterowania Engine 1 pozostaje w [src/App.tsx](../src/App.tsx). [Engine1Container](../src/engine1/Engine1Container.tsx) i [Engine1App](../src/engine1/Engine1App.tsx) otrzymują stan oraz działania przez props. Sam katalog `src/engine1/` nie zawiera całej logiki produktu. Wspólne handlery serwera obsługują klasyfikację, pytania, gotowość i raport.

Model matrycy ma trzy wiersze: `world`, `product`, `elements`, oraz trzy kolumny: `as_is`, `not_working`, `should_be`. Mapowanie na A1–C3 wykonują `getCellId` i `groupItemsByCell` w [cellMapping.ts](../src/report/cellMapping.ts). Brak prawidłowego wiersza lub kolumny oznacza wpis nieprzypisany.

Kod obsługuje również `column_first`: klasyfikowana jest kolumna, a wiersz zostaje ustalony na `product`/B. Backend wybiera wariant przez `SEED_CLASSIFICATION_MODE`, frontend przez `VITE_SEED_CLASSIFICATION_MODE`; domyślny wariant klasyfikacji backendu to `full_3x3`. Źródła: `resolveSeedClassificationMode` w [seedAnalysis.js](../src/lib/server/seedAnalysis.js), ustawienia oraz `useColumnFirstSeedMode` w `App.tsx`. Nie sprawdzano wartości produkcyjnych zmiennych środowiskowych; istnienie wariantu nie dowodzi, że jest aktywny na produkcji.

```mermaid
flowchart TD
    U[Wpis lub brief użytkownika] --> C[Klasyfikacja / ekstrakcja przez LLM]
    C --> B[board_items: tekst, pozycja matrycy, kontekst pytania]
    C --> N[Brak klasyfikacji: pozycja może pozostać pusta]
    N --> B
    B --> Q[UI wybiera perspektywę i prosi o pytanie]
    Q --> L[LLM generuje pytanie; walidacja / naprawa / fallback]
    L --> U
    B --> H[Heurystyczny wskaźnik gotowości w UI]
    B --> R[Osobna opisowa ocena LLM]
    H --> A[Użytkownik uruchamia raport]
    R --> A
    A --> V[Uzupełnienie klasyfikacji i zapis do chmury]
    V --> T[Podsumowanie, sprzeczności TRIZ i decyzje]
    T --> D[Wybory użytkownika]
    D --> P[Generowanie / aktualizacja planu]
```

Strzałki z ocen gotowości oznaczają informację dla użytkownika, nie automatyczne przejście po przekroczeniu progu.

### A2. Wpis → dane matrycy

| Etap | LLM | Frontend i backend | Format oraz blokady | Konkretne wejścia w kodzie |
|---|---|---|---|---|
| Zwykły wpis swobodny | Proponuje klasyfikację poprzez mechanizm analizy seed | UI zapewnia sesję, pobiera klasyfikację i zapisuje oryginalny tekst jako wpis; pozycja może być `null` | Niepusty tekst, sesja, autoryzacja i rozliczenie; brak klasyfikacji nie musi blokować zapisu | `handleEnginePreviewAdd`, `classifyFreeEntryWithSeedMechanism`, [App.tsx:5297](../src/App.tsx#L5297), [App.tsx:6108](../src/App.tsx#L6108); [api/board-items.js](../api/board-items.js) |
| Wpis w wybranej perspektywie / odpowiedź na pytanie | Klasyfikuje w dozwolonej perspektywie | UI ogranicza dopuszczalne komórki, zachowuje kontekst pytania; dla odpowiedzi facylitowanej istnieje fallback do B i aktywnej kolumny | `classifications[]`, `suggestedCellId`; wynik spoza dozwolonego zakresu nie staje się dowolną pozycją | `classifyFacilitatedEntryWithinPerspective`, [App.tsx:5245](../src/App.tsx#L5245) |
| Początkowy brief | Wydobywa wpisy, następnie je klasyfikuje | UI zapisuje wygenerowane wpisy osobnymi wywołaniami; obsługuje częściowy sukces | Brief: limit 1000 słów, minimum 25 znaczących słów i 3 różnych; wynik: `entries[]` zawierające tekst i kod komórki | `submitEngineInitialBrief`, [App.tsx:6455](../src/App.tsx#L6455); `analyzeSeedLikeText`, [seedAnalysis.js:904](../src/lib/server/seedAnalysis.js#L904); [constants.ts](../src/engine1/constants.ts) |
| Zmiana istniejącego wpisu / przypisania | Może ponownie klasyfikować zmieniony tekst | UI oznacza nieaktualną klasyfikację, umożliwia przenoszenie wpisu i zapis aktualizacji | `classificationDirty`, pozycja matrycy, identyfikator wpisu; przed raportem klasyfikacja musi być aktualna | `saveEngineItem`, `moveEngineEntryToSection`, `fillNaAssignments` w [App.tsx](../src/App.tsx); [cloudBoardItems.ts](../src/lib/cloudBoardItems.ts) |

**Fakt.** Utrwalany wpis ma m.in. `session_id`, `text`, `matrix_row`, `matrix_col`, `question_id`, tekst pytania, `entry_type`, kolejność i daty. Endpoint `board-items?action=upsert` obsługuje zapis wpisu, weryfikację użytkownika i rozliczenie. Nie wymaga przedstawienia grafu dowodów, strategii ani operacji tworzącej interakcję.

**Fakt.** `analyzeSeedLikeText` obejmuje normalizację i deduplikację wyników, ekstrakcję, klasyfikację, ponowienia/escalation oraz zależne od ścieżki fallbacki. Wpisy o niepewnej klasyfikacji mogą pozostać nieprzypisane. To bardziej tolerancyjny przepływ niż admission LPM, ale nie jest to jeden prosty prompt bez dodatkowej logiki.

**Fakt.** Brief jest zapisywany również jako `initialBriefRaw` w payloadzie `user_sessions`: `persistInitialBriefToUserSessionPayload`, [App.tsx:6425](../src/App.tsx#L6425). Ten zapis jest osobnym krokiem; błąd odczytu powoduje wyjście, a wynik aktualizacji nie jest jawnie sprawdzany przez tę funkcję. Nie daje to gwarancji wspólnego, atomowego zapisu pełnego briefu i wszystkich wyekstrahowanych wpisów.

**Ocena.** Warto zachować możliwość zapisania materiału mimo nieukończonej interpretacji. Nie należy natomiast kopiować ekstrakcji do wielu niezależnie zapisywanych wpisów jako podstawowego mechanizmu pamięci czatu. W Light najpierw powinien powstać trwały, oryginalny komunikat użytkownika.

### A3. Stan matrycy → kolejne pytanie

**Fakt.** Główny przepływ UI prowadzi przez `activateFacilitationPrompt` w [App.tsx:5350](../src/App.tsx#L5350) do `/api/coach?action=suggest`; wewnętrzna akcja to m.in. `PERSPECTIVE` lub `DEEPEN`. `getSessionContext` w [App.tsx:3075](../src/App.tsx#L3075) przekazuje wpisy, kontekst pytań i odpowiedzi, język, nazwę sesji oraz metadane ostatniej komórki. Do żądania dochodzi historia zadanych pytań.

Frontend wybiera/utrzymuje perspektywę i uruchamia pytanie także na podstawie sygnałów interakcji. Istnieją heurystyki krótkich wpisów, bezczynności, serii wpisów i cooldownu. Nie jest to autonomiczny Controller, który za każdym razem wybiera między ASK, PROPOSE i PLAN na podstawie całej rozmowy.

Backend w [coachSuggest.js](../src/lib/server/handlers/coachSuggest.js):

- `resolveTargetArea` ustala obszar z `requestedPerspective`, trybu i metadanych; fallback to `not_working`.
- `buildContextualQuestionPrompt` żąda jednego pytania odnoszącego się do materiału i zadanej perspektywy.
- `parseContextualQuestionResponse` i `validateContextualQuestionPayload` sprawdzają strukturę oraz tekst.
- `buildContextualFallbackQuestion` dostarcza pytanie zastępcze w przewidzianych ścieżkach niepowodzenia/wyłączenia AI.
- `buildContextualQuestionObject` tworzy obiekt pytania i metadane używane przez UI oraz historię zadanych pytań.

Format odpowiedzi obejmuje `question`, `target_area`, `reason`, `contradiction_signal`. Walidacja wymaga m.in. zgodnego obszaru, pojedynczego pytania, odpowiedniego zakończenia, braku niedozwolonego formatowania i braku bliskiego powtórzenia. Kod zawiera tekstowe porównanie podobieństwa oraz kontrolę prawdopodobnego języka. Niepowodzenie może wywołać naprawę przez LLM, a potem fallback. Frontend również obsługuje błędy i powrót do swobodnego wpisywania.

**Fakt.** W repozytorium istnieje osobny `handleEngineNextQuestion` w [engineNextQuestion.js](../src/lib/server/handlers/engineNextQuestion.js), korzystający z katalogu pytań i selektora. Nie jest to endpoint wywoływany przez opisany wyżej aktywny przepływ `activateFacilitationPrompt`. Nie należy przypisywać wyboru pytań z CSV całej aktualnej facylitacji Engine 1.

**Fakt.** Kontekst nie jest pełnym, niezmienionym transkryptem. `normalizeBoardEntryForLlm` w [llmBoardEntryContext.js](../src/lib/server/llmBoardEntryContext.js) zachowuje związek pytanie–odpowiedź, lecz normalizuje whitespace i ogranicza długość tekstów. `getSessionContext` używa limitów 280 znaków odpowiedzi i 260 znaków pytania.

**Ocena.** Najcenniejszy wzorzec to interpretowanie krótkiej odpowiedzi razem z pytaniem. Selekcja obszaru w UI, automatyczne pytania zastępcze i backendowe filtry podobieństwa nie są koniecznymi składnikami Light.

### A4. Braki informacji → gotowość

**Fakt.** Istnieją dwie osobne oceny, aktywowane flagami `VITE_ACTION_PLAN_READINESS_ENABLED` i `VITE_ACTION_PLAN_READINESS_LLM_ENABLED`:

| Ocena | Odpowiedzialność | Dane i reguły | Blokowanie |
|---|---|---|---|
| Heurystyka | Frontend, `actionPlanReadinessHeuristic` w [App.tsx:7021](../src/App.tsx#L7021) | Niepuste wpisy oraz obecność trzech kolumn. Wynik `min(100, liczba_wpisów × 12 + pokrycie × 18)`, ograniczony do 49 przy mniej niż 3 wpisach `not_working` i do 74 przy mniej niż 5 | Wpływa na wskazówki i wskaźnik; nie jest progiem autoryzującym raport |
| Ocena opisowa LLM | `fetchActionPlanReadinessLlm` oraz `handleActionPlanReadiness` | Maksymalnie 15 znormalizowanych wpisów z kontekstem pytań. Wynik: `summary`, `howToBoost`, `biggestBoostRightNow`, opcjonalny `qualityLevel` i pola pomocnicze | Zbyt mało materiału oznacza brak pełnej oceny LLM; błąd daje fallback opisu, nie usuwa wpisów |

Źródła: [actionPlanReadiness.js](../src/lib/server/handlers/actionPlanReadiness.js), [App.tsx:7208](../src/App.tsx#L7208). Prompt LLM ocenia ugruntowanie obecnego stanu, konkretność problemów, testowalność rezultatu, kompromisy i wystarczalność materiału. Parser toleruje niektóre odchylenia opakowania JSON; UI wykorzystuje częściowy fallback pól opisu.

**Fakt.** W [Engine1App.tsx:1670](../src/engine1/Engine1App.tsx#L1670) `finalScore` pochodzi z heurystyki, także przy dostępnej odpowiedzi LLM. „Znaczący wpis” w obliczeniu oznacza przede wszystkim niepusty tekst, nie potwierdzoną jakość informacji.

**Ocena.** Nie można na podstawie wskaźnika stwierdzić, że Engine 1 mierzy semantyczną gotowość. LLM dostarcza opis, licznik daje wynik liczbowy, użytkownik uruchamia dalszy etap. Light nie powinien dziedziczyć progów 3/5 wpisów ani punktacji pokrycia.

### A5. Gotowość → raport → plan

**Fakt.** Przycisk tworzenia raportu wywołuje `handleReportNavigation`, następnie `generateActionPlan` w [App.tsx:7576](../src/App.tsx#L7576). Pomimo nazwy ta funkcja inicjuje raport i nawigację do `/report`; nie oznacza automatycznie ukończenia końcowego planu.

W zalogowanej ścieżce następują: zapis etykiet, próba uzupełnienia brakującej/nieaktualnej klasyfikacji, ponowna kontrola klasyfikacji, zapis wpisów w chmurze, `ensureReportExists` i otwarcie raportu. **Nadal nieprzypisany lub nieaktualnie sklasyfikowany wpis blokuje tę ścieżkę**, niezależnie od gotowości merytorycznej. `goToActionPlan` jedynie otwiera istniejący raport.

| Etap | LLM | Backend / UI | Format i blokady | Źródło |
|---|---|---|---|---|
| Utworzenie raportu | Generuje treści przez pipeline aktualizacji raportu | Autoryzacja, dostęp do sesji, istniejący raport, obsługa generowania w toku, zapis i billing | Rekord raportu z `summary_json`; `hasGeneratedReportContent` wymaga jednocześnie niepustych `triz.contradictions` oraz `execution_report.decisions` | `ensureReportExists` w [cloudReports.ts:155](../src/lib/cloudReports.ts#L155); `handleReportGenerate`, `hasGeneratedReportContent` w [api/report.js](../api/report.js) |
| Synteza materiału | Podsumowanie, sprzeczności/kierunki TRIZ, decyzje i treści wykonawcze | Normalizacja, wieloetapowe wywołania, walidacja, naprawy i zachowanie części poprzednich wyborów | `summary`, `triz`, `execution_report`; walidatory struktury, długości, liczby elementów i niektórych cech treści | `handleReportUpdate`, `validateSummary`, `validateTriz`, `validateExecutionReport` w [reportUpdate.js](../src/lib/server/handlers/reportUpdate.js) |
| Wybory użytkownika | Nie zastępuje użytkownika przy wyborze opcji w UI | Zapis wyboru A/B i podejść; zmiana może unieważnić dotychczasowy plan | `selected_option`, wybrane indeksy podejść, etap `awaiting_decisions` / `plan_generated` | `handleDecisionSelect`, `handleSelectTrizApproach` w [ReportPage.tsx](../src/report/ReportPage.tsx) |
| Finalizacja planu | Generuje plan z wybranych rozstrzygnięć i kontekstu | Kontrola wyborów, walidacja wyniku, zapis oraz prezentacja | `priorities`, `action_plan` lub `roadmap_phases`, `validation_loop` i pola kontekstu; osobne walidatory planu | `handleUpdateReport` w [ReportPage.tsx:1398](../src/report/ReportPage.tsx#L1398); `getDecisionGate`, `validateExecutionPlanOnly`, `validatePolishedActionPlan` w `reportUpdate.js` |

**Fakt wymagający ostrożności przy kopiowaniu wzorca.** Warunek pokazania CTA w [ReportPage.tsx:2444](../src/report/ReportPage.tsx#L2444) uwzględnia wszystkie decyzje A/B **lub** wybrane podejście TRIZ. Tymczasem preflight `isPlanFromDecisionsMode` w [reportUpdate.js:4972](../src/lib/server/handlers/reportUpdate.js#L4972) odrzuca żądanie, jeśli `getDecisionGate(...).allDecisionsSelected` jest fałszywe. W przypadku samego wyboru TRIZ i niekompletnych decyzji UI może więc proponować akcję, którą backend zablokuje. To ustalenie statyczne, bez odtworzenia przeglądarkowego; raport nie naprawia Engine 1.

**Ocena.** Report pipeline jest znacznie bardziej rozbudowany od samego wpisu do matrycy. Zawiera również warunki treści, np. `validateSummary` sprawdza długość narracji i występowanie wzorców interpretacyjnych. Light nie powinien zależeć od tego pipeline’u ani wymagać sprzeczności TRIZ tylko po to, aby raport został uznany za wygenerowany.

### A6. Transport, koszt i ograniczenia ustaleń

`runLlmTask` w [llm/llmRouter.mjs:197](../llm/llmRouter.mjs#L197) obsługuje preprocessing, routing/escalation, generowanie, parsowanie, fallbacki i usage. Domyślnie ogranicza wejście do 10 000 znaków; zadania mogą przekazywać własne parametry. Jedna akcja UI nie musi oznaczać jednego wywołania modelu: ekstrakcja, klasyfikacja, preprocessing, naprawa i eskalacja mogą tworzyć kolejne wywołania.

Nie sprawdzano konfiguracji produkcyjnej, rzeczywistych opłat, kompletności RLS ani pełnego wdrożenia hostów. Opis autoryzacji i rozliczania wskazuje odpowiedzialności obecnego kodu, nie stanowi audytu bezpieczeństwa infrastruktury.

## B. Engine 1, LPM i Engine 2 Light

### B1. Porównanie

| Wymiar | Engine 1 — fakt | Obecny LPM — fakt | Light — projekt |
|---|---|---|---|
| Podstawa stanu | Wpisy w matrycy i dane raportu | Źródła, wersjonowane encje, operacje i zdarzenia | Dokładna historia rozmowy + wersjonowane podsumowanie robocze |
| Organizacja rozumienia | Pozycja wpisu w 3×3, wariant kolumnowy | Goal, claims, threads, relations, planItems | Trzy listy opisowe oraz niewiadome, napięcia i kierunki |
| Wybór następnego kroku | UI/perspektywa i wyspecjalizowane zadania LLM | LLM wybiera strategię w formalnym kontrakcie | LLM wybiera treść odpowiedzi i może rekomendować plan |
| Pytanie | Tekst z metadanymi, naprawy i fallbacki | Formalny QuestionItem / interaction z referencjami | Zwykła wiadomość asystenta w kontekście rozmowy |
| Referencje modelu | Kody komórek i niektóre identyfikatory wpisów | Istniejące ID, nowe symbole, evidence i powiązania | Bez technicznych referencji między elementami pamięci |
| Korekta interpretacji | Edycja wpisu / klasyfikacji / raportu | Aktualizacje encji, review, replacement i aktualność evidence | Nowa wypowiedź i nowa wersja pamięci; stara historia pozostaje |
| Gotowość | Doradczy licznik + opis LLM, odrębne bramki raportu | Formalny PLAN i sprawdzane warunki assessment | Uzasadniona rekomendacja LLM; decyzja użytkownika o generowaniu |
| Błąd części odpowiedzi | Zależnie od zadania: fallback, brak klasyfikacji, częściowy zapis, blokada raportu | Semantyczna decyzja przyjmowana atomowo | Zachowanie wiadomości; niepoprawna pamięć nie zastępuje poprzedniej |
| Śledzenie pochodzenia | Wpis, kontekst pytania, zapis briefu | Dokładne evidence, historyczne wersje i manifest rezultatu | Transkrypt, granica kontekstu i snapshoty; bez dowodu dla każdego zdania |

### B2. Skąd pochodzi złożoność LPM

**Fakt.** [model.ts](../src/lib/server/problem-lpm/model.ts) definiuje siedem typów encji. `planItem` wskazuje `basis` z claims/relations i powiązane threads. Potwierdzony kierunek wymaga znaczenia (`importance`), uzasadnienia odrębności i dopuszczalnych podstaw. Strategy wskazuje wątki, a PLAN odnosi się do wybranych planItems i rozlicza pozostające elementy modelu.

`relation` przechowuje m.in. replacement i sprzeczności; jej źródła oraz końce są chronione. Zmiana źródła może podważyć aktualność podstaw kierunku, a przez niego assessment. To uzasadnia zależności wykraczające poza prostą kolejność tworzenia rekordów. Sprawdzają je [integrity.ts](../src/lib/server/problem-lpm/integrity.ts), m.in. `validateData`, `validatePlanItem`, `validatePlanAssessment`.

**Fakt.** [semanticDecision.ts](../src/lib/server/problem-lpm/semanticDecision.ts) usuwa z odpowiedzi LLM obowiązek tworzenia opIds, zależności operacji i revision. Nadal wymaga jednak rozróżnienia typów obiektów, istniejących i nowych referencji, evidence, statusów, wariantów importance, odpowiedzi i assessment. Model musi zaprojektować spójny fragment domenowego grafu.

`compileSemanticDecision` w [semanticCompiler.ts](../src/lib/server/problem-lpm/semanticCompiler.ts) deterministycznie tworzy techniczne operacje, rozwiązuje symbole, evidence, zależności aktualności i cele prezentacji. Nie może zgadywać, czy nieistniejący planItem miał być nowym obiektem, czy model pomylił nazwę. Usunięcie offsetów z odpowiedzi modelu nie usuwa błędów nieistniejącego lub niejednoznacznego cytatu.

**Fakt.** `reduceCompiledSemanticDecision` w [semanticAdmission.ts](../src/lib/server/problem-lpm/semanticAdmission.ts) sprawdza wersję i snapshot, a następnie używa semantycznego profilu reducera. W [reducer.ts:151](../src/lib/server/problem-lpm/reducer.ts#L151) zwykłe grupy wynikają z zależności, lecz dla profilu semantycznego wszystkie oczekujące operacje zostają połączone w jedną transakcję. Następnie wykonywana jest kontrola końcowej integralności. Błędna referencja może zatem zatrzymać cały nowy fragment rozumienia, nawet jeśli jego część byłaby użyteczna jako notatka rozmowy. Źródła użytkownika i diagnostyka nie znikają; nie zostaje przyjęta proponowana aktualizacja modelu.

**Fakt.** `buildSemanticCorrection` w [semanticControllerCorrection.ts](../src/lib/server/problem-lpm/semanticControllerCorrection.ts) żąda kompletnego `understanding + decision + response`, zachowania nieprzyjętych obiektów i prerequisites. Przekazuje błędy, bindings, graf, slots, wymagane understanding i blockers. [semanticControllerLedger.ts](../src/lib/server/problem-lpm/semanticControllerLedger.ts) utrzymuje tożsamości przy correction/resume. Ten dodatkowy kontrakt jest potrzebny, aby naprawa nie usunęła problematycznej zmiany tylko przez pominięcie jej w kolejnej odpowiedzi.

`LpmStrategyController.run` w [controller.ts](../src/lib/server/problem-lpm/controller.ts) ma maksymalnie dwie automatyczne próby na przebieg, wspólny deadline i rezerwacje kosztu. Ledger rozróżnia błędy transportu, odpowiedzi i integrity; correction jest przewidziana dla odpowiednich błędów odpowiedzi/admission, nie jako bezwarunkowe ponowienie każdego timeoutu. Recovery i idempotencja zabezpieczają również ponowienie po utracie odpowiedzi oraz konkurencyjne uruchomienia.

### B3. Wartość produktowa a koszt utrzymania reprezentacji

| Mechanizm LPM | Istotna funkcja produktowa | Co jest kosztem tej reprezentacji |
|---|---|---|
| Niezmienione źródła i evidence | Możliwość sprawdzenia, co powiedział użytkownik | Dokładny zakres cytatu dla każdego obiektu, retencja historycznych bindings i zależności aktualności |
| Review i replacement | Ochrona przed uznaniem interpretacji za decyzję użytkownika; obsługa korekt | Osobne stany encji, relacje zastąpienia i propagowanie ich skutków |
| Threads | Pamięć tego, co otwarte, odłożone lub zakończone | Formalne linki, triggerEvidence, warunki zamykania/otwierania |
| PlanItems i importance | Rozpoznanie konkretnych kierunków i tego, czy są ważne dla użytkownika | Typowane basis, różne warianty importance, statusy i potwierdzenia powiązane z interakcjami |
| PLAN assessment | Uzasadnienie przejścia do planu i uwzględnienie nierozstrzygniętych spraw | Formalne dispositions dla wielu encji, minimum trzech inputs w standard oraz osobny wariant simple |
| Manifest przyjętego rezultatu | UI i model pamiętają tę samą kolejność tego, co pokazano | Odtwarzanie wersji encji i odwołań dla każdego elementu prezentacji |
| CAS, idempotencja, ownership, limity | Zapobieganie utracie aktualizacji, duplikatom, nieuprawnionemu dostępowi i nadmiernym kosztom | To nadal potrzebna infrastruktura, także bez grafu semantycznego |

`projectAcceptedResults` w [acceptedResultsProjection.ts](../src/lib/server/problem-lpm/acceptedResultsProjection.ts) potwierdza wagę ostatniego rozróżnienia: kolejność i dokładna treść pokazana użytkownikowi są funkcją produktową. Light może ją zapewnić zapisaniem wiadomości asystenta, bez rekonstruowania jej z referencji do encji.

**Ocena.** Integralność obecnego modelu jest uzasadniona, jeśli produkt wymaga formalnych, wersjonowanych podstaw każdej decyzji. Podane wymagania Light nie narzucają takiej gwarancji. Zachowanie wszystkich zabezpieczeń grafu po zastąpieniu nazw encji prostszymi nazwami odtworzyłoby dotychczasową złożoność.

## C. Minimalna architektura Engine 2 Light

### C1. Zakres i odpowiedzialności

**Projekt.** Jeden niezależny moduł produktu z trzema rodzajami utrwalonych danych: sesja i wiadomości, wersje pamięci roboczej, wersje planu. Do tego mały rejestr wykonania żądań służący idempotencji, kosztom i diagnostyce. Mogą to być proste tabele/rekordy w istniejącej infrastrukturze; nie potrzeba osobnych mikroserwisów ani semantycznego event sourcingu.

| Element | Odpowiedzialność |
|---|---|
| Chat UI | Wysłanie tekstu, pokazanie dokładnych utrwalonych wiadomości, ponowienie nieudanej analizy, dobrowolne otwarcie podsumowania i generowania planu |
| Serwis sesji | Właściciel i produkt, kolejność wiadomości, identyfikatory, wersja stanu, jedno aktywne wykonanie, idempotencja i rozliczenie |
| Builder kontekstu | Oryginalna rozmowa w kolejności + ostatnia poprawna pamięć jako interpretacja; jawne oznaczenie granicy jej aktualności |
| Facylitator LLM | Aktualizacja trzech obszarów, rozpoznanie niewiadomych i napięć, rzeczywista odpowiedź, propozycje i rekomendacja planu |
| Techniczny odbiorca odpowiedzi | Parsowanie, typy i limity rozmiaru, odrębna ocena poprawności komponentów; zapis bez poprawiania ich znaczenia |
| Generator planu | Osobne zadanie LLM uruchomione na żądanie użytkownika, korzystające z aktualnego kontekstu i zapisujące wersję planu |

Backend nie ocenia podobieństwa pytań, liczby „wartościowych” sprzeczności ani semantycznej odrębności kierunków. Nie dopisuje pytań i nie zmienia strategii. Zasady prowadzenia rozmowy należą do instrukcji modelu oraz oceny jakości, a nie do kolejnych heurystyk admission.

### C2. Minimalna odpowiedź facylitatora

**Projekt.** Trzy pola znaczeniowe wystarczą:

```json
{
  "assistantMessage": "Widzę dwa możliwe kierunki: ograniczenie luzu prowadnicy albo zmianę sposobu mocowania. Najpierw warto sprawdzić, gdzie powstaje przemieszczenie pod obciążeniem.",
  "memory": {
    "asIs": ["Użytkownik opisuje przesuwanie detalu podczas zaciskania."],
    "notWorking": ["Pozycja detalu nie jest powtarzalna."],
    "shouldBe": ["Mocowanie ma zachowywać pozycję bez dodatkowego ustawiania."],
    "unknowns": ["Nie ustalono, który element przemieszcza się pod obciążeniem."],
    "tensions": [],
    "directions": [
      "Sprawdzenie i ograniczenie luzu prowadnicy — propozycja, jeszcze niewybrana.",
      "Zmiana sposobu mocowania — propozycja, jeszcze niewybrana."
    ]
  },
  "planRecommendation": null
}
```

Przykład jest fikcyjny i ilustruje format; nie jest rekonstrukcją sesji użytkownika. `memory` może być `null`, gdy model nie aktualizuje podsumowania. `planRecommendation`, jeśli występuje, zawiera krótkie `reason` i listę `openRisks`. Nie potrzebuje liczbowego score, podziału standard/simple ani obiektu assessment zależnego od strategii.

Nie jest potrzebne osobne pole ASK/DEEPEN/PROPOSE/CONFIRM/PLAN. Model wykonuje te działania treścią wypowiedzi. „Mogę zaproponować metody” pozostaje ofertą, nie zrealizowaną propozycją. Same elementy pamięci również nie dowodzą, że użytkownik zobaczył kierunki — przedstawienie następuje w `assistantMessage`. To rozróżnienie powinno być oceniane w testach jakości, bez backendowego zgadywania intencji.

Model zwraca pełną nową wersję niewielkiej pamięci zamiast listy operacji nad jej elementami. Puste listy są legalne. Nie ma minimalnej liczby kierunków, pytań czy sprzeczności. Nazwy kluczy i typy są wersjonowanym kontraktem wybieranym przez backend; LLM nie wylicza wersji, identyfikatorów ani zależności.

Pełna wymiana podsumowania ma koszt: model może pominąć wcześniejszy fakt. Dlatego podsumowanie nie zastępuje oryginalnej historii, a jego wersje pozostają dostępne. Nie proponuję automatycznego semantycznego scalania starej i nowej pamięci — utrwalałoby ono również informacje, które użytkownik właśnie odwołał.

### C3. Przykładowy stan backendu

**Projekt.** Poniższe identyfikatory i granice kontekstu tworzy backend. Nie są dodatkowymi polami wymaganymi od LLM.

```json
{
  "sessionId": "light_demo",
  "product": "makeMyProblem",
  "engineVersion": "problem-light-1",
  "ownerId": "fixture_user",
  "revision": 5,
  "messages": [
    {"id": "m1", "seq": 1, "role": "user", "text": "Detal przesuwa się przy zaciskaniu."},
    {"id": "m2", "seq": 2, "role": "assistant", "text": "Czy przesuwa się w prowadnicy, czy razem z mocowaniem?"},
    {"id": "m3", "seq": 3, "role": "user", "text": "Tego jeszcze nie sprawdziłem. Chcę uniknąć ponownego ustawiania."},
    {"id": "m4", "seq": 4, "role": "assistant", "text": "Pierwszym krokiem może być obserwacja mocowania pod obciążeniem, zanim wybierzemy zmianę konstrukcji."}
  ],
  "memorySnapshot": {
    "id": "memory_2",
    "throughMessageSeq": 3,
    "producedByRunId": "run_2",
    "asIs": ["Detal przesuwa się przy zaciskaniu."],
    "notWorking": ["Potrzebne jest ponowne ustawianie."],
    "shouldBe": ["Zachowanie położenia po zaciśnięciu."],
    "unknowns": ["Miejsce powstawania przemieszczenia nie zostało sprawdzone."],
    "tensions": [],
    "directions": ["Obserwacja mocowania pod obciążeniem — propozycja asystenta."]
  },
  "lastRun": {
    "id": "run_2",
    "requestId": "request_2",
    "inputThroughMessageSeq": 3,
    "status": "completed",
    "assistantMessageId": "m4",
    "memoryStatus": "updated"
  },
  "planRecommendation": null,
  "latestPlanId": null
}
```

`throughMessageSeq` oznacza ostatnią wiadomość wejściową uwzględnioną przy generowaniu tej pamięci; związek z wygenerowaną odpowiedzią określa run. To techniczna informacja o aktualności, a nie dowód prawdziwości podsumowania. Zapisane plany i snapshoty powinny mieć analogiczną informację o swoim wejściu.

### C4. Zapis, błędy i ponowienia

**Projekt.** Zapis wiadomości użytkownika i analiza to dwa jawne kroki. UI może obsługiwać je jednym kliknięciem. Po trwałym zapisie wiadomość pozostaje nawet wtedy, gdy wywołanie modelu się nie powiedzie. Ponowienie analizy używa identyfikatora już zapisanej wiadomości.

| Przypadek | Zachowanie Light |
|---|---|
| Poprawna odpowiedź i pamięć | Jedna transakcja zapisuje wiadomość asystenta, nowy snapshot i zakończenie runu; UI pokazuje zapisany wynik |
| Poprawny tekst, błędna struktura pamięci | Zachować wiadomość asystenta i poprzedni snapshot; run oznaczyć jako ukończony z błędem pamięci. Nie składać części kolumn w pozornie kompletny snapshot |
| Poprawna pamięć, brak prawidłowego tekstu dla użytkownika | Zachować propozycję w diagnostyce, nie publikować ukończonej tury; ewentualna korekta dotyczy tego samego wejścia |
| Niepoprawny JSON / brak odpowiedzi / refusal | Wiadomość użytkownika pozostaje. Pokazać techniczny status i możliwość ponowienia; nie wydobywać tekstu z uszkodzonego JSON przez zgadywanie |
| Błędna rekomendacja planu jako struktura | Poprawna rozmowa i pamięć mogą zostać zapisane; brak aktywnej rekomendacji z tego komponentu |
| Utrata HTTP po commicie | Odczyt wyniku tego samego requestId; bez ponownego dopisywania wypowiedzi i uruchamiania modelu |
| Dwa kliknięcia / dwie karty | Rezerwacja runu i kontrola wersji; jedna analiza danego wejścia, wynik starego wejścia nie nadpisuje nowszej pamięci |

Nie chodzi o tolerowanie nieistniejących referencji: ten kontrakt w ogóle nie wprowadza referencji między elementami pamięci. Walidacja nadal sprawdza format, dozwolone pola, rozmiary i typy. Dodatkowe nieznane pole może zostać zgłoszone i pominięte bez utraty poprawnego tekstu; nie należy zgadywać aliasów błędnie nazwanych pól ani ich znaczenia.

Jeśli pamięć jest nieaktualna, kolejne wejście musi zawierać wiadomości od jej granicy aktualności. Nie wolno oznaczyć ich jako „przetworzonych” tylko dlatego, że zapisano odpowiedź asystenta. Rekomendacja oparta na błędnym komponencie pamięci nie może udawać aktualnego, kompletnego pakietu do generatora planu. Generator otrzymuje rzeczywisty kontekst albo jawny błąd jego przygotowania.

Na początek: jedno wywołanie facylitatora na turę, bez automatycznego fallbacku modelu. Jeżeli zostanie wprowadzona korekta formatu, najwyżej jedna, w tym samym budżecie i przed publikacją końcowej odpowiedzi. Po publikacji odpowiedzi naprawa pamięci nie może dopisać drugiej wypowiedzi tej samej tury. Timeouty nie powinny uruchamiać nieograniczonych ponowień. Jest to prostszy rejestr wykonania, ale nie obietnica dokładnie jednego wywołania zewnętrznego API przy dowolnej awarii procesu.

### C5. Droga do Action Planu i kontekst długiej rozmowy

LLM może zaproponować kierunek już po pierwszej wystarczającej wypowiedzi. Może też uznać, że brakuje danych, i zadać pytanie. Nie musi wypełnić każdej kolumny, wykazać sprzeczności ani zadać określonej liczby pytań. Powinien odróżniać braki blokujące sensowne działanie od informacji, które można zdobyć pierwszym krokiem planu.

Rekomendacja planu powinna krótko wyjaśniać, dlaczego można działać i co pozostaje niepewne. Proponuję, aby generowanie następowało na jawne żądanie użytkownika, także gdy użytkownik chce wersję roboczą wcześniej. Backend nie powinien wymagać minimalnej liczby inputs. Kryterium jakości planu to związek z problemem, wykonalne kolejne kroki, sposób sprawdzenia rezultatu, ujawnione założenia i brak wymyślonych zasobów.

Minimalny wynik osobnego zadania planowania: cel, działania w kolejności, sposób sprawdzenia efektu oraz ryzyka/założenia. Właściciel, termin i koszt są dodawane tylko wtedy, gdy wynikają z materiału lub są wyraźną propozycją. Brak terminu nie powinien sam blokować użytecznego planu. TRIZ może być metodą używaną przez model, nie obowiązkowym formatem każdej sprawy.

Na pierwszym etapie krótkie sesje powinny przekazywać całą rozmowę w oryginalnej kolejności. Po osiągnięciu limitu kontekstu nie wolno po cichu odciąć początku. Potrzebna będzie jawna polityka: ograniczenie długości sesji albo kompakcja starszej części z zachowaniem oryginałów i możliwością ich odczytu. Automatyczny retrieval i dodatkowe streszczenia nie należą do minimalnego startowego zakresu, dopóki testy nie wykażą potrzeby. Szczególnie odpowiedzi „ten drugi”, „tak jak wcześniej” i późne korekty trzeba badać na oryginalnej historii.

### C6. Izolacja produktów

**Fakt.** [siteConfig.ts](../src/sites/siteConfig.ts) rozdziela domeny MakeMyIdea i MakeMyProblem oraz ścieżki `/engine` i `/engine_2`. Publiczne treści i canonical/hreflang są definiowane w [publicPages.ts](../src/sites/publicPages.ts) oraz generowane przez [vite.config.ts](../vite.config.ts). [vercel.json](../vercel.json) zachowuje osobne trasy API i publicznych zasobów przed fallbackiem aplikacji.

**Fakt.** Obecny branch [App.tsx:10006](../src/App.tsx#L10006) kieruje `/engine_2` na domenie MakeMyProblem do `ProblemV2Route`; na innej stronie może użyć `Engine2Route`. LPM jest osobnym środowiskiem developerskim. Nie należy utożsamiać wszystkich tych implementacji z jednym aktualnym runtime’em ani podmieniać wspólnego handlera, zakładając, że dotknie wyłącznie LPM.

**Projekt.** Light powinien mieć własne typy, serwis sesji, prompty, adapter modelu, endpointy i testy. Nie importować klasyfikatora, selektora pytań, reducerów ani generatora raportów Engine 1. Można współdzielić stabilne interfejsy infrastruktury: tożsamość użytkownika, portfel/kredyty, zapis usage i transport, jeżeli nie wnoszą reguł jednego silnika do drugiego.

Każda sesja i operacja rozliczeniowa Light potrzebuje oznaczenia produktu/silnika. Backend sprawdza właściciela sesji; rozdzielenie domen lub komponentów UI samo nie izoluje danych. Wdrożenie zaczyna się na osobnej trasie developerskiej. Późniejsze podłączenie pod istniejące publiczne wejście MakeMyProblem jest osobnym etapem, z testami hostów, canonical, linków i rollbacku. Nie wymaga zmiany publicznej ścieżki `/engine_2` ani SEO MakeMyIdea.

## D. Co zachować koncepcyjnie z Engine 1

1. **Trzy perspektywy problemu.** Pomagają oddzielić obserwacje, trudności i pożądany efekt; w Light ich uzupełnianiem zajmuje się LLM.
2. **Odpowiedź w kontekście pytania.** Krótkie „tak”, liczba czy „ten drugi” nie są samodzielnymi faktami bez rozmowy, która je poprzedzała.
3. **Możliwość zapisu przed ukończeniem interpretacji.** Trwałość wkładu użytkownika nie zależy od udanej klasyfikacji.
4. **Korygowalność materiału.** Nowa informacja może zmienić rozumienie problemu; nie należy zamrażać pierwszej interpretacji.
5. **Oddzielny etap syntezy i wykonania.** Rozmowa zbiera i porządkuje kontekst, plan wykorzystuje go do zaproponowania działań.
6. **Widoczność kosztu i statusu.** Użytkownik powinien wiedzieć, czy zapisano wypowiedź, czy trwa analiza i czy wynik jest aktualny.

Nie oznacza to kopiowania implementacji. W szczególności do Light nie przenosimy automatycznie ręcznego wyboru komórki, punktacji gotowości, filtrów podobieństwa pytań, fallbackowych pytań ani całego pipeline’u raportów.

## E. Co można odrzucić z LPM

**Projekt.** W nowym, niezależnym silniku można pominąć:

- Encje claim/thread/relation/planItem jako obowiązkową reprezentację każdej rozmowy.
- Lokalne symbole nowych obiektów, graf zależności i compiler operacji semantycznych.
- Wymagane evidence z dokładnym cytatem dla każdej interpretacji oraz propagację aktualności tych zakresów.
- Strategy jako zapisywaną encję, techniczne expectation i formalny QuestionItem.
- Review każdej interpretacji jako obligatoryjny etap przed planem.
- Formalne warianty importance, dispositions i wymóg trzech potwierdzonych inputs w standardowej ścieżce PLAN.
- Atomowość obejmującą całą odpowiedź dlatego, że wszystkie jej części należą do jednego grafu.
- Recovery wymagające odtworzenia slots, bindings i kompletnej grupy nieprzyjętych encji.
- Manifest prezentacji odtwarzany z wersji obiektów, jeśli źródłem prezentacji jest zapisana wiadomość asystenta.

Należy zachować funkcje: trwałą historię, ochronę decyzji użytkownika przed nadpisaniem interpretacją, wersjonowanie, spójność tego, co widzi UI i model, idempotencję, kontrolę współbieżności, autoryzację oraz budżety. Można zrealizować je na poziomie wiadomości, runu i snapshotu.

Nie jest to propozycja usunięcia walidatorów z istniejącego LPM. Osłabienie Integrity przy zachowaniu jego modelu byłoby ryzykowne. Light powinien mieć nowy, mniejszy model z własnymi gwarancjami.

## F. Ryzyka uproszczenia

| Ryzyko | Konsekwencja | Minimalna kontrola bez odtwarzania grafu |
|---|---|---|
| Błędna interpretacja brzmi jak fakt | Model buduje plan na własnym założeniu | Instrukcje odróżniania obserwacji, hipotez i propozycji; możliwość korekty w czacie; testy oceniane przez człowieka |
| Utrata szczegółu przy wymianie pamięci | Ograniczenie lub wcześniejsza decyzja znika z podsumowania | Oryginalny transkrypt i historyczne snapshoty; kontekst obejmujący korekty; testy długich rozmów |
| Model przypisze użytkownikowi własny pomysł | Kierunek staje się pozornie wybrany | Wiadomości zachowują role; instrukcja zakazuje traktowania własnej propozycji jako zgody; jawna akcja generowania planu |
| Nieaktualna pamięć po częściowym sukcesie | Plan powstaje bez ostatniego ustalenia | Granica aktualności snapshotu i kompletowanie brakujących wiadomości; błąd pamięci widoczny technicznie |
| Sprzeczność zostanie „wygładzona” | Niepewność znika zamiast być wyjaśniona | Lista napięć/niewiadomych, źródłowa rozmowa; testy późnych zaprzeczeń, zmian liczb i ograniczeń |
| Przedwczesna rekomendacja planu | Plan jest ogólny albo nierealny | Uzasadnienie gotowości, ujawnienie ryzyk, plan roboczy i ocena jakości; brak automatycznego progu liczbowego |
| Niekończące się pytania | Brak postępu mimo wystarczających informacji | Ocena kolejnych tur pod kątem wniesionej informacji i zdolności zaproponowania działania; możliwość poproszenia o plan |
| Utrata dokładnej kolejności propozycji | „Ten drugi” oznacza inny kierunek dla UI i modelu | Te same utrwalone wiadomości, kolejność i treść w UI oraz kontekście; bez ponownego renderowania historycznej wiadomości z aktualnej pamięci |
| Brak formalnego provenance | Trudniej automatycznie dowieść podstaw pojedynczego zdania planu | Akceptacja tego ograniczenia produktu; jeśli wymagany jest audyt każdego twierdzenia, potrzebny będzie dodatkowy, osobno uzasadniony zakres |
| Koszt i limit długiej rozmowy | Opóźnienia lub utrata kontekstu | Pomiar rozmiaru i kosztu, jawna polityka limitów, bez cichego obcinania historii |

**Ocena.** Prosta struktura wystarcza do utrzymywania stanu rozmowy, ale nie gwarantuje zachowania całego znaczenia. Graf LPM również nie dowodzi trafności interpretacji — głównie sprawdza jej formalną spójność i pochodzenie. Decyzja o Light oznacza przeniesienie większej części kontroli jakości z admission do widocznej rozmowy, możliwości korekty i oceny rzeczywistych wyników.

## G. Kolejność wdrożenia i testowania

1. **Uzgodnić decyzje produktowe z sekcji H.** Zamknąć minimalny kontrakt, zachowanie częściowego sukcesu i politykę planu. Nie zaczynać od przenoszenia encji LPM pod nowe nazwy.
2. **Zbudować izolowany pion techniczny.** Własne sesje i wiadomości, kontrolowany provider, jeden klik zapis–analiza, odczyt po reloadzie. W tym etapie nie zmieniać publicznego routingu produktów.
3. **Dodać mały kontrakt facylitatora i pamięć.** Testy parsowania komponentów, pełnej wymiany snapshotu, jego aktualności i zachowania historii przy błędzie. Nie tworzyć semantycznych filtrów backendowych.
4. **Sprawdzić awarie i współbieżność offline.** Podwójne kliknięcie, dwie karty, utrata odpowiedzi po commicie, timeout przed odpowiedzią, stary wynik po nowej wiadomości, limit budżetu, brak dostępu do obcej sesji. Kontrolowany provider; brak płatnego API.
5. **Przejść rzeczywisty test przeglądarkowy.** UI → własny backend → kontrolowany provider → zapis → reload. Potwierdzić dokładną treść, kolejność, powiązanie ponowienia i brak podwójnych kosztów wynikających z ponownego użycia tego samego zakończonego requestu.
6. **Przeprowadzić mały, jawnie zatwierdzony zestaw live.** Jeden model i ustalony budżet. Prosty problem bez sprzeczności; złożony problem; konkretny kierunek po pierwszej wypowiedzi; mało danych; późna korekta; „ten drugi”; użytkownik nie chce odpowiadać dalej; prośba o plan z niepełnymi danymi. Oceniać użyteczność pytań i działań, nie tylko poprawność JSON.
7. **Dodać generator planu i ocenić jego wyniki.** Sprawdzać zgodność z ograniczeniami, wykonalność, założenia i mierzalny efekt. Nie wymagać sztucznie trzech kierunków lub sprzeczności.
8. **Dopiero po ocenie jakości podłączyć produktowo.** Własny adapter pod istniejące wejście MakeMyProblem, testy izolacji domen/API/SEO/kredytów, możliwość cofnięcia wdrożenia. Engine 1 pozostaje poza zakresem zmian.

Minimalne regresje powinny obejmować także wcześniejsze klasy problemów LPM: poprawną wypowiedź mimo błędnej pamięci; brak pola assessment zależnego od strategii; kierunki bez pytania; samą ofertę pomocy bez udawania zrealizowanej propozycji; brak wymagania cytatu/offsetów; jedno ponowienie bez duplikatu; zachowanie B,A po reloadzie. Testy deterministyczne potwierdzą trwałość i kontrakt. Tylko testy rzeczywistych odpowiedzi modelu pozwolą ocenić facylitację.

## H. Otwarte decyzje przed implementacją

| Decyzja | Rekomendacja startowa | Co zmienia inny wybór |
|---|---|---|
| Czy matryca jest widoczna? | Zwijane, opcjonalne podsumowanie; podstawowy interfejs to czat | Stały edytor matrycy wymaga dodatkowego kontraktu edycji i rozwiązywania konfliktów |
| Jak użytkownik koryguje interpretacje? | Zwykłą wypowiedzią; bez obowiązku akceptowania każdej notatki | Formalna akceptacja każdego faktu ponownie tworzy workflow review |
| Kto uruchamia plan? | Użytkownik, po rekomendacji lub na własne żądanie; dopuszczalny plan roboczy | Automatyczne generowanie zmienia koszt i oczekiwania dotyczące zgody |
| Czy wymagana jest audytowalność każdego twierdzenia? | Historia i wersje wystarczają dla pierwszego zakresu | Wymóg źródła dla każdego zdania zwiększy kontrakt i może uzasadnić lekki provenance |
| Czy kierunki są tylko rozmową, czy osobnymi kartami? | Najpierw rozmowa, ze stabilną kolejnością wiadomości | Edytowalne/wybieralne karty potrzebują własnej tożsamości i stanu; nie dodawać ich bez potrzeby |
| Co znaczy „wartościowy Action Plan”? | Konkretny cel, wykonalne kroki, weryfikacja efektu, jawne założenia | Należy uzgodnić przykłady dobrego i złego planu oraz sposób ich oceny |
| Jak długie sesje wspieramy? | Jawny limit pierwszej wersji, bez cichego obcinania | Długie sesje wymagają zaprojektowania i przetestowania kompakcji/odczytu historii |
| Czy dopuszczamy częściowy sukces tury? | Tak: zapisany tekst z oznaczoną nieaktualną pamięcią | Wymóg zawsze idealnie zsynchronizowanej odpowiedzi i pamięci zwiększa liczbę blokad |
| Model, budżet i korekta techniczna | Jeden model; brak automatycznego fallbacku; co najwyżej jedna korekta formatu, jeśli będzie potrzebna | Więcej prób poprawia szansę technicznego sukcesu, ale zwiększa koszt i czas |
| Co z istniejącymi sesjami LPM/V2? | Zachować je w dotychczasowych silnikach; nowe sesje Light osobno | Migracja wymaga osobnego projektu i nie wynika z tego audytu |

## Wniosek architektoniczny i granice weryfikacji

Najprostszy wystarczający projekt to **trwały czat + mała, wersjonowana pamięć trzech obszarów + osobne zadanie planowania**, z technicznym rejestrem wykonania. Nie wymaga semantycznego reducera ani grafu referencji. Wymaga natomiast precyzyjnego kontraktu trwałości: oryginalna rozmowa nie ginie, stara pamięć nie udaje aktualnej, a ponowienie nie dopisuje drugi raz tego samego wyniku.

Potwierdzono statycznie przepływy, formaty i wskazane warunki w aktualnym kodzie. Nie potwierdzono konfiguracji produkcyjnej, rzeczywistej jakości facylitacji, skuteczności planów ani zachowania wdrożenia w przeglądarce. W tej pracy utworzono wyłącznie niniejszy raport; implementacja Light pozostaje następnym, osobno uzgadnianym etapem.
