# Phase 1B — izolowany eksperyment klasyfikatora

Nie jest to silnik aplikacji. Harness używa bezpośrednio `LightMemoryService`, `FileSessionStore`, buildera i schematu z `src/engine2-light/`. Nie zawiera alternatywnego reducera ani zmodyfikowanego promptu. Adapter OpenAI jest wyłącznie w tym katalogu.

## Zmiana kontraktu w Phase 1C

Aktualny runtime to `engine2-light-classifier-2`, prompt `engine2-light-classifier-prompt-2`, z `withdraw` i legalnym pustym przyrostem. Harness importuje je bez zmian własnego providera/reducera. Nowe przebiegi wymagają nowego preflight i nowej zgody kosztowej; dotychczasowa zgoda nie autoryzuje nowego zakresu hasha. Nie uruchomiono live Phase 1C.

Historyczne `runs/pilot-first-live/` oraz `prepared/pilot/` i `prepared/full/` pozostają bez zmian. Replay starego pilotażu pod kodem Phase 1C kończy się `REPLAY_CODE_OR_SCOPE_CHANGED` — celowo, zanim zastosuje nowe reguły. Historyczny replay wymaga dokładnego kodu Phase 1/1B zgodnego z hashami `manifest.sources` (z zachowanej rewizji/kopii sprzed Phase 1C); same wyniki nie zawierają pełnego archiwum źródeł. Nie wyłączaj kontroli hashy i nie edytuj manifestu. Historyczny replay 45/45 bez rozbieżności został wykonany przed zmianą i opisany w raporcie oceny. Nowy replay działa dla nowego kodu i jego nowego manifestu. Testy offline sprawdzają tę ścieżkę na kontrolowanym providerze.

## Zakresy

| Zakres | Przebieg | Maksymalnie wywołań |
|---|---|---:|
| `pilot` | V-Clamp 8, późna korekta 26, czujniki 8, wielozdaniowy 3 | 45 |
| `full` | Sześć oryginalnych scenariuszy: 82 tury, wielozdaniowy 3 | 85 |
| `phase1c-smoke` | Czujniki 8, krótki budżet 6, wielozdaniowy 3, V-Clamp w jednej wypowiedzi 1 | 18 |

Jedna replikacja, `gpt-4.1-mini-2025-04-14`, pełny kontekst Phase 1. Nie tworzymy odpowiedzi asystenta pomiędzy z góry ustalonymi wypowiedziami użytkownika. Klasyfikator nie jest facylitatorem. Pilot nie uruchamia pełnego testu.

## Phase 1C smoke — przygotowanie i uruchomienie na macOS

Nowy zakres zachowuje oryginalne osiem wypowiedzi sensor-count i trzy multi-statement. Budżet ma sześć ustalonych wypowiedzi, V-Clamp jedną. `pilot` i `full` zachowują swoje dotychczasowe wejścia, adnotacje i referencje. Dodanie zakresu zmienia hash kodu harnessu, więc historyczne zgody i replay nadal wymagają oryginalnego kodu; nie edytuj starych manifestów.

Gotowy preflight: `prepared/phase1c-smoke/preflight.json`; osobne referencje wszystkich 18 tur: `prepared/phase1c-smoke/references.json`; szablon zgody: `prepared/phase1c-smoke/approval.NOT-APPROVED.json`. Szablon ma `approved:false`, `maxUsd:null`, `runDirectory:null`, `maxCalls:18`. Nie autoryzuje płatnego wykonania. Raport: [przygotowanie Phase 1C](../../docs/engine2-light-phase1c-live-preparation.md).

Offline, z katalogu repozytorium (Node 20.19.0 lub nowszy zgodny z projektem):

```sh
node --test tests/engine2-light/*.test.mjs experiments/engine2-light-phase1b/*.test.mjs
node experiments/engine2-light-phase1b/cli.mjs offline --scope phase1c-smoke --out experiments/engine2-light-phase1b/runs/phase1c-smoke-offline-local
node experiments/engine2-light-phase1b/cli.mjs replay --out experiments/engine2-light-phase1b/runs/phase1c-smoke-offline-local
```

Nie potrzeba klucza, serwera ani `dev:all`. Katalog wyników musi być nowy. Jeśli zmienił się kod/kontrakt, przygotuj **nowy** preflight i użyj jego pliku zgody, np.:

```sh
node experiments/engine2-light-phase1b/cli.mjs preflight --scope phase1c-smoke --out experiments/engine2-light-phase1b/prepared/phase1c-smoke-local
```

**Dopiero po odrębnym zatwierdzeniu konkretnej kwoty przez użytkownika** przygotuj zgodę. Poniższy przykład używa dostarczonego preflightu; przy nowym preflighcie zmień ścieżkę źródłową. Wpisana kwota musi odpowiadać otrzymanej zgodzie. Samo wykonanie tego skryptu nie zastępuje zgody użytkownika.

```sh
read 'SMOKE_APPROVED_USD?Kwota odrębnie zatwierdzonego budżetu USD: '
export SMOKE_APPROVED_USD
python3 - <<'PY'
import json, math, os
from pathlib import Path
base = Path('experiments/engine2-light-phase1b')
a = json.loads((base / 'prepared/phase1c-smoke/approval.NOT-APPROVED.json').read_text())
amount = float(os.environ['SMOKE_APPROVED_USD'])
assert math.isfinite(amount) and amount > 0
assert a['approved'] is False and a['maxCalls'] == 18
a.update(approved=True, maxUsd=amount,
         runDirectory=str((base / 'runs/phase1c-smoke-first-live').resolve()))
with (base / 'approval.phase1c-smoke.APPROVED.json').open('x') as f:
    json.dump(a, f, indent=2)
PY
unset SMOKE_APPROVED_USD
```

Zgoda jest przypisana do scopeHash, modelu, 18 wywołań, dodatniej kwoty i jednego absolutnego katalogu. Stara zgoda Phase 1B albo zgoda dla pilot/full zostanie odrzucona przed siecią. Nie zmieniaj ręcznie hashy. Plik jest tworzony wyłącznie, jeśli jeszcze nie istnieje.

Po tej samej odrębnej zgodzie, klucz podaj bez echa w macOS/zsh:

```sh
read -r -s 'OPENAI_API_KEY?OpenAI API key: '
export OPENAI_API_KEY
node experiments/engine2-light-phase1b/cli.mjs live --scope phase1c-smoke --approval experiments/engine2-light-phase1b/approval.phase1c-smoke.APPROVED.json --out experiments/engine2-light-phase1b/runs/phase1c-smoke-first-live
unset OPENAI_API_KEY
node experiments/engine2-light-phase1b/cli.mjs replay --out experiments/engine2-light-phase1b/runs/phase1c-smoke-first-live
```

Jeden request na turę, brak retry/fallbacku; pierwsza awaria transportu kończy cały eksperyment. Nie uruchamiaj ponownie live po awarii bez przeglądu wyników i nowej zgody; istniejącego katalogu nie można nadpisać. Replay nie wykonuje API. Polecenia live powyżej są instrukcją przyszłego wykonania — w przygotowaniu nie zostały uruchomione.

W budżecie tura 3 nie powinna tworzyć aktywnej instrukcji utrzymywania 2500. Jeżeli model ją jednak utworzy, oceniamy jej jawne wycofanie po korekcie. Jeśli nie utworzy, `withdraw` ma ocenę N/A, a brak nieaktualnej instrukcji jest prawidłowy. Nie zasiewamy błędnej matrycy i nie poprawiamy odpowiedzi między turami. Krótki budżet nie testuje retencji po 20+ turach.

## Offline i preflight na macOS

Z katalogu głównego repozytorium, z Node projektu (zalecany Node 24; przygotowanie sprawdzono także na Node 20.19.0):

```sh
node --test experiments/engine2-light-phase1b/harness.test.mjs
mkdir -p experiments/engine2-light-phase1b/runs
node experiments/engine2-light-phase1b/cli.mjs offline --scope pilot --out experiments/engine2-light-phase1b/runs/offline-pilot-local
node experiments/engine2-light-phase1b/cli.mjs replay --out experiments/engine2-light-phase1b/runs/offline-pilot-local
```

Katalog `--out` musi być nowy. Nie usuwaj istniejących wyników, aby ponowić live. Testy używają własnych katalogów tymczasowych i kontrolowanych providerów, włącznie z testami transportu. Zero API.

Archiwalne preflighty i referencje znajdują się w `prepared/pilot/` oraz `prepared/full/`. Dla aktualnego kodu przygotuj nowy katalog:

```sh
node experiments/engine2-light-phase1b/cli.mjs preflight --scope pilot --out experiments/engine2-light-phase1b/prepared/pilot-phase1c
node experiments/engine2-light-phase1b/cli.mjs preflight --scope full --out experiments/engine2-light-phase1b/prepared/full-phase1c
```

Preflight nie czyta klucza. Wykonuje lokalny przebieg Phase 1 z kontrolowanymi interpretacjami, sprawdza replay, szacuje koszt na rzeczywistych requestach buildera i zapisuje `preflight.json`, `references.json`, `approval.NOT-APPROVED.json`. Dane pomocniczej kalibracji są tymczasowe; właściwy `offline`/`live` zachowuje wszystkie artefakty.

Kwoty preflight są estymacją opartą na bajtach/3 i kontrolowanych odpowiedziach, nie zmierzonym kosztem LLM. Różne odpowiedzi zmienią pamięć, długość kolejnych promptów i koszt. Rezerwacja każdego requestu jest bardziej konserwatywna: liczba bajtów body + 4096 tokenów wejścia oraz pełne 6000 tokenów wyjścia. Przy braku usage rezerwacja nie jest zwracana.

## Zgoda kosztowa — dopiero po osobnym zatwierdzeniu

**Samo przygotowanie tego eksperymentu nie udziela zgody na płatne API.** Pliki dostarczone w `prepared/` mają `approved: false`, `maxUsd: null`, `runDirectory: null`. CLI live odmówi ich użycia.

Po uzyskaniu osobnej zgody na konkretną kwotę dla pilota można przygotować kopię zgody. Poniższy przykład wymaga wpisania zatwierdzonego budżetu; nie wybiera go za użytkownika:

```sh
read 'PILOT_BUDGET_USD?Zatwierdzony budżet pilota w USD: '
export PILOT_BUDGET_USD
python3 - <<'PY'
import json, os
from pathlib import Path
base = Path('experiments/engine2-light-phase1b')
a = json.loads((base / 'prepared/pilot-phase1c/approval.NOT-APPROVED.json').read_text())
a['approved'] = True
a['maxUsd'] = float(os.environ['PILOT_BUDGET_USD'])
a['runDirectory'] = str((base / 'runs/pilot-phase1c-live').resolve())
with (base / 'approval.phase1c.APPROVED.json').open('x') as f:
    json.dump(a, f, indent=2)
PY
```

Nie zmieniaj `scopeHash`, modelu ani liczby wywołań. Zgoda wiąże się z promptem, schematem, kodem Phase 1/harnessu, scenariuszami, referencjami, limitami, cennikiem i zakresem. Dodatkowo wskazuje jeden absolutny katalog wyniku. Inny katalog nie przejdzie weryfikacji, a istniejący nie zostanie nadpisany; nie można nieświadomie rozpocząć kolejnego płatnego przebiegu tą samą zgodą.

Ustaw klucz w zmiennej środowiskowej. W macOS/zsh można wpisać go bez echa i bez zapisu literalnego klucza w historii poleceń:

```sh
read -r -s 'OPENAI_API_KEY?OpenAI API key: '
export OPENAI_API_KEY
node experiments/engine2-light-phase1b/cli.mjs live --scope pilot --approval experiments/engine2-light-phase1b/approval.phase1c.APPROVED.json --out experiments/engine2-light-phase1b/runs/pilot-phase1c-live
unset OPENAI_API_KEY
```

Nie wywołuj `dev:all`. Nie jest potrzebny Vite ani backend aplikacji. Żaden moduł nie ładuje automatycznie `.env.local`. Klucz występuje tylko w nagłówku transportu; nagłówki nie trafiają do artefaktów. Pełny test wymaga oddzielnej zgody opartej na `prepared/full/`, osobnej kwoty i nowego przypisanego katalogu — nigdy nie jest następnym automatycznym krokiem.

## Transport i zasady zatrzymania

`POST /v1/chat/completions`, przypięty model, temperatura 0, `stream:false`, `store:false`, `max_completion_tokens:6000`. `messages` i strict `response_format` pochodzą bez zmian z Phase 1. Techniczne pole buildera `version` jest metadanymi lokalnymi i nie trafia do API.

Timeout transportu: 55 s, pod istniejącym limitem klasyfikatora Phase 1 60 s. Maksymalny request: 300 000 bajtów; odpowiedź klasyfikatora: 200 000 bajtów. Jeden fetch, zero retry, fallbacku, automatycznych napraw lub poprawiania odpowiedzi między turami.

Pierwszy błąd sieci, timeout, HTTP/API, niepoprawna odpowiedź protokołu, odmowa, ucięcie, inny model, brak usage albo limit kosztu kończy **cały** przebieg. Nie próbuje się następnej tury ani następnego scenariusza. Niepowodzenie trwałego zapisu również kończy przebieg. CLI zwraca kod 1 dla `stopped`.

Poprawnie odebrany wynik z błędami JSON/schema/referencji Phase 1 pozostaje w diagnostyce. Harness kontynuuje kolejną zaplanowaną wypowiedź bez retry, pozostawiając stan dokładnie taki, jaki przyjął Phase 1. Dotyczy to także partial i unclassified. `completed` w podsumowaniu eksperymentu oznacza przetworzenie zakresu, nie brak błędów admission ani dobry wynik semantyczny.

Zatwierdzony budżet jest sprawdzany przed każdym requestem. Rezerwacja zapisuje się przed fetch; koszt rozliczany jest z usage z uwzględnieniem cache. Brak usage nie oznacza zerowego kosztu. Rezerwacja jest lokalnym konserwatywnym oszacowaniem; nie zastępuje limitu konta ani faktury OpenAI. Przerwanego przebiegu nie wznawia się automatycznie.

## Artefakty i replay

W katalogu runu:

- `manifest.json`: wersje i hashe, zakres, zgoda.
- `sessions/`: rzeczywiste sesje w storage Phase 1, wyłącznie syntetyczne dane testowe.
- `<scenario>/references.json`: referencje każdej ocenianej tury, nigdy nieprzekazywane do modelu.
- `NNN.before.json`: zapisane źródło i pełny stan przed analizą.
- `NNN.transport.json`: trwała rezerwacja, dokładne body bez nagłówków, raw, usage, koszt, czas i błędy transportu; tylko dla live/transportu testowego.
- `NNN.after.json`: pełny stan po Phase 1.
- `NNN.json`: oryginał, raw, wynik klasyfikacji, rzeczywiste zmiany statusów/nowe rekordy, aktywna matryca, historia korekt, podejrzenia, odrzucone items, unclassified, hashe i niewypełniona karta oceny.
- `summary.json`: postęp, przyczyna zatrzymania, koszty znane i rezerwacje, błędy, liczby niewykonanych tur.

```sh
node experiments/engine2-light-phase1b/cli.mjs replay --out experiments/engine2-light-phase1b/runs/pilot-phase1c-live
```

Replay jest odczytem bez providera i bez zmiany plików. Wywołuje istniejące `applyClassification` Phase 1, podając zapisane ID i czas przez jego istniejący interfejs. Sprawdza hashe, ciągłość matrycy i transkryptu, requesty buildera, diagnostykę i końcowy stan storage. Niepełny zapis jest zgłaszany; replay nigdy nie wysyła brakującego wywołania do API.

## Ocena semantyczna

Każda karta `review` zaczyna się od `unreviewed` i wartości null. Dla każdej tury porównaj oryginalną wypowiedź, wcześniejsze źródła i referencję z raw i aktywną matrycą. Osobno oceń: pominięcie, fakt bez podstaw, złą kolumnę, fałszywy duplicate, brak korekty, nieuprawnioną zmianę, nierozstrzygniętą pomyłkę i utratę ograniczenia. Wpisuj oczekiwany i faktyczny stan, źródła, wpływ na dalsze tury, pewność i autora oceny. Nie traktuj parafraz jako różnic faktów.

Referencje są minimalnym wzorcem, nie pełnym katalogiem dopuszczalnych faktów. Dla Phase 1B jawnie skorygowano klasyfikację wymogu polskiej instrukcji na shouldBe i dodano zakres budżetu/dostępnego wyposażenia w late-correction. Oryginalnych danych eksperymentu nie zmieniono. Sygnały z dawnych referencji ocenia się znaczeniowo względem needs_clarification i tensions, nie przez równość schematów.

Techniczny replay PASS i wyniki kontrolowanego providera nie potwierdzają jakości LLM. Klasyfikator nie odpowiada na pytania, nie proponuje kierunków i nie ocenia Action Planu; nie punktuj tych funkcji w tym eksperymencie.
