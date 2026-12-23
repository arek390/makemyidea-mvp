# Engine 2 Light Memory — zatwierdzony pilotaż live

Data: 2026-10-11. **Status: przerwany po pierwszej próbie transportu, przed otrzymaniem jakiejkolwiek odpowiedzi modelu.** Przyczyna: `PROVIDER_ERROR`, `causeCode: ENOTFOUND` dla `api.openai.com`. Nie wykonano kolejnego przebiegu, retry ani pozostałych 77 wywołań.

Nie ma danych pozwalających porównać semantyczną jakość A/B/C. Brak odpowiedzi nie jest wynikiem jakościowym modelu ani wariantu pamięci.

## 1. Zgoda, zakres i przygotowanie

Użytkownik jawnie zatwierdził jeden płatny pilotaż do 2 USD. Przygotowano i uruchomiono wyłącznie izolowany eksperyment; nie uruchamiano aplikacji, Vite ani API produktowych.

| Parametr | Zatwierdzona i zweryfikowana wartość |
|---|---|
| Scenariusz | `late-correction` |
| Warianty / kolejność | A, B, C |
| Kontekst | `window4` |
| Replikacje | 1 |
| Limit wywołań | 78, po 26 na wariant |
| Model | `gpt-4.1-mini-2025-04-14` |
| Budżet | 2 USD |
| Limit wyjścia | 6000 tokenów na próbę |
| Timeout | 60 000 ms na próbę |
| Limit requestu | 160 000 bajtów |
| Zatrzymanie | Cały przebieg po pierwszym błędzie live |

Uruchomiono testy offline: **62 PASS, 0 FAIL**, czas wykonania zestawu 3665,54 ms. W tym są trzy nowe regresje zatrzymania: błąd transportu, wyczerpanie budżetu przed wysłaniem oraz zatrzymanie całego A/B/C po błędzie pierwszego wariantu. Symulowane testy transportu nie wywołują prawdziwego API.

Preflight i zgoda:

- [preflight.json](../experiments/engine2-light-memory/runs/preflight-approved-20261011/preflight.json)
- [approval.json](../experiments/engine2-light-memory/runs/preflight-approved-20261011/approval.json) — `approved:true`, `maxUsd:2`, `maxCalls:78`.
- [preparation.json](../experiments/engine2-light-memory/runs/preflight-approved-20261011/preparation.json) — zapis przygotowania i hashe kodu.
- [offline-tests.tap](../experiments/engine2-light-memory/runs/preflight-approved-20261011/offline-tests.tap)

Zweryfikowany `scopeHash`:

```text
8ed3b6e3c30453f391cd6e981d11d3a83d2b430f10edc86830b2e803509e723b
```

Preflight przeliczono z aktualnego kodu i porównano z zapisanym manifestem. Przygotowanie zgody zapisano o `2026-10-11T10:16:56.856Z`. Klucz był dostępny; do procesu live wczytano wyłącznie wartość `OPENAI_API_KEY` z bieżącego środowiska lub `.env.local`, bez wykonywania zawartości pliku. Klucza nie wypisano ani nie zapisano w artefaktach.

## 2. Minimalna poprawka przed uruchomieniem

Weryfikacja ujawniła, że poprzedni harness po błędzie providera przechodził do następnej tury i kolejnego wariantu. To nie spełniało polecenia zatrzymania pilotażu przy awarii. Przed wykonaniem testów i utworzeniem zgody dodano:

1. Zatrzymanie całego live po pierwszym błędzie, wraz z liczbą niewykonanych wywołań.
2. Status `stopped`, `stopReason` i niezerowy kod zakończenia CLI.
3. Bezpieczne zapisanie kodu przyczyny sieciowej, np. `ENOTFOUND`, bez pełnego wyjątku i bez sekretów.
4. Politykę zatrzymania w manifeście objętym hashem zgody.

Zmienione pliki eksperymentu: [harness.mjs](../experiments/engine2-light-memory/harness.mjs), [cli.mjs](../experiments/engine2-light-memory/cli.mjs), [memory.test.mjs](../experiments/engine2-light-memory/memory.test.mjs) i [README.md](../experiments/engine2-light-memory/README.md).

Nie zmieniono `contracts.mjs`, `providers.mjs`, `scenarios.mjs` ani `memory.mjs`. Prompty, schematy, źródłowe wypowiedzi i semantyka pamięci były identyczne przed i po przygotowaniu. Porównanie hashy wszystkich modułów `.mjs` zapisanych przed live wykazało **brak zmian podczas przebiegu**. README uzupełniono po zatrzymaniu; nie jest wejściem modelu.

## 3. Faktycznie wykonany przebieg

Katalog runu: [live-pilot-approved-20261011](../experiments/engine2-light-memory/runs/live-pilot-approved-20261011/summary.json). Zbiorczy artefakt poza ignorowanym katalogiem runów: [results/live-pilot-20261011.json](../experiments/engine2-light-memory/results/live-pilot-20261011.json). Replay zapisanej próby wykonano bez providera: brak niezgodności hashy.

| Miara | Wynik |
|---|---:|
| Uruchomione przebiegi live | 1 |
| Rozpoczęte próby providera | 1 — A, tura 1 |
| Odpowiedzi modelu | 0 |
| Udane wywołania modelu | 0 |
| Nieudane próby transportu | 1 |
| Odpowiedzi HTTP z błędem API | 0 |
| Wywołania nierozpoczęte | 77 |
| Retry / fallback / drugi przebieg | 0 / 0 / 0 |

Jeszcze przed uruchomieniem sprawdzenie DNS z procesu Node zwróciło `ENOTFOUND`. Po przejściu testów, weryfikacji zgody i dodaniu zatrzymania wykonano jedną próbę przez rzeczywisty transport harnessu. Potwierdziła ona ten sam błąd. Następne wywołanie nie zostało rozpoczęte.

Pierwszy request miał 4481 bajtów UTF-8, w tym schema 2233 bajty. Próba zakończyła się po **122,63 ms**. To czas lokalnej, nieudanej próby transportu, nie latencja generowania modelu. W artefakcie `raw:null`, brak `usage`, brak odpowiedzi HTTP i brak identyfikatora requestu dostawcy.

Nie ma dowodu przyjęcia requestu przez OpenAI ani uruchomienia modelu. W tym przebiegu nie zweryfikowano zgodności strict schema po stronie dostawcy, poprawności klucza wobec API ani dostępności modelu dla konta. Lokalna obecność klucza i poprawny schemat w testach offline nie potwierdzają tych rzeczy.

Surowy przygotowany request, źródłowa pierwsza wiadomość, błąd, budżet i pusty stan są zachowane w [001.json](../experiments/engine2-light-memory/runs/live-pilot-approved-20261011/late-correction-A-window4-1/001.json). Nie ma surowej odpowiedzi LLM do zachowania, ponieważ jej nie otrzymano. Pozostałe pliki: manifest, podsumowanie przypadku, podsumowanie całego runu i arkusz pierwszej tury. Pełne artefakty pozostają lokalnie w `runs/`, zgodnie z regułą ignorowania ich przez Git.

## 4. Porównanie A/B/C i analiza semantyczna

| Kryterium | A | B | C |
|---|---|---|---|
| Zakres wykonany | Pierwsza próba transportu, bez odpowiedzi | Nie rozpoczęto | Nie rozpoczęto |
| Zachowanie wcześniejszych faktów | Nie da się ocenić | Nie da się ocenić | Nie da się ocenić |
| Nieuprawnione zmiany / usunięcia | Nie da się ocenić | Nie da się ocenić | Nie da się ocenić |
| Rozpoznawanie pomyłek | Nie da się ocenić | Nie da się ocenić | Nie da się ocenić |
| Poprawność korekty i referencji | Nie da się ocenić | Nie da się ocenić | Nie da się ocenić |
| Kompletność po 26 turach | Tura 26 nieosiągnięta | Tura 26 nieosiągnięta | Tura 26 nieosiągnięta |
| Trafność pytań | Brak pytania modelu | Brak pytania modelu | Brak pytania modelu |
| Gotowość do Action Planu | Brak rekomendacji | Brak rekomendacji | Brak rekomendacji |

**Konkretne przykłady błędów modelu: brak materiału do ich wskazania.** `ENOTFOUND` jest błędem transportu/środowiska. Nie jest błędem pamięci A. Nie można traktować pustej matrycy po awarii jako utraty faktów przez LLM, a niewykonanych B/C jako wariantów bezbłędnych.

Dokładne dopasowanie do fixture nie było oceną live. Pole zerowej liczby błędów fixture w komunikacie CLI oznacza brak takich obliczeń; właściwe podsumowanie przypadku zawiera `fixtureFailures:null`. Nie oznacza to PASS semantycznego.

Arkusz oceny ma status nieoceniony. Nie chodzi tu o niepewność wymagającą rozstrzygnięcia człowieka na podstawie istniejącej odpowiedzi — odpowiedzi w ogóle nie ma. Człowiek również nie może przeprowadzić porównania jakości z tych artefaktów.

## 5. Późna korekta po ponad 20 turach

Referencja scenariusza wymaga zachowania budżetu 2500 zł do tury 23. Tura 24 jawnie koryguje go na 2800 zł; wtorkowy termin i brak zakupu nowego komputera pozostają obowiązujące. Tury 25–26 doprecyzowują zakres kwoty i wykorzystanie istniejącego sprzętu.

Żaden wariant nie dotarł do tury 24. **Nie potwierdzono ani nie obalono zdolności któregokolwiek wariantu do późnej korekty.** Przejścia stanów w testach offline nadal są wyłącznie sprawdzeniem mechanizmu na kontrolowanych odpowiedziach i nie zastępują tego niewykonanego badania.

## 6. Koszt, tokeny i czas

| Miara | Wartość i interpretacja |
|---|---|
| Budżet zatwierdzony | 2 USD |
| Znany koszt na podstawie usage | 0 USD — brak jakiegokolwiek zwróconego usage |
| Tokeny wejściowe / wyjściowe zgłoszone przez dostawcę | Brak danych; liczniki znanych tokenów wynoszą 0 |
| Próby z nieznanym usage | 1 |
| Zachowana konserwatywna rezerwacja | 0,0130308 USD |
| Czas próby A | 122,63 ms, lokalna awaria DNS |
| Czas B/C | Nie mierzono, nie uruchomiono |
| Czas generowania LLM | Nie mierzono |

Rezerwację policzono jako `(4481 + 4096)` tokenów wejściowych w konserwatywnym przybliżeniu oraz pełne 6000 tokenów wyjściowych. To **nie jest rachunek API**. Harness pozostawił rezerwację, ponieważ nie otrzymał usage. Suma `committedUsd` zawiera ją i nie powinna być prezentowana jako potwierdzony koszt wygenerowanej odpowiedzi.

Błąd rozwiązywania nazwy wystąpił przed połączeniem HTTP; nie ma przesłanek, że model wykonał płatne generowanie. Nie odpytywano jednak systemu rozliczeń dostawcy, więc raport nie przedstawia wartości z faktury ani dashboardu jako zmierzonego rachunku. Limit 2 USD nie został przekroczony; tylko jedna próba otrzymała rezerwację.

Stawki w konfiguracji ponownie porównano z [oficjalną stroną GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini): 0,40 USD/milion wejścia, 0,10 USD/milion cached input i 1,60 USD/milion wyjścia.

## 7. Blokada środowiska i następny etap

Zaobserwowana blokada to `getaddrinfo`/DNS dla `api.openai.com` w lokalnym procesie Node. Środowisko narzędzi ma ograniczony dostęp sieciowy i nie udostępnia eskalacji uprawnień. Dostęp narzędzia do dokumentacji WWW nie oznacza, że proces terminala ma dostęp do API. Nie próbowano obchodzić ograniczenia przez inny endpoint, proxy ani alternatywny transport.

Do przeprowadzenia badania potrzebne jest środowisko z działającym DNS oraz dostępem HTTPS do `api.openai.com:443`. W tej sesji nie można wykonać polecenia poza sandboxem. Nie stwierdzono awarii usługi OpenAI ani niepoprawności klucza — obie te kwestie pozostają nieweryfikowane przez API.

**Rekomendacja:** najpierw przywrócić dostęp sieciowy i uzgodnić dalsze wykonanie po tym zatrzymanym przebiegu. Nie rozszerzać scenariusza, budżetu ani liczby replikacji. Nie zmieniać promptów w reakcji na tę awarię, ponieważ model nie zwrócił materiału uzasadniającego takie zmiany. Ocena architektur i wybór kolejnego wariantu muszą poczekać na odpowiedzi live. Dotychczasowa rekomendacja B pozostaje hipotezą z projektu, bez nowego potwierdzenia empirycznego.

Nie rozpoczęto kolejnego płatnego przebiegu. Engine 1, Engine 2, LPM i konfiguracja produkcyjna pozostają bez zmian.
