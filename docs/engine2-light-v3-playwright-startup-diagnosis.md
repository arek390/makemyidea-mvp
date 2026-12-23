# Engine 2 Light v3 — wyścig inicjalizacji w Playwright

Data: 2026-10-22. Poprawka dotyczy wyłącznie testów. Stabilność browser E2E po zmianie pozostaje niepotwierdzona z powodu `EPERM` przy uruchamianiu serwera w obecnym środowisku.

## Przyczyna i dowody

Przeczytano `experiments/engine2-light-phase2b/browser/chat.spec.ts`, `playwright.config.ts`, `public/app.js`, `public/index.html`, `server.mjs`, ścieżkę wykonywania tur w `engine.mjs`, a także wszystkie trzy artefakty z `experiments/engine2-light-phase2b/test-results/chat-perspective-buttons-t-27226-reload-continue-and-explore/`: `error-context.md`, `test-failed-1.png`, `trace.zip` (w tym network, zdarzenia i snapshoty DOM). Screenshot przedstawia pusty czat, pusty textarea oraz stan „Gotowy”, bez błędu backendu. Oryginały zachowano; nowe próby kierowano do osobnych katalogów `/tmp/light-v3-*`. Dodatkowa kopia oryginałów: `/tmp/light-v3-diagnosis-original/`.

**Root cause: błędna synchronizacja inicjalizacji w test fixture/scenariuszu.** Warunek `#sessions option != 0` spełniały stare sesje z wcześniejszego testu, zanim nowa sesja została załadowana. Test wpisał tekst w czasie inicjalizacji. `loadSession()` po odpowiedzi tworzącej sesję ustawia textarea na pending/draft nowej sesji, czyli pusty tekst. Kliknięcie pustego wymaganego formularza nie uruchomiło tury. Nie było odpowiedzi facylitatora, na którą można było czekać.

Dowody z oryginalnego trace, monotoniczny czas w ms:

| Czas | Zdarzenie |
| --- | --- |
| 11782.480 | GET `/api/sessions`: 200; dwie wcześniejsze sesje, w tym „Mam zasilacz 24 V i przewody po 2 m.” |
| 11810.951 | POST `/api/sessions`: 202; nowa sesja `light_5002f2a614d20e55e7d0341dd5105f107c4f87d0334b136d6cb6a2bad1d0c453`, messages/turns/calls puste, busy=false |
| 11816.335 | Snapshot: stare opcje, obie niezaznaczone; asercja obecności opcji już przeszła |
| 11818.377–11838.434 | `fill`; snapshot 11837.955 zawiera „Opis otwierający: stanowisko V-Clamp.” |
| 11840.325–11881.969 | Kliknięcie „Wyślij” |
| 11922.140 | GET nowej sesji: 200, nadal messages=[], turns=[], calls=[], busy=false |
| 11933.242 | Końcowe GET `/api/sessions`: 200; trzy sesje |
| 12867.883–16468.096 | Pięć GET odświeżających nową sesję: 200, nadal pusta historia |
| 16899.514 | Upływ 5000 ms asercji: assistant expected=1, actual=0 |

W całym network trace **zero POST `/turns` i zero POST `/perspective-choices`**. Nie ma więc statusu ani payloadu odpowiedzi tury: żądanie nie powstało. Konfiguracja API ma `mode:mock`, `facilitatorContract:v3`. W trace brak zdarzeń błędów konsoli i pageerror. `error-context.md` potwierdza pusty textarea, pustą historię i notice „Nowa sesja. Poprzednie rozmowy pozostają zapisane.”. Sekwencja oraz przypisanie w `loadSession()` wskazują wyścig inicjalizacji; sam błąd końcowej asercji był jego skutkiem, nie dowodem wolnej generacji. Selektor `.message.assistant` odpowiada rzeczywistemu rendererowi `message ${message.role}`.

Nie dostarczono odrębnego pliku logów oryginalnego backendu. Jego zachowanie można ocenić z odpowiedzi HTTP i pustego stanu w trace, ale nie przypisywano mu nieistniejących logów. Nowe lokalne próby zwracają na stderr `[WebServer] Phase 2B: EPERM`.

## Tryb i izolacja

Playwright uruchamia prawdziwy lokalny serwer Node przez `LIGHT_FACILITATOR_CONTRACT=v3 ... server.mjs --mock --ephemeral --port 5190`, z `reuseExistingServer:false`, jednym workerem, bez retry. `DemoAdapter` generuje kontrolowane odpowiedzi; nazwy modeli w konfiguracji mock nie oznaczają wywołań API. Nie wykonywano LIVE.

Katalog danych jest tymczasowy dla procesu serwera, a nie osobny dla każdego testu. Playwright izoluje konteksty przeglądarki/localStorage, ale lista sesji backendu jest wspólna. Ślad zawiera dwie sesje po pierwszym teście. To ujawniło wadliwy warunek gotowości. Nie jest konieczne czyszczenie współdzielonego backendu: oba scenariusze mają pracować na własnej nowej sesji.

## Minimalna poprawka

Zmieniono tylko `experiments/engine2-light-phase2b/browser/chat.spec.ts`:

- `openFreshChat()` czeka na istniejący komunikat ustawiany dopiero po `loadSession()` i końcowym `sessionList()`, sprawdza wybrane ID oraz pustą historię. Oba testy czatu korzystają z tej bariery. Usunięto także zależność pierwszego testu od dokładnie jednej sesji w całym backendzie.
- `submitAndWait()` wiąże kliknięcie z odpowiedzią POST dokładnej sesji/endpointu, sprawdza 202 i payload błędu, następnie rzeczywisty stan backendu (busy=false i liczba odpowiedzi) oraz DOM. Obsługuje wysyłanie tekstu i oba wybory perspektywy. Błąd tury przerywa oczekiwanie z diagnostyką zamiast wyglądać jak brak elementu.
- Przy niepowodzeniu dołączany jest `chat-diagnostics`: statusy i adresy API, requestfailed, JS/pageerror/console error, stan diagnostyczny backendu, notice, alert oraz draft. Istniejące trace i screenshot pozostają włączone.

Nie zmieniano timeoutów, konfiguracji serwera, produkcji, perspektyw ani readiness. Nie dodano sleep. Przed zmianą wpisywanie mogło wyprzedzić ładowanie sesji; po zmianie interakcja w teście zaczyna się po potwierdzonej inicjalizacji. Potwierdzenie tego zachowania w rzeczywistej przeglądarce nadal wymaga poniższych przebiegów poza sandboxem.

## Dokładna weryfikacja

| Próba | Wynik |
| --- | --- |
| Oryginalny wynik użytkownika | 2 PASS / 1 FAIL, 15.3 s |
| Odtworzenie przed zmianą, `--grep 'perspective buttons'` | Exit 1, `Phase 2B: EPERM`; serwer nie wystartował, test nie został wykonany |
| Po zmianie, wadliwy test `--repeat-each=5` | Exit 1, identyczny EPERM; 0 z 5 wykonań |
| Po zmianie, pełne trzy testy, przebieg 1 | Exit 1, identyczny EPERM; 0 z 3 wykonań |
| Po zmianie, pełne trzy testy, przebieg 2 | Exit 1, identyczny EPERM; 0 z 3 wykonań |
| `node --test experiments/engine2-light-phase2b/perspectives.test.mjs` | 18 PASS / 0 FAIL, 48189.798346 ms |
| Strict TypeScript plików testu i konfiguracji | PASS, exit 0 |
| `git diff --check` | PASS, exit 0 |

Pierwotnego błędu nie udało się ponownie wywołać w przeglądarce w tym środowisku, ponieważ blokada następuje wcześniej. Rozpoznanie opiera się na dostarczonym rzeczywistym trace i kodzie inicjalizacji. Nie zgłoszono 5/5 ani 3/3 PASS po poprawce. Nie eskalowano uprawnień ani nie omijano zarządzanych ograniczeń.

Komendy powtórzenia w zwykłym Terminalu macOS, z katalogu repozytorium (kolejno, bez ręcznego uruchamiania serwera):

```sh
npx playwright test --config experiments/engine2-light-phase2b/playwright.config.ts --grep 'perspective buttons' --repeat-each=5 --output /tmp/light-v3-confirm-repeat5
npx playwright test --config experiments/engine2-light-phase2b/playwright.config.ts --output /tmp/light-v3-confirm-suite1
npx playwright test --config experiments/engine2-light-phase2b/playwright.config.ts --output /tmp/light-v3-confirm-suite2
```

Sprawdzenie TypeScript:

```sh
npx tsc --noEmit --target ES2022 --module ESNext --moduleResolution Bundler --strict --skipLibCheck --types node experiments/engine2-light-phase2b/browser/chat.spec.ts experiments/engine2-light-phase2b/playwright.config.ts
```
