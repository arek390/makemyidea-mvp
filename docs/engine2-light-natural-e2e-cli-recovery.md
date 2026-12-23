# Natural E2E — diagnoza zakończenia CLI i bezpieczne ponowne przygotowanie

2026-10-12. Nie wykonano LIVE ani nowych wywołań API. Analiza historycznego katalogu była tylko do odczytu. Poprawiono wyłącznie lokalny CLI eksperymentu i przygotowanie jego nowego zakresu.

## Przyczyna potwierdzona logiem i odtworzeniem offline

Dodatkowy zapis Terminala użytkownika pokazuje kolejność:

1. Pierwszy start wypisał `Natural E2E LIVE`, `Dane:` i instrukcję wpisywania wiadomości. Inicjalizacja została zakończona; program doszedł do oczekiwania na stdin.
2. Następnie w logu występuje **`^C`**, czyli Ctrl+C.
3. Kolejny start zwrócił `EEXIST`: istniejący katalog `data/live-first/` prawidłowo blokował ponowne użycie.
4. Dopiero potem `/status` wpisano do zsh, w którym nie było już uruchomionego CLI.

**Nie było samoistnego zakończenia przed oczekiwaniem na wejście.** Nie potwierdzono problemu opróżnienia event loop Node. Pierwszy proces został przerwany sygnałem. Brak widocznego promptu mógł utrudniać rozpoznanie, że program już czeka na wpis użytkownika.

Rzeczywisty defekt w `cli.mjs`: stare `readline.createInterface({input: process.stdin, crlfDelay: Infinity})` nie przekazywało `output`. W odtworzeniu `rl.terminal` miało wartość **false**, mimo że wejście procesu było prawdziwym TTY. Zarejestrowane `rl.on('SIGINT', ...)` obsługuje zdarzenie interfejsu readline, ale nie zastępuje obsługi systemowego sygnału procesu. W tym trybie Ctrl+C kończyło Node przez domyślną obsługę SIGINT. `finally` z zapisem `summary.json` i `export.json` nie wykonywało się.

Potwierdzono to na Node **v20.19.0** w rzeczywistym procesie pod pseudoterminalem macOS:

- przed sygnałem stara konfiguracja nadal czekała;
- po wysłaniu terminalowego znaku Ctrl+C proces zakończył się SIGINT;
- plik zapisywany przez `finally` nie powstał.

Test odtwarza dokładną starą konfigurację readline i handler, bez aplikacji live, klucza ani transportu sieciowego. Wersja Node w Terminalu użytkownika nie została podana, ale jego log i stan plików odpowiadają temu odtworzonemu mechanizmowi. Samo EOF normalnie prowadziłoby do `finally`; brak podsumowania nie był wystarczającym dowodem na EOF ani na awarię API.

## Stan pierwszego LIVE i koszty

`data/live-first/` zawiera dokładnie cztery pliki wskazane przez użytkownika: zgodę, konfigurację, manifest i sesję. Odczyt sesji `light_3ac55115a4d2febc51f48902d5288e8230b6abb628492d6c229c49578a23c473.json` potwierdził:

| Element | Stan |
|---|---|
| Wiadomości użytkownika/asystenta | 0 / 0 |
| `phase2b.turns` | puste |
| `classifications`, `messageKeys` | puste |
| Rekordy, zmiany i napięcia | puste |
| Problemy, historia i admission problemów | puste |
| `turns/`, `control/` | nie istnieją |
| Odpowiedzi `wire/` | 0 |
| Rezerwacje kosztów | 0 |

To nie wniosek wyłącznie z braku `summary.json`. `openPilot()` tworzy sesję i adapter, ale konstruktor adaptera nie wysyła requestu. Jedyna droga do modelu prowadzi przez `submit → process → paidCall`; `CallLedger.reserve()` musi trwale zapisać rezerwę **przed POST**. Nie zapisano nawet pierwszej wiadomości ani tury. **W tym przebiegu nie rozpoczęto requestu API i nie zarezerwowano kosztu; koszt wykonania modeli wynosi 0 USD.** Nie jest to sytuacja wcześniejszego A/B, gdzie istniała nieznana próba z rezerwą.

Nie dopisano brakującego podsumowania do historii. Wszystkie cztery pliki, pierwotna zgoda w `prepared/` i pozostałe dane historyczne pozostają niezmienione.

## Minimalna poprawka

`cli.mjs`:

- readline otrzymuje `output: process.stdout`, jawny tryb terminalowy dla TTY oraz prompt **`Ty> `**;
- obsługiwane są zarówno `rl` SIGINT (Ctrl+C w trybie terminalowym), jak i `process` SIGINT, w tym sygnał dostarczony z systemu;
- handler zamyka wejście i pozwala przejść do istniejącego `finally`; przy już rozpoczętym wywołaniu czeka na wynik/timeout przez istniejące `engine.idle()`, bez retry;
- po sygnale nie uruchamia kolejnych zbuforowanych wiadomości;
- komunikaty pokazują start, Node/TTY, inicjalizację, gotowość do wpisywania oraz przyczynę końca (`/end`, EOF, SIGINT, błąd lub limit);
- główny moduł jawnie oczekuje na `main()`; nie dodano timerów podtrzymujących proces;
- LIVE wymaga interaktywnego stdin TTY i odmawia startu bez niego przed utworzeniem danych. DEMO nadal dopuszcza wejście przekierowane.

Nie zmieniono promptów, modeli, pamięci, admission, ledgerowych limitów ani zasad readiness. Nie osłabiono odmowy ponownego użycia katalogu. `SIGKILL`, awaria zasilania lub błąd zapisu nadal mogą uniemożliwić eksport — handler Ctrl+C nie stanowi gwarancji obsługi takich zdarzeń.

Pozostałe zmiany:

- `config.mjs`: kolejny zakres wskazuje `data/live-second/`, przygotowanie zapisuje wyłącznie nowe `prepared-second/`.
- `interactive-process.test.mjs`, `pty-test.py`: test rzeczywistego procesu Node w PTY, bez API.
- `README.md`: aktualne ścieżki, prompt, obsługa wyjścia i polecenia po nowej autoryzacji.
- `.gitignore`: dodano `prepared-second/`, aby zgoda nie trafiła do repozytorium.
- Nowy kontrolowany przebieg `data/offline-cli-recovery/`, nowy preflight i niniejszy raport.

## Testy

Polecenie:

```sh
node --test experiments/engine2-light-natural-e2e/pilot.test.mjs experiments/engine2-light-natural-e2e/interactive-process.test.mjs
```

**13/13 PASS**, 10,188 s: 8 dotychczasowych regresji pilotażu i 5 testów procesu PTY:

1. Reprodukcja starego trybu `terminal=false`: proces czeka, Ctrl+C kończy go SIGINT, `finally` nie zapisuje pliku.
2. Rzeczywisty nowy CLI DEMO pozostaje aktywny bez pierwszej wiadomości, obsługuje `/status`, jedną turę przez `/send` i `/end`, zapisuje podsumowanie/eksport.
3. Terminalowe Ctrl+C przed pierwszą wiadomością: normalny koniec i podsumowanie z 0 tur / 0 wywołań.
4. Systemowy SIGINT: takie samo poprawne zakończenie i eksport.
5. EOF przez Ctrl+D: jawne zakończenie i eksport.

Testy uruchamiają proces z pustym kluczem i wyłącznie DEMO. Python 3 z modułem `pty` jest wymagany do testów PTY; runtime CLI pozostaje Node.js. Żaden test nie uruchamia komendy LIVE.

Nowy zapisany przebieg kontrolowany: 1 tura, 2 wywołania mock, koszt 0; replay **1/1, complete true, zero braków/nierozliczonych pozycji**. Dotychczasowe wyniki offline są zachowane. Ponieważ zmieniły się hashowane źródła, bieżący replay nie służy do obchodzenia weryfikacji starych manifestów; pierwszy pusty LIVE sprawdzono bezpośrednio, tylko odczytem.

## Nowy preflight — bez zatwierdzenia

- Katalog docelowy: `experiments/engine2-light-natural-e2e/data/live-second/` — pozostaje nieistniejący do autoryzowanego startu.
- Preflight: `experiments/engine2-light-natural-e2e/prepared-second/preflight.json`.
- Szablon: `experiments/engine2-light-natural-e2e/prepared-second/approval.NOT-APPROVED.json`, **approved: false**.
- Nowy scopeHash: **`8fabfa8fab9d5a433f5525a86de855a8a95b99124029c98771650f047e38dfbf`**.
- Luna + Mini, medium, maksimum 12 tur / 24 wywołania, 6000 output tokens na call.
- Rezerwa maksymalna: **1,075008 USD**; limit łączny i sesji **1,08 USD**, role **0,14 / 0,94 USD**.

Zmiana kodu CLI i katalogu danych wymaga nowego scopeHash. Nie przeniesiono starego `approved: true`, nie usunięto danych, nie wyzerowano kosztów ani ledgera. Nie utworzono nowego APPROVED. Nie wykonano LIVE.

## Bezpieczne ponowne uruchomienie

Najpierw bezpłatne sprawdzenie wejścia w zwykłym Terminalu macOS:

```sh
cd /Users/arkadiuszlupierz/dev/makemyideawork
node experiments/engine2-light-natural-e2e/cli.mjs demo
```

Po `Ty> ` wpisz `/status` i naciśnij Enter. CLI powinno pokazać pusty stan i dalej czekać. `/end` lub Ctrl+C powinno wypisać `KONIEC Natural E2E` i informację o eksporcie. Aby rozmawiać, wpisz tekst, Enter, a następnie `/send` w osobnej linii. Nie trzeba najpierw przerywać procesu.

**Dopiero po osobnej autoryzacji nowego zakresu 1,08 USD** utwórz nowy APPROVED poleceniem z [aktualnego README](../experiments/engine2-light-natural-e2e/README.md). Polecenie weryfikuje hash i zapisuje nowy plik wyłącznie; starej zgody nie należy używać ani edytować.

Następnie, w interaktywnym Terminalu macOS, bez przekierowania stdin:

```sh
cd /Users/arkadiuszlupierz/dev/makemyideawork
node --env-file=.env.local experiments/engine2-light-natural-e2e/cli.mjs live --approval experiments/engine2-light-natural-e2e/prepared-second/approval.APPROVED.json
```

Ta komenda jest instrukcją przyszłego wykonania, nie została uruchomiona. Zachowaj `data/live-first/`; nie twórz ręcznie `data/live-second/`. Po zakończeniu nowego procesu `/status` znów będzie komendą powłoki, a nie aplikacji.
