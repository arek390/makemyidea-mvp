# LPM — lokalny interfejs developerski

Stan: 2026-10-10. Zaimplementowany osobny interfejs przeglądarkowy i lokalny adapter HTTP do istniejącego `problem-lpm-v1`. **E2E zablokowane przez EPERM; jakość realnego LLM i ważność aktualnego klucza niepotwierdzone.** Nie wdrażano na Vercel.

## Uruchomienie

**Aktualizacja routingu DEV:** `npm run dev:all` uruchamia teraz również osobny serwer LPM. Wejścia `http://127.0.0.1:5173/dev/engine2-lpm` i `http://localhost:5173/dev/engine2-lpm` wykonują lokalne **307** do `http://127.0.0.1:5175/dev/engine2-lpm`. Interfejs nadal jest obsługiwany na 5175, nie osadzony w głównej aplikacji. Poczekaj na komunikat `LPM local:` po starcie. Bezpośrednie uruchomienie poniżej nadal działa.

W katalogu repozytorium:

```sh
npm run lpm:dev
```

Adres: **http://127.0.0.1:5175/dev/engine2-lpm**. Używaj dokładnie `127.0.0.1`, nie aliasu `localhost`: serwer sprawdza Host i Origin. Jest to osobny proces; nie wymaga `server.mjs`, starego UI ani `npm run dev:all`.

1. Otwórz nową sesję lub podaj istniejące ID `lpm_…`.
2. Wklej opis. „Wstaw fixture V-Clamp” wypełnia pole jawnie oznaczonym syntetycznym opisem; niczego nie wysyła automatycznie.
3. Zaznacz zezwolenie na wywołania OpenAI, aby „Wyślij i uruchom LLM” analizowało wiadomość. Bez zaznaczenia działa tylko zapis oryginału.
4. Wybierz pytanie przez „Odpowiedz na to pytanie” lub listę nad polem odpowiedzi. Dla confirmation pojawia się skala z kotwicami zapisanymi przez LLM.
5. Accept/edit/reject zapisują komendy użytkownika. Po review wybierz „Kontynuuj z LLM”. Kierunek można też potwierdzić własnym tekstem; sam zapis tekstu nie ustawia backendowo importance.
6. Po błędzie Controllera użyj „Ponów operację LLM”. Po utracie odpowiedzi HTTP „Ponów tę samą komendę” zachowuje commandId.

Reload przywraca ostatni sessionId i czyta bazę; nie uruchamia API. Otwarte operacje są odpytywane co 1,5 s. Przycisk zgody na API po reloadzie jest wyłączony. ID sesji z terminala działa z tym samym plikiem bazy i tożsamością.

Konfiguracja tylko na serwerze: `LPM_DEV_PORT` (5175), `LPM_DEV_DB` (`data/problem-lpm.sqlite`), `LPM_DEV_IDENTITY` (`data/problem-lpm-identity.local`), `LPM_MODEL` (`gpt-4.1-mini`), `LPM_MAX_CALLS` (6), `LPM_MAX_COST_USD` (0.25). Zmiana konfiguracji wymaga restartu. Inny model nadal podlega wymaganiom istniejącego adaptera dotyczącym zgodności API i znanych stawek; interfejs nie zgaduje cennika.

Domyślne limity Controllera zachowane: 45 s/cykl, 25 s pierwsze wywołanie, 15 s ewentualna korekta, 5 s rezerwy. Lokalny launcher przyjmuje `LPM_CYCLE_MS`, `LPM_ATTEMPT_MS`, `LPM_CORRECTION_MS` z procesu lub `.env.local`, bez zmiany globalnych domyślnych limitów. Budżet wywołań i kosztu obejmuje wcześniejsze próby sesji. HTTP klient ma timeout 65 s dla zwykłych żądań, a dla `/run` maksimum z 65 s oraz skonfigurowanego cyklu + 10 s. Jego przerwanie nie usuwa komendy ani zapisanego wyniku i jest oznaczone `LOCAL_REQUEST_TIMEOUT`, odrębnie od `TIMEOUT` transportu OpenAI. Diagnoza i konfiguracja jednorazowej próby: [engine2-lpm-live-timeout-diagnosis.md](engine2-lpm-live-timeout-diagnosis.md).

## Ustalenia dotyczące HTTP 401

| Sprawdzony element | Ustalenie w kodzie |
|---|---|
| Stary backend | `server.mjs:loadLocalEnv/loadEnvFile` wczytuje `.env`, następnie `.env.local`, bez nadpisania istniejących zmiennych procesu. Klucz trafia do `callOpenAIChat` / starego runtime jako `OPENAI_API_KEY`. |
| Controller przed poprawką | `scripts/lpmRunner.ts` przekazywał tylko `process.env.OPENAI_API_KEY`. Sam nie ładował plików. `--env-file` lub eksport zmiennej były konieczne. |
| Transport | `controllerProvider.ts:OpenAIControllerProvider.generate` używa natywnego fetch i `POST https://api.openai.com/v1/chat/completions`, z `Authorization: Bearer …`. Stary `openaiClient.js:callOpenAIChat` używa tego samego endpointu i sposobu autoryzacji. Nowy strict schema i max_completion_tokens nie są mechanizmem autoryzacji. |
| Środowisko tego audytu | Klucz obecny w `.env.local`; brak klucza w odziedziczonym środowisku i `.env`. `.env.local` zawiera również `VERCEL`. Nie odczytano ani nie wypisano sekretów w diagnostyce użytkowej. |
| Naprawa | Wspólny dla terminala i przeglądarki `localEnvironment.ts:loadLpmEnvironment`. Kolejność klucza: proces → `.env` → `.env.local`, obsługa cudzysłowów jak w starym serwerze. Wczytuje wyłącznie `OPENAI_API_KEY` i jawne ustawienia LPM, bez `VERCEL`, `NODE_ENV`, `VITE_*` i sekretów innych produktów. Nie zmienia starego serwera. |
| Rzeczywista próba | Jedna próba `GET /v1/models/gpt-4.1-mini` z wybraną konfiguracją: **NETWORK_OR_TIMEOUT**, brak odpowiedzi HTTP, około 144 ms. Nie otrzymano 401 ani 200. Zero wywołań generujących treść. |

**Potwierdzono błąd spójności ładowania konfiguracji, ale nie dowiedziono, że był przyczyną zgłoszonego 401.** Brak klucza wcześniej dawał lokalny błąd konfiguracji; 401 oznacza odrzucenie autoryzacji przez API. Nie można ustalić ważności klucza na podstawie samej obecności pliku ani niedostępnego połączenia. Nie przełączamy automatycznie kluczy ani modeli po 401. Jeśli środowisko procesu zawiera inny klucz niż plik, diagnostyka pokazuje wyłącznie informację o konflikcie i źródło wartości.

Sprawdzenie poza ograniczonym środowiskiem:

```sh
npm run lpm:diagnose
```

To pojedynczy request sprawdzający dostęp do modelu, bez generowania treści. Wypisuje wyłącznie źródło konfiguracji, obecność klucza, konflikt, HTTP status i czas. Nie wypisuje odpowiedzi błędu dostawcy, która mogłaby zawierać fragment klucza. `HTTP_401` w tym wyniku potwierdza aktualne odrzucenie autoryzacji; `AUTH_OK` potwierdza dostęp do metadanych modelu, nie jakość facylitacji ani akceptację całego schema. Zgodnie z [OpenAI Docs — error codes](https://developers.openai.com/api/docs/guides/error-codes) 401 należy do błędów autoryzacji; w UI jest kategorią transportową, nie `INVALID_SCHEMA`.

Nie używaj `--env-file=.env.local` dla tego serwera: pobrałoby to także flagi deploymentu z eksportu Vercel. Loader LPM świadomie pomija te flagi. Rzeczywiście odziedziczone `VERCEL` lub `NODE_ENV=production` nadal blokują serwer.

## Integracja i bezpieczeństwo lokalnej ścieżki

Przeglądarka → `devHttp.ts` → **ten sam** `LpmCommandGateway` / `LpmStrategyController` → Integrity/reducer → `SqliteLpmRepository`. Brak drugiego procesu semantycznego. React wysyła wyłącznie user commands i żądanie uruchomienia Controllera; nie wysyła snapshotu do zastosowania ani operacji LLM.

API lokalne:

- `GET /api/lpm-dev/bootstrap`: bez sekretów OpenAI; konfiguracja, token CSRF i HttpOnly cookie lokalnego właściciela.
- `POST /api/lpm-dev/sessions`: idempotentne createSession.
- `GET /api/lpm-dev/sessions/:id`: projekcja aktualnego stanu i diagnostyki.
- `POST /api/lpm-dev/sessions/:id/commands`: wyłącznie istniejący dispatcher user commands Gateway.
- `POST /api/lpm-dev/sessions/:id/run`: Controller, z commandId, resumeOf i oczekiwaną revision. Retry tego samego run nie uruchamia API ponownie.

Nasłuch HTTP i Vite WebSocket współdzielą jeden serwer związany wyłącznie z `127.0.0.1`. Kontrola Host, Origin, adresu klienta, CSRF i cookie. Brak CORS, iframe i cache odpowiedzi. Body do 64 KB. Cookie HttpOnly/SameSite=Strict; credential ten sam co terminalowy, plik 0600. Jest to lokalna tożsamość developerska, nie produkcyjny system kont/gości.

Przyjęte źródła, wyniki i diagnostyka pozostają w rzeczywistym SQLite. Front przechowuje tylko ID ostatniej sesji, draft oraz komendę oczekującą na potwierdzenie (z niezmiennym ID), nie konkurencyjną matrycę. Niepewną komendę można ponowić lub zamknąć lokalnie po sprawdzeniu stanu; zamknięcie nie cofa zapisu w bazie. Wystąpienie recovery nie kasuje danych.

`devProjection.ts` jest widokiem odczytowym: strategia, goal/claims/threads/relations/planItems, źródła, przyjęte interakcje oraz odchudzona diagnostyka. Z ledgeru/events wyprowadza dla każdej próby model żądany/faktyczny, strategię, proposed/applied counts, dokładne opIds/statusy/kody odrzuceń, liczbę zapisanych pytań i postimages zmienionych threads/planItems. Unknown cost pozostaje `null` / „nieznany”. Requesty z promptami i surowe odpowiedzi providera nie są zwracane do przeglądarki.

Strona ma osobny entry w `dev/lpm-ui`, poza produkcyjnym `src/main.tsx` / App / Vite build. Nie zmieniono routingu MakeMyProblem, MakeMyIdea, API Vercel ani płatności. Vite nowej strony nie wczytuje `.env` do frontu; filesystem ograniczony do UI i zależności, z blokadą plików środowiska/baz/sekretów oraz modułów backendu. Nie dodano nowego dostawcy ani zależności npm.

## Testy i granice weryfikacji

| Warstwa | Wynik | Zakres |
|---|---|---|
| Unit | **926/926**, 56 plików | W tym 4 nowe testy konfiguracji, bezpiecznej diagnostyki, blokad produkcji i izolacji. Starsze testy zachowane. |
| Backend integration | **47/47**, 3 pliki | 39 poprzednich + 8 nowych HTTP adapter tests. Realny Gateway, Controller i plikowy SQLite; OpenAI HTTP stubowany. Request/Response wywołane w procesie, bez gniazda sieciowego. |
| Kompilacja backendu i React | **PASS** | `tsc -p tsconfig.lpm-runner.json`, `npm run check:lpm:ui`. |
| Produkcyjny build | **PASS** | `npm run build`; dotychczasowe ostrzeżenie o rozmiarze bundle. Sprawdzono brak entry/markera nowej strony w produkcyjnych assets. |
| Osobny bundle dev UI | **PASS** | Zbudowany do ignorowanego `node_modules/.cache/lpm-ui-build`; brak transportu OpenAI/Bearer w assets. Nie dodano go do produkcyjnego dist. |
| Przeglądarka / E2E | **BLOCKED, nie zaliczone** | `npm run test:lpm:browser`: webServer zatrzymany na `listen EPERM 127.0.0.1:5176`. Ręczny start dev również EPERM na 5175. Scenariusze nie wykonały się. |
| Faktyczne OpenAI | **Brak generacji; 1 próba autoryzacji zablokowana sieciowo** | Nie ma odpowiedzi dostawcy, tokenów ani kosztu generacji do raportowania. Ważność klucza i live conversation pozostają UNVERIFIED. |

Nowe integracje: create + dosłowna wiadomość + przyjęte pytanie; odpowiedź do właściwego ID; accept/edit/reject; skala 1 z kotwicami bez automatycznego uznania ważności; direct confirmation; 401 bez wycieku klucza i bez walidacji null; retry po 401; odczyt po zamknięciu/otwarciu DB; retry identycznej wiadomości/run bez duplikatów; dokładne kody rejected operations i zachowanie poprawnej części; odmowa CSRF, obcego origin/cookie i prób zapisania delty z klienta; diagnostyka ograniczona do wersji odczytanego snapshotu podczas równoczesnego commitu.

Dwa przygotowane scenariusze Playwright wykorzystują rzeczywistą stronę, lokalny HTTP i SQLite, ale **kontrolowany provider wyłącznie w osobnym `tests/browser-lpm/server.mjs`**. Normalny `npm run lpm:dev` zawsze tworzy prawdziwy OpenAI provider; nie ma frontowego ani środowiskowego przełącznika na fikcyjne odpowiedzi. E2E nie zastępują testu jakości realnego modelu.

Runtime testowy: Node 20.19.0. Nie wykonano wdrożenia ani testu Node 24. Brak screenshotu/oceny zachowania DOM z uruchomionej przeglądarki wynika z blokady portu; typecheck i bundle nie są raportowane jako E2E.

## Zmienione pliki tego zadania

- `src/lib/server/problem-lpm/localEnvironment.ts` — wspólna konfiguracja nowych runnerów i bezpieczny probe.
- `src/lib/server/problem-lpm/devHttp.ts`, `devProjection.ts` — lokalna granica HTTP i projekcja; brak nowych reguł semantycznych.
- `scripts/lpmRunner.ts` — wykorzystanie wspólnego loadera.
- `scripts/lpmBrowserServer.ts`, `scripts/run-lpm-browser.mjs` — odizolowany serwer lokalny i start.
- `dev/lpm-ui/index.html`, `main.tsx`, `styles.css`, `tsconfig.json` — interfejs i osobne sprawdzanie typów.
- `package.json`, `tsconfig.lpm-runner.json` — nowe komendy i kompilacja adaptera.
- `tests/unit/problemLpmDev.test.ts`, `tests/integration/problem-lpm/devHttp.test.ts` — nowe testy.
- `tests/browser-lpm/server.mjs`, `conversation.spec.ts`, `playwright.lpm.config.ts` — osobne E2E bez wywołań płatnych.
- `docs/engine2-lpm-controller.md` — aktualizacja instrukcji ładowania env; ten dokument — raport bieżącego zadania.

Istniejące wcześniej zmiany workspace w `server.mjs`, `src/App.tsx`, globalnym OpenAI client/router i `vercel.json` nie należą do tego zadania i nie były tu modyfikowane.

## Naprawa wejścia przez główny Vite — zakres DEV

Przyczyna ustalona w kodzie:

| Warstwa | Rzeczywiste zachowanie przed poprawką |
|---|---|
| Vite | Dla `127.0.0.1` / `localhost` nie ma dopasowania w `localPublicSiteHosts`. `publicSitesPlugin` wywołuje next; domyślny SPA fallback podaje `index.html` z `/src/main.tsx`. Nie wysyła przekierowania do `/`. |
| `middleware.ts` | Middleware Vercel nie jest instalowane przez lokalny Vite. Także jego gałąź nieznanej ścieżki `/dev/engine2-lpm` nie generuje Location do `/`. |
| `src/App.tsx` | Efekt początkowego routingu, linie 2567–2606: po authResolved, bez zalogowania/aktywnego guest (`!canEnterApp`), ścieżka nie jest rozpoznana jako publiczna. Ustawia `target = '/'`, następnie `safeNavigate(target)`. `safeNavigate` w linii 321 używa `window.location.assign`. To nawigacja klienta. |
| Host-aware routing | `resolveSite` przypisuje oba lokalne hosty do MakeMyIdea. Wyjaśnia landing po nawigacji do `/`; samo nie przekierowuje tej ścieżki. |
| `dev:all` | Uruchamiał tylko Vite i `server.mjs` na 8787, bez osobnego HTTP LPM na 5175. |

Pomiar statusu i Location:

- Próby curl do obu aliasów na 5173 w tym środowisku: connection failure; nie ma dostępnego serwera użytkownika i nie uzyskano nagłówków z jego procesu.
- Osobno uruchomiony **rzeczywisty middleware Vite** z `IncomingMessage`/`ServerResponse` Node, bez otwierania gniazda: przed zmianą dla obu hostów **200, Location brak, główny entry `/src/main.tsx` obecny**.
- Po zmianie, ten sam stos: **307, Location `http://127.0.0.1:5175/dev/engine2-lpm`, główny entry nieobecny**. To świadome przekierowanie developerskie do właściwego serwera, nie dawny fallback na landing. Zachowuje query; obsługuje GET/HEAD i końcowy slash.

Zmiana jest minimalna: `dev/lpmRoute.ts` przechwytuje dokładnie tę ścieżkę i wyłącznie hosty `127.0.0.1`/`localhost`, przed publicSitesPlugin i SPA. Plugin nie aktywuje się przy build, preview, production mode, NODE_ENV=production ani VERCEL. Normalizacja docelowego hosta do 127.0.0.1 zachowuje istniejącą granicę cookie/CSRF serwera LPM. Nie zmieniono guardów App, Controllera, Integrity, repozytorium ani HTTP LPM.

`dev:all` startuje trzeci proces `scripts/run-lpm-browser.mjs`, zatrzymuje go razem z pozostałymi i przekazuje wspólny `LPM_DEV_PORT` do Vite i LPM. Domyślnie 5175; niestandardowy port ustaw w środowisku komendy, np. `LPM_DEV_PORT=5185 npm run dev:all`. Dla tej wspólnej komendy jawnie przekazany port ma pierwszeństwo nad plikami env, aby obie strony nie wskazywały różnych portów. Istniejący backend innych produktów nadal uruchamia się tak jak poprzednio; wejście LPM nie wykonuje legacy facylitacji.

Pliki zmienione **wyłącznie w zadaniu routingu**:

- `dev/lpmRoute.ts` — lokalny plugin wejścia;
- `vite.config.ts` — rejestracja pluginu;
- `scripts/dev-all.mjs` — trzeci proces i wspólny port;
- `tests/unit/lpmDevRouting.test.ts`, `lpmDevLauncher.test.ts` — regresje middleware i lokalnego launchera;
- `tests/browser-lpm/routing.spec.ts`, `playwright.lpm.config.ts` — oba hosty wejściowe i drugi serwer Vite dla E2E;
- `docs/engine2-lpm-dev-ui.md` — instrukcja i ten wynik.

Wyniki: **940/940 testów unit (58 plików), build PASS**. Nowe regresje: 13 testów realnego middleware bez portu + 1 test konfiguracji uruchamiania z zastąpionym spawn. Pozostałe trasy `/`, `/engine`, `/engine_2`, `/login`, `/report`, `/en`, nieznana ścieżka i publiczne aliasy hostów zachowują poprzednie odpowiedzi. Pełna suite obejmuje dotychczasowe testy SEO/canonical/robots/sitemap obu domen. Pliki publicPages, siteConfig, middleware i vercel.json pozostają nietknięte w tym zadaniu.

**E2E BLOCKED:** `npm run test:lpm:browser` zatrzymuje się podczas startu serwera testowego na `listen EPERM 127.0.0.1:5176`; nie uruchomiono scenariuszy przeglądarkowych. Dodane testy są przygotowane do wykonania poza ograniczonym środowiskiem. Nie wykonano wywołań OpenAI ani dodatkowej przebudowy facylitacji.

## Kopiowanie kompletnej sesji — tylko DEV

Przycisk **Kopiuj sesję** znajduje się na początku karty „Diagnostyka techniczna”. Przy każdym kliknięciu pobiera nowy raport przez `GET /api/lpm-dev/sessions/:id/report`, następnie wywołuje `navigator.clipboard.writeText`. Dopiero rozwiązanie Promise ze schowka pokazuje „Skopiowano sesję”. Błąd odczytu lub schowka ma osobny komunikat; nie zgłasza sukcesu. Po pobraniu raportu dostępny jest przycisk **Pobierz raport .md (stan z chwili eksportu)**, także po odmowie dostępu do schowka. Nie ma limitu długości ani cichego obcinania historii.

Endpoint jest częścią dotychczasowego lokalnego adaptera HTTP. Dziedziczy kontrolę środowiska DEV, loopback/origin, cookie właściciela i uprawnienia repository; odpowiedź ma `Cache-Control: no-store`. Wykonuje wyłącznie `gateway.read`, `gateway.events`, `gateway.receipts`. Append-only zdarzenia i receipts są filtrowane do rewizji odczytanego snapshotu, więc równoległy commit nie dokleja przyszłej diagnostyki do starszej matrycy. Nie zmieniono Gateway, Controllera, Integrity, Reducera ani storage.

Raport Markdown zawiera:

- sessionId, czas eksportu, engineVersion, revision i liczby zapisanych rekordów;
- całą bieżącą LPM: cel, claims, threads/outcomes, relations, planItems, strategię;
- pełny dziennik według `sequence`, z dosłownymi źródłami, pytaniami, odpowiedziami, ocenami 1–10, powiązaniami i zmianami review; zmiany strategii zachowują ich historię;
- proponowane operacje, wszystkie wyniki z operation ledger, identyfikatory, localIds i dokładne kody odrzuceń;
- wszystkie zapisane runy i próby: modele, strategie, `resumeOf`, recovery, terminy, czas, finishReason, usage, koszt i osobno rezerwację; nieznane wartości pozostają `null`;
- zapisaną ocenę PLAN, wynik istniejącego `validatePlanAssessment` (odczyt bez mutacji), aktualność oceny, blokujące runy, wszystkie kroki recovery oraz istniejące zatwierdzenia handoff. Eksport nie wywołuje `prepare_plan` i nie zastępuje zgody użytkownika.

Pełne requesty, prompty systemowe i surowe `result.content` nie są eksportowane. Telemetria próby występuje raz, zamiast powielania wszystkich historycznych snapshotów runa z promptami. Jeśli decyzja nie dotarła do reducera, można dołączyć jej parsowalne operacje/expectation; nigdy surowy tekst błędu transportowego. Raport zachowuje wszystkie zdarzenia rozmowy i operacje, więc jego rozmiar nadal rośnie wraz z sesją.

Redaktor działa wyłącznie na eksportowanej kopii: usuwa wartości aktywnych sekretów środowiskowych, lokalnego cookie i CSRF, pola uwierzytelniające oraz rozpoznawalne klucze/tokeny, Authorization, cookies, hasła, dane logowania w URL i klucze prywatne w tekście/logach. Zastąpienia są jawne (`[USUNIĘTO SEKRET]`) i zliczane. Cytaty i oryginały w SQLite pozostają nienaruszone; offsety cytatów w zredagowanym raporcie nadal odnoszą się do oryginału w bazie.

Ograniczenia istniejących danych: brak dat utworzenia sesji i poszczególnych wypowiedzi, dlatego raport oznacza datę eksportu i używa kolejności zdarzeń; zachowuje dostępne czasy prób LLM. Idempotentne ponowienie HTTP tej samej komendy nie tworzy osobnego zdarzenia, więc nie można odtworzyć liczby takich żądań; zapisane recovery/resume są widoczne. Nie rekonstruujemy nieprzechowywanych danych ani nie uruchamiamy LLM do uzupełnienia raportu.

Pliki tego rozszerzenia:

- `src/lib/server/problem-lpm/devSessionReport.ts` — generator i redakcja raportu;
- `src/lib/server/problem-lpm/devHttp.ts` — autoryzowany odczyt raportu;
- `dev/lpm-ui/main.tsx`, `dev/lpm-ui/sessionReport.ts` — przycisk, Clipboard API, komunikaty i pobranie `.md`;
- `tests/unit/lpmSessionReport.test.ts` — kompletność, 400 długich wypowiedzi bez obcięcia, kolejność, granica rewizji, sekrety i błędy schowka;
- `tests/integration/problem-lpm/devHttp.test.ts` — odczyt z rzeczywistego SQLite, historia decyzji/strategii, recovery/retry i odrzucenia, uprawnienia, brak zapisów/wywołań LLM oraz zachowanie oryginałów;
- `tests/browser-lpm/export.spec.ts` — scenariusz UI z kontrolowanym wynikiem Clipboard API i rzeczywistym HTTP/SQLite;
- ten dokument.

Weryfikacja rozszerzenia: **945/945 unit (59 plików), 51/51 integration (3 pliki, rzeczywisty SQLite; provider kontrolowany), typecheck UI i backendu PASS, produkcyjny build PASS**. E2E ponownie **BLOCKED** na `listen EPERM 127.0.0.1:5176`, żaden scenariusz przeglądarkowy nie został zaliczony. Nie wykonano wywołań OpenAI ani wdrożenia.
