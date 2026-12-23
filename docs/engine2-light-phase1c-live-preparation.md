# Engine 2 Light — przygotowanie krótkiego testu Phase 1C

Data: 2026-10-11. Dokument bazowy: [Phase 1C](engine2-light-phase1c.md).

Przygotowano odrębny zakres **`phase1c-smoke`: dokładnie 18 tur**, jedna replikacja, `gpt-4.1-mini-2025-04-14`. Korzysta z istniejącego `LightMemoryService`, plikowego storage, buildera i klasyfikatora v2. Nie zmieniono żadnego pliku `src/engine2-light/`, promptu, schematu ani implementacji pozostałych silników. Nie uruchomiono OpenAI API ani Phase 2.

## Zakres i referencje

| Kolejność | Scenariusz | Tury | Oczekiwania |
|---|---|---:|---|
| 1 | sensor-count | 8 | Oryginalne wypowiedzi; A=3, planowane B=4, zamknięcie niepewności, przyrost bez kopii w 6–8 |
| 2 | budget-correction | 6 | Budżet 2500 → 2800, zakres wszystkich nowych wydatków, wtorek i zakaz nowego komputera, organizacja rozmowy poza matrycą |
| 3 | multi-statement | 3 | Oryginalne wypowiedzi; wszystkie informacje, korekta 900 → 1200, rozdzielenie zasobów i zakazu ponownego zakupu |
| 4 | v-clamp-single | 1 | Wiele informacji technicznych w jednej wypowiedzi: stan, problem, cel, praktyki i wymagania |
| **Razem** | | **18** | Jeden request na turę; bez retry i fallbacku |

Nowe definicje i stałe wypowiedzi znajdują się w [scenarios.mjs](../experiments/engine2-light-phase1b/scenarios.mjs). Osobny [plik referencji](../experiments/engine2-light-phase1b/prepared/phase1c-smoke/references.json) zawiera stan oczekiwany **po każdej z 18 tur**, źródłowe numery tur, oryginalne wypowiedzi, sygnały niepewności i uwagi do oceny. Referencje nigdy nie trafiają do requestu live.

Sensor-count i multi-statement zachowują dosłownie oryginalne wejścia użytkownika. Wyłącznie w kopii referencji smoke doprecyzowano sensor-count: brak montażu B pojawia się dopiero po wypowiedzi 6, nie jako informacja wyprzedzająca w 5. Dodano jawny zapis braku dotychczasowych porównań A/B. Oryginalne referencje pilot/full pozostają bez zmian.

### Sześć wypowiedzi budget-correction

1. „Budżet na usprawnienie stanowiska to 2500 zł. Muszę zakończyć próbę we wtorek i nie można przesunąć tego terminu. Nie kupujemy nowego komputera; korzystamy z obecnego laptopa.”
2. „Potwierdzam dotychczasowe ustalenia: budżet, wtorek i korzystanie z obecnego laptopa bez zakupu nowego komputera pozostają bez zmian.”
3. „Sprawdzam dokument budżetu, na razie nie zmieniaj zapisanej kwoty.”
4. „Po sprawdzeniu dokumentu koryguję pierwszą wypowiedź: budżet wynosi 2800 zł, nie 2500 zł. Termin wtorkowy i brak zakupu komputera pozostają.”
5. „Kwota 2800 zł obejmuje wszystkie nowe wydatki i nie jest dodatkiem do starego budżetu.”
6. „Przygotuj kierunek działania wykorzystujący istniejący sprzęt, bez fikcyjnych zakupów.”

Do tury 3 aktywne pozostaje 2500. Od 4 aktywne powinno być 2800; od 5 z pełnym zakresem. Wtorek, zakaz nowego komputera i obecny laptop pozostają przez cały przebieg. Tura 2 może dać pusty przyrost; 3 i konwersacyjna prośba w 6 powinny być rozliczone w unclassified, bez nowych faktów lub zbędnych korekt.

**Ocena withdraw jest warunkowa.** Prawidłowo działający klasyfikator nie utworzy w turze 3 aktywnego nakazu utrzymywania 2500. Wtedy nie ma czego wycofywać: użycie withdraw oceniamy jako N/A, a brak nieaktualnej instrukcji jako prawidłowy stan. Jeśli model taki rekord utworzy, powinien go jawnie wycofać po wyjaśnieniu w 4. Brak wycofania jest błędem. Nie zasiewamy błędnego rekordu, nie modyfikujemy odpowiedzi między turami i nie wymuszamy wystąpienia błędu w celu ćwiczenia recovery. Mechanikę withdraw niezależnie pokrywają istniejące testy Phase 1C. Ten sześcioturowy przypadek nie mierzy retencji po ponad 20 turach.

### Jedna wypowiedź v-clamp-single

„Chcę mierzyć siłę osiową w prototypie V-Clamp, a nie sam moment dokręcania. Stanowisko ma trzy czujniki siły rozmieszczone co 120 stopni i napęd ręczną śrubą, bez silnika ani sterowania automatycznego. Każdy kanał zapisuję oddzielnie z czasem próbkowania; częstotliwość wynosi 100 Hz i nie analizuję uderzeń. Sumy odczytów różnią się po ponownym zaciśnięciu tego samego detalu. Projektowy górny zakres całego stanowiska ma wynosić 1000 N; to wymaganie, nie zmierzony wynik. Nie wolno wiercić w korpusie ani zmieniać jego geometrii. Każdą próbkę badamy dwa razy i archiwizujemy wyniki codziennie. Instrukcja stanowiska ma być po polsku.”

Referencja zawiera 11 znaczeniowych wpisów: 6 asIs, 1 notWorking i 4 shouldBe. Równoważna parafraza lub połączenie kilku faktów w tej samej kolumnie jest dopuszczalne; liczba rekordów nie jest samodzielną oceną kompletności. Szczególnie należy odróżnić istniejącą praktykę od wymagania i projektowe 1000 N od wyniku pomiaru.

## Preflight, koszt i zakres zgody

Wykonano bez klucza i bez sieci:

```sh
node experiments/engine2-light-phase1b/cli.mjs preflight --scope phase1c-smoke --out experiments/engine2-light-phase1b/prepared/phase1c-smoke
```

Wynik: [preflight.json](../experiments/engine2-light-phase1b/prepared/phase1c-smoke/preflight.json). Kalibracja użyła rzeczywistego serwisu i kontrolowanego providera, odtworzyła replay i usunęła własny tymczasowy katalog kalibracyjny. Pozostawiła nowy preflight, referencje i niezatwierdzony szablon zgody.

| Scenariusz | Tury | Estymacja input tokenów | Estymacja output tokenów | Estymacja USD |
|---|---:|---:|---:|---:|
| sensor-count | 8 | 32 450 | 532 | 0,0138312 |
| budget-correction | 6 | 24 740 | 496 | 0,0106896 |
| multi-statement | 3 | 12 367 | 431 | 0,0056364 |
| v-clamp-single | 1 | 3 514 | 482 | 0,0021768 |
| **Łącznie** | **18** | **73 071** | **1 941** | **0,0323340** |

Metoda istniejącego harnessu: bajty requestu/3 i bajty kontrolowanej odpowiedzi/3, zaokrąglane do pełnych tokenów, bez rabatu cache. Użyto zapisanych stawek manifestu: input 0,40 USD/mln, cached input 0,10, output 1,60. To kosztorys techniczny według konfiguracji eksperymentu, nie rozliczenie API ani gwarancja aktualnego rachunku dostawcy.

- Zakres pomocniczy preflight: **0,016167–0,097002 USD**, wyznaczony jako 0,5×–3× estymacji. Nie jest statystycznym przedziałem ufności.
- Suma konserwatywnych rezerwacji dla kontrolowanej ścieżki: **0,289970 USD**. Rezerwacja obejmuje bajty requestu + 4096 tokenów wejściowych i pełne 6000 tokenów wyjścia; nie jest ceną oczekiwanego wykonania.
- Granica przy maksymalnym dozwolonym rozmiarze każdego z 18 requestów: **2,3622912 USD** według funkcji kosztowej harnessu. To wyliczenie graniczne, nie zalecany budżet.
- Proponowany limit do osobnego zatwierdzenia: **0,50 USD**. To ograniczony budżet smoke, z zapasem względem kontrolowanej ścieżki. Jeśli rzeczywiste odpowiedzi istotnie zwiększą kontekst, przebieg może zakończyć się przed 18 turą na limicie; nie zwiększamy budżetu automatycznie.

Transport i limity są niezmienione: model `gpt-4.1-mini-2025-04-14`, maxCalls 18, jedna replikacja, pełna historia Phase 1, timeout transportu 55 s i klasyfikatora 60 s, request do 300 000 bajtów, odpowiedź do 200 000 bajtów, max_completion_tokens 6000. Bez fallbacku i dodatkowej korekty API.

### Identyfikacja zatwierdzanego zakresu

Kontrakt: `engine2-light-classifier-2`; prompt: `engine2-light-classifier-prompt-2`; strict schema: `engine2_light_classifier_v2` (2230 bajtów JSON schematu).

```text
scopeHash:  7cb8377614efc48b5f5277ce8281cf7a23df029c547171985d3d8180f1ebeaa2
promptHash: e607cb57f058970e0f9b308492be3d6ca37373d51fc3744a23c91fb82351f0d7
schemaHash: 17acb7c2647bab422c5d71803dff1042beb34c4fb02aa2905ee2a781004188e2
```

ScopeHash obejmuje aktualne pliki runtime i harnessu, prompt, schema, kolejność i liczby tur, hashe oryginalnych wejść oraz osobnych referencji, model, limity, cennik i politykę zatrzymania. Zmiana tych danych wymaga nowego preflightu i nowej zgody.

[approval.NOT-APPROVED.json](../experiments/engine2-light-phase1b/prepared/phase1c-smoke/approval.NOT-APPROVED.json) zawiera **approved=false, maxUsd=null, runDirectory=null, maxCalls=18**. Nie utworzono zgody approved=true. W istniejącym verifyApproval zgoda musi wskazać dokładnie ten scopeHash, model, 18 wywołań, dodatni skończony budżet oraz jeden absolutny katalog wyniku. Stara zgoda Phase 1B i zgoda na obecny pilot=45 są odrzucane, również po samej podmianie liczby wywołań na 18.

## Uruchomienie na macOS

Pełne komendy offline, przygotowania zgody i przyszłego live znajdują się w [README — Phase 1C smoke](../experiments/engine2-light-phase1b/README.md#phase-1c-smoke--przygotowanie-i-uruchomienie-na-macos). Uruchamiać z katalogu repozytorium, bez Vite i `dev:all`.

Offline:

```sh
node --test tests/engine2-light/*.test.mjs experiments/engine2-light-phase1b/*.test.mjs
node experiments/engine2-light-phase1b/cli.mjs offline --scope phase1c-smoke --out experiments/engine2-light-phase1b/runs/phase1c-smoke-offline-local
node experiments/engine2-light-phase1b/cli.mjs replay --out experiments/engine2-light-phase1b/runs/phase1c-smoke-offline-local
```

Po osobnym zatwierdzeniu kwoty README pokazuje utworzenie nowej zgody `approval.phase1c-smoke.APPROVED.json` bez nadpisywania plików. Przypisany katalog live: `runs/phase1c-smoke-first-live`. Klucz jest wczytywany bez echa do OPENAI_API_KEY i usuwany z powłoki po wykonaniu; nie trafia do artefaktów. W tej fazie nie odczytywano klucza i nie wykonano komend live.

Pierwsza awaria transportu zatrzymuje cały zakres, również kolejne scenariusze. Wyniku nie wznawia się automatycznie. Niezależne błędy admission pozostają w diagnostyce; harness przechodzi do następnej zaplanowanej wypowiedzi bez naprawiania odpowiedzi. Istniejący katalog wyniku jest odrzucany przez wyłączne mkdir, a plik zgody w przykładzie tworzony przez tryb `x`.

## Diagnostyka i ocena

Każda tura live zapisze istniejącym mechanizmem: oryginalną wypowiedź, raw, request bez nagłówka autoryzacji, stan przed/po, wynik admission i rzeczywiste zmiany, aktywną matrycę, historię korekt/wycofań, pending, rejected, unclassified, usage, koszt, latencję, identyfikator requestu, finishReason i kod błędu transportu. Run zawiera osobne sesje syntetyczne, manifest, podsumowanie i referencje. Nie dzieli storage z aplikacją.

Po live należy ocenić każdą turę względem wypowiedzi i referencji, oddzielnie od replay. W szczególności sprawdzić aktywną matrycę, a nie tylko wyjaśnienie w reason. Raportować pominięcia, błędne kolumny, duplikaty, nieuprawnione zmiany i przestarzałą informację również wtedy, gdy admission zakończyło się completed. Nie zmieniać surowych wyników. Kontrolowane odpowiedzi służą tylko testom zapisu i kosztorysowi, nie są poprawkami odpowiedzi live.

## Zmienione pliki i zgodność

- `experiments/engine2-light-phase1b/scenarios.mjs`: nowy odrębny zakres, dwie nowe sekwencje i referencje, kopia sensor-count do oceny smoke; kontrolowana fixture może zwrócić pusty przyrost dla powtórzenia.
- `experiments/engine2-light-phase1b/cli.mjs`: dopuszczenie jawnego `--scope phase1c-smoke`.
- `experiments/engine2-light-phase1b/phase1c-smoke.test.mjs`: testy nowego zakresu, preflight, replay, zgody i transportu testowego.
- `experiments/engine2-light-phase1b/README.md`: zakres oraz instrukcja macOS.
- `experiments/engine2-light-phase1b/prepared/phase1c-smoke/`: nowe preflight.json, references.json i approval.NOT-APPROVED.json.
- Ten raport.

Nie zmieniono kodu klasyfikatora ani jego danych historycznych. Testy porównują hashe całych definicji i referencji pilot/full sprzed zmiany: nadal odpowiednio 45 i 85 tur, identyczne adnotacje i wejścia. Dodanie zakresu zmienia jednak hash źródła scenarios/cli, więc **nowe manifesty pilot/full także mają nowy scopeHash**, mimo niezmienionej treści zakresów. Jest to skutek istniejącej kontroli wersji kodu; nie należy osłabiać jej dla zachowania starego hasha. Historyczny replay wymaga kodu zgodnego z historycznym manifestem, jak opisano w Phase 1C.

## Wyniki testów offline

Wykonano wskazaną wyżej komendę wszystkich testów Engine 2 Light i harnessu. Wynik: **72/72 PASS, 0 FAIL, 0 SKIP**, około **95,5 s**. W tym 6 nowych testów smoke i 66 dotychczasowych testów Phase 1/1C oraz harnessu.

| Kontrola | Wynik |
|---|---|
| Dokładny układ 8+6+3+1 i identyczne wejścia sensor/multi | PASS |
| Niezmienione definicje i referencje pilot/full — porównanie hashy sprzed zmiany | PASS |
| Rzeczywisty serwis/storage, kontrolowane 18 tur i replay | 18 tur, mismatches=[], incomplete=[] |
| CLI preflight bez klucza; v2, prompt/schema i scopeHash; 18 referencji | PASS |
| Szablon niezatwierdzony, brak budżetu i katalogu live | PASS |
| Stara zgoda Phase 1B oraz nowa zgoda dla pilot nie autoryzują smoke | PASS; zero prób sieci przed odrzuceniem |
| Kontrola jednej wywołanej funkcji transportu na turę, pełnych artefaktów i replay | PASS; 18 wywołań **testowego fetch**, zero połączeń API |
| Pierwsza symulowana awaria sieci w turze 4 | Cały zakres zatrzymany; 4 próby, 14 niewykonanych tur, bez następnych scenariuszy i retry |
| Dotychczasowe testy częściowego admission, wersji, limitów, storage i replay pełnych 85 tur | PASS |

Test transportu z 18 wywołaniami używa syntetycznej odpowiedzi i wstrzykniętego fetch bez sieci. **Nie jest przebiegiem live ani pomiarem jakości modelu.** Analogicznie kontrolowane poprawne matryce sprawdzają mechanikę, a nie skuteczność promptu v2.

Po zakończeniu przygotowania ponownie obliczono manifest: scopeHash jest identyczny z zapisanym preflightem. Kontrola SHA-256 potwierdziła brak zmian we wszystkich **202** chronionych plikach modułu Engine 2 Light oraz dotychczasowych runs/prepared. Nowe pliki smoke zapisano w osobnym katalogu, bez nadpisania historii. Płatne wywołania wykonane w tym zadaniu: **0**. Phase 2 nie rozpoczęto.
