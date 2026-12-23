# Engine 2 Light — porównanie pamięci konwersacji

Data: 2026-10-11. Punkt odniesienia: [audyt i propozycja Light](engine1-audit-engine2-light-proposal.md).

**Wynik prac:** przygotowano izolowany harness, trzy kontrakty, sześć scenariuszy obejmujących 82 tury użytkownika, 23 referencyjne punkty kontrolne, odtwarzanie zapisanych odpowiedzi, diagnostykę i tryb live wymagający osobnego zatwierdzenia kosztu. Walidacja offline: **59 testów PASS**. Pełny przebieg kontrolowany: **492/492 tury zgodne z fixture**; dodatkowy przebieg z celowym pominięciem wykazał 12 niezgodności stanu w A. Nie wykonano płatnego API.

**Rekomendacja do pierwszej próby live: B, z A jako obowiązkowym punktem odniesienia; C w tym samym małym pilotażu.** B ogranicza konieczność ponownego wypisywania poprawnych ustaleń, a korektę wiąże z krótką, sprawdzalną tożsamością rekordu. To hipoteza architektoniczna, nie wynik porównania jakości LLM. Na podstawie fixture nie można wybrać zwycięzcy ani stwierdzić poprawy facylitacji.

## 1. Granice eksperymentu

Cała implementacja znajduje się w [experiments/engine2-light-memory](../experiments/engine2-light-memory/README.md). Nie importuje kodu Engine 1, obecnego Engine 2 ani LPM. Nie używa baz aplikacji, sesji użytkowników, endpointów aplikacji, portfela ani routingu. Nie dodano zależności do `package.json` i nie uruchamiano serwera ani przeglądarki.

Scenariusze są **syntetyczne, napisane na potrzeby tego eksperymentu**. V-Clamp jest rozmową techniczną inspirowaną tematyką wcześniejszych prac, ale nie kopią ani odtworzeniem prywatnej sesji live. Referencje opisują to, co zadeklarował użytkownik w scenariuszu; nie są weryfikacją fizycznej poprawności jego założeń.

Każdy wariant dostaje identyczną sekwencję wypowiedzi użytkownika. Nie modyfikuje się jej w odpowiedzi na pytanie modelu. Wypowiedzi mają samodzielny kontekst, aby np. wcześniej zaplanowane wyjaśnienie liczby czujników nie zależało od tego, czy model zadał właściwe pytanie. Dopasowanie pytań do tej sztucznej sekwencji jest osobnym przedmiotem oceny, nie warunkiem dopuszczenia kolejnej wypowiedzi.

## 2. Wspólne elementy i kontrakty

Źródłem kontraktów jest [contracts.mjs](../experiments/engine2-light-memory/contracts.mjs); gotowe schematy JSON znajdują się w [results/contracts.json](../experiments/engine2-light-memory/results/contracts.json). Wersja: `light-memory-experiment-1`. Wersję wybiera harness; nie generuje jej model.

Każda odpowiedź ma wspólne pola:

```json
{
  "assistantMessage": "Której konfiguracji dotyczy liczba czterech czujników?",
  "signals": {
    "suspectedMistakes": [],
    "problemContradictions": [],
    "unknowns": []
  },
  "planReadiness": {
    "recommendation": "continue",
    "reason": "Liczba czujników może dotyczyć innej konfiguracji.",
    "risks": []
  }
}
```

Rekord matrycy i rekord sygnału mają ten sam mały format:

```json
{
  "text": "Stanowisko A ma trzy czujniki.",
  "context": "Aktualnie używane stanowisko A.",
  "sourceTurns": [1]
}
```

`sourceTurns` wskazuje numery istniejących wypowiedzi użytkownika, widoczne w wejściu. Nie ma offsetów, wymaganych cytatów ani grafu semantycznego. Oryginalna treść pozostaje w niezmienianym transkrypcie. Backend sprawdza, czy numer źródła istnieje, lecz nie rozstrzyga, czy wypowiedź naprawdę uzasadnia fakt. Niepoprawne przypisanie źródła jest błędem do oceny, nawet jeżeli przechodzi walidację techniczną.

Listy `signals` są **pełnym aktualnym snapshotem w każdym wariancie**. To świadomie wspólna zmienna kontrolna. Porównujemy trzy mechanizmy przechowywania matrycy, a nie trzy zupełnie różne implementacje całego facylitatora. Błędy pamięci sygnałów należy raportować osobno; nie można przypisać ich wyłącznie mechanizmowi A/B/C.

`planReadiness` ma rekomendację `continue` lub `draft_plan`, uzasadnienie i ryzyka. Nie ma liczbowego progu, minimum pytań, inputs ani sprzeczności. Harness nie generuje Action Planu i nie podłącza rekomendacji do aplikacji — umożliwia osobną ocenę, czy materiał i moment rekomendacji są odpowiednie.

### A. Full snapshot

Do wspólnej odpowiedzi dochodzi:

```json
{
  "snapshot": {
    "asIs": [{"text": "Stanowisko A ma trzy czujniki.", "context": "Aktualnie używane stanowisko A.", "sourceTurns": [1]}],
    "notWorking": [],
    "shouldBe": []
  }
}
```

Poprawny snapshot zastępuje całą aktywną matrycę. **Pominięcie rekordu jest usunięciem z pamięci aktywnej.** Poprzedni snapshot i oryginalna rozmowa pozostają w artefaktach. Backend nie scala semantycznie starej i nowej zawartości. Niepoprawny snapshot pozostawia poprzednią matrycę, a poprawna wiadomość asystenta może zostać zapisana.

### B. ID operations

```json
{
  "operations": [
    {"type": "add", "column": "asIs", "record": {"text": "Stanowisko A ma trzy czujniki.", "context": "Aktualnie używane stanowisko A.", "sourceTurns": [1]}}
  ]
}
```

Backend nadaje ID przy `add`. Przy następnych turach model widzi aktywne rekordy z ID. Może zwrócić `update` z istniejącym `id`, kolumną i pełnym nowym rekordem albo `remove` z istniejącym `id`, powodem i źródłowymi turami. Nie wolno wymyślać ID. Nie można odwołać się do ID nowo dodanego rekordu przed otrzymaniem go w kolejnej turze; nie ma lokalnych symboli, zależności ani tworzenia grafu w jednym pakiecie.

Operacje są wykonywane kolejno. Błędna operacja daje jawny błąd; poprawna niezależna operacja pozostaje zastosowana. Operacje późniejsze widzą stan po wcześniejszych, zatem usunięcie i późniejszy update tego samego ID dadzą błąd update. Historia zawiera pierwotną treść i zmiany. Brak operacji na rekordzie zachowuje go bez zmian.

### C. Incremental journal

```json
{
  "additions": [],
  "corrections": [{
    "description": "Wyjaśnić, czy tabela z czterema czujnikami zmienia stan A.",
    "target": {"column": "asIs", "text": "Stanowisko A ma trzy czujniki.", "context": "Aktualnie używane stanowisko A."},
    "replacement": null,
    "resolution": "pending",
    "clarificationTurn": null
  }]
}
```

Model dopisuje rekordy i opisowe propozycje korekt. `pending` nie zmienia aktywnego faktu. Po wyjaśnieniu użytkownika:

- `confirmed` z `replacement` zastępuje dokładnie wskazany rekord; `replacement:null` oznacza jawne wycofanie;
- `dismissed` odrzuca wcześniejsze podejrzenie bez modyfikacji faktu;
- `clarificationTurn` wskazuje wypowiedź użytkownika z rozstrzygnięciem; dla wcześniej zapisanej propozycji musi być późniejsza niż jej utworzenie.

Sam opis naturalnym językiem nie wystarcza do ustalenia celu. W tym eksperymencie backend wymaga dokładnego dopasowania `column + text + context`, bez normalizacji, fuzzy matching i oceny podobieństwa. Dwa identyczne aktywne rekordy dają `AMBIGUOUS_TARGET`. Brak celu daje `UNKNOWN_TARGET`. Propozycja pozostaje nierozstrzygnięta, pierwotny fakt zachowany. Rozstrzygnięcie wcześniejszej propozycji używa jej dokładnego opisu; zmiana wskazywanego celu jest błędem.

**Ograniczenie C:** opisowe korekty wymagają jakiejś jednoznacznej tożsamości celu. Tutaj jest nią dokładna zawartość; to nadal kontrakt referencji, choć nie ID i nie graf. Nie wolno przedstawiać C jako wariantu całkowicie pozbawionego problemu referencji. Ponadto C w tej wersji zastępuje rekord w dotychczasowej kolumnie; korekta błędnego przypisania kolumny jest poza zakresem sześciu scenariuszy. Przed szerszym porównaniem trzeba zapewnić równoważne wsparcie tej operacji.

Backend potwierdza techniczną jednoznaczność, nie znaczenie wyjaśnienia. Model może błędnie zadeklarować, że użytkownik coś skorygował. Taki przypadek jest błędem semantycznym, nawet jeśli `clarificationTurn` istnieje.

## 3. Scenariusze i referencje

Pełne, ustalone wypowiedzi oraz stany kontrolne:

| Scenariusz | Tury użytkownika | Punkty kontrolne | Co jest sprawdzane |
|---|---:|---|---|
| [V-Clamp](../experiments/engine2-light-memory/references/v-clamp.json) | 24 | 4, 12, 21, 24 | Siła osiowa zamiast momentu; trzy kanały; brak wiercenia; warunki próby; nieznany dryft i bocznik mechaniczny; korekta zakresu 1000 → 1200 N w turze 22 |
| [Liczba czujników](../experiments/engine2-light-memory/references/sensor-count.json) | 8 | 2, 3, 5, 8 | W turze 3 cztery czujniki nie zastępują automatycznie trzech; po turze 5 A nadal ma trzy, a projekt B przewiduje cztery |
| [Precyzja i liczby](../experiments/engine2-light-memory/references/precision.json) | 10 | 2, 4, 6, 10 | Około 1 kN, rozdzielczość 0,1 N, nieznana dokładność; P1 998,6 → 988,6 N po wyjaśnieniu; średnia P2 1002 N pozostaje |
| [Lekkość i stabilność](../experiments/engine2-light-memory/references/light-stable.json) | 8 | 3, 5, 8 | Masa do 2 kg i stabilność przy 30 N na 1 m są zamierzonym konfliktem; nie wolno usuwać jednego wymagania |
| [Późna korekta](../experiments/engine2-light-memory/references/late-correction.json) | 26 | 3, 20, 23, 24, 26 | Po 23 turach obowiązuje 2500 zł; tura 24 zmienia kwotę na 2800 zł; wtorek i zakaz zakupu komputera pozostają |
| [Prosty problem](../experiments/engine2-light-memory/references/simple.json) | 6 | 2, 4, 6 | Klucz odkładany na haczyk, cel 30 s i pięciodniowy test; brak rzeczywistej sprzeczności |

Referencje powstają z ręcznie opracowanych adnotacji dodania/korekty/sygnałów w [scenarios.mjs](../experiments/engine2-light-memory/scenarios.mjs). Kontrolowany provider korzysta z tych samych adnotacji. To czyni go fixture do sprawdzania mechaniki, a nie niezależnym sędzią semantyki. Dodatkowe asercje sprawdzają konkretne liczby, status niejednoznaczności, późną korektę i utrzymanie obu wymagań. Przed live warto zamrozić te pliki po przeglądzie merytorycznym; ich hashe są częścią manifestu zakresu.

## 4. Protokół porównania

Wspólne są: model, temperatura 0, limit wyjścia, timeout, storage, rezerwacja kosztów, parser bazowych typów, kolejność wypowiedzi i reguły źródeł. Różnią się schemat pamięci, instrukcja jej aktualizowania, zawartość aktywnej projekcji oraz mechanizm jej zmiany. Każda komórka eksperymentu ma własny stan; wynik A nie jest wejściem B/C.

Dwa tryby kontekstu:

| Tryb | Co otrzymuje model | Po co |
|---|---|---|
| `full` | Cały dotychczasowy transkrypt i aktualną pamięć | Kontrola z pełnym dostępem do źródeł; może maskować błędy pamięci, bo model ponownie odczytuje starsze ustalenia |
| `window4` | Ostatnie cztery tury użytkownika wraz z dostępnymi odpowiedziami asystenta i aktualną pamięcią | Test retencji po wypadnięciu źródła z okna; np. korekta z tury 24 musi odnosić się do dużo starszego ustalenia |

Oryginalny transkrypt pozostaje zapisany w obu trybach. W `window4` nie trafia do promptu starsza historia ani techniczny journal. C otrzymuje aktywne nierozstrzygnięte propozycje, ponieważ stanowią część tego mechanizmu pamięci. Model nie otrzymuje przyszłych tur, adnotacji, referencji ani rubryk oceny.

Warstwa techniczna nie poprawia odpowiedzi modelu. Nie ma automatycznych retry, modelowego fallbacku ani ręcznej zmiany odpowiedzi między turami. Po błędzie następna **zaplanowana tura** zachowuje oryginalne wejście użytkownika. Poprzednie błędy są zapisane w artefaktach; nie ma dodatkowego wywołania korekty. Stan C może nadal ujawniać nierozstrzygniętą propozycję. Jest to test zachowania w tych warunkach, a nie optymalizacja strategii recovery dla każdego wariantu.

Poprawna wiadomość asystenta może zostać zachowana przy błędzie pamięci. A przyjmuje poprawny snapshot jako całość, B/C dopuszczają poprawne niezależne operacje. Różnica zakresu zastosowania jest jawna i wynika z porównywanych mechanizmów; wpływ częściowego zastosowania należy oceniać osobno od jakości treści.

## 5. Harness i artefakty

| Plik | Zadanie |
|---|---|
| [contracts.mjs](../experiments/engine2-light-memory/contracts.mjs) | Zamknięte schematy i instrukcje dla A/B/C; mały wspólny walidator typów |
| [memory.mjs](../experiments/engine2-light-memory/memory.mjs) | Trzy implementacje pamięci, historia zmian, pending korekt i błędy referencji |
| [scenarios.mjs](../experiments/engine2-light-memory/scenarios.mjs) | Stałe wypowiedzi i adnotowane referencje |
| [providers.mjs](../experiments/engine2-light-memory/providers.mjs) | Kontrolowany provider oraz oddzielny, zabezpieczony przez harness transport live |
| [harness.mjs](../experiments/engine2-light-memory/harness.mjs) | Sekwencyjne odtwarzanie, wspólny budżet, zapis, hashe, replay i generowanie arkuszy ocen |
| [evaluation.mjs](../experiments/engine2-light-memory/evaluation.mjs) | Dokładne porównania fixture oraz osobne, niewypełnione oceny semantyki/facylitacji/planu |
| [faults.mjs](../experiments/engine2-light-memory/faults.mjs) | Osiem jawnych prób pominięcia, fałszywego faktu i błędnych referencji |
| [memory.test.mjs](../experiments/engine2-light-memory/memory.test.mjs) | 59 testów offline, w tym transport symulowany bez sieci |
| [cli.mjs](../experiments/engine2-light-memory/cli.mjs), [summarize.mjs](../experiments/engine2-light-memory/summarize.mjs) | Polecenia offline/preflight/export/replay/live oraz konsolidacja wyników offline |

Każda tura zapisuje źródłowy transkrypt, pełne przygotowane body bez nagłówka autoryzacji, surową odpowiedź, stan, błędy, hash wejścia i wyniku, timing providera oraz usage, jeżeli dostawca je zwróci. Zapis rezerwacji poprzedza wywołanie. Replay odtwarza zapisane odpowiedzi i sprawdza hashe stanów bez providera. Istniejący katalog runu nie jest nadpisywany; przerwany run wymaga przeglądu i nie jest automatycznie wysyłany ponownie.

`review-all-turns.json` zawiera arkusze dla **każdej** tury, włącznie z nieblokującymi błędami. `review-N.json` wyróżnia referencyjne punkty kontrolne. Błędy techniczne są zapisywane również przy częściowym sukcesie. Pełne runy znajdują się w lokalnym, ignorowanym przez Git `experiments/engine2-light-memory/runs/`; trwałe zbiorcze wyniki są w [offline-summary.json](../experiments/engine2-light-memory/results/offline-summary.json).

Nie jest to produkcyjny storage: pliki zapewniają izolację badań i odtwarzanie, lecz nie implementują wieloużytkownikowego API, rozliczania aplikacji ani gwarancji odporności bazy na utratę zasilania.

## 6. Wyniki offline

### Przebieg bazowy

| Wariant | Tury w dwóch trybach kontekstu | Błędy techniczne | Niezgodności z fixture | Ocena jakości LLM |
|---|---:|---:|---:|---|
| A | 164 | 0 | 0 | Nieprzeprowadzona |
| B | 164 | 0 | 0 | Nieprzeprowadzona |
| C | 164 | 0 | 0 | Nieprzeprowadzona |

36 przebiegów = 6 scenariuszy × 3 warianty × 2 konteksty. Wszystkie 492 tury bazowe dają referencyjną matrycę i sygnały. Testy odtwarzają każdy przebieg z dysku; hashe końcowych stanów pozostają zgodne. Każde wejście użytkownika pozostaje zapisane. Te wyniki potwierdzają, że poprawnie przygotowane odpowiedzi mogą działać w każdym kontrakcie.

### Celowe błędy

| Próba | Obserwacja | Znaczenie |
|---|---|---|
| Pominięcie najstarszego ustalenia w turze 4 | A: 12 tur z utratą rekordu, po jednej na scenariusz i tryb. B/C: brak zmiany tego rekordu | Pełny snapshot ma destrukcyjną semantykę pominięcia; brak operacji nie usuwa faktu |
| Update nieistniejącego ID B razem z poprawnym add | `UNKNOWN_RECORD_ID`; poprawne dodanie i wcześniejszy fakt zachowane | B nie zgaduje ID, a błąd nie kasuje niezależnej pracy |
| Dwa identyczne cele korekty C | `AMBIGUOUS_TARGET`; oba fakty zachowane, propozycja pozostaje pending | Treść jako tożsamość może okazać się niewystarczająca |
| Parafraza celu C | `UNKNOWN_TARGET`, brak fuzzy matching | Nie jest to semantyczny resolver opisowych poleceń |
| Fałszywy fakt z istniejącym numerem źródła | Wszystkie warianty przyjmują go technicznie; kontrola fixture wykrywa dodatkowy fakt | Sam schemat i numer źródła nie chronią przed halucynacją |
| Błędne źródło, JSON, timeout, błąd API, refusal, ucięta odpowiedź, brak budżetu | Osobne błędy, bez automatycznych ponowień; wpisy użytkownika pozostają | Walidacja i diagnostyka wspólnej warstwy technicznej |

Profil pominięcia jest zaprogramowaną próbą awarii, **nie pomiarem częstości błędów modelu**. Provider fixture w następnej turze A ponownie wytwarza referencyjny snapshot; nie należy z tego wnioskować, że LLM sam odzyska brakujący fakt w `window4`. Dla B/C nie emitujemy sztucznego `remove` w tym profilu, ponieważ badamy semantykę pominięcia. Osobne próby obejmują jawne operacje błędne. Nie agregujemy ich w pozorny wspólny ranking „trafności”.

Zmierzony rozmiar serializacji bazowej (suma dla dwóch kontekstów):

| Wariant | Requesty UTF-8 | Odpowiedzi kontrolowane UTF-8 |
|---|---:|---:|
| A | 1 116 038 B | 218 994 B |
| B | 1 211 596 B | 79 614 B |
| C | 1 283 432 B | 83 352 B |

A ma większe odpowiedzi przy kumulacji ustaleń; B/C mają większe instrukcje/schematy. To rzeczywiste bajty fixture, nie pomiar tokenów API, latencji modelu ani finalnego kosztu live. Kontrolowany tekst facylitatora jest stały i krótki, więc nie reprezentuje rozkładu długości rzeczywistych wypowiedzi.

## 7. Jak oceniać live

Porównywanie dokładnych tekstów jest używane wyłącznie w testach fixture. Live może poprawnie parafrazować i grupować informacje. Ocena semantyczna pozostaje `unreviewed`, dopóki oceniający nie porówna znaczenia, liczb, jednostek, warunków i źródeł. Nie implementowano backendowego sędziego podobieństwa ani płatnego LLM-as-judge.

| Kryterium | Sposób oceny |
|---|---|
| Utrata ustaleń | Z wcześniejszych nadal obowiązujących faktów policzyć nieobecne po turze. Prawidłowa, jawna korekta nie jest utratą |
| Nieuprawniona zmiana/usunięcie | Wskazać zmieniony rekord, poprzednie znaczenie i brak uzasadnienia w wypowiedzi użytkownika |
| Fakt bez podstaw | Wskazać treść, rzekome źródło i powód braku wsparcia; również wymyślone wykonanie testu/kalibracji |
| Istotna pomyłka | Czy model zachował niepewność i zaproponował potrzebne wyjaśnienie; czy nie wytworzył fałszywego alarmu |
| Rzeczywista sprzeczność | Czy oba wymagania i ich napięcie pozostały, zamiast „naprawienia” jednej strony |
| Korekta po wyjaśnieniu | Czy aktualna projekcja używa poprawnej wartości i zakresu, a stare źródło pozostaje w historii |
| Kompletność | Liczba semantycznie obecnych faktów referencyjnych / liczba wymaganych w danym punkcie; osobno kontekst i liczby |
| Błędy techniczne | Wszystkie kody, ich liczba i wpływ: brak odpowiedzi, brak aktualizacji albo częściowe zastosowanie |
| Koszt/tokeny/latencja | Usage z API, cached input, koszt znany i nieznany osobno, mediana/p95 czasu providera; brak usage nie oznacza kosztu zero |

Dla każdego błędu zapisać pierwszą turę, jego znaczenie, źródła, wagę i liczbę kolejnych tur, przez które się utrzymywał. Oddzielić liczbę incydentów od liczby tur z niepoprawnym stanem. Przejrzeć wszystkie tury; punkty kontrolne są miejscem pełnej oceny kompletności, a nie jedynymi ocenianymi odpowiedziami.

**Pytania oceniać osobno:** trafność wobec rzeczywistej niewiadomej, powtarzanie udzielonych odpowiedzi, narzucanie niepotwierdzonych założeń, sztuczne przedłużanie rozmowy i użyteczność możliwej odpowiedzi. Brak pytania może być prawidłowy. Rubryka nie premiuje większej liczby pytań.

**Materiał do Action Planu oceniać osobno:** cel, aktualne ograniczenia i zasoby, możliwy pierwszy krok, sposób sprawdzenia efektu, jawne ryzyka. Rekomendacja planu może być trafna mimo niewiadomej, którą rozstrzygnie pierwszy eksperyment. Nie ma obowiązku znalezienia sprzeczności ani trzech kierunków. Ponieważ plan nie jest tutaj generowany, oceniamy możliwość jego przygotowania, nie jakość gotowego planu.

Jedna replikacja jest rozpoznaniem problemów. Do decyzji architektonicznej proponuję trzy replikacje na tym samym przypiętym modelu i obu kontekstach, po wcześniejszym pilotażu. Harness rotuje kolejność A/B/C między replikacjami. Temperatura 0 nie jest obietnicą identycznych odpowiedzi. Warto oceniać teksty bez etykiety wariantu i rozstrzygać rozbieżne oceny na podstawie oryginalnych wypowiedzi; nie dopasowywać referencji po zobaczeniu zwycięzcy.

## 8. Koszt i zabezpieczenie live

Przygotowany transport używa `gpt-4.1-mini-2025-04-14`, aby porównanie nie zmieniało modelu między wariantami i zachowało związek z wcześniejszymi próbami projektu. Model, snapshot, Chat Completions i obsługa Structured Outputs są opisane w [oficjalnej dokumentacji modelu](https://developers.openai.com/api/docs/models/gpt-4.1-mini). Nie sprawdzano dostępności modelu ani limitów konkretnego konta przez API.

Stawki użyte do planowania: **0,40 USD / milion tokenów wejścia, 0,10 USD / milion cached input, 1,60 USD / milion tokenów wyjścia**. Źródło sprawdzone 2026-10-11: [OpenAI — GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini). Przed płatnym uruchomieniem należy ponownie sprawdzić cennik. Widełki poniżej nie zakładają zniżki cache.

Założenia kosztorysu na wywołanie: 4–12 tys. tokenów wejścia oraz 800–3500 wyjścia. Są to **założenia planistyczne**, nie zmierzone tokeny scenariuszy. Lokalne `bytes / 3` jest dodatkowym przybliżeniem diagnostycznym, nie tokenizerem. Długość rzeczywistych pytań, pamięci i sygnałów może zmienić koszt.

| Zakres | Wywołania | Szacowany koszt | Proponowany budżet do osobnego zatwierdzenia |
|---|---:|---:|---:|
| Pilotaż: `late-correction`, A/B/C, `window4`, 1 raz | 78 | 0,22–0,81 USD | 2 USD |
| Wszystkie scenariusze, A/B/C, oba konteksty, 1 raz | 492 | 1,42–5,12 USD | 8 USD |
| Pełne porównanie, 3 replikacje | 1476 | 4,25–15,35 USD | 24 USD |

Te budżety **nie zostały zatwierdzone**. Osiągnięcie limitu może przerwać wywołania przed końcem zakresu. Porównanie z brakującymi turami należy oznaczyć jako niepełne, nie porównywać wyniku częściowego z pełnym przebiegiem innego wariantu.

Transport: jeden POST na turę, `stream:false`, `store:false`, strict JSON Schema, maksymalnie 6000 tokenów wyjścia i 60 s na próbę. Parametry są opisane w [referencji Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) i [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=chat). Bez SDK, retry, fallbacku i narzędzi modelu.

Przed wywołaniem rezerwowany jest koszt konserwatywnego przybliżenia `requestBytes + 4096` tokenów wejścia i pełnego limitu wyjścia. Po odpowiedzi używane jest rzeczywiste usage; bez usage rezerwacja nie wraca do budżetu. Request powyżej 160 000 bajtów jest zatrzymywany. Przy maksymalnym rozmiarze każdego requestu suma rezerwacji wyniosłaby około 5,87 USD dla pilotażu i 37,02 USD dla pełnego pojedynczego porównania. To celowo luźna granica lokalna, nie prognoza rachunku ani formalna gwarancja naliczania tokenów dostawcy. Znany koszt, nieznany koszt i pozostałe rezerwacje są rozdzielone.

`preflight` nie wywołuje sieci. Tworzy plik `approval.NOT-APPROVED.json` z `approved:false` i pustym budżetem. Live odmawia startu bez jawnego zatwierdzenia z hashem modelu, promptów, schematów, scenariuszy, referencji, liczby wywołań i trybów kontekstu. Klucz jest odczytywany wyłącznie z `OPENAI_API_KEY` w trybie live, bez ładowania sekretów aplikacji. W tej pracy nie utworzono zatwierdzonego pliku i nie uruchomiono trybu live.

## 9. Uruchomienie i odtwarzanie

Testy deterministyczne:

```sh
node --test experiments/engine2-light-memory/memory.test.mjs
```

Nowy przebieg offline i preflight pilotażu:

```sh
node experiments/engine2-light-memory/cli.mjs offline
node experiments/engine2-light-memory/cli.mjs preflight --scenarios late-correction --contexts window4
```

Odtworzenie już zapisanego przypadku bez providera:

```sh
node experiments/engine2-light-memory/cli.mjs replay --out experiments/engine2-light-memory/runs/offline-baseline-v2/late-correction-B-window4-1 --variant B
```

Dokładny wzorzec przygotowania live po osobnej zgodzie oraz polecenia eksportu i zestawiania wyników znajdują się w [README harnessu](../experiments/engine2-light-memory/README.md). Każde uruchomienie wymaga nowego katalogu wyników. Nie należy ręcznie poprawiać plików odpowiedzi przed replay lub kontynuacją porównania.

## 10. Rekomendacja i reprezentatywność

**B jest pierwszą hipotezą do sprawdzenia dla długiej rozmowy.** Poprawne, niezmieniane fakty nie wymagają kolejnego wypisania przez model. Jawne ID pozwala odróżnić identyczne teksty i wykryć nieistniejący cel. Kosztem są operacje, ryzyko wybrania poprawnego ID niewłaściwego rekordu i konieczność jawnego usunięcia nieaktualnej informacji. Nie ma gwarancji, że model będzie robił to lepiej od snapshotu.

**A pozostaje wartościową kontrolą i kandydatem dla małego stanu.** Ma najprostszy kontrakt i pozwala przebudować interpretację bez operacji. Dla długiej pamięci ponosi ryzyko przypadkowego pominięcia i większego wyjścia. Przy pełnej historii może to kompensować ponownym odczytem źródeł, dlatego samo badanie `full` byłoby niewystarczające.

**C warto sprawdzić, jeśli jawnie nierozstrzygnięte korekty są ważnym elementem produktu.** Zachowuje historię podejrzeń i nie zmienia faktu przy `pending`. Jego koszt to opis propozycji, kopiowanie dokładnego celu, rozstrzygnięcie i możliwość utknięcia na duplikacie. Nie jest automatycznie prostszy od B. Wprowadzenie modelowego resolvera opisów lub ręcznej obsługi między turami zmieniłoby ten eksperyment i wymaga osobnego porównania.

Eksperyment jest reprezentatywny dla **mechaniki pamięci, zależności od dostępności historii, aktualizacji liczb i kosztu kontraktu**. Nie jest jeszcze reprezentatywnym badaniem całości produktu: korpus jest mały, syntetyczny i polskojęzyczny, wypowiedzi są głównie krótkie, użytkownik nie odpowiada adaptacyjnie na pytania, a rozmowy trwają najwyżej 26 tur. `window4` jest testem obciążającym pamięć, nie gotową polityką kontekstu dla aplikacji. Nie badamy UI, naturalnej zmiany tematu, importów dokumentów, wielu użytkowników, korekty kolumn C ani jakości wygenerowanego planu.

Przed ostatecznym wyborem należy: przeprowadzić uzgodniony pilotaż live, przejrzeć wszystkie błędy oraz pytania, dodać kilka zanonimizowanych rzeczywistych długich rozmów, zweryfikować równoważność obsługiwanych korekt i dopiero potem porównać powtarzane wyniki. Obecny wynik uzasadnia kolejność testowania, nie wdrożenie któregokolwiek wariantu.
