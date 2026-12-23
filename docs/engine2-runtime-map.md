# MakeMyProblem V2 — mapa rzeczywistego runtime

Stan roboczego drzewa: 2026-10-10. Audyt kodu, bez zmiany aplikacji, testów i kontraktów. Dokument towarzyszący: [decyzje, ryzyka i testy](engine2-refactor-audit.md). Nazwa `engine2` w tytule nie oznacza starego runtime MakeMyIdea.

## Zakres i sposób weryfikacji

Odtworzono dwie niezależne mapy: wejścia użytkownika → wynik oraz zapisy stanu → wywołujący. Przeczytano warunki gałęzi, callbacki React, dispatcher lokalnego serwera, handler produkcyjny i współdzielony router/client LLM. Analiza AST importów domknęła 21 lokalnych modułów od `api/problem_v2.js`; analiza wywołań objęła `src`, `api`, `llm`, `scripts`, `tests`. Dodatkowo sprawdzono nadrzędny `App`, middleware, routing, storage i eval, których graf importów samego API nie obejmuje. Osiągalność kilku nietypowych gałęzi sprawdzono przez rzeczywisty runtime z podmienionym wyłącznie HTTP dostawcy (§ Próby).

**CODE** oznacza ustalenie z kodu, **OFFLINE** dodatkowo wykonane z kontrolowaną odpowiedzią dostawcy, **UNVERIFIED** brak potwierdzenia wykonania w danym środowisku. Zielone testy nie potwierdzają jakości decyzji live LLM. Nie deklarujemy pełnej obserwacji środowiska produkcyjnego ani wszystkich globalnych efektów monolitycznego `App`.

### Indeks źródeł

W tabelach zapis `F:129–140 / message` oznacza funkcję/gałąź i dokładne linie pliku podlinkowanego jako **F**. Numery dotyczą tego drzewa roboczego, nie wcześniejszych raportów.

| Symbol | Plik |
|---|---|
| F | [problemV2Flow.js](../src/lib/server/makemyproblem-v2/problemV2Flow.js#L14-L168) |
| S | [problemV2Session.js](../src/lib/server/makemyproblem-v2/problemV2Session.js#L13-L116) |
| I | [problemV2Interpreter.js](../src/lib/server/makemyproblem-v2/problemV2Interpreter.js#L8-L39) |
| C | [problemV2Clarification.js](../src/lib/server/makemyproblem-v2/problemV2Clarification.js#L3-L26) |
| G | [problemV2Facilitator.js](../src/lib/server/makemyproblem-v2/problemV2Facilitator.js#L15-L240) |
| E | [problemV2Evidence.js](../src/lib/server/makemyproblem-v2/problemV2Evidence.js#L10-L173) |
| N | [problemV2Insights.js](../src/lib/server/makemyproblem-v2/problemV2Insights.js#L12-L74) |
| Q | [problemV2Questions.js](../src/lib/server/makemyproblem-v2/problemV2Questions.js#L6-L107) |
| A | [problemV2ActionPlanInputs.js](../src/lib/server/makemyproblem-v2/problemV2ActionPlanInputs.js#L12-L205) |
| L | [problemV2Llm.js](../src/lib/server/makemyproblem-v2/problemV2Llm.js#L16-L85) |
| T | [problemV2FacilitationTransport.js](../src/lib/server/makemyproblem-v2/problemV2FacilitationTransport.js#L6-L67) |
| U | [problemV2Usage.js](../src/lib/server/makemyproblem-v2/problemV2Usage.js#L7-L78) |
| P | [ProblemV2Page.tsx](../src/makemyproblem-v2/ProblemV2Page.tsx#L8-L170) |
| D | [ProblemV2Diagnostics.tsx](../src/makemyproblem-v2/ProblemV2Diagnostics.tsx#L8-L123) |
| R | [llmRouter.mjs](../llm/llmRouter.mjs#L64-L558) |
| O | [openaiClient.js](../src/lib/server/openaiClient.js#L60-L271) |

## 1. Wybór aplikacji i wejście HTTP

- `resolveSite` rozpoznaje domenę MakeMyProblem; samo `/engine_2` na domyślnym localhost oznacza MakeMyIdea. `App` wybiera `ProblemV2Route` tylko dla właściwej strony; ten publiczny route jest wyłączony z przekierowania do logowania. Źródła: [siteConfig:43–63](../src/sites/siteConfig.ts#L43-L63), [App:2048–2060](../src/App.tsx#L2048-L2060), [2585–2587](../src/App.tsx#L2585-L2587), [10006–10030](../src/App.tsx#L10006-L10030).
- `ProblemV2Route` daje nawigację, język PL/EN, callback tokenu i logout; właściwy stan jest w `ProblemV2Page`. Powitanie przekazane z `copy.engine2` to UI, nie wiadomość w sesji/prompt. [Route:11–16,69–118](../src/makemyproblem-v2/ProblemV2Route.tsx#L69-L118), App:10010–10025, P:45–57,124.
- `Page.run` wysyła względne `POST /api/problem_v2`, pełny snapshot sesji, akcję, język i flagę AI; opcjonalny bearer. Lokalnie Vite proxy → `server.mjs` → ten sam handler. Produkcyjnie rewrite Vercel zachowuje `/api/*`. [vite:217–225](../vite.config.ts#L217-L225), [server:407–442](../server.mjs#L407-L442), [vercel:1–20](../vercel.json#L1-L20), P:74–85.
- Middleware kanonizuje domenę i ustawia noindex `/engine_2`; nie autoryzuje sesji/API. [middleware:65–119](../middleware.ts#L65-L119). Faktyczne ustawienia wdrożenia: **UNVERIFIED**.
- Handler nie weryfikuje tokenu, własności sesji ani jej wersji względem serwera; nie ma zapisu V2 do DB, blokady współbieżnych żądań ani klucza idempotencji. Stan przychodzi od klienta. `resolveAiSupportEnabled`: ENV disable > header > body boolean > true. [api/problem_v2:5–24](../api/problem_v2.js#L5-L24), [http:40–51](../src/lib/server/http.js#L40-L51), F:14–20. To nie jest stwierdzenie o zabezpieczeniach zewnętrznego hostingu.
- Metoda inna niż POST → 405; zły JSON → 400; `JSON.stringify(body).length > 250000` → 413. Limit to znaki po odczycie całego body, nie limit bajtów strumienia. `readJsonBody` jest przed `try`; wyjątki wewnątrz `runProblemV2` zbiorczo stają się `400 INVALID_SESSION`. Te odpowiedzi nie zawierają sesji. Zwykłe błędy operacji dają HTTP 200, `ok:false` i zachowany stan. [http:5–21](../src/lib/server/http.js#L5-L21), api:5–24.

```mermaid
flowchart TD
  UI[ProblemV2Page: action + snapshot] --> API[POST /api/problem_v2]
  API --> READ[read / create session]
  READ --> FLOW[runProblemV2]
  FLOW --> MSG[message: append + collecting]
  MSG --> INT[interpreter]
  INT --> CARDS[pending interpretations]
  CARDS --> DEC[accept / change / reject]
  DEC --> GATE{last pending resolved?}
  GATE -->|yes| FAC[facilitator]
  INT -->|no pending / no_information| FAC
  INT -->|clarification_request| CLAR[clarifier: append explanation]
  FLOW -->|retry| RESUME[pending interpret / clarify / facilitate]
  RESUME --> INT
  RESUME --> CLAR
  RESUME --> FAC
  FAC --> LL[shared router + HTTP + timeout fallback]
  LL --> VAL[structure → relations → insights → directions / inputs → panel → readiness]
  VAL --> COMMIT[commit admitted results + questions + continuity check]
  FLOW -->|prepare_plan| HANDOFF[readiness flag → handoff only]
  COMMIT --> FIN[finish: derived currentness + diagnostics]
  CLAR --> FIN
  CARDS --> FIN
  HANDOFF --> FIN
  FIN --> UI2[replace local snapshot + sessionStorage + UI]
```

Diagram skraca błędy; ich stan końcowy opisują poniższe tabele. `facilitationDecision.activity` nie jest dispatcherem powyższego grafu.

## 2. Mapa A: każda operacja wejściowa → stan i UI

| Wejście i wywołujący | Warunek / rzeczywisty przebieg | Stan końcowy i UI | Źródło |
|---|---|---|---|
| Otwarcie/reload strony | `loadSession` czyta `sessionStorage`, minimalnie sprawdza kształt; lokalnie wycofuje `open` poza panelem. Bez API. | Odtwarza historię, pending i usage, nie diagnostykę, draft, failedAction ani wybór odpowiedzi. Pełna walidacja dopiero przy następnym POST. | P:8–19,45–71 |
| Nowa wypowiedź / odpowiedź na kartę | UI blokuje podczas busy/pending/failedAction. API: brak pending interpretacji/operacji, tekst niepusty, referencja pytania istnieje. Dopisanie user message i reset gotowości **przed** interpreterem. | Po sukcesie interpretacje pending albo od razu dalszy LLM. Nawet nieudana interpretacja zachowuje wiadomość, collecting i pending interpret. | P:63,138–156; F:111–140 |
| Wybór pytania / anulowanie odpowiedzi | Wyłącznie lokalny `replyId`; UI oferuje aktualne otwarte pytania. API sprawdza istnienie, nie status/current. | API dopuszcza odpowiedź na answered/retired; interpreter może zmienić retired → answered. OFFLINE potwierdzone. | P:151–167; F:120–121,133–135 |
| Interpreter → substantive | LLM zwraca kind i listę; backend zapisuje kind, oznacza linked question answered, dopisuje karty. Lista może być pusta. | Karty blokują dalszą wypowiedź; przy pustej liście wywołuje facylitatora. | I:8–36; F:118–126 |
| Interpreter → no_information | Dopuszczalne tylko z referencją pytania, bez interpretacji. | Pytanie answered; wypowiedź pozostaje w historii, ale jest niedopuszczalnym dowodem; od razu facylitacja. | I:30–36; F:118–126; E:10–21 |
| Interpreter → clarification_request | Tylko linked question i zero interpretacji; osobny clarifier. | Nie odpowiada na pytanie, nie tworzy kart; dopisuje wyjaśnienie assistant związane z tym samym pytaniem. UI zachowuje replyId. Gotowość została już zresetowana. | I:30–36; C:3–25; F:100–126,139; P:99–102 |
| Accept / change / reject karty | Karta musi być pending. Change wymaga tekstu, zapisuje editedByUser. Ostatnia decyzja zawsze uruchamia facylitatora — także odrzucenie wszystkich kart. | confirmed/rejected pozostaje w historii; pending blokuje facylitację. | P:21–38; F:142–149 |
| Facylitacja po ostatniej karcie / pustej interpretacji / retry | Wspólny przebieg opisany w §3. | Semantyczne odrzucenia są lokalne; sukces wywołania nie gwarantuje pytania, kierunku ani postępu. | F:24–98; G:163–240 |
| Retry po błędzie z sesją | API `pendingOperation` wybiera dokładnie interpret/clarify/facilitate; pending karty mają pierwszeństwo. | Nie dopisuje ponownie user message, nie uruchamia interpretera podczas retry facilitate. Nowe koszty/call IDs. Po sukcesie pending null. | F:156–165; U:56–78; P:143 |
| Retry po zerwanym HTTP / odpowiedzi bez sesji | `failedAction` trzyma oryginalną akcję; frontend ponawia ją z poprzednim snapshotem, nie zna wyniku serwera. | Brak podwójnego append w lokalnym starym snapshotcie, lecz brak gwarancji exactly-once i możliwe ponowne koszty. Reload usuwa failedAction/draft. | P:74–107,143 |
| „Przygotuj plan” | UI pokazuje po sufficient_for_plan i braku blokad. API sprawdza pending oraz zapisany status, nie przelicza readiness. | Zwraca `generator_not_implemented` + handoff. Nie ma generatora ani gotowego Action Planu. OFFLINE: przyjęto snapshot ready z 0 inputs i 1 open question. | P:134–137; F:151–154; [handoff:7–21](../src/lib/server/makemyproblem-v2/problemV2PlanHandoff.js#L7-L21) |
| „Dodaj informacje” po readiness | Ustawia fokus/wybór w UI, bez osobnego endpointu. Dopiero wysłanie wiadomości wraca do zwykłego pipeline. | Sam klik nie zmienia readiness; message resetuje collecting. | P:134–140; F:139 |
| Reset sesji | Lokalny reset, bez API; efekt storage usuwa snapshot. | Usuwa sesję, diagnostykę, draft, wybór, błędy i planPrepared. | P:66–71,109–119 |
| Zmiana języka / nawigacja | Route przechowuje preferencję UI w localStorage. Język istniejącej sesji pochodzi ze snapshotu (`read`), nowej z body. | Możliwy inny język UI i istniejącej sesji. Nawigacja nie usuwa V2 snapshotu. | [Route:11–16,69–118](../src/makemyproblem-v2/ProblemV2Route.tsx#L11-L16); F:16; S:15,32 |
| Diagnostyka: toggle/copy/clear | Lokalna widoczność, clipboard, wyczyszczenie lokalnych diagnostics. | Nie usuwa usage ani danych semantycznych. Kopia nie jest pełnym snapshotem sesji. | P:118,161; D:51–61 |
| Logout z menu | Callback nadrzędnego App: próba zapisu **legacy** enginePreview, signOut, usunięcie kluczy auth i przejście `/`. | Nie zapisuje V2 do chmury i nie usuwa jawnie jego klucza sessionStorage. | [App:8055–8124](../src/App.tsx#L8055-L8124), [8139–8178](../src/App.tsx#L8139-L8178), [10019–10025](../src/App.tsx#L10019-L10025) |
| DEV Ctrl+Alt+R | Globalny listener App → resetAuthDev → clear obu storage. | Usuwa również zapis V2 poza przyciskiem reset tej strony. Niedostępne w buildzie produkcyjnym. | [App:1874–1884](../src/App.tsx#L1874-L1884), [3191–3204](../src/App.tsx#L3191-L3204) |
| Nieznana / nieprawidłowa akcja | `read` wykonuje się **przed** dispatch; `finish` także na większości błędów. | Może zwrócić naprawiony/migrowany snapshot mimo błędnej akcji. | F:16–20,167; S:24–99 |

## 3. Facylitacja: od danych wejściowych do commit

| Krok / funkcja | Faktyczne działanie i zależności | Źródło |
|---|---|---|
| `buildFacilitatorContext` | Cała chronologia wiadomości z kind/linkami; wszystkie interpretacje (także rejected); aktualność contradictions/insights/inputs; korekty i niespójności; do 10 exploredAreas. `currentQuestions` tylko current+open, reszta historyczna, z bezpośrednio powiązanymi odpowiedziami użytkownika. Recovery przekazane modelowi. | G:109–132 |
| Prompt + `buildFacilitatorSchema` | Prompt bazowy + referenceInstructions + progressInstructions; dalej instrukcje adresowania użytkownika z L. Dynamiczne ID istniejących insights, exclusive ID/index, novelty i ograniczony zbiór disposition. Nie jest to sam eksportowany facilitatorSchema. | G:15–107,168; L:23–40 |
| Transport / parse | Gdy call.success=false, nie waliduje null. Prawidłowy JSON idzie przez runtime validator; schema failure przerywa przed stagingiem. | G:170–193 |
| `validateFacilitatorOutput` | Nadal dopuszcza dokładnie 6, 8 lub 10 głównych pól; pytania mają kilka historycznych kształtów, w tym samo text. Zatem live strict schema i backend admission są różnymi kontraktami. Błędne pojedyncze pytania filtruje lokalnie, >3 odrzuca całą strukturę. | G:134–161 |
| `admitSemanticOutput` | Najpierw supersessions → inconsistencies → resolutions, potem contradictions. Relacje używają literalnych cytatów i kolejności wiadomości. Dowody disputed/superseded blokują bieżące użycie. Jakikolwiek błąd relacji cofa wszystkie nowe relacje i blokuje wszystkie nowe contradictions; nie cofa wcześniejszej sesji. | E:10–51,66–147 |
| `admitProblemInsights` | Na staged evidence: null ID tworzy; nie-null aktualizuje istniejący, typ niezmienny. Mapa original proposal index → przyjęty ID; exact replay ponownie używa istniejącego. Błąd relacji blokuje nowe propozycje. | N:42–74; G:195–197 |
| `admitActionPlanOutput` | Kierunki na evidence; inputs tylko z current contradiction lub potwierdzonego kierunku o eligible context/importance. Indeksy rozwiązywane po przyjęciu odpowiedniego obiektu. Wspólny source nie może należeć do dwóch inputs. | A:107–182; G:198 |
| `prepareQuestionPanel` | Najpierw niespójności: automatycznie materializuje `issue.question` nawet jeśli LLM nie zwrócił go w questions. Nowe issues przed starymi. Potem niewycofane current-open (explicit delta), potem nowe propozycje; limit 3. Retire nie może usunąć aktualnej unresolved verification. | Q:6–42,85–96 |
| Walidacja pytań | Optional novelty: odrzuca model-declared repeat, nie rozpoznaje samodzielnie parafraz. Insight reference: XOR ID/index i istniejący nie-retired staged insight. Importance: candidate, eligible context, anchors, brak drugiego current-open pytania; backend dopisuje kotwice do tekstu. Exact text history → reject. | Q:43–91 |
| Los kandydatów kierunków | **Usuwa nowy candidate, jeśli jego pytanie importance nie przetrwało panelu**, także gdy powodem był limit/priorytet. Stary candidate pozostaje. | G:200–207 |
| Readiness | Brak relationErrors → `applyInputCollection`. Sufficient_for_plan wymaga reason, braku unorganized, panel.questions.length=0 i braku zliczanych invalid proposals. Nie ma minimalnej liczby inputs. Disposition errors nie wchodzą do invalidProposals. | G:208–210; A:185–205 |
| Pozostała pamięć | exploredAreas zastępuje całe poprzednie pole, przycina do 10, także przy relationErrors. FacilitationDecision zostaje w diagnostics, nie w trwałej sesji; nie steruje uruchomieniem osobnego CAPTURE/SYNTHESIZE. | G:215–237; F:36–43,82–98 |
| Commit w `Flow.facilitate` | Próby usage zapisuje nawet po failure. Przy success kopiuje wyniki semantyczne; tworzy UUID nowych pytań, zachowuje historię, emituje niepustą wiadomość assistant. Explicit delta zachowuje answered karty, jeśli jest miejsce; legacy panel je zastępuje. | F:24–79 |
| Continuity | Po commit, collecting + brak current-open + 0 applied + generated>0 + rejected>0 + activity EXPLORE/TEST → pending recovery i ok:false. Retry to nowy LLM z powodami odrzuceń. Empty delta, inna activity albo legacy activity=null nie uruchamia tej ochrony. | F:82–98 |

**Ważne rozróżnienia:** confirmedInterpretations nie są dowodami źródłowymi; evidence odwołuje się do user messages. Insight status i wyliczana aktualność to różne rzeczy. `questionsGenerated`, długość panelu i `questionsApplied` nie są tym samym: w próbie OFFLINE generated=0, applied=1 przez materializację niespójności. Semantyczne `with_rejections` może współistnieć z call.success=true i z application ok:false (continuity). Źródła: E:10–21, N:24–32, G:218–237, F:66,82–98.

## 4. Współdzielony router, flagi, timeouty i błędy

- `callProblemV2Llm` używa root `llm/llmRouter.mjs`; nie starego generatora pytań. Przekazuje JSON context, strict response format, własny system prompt, skipPreprocess=true oraz useDefaultModelWhenSkippingPreprocess=true. Nie przekazuje sessionId/rateLimiter. Dlatego preprocess/escalation/router fallback i zapis tokenów Supabase nie wykonują się w tej ścieżce. [L:16–42](../src/lib/server/makemyproblem-v2/problemV2Llm.js#L16-L42), R:64–88,197–260,284–364,375–558.
- **Skip preprocess nie zachowuje dosłownie input:** domyślny preprocess.cleaned_input używa `normalizeString`, które redukuje wielokrotne whitespace w JSON tekście. Provider dostaje przekształcone wartości stringów, a diagnostic context i evidence validator oryginał. OFFLINE potwierdza `Siła  osiowa` → `Siła osiowa`. R:98,284–287,356,375–387; [buildGeneration:38–54](../llm/llmPrompts.mjs#L38-L54); E:18–19.
- Interpreter/clarifier: domyślny mini, 35 s każdy. Facylitator: ENV `PROBLEM_V2_FACILITATOR_MODEL` lub Astra. Tylko TIMEOUT i dokładnie primary Astra dopuszcza jeden fallback mini; nie HTTP, schema, semantic rejection ani poprawne zero pytań. Ten sam prompt/context/schema. [model:1–3](../src/lib/server/makemyproblem-v2/problemV2Model.js#L1-L3), L:35–40, T:25–67.
- Domyślnie: request deadline 60 s; facilitation total 45 s (bounded 10–55 s), reserve 5 s (1 s do min(10 s, total−2 s)), primary 25 s, fallback 15 s. Transport ogranicza wywołania pozostałym czasem i rezerwuje część dla fallbacku; **nie są to dwa niezależne 35 s**. Rezerwa nie jest timerem przerywającym staging/serializację. Deadline API liczony od wejścia handlera; facilitate bierze min(local total, deadline request). Interpret/clarify nie dostają remaining deadline: sekwencja 35+35 s może przekroczyć deklarowane 60 s. T:6–20,25–55; F:15,28,103,113; api:6; [vercel:3](../vercel.json#L3).
- Client to natywny fetch na `/v1/chat/completions`, nie SDK. Astra/Sol/Luna: max_completion_tokens; inne modele max_tokens + temperature (router default 0.7). V2 limit output=3000, bez jawnego reasoning_effort. Abort obejmuje fetch i odczyt body; finish_reason length, refusal i błędny content obsługiwane szczególnie dla facylitatora. O:60–105,122–205,206–271; L:39,59–81; R:209. Zgodność/latencja obecnego dostawcy **UNVERIFIED live**.
- AI switch: App inicjalizuje z localStorage; globalny `llm_api_base` dotyczy innych wywołań/health, Page V2 wysyła względny adres niezależnie od niego. [App:3283–3293,3324–3338](../src/App.tsx#L3324-L3338), P:80–82. OFF/keymissing router zwraca brak wyniku i V2 zachowuje pending; nie uruchamia heurystycznego generatora. R:227–260; L:59–65; F:35,107,117.

| Awaria | Zachowany stan / retry | Źródło |
|---|---|---|
| Interpreter transport/parse/structure | User message i collecting już zapisane, pending interpret, brak nowych kart. Retry tej wiadomości. | F:111–140 |
| Clarifier failure | Kind clarification_request zapisany, pytanie nadal otwarte, pending clarify. Retry bez interpretera. | F:100–126 |
| Astra timeout → mini success | Jedna logiczna facylitacja, dwie próby usage, jeden commit wyników mini. | T:41–67; F:34–43 |
| Oba timeout / inny terminalny transport / structure failure | Brak commit propozycji, istniejący stan zachowany; usage i pending facilitate pozostają. | G:176–193; F:26–35 |
| Część propozycji semantycznie błędna | Częściowy commit dopuszczonych danych; relationErrors mają szerszy rollback. Możliwa continuity wymagająca retry. | E:125–145; G:195–220; F:36–98 |
| Zerwane API / 400/413 bez snapshotu | UI zachowuje poprzedni snapshot i failedAction; nie widzi nowych rezultatów backendu, może ponowić koszty. | api:8–22; P:84–107 |
| Błąd sessionStorage | UI nadal działa; wyjątek jest ignorowany, odtworzenie po reload niegwarantowane. | P:66–71 |

## 5. Mapa B: funkcje zapisujące stan → wszyscy osiągalni wywołujący

Poniżej zamknięty graf **produkcyjnych zapisów V2** znalezionych w analizie. Bezpośrednie wywołania testowe/eval są wydzielone, aby nie mylić możliwości funkcji z UI. Przyjęcie payloadu sesji jest osobnym źródłem stanu, nie wynikiem bieżącej facylitacji.

| Writer (co zmienia) | Bezpośredni caller → wejścia osiągalne | Lokalizacja |
|---|---|---|
| `createProblemV2Session` | `runProblemV2` gdy brak body.session → każda akcja API, także błędna | S:13–21 ← F:16 ← api:14 |
| `readProblemV2Session` / migracje / naprawa statusów / current | `runProblemV2` dla każdego snapshotu → każda akcja; bez LLM | S:24–99 ← F:16 |
| `Flow.message`: messages.push, inputCollection reset | `runProblemV2` action message | F:129–140 ← P:138 / API bezpośrednio |
| `Flow.interpret`: pending, kind, question.status, interpretations.push | message; retry interpret. Clarify jest podgałęzią, nie osobnym action | F:111–126 ← F:140,159 |
| `Flow.decide`: karta text/edited/status | action decide | F:142–149 ← P:21–38 |
| `Flow.clarify`: pending, assistant message, clear pending | interpret przy kind clarification_request; retry clarify | F:100–109 ← F:119,163 |
| `admitSemanticOutput`: staging relacji, resolutions, contradictions | Tylko `facilitateProblemV2` po structure pass; nie mutuje wejściowej sesji | E:66–147 ← G:195 |
| `admitProblemInsights`: staged upsert | Tylko `facilitateProblemV2`; mapę proposalIds czyta panel | N:42–74 ← G:196–197 |
| `admitActionPlanOutput`: staged directions/inputs | Tylko `facilitateProblemV2`; resolver czyta panel | A:107–182 ← G:198–199 |
| `prepareQuestionPanel`: lista panelu, nie trwała sesja | Tylko `facilitateProblemV2`; auto verification, retire override, dopisanie kotwic | Q:6–96 ← G:199 |
| `facilitateProblemV2`: pruning direction, applyInputCollection, exploredAreas | `Flow.facilitate` → ostatnia decide / interpret bez kart / retry facilitate | G:200–215 ← F:28 ← F:126,149,161 |
| `applyInputCollection`: staged readiness | Wyłącznie `facilitateProblemV2`, pod warunkiem braku relationErrors | A:185–205 ← G:208 |
| `Flow.facilitate`: commit arrays, question IDs/statusy, assistant, pending/recovery | Te same trzy wejścia; commit po call.success, continuity po commit | F:24–98 ← F:126,149,161 |
| `Flow.finish`: contradictions.current | Prawie każde zakończenie run, także błędne; przygotowanie planu też | F:18–20 ← gałęzie F:25–167 |
| `recordProblemV2Usage`: ledger i sumy | wrapper F:23 → każda próba facilitate / interpret / clarify; failure też | U:56–78 ← F:23,34,105,115 |
| `loadSession`: lokalna naprawa open→retired | inicjalizator useState przy mount Page; nie backend | P:9–19,45 |
| `Page.run`: replace snapshot / diag merge / UI flags | Wszystkie callbacki message, decide, retry, prepare_plan | P:74–108,134–156 |
| efekt storage / `reset` | zmiana session / resetbutton; reset bez API | P:66–71,109–119 |
| `resetAuthDev`: clear storage | globalny skrót DEV App, niezależny od Page | App:1874–1884,3191–3204 |

`interpretProblemV2Message`, `clarifyProblemV2Question`, `buildFacilitatorContext`, `actionPlanState`, `problemInsightState`, `questionState`, `summarizeProblemV2Session` i `buildProblemV2PlanHandoff` same nie zapisują trwałego stanu; zwracają dane/pochodne. Validation helpery mogą rzucać błędy, ale commit jest wyżej. Źródła: I:8–39, C:3–26, G:109–132, A:52–75, N:24–40, Q:99–107, S:102–116, handoff:7–21.

**Poza produkcyjnym wejściem:** `evaluateFixture` tworzy sesję, może wywołać interpreter bez Flow, wymusza pending facilitate, wysyła message i automatycznie akceptuje wszystkie karty. Testy wywołują admission/read/builders bezpośrednio, z pominięciem wcześniejszych bramek. [eval:11–23,34–74](../scripts/eval-problem-v2-semantics.mjs#L34-L74). Nie są to dodatkowe runtime akcje użytkownika.

## 6. Mapa odczytu/zapisu i niezmienniki

| Struktura | Tworzenie / modyfikacja / status / usuwanie | Odczyt i zależności |
|---|---|---|
| Session id/version/language | S:create/read; version→4; język istniejący ze snapshotu; reset UI usuwa cały snapshot | F:16, wszystkie dalsze funkcje; brak server revision/CAS |
| messages | F:135–136 user; F:64–65 assistant questions; F:108 clarification; F:118 kind; read whitelist S:33–37 | I latest+linked clarification (I:23–27), C pełna chronologia, G pełna historia, E literal evidence, UI chat. Brak delete poza reset |
| interpretations | F:122–124 append; F:143–147 accept/change/reject; S:38–42 odtworzenie | pending gate F:22; G context, UI cards/confirmed knowledge. Nie są źródłem cytatów evidence |
| questions | Q staging; F:48–77 UUID/panel/history; F:121 answered; F:60 retired; S:93–95 oraz P:15–16 naprawa | G history i current; I/C linked question; A importance; N tests; UI karty/selector. Historia append-only, statusy nie są append-only |
| currentQuestionIds | F:58 zastępuje listę max3; S:86–95 sprawdza/naprawia | Q current-open; F continuity; UI może pokazywać także answered. `open` poza panelem nie jest aktywnym pytaniem |
| contradictions | E:131–145 append/dedup; S:49 migracja reset dla unversioned; S:98/F:19 current recompute | E eligibility; A source; G/UI. Nie ma edycji/usunięcia istniejącej poza migracją/reset; current to pochodna evidence |
| supersessions | E:71–83 append; relation transaction rollback E:125–129; S:53 migracja reset | E overlap unieważnia stare cytaty; G/A/N currentness. Nie usuwa user message ani interpretacji |
| inconsistencies/resolution | E:85–112 append/resolution; same-source dedup; rollback; S:56 migracja reset | Q auto verification; E disputed evidence; G/UI. Rozwiązanie nie usuwa historii issue; answered question nie rozwiązuje issue automatycznie |
| problemInsights | N:42–74 create/update; type immutable; LLM może zmienić status; S:61 kasuje przy wersji <4 | N derived current/tests; Q references; G context; diagnostics. Stale evidence nie przepisuje automatycznie statusu na retired |
| exploredAreas | G:215/F:39 zastępuje całą listę max10; S:60 przycina/reset legacy | G:123 context; summary; brak backendowej bramki „temat zamknięty”, brak powiązania z answered |
| actionPlanDirections | A:121–141 create/update status/evidence, statement immutable; G:201–207 usuwa **nowych** candidates bez importance question; S:62 migracja <3 reset | Q candidate importance; A eligibility/inputs; G/D. Potwierdzenie należy do LLM, ważność dowodów do backendu |
| actionPlanInputs + sources | A:147–181 append/dedup lub dołączenie sources; brak delete/merge/remove-source operacji; S:63 migracja <3 reset | A:52–75 current if any eligible, distinct count = liczba rekordów, single ownership źródła; G/D/handoff |
| inputCollection | create/reset collecting; F:139 każda message; A:185–205 admitted LLM collection; S:64 odtworzenie | UI prepare gate, F:152–154 handoff. Read sprawdza kształt, nie odtwarza wszystkich warunków admission |
| pendingOperation/recovery | F:27,101,112 ustawia; failure zostawia; F:82–98 continuity; sukces clear; S:67–79 czyta | F retry/gates; P blocked/retry; G recovery context. Nie jest lockiem serwerowym, trwa w snapshotcie klienta |
| aiUsage.calls i sumy | U:56–78 append każdej próby; U:31–54 read/recompute; reset usuwa | UI usage, diagnostics. Call UUID, null unknown cost; brak zewnętrznej księgi rozliczeń i exactly-once append guard |
| facilitationDecision, novelty, proposal index maps | G/Q/N/A tylko wynik aktualnego wywołania; novelty nie trafia do question record; decision nie do session | G/F diagnostics i continuity; mapa index służy tylko bieżącemu admission. Reload traci uzasadnienia decyzji poza tym, co zapisano w obiektach |
| diagnostics / error / failedAction / draft / replyId / busy / planPrepared | P useState/run/reset; `inFlight` useRef; diagnostics merge poprzedniego nie-null z nowym | Wyłącznie UI; nie persistowane w sessionStorage; polecenie failedAction ma pierwszeństwo nad API retry |
| sessionStorage | P:66–71 cały snapshot, niekoniecznie po udanym request; wyjątki ignorowane; DEV clear i reset | P load; per-tab/origin, nie cloud. Ręczna zmiana snapshotu przechodzi przez S przy API |

## 7. Porównanie map i ścieżki poza głównym przepływem

1. Każdy production writer semantyczny z mapy B dochodzi do jednego z wejść mapy A: message, decide, retry albo **read dowolnej akcji**. Wyjątki lokalne (load/reset/storage/global DEV clear) mają osobne wiersze. `prepare_plan` nie generuje semantyki, ale przez read/finish może ją migrować/przeliczyć.
2. Staging nie oznacza transakcji całej odpowiedzi: relacje mają grupowy rollback; inne kandydaty lokalne odrzucenia; exploredAreas aktualizuje się mimo relationErrors; continuity error jest **po** commit. Nie wolno utożsamiać `ok:false` z „nic nie zapisano”. E:125–145; G:195–220; F:34–98.
3. Dane mają dwa źródła: admission LLM oraz odtworzony snapshot klienta. Walidacja `read` jest słabsza niż warunki admission/readiness. Zatem nie wszystkie stany osiągalne przez API są osiągalne przez poprawny ciąg UI. S:24–99; A:78–103; F:151–154.
4. Runtime compatibility ze starym outputem jest osiągalna w produkcyjnym parserze, nie tylko w testach. G:134–161 → Q:8/36 → F:46–66. Provider strict schema powinien ograniczać jej występowanie live, ale backend nie sprawdza wersji odpowiedzi.
5. Importowany legacy router ≠ uruchomione legacy generatory. V2 omija preprocess, escalation i generic base prompt; oddzielny `/api/engine2` pozostaje w dispatcherze. Niemniej globalny App działa równolegle: logout może zapisać **inne, legacy** dane. `buildSessionDetailForSave` bierze enginePreview/currentEngineSession, nie V2 state. [App:7709–7785](../src/App.tsx#L7709-L7785), App:8055–8178; R:325–387; [server:440–445](../server.mjs#L440-L445).
6. `legacySemanticFunctionsCalled: []` jest stałą w F:17, a nie śledzeniem wszystkich wywołań aplikacji. Test architektury potwierdza graf importów V2, nie globalne efekty App ani requesty produkcyjne.
7. Diagnostyka UI może łączyć stary facilitatorCall/backendResult z nowymi pochodnymi sesji. Reload zachowuje ledger, nie pełne rawOutput/context. Nie wolno bez identyfikacji tury traktować zrzutu panelu jako jednego atomowego wykonania. P:88–97; U:56–78; D:8–19,111–123.

## 8. Wykonane próby i granica kompletności

Próby 2026-10-10: rzeczywiste `runProblemV2`, handler, router, client; wyłącznie `globalThis.fetch` zastąpiony kolejką kontrolowanych JSON completion envelopes. Bez sieci i opłat. Skrypt tymczasowy, bez zmian testów repo.

| Próba | Zaobserwowany wynik |
|---|---|
| Facilitate z `Siła  osiowa` w user message | Diagnostic context zachowuje 2 spacje; provider body ma 1. |
| Retry facilitate, sześciopolowy wynik bez activity/novelty | ok=true, pending=null, decision=null. |
| Message z replyToQuestionId retired pytania | ok=true, pytanie answered, current IDs puste. |
| Nowa inconsistency, output.questions=[] | generated=0, applied=1, nowe pytanie z issue.question. |
| Handler bez auth, snapshot sufficient_for_plan + 0 inputs + 1 open | HTTP 200, generator_not_implemented. To dowód braku rewalidacji w tej ścieżce, nie dowód gotowości merytorycznej. |

**UNVERIFIED:** live jakość LLM i provider strict schema; produkcyjny hosting/ENV/timeout; browser interaction (Playwright zatrzymany na `listen EPERM 127.0.0.1:5173`); skutki wszystkich globalnych hooków App w zalogowanej sesji z wcześniejszym legacy stanem; utrata odpowiedzi/dwie karty/współbieżne żądania na rzeczywistej sieci. Sposób sprawdzenia i klasyfikacja ryzyk: drugi dokument. Statyczną osiągalność callbacków potwierdzono; nie zastępuje to przeglądarkowego śladu wykonania.
