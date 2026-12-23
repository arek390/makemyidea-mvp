# LPM: TIMEOUT pierwszej sesji live po B5

Diagnoza 2026-10-10 dla `lpm_5e30d971-82c3-496a-921c-60cf00690cd7`, run `80288465-fc7f-458c-a64c-c013d29a7cd0`. Odczyt `data/problem-lpm.sqlite` w trybie readonly, z uwzględnieniem WAL. Nie wykonano wywołania modelu, sondy autoryzacji ani restartu serwerów. Nie zmieniono sesji: revision pozostała 4, liczba eventów 5.

**Ustalenie:** lokalny timer transportu przerwał oczekiwanie po 25 013 ms. To `TIMEOUT`, `failureClass=transport`, a nie odrzucenie odpowiedzi semantycznej. Stan `needs_recovery`, jedna próba, `proposed=0`, `accepted=0`, brak receipt admission, content/model/finishReason/usage/cost pozostają null. Goal, strategy, threads, claims, planItems i interactions są puste. Zapisane `semantic.state=rejected` oznacza niedostępność odpowiedzi, nie wykonanie walidacji propozycji. Rezerwacja i przygotowanie metadanych nastąpiły; kompilacja decyzji i admission jej operacji nie nastąpiły.

**Limity i miejsce przerwania.** [controller.ts](../src/lib/server/problem-lpm/controller.ts), `DEFAULT_CONTROLLER_LIMITS` / `LpmStrategyController.run`: domyślnie 45 000 ms/cykl, 25 000 ms/pierwsza próba, 15 000 ms/korekta, 5 000 ms rezerwy końcowej, kontekst 64 000 bajtów, 6 wywołań i $0.25 na sesję. W zapisie tej sesji `deadlineAt-startedAt=45000`; rezerwacja nastąpiła 6 ms po begin. Faktyczny limit wywołania wyliczany jest jako minimum limitu próby i pozostałego cyklu minus 5 s. Limit próby odpowiada obserwowanym 25 013 ms. Dokładny argument timeoutMs ani konfiguracyjny snapshot maxCalls/maxCost nie są archiwizowane; ostatnie wartości to domyślne ustawienia launchera, nie odczyt historycznych zmiennych procesu.

[controllerProvider.ts](../src/lib/server/problem-lpm/controllerProvider.ts), `OpenAIControllerProvider.generate`: `setTimeout` wywołuje `AbortController.abort()` i odrzuca `Promise.race` błędem `TIMEOUT`. Ten sam termin obejmuje fetch oraz `response.text()`; także fetcher ignorujący abort nie blokuje zakończenia lokalnego oczekiwania. 13 ms ponad limit nie stanowi dowodu kolejnej fazy przetwarzania; jest zgodne z wykonaniem timera i zakończeniem obsługi w pętli zdarzeń. Nie ma odrębnego limitu 25 s w Compilerze, Integrity ani DEV UI.

**Zapisany request przekazany transportowi.** Endpoint `POST https://api.openai.com/v1/chat/completions`, bez SDK; model `gpt-4.1-mini`, `store=false`, `stream=false`, `service_tier=default`, `max_completion_tokens=6000`. Dwie wiadomości: system i user. Brak tools, temperature, reasoning_effort, fallbacku lub transportowego retry. Jedno wywołanie fetch na próbę; kod nie uruchamia innych generacji ani sond podczas run. Osobna komenda `--diagnose` wykonuje sondę autoryzacji, ale nie jest częścią run i nie została tu uruchomiona. Domyślne mechanizmy HTTP, np. DNS/TLS i ewentualne przekierowanie fetch, nie są mierzone osobno.

`response_format={type: "json_schema", json_schema: {name: "lpm_semantic_decision_1", strict: true, schema: …}}`. Zawiera cały statyczny Semantic Decision Schema, bez dynamicznego dopisywania ID i bez schematu legacy. Request i prompt przypięte do `lpm-semantic-decision-1`, `lpm-semantic-strategy-1`, `lpm-semantic-compiler-1`, `lpm-semantic-admission-1`, `lpm-semantic-lifecycle-1`.

| Część requestu | Bajty UTF-8 |
| --- | ---: |
| Tekst system promptu | 5 765 |
| Tekst wiadomości user (kontekst) | 4 216 |
| Teksty obu wiadomości łącznie | 9 981 |
| Serializowana tablica messages | 10 237 |
| Sam schema | 29 056 |
| Cały response_format | 29 151 |
| Całe JSON request body | 39 526 |

Pomiar wykonano przez `Buffer.byteLength(JSON.stringify(...), 'utf8')` na zapisanym PreparedRequest, identycznie jak serializacja transportu. Repozytorium kanonizuje kolejność kluczy, co nie zmienia długości body. Nie obejmuje to nagłówków, TLS ani ramek HTTP. To rozmiar przygotowanego body przekazanego fetch, nie dowód odebrania wszystkich bajtów przez OpenAI. Nie publikujemy klucza, nagłówka Authorization, treści promptu, kontekstu ani wypowiedzi użytkownika. Liczba rzeczywistych tokenów wejścia/wyjścia jest nieznana; bajty nie są liczbą tokenów.

`assertRequestContract` przechodzi na zapisanym request; hash PreparedRequest odpowiada zapisanemu requestHash. Schema odpowiada rejestrowi aktualnego kodu; jego SHA-256 po kanonizacji to `d0afd6bd7058e774a2adef28e49b11df5855b254af87666ab2da4a009755654c`. System prompt również jest dokładnie zgodny z rejestrem. Schema ma 120 obiektów (wszystkie zamknięte i ze wszystkimi polami required), 303 właściwości, 3 definitions, 192 wartości enum, 3 319 znaków nazw/enum oraz maksymalnie 8 poziomów kontenerów po rozwinięciu refs, licząc także arrays. Lokalne odwołania `$ref` są rozwiązywalne.

OpenAI dokumentuje wsparcie Structured Outputs i Chat Completions dla tego modelu: [GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini). Format oraz sprawdzone rozmiary/zamknięcie/nesting odpowiadają wymaganiom [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=chat). To kontrola statyczna, bez potwierdzenia przyjęcia tego requestu przez API. TIMEOUT nie pozwala wykluczyć niewidocznego błędu API, np. HTTP 400, którego pełnej odpowiedzi nie odczytano.

**Co mogło zużyć czas.** Potwierdzony jest za krótki lokalny budżet dla tej konkretnej próby: pełnej odpowiedzi nie odczytano w 25 s. Nie można na tej podstawie ustalić adekwatnego p95 dla kontraktu. Dwa teksty promptu mają niespełna 10 kB, natomiast schemat zajmuje około 74% body. Sam rozmiar requestu nie dowodzi przyczyny. Nie ma danych o DNS, TCP/TLS, czasie przyjścia nagłówków, oczekiwaniu po stronie API ani generowaniu. Wszystkie te fazy mogą poprzedzać zakończenie odczytu body. `stream=false` oznacza oczekiwanie na całość, a limit 6 000 tokenów dopuszcza długi output; nie oznacza, że model wygenerował 6 000 tokenów. OpenAI wskazuje generowanie outputu jako istotne źródło latencji: [Latency optimization](https://developers.openai.com/api/docs/guides/latency-optimization). Nie zmieniamy z tego powodu treści ani kontraktu.

Nie ma dowodu, że winna jest inicjalna kompilacja schematu po stronie API. Dokumentacja Structured Outputs zawiera uwagi o pierwszym schemacie, w tym odrębną uwagę dotyczącą fine-tuned models; ta sesja używa standardowego `gpt-4.1-mini`. Nie traktujemy warm-up jako ustalonej przyczyny ani nie wykonujemy płatnego warm-up. Nie ma również dowodu na sandbox jako przyczynę tej użytkownikowej sesji live: provider nie zapisuje faz połączenia.

**Rozróżnienie błędów pozostaje zachowane.** Lokalny provider TIMEOUT to `transport`; odebrany błąd HTTP to osobny `HTTP_<status>` (również klasa transport), JSON/envelope/refusal/incomplete to błędy response. Niepoprawny Semantic Decision Schema ma szczegółowy błąd i ścieżkę w semantic.errors, a odrzucenie admission/Integrity następuje dopiero po otrzymaniu odpowiedzi. [controllerLedger.ts](../src/lib/server/problem-lpm/controllerLedger.ts) nie uruchamia korekty po transport TIMEOUT; najwyżej jedna automatyczna korekta dotyczy response/integrity i dzieli budżet cyklu. Zachowano nieznany koszt i rezerwację $0.031964; nie uznano timeoutu za bezpłatne wywołanie.

Ograniczenie istniejącej diagnostyki: provider sprawdza HTTP status po odczycie body. Jeśli nagłówki przyszły, ale body utknęło, zapis nadal zawiera TIMEOUT bez statusu. Nie da się odtworzyć tego szczegółu historycznie. Przy kolejnym TIMEOUT pomiar samych rozmiarów nie ustali przyczyny po stronie API; potrzebna będzie dodatkowa obserwacja faz transportu. Nie zmieniono teraz formatu ledgeru ani transportu.

**Kontrolowana próba DEV.** Rekomendacja: 60 000 ms na pierwszą próbę, cykl 85 000 ms, korekta nadal 15 000 ms, istniejące 5 s rezerwy. DEV UI dla tego cyklu oczekuje do 95 s na lokalny `/run`; pozostałe żądania zachowują 65 s. Domyślne limity wszystkich Controllerów pozostają bez zmian. Przekroczenie czasu przeglądarki jest teraz jawnie `LOCAL_REQUEST_TIMEOUT`, a nie TIMEOUT OpenAI.

Po zatrzymaniu dotychczasowego `dev:all`, uruchom ten sam zestaw serwerów z lokalnymi parametrami (komenda nie wykonuje sama generacji):

```sh
LPM_MODEL=gpt-4.1-mini LPM_ATTEMPT_MS=60000 LPM_CYCLE_MS=85000 LPM_CORRECTION_MS=15000 LPM_MAX_CALLS=1 LPM_MAX_COST_USD=0.10 LPM_DEV_DB=data/problem-lpm-timeout-trial.sqlite npm run dev:all
```

Nie uruchamiaj równolegle kolejnego serwera. Otwórz istniejący adres `http://127.0.0.1:5173/dev/engine2-lpm` (prowadzący do lokalnego LPM), utwórz **nową sesję** w osobnej bazie próby i sprawdź konfigurację: model oraz limits są zwracane przez `/api/lpm-dev/bootstrap`, a launcher loguje bezpieczne wartości limits. Dopiero po osobnej zgodzie na płatną generację zaznacz OpenAI i kliknij raz „Wyślij i analizuj”. Nie wykonuj kolejnych prób w pętli. Można też ustawić te same zmienne w lokalnym env i zrestartować proces; odziedziczone wartości procesu mają pierwszeństwo.

`LPM_MAX_CALLS=1` jest budżetem **sesji**, nie całego procesu. Zapewnia najwyżej jedną rezerwację API dla nowej sesji, także gdy odpowiedź wymagałaby automatycznej korekty. W takim przypadku szczegóły pierwszego odrzucenia pozostają, a kolejna rezerwacja kończy się `CALL_BUDGET_EXHAUSTED`. Nie należy pomylić tego z poprawną odpowiedzią/admission. Historyczna sesja już zużyła jedną próbę, więc ten budżet nie umożliwi jej kolejnej generacji. Odczyt/retry tego samego ukończonego commandId zwraca zapisany run bez nowego API; dłuższy test wymaga nowej operacji/sesji, a nie powtórzenia starego ID.

Ustawienia czyta wyłącznie lokalny launcher LPM, chroniony `LOCAL_DEVELOPMENT_ONLY`; produkcyjne Engine 2 i jego transport ich nie używają. Parser odrzuca niepoprawne wartości oraz konfigurację, w której limit próby przekracza cykl minus rezerwę. Samo ustawienie attempt=60 s bez cycle nie wystarcza. Nie wprowadzono fallbacku, nowego retry ani globalnego zwiększenia timeoutów. Parametry serwera Node 20.19.0 sprawdzone offline, bez listen: requestTimeout=300 s (odczyt requestu), headersTimeout=60 s (nagłówki requestu), socketTimeout=0. Nie są źródłem limitu 25 s Controllera; nie zapisano jednak wersji Node historycznego procesu.

**Zmienione pliki i weryfikacja.**

- `scripts/lpmDevLimits.ts` — jawne lokalne limity i walidacja konfiguracji.
- `scripts/lpmBrowserServer.ts` — przekazanie limitów do istniejącego Controllera oraz ich logowanie.
- `src/lib/server/problem-lpm/localEnvironment.ts` — whitelist trzech nowych lokalnych zmiennych timeout.
- `dev/lpm-ui/requestTimeout.ts`, `dev/lpm-ui/main.tsx` — termin `/run` zgodny z cyklem i osobny błąd lokalnego oczekiwania.
- `tests/unit/lpmDevLimits.test.ts` — defaults, izolacja produkcji, błędne wartości, budżet cyklu, UI deadline i dotenv/precedence.
- `tests/integration/problem-lpm/semanticController.test.ts` — dwa przypadki: odpowiedź HTTP stub po 30 s z rzeczywistym admission i TIMEOUT po 60 s, jedna generacja, brak admission przy timeout, idempotentny odczyt po retry. SQLite prywatne i zegar kontrolowany.
- `docs/engine2-lpm-dev-ui.md` oraz ten raport — konfiguracja i granice dowodów.

PASS: 37 testów unit (`lpmDevLimits`, `problemLpmController`, `lpmUiOperationFlow`, `problemLpmDev`), 60 integration (`semanticController`, `controller`); łącznie 97. PASS: `tsc -p tsconfig.lpm-runner.json`, `npm run check:lpm:ui`, strict TypeScript dla obu zmienionych testów. Testy transportu obejmują również zawieszone fetch/body, HTTP 429, niepoprawny JSON, odmowę i niepełną odpowiedź; istniejące integracje obejmują błędy schematu, referencji i admission. Nie uruchomiono przeglądarki ani płatnego API. Wyniki offline nie dowodzą wystarczalności 60 s w live ani jakości facylitacji. Controller, Compiler, Integrity i zasady PLAN nie zostały zmienione.
