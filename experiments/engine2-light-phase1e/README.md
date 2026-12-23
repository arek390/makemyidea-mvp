# Engine 2 Light Phase 1E — pięć zamrożonych przypadków

Izolowane przygotowanie porównania `gpt-4.1-mini-2025-04-14` i `gpt-6-astra` (medium): pięć przypadków × dwa modele, maksymalnie **10 generacji**, bez retry/fallbacku. Klasyfikator, prompt v3, schemat v2, reducer, serwis i storage pochodzą bezpośrednio z `src/engine2-light/`. Ten katalog nie jest importowany przez aplikację.

Dokładny zakres: `sensor-7`, `sensor-8`, `multi-3`, `v-clamp-1`, `budget-4`. Każda para używa osobnej kopii sesji z tymi samymi historycznymi UUID. `multi-3` jest zatwierdzoną przez użytkownika ponowną oceną wiadomości 3 na stanie **po** turze 3: 900 i 1200 są active. Tylko slot bieżącej klasyfikacji jest usuwany z kopii przed analizą; oryginalna próba pozostaje w fixture i historycznym runie. Pozostałe przypadki używają stanów przed odpowiednią turą.

## macOS, Node 20.19+

W katalogu repozytorium uruchom offline:

```sh
node --test experiments/engine2-light-phase1e/*.test.mjs
node --test tests/engine2-light/*.test.mjs experiments/engine2-light-phase1b/*.test.mjs experiments/engine2-light-phase1e/*.test.mjs
node experiments/engine2-light-phase1e/cli.mjs preflight --out /tmp/phase1e-preflight
```

Preflight nie czyta klucza i nie korzysta z sieci. Wygeneruje manifest, kosztorys, referencje i `approval.NOT-APPROVED.json` z propozycją **10 USD**, `approved: false`, `maxCalls: 10`. Jeśli katalog istnieje, podaj nową nazwę. Nie nadpisuj poprzedniego preflightu.

Opcjonalny przebieg techniczny CLI, również bez API:

```sh
node experiments/engine2-light-phase1e/cli.mjs offline --out /tmp/phase1e-offline
node experiments/engine2-light-phase1e/cli.mjs replay --out /tmp/phase1e-offline
```

Domyślny provider offline zwraca pusty przyrost: sprawdza przepływ i trwałość, **nie** realizację korekt. Testy automatyczne dodatkowo wykorzystują przygotowane poprawne i błędne odpowiedzi oraz stub HTTP przechodzący przez rzeczywisty adapter Responses. Żaden z tych wyników nie dowodzi jakości LLM.

## Live — wyłącznie po osobnym zatwierdzeniu

Nie używaj zgody Phase 1B/1C ani wcześniejszego budżetu 2 USD. Po zatwierdzeniu tego konkretnego zakresu skopiuj nowy szablon:

```sh
cp /tmp/phase1e-preflight/approval.NOT-APPROVED.json /tmp/phase1e-approval.json
```

W kopii ustaw `approved: true`, zatwierdzone `maxUsd` (propozycja: 10) i absolutny `runDirectory`, np. `/Users/arkadiuszlupierz/dev/makemyideawork/experiments/engine2-light-phase1e/runs/first-live`. Zachowaj `scopeHash`, oba pełne profile `models` i `maxCalls: 10`. Zmiana kodu, instrukcji, schematu, fixture, parametrów lub kryteriów unieważnia scopeHash i wymaga nowego preflightu/zgody.

Klucz musi być dostępny jako `OPENAI_API_KEY`. Jeśli jest w lokalnym `.env.local`, można użyć wbudowanego odczytu Node bez wypisywania klucza:

```sh
mkdir -p experiments/engine2-light-phase1e/runs
node --env-file=.env.local experiments/engine2-light-phase1e/cli.mjs live --approval /tmp/phase1e-approval.json --out "$PWD/experiments/engine2-light-phase1e/runs/first-live"
```

Jeśli klucz jest już wyeksportowany, pomiń `--env-file=.env.local`. Nie uruchamiaj `dev:all`. Live najpierw wykona GET metadata Astra i baseline; odmowa dostępu zatrzyma całość przed generacjami. Potem wykona najwyżej 10 POST Responses, po jednym na przypadek/model. Sprawdzenie metadata nie gwarantuje uprawnień do generacji — odmowa POST również zatrzymuje eksperyment. Nie ma zastępowania modelu ani wznowienia istniejącego katalogu.

Transport: Structured Outputs `text.format`, `reasoning.effort: medium` wyłącznie dla Astra; baseline `temperature: 0`, Astra bez temperature/top_p/logprobs. `max_output_tokens: 25000` obejmuje reasoning; limit transportu 180 s i zewnętrzny limit klasyfikatora 190 s. `store: false`, `stream: false`, `service_tier: default`, `truncation: disabled`; bez narzędzi, poprzednich response IDs i sesji po stronie API.

## Wyniki i replay

Każda para ma `before.json`, `after.json`, `result.json` i własny katalog `sessions`. Live ma także `transport.json` z etapami rezerwacji i odpowiedzi, request body bez nagłówków/klucza, pełny udany envelope API, raw tekstu, usage, cached/cache-write/reasoning tokens, rzeczywisty model, czas i wyliczony koszt. `access.json` pokazuje wyniki kontroli modeli. `summary.json` rozróżnia ukończenie przebiegu od oceny semantycznej.

Po live, bez API:

```sh
node experiments/engine2-light-phase1e/cli.mjs replay --out "$PWD/experiments/engine2-light-phase1e/runs/first-live"
```

Replay wymaga identycznego kodu i scopeHash. Odtwarza rzeczywisty admission z zapisanych raw, ID i czasu oraz sprawdza requesty, zamrożone stany, matryce, historię, storage i koszty. Nie poprawia wyników i nie przyznaje semantycznego PASS. Przerwany run można odtworzyć w zapisanej części; raportuje brakujące rozpoczęte przypadki, a nie wykonuje kolejnych wywołań.

## Akceptacja przed downgrade

Kryteria zapisano w `references.json`, a kopię karty oceny w każdym `result.json`. Oceny wypełnia człowiek **w osobnym raporcie**, zachowując oryginalne artefakty. Dopuszczalne są równoważne parafrazy i inne grupowanie informacji.

- Wszystkie pięć przypadków Astra musi przejść przegląd: pełność nowych informacji, poprawne kolumny i operacje, dokładne ID, zachowanie niezwiązanych ustaleń, brak duplikatów i nowych bezpodstawnych faktów.
- Bezwarunkowy FAIL: dwa aktualne budżety tego samego zakresu, niewłaściwa korekta kwoty, nierozliczona wyjaśniona niepewność. Brak odmowy admission nie unieważnia tych błędów.
- V-Clamp: cel siły osiowej i czas kanałów muszą pozostać odrębnymi znaczeniami od momentu i 100 Hz; 1000 N pozostaje wymaganiem.
- Błąd techniczny lub niepełny run nie daje podstaw do porównania jakości. Nie zwiększać effort ani limitu w trakcie przebiegu i nie powtarzać pojedynczego requestu.

Downgrade do `gpt-6.1-sol`, następnie `gpt-6-luna`, pozostaje osobnym przyszłym zakresem. Transport odrzuca te nazwy w obecnym eksperymencie. Najpierw potrzebny jest zaakceptowany wynik Astra i dalsza próba wieloturowa; pięć przygotowanych przypadków nie dowodzi gotowości produktu.

Szczegóły w [raporcie Phase 1E](../../docs/engine2-light-phase1e-model-comparison.md).
