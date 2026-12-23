# B5 — diagnostyka dwóch nieudanych testów Playwright

Data: 2026-10-10. Zakres: istniejący DEV UI i testy `history.spec.ts`. Nie uruchomiono nowego Vite, nie zmieniono aplikacji ani semantycznej logiki Controllera/Compilera/Integrity.

## Przyczyna potwierdzona artefaktami

Przeczytano oba `trace.zip`, ich logi sieci/console i snapshoty DOM oraz obejrzano oba `test-failed-1.png` w `node_modules/.cache/lpm-existing-browser-results/`:

- `history-one-click-saves-on-42dbc--the-model-sees-“ten-drugi”/`
- `history-three-registered-q-897a4-swer-and-leaves-others-open/`

Plików `error-context.md` nie ma w dostępnych wynikach ani w ZIP-ach. Dostępne snapshoty DOM z trace zastępują tutaj brakujący kontekst, bez odtwarzania fikcyjnego artefaktu.

Oba przebiegi pokazują identyczny łańcuch:

```text
GET http://127.0.0.1:5173/dev/engine2-lpm
307 Location: http://127.0.0.1:5175/dev/engine2-lpm
GET http://127.0.0.1:5175/dev/engine2-lpm → 200, właściwy HTML LPM
GET http://127.0.0.1:5175/@vite/client → ERR_BLOCKED_BY_CLIENT
GET http://127.0.0.1:5175/main.tsx → ERR_BLOCKED_BY_CLIENT
```

DOM ma tytuł `LPM — lokalne testy rozmowy` i pusty `<div id="root">`. Oba screenshoty są białe. Brak requestu `/api/lpm-dev/bootstrap`: kod aplikacji nie został wykonany.

W pierwotnym `history.spec.ts` fixture używała `origin = new URL(baseURL).origin`, czyli 5173, i blokowała każdy request do innego originu. Rzeczywisty routing `dev/lpmRoute.ts`, `lpmDevRoutePlugin.configureServer`, przekierowuje wejście 5173 do odrębnego, już uruchomionego lokalnego serwera LPM; domyślnie 5175, zgodnie z `scripts/dev-all.mjs` i `scripts/lpmBrowserServer.ts`. Chromium pobrał HTML po redirect, a następne requesty do modułów zostały zablokowane przez regułę testu.

| Błąd | Przyczyna |
|---|---|
| Test 1, `getByLabel('ID sesji')` | React nie wystartował po zablokowaniu modułu; kontrolka nie została utworzona |
| Test 2, `getByLabel('Zezwalam na wywołania OpenAI')` | Ten sam brak uruchomienia React; checkbox nie został utworzony, więc check czekał do końca 30 s |

Obie kontrolki istnieją w aktualnym `dev/lpm-ui/main.tsx`, w komponencie `App`: input ma `aria-label="ID sesji"`, checkbox jest objęty label zaczynającym się od „Zezwalam na wywołania OpenAI”. Selektory nie są przestarzałe. Nie ma dowodu na React runtime exception, brak funkcjonalności B5 ani nieaktualny build: zablokowany `main.tsx` w ogóle nie został pobrany. Testy otwierały właściwy HTML LPM pod właściwą końcową ścieżką, ale nie uwzględniały zmiany originu.

Inicjalizacja sesji przez `historyHarness()` była prawidłowa: prywatna baza SQLite, session ID i credential na test. Nie została wykorzystana przez UI, które się nie uruchomiło. Drugi, ukryty problem pierwotnej fixture: API także utworzono z originem 5173. Samo dopuszczenie modułów 5175 nie wystarczyłoby — późniejsze API również wymaga poprawnego originu dla URL/cookie/CSRF.

## Minimalna poprawka i izolacja

Naprawiono konstrukcję fixture zamiast zmieniać kontrolki, usuwać asercje czy zwiększać timeouty:

1. Przed nawigacją przeglądarki wykonywane są wyłącznie GET-y dokumentu `/dev/engine2-lpm` z wyłączonym automatycznym śledzeniem redirect. Każda kolejna lokalizacja jest sprawdzana przed odczytem. Dozwolona jest tylko lokalna ścieżka LPM na kanonicznym loopback, nie API, produkcyjna strona ani zewnętrzny origin. Jest ograniczenie i wykrywanie pętli. Obsługiwany jest także bezpośredni adres UI i inny skonfigurowany lokalny port; 5175 nie jest zahardkodowany jako cel testu.
2. Sprawdzany jest rzeczywisty HTML LPM. Ustalony końcowy URL/origin zasila zarówno routing zasobów, jak i istniejący `createLpmDevApi` z realnym Gateway/Controller/SQLite.
3. Przeglądarka otwiera ten ustalony URL. Test sprawdza odpowiedzi 200 bootstrap/session, właściwy adres, nagłówek LPM, testowe ID i aktywny checkbox przed akcjami B5. Przygotowane kroki providera są ustawiane przed otwarciem UI.
4. Każdy test korzysta ze świeżego kontekstu Playwright oraz innej tymczasowej bazy, credential i sesji. Init script ustawia wyłącznie testowy session ID na właściwym originie; nie czyści pending/draft przy reload. Dotychczasowe sprawdzenia kolejności B,A, liczby zapisów/analiz, reload, pytań, odpowiedzi i eksportu pozostają.
5. Wszystkie LPM API requesty są obsługiwane przez prywatny adapter testowy, nigdy `route.continue()`. Inne API, obce origins i mutujące requesty do zasobów są blokowane. Wywołania modelu wykonuje kontrolowany HTTP provider; nie jest używany klucz realnego serwera ani jego baza. Rzeczywista integracja obejmuje UI fetch, Command Gateway, Controller, Compiler, Integrity, reducer i SQLite; kontrolowana jest tylko odpowiedź modelu i transport do prywatnego API.
6. Do trace dołączane są `resolved-lpm-entry` oraz `offline-lpm-fixture`: rozpoznany routing, statusy API, blokady, błędy strony/zasobów i liczba generacji. Bez headers, credential, CSRF i promptów.

Nie zmieniono konfiguracji Playwright: nadal brak `webServer`, baza wejściowa 5173, worker=1, retry=0. Nie uruchamia to serwera na 5176 ani dodatkowego procesu LPM. Nie zmieniono DEV UI ani kodu domenowego.

## Zmienione pliki

| Plik | Zmiana |
|---|---|
| `tests/browser-lpm-existing/history.spec.ts` | Oba testy wykorzystują wspólną fixture; zachowano sprawdzenia funkcjonalne |
| `tests/browser-lpm-existing/historyFixture.ts` | Nowa per-test fixture, prawidłowy końcowy origin, rzeczywiste prywatne API, inicjalizacja i diagnostyka |
| `tests/fixtures/problemLpmBrowserOrigin.ts` | Resolver lokalnego wejścia i polityka przechwytywania requestów |
| `tests/unit/lpmBrowserOrigin.test.ts` | 20 testów: obserwowany redirect, ładowanie modułów, inne porty, złe dokumenty i blokowanie niedozwolonych requestów |
| `tests/integration/problem-lpm/browserFixture.test.ts` | 2 testy realnego adaptera: bootstrap/cookie/CSRF/save/run/retry oraz izolacja baz i sesji |
| `docs/engine2-lpm-b5-playwright-diagnosis.md` | Ten raport |
| `docs/engine2-lpm-semantic-projection-b5.md` | Odnośnik do diagnozy późniejszych przebiegów i doprecyzowanie originu serwującego UI |

## Wykonana weryfikacja

| Zestaw | Wynik |
|---|---|
| Resolver/polityka + istniejący realny routing Vite bez listening socket + operation flow | **37 PASS**: 20 + 13 + 4 |
| Private browser API + historie B5 + istniejące DEV HTTP | **26 PASS**: 2 + 12 + 12 |
| Strict TypeScript nowych helperów i testów | **PASS** |
| Playwright discovery `--list` | Dwa testy wykryte; to nie E2E |
| Ponowna próba obu testów w sandboxie | **NIEZALICZONE**, Chromium zablokowany przed nawigacją |

Nowy test integracyjny przechodzi rzeczywisty bootstrap, cookie/CSRF i odczyt sesji na rozpoznanym 5175, osobny zapis źródła, jedną kontrolowaną generację i przyjęty wynik B,A. Ponowienie zapis/run z tymi samymi ID nie duplikuje wypowiedzi ani model call. Drugi test sprawdza odrębne bazy/IDs/credential i odrzucenie dostępu między fixtures. Nie jest to dowód działania przeglądarki ani jakości modelu.

Próba Chromium nadal kończy się:

```text
bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer.…:
Permission denied (1100)
```

Nie oznaczono E2E jako PASS. Wyjściem ponownej próby był osobny `node_modules/.cache/lpm-b5-origin-recheck/`, aby zachować dostarczone artefakty. Curl do 5173 z tego środowiska nadal nie łączy się; nie świadczy to o niedostępności serwera w terminalu użytkownika. Nie można tu eskalować uprawnień. Nie wykonywano płatnego OpenAI ani operacji na rzeczywistych sesjach.

Przy już działającym `npm run dev:all`, dokładnie jedna komenda ponownego uruchomienia obu poprawionych testów poza sandboxem:

```sh
npx playwright test --config playwright.lpm-existing.config.ts history.spec.ts
```

Brak konieczności zmiany selektorów lub implementacji B5 wykazały dostępne artefakty i kod. Potwierdzenie pełnego browser przebiegu po poprawce wymaga powyższego ponowienia poza sandboxem.
