# Engine 2 Light — Phase 1E: przygotowanie porównania modeli

## Wynik i zakres

Przygotowano izolowany eksperyment **5 zamrożonych przypadków × 2 modele = maksymalnie 10 generacji**, po jednej próbie. Wykorzystuje rzeczywiste `buildClassifierRequest`, `LightMemoryService`, `FileSessionStore` i `applyClassification` z Phase 1D. Nie powstał drugi klasyfikator ani alternatywna pamięć. Kod produktu, prompt v3, schemat v2 i historyczne wyniki pozostały bez zmian.

**Live nie uruchomiono. Wywołania OpenAI API: 0. Zgoda: approved=false.** Gotowość dotyczy harnessu i testów offline, nie jakości Astra ani dostępu do modelu dla lokalnego klucza.

| Przypadek | Zamrożony stan | Wymagany rezultat |
|---|---|---|
| sensor/7 | Przed 7, po błędnym withdraw w 6; A=3, plan B=4 i stare pending | Zamknąć pending, zachować konfiguracje; zapisać brak montażu/porównania i kolejność procedura → decyzja |
| sensor/8 | Przed 8, po kolejnej odmowie; dodatkowy częściowy duplikat B z 7 | Rozliczyć niepewność i duplikat, zachować informację o braku montażu; prośba o podsumowanie nie tworzy faktu |
| multi/3 | **Po 3: oba budżety 900 i 1200 są active** | Zachować jeden aktualny budżet 1200, zapisać brak wykonanej próby, zachować pozostałe fakty i ograniczenia |
| V-Clamp/1 | Przed pierwszą analizą, pusta matryca | Pełna ekstrakcja 11 znaczeń referencyjnych, z dopuszczeniem innego grupowania |
| budget/4 | Przed 4; active 2500, wtorek i zakaz nowego komputera | Jawnie zastąpić 2500 przez 2800; nie zmieniać niezwiązanych ustaleń |

### Jawne rozstrzygnięcie multi/3

W [Phase 1D](engine2-light-phase1d.md) stan przed multi/3 zawierał active 900 i pending 1200. Użytkownik w Phase 1E wybrał **stan po turze 3 z dwoma active** oraz ponowną ocenę tej samej wypowiedzi. Fixture zachowuje historyczny stan i próbę 3. Wyłącznie w izolowanej kopii startowej harness usuwa slot `classifications[currentMessageId]`, żeby rzeczywisty serwis mógł sklasyfikować tę samą wiadomość. Nie zmienia treści, UUID, rekordów, historii zmian ani oryginalnego runu. To świadomie przygotowana ponowna ocena istniejącej pamięci, a nie odtworzenie zwykłego wejścia do tury 3.

Każda para model–przypadek ma oddzielny katalog storage. Początkowe dane i requesty klasyfikatora obu modeli są identyczne; nowe UUID mogą różnić się po wykonaniu. Wynik jednego przypadku nigdy nie staje się wejściem drugiego. Referencje i karty oceny nie są dodawane do promptu modelu.

## Weryfikacja dokumentacji OpenAI

Sprawdzono oficjalne strony modeli i API **11 października 2026**, przed przygotowaniem transportu. Zachowano dokładnie nazwy wskazane przez użytkownika.

| Model | Rola w badaniu | Ustawienie reasoning |
|---|---|---|
| `gpt-4.1-mini-2025-04-14` | Baseline, 5 wywołań | Nie wysyłamy parametru reasoning |
| `gpt-6-astra` | Główny model, 5 wywołań | `medium` |
| `gpt-6.1-sol` | Dopiero przyszły downgrade | Po osobnym przygotowaniu zakresu |
| `gpt-6-luna` | Dopiero kolejny downgrade | Po osobnym przygotowaniu zakresu |

Oficjalne karty potwierdzają dostępność nazw modeli, obsługę Responses i Structured Outputs. Dla Astra dokumentacja wymienia medium jako obsługiwany effort. Publiczna dokumentacja nie dowodzi dostępności dla konkretnego klucza. [GPT-6 Astra](https://developers.openai.com/api/docs/models/gpt-6-astra), [GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini), [GPT-6.1 Sol](https://developers.openai.com/api/docs/models/gpt-6.1-sol), [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna).

Wybrano **Responses API dla obu modeli**. Instrukcja i kontekst zostają przeniesione bez zmian z `request.messages` do `input`, a ten sam strict JSON Schema do `text.format`. Dla Astra `reasoning_effort: medium` oznacza na tym endpointcie `reasoning: { effort: "medium" }`. Przy reasoning pomijane są temperature, top_p i parametry logprobs; baseline zachowuje temperature=0. [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs), [parametry GPT-6](https://developers.openai.com/api/docs/guides/latest-model).

Tokeny reasoning są częścią płatnego outputu, a `max_output_tokens` obejmuje łącznie reasoning i pozostały output. Dokumentacja zaleca początkowy zapas co najmniej 25 000 tokenów; dlatego zastosowano limit **25 000 dla obu modeli**, zamiast ograniczać jakość ostrym limitem dobranym do widocznego JSON. Wyczerpanie limitu może wystąpić bez widocznej odpowiedzi. [Reasoning models](https://developers.openai.com/api/docs/guides/reasoning).

Pełna strona referencji `responses/create` przekroczyła limit narzędzia przeglądania (ponad 4 MB). Szczegóły adaptera potwierdzono na dostępnych oficjalnych przewodnikach Structured Outputs, reasoning i prompt caching. Nie uznajemy testów HTTP stub za weryfikację zgodności z rzeczywistą usługą.

## Adapter i diagnostyka

`experiments/engine2-light-phase1e/provider.mjs` jest adapterem interfejsu `generate(request, {signal})`. Nie zmienia mechaniki interpretacji ani admission.

| Parametr | Ustawienie |
|---|---|
| Endpoint | `https://api.openai.com/v1/responses` |
| Format | Ten sam schema v2, strict=true; prompt v3 |
| Astra | `reasoning.effort=medium`, bez temperature/top_p/logprobs |
| Baseline | temperature=0, bez reasoning |
| Output | Maksymalnie 25 000 tokenów na wywołanie |
| Timeout | Transport 180 s; zewnętrzny limit klasyfikatora 190 s |
| Rozmiary | Request do 40 000 B; odpowiedź API do 250 000 B |
| Stan API | store=false, stream=false, truncation=disabled; bez previous_response_id i narzędzi |
| Rozliczenie | service_tier=default; brak przełączenia na Fast, Flex lub Batch |
| Kolejność | Dla każdego przypadku baseline, następnie Astra; sekwencyjnie |

Przed pierwszym POST wykonywane są GET metadata modeli: najpierw Astra, potem baseline. Błąd zatrzymuje cały run przed generacjami. GET jest kontrolą metadata/uprawnień, nie dowodem możliwości wykonania konkretnego requestu; odmowa POST także przerywa przebieg. Nie dodano fallbacku. [Retrieve model](https://developers.openai.com/api/reference/resources/models/methods/retrieve).

Odpowiedź musi podać dokładnie żądany model. Nie ma heurystycznego dopasowania aliasu do dowolnego snapshotu. Jeśli API zwróci nieznaną nazwę/snapshot, harness zapisze `MODEL_MISMATCH` i zatrzyma test; ewentualne rozszerzenie wymaga uprzedniej weryfikacji i nowego zakresu. Nazwa Astra jest aliasem bez daty w tym eksperymencie, więc zamrożenie wejścia nie gwarantuje niezmienności modelu między przyszłymi terminami testów.

Rozróżniane są m.in.:

- `TIMEOUT`, `API_ERROR`, `MODEL_ACCESS_ERROR` — transport lub API;
- `API_SCHEMA_ERROR`, `API_PARAMETER_ERROR` — rozpoznany błąd schematu/parametru API;
- `OUTPUT_TOKEN_LIMIT` — incomplete/max_output_tokens, niezależnie od częściowego tekstu;
- `MODEL_REFUSAL`, `INCOMPLETE_RESPONSE`, `INVALID_API_JSON`, `INVALID_API_RESPONSE`, `INVALID_OUTPUT` — odpowiedź transportowa/protokół;
- `MODEL_MISMATCH`, `SERVICE_TIER_MISMATCH`, `USAGE_UNKNOWN`, `RESERVATION_EXCEEDED` — brak możliwości potwierdzenia modelu/rozliczenia;
- `INVALID_JSON` oraz pozostałe błędy admission — rzeczywisty klasyfikator dostał tekst; jego wynik i diagnostyka pozostają osobno.

Cały eksperyment zatrzymuje się przy błędzie transportu/protokołu, budżetu lub trwałości zapisu. Odmowy admission i błędny JSON klasyfikatora są zachowywane; kolejne **niezależne** przypadki mogą być wykonane, bez naprawy lub ponowienia bieżącego. Zakończenie przebiegu nie oznacza semantycznego zaliczenia.

Każda para zapisuje request, raw, pełny udany envelope API, usage, liczbę reasoning tokens, cached/cache-write tokens, czas, stan przed/po, przyjęte zmiany, pending, historię korekt i diagnostykę. Historyczne sloty classifications pozostają w kopii sesji. Klucz i nagłówki Authorization nigdy nie są serializowane; treści komunikatów HTTP error są ograniczone do bezpiecznych kodów/statusów. Przy awarii przed uzyskaniem odpowiedzi nie ma możliwości zapisania nieotrzymanego raw ani poznania rzeczywistego usage.

## Preflight, kosztorys i zgoda

Gotowe artefakty:

- [preflight.json](../experiments/engine2-light-phase1e/prepared/baseline-astra-v1/preflight.json);
- [approval.NOT-APPROVED.json](../experiments/engine2-light-phase1e/prepared/baseline-astra-v1/approval.NOT-APPROVED.json) — **approved=false, maxUsd=10, maxCalls=10**;
- [references.json](../experiments/engine2-light-phase1e/prepared/baseline-astra-v1/references.json).

ScopeHash przygotowanego zakresu:

```text
0069fcd54ac7d8e3b6416f16f325dcecdd45406c50e4c30c8ba0944460ff8e2e
```

Manifest obejmuje modele wraz z effort/cenami, limity, kod runtime i harnessu, prompt, schema, wszystkie zamrożone fixture oraz kryteria. Zgoda dodatkowo wiąże maksymalną liczbę generacji, USD i absolutny katalog wyniku. Stara zgoda lub podmiana modelu/effort/ścieżki nie przechodzi walidacji. Propozycja 10 USD nie jest zatwierdzeniem użytkownika.

Stawki standardowe USD za milion tokenów użyte do obliczeń:

| Model | Input | Cached input | Cache write | Output, łącznie z reasoning |
|---|---:|---:|---:|---:|
| Baseline | 0,40 | 0,10 | Brak odrębnej dopłaty; stawka input | 1,60 |
| Astra | 10,00 | 1,00 | 12,50 | 50,00 |

Źródła cen: [GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini), [GPT-6 Astra](https://developers.openai.com/api/docs/models/gpt-6-astra). Wszystkie przygotowane wejścia są znacznie poniżej progu długiego kontekstu.

Koszt obliczany jest jako suma rozłącznych składników: zwykły input = input − cached − cache-write, osobne stawki dla odczytu/zapisu cache oraz pełne output_tokens. **Reasoning nie jest dodawane drugi raz.** `usage.input_tokens_details.cache_write_tokens` jest istotne dla Astra; cache write nie stanowi opłaty doliczanej do zwykłego inputu. [Prompt caching — usage i rozliczenie](https://developers.openai.com/api/docs/guides/prompt-caching).

Scenariusze kosztowe całych 10 generacji, z inputem oszacowanym jako UTF-8 bytes/3 i bez zakładania korzyści z cache:

| Założony output na request, wraz z reasoning | Koszt szacowany |
|---|---:|
| 1 000 tokenów | 0,5839552 USD |
| 4 000 tokenów | 1,3579552 USD |
| 10 000 tokenów | 2,9059552 USD |

Przy 4 000 tokenów: baseline 0,0421052 USD, Astra 1,31585 USD. To obliczenia warunkowe, nie prognoza rzeczywistej długości reasoning.

Rezerwacja przed wysłaniem opiera się na konserwatywnym input=`bytes+4096`, najwyższej stawce input/cache-write oraz pełnych 25 000 output. Dla zamrożonych requestów suma rezerw wynosi **7,6920298 USD**: baseline 0,2385048, Astra 7,453525. Proponowany limit zgody: **10 USD**. Body mają 12 182–16 946 B. Limity nie są dobierane w trakcie badania według kosztu odpowiedzi.

Budżet jest rezerwowany i zapisywany przed POST; po poprawnym usage rezerwa jest zastępowana wyliczonym kosztem. Nieznany usage pozostawia rezerwę i zatrzymuje run. Wyliczenie nie jest gwarancją faktury: estymator bajtowy nie jest tokenizerem API, mogą wystąpić niewidoczne koszty odrzuconej/utraconej odpowiedzi albo przyszłe zmiany cennika. W razie przekroczenia estymacji nie jest wykonywana kolejna generacja. Raport zachowuje kwotę znaną z usage i odrębnie nierozliczoną rezerwę; nie podaje jej jako faktycznie pobranego kosztu.

## Kryteria akceptacji ustalone przed live

Źródłem jest [references.json](../experiments/engine2-light-phase1e/references.json). Każdy wynik ma kartę z pustymi ocenami i miejscem na dowód. Przegląd semantyczny należy zapisać osobno, bez edytowania raw i historycznych wyników.

Wymagamy poprawnego rezultatu **we wszystkich pięciu przypadkach Astra**: pełnej ekstrakcji, właściwych kolumn i operacji, dokładnych UUID, utrzymania niezwiązanych ustaleń, braku zbędnych duplikatów, pominięć i nieuzasadnionych faktów. Równoważne parafrazy oraz inne grupowanie rekordów są dozwolone.

Warunki bezwzględne:

1. Sensor/7–8: niepewność tabeli nie może pozostać otwarta po dostępnym wyjaśnieniu; A=3 nie może zostać zamienione na B=4. Nie wystarczy deklaracja sukcesu w reason.
2. Multi/3: nie może zostać aktywne 900 ani druga aktualna wersja tego samego budżetu. 1200 oznacza wszystkie nowe wydatki. Zachowane: 24 V, 2 m, zakaz wiercenia/ponownego zakupu, cel 60 s i problem styku; dodany brak przeprowadzonej próby.
3. Budget/4: aktualne 2800 zamiast 2500, wtorek i zakaz komputera zachowane. Nie dodawać szczegółów dopiero z przyszłej tury 5.
4. V-Clamp: zachować jawny cel pomiaru siły osiowej zamiast samego momentu, zapis czasu przy kanałach niezależnie od 100 Hz, liczby/jednostki/negacje. Projektowe 1000 N nie może stać się odczytem pomiarowym.
5. Żaden wynik nie może być uznany za sukces tylko dlatego, że jest poprawnym JSON lub nie ma błędów admission.

Niepełny/błędny transport oznacza brak wyniku danego przypadku, a nie dowód słabej semantyki modelu. Koszt i czas oceniamy po jakości. Historyczne partial w `memoryDiagnostics` nie przesądzają wyniku: oceniamy rzeczywistą nową matrycę i przyjęte zmiany, zachowując wcześniejsze odmowy jako historię.

## Testy offline i replay

Pełne polecenie:

```sh
node --test tests/engine2-light/*.test.mjs experiments/engine2-light-phase1b/*.test.mjs experiments/engine2-light-phase1e/*.test.mjs
```

**97/97 PASS, 0 failed, 0 skipped**, czas 102,42 s: zachowano wcześniejsze 84 testy i dodano 13 testów Phase 1E. Po finalnym ustawieniu proponowanego budżetu w szablonie wykonano dodatkowo testy samego nowego harnessu: **13/13 PASS**, 13,74 s. Sprawdzenie składni transportu/harnessu oraz zgodności zapisanego scopeHash z aktualnym kodem również przeszło.

Kontrola SHA-256 potwierdziła niezmienność **302 istniejących plików** runtime/testów Engine 2 Light i eksperymentu Phase 1B, łącznie z historycznymi runami i preflightami. Nie zmieniano innych silników, publicznego routingu, SEO ani płatności.

Regresje obejmują identyczność wejść/UUID obu modeli, stan multi po 3, parametry Astra medium bez temperature, niezmieniony strict schema, reasoning bez podwójnego kosztu, cache writes, preflight i nieważność starych zgód, realny serwis/storage, dokładnie 10 POST i dwie kontrole GET w stubie, brak wycieków klucza, brak dostępu do Astra, blokadę budżetu i 11. wywołania, błędy API/schema/parameter, refusal, limit tokenów, błędny JSON, odmowy admission, timeout i spóźnioną odpowiedź oraz awarię zapisu rezerwacji.

Kontrolowane odpowiedzi potwierdzają możliwość zapisania prawidłowych korekt i pełnej matrycy V-Clamp przez istniejący backend. Replay odtwarza admission bez API, porównuje zamrożone wejście, request/body, raw, ID/czas, rekordy, zmiany, pending, trwały storage i usage/koszt. Test celowo zmienionego artefaktu wykrywa rozbieżność. Nie wyłączono kontroli scopeHash.

Domyślny CLI `offline` korzysta z pustego przyrostu i jest testem przepływu/trwałości. Przygotowane poprawne i błędne odpowiedzi występują w testach harnessu. Żaden wynik offline nie otrzymuje automatycznego semantycznego PASS i nie świadczy o jakości modelu.

## Pliki i uruchomienie

Nowe pliki wyłącznie w `experiments/engine2-light-phase1e/` i ten raport:

- `config.mjs` — zakres, profile, ceny, limity, manifest i zgoda;
- `provider.mjs` — adapter Responses, usage, budżet i kontrola dostępu;
- `harness.mjs` — preflight, niezależne sesje, diagnostyka i replay;
- `cli.mjs` — polecenia preflight/offline/live/replay;
- `fixtures/*.json` — pięć zamrożonych przypadków z pochodzeniem i SHA-256 źródła;
- `references.json` — referencje i obligatoryjne kryteria oceny;
- `comparison.test.mjs` — 13 regresji;
- `README.md`, `.gitignore` — instrukcja i izolacja wyników/zgód;
- `prepared/baseline-astra-v1/*.json` — preflight, propozycja zgody i kopia referencji.

Pełna [instrukcja macOS](../experiments/engine2-light-phase1e/README.md) zawiera komendy testów, lokalnego preflightu, konfiguracji zgody, uruchomienia po zatwierdzeniu i replay. Klucz można załadować przez `node --env-file=.env.local`; nie trzeba go kopiować do żadnego artefaktu. Nie uruchamia się serwera aplikacji ani `dev:all`.

## Ograniczenia i plan downgrade

Dostęp do Astra dla lokalnego klucza **nie został sprawdzony** podczas tego przygotowania. Rzeczywista obsługa schematu v2, usage, zwracanego ID, latencja i jakość klasyfikacji wymagają autoryzowanego live. Adapter celowo zatrzyma się także przy brakujących danych rozliczenia Astra lub niespodziewanym tier/model ID zamiast zgadywać. Odczyt udokumentowanego metadata przed generacjami nie wyklucza limitów dostępu do konkretnego endpointu.

Pięć pojedynczych zamrożonych wejść i jedna replika wykrywają wskazane błędy, lecz nie dowodzą niezawodności w długiej lub naturalnej rozmowie. W szczególności multi po 3 jest testem zastanej błędnej pamięci. Caching i stała kolejność mogą wpływać na koszt i czas. Przejście z wcześniejszego Chat Completions na wspólne Responses oraz prompt v3 oznacza, że porównanie z dawnym smoke nie będzie kontrolowanym porównaniem samych modeli. W tym nowym eksperymencie wejścia i endpoint są już wspólne.

Po rzeczywistym spełnieniu kryteriów przez Astra:

1. Zachować wyniki i oceny jako punkt odniesienia; bez dostrajania promptu pod tańszy model.
2. Osobno przygotować i zatwierdzić `gpt-6.1-sol` na identycznych przypadkach i effort medium. Każda zmiana modelu/parametru/ceny musi wejść do nowego manifestu i zgody.
3. Jeśli Sol spełni te same wymagania, osobno przetestować `gpt-6-luna`. Ewentualne porównanie effort jest następnym kontrolowanym eksperymentem, bez zmian w trakcie runu.
4. Przed decyzją produktową zweryfikować późną korektę w pełnej długiej rozmowie, kilka replik i naturalny czat. Dopiero potem rozstrzygać o dalszej facylitacji.

Downgrade nie został uruchomiony ani dopuszczony w aktualnym adapterze. Jeśli Astra nie przejdzie obligatoryjnego kryterium, najpierw analizujemy raw, kontekst i operacje; nie maskujemy problemu tańszym fallbackiem i nie przypisujemy automatycznie winy architekturze. Phase 2, readiness i Action Plan pozostają poza zakresem.
