# MakeMyProblem LPM — B5: wspólna historia rezultatów

Data: 2026-10-10. Zakres: lokalny `problem-lpm-v1`, etap B5. Implementacja i regresje offline zakończone. Browser E2E niezaliczone z powodu ograniczeń środowiska; nowa sesja live nie została uruchomiona.

Aktualizacja po dwóch nieudanych przebiegach użytkownika poza sandboxem: [diagnostyka i poprawka fixture Playwright](engine2-lpm-b5-playwright-diagnosis.md). Wejście 5173 przekierowuje na serwer LPM (domyślnie 5175); pierwotny test blokował jego moduły. Naprawiono rozpoznawanie końcowego originu i przypięcie prywatnego API. Wynik E2E po poprawce nadal wymaga rzeczywistego przebiegu poza sandboxem. Poniższe liczby regresji opisują zakończenie pierwotnego etapu B5.

## 1. Wynik i granice

`projectAcceptedResults(session, events)` jest wspólną, odczytową projekcją dla Context Buildera, DEV UI, CLI i eksportów. Odtwarza zaakceptowane rezultaty z manifestów oraz dokładnych wersji zapisanych w zdarzeniach. Nie ma nowej tabeli, migracji, writera ani dodatkowego stanu semantycznego. Zmiana bieżącego planItem lub claim nie nadpisuje dawnej prezentacji.

Usunięto tymczasową blokadę B3 `B5_ACCEPTED_RESULT_HISTORY_REQUIRED`, która zatrzymywała kolejną turę po rezultacie bez pytania. Zastąpił ją rzeczywisty odczyt historii; nie jest to wyłączenie walidacji. Brak zdarzenia, dokładnej wersji lub obowiązkowego manifestu powoduje jawny błąd, a nie podstawienie bieżącej treści.

Nie zmieniono Semantic Decision Schema, Compilera, Integrity, reducera, Gateway, ledgera, atomowości, zasad wyboru strategii, bramki PLAN ani przypiętych wersji promptów i schematów. Zmiana Controllera dotyczy wyłącznie pobrania autoryzowanej historii do kontekstu i klasyfikacji jej błędu. Nie zmieniono legacy Engine 2, MakeMyIdea, produkcyjnego UI/routingu ani konfiguracji uruchamiania serwerów. Nie wykonano płatnych API ani generatora Action Planu.

## 2. Zmienione pliki

| Plik | Zmiana B5 |
|---|---|
| `src/lib/server/problem-lpm/acceptedResultsProjection.ts` | Nowa czysta projekcja historycznych rezultatów, rozmowy, pytań, review i dostępności |
| `src/lib/server/problem-lpm/controllerContext.ts` | Wspólna historia w semantic context; dokładne źródła historycznych evidence; usunięcie blokady B3; jawne błędy pokrycia |
| `src/lib/server/problem-lpm/controller.ts` | Autoryzowany odczyt zdarzeń i przekazanie ich do Context Buildera przed rezerwacją próby |
| `src/lib/server/problem-lpm/devProjection.ts` | Udostępnienie tej samej historii oraz statusów pytań |
| `src/lib/server/problem-lpm/devSessionReport.ts` | Wspólna historia w JSON i Markdown, w istniejącym sanitizowanym eksporcie |
| `dev/lpm-ui/ConversationHistory.tsx` | Nowy komponent odczytowy w istniejącym lewym panelu: kolejność, wersje, pytania, kierunki, decyzje i zgoda PLAN |
| `dev/lpm-ui/main.tsx` | Integracja historii, wspólna kolejność pytań/review, wybór kierunku po karcie, rozróżnienie dostępności w diagnostyce |
| `scripts/lpmRunner.ts` | Wspólna historia i statusy w CLI; `/diag` używa pełnego, sanitizowanego eksportu |
| `tests/fixtures/problemLpmHistory.ts` | Rzeczywisty Gateway, Controller, HTTP adapter i plik SQLite z kontrolowanymi odpowiedziami bez sieci |
| `tests/unit/problemLpmAcceptedResults.test.ts` | 9 nowych testów projekcji i rzeczywistego komponentu React przez SSR |
| `tests/integration/problem-lpm/acceptedResults.test.ts` | 12 nowych testów integracyjnych pokrywających 15 kryteriów B5 |
| `tests/integration/problem-lpm/semanticController.test.ts` | Dawny test blokady B5 zastąpiony testem kontynuacji z przyjętą historią |
| `tests/unit/problemLpmSemanticIntegrationContract.test.ts` | Zamknięcie dawnego TODO przez wskazanie wykonywanych testów integracyjnych B5 |
| `tests/browser-lpm-existing/history.spec.ts` | Dwa przygotowane scenariusze browser E2E korzystające wyłącznie z istniejącego serwera |
| `docs/engine2-lpm-semantic-projection-b5.md` | Ten raport |

Lista obejmuje zmiany tego etapu, a nie wcześniejsze, już obecne modyfikacje i pliki nieśledzone w workspace. Dokument kontraktu i historyczny review nie zostały zmienione.

## 3. Struktura i odtwarzanie

Wersja projekcji: `lpm-accepted-results-1`. Istniejący renderer manifestu: `lpm-semantic-result-1`.

```ts
{
  version, matrixRevision, lastEventSequence,
  coverage: { completeEventLog, historyTruncated: false, omittedResultIds: [] },
  results: [{
    resultId, rootStepId, runId, attempt, commandId,
    presentationRevision, presentationEventSequence, rendererVersion,
    type, responseType,
    orderedItems: [{ kind, id, entityRevision, entityEventSequence, content, review }],
    nextAction, strategy,
    delivery: { accepted: true, available_to_ui: true, rendered: 'unknown' }
  }],
  conversation: [
    { type: 'source', source, eventSequence, withinEvent, id },
    { type: 'result', resultId, eventSequence, withinEvent, id },
    { type: 'review', reviewId, eventSequence, withinEvent, id },
    // także historyczne typed interactions i odrębna zgoda na PLAN
  ],
  questions: [/* niezmienne interactions + answers, status, statusHistory */],
  reviews: [/* komenda, target, akcja, sourceId, dokładne before/after */],
  pendingReview: [/* istniejące bieżące zadania review, z presentedIn lub null */],
  availability: [/* accepted / available_to_ui / rendered / reason */],
  issues: [/* kod i konkretny brak */]
}
```

Chronologia wskazuje rezultat i review przez ich tożsamość. Treść jest dostępna w tej samej projekcji, bez drugiej kopii pełnych kart w każdym wpisie chronologii. To zmniejsza powielanie kontekstu bez usuwania historii.

Odtwarzanie:

1. Ograniczenie logu do danej sesji i revision/eventSequence odczytanego snapshotu. Późniejszy równoległy commit nie zmienia tego odczytu. Sprawdzenie ciągłości logu od zdarzenia `created`.
2. Indeks dokładnych wersji `(kind, id, revision, eventSequence)` z `event.changes`. Nie wykonuje się ponownie Compilera ani walidacji semantycznej.
3. Odczyt manifestu z jego pierwotnego zdarzenia. Wymagane są zgodne: przyjęcie atomowe w istniejącym profilu B2, receipt próby i zdarzenia, komenda/revision, zakończony rootStep oraz wspierany renderer. Sam `run.complete`, sparsowany JSON albo stan strategy nie wystarczają.
4. Rozwiązanie każdego `orderedItem` do dokładnej wersji historycznej. Manifest może wskazywać wersję utworzoną wcześniej: ponowne przedstawienie istniejących kierunków nie wymaga ich aktualizacji.
5. Zachowanie kolejności manifestu. Bez sortowania kierunków po UUID, treści albo kolejności w bieżącej matrix.
6. Wpisy użytkownika i decyzje review odtwarzane z rzeczywistych zmian Gateway. `accept/change/reject` wynika z dokładnego efektu istniejących komend, porównania wersji oraz receipt; nie z interpretacji tekstu. Zgoda na PLAN pochodzi z istniejącego `planApproval`.
7. Deduplikacja prezentacji po `resultId`. Sprzeczny manifest daje błąd; pierwotnego porządku nie zastępuje późniejszy snapshot.

Historyczny `content` pozostaje niezależny od aktualnej matrix. Oba odczyty łączy stabilne ID, a konkretną prezentację wskazują revision/eventSequence. Evidence zachowuje oryginalne sourceId/quote/start/end. Projekcja nie rozwiązuje cytatów ponownie i nie zmienia zakresów.

Niekompletna historia jest oznaczona przez coverage/issue. Między innymi: `ACCEPTED_RESULT_EVENT_MISSING`, `HISTORICAL_RESULT_VERSION_MISSING`, `ACCEPTED_RESULT_MANIFEST_MISSING`, `CONFLICTING_RESULT_MANIFEST`, `UNSUPPORTED_RESULT_RENDERER`. Niepublikowane semantic pytania nie pojawiają się jako indywidualne karty zastępcze.

## 4. Context Builder, kolejność i ciągłość

Aktywny Controller pobiera log przez istniejący Gateway z tym samym owner/session. Builder pracuje na snapshotcie poprzedzającym rezerwację API; dotychczasowy CAS sprawdza tę revision przed wywołaniem. Kontekst zawiera `acceptedHistory` z tej samej funkcji co UI i eksport, osobną bieżącą `matrix`, aktualną wiadomość, oryginalne źródła i dotychczasową correction. Historyczne evidence dopina właściwe oryginały do słownika źródeł.

Semantic lista pytań i kolejność dostępnych review są wspólne z UI. Chronologia pozwala odczytać, co zostało dopuszczone do pokazania i co użytkownik później odpowiedział. Nie oznacza tego jako faktycznie przeczytane.

Test B,A zapisuje kandydatów w innej kolejności niż prezentacja: `understanding.planItems=[A,B]`, `response.planItems=[B,A]`. Po restarcie SQLite kolejność pozostaje `[B,A]`. Wypowiedź „ten drugi jest ważniejszy” jest zwykłym źródłem, bez automatycznego `aboutPlanItemId`. Kontrolowany model odczytuje drugi element historii i jawnie wskazuje A w kolejnej decyzji. Backend rozwiązuje wyłącznie tę referencję. Jest to dowód ciągłości danych, nie dowód interpretacji przez rzeczywisty `gpt-4.1-mini`.

Przekroczenie dotychczasowych 64 000 bajtów kończy się `CONTEXT_LIMIT`; nie usunięto tego limitu i nie dodano cichego przycinania. Niepełny przekazany log lub błąd odtwarzania daje `ACCEPTED_RESULT_HISTORY_UNAVAILABLE` przed rezerwacją API. Parametr zdarzeń można nadal pominąć w izolowanych fixtures budowania pakietu; działający Controller zawsze przekazuje log, również gdyby był pusty. Zarejestrowane accepted manifests bez zdarzeń są błędem również w fixtures.

Historyczne runs z wcześniejszym przypiętym kontraktem nadal korzystają z ich dotychczasowego promptu/parsera/schematu. Testy restartu, rozpoznawania wersji i rzeczywistego przygotowanego requestu przechodzą. W B5 nie ma nowego schematu OpenAI ani zmiany promptu wyboru strategii.

## 5. Rezultaty bez interaction i jedna ścieżka pytań

| Wariant | Odczyt i UI |
|---|---|
| PROPOSE z nowymi kierunkami, zero pytań | `directions`, rzeczywiste planItems w kolejności response; bez notice/interactions |
| Prezentacja istniejących kierunków | Nowy manifest tej prezentacji z exact refs do dawnych wersji; bez sztucznego update |
| Review | `review`, oryginalne karty i istniejące accept/edit/reject controls; przygotowanie, a nie ukończona propozycja rozwiązania |
| Istniejące pytanie/akcja oceny | `await_existing`, istniejące targety i controls; nie powstaje nowa prośba poza QuestionItem |
| Legalny PLAN | `handoff`, wybrane wersje i assessment; odrębna komenda zgody użytkownika, bez nowego pytania |

Niezmienione schema, Compiler i admission wymagają formalnego QuestionItem dla każdego nowego requestu. Limit trzech pytań/rootStep i stabilne slots pozostają w istniejącym ledgerze. Projekcja nie tworzy pytań ani nie wykrywa ich znakami zapytania/regexem. Semantyczna nowość pozostaje decyzją modelu.

Statusy pytań są odczytowe. Powiązany source daje `answered`; bez odpowiedzi zamknięty/odłożony thread daje `withdrawn`, inaczej `open`. Odpowiedź zachowuje pierwszeństwo przed późniejszym zamknięciem wątku. `statusHistory` pokazuje zmiany na konkretnych zdarzeniach. Inne pytania nie znikają po odpowiedzi na jedno. Nie nadpisuje się niezmiennego InteractionData ani jego pierwotnej prezentacji.

## 6. Istniejący DEV UI i CLI

Layout zachowany. Lewy panel pokazuje oryginalne wypowiedzi i zaakceptowane rezultaty chronologicznie. Kierunki mają numerowaną kolejność, wskazanie przedstawionej wersji i informację, gdy bieżąca wersja różni się od historycznej. Bieżąca LPM nadal jest w prawym panelu. Nieprzyjęte odpowiedzi pozostają w diagnostyce i eksporcie, nie w rozmowie rezultatów zaakceptowanych.

Wybór „Odpowiedz na to pytanie” oraz lista ludzkich tekstów pytania wiążą odpowiedź ze stabilnym interaction ID. Kotwice skali pochodzą z oryginalnego pytania. Wybór „Oceń znaczenie tego kierunku” wiąże późniejszy tekst z istniejącą komendą `confirm_direction`; swobodny tekst „ten drugi” nie uruchamia takiego powiązania samodzielnie.

„Wyślij i analizuj” zachowuje istniejący dwukrokowy pipeline: Gateway zapisuje oryginał, następnie Controller analizuje. Dla wybranego kierunku wykorzystuje tę samą ścieżkę z `confirm_direction`. Nie scalono operacji backendu. Pending command/run ID pozostaje w sessionStorage; powtórzenie po utracie odpowiedzi nie zapisuje drugi raz wypowiedzi. Istniejąca blokada równoległego wykonania, stany busy/pending/running, błędy i retry pozostały. Odświeżenie i otwarcie sesji nie uruchamiają LLM.

Po review można użyć osobnego „Kontynuuj z LLM” bez nowej wypowiedzi. PLAN pokazuje istniejącą zgodę i route; historyczna gotowość nie udaje aktualnego assessment. Przy innej revision control jest nieaktywny, a Gateway nadal sprawdza bramkę, w tym osobną zgodę dla simple. Generator pozostaje niewdrożony.

Prawy panel zachowuje strategy, matrix, threads/statusy, claims/relations, planItems, metryki i recovery B4. Diagnostyka rozróżnia `accepted`, `available_to_ui` oraz **`rendered=unknown`**. Nie wdrożono telemetrii renderowania; GET API i wynik SSR nie są dowodem pokazania danych człowiekowi.

CLI `/history` korzysta z tej samej projekcji; `/show` pokazuje kolejność ostatniej prezentacji oraz otwarte pytania/review z tej historii. `/diag` korzysta z pełnego sanitizowanego eksportu zamiast wypisywania surowych requestów i odpowiedzi transportowych.

## 7. Eksport i diagnostyka

Istniejący endpoint report odczytuje jeden snapshot oraz ograniczony do niego log/receipts. JSON zawiera `acceptedHistory`; Markdown renderuje dokładnie te same dane. Zachowano pełne zdarzenia, źródła, bieżącą matrix, strategie, approvals/PLAN, review, wszystkie próby, odrzucone operacje i powody, correction/recovery/retry oraz czas/tokeny/koszt/model. Brakujące koszty pozostają null.

Stosowany jest istniejący sanitizer: usuwa aktywne credential/CSRF/sekrety środowiska, transport/headers/request/prompt i surowe odpowiedzi. Odrzucone poprawnie parsowalne semantic proposals są nadal dostępne jako diagnostyka, z wyraźnym rozdzieleniem od zaakceptowanych rezultatów. Redakcje dotyczą eksportu; nie zmieniają oryginałów w bazie. Przy redakcjach pełna równość tekstu UI i eksportu nie jest oczekiwana. Bez sekretów test potwierdza dokładną równość całej `acceptedHistory` i obecność jej JSON w Markdown.

Historia nie jest przycinana. Coverage informuje o niepełnym dostarczonym logu; eksport zawiera też błędy projekcji. B4 pozostaje tą samą odczytową diagnostyką, z tymi samymi trwałymi faktami. Reload i recovery nie przeliczają pierwszego odrzucenia na podstawie późniejszej poprawnej odpowiedzi.

## 8. Wykonane testy

Wyniki po końcowych zmianach:

| Zestaw | Wynik |
|---|---|
| Unit LPM + DEV/export/operation flow/routing/launcher, regresje B1–B4 | **213 PASS**, 15 plików; bez pozostałego TODO B5 |
| Wszystkie integration `problem-lpm`, regresje B1–B4 | **118 PASS**, 7 plików |
| Nowe unit B5 | **9 PASS**; czysta projekcja/ledger/reducer oraz rzeczywisty React SSR, bez roszczenia E2E |
| Nowe integration B5 | **12 PASS**; real Gateway, Controller, Compiler, Integrity, reducer, plik SQLite, offline HTTP |
| TypeScript backend/CLI | **PASS**: `tsconfig.lpm-runner.json` |
| TypeScript DEV UI | **PASS**: `dev/lpm-ui/tsconfig.json` |
| Strict TypeScript nowych fixtures/unit/integration/browser | **PASS** |
| Wykrywanie przygotowanych browser testów B5 (`--list`) | **PASS**: dwa testy; to nie wykonanie E2E |
| Browser smoke na istniejącym serwerze | **BLOCKED / FAIL przed otwarciem strony**: Chromium Mach bootstrap permission denied |
| Browser scenariusze B5 | **NIEWYKONANE**; przygotowane do uruchomienia poza sandboxem |
| Nowa sesja live / płatny API | **NIEWYKONANE** |

Łącznie **331 testów offline PASS**. Odpowiedzi modelu są kontrolowane, dlatego liczby nie mierzą jakości facylitacji ani realnej zgodności zdalnego API. Fixture sprawdza faktyczne body `response_format` przygotowane przez `OpenAIControllerProvider`, wraz z strict Semantic Decision Schema, bez sieci.

Mapowanie 15 wymaganych kryteriów na testy:

| Kryterium | Dowód offline |
|---|---|
| 1. B,A → reload → „ten drugi” | Pierwszy integration B5: exact order po ponownym otwarciu bazy; model otrzymuje tę historię i jawnie wskazuje A |
| 2. Dawna karta po zmianie bieżącej treści | Integration aktualizacji A oraz SSR komponentu: dawna treść/wersja pozostaje |
| 3. PROPOSE bez QuestionItem | Integration nowych i istniejących kart, zero interactions, przyjęty manifest |
| 4. ASK trzy pytania, odpowiedź na jedno | Integration ASK Z,A,M, odpowiedź na A z exact reply ID |
| 5. Statusy pozostałych pytań | Ten sam test: Z/M pozostają open; po jawnej decyzji modelu o deferred są withdrawn, A nadal answered |
| 6. CONFIRM kotwice 1–10 | Integration dokładnych anchors i powiązanej odpowiedzi score=1; brak automatycznego progu importance |
| 7. Accept/change/reject | Integration rzeczywistych komend review/edit_review i starych/nowych evidence |
| 8. Odrzucony rezultat nie jest historią | Integration dwóch odrzuceń oraz unit: brak manifestu/rejected receipt/brak dokładnej wersji nie daje kart zastępczych |
| 9. Retry bez duplikatu | Integration recovery i cached retry po restarcie: identyczne zdarzenia/projekcja, jeden wynik |
| 10. Restart SQLite zachowuje kolejność | Porównanie całej projekcji przed/po reopen, także przy ponownym przedstawieniu starych wersji |
| 11. CONTINUE po review | Kolejny rzeczywisty request zawiera trzy decyzje, poprawioną current matrix i pierwotne karty |
| 12. PLAN bez nowego pytania | Integration standard/simple, osobny prepare_plan i wymagana simpleConsent |
| 13. Eksport vs UI | Dokładna równość wspólnej historii przy tym samym snapshotcie, jej JSON obecny w Markdown; rzeczywisty komponent SSR potwierdza kolejność |
| 14. B4 po reload | Integration failure/recovery porównuje trwałe fakty i agregaty przed/po restart; całe B4 suite PASS |
| 15. Odpowiedź na dawne pytanie | Integration await_existing → reopen → reply; pierwotna prezentacja niezmieniona, odpowiedź osobno |

Browser reload, interakcje DOM i prawdziwe pobranie pliku pozostają do sprawdzenia w przeglądarce. SQLite reopen, SSR i testy API nie są przedstawiane jako zaliczenie tych czynności browser E2E.

Polecenia użyte do regresji:

```sh
npx vitest run tests/unit/problemLpm*.test.ts tests/unit/lpmSessionReport.test.ts tests/unit/lpmUiOperationFlow.test.ts tests/unit/lpmDevRouting.test.ts tests/unit/lpmDevLauncher.test.ts
npx vitest run --config vitest.lpm.config.ts
npx tsc --noEmit -p tsconfig.lpm-runner.json
npx tsc --noEmit -p dev/lpm-ui/tsconfig.json
npx tsc --noEmit --target ES2022 --module ESNext --moduleResolution Bundler --allowImportingTsExtensions --strict --skipLibCheck --noUnusedLocals --noUnusedParameters --jsx react-jsx tests/fixtures/problemLpmHistory.ts tests/integration/problem-lpm/acceptedResults.test.ts tests/unit/problemLpmAcceptedResults.test.ts tests/browser-lpm-existing/history.spec.ts
```

## 9. Browser E2E i ograniczenia środowiska

Nie uruchamiano Vite na 5176 ani żadnego dodatkowego serwera. Użyto istniejącego `playwright.lpm-existing.config.ts`: `baseURL=http://127.0.0.1:5173`, bez `webServer`. Taka konfiguracja nie uruchamia procesu serwera; `reuseExistingServer` nie jest potrzebne bez sekcji `webServer`.

Read-only próba `curl` do `http://127.0.0.1:5173/dev/engine2-lpm` zwróciła exit 7 — brak połączenia z tego środowiska. Sama ta próba nie rozstrzyga, czy przyczyną jest izolacja, czy dostępność procesu użytkownika.

Próba istniejącego browser smoke zakończyła się podczas uruchamiania Chromium:

```text
FATAL: base/apple/mach_port_rendezvous_mac.cc:156
bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer.…:
Permission denied (1100)
```

Log zawiera również `kill EPERM`. Jest to ograniczenie uruchomienia przeglądarki/Mach IPC w sandboxie, przed nawigacją do aplikacji. Nie jest wynikiem walidacji LPM ani dowodem błędu Vite. Obecny profil narzędzi zabrania eskalacji (`approval=never`), więc testu poza sandboxem nie uruchomiono z tej sesji. Nie modyfikowano aplikacji w celu obejścia tych ograniczeń.

W zwykłym terminalu Maca, przy już działającym serwerze 5173 i zainstalowanej przeglądarce Playwright:

```sh
npx playwright test --config playwright.lpm-existing.config.ts history.spec.ts
```

Opcjonalnie wszystkie istniejące-server testy:

```sh
npx playwright test --config playwright.lpm-existing.config.ts
```

Scenariusze pobierają prawdziwe zasoby DEV UI z końcowego lokalnego originu, rozpoznanego po przekierowaniu wejścia 5173. Wszystkie `/api/` requesty są przechwytywane: LPM API obsługuje prywatny Gateway/Controller/SQLite w katalogu tymczasowym oraz kontrolowany offline provider, przypięty do tego samego końcowego originu. Pozostałe API, obce origins i pozostałe mutujące requesty są blokowane. Nie zapisują sesji live i nie wykonują płatnych API, nawet po zaznaczeniu checkboxa w testowej przeglądarce. To browser integracja UI z realnymi komponentami backendu i kontrolowaną generacją, nie live ewaluacja modelu.

## 10. Nierozwiązane ograniczenia i następny test live

- Brak wiarygodnego render receipt: `rendered=unknown` pozostaje prawidłowym stanem. Nie można dowieść przeczytania na podstawie GET lub zaakceptowanego manifestu.
- Pełny kontekst rośnie. Limit 64 000 bajtów może zakończyć dłuższą sesję jawnym `CONTEXT_LIMIT`. Nie wdrożono paginacji, retrieval ani semantycznego streszczania. Eksport i trwała historia pozostają pełne.
- Historyczne typed-operation LPM interactions są odczytywane z ich oryginalnych zdarzeń. Brak dawnych manifestów prezentacji kierunków nie jest uzupełniany zgadywaniem z dzisiejszej matrix. Uszkodzony/niepełny log daje diagnostykę i wymaga odzyskania danych.
- Nie wykonano browser scenariuszy, realnego wieloturowego `gpt-4.1-mini`, oceny pytań/kierunków ani testów infrastruktury produkcyjnej. Offline provider nie potwierdza semantycznej oceny odrębności, importance lub zdolności dotarcia do wartościowego Action Planu.

Instrukcja pierwszej nowej sesji live, do wykonania świadomie przez użytkownika po browser sprawdzeniu:

1. Uruchom ponownie istniejący `npm run dev:all`, aby backend skompilowany przy starcie wczytał B5. Zatrzymaj poprzedni proces przed restartem; zachowaj pojedynczy Vite na 5173.
2. Otwórz **http://127.0.0.1:5173/dev/engine2-lpm**. Utwórz nową sesję, zanotuj jej ID. Sprawdź skonfigurowany model i dotychczasowe limity; sześć prób obejmuje również correction.
3. Zaznacz zgodę na płatne API dopiero do tego świadomego testu. Wpisz prawdziwy opis i kliknij raz „Wyślij i analizuj”. Sprawdź osobny zapis źródła i jedno wywołanie Controllera.
4. Zapisz faktyczną kolejność kart. Jeżeli model wybrał ASK/DEEPEN, odpowiadaj na jego pytania, bez wymuszania PROPOSE. Zatwierdzaj/poprawiaj/odrzucaj interpretacje według rzeczywistego znaczenia; po review użyj „Kontynuuj z LLM”.
5. Gdy zostanie przedstawione co najmniej dwa kierunki, odśwież stronę i odpowiedz swobodnym tekstem „ten drugi …”, bez wyboru karty. Sprawdź kolejny request/result oraz interpretację modelu względem historycznej kolejności. Backend nie gwarantuje poprawnej interpretacji.
6. Sprawdź jedną wybraną odpowiedź przy kilku otwartych pytaniach, kotwice gdy model użyje CONFIRM oraz zachowanie dawnych kart po korekcie. PLAN badaj tylko po spełnieniu niezmienionej bramki i osobnej zgody; generatora nie oczekuj.
7. Przy recovery obejrzyj błąd/B4 i użyj istniejącego retry. Eksportuj pełny JSON oraz „Kopiuj sesję”, także jeśli test zakończy się niepowodzeniem. Oddziel ocenę techniczną od oceny jakości facylitacji.

**Gotowość:** dane i integracja backendu są gotowe offline do kontrolowanych wieloturowych testów. Pełną weryfikację browser UX należy wykonać poza sandboxem przed nowym testem live. Jakość facylitacji i zachowanie rzeczywistego modelu pozostają niezweryfikowane. Praca zatrzymuje się na B5; nie rozpoczęto migracji produkcyjnej ani kolejnego etapu.
