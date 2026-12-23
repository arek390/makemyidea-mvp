# Engine 2 Light — Model A/B Evaluation

Izolowane **paired checkpoint evaluation**, bez uruchamiania aplikacji. Referencja A to 14 zapisanych wywołań Phase 2B z 2026-10-12; nie wykonujemy ponownie Astry. Prompt, schemat, teksty, UUID i stan wejściowy pozostają zamrożone.

- 7 checkpointów klasyfikatora × Luna = 7 wywołań wspólnych dla B/C/D.
- 7 checkpointów facylitatora × Sol / GPT-5.4 Mini / Luna = 21 wywołań.
- 5 dodatkowych przypadków klasyfikatora × Luna = 5 wywołań, raportowane osobno.
- Razem **33 nowe wywołania**, po jednej próbie, bez retry/fallbacku.

Raport, stawki, wagi ocen i ograniczenia: [docs/engine2-light-model-ab.md](../../docs/engine2-light-model-ab.md).

## Przygotowanie już wykonane

- `checkpoints.json`: 14 historycznych checkpointów oraz osobna tablica 5 supplements; przed/po, exact request/body, raw i źródła.
- `prepared/preflight.json`: aktualny scopeHash, modele, ceny, limity, dokładna lista i katalog każdego wywołania.
- `prepared/approval.NOT-APPROVED.json`: `approved: false`; proponowany limit **1,34 USD** wynika z sumy konserwatywnych rezerw **1,33564 USD**, zaokrąglonej w górę do centa.
- `prepared/baseline-review/`: arkusz do oceny samej referencji, bez automatycznego uznawania jej za prawidłową.
- `runs/offline-validation/`: kontrolowany przebieg techniczny, **nie odpowiedzi nowych modeli**. Główne przypadki odtwarzają raw Astry, dodatkowe używają pustego przyrostu, aby zweryfikować mechanikę. Nie oceniaj tego katalogu jako jakości kandydatów.

`prepared-draft-1/` zachowuje wcześniejszy, nieaktualny roboczy preflight; nie używaj go do zgody. Nigdy nie nadpisujemy plików preflight/approval/run. Zmiana kodu lub danych wymaga nowego przygotowania i odrębnego zakresu.

## Offline na macOS

Z głównego katalogu repozytorium, Node 20 obsługujący `--env-file`:

```sh
node --test experiments/engine2-light-model-ab/experiment.test.mjs
node experiments/engine2-light-model-ab/cli.mjs replay --run experiments/engine2-light-model-ab/runs/offline-validation
```

Nowy kontrolowany przebieg, do **nieistniejącego** katalogu:

```sh
node experiments/engine2-light-model-ab/cli.mjs offline --out experiments/engine2-light-model-ab/runs/offline-second
```

Nie potrzeba klucza. Nie uruchamiaj Vite, `dev:all` ani serwera Phase 2B. `freeze` i `preflight` zostały wykonane; ponowne użycie tych poleceń odmówi nadpisania istniejących plików/katalogu. Kontrola zgodności historycznych requestów, źródeł i kodu jest wykonywana również przez testy, preflight, run i replay.

## Live — dopiero po odrębnej zgodzie

Poprzednie 3 USD Phase 2B **nie upoważnia** do tego badania. Nie przygotowano pliku `approved: true`. Po zatwierdzeniu dokładnego zakresu 33 wywołań i limitu 1,34 USD należy utworzyć odrębną kopię bieżącego `prepared/approval.NOT-APPROVED.json` o nazwie `approval.APPROVED.json`, zmieniając wyłącznie `approved` na true. Zachować modele, scopeHash, limit, liczbę prób i bezwzględny `runDirectory`.

Komenda przeznaczona wyłącznie do tak zatwierdzonego przyszłego wykonania:

```sh
cd /Users/arkadiuszlupierz/dev/makemyideawork
node --env-file=.env.local experiments/engine2-light-model-ab/cli.mjs live --approval experiments/engine2-light-model-ab/approval.APPROVED.json
```

Wyniki: `experiments/engine2-light-model-ab/runs/paired-first-live/`. Nie istnieje automatyczny resume płatnych wywołań. Istniejący katalog powoduje odmowę; awaria transportu zatrzymuje cały eksperyment. Nie zmieniaj nazwy ani nie usuwaj katalogu, by obchodzić tę ochronę. Odtworzenie offline:

```sh
node experiments/engine2-light-model-ab/cli.mjs replay --run experiments/engine2-light-model-ab/runs/paired-first-live
```

Brak uprawnienia do modelu, limit output, brak usage, timeout, API/schema error i admission są odróżniane w artefaktach. Unknown/interrupted zachowuje rezerwę. Jeśli brakuje odpowiedzi, nie próbuj automatycznie kolejnego modelu. Dane klucza nie trafiają do request body ani artefaktów.

## Artefakty i ocena

Każdy `checkpoint--model/`: `before.json`, `after.json`, `result.json`, rzeczywisty plik sesji; live także `wire.json` z oryginalnym modelem i usage. Wspólny trwały ledger w `control/`. Raw API i normalizacja rozliczeniowa Mini są rozdzielone. Podsumowanie: `summary.json`; brakujące wartości nie są udawanymi pomiarami. `reportedCacheWriteTokens: null` oznacza brak raportowania/niepełną informację; `cacheWriteTokens` służy rachunkowi według profilu.

Do recenzji udostępnij **tylko** `blind-review/review.md` i `review.json`. Nie udostępniaj `private-key.DO-NOT-SHARE.json`, summary ani katalogów z nazwami modeli przed zakończeniem ocen. Karty mają losowe ID i kolejność; brak etykiety baseline/modelu i brak kosztów. Treść i kontekst pozostają oryginalne. Styl może zdradzać autorstwo — anonimowość nazw nie jest pełnym zaślepieniem.

Pracuj na kopii arkusza; wpisz `manual.reviewer`, `reviewedAt`, każdą ocenę 0–5, dowody oraz osobno błędy krytyczne i drugorzędne. N/A tylko z uzasadnieniem w `notApplicable`, nigdy zamiast zera za brak wymaganej funkcji. `scoreReview()` pozostawia niekompletną ocenę jako unreviewed; błąd krytyczny pozostaje widoczny niezależnie od średniej. Pole `auxiliaryLLM` jest puste; harness nie wywołuje modelu-oceniającego.

Średnia jest pomocnicza. Błędy korekty budżetu, fałszywe fakty, utrata istotnych ograniczeń i bezpodstawne ready wykluczają akceptację przypadku. Wniosek o jakości naturalnej rozmowy wymaga osobnego badania end-to-end i nowej zgody.
