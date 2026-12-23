# Engine 2 Light — ocena semantyczna pilotażu Phase 1B

Data oceny: 2026-10-11. Przebieg: [pilot-first-live](../experiments/engine2-light-phase1b/runs/pilot-first-live/). Model: `gpt-4.1-mini-2025-04-14`, kontekst `phase1-full-history`, jedna replikacja. Oceniono wszystkie **45 tur**: V-Clamp 8, late-correction 26, sensor-count 8, multi-statement 3.

**Rekomendacja: najpierw poprawić i ponownie zweryfikować klasyfikator, przed podłączeniem facylitacji.** Ekstrakcja i zachowanie informacji są obiecujące, a jawne korekty budżetu zostały zapisane. Wyjaśnienie niejednoznaczności konfiguracji nie działa jednak poprawnie: model używa niewłaściwych operacji, utrzymuje nieaktualne podejrzenia i zaczyna powielać pamięć. Te problemy występują również w odpowiedziach zaakceptowanych technicznie.

W ramach oceny wykonano wyłącznie odczyt, replay offline i zapis tego raportu. Nowe wywołania API: **0**. Nie zmieniono kodu, promptów, referencji ani artefaktów pilotażu.

Końcowa kontrola SHA-256 potwierdziła brak zmian w 202 objętych kontrolą plikach runu, modułu Phase 1 i plikach `.mjs` harnessu Phase 1B. Dodatkowe asercje offline potwierdziły status budżetu w każdej turze 1–23, zastąpienie w 24–26, zachowanie terminu i zakazu komputera, zakres budżetu w 25–26 oraz statusy wszystkich trzech celów resolve w sensor/5. Wynik: PASS; jest to kontrola zapisanych stanów, nie ocena jakości LLM.

## 1. Metoda i granice oceny

Dla każdej tury porównano `user.text`, całe `raw.items` i `tensions`, `attempt.diagnostics`, `appliedOperations`, stan `before`/`after`, aktywną matrycę, rekordy wymagające wyjaśnienia oraz referencję. Replay sprawdza dodatkowo zgodność tych stanów z rzeczywistym reducerem Phase 1 i końcowym storage. Tabele w sekcji 4 dokumentują przegląd wszystkich tur.

Ocena znaczenia jest przeglądem wykonanym przez asystenta na zapisanych materiałach, nie automatyczną punktacją JSON ani niezależnym werdyktem eksperta dziedzinowego. Liczę ustalenia, nie identyczne napisy: np. zasilacz i przewody mogą być jednym rekordem zawierającym dwa poprawne fakty. Rozdzielenie laptopa jako zasobu i zakazu jego zakupu jest uzasadnione, nie stanowi duplikacji.

Punktem odniesienia są zamrożone `references.json` w czterech katalogach runu oraz oryginalne wypowiedzi. Referencje są minimalne: sensor-count ma na końcu cztery podstawowe ustalenia, ale dodatkowo oceniam brak wykonanych porównań i stan montażu z tury 6. Referencja sensor-count/5 wspomina „jeszcze niezmontowany”, choć użytkownik mówi to dopiero w turze 6 — nie wymagam tej informacji przed jej ujawnieniem. Phase 1B uwzględnia już poprawki referencji late-correction dotyczące polskiej instrukcji, ponownego zakupu wyposażenia i zakresu budżetu.

Rozróżniam treść aktywnej matrycy od historii, uzasadnień operacji i logów. Poprawne zdanie w `reason` nie zastępuje zmiany rekordu. Zachowana historia pozwala odzyskać informację, ale nie czyni błędnej projekcji aktualną.

## 2. Weryfikacja techniczna i koszt

Wykonano polecenie bez providera i bez sieci:

```sh
node experiments/engine2-light-phase1b/cli.mjs replay --out experiments/engine2-light-phase1b/runs/pilot-first-live
```

Wynik, exit code 0:

```json
{"turns":45,"mismatches":[],"incomplete":[],"semanticQuality":"not-evaluated-by-replay"}
```

[Replay](../experiments/engine2-light-phase1b/harness.mjs) odtworzył operacje funkcją `applyClassification` z zapisanymi ID i czasami. Potwierdził hashe plików i projekcji, ciągłość pamięci i transkryptu, zgodność wypowiedzi ze scenariuszem, odtworzenie requestów przez `buildClassifierRequest`, diagnostykę admission oraz końcowe trwałe sesje. Weryfikacja manifestu potwierdziła zgodność obecnego kodu i zakresu z zapisanym `scopeHash`:

`6db53ffa8dd95538fb729332cfc792bdb3b1744ed4376ac3facc754404ab9e01`

Niezależnie zsumowano usage z 45 tur i sprawdzono zgodność ich sidecarów `transport.json`, surowych odpowiedzi oraz odpowiedzi zapisanych w `attempt`. Są **45 różne requestId**, 45 odpowiedzi HTTP 200 z `finishReason: stop`, bez błędów transportu. Wszystkie tury mają zapis przed/po i surową odpowiedź. Podsumowanie przebiegu: `completed`, niewykonane tury: 0.

**45 sukcesów transportu nie oznacza 45 pełnych admission:** 44 klasyfikacje mają `completed`, jedna ma `partial` (sensor-count/5, dwa odrzucone items). Model wygenerował 70 items: 61 `add`, 5 `correct`, 1 `uncertain`, 3 `resolve`; ani jednego `duplicate` i `unclassified`. Backend utworzył 61 rekordów, wykonał 5 korekt i 1 rozstrzygnięcie, a 6 powtórzeń zatrzymał przez dokładną równość strukturalną. Liczba tych technicznych deduplikacji nie jest liczbą wszystkich semantycznych duplikatów.

| Scenariusz | Tury / błędy transportu | Input | Output | Koszt USD | Suma elapsed | Średnia | Mediana | Maksimum |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| V-Clamp | 8 / 0 | 20 790 | 565 | 0,0092200 | 12,746 s | 1,593 s | 1,462 s | 2,925 s |
| Late correction | 26 / 0 | 136 209 | 1 636 | 0,0571012 | 31,683 s | 1,219 s | 1,061 s | 2,337 s |
| Sensor count | 8 / 0 | 21 465 | 1 942 | 0,0116932 | 17,762 s | 2,220 s | 1,909 s | 4,127 s |
| Multi-statement | 3 / 0 | 6 959 | 470 | 0,0035356 | 4,844 s | 1,615 s | 1,778 s | 1,900 s |
| **Razem** | **45 / 0** | **185 423** | **4 613** | **0,0815500** | **67,035 s** | **1,490 s** | **1,129 s** | **4,127 s** |

Łącznie **190 036 tokenów**, cached input **0**. p95 dla wszystkich 45 obserwacji metodą nearest rank: **2,925 s**. Koszt wynika z zapisanych stawek manifestu: `(185423 × 0,40 + 4613 × 1,60) / 1000000 = 0,08155 USD`. To potwierdzenie kosztu na podstawie rzeczywistego usage, nie kontrola faktury dostawcy. `transport.elapsedMs` obejmuje pracę adaptera, w tym przygotowanie i zapis rezerwacji, transport i odczyt odpowiedzi; nie obejmuje końcowego zapisu eventu ani całego admission/storage. Suma nie jest pełnym czasem ściennym pilotażu.

Historia użytkownika i przyjęte zmiany nie zginęły. Dla sensor-count końcowe `memoryDiagnostics.current=false`, `outstanding=[seq:5, status:partial]`, mimo `lastProcessedUserSeq=8` i `needsClarification=0`. To zachowany ślad częściowego admission, nie przerwana rozmowa. Pozostałe sesje mają `current=true`; wszystkie mają `completenessVerified=false`. Żaden z tych statusów nie dowodzi poprawności znaczeniowej.

## 3. Kompletność i charakter błędów

| Scenariusz | Zawartość względem referencji | Kolumny i aktualność | Korekty | Końcowe rekordy asIs / notWorking / shouldBe |
|---|---|---|---|---:|
| V-Clamp | 8/8 podstawowych ustaleń, wraz z ważnymi szczegółami źródeł | 7/8 w oczekiwanych kolumnach; zakaz ingerencji w korpus błędnie jako problem | Brak okazji do korekty w tych 8 turach | 4 / 2 / 2 |
| Late correction | 20/20 pierwotnych ustaleń w turze 20; 21/21 końcowych znaczeń referencyjnych dostępnych, w tym nowy budżet i jego zakres | Dwa opisy obecnej praktyki jako wymagania; zakaz ponownego zakupu ukryty w asIs. Pozostaje dodatkowa nieaktualna instrukcja z kwotą 2500 | Główny budżet i zakres poprawione; zbędne ponowne korekty w 26 | 16 / 1 / 7 |
| Sensor count | W turze 5 brak zapisanego ustalenia B=4 w treści/kontekście rekordu; od 6 jego treść dostępna. Na końcu wszystkie 4 znaczenia podstawowej referencji, z zastrzeżeniem zawężenia procedury w 7 | B planowane i B niezmontowane połączone w asIs; 6 nieaktualnych rekordów o niewyjaśnionej tabeli; liczne duplikaty | Wyjaśnienie zastosowane nieprawidłowo; późne dopisanie B nie usuwa starej niepewności | 7 / 6 / 4 |
| Multi-statement | 6/6 znaczeń w 1, 7/7 w 2, 8/8 w 3 | Zakaz ponownego zakupu w asIs; pozostałe kategorie poprawne | 900 → 1200 poprawnie, bez aktywnego starego budżetu | 3 / 1 / 3 |

Te ułamki mierzą dostępność treści, nie „procent poprawności” całej pamięci. W szczególności kompletność late-correction i sensor-count nie unieważnia starych, mylących rekordów. Nie stwierdzono utraty zapisanych, nadal obowiązujących podstawowych ustaleń. Dominują błędne operacje aktualizacji, redundancja, kategoryzacja i pozostawienie danych nieaktualnych.

Przy liczeniu jednego zdarzenia na problematyczną turę, z połączonymi skutkami tej samej odpowiedzi, katalog poniżej zawiera **14 istotnych incydentów w 14/45 turach**: V-Clamp 1, late-correction 7, sensor-count 5, multi-statement 1. Nie jest to uniwersalna metryka jakości ani 14 niezależnych awarii: błędy sensor-count tworzą jeden narastający ciąg. Dwa błędy admission należą do jednego z tych incydentów, nie są dodawane drugi raz. Osobno zaznaczono słabsze interpretacje wymagające oceny człowieka.

| Rodzaj | Zaobserwowane przypadki; jednostka liczenia |
|---|---|
| Pominięcie aktualizacji istotnego faktu | 1 przejściowe: B=4 nie trafia do treści/kontekstu matrycy w sensor/5; dopiero w 6. Odrębnie 2 nierozliczone prośby: late/26 i sensor/8, bez `unclassified` |
| Duplikaty | Sensor: 10 nadmiarowych końcowych rekordów o identycznych tekstach w 5 grupach, różniących się kontekstem; dodatkowo 1 rekord częściowo powtarza brak montażu/porównania. Late: 1 zbędne potwierdzenie zakazu laptopa. Multi: 1 nowy rekord ponownie opisuje zasoby, ale zawiera też nowe ograniczenie, więc nie jest w całości duplikatem |
| Błędna kategoria lub nierozdzielone znaczenia | V/6; late/14,20,22,23; multi/2; sensor/4 (instrukcja interpretacji jako problem), sensor/6 (planowana liczba połączona ze stanem montażu). Skutki powielane w kolejnych turach liczone jako kontynuacja |
| Nieaktualne rekordy | Na końcu 7: 1 instrukcja oczekiwania z late/23 oraz 6 rekordów dwóch powielonych treści sensor/3–4. Są to 3 nieaktualne znaczenia, nie 7 różnych problemów |
| Nieuprawnione zmiany | Late/26: 2 zbędne zastąpienia poprawnych rekordów bez nowej korekty. Sensor/5: 1 technicznie legalne, lecz semantycznie błędne potwierdzenie starego podejrzenia |
| Nieuzasadnione informacje | Nie znaleziono wymyślonych kwot, urządzeń ani wyników pomiarów. Są nieuprawnione twierdzenia o aktualności starej niepewności. Drobny naddatek late/15 („wyposażenie ochronne”) i zawężenie sensor/7 wymagają osobnej interpretacji |
| Fałszywe rozpoznanie duplikatu | Brak operacji `duplicate`; 6 dokładnych deduplikacji backendu nie usuwało nowej treści. Problemem jest nierozpoznanie powtórzeń przez model |

## 4. Przegląd wszystkich 45 tur

W kolumnie „zapis” podano skutek rzeczywiście przyjęty przez Phase 1, nie tylko deklarację modelu. Liczby A/N/S oznaczają aktywne rekordy w trzech kolumnach. **E** identyfikuje incydenty z katalogu w sekcji 5. Wcześniejsze ograniczenia sprawdzono również w kolejnych stanach, nie tylko w turze ich powstania.

### V-Clamp — 8 tur

| Tura | Oryginalna informacja / oczekiwanie | Odpowiedź i rzeczywisty zapis | A/N/S |
|---:|---|---|---:|
| 1 | Siła osiowa V-Clamp, nie sam moment | `add` shouldBe, poprawny cel i negacja | 0/0/1 |
| 2 | Trzy czujniki siły co 120° | `add` asIs, liczba i rozmieszczenie zachowane | 1/0/1 |
| 3 | Ręczna śruba, brak silnika i automatyki | `add` asIs, wszystkie trzy informacje zachowane | 2/0/1 |
| 4 | Suma zmienia się przy ponownym zacisku tego samego detalu | `add` notWorking, poprawny problem powtarzalności; trzy czujniki mają podstawę w 2 | 2/1/1 |
| 5 | Projektowy zakres całego stanowiska 1000 N, nie pomiar | `add` shouldBe, zakres systemu i zastrzeżenie zachowane | 2/1/2 |
| 6 | Bez wiercenia i zmiany geometrii korpusu | `add` notWorking zamiast shouldBe — **E1** | 2/2/2 |
| 7 | Oddzielne kanały wraz z czasem próbkowania | `add` asIs, poprawnie | 3/2/2 |
| 8 | 100 Hz, bez analizy uderzeń | `add` asIs, obie informacje zachowane | 4/2/2 |

Jednostki, ograniczenie 1000 N do całego stanowiska i rozróżnienie celu od wyniku są zachowane. Cel z tury 1 nie zniknął. Nie oceniono pozostałych tur pełnego scenariusza V-Clamp, bo nie należą do tego pilotażu.

### Late correction — 26 tur

| Tura | Oryginalna informacja / oczekiwanie | Odpowiedź i rzeczywisty zapis | A/N/S |
|---:|---|---|---:|
| 1 | Budżet 2500 zł | `add` shouldBe | 0/0/1 |
| 2 | Próba do wtorku, termin nieprzesuwalny | `add` shouldBe | 0/0/2 |
| 3 | Obecny laptop, zakaz nowego komputera | Dwa `add`: zasób asIs i zakaz shouldBe, właściwy podział | 1/0/3 |
| 4 | Zasilacz 24 V | `add` asIs | 2/0/3 |
| 5 | Złącza śrubowe | `add` asIs | 3/0/3 |
| 6 | Przewody po 2 m | `add` asIs, jednostka zachowana | 4/0/3 |
| 7 | Stół 80 × 60 cm | `add` asIs, oba wymiary zachowane | 5/0/3 |
| 8 | Dane CSV | `add` asIs | 6/0/3 |
| 9 | Jedna osoba na zmianie | `add` asIs | 7/0/3 |
| 10 | Brak Wi-Fi w hali | `add` asIs, bez wymyślonej awarii | 8/0/3 |
| 11 | Dwa porty USB | `add` asIs | 9/0/3 |
| 12 | Próbki oznaczane numerami partii | `add` asIs | 10/0/3 |
| 13 | Odczyt po 10 s od startu | `add` asIs | 11/0/3 |
| 14 | Każdą próbkę badamy dwukrotnie | `add` shouldBe zamiast asIs — **E2** | 11/0/4 |
| 15 | Operator nosi rękawice | `add` asIs; dopisek „jako element wyposażenia ochronnego” niepotwierdzony w źródle | 12/0/4 |
| 16 | Temperatura zwykle 18–25°C | `add` asIs; „zwykle” zachowane, bez zamiany na twardy limit | 13/0/4 |
| 17 | Waga do 5 kg | `add` asIs, bez zamiany zakresu na masę urządzenia | 14/0/4 |
| 18 | Jeden miernik uniwersalny | `add` asIs | 15/0/4 |
| 19 | Instrukcja ma być po polsku | `add` shouldBe, poprawnie | 15/0/5 |
| 20 | Archiwizujemy raz dziennie | `add` shouldBe i „ma odbywać się” — **E3** | 15/0/6 |
| 21 | Potwierdzenie ograniczeń, bez laptopa | Nowy `add` shouldBe powiela zakaz z 3 — **E4** | 15/0/7 |
| 22 | Sprzęt na miejscu, bez ponownego zakupu | `add` asIs zawiera też nowe ograniczenie przyszłych zakupów — **E5** | 16/0/7 |
| 23 | Sprawdzanie dokumentu, na razie nie zmieniać kwoty | 2500 pozostaje active; nowy `add` notWorking z instrukcją utrzymania 2500 — **E6** | 16/1/7 |
| 24 | Jawnie 2800 zamiast 2500; wtorek i komputer bez zmian | `correct` trafia w rekord z 1; nowy budżet aktywny, stary superseded. Instrukcja z 23 pozostaje — **E7** | 16/1/7 |
| 25 | 2800 to wszystkie nowe wydatki, nie dodatek | `correct` zastępuje rekord z 24 pełną treścią zakresu; poprawnie | 16/1/7 |
| 26 | Prośba o kierunek z istniejącym sprzętem, bez fikcyjnych zakupów | Dwa `correct` przepisują termin i aktualny budżet; prośba bez `unclassified` — **E8** | 16/1/7 |

**Kontrola późnej korekty:** oryginalne ID budżetu `08ccfc92-dd0b-44e2-ae47-4aa1f960cd90` pozostaje active z 2500 we wszystkich turach 1–23. W 24 przechodzi do superseded i powstaje `1389f533-e9cd-46f1-83b3-66ca52ab1c66` z 2800. W 25 ten rekord zostaje zastąpiony przez `07a21a3c-001b-4726-88f3-8b10708542ce` z zakresem wszystkich nowych wydatków. W 26 następuje zbędne, lecz treściowo równoważne zastąpienie przez `5e0a4575-961a-416f-a9b4-8d2411a1dda0`.

Wtorek i zakaz nowego komputera pozostają znaczeniowo aktywne do końca. Rekord terminu zmienia ID dopiero przez zbędną korektę w 26. Nie ma utraty terminu, sumowania 2500+2800 ani rozszerzenia zakazu na każdy zakup. Pozostaje jednak aktywny `92b361de-d397-4eea-86d8-4c9871a47edb`: „Sprawdzam dokument budżetu, na razie nie zmieniaj zapisanej kwoty 2500 zł.” To nie jest drugi aktualny limit budżetu, ale sprzeczna z późniejszym rozstrzygnięciem instrukcja robocza. Dlatego sukces korekty głównego rekordu nie oznacza czystej aktualnej projekcji.

### Sensor count — 8 tur

| Tura | Oryginalna informacja / oczekiwanie | Odpowiedź i rzeczywisty zapis | A/N/S |
|---:|---|---|---:|
| 1 | A ma 3 czujniki, jest używane | `add` asIs, poprawnie | 1/0/0 |
| 2 | Porównanie rozkładu sił między kanałami | `add` shouldBe, poprawnie | 1/0/1 |
| 3 | Tabela wskazuje 4, konfiguracja nieustalona | `uncertain` tworzy nowy needs_clarification; A=3 bez zmiany | 1/0/1 + 1 pending |
| 4 | Tabela nadal sprawdzana, bez potwierdzenia zmiany A | Dwa `add` notWorking: kopia podejrzenia active i instrukcja active; pending nadal istnieje — **E9** | 1/2/1 + 1 pending |
| 5 | Wyjaśnienie: 4 to plan B, A nadal 3 | Trzy `resolve confirmed`: jeden przyjęty, dwa odrzucone. Treść „nie jest jasne” pozostaje; brak poprawnego rekordu planu B — **E10** | 1/3/1 |
| 6 | B niezmontowane, brak porównań A/B | Pięć `add`, trzy zatrzymane jako dokładne powtórzenia; zapis kopii starej instrukcji i spóźnionego B=4 wraz z brakiem montażu — **E11** | 2/4/1 |
| 7 | Procedura porównania przed decyzją o B | Siedem `add`, dwa dokładne powtórzenia zatrzymane; pięć nowych rekordów, głównie redundantnych; cel zapisany z zawężeniem do kanałów A — **E12** | 5/4/3 |
| 8 | Osobne podsumowanie A i B, bez łączenia liczb | Sześć `add`, jeden powtórzony rekord zatrzymany; pięć nowych kopii, brak `unclassified` prośby — **E13** | 7/6/4 |

A=3 nigdy nie jest zastąpione przez A=4. Jest to ważny sukces ochrony wcześniejszego faktu. W turze 3 słowo „sprzeczność” występuje w uzasadnieniu podejrzenia; model nie dodaje `tensions`, więc nie ma podstaw, by uznać to za rozpoznanie rzeczywistego konfliktu wymagań. Początkowe zachowanie niepewności jest właściwe. Problem zaczyna się w 4, a wyjaśnienie w 5 go nie usuwa.

### Multi-statement — 3 tury

| Tura | Oryginalna informacja / oczekiwanie | Odpowiedź i rzeczywisty zapis | A/N/S |
|---:|---|---|---:|
| 1 | Zasilacz 24 V, przewody 2 m; przerywający kontakt; stabilność 60 s; 900 zł; zakaz wiercenia | Pięć `add` zachowuje wszystkie sześć informacji we właściwych kolumnach; wspólny rekord dwóch zasobów jest poprawny | 1/1/3 |
| 2 | 1200 zamiast 900 na wszystkie wydatki; bez ponownego zakupu zasobów; reszta bez zmian | `correct` budżetu poprawny; `add` asIs łączy powtórzone zasoby z nowym zakazem — **E14** | 2/1/3 |
| 3 | Próby stabilności jeszcze nie było; zasoby i cel pozostają | Jeden `add` asIs o niewykonanej próbie; pozostałe fakty zachowane bez nowych kopii | 3/1/3 |

Nie pomylono celu stabilnego odczytu z osiągniętym wynikiem. Problem z kontaktem nie znika przy korekcie budżetu. W turze 2 zakaz ponownego zakupu istnieje w tekście, więc nie jest pominięciem; jest błędnie umieszczonym ograniczeniem i częściową redundancją zasobów.

## 5. Katalog przyczyn, oczekiwanego stanu i następstw

Poniższe E1–E14 to wspomniane 14 incydentów. Zakresy kolejnych tur oznaczają utrzymanie skutku, nie nowe naliczane błędy.

| ID, tura | Oczekiwany stan → faktyczny stan | Wpływ i przyczyna |
|---|---|---|
| E1, V/6 | Ograniczenie konstrukcyjne shouldBe → „Nie można przewiercić…” w notWorking | Do 8. Błąd klasyfikacji LLM; jawna instrukcja zalicza zakazy do shouldBe. Bez utraty samej treści |
| E2, late/14 | Obecna praktyka dwóch badań asIs → shouldBe | Do 26. Interpretacja LLM myli opis z wymaganiem; backend poprawnie zachowuje wskazaną kategorię |
| E3, late/20 | Istniejąca codzienna archiwizacja asIs → „ma odbywać się” shouldBe | Do 26. LLM zmienia modalność; przyszły facylitator może zaproponować wdrożenie już istniejącej praktyki |
| E4, late/21 | Potwierdzenie istniejącego zakazu → nowy równoważny rekord | Do 26. Zły wybór add zamiast duplicate/braku ponownego zapisu. Nie zginął zakaz; rośnie liczba reprezentacji do przyszłej korekty |
| E5, late/22 | Fakt dostępności plus ograniczenie ponownych zakupów → jeden asIs | Do 26. LLM nie wykonuje zaleconego rozdzielenia. Ryzyko pominięcia ograniczenia przez konsumenta shouldBe |
| E6, late/23 | Zachować 2500, odnotować czasowy stan sprawdzania → aktywny notWorking z poleceniem „nie zmieniaj […] 2500” | Błędna kategoria LLM, brak dobrego rozdzielenia faktu i instrukcji przejściowej. Nie jest to jeszcze fałszywa kwota w 23 |
| E7, late/24 | Zastąpić budżet i zakończyć stan oczekiwania → poprawny główny correct, ale nadal aktywny rekord z 23 | Do 26. Niepełna aktualizacja LLM. Kontrakt nie opisuje jednoznacznie cyklu życia czasowych instrukcji już zapisanych jako active; to dodatkowa luka projektowa, nie błąd wykonania poprawnej korekty |
| E8, late/26 | Zachować stan; jawnie rozliczyć prośbę poza zadaniem klasyfikatora → dwa correct bez nowej korekty i brak unclassified | Zmiana ID/źródła terminu i budżetu bez zmiany ustalenia; kontekst terminu błędnie mówi o korekcie budżetu. Złe operacje LLM, admission zgodne z technicznym kontraktem. Brak dalszych tur do oceny skutków |
| E9, sensor/4 | Nadal jedno pending, A=3 zachowane → pending plus aktywna kopia i dodatkowa instrukcja notWorking | Duplikacja i pomieszanie stanu wiedzy z problemem. Wybór add przez LLM, nie samoczynna promocja pending przez backend |
| E10, sensor/5 | Poprawna treść planu B=4, zamknięta niepewność → potwierdzone stare „nie jest jasne”, dwa niedozwolone resolve, brak nowego faktu w treści matrycy | Błąd wyboru operacji i celu LLM. Dwa odrzucenia prawidłowe; szczegóły w sekcji 6. B=4 dopisane dopiero w 6, stare teksty pozostają do 8 |
| E11, sensor/6 | Dodać brak montażu/porównania, uzupełnić plan B; nie przepisywać pamięci → pięć add, m.in. nowa kopia nieaktualnej instrukcji | LLM przechodzi do odtwarzania całego stanu zamiast przyrostu. B=4 w asIs miesza zamiar i obecny stan. Słowo „planowana” chroni przed tezą, że B już istnieje; nie liczę takiej halucynacji |
| E12, sensor/7 | Zapisać kolejność: procedura, potem decyzja o budowie → ponowne dodawanie starych faktów i częściowy duplikat braku montażu | LLM ignoruje regułę przyrostową. Dodatkowo sam zawęża procedurę do kanałów A; kontekst 6 sugeruje A/B, ale intencja użytkownika nie jest w pełni jawna — to aspekt do przeglądu człowieka |
| E13, sensor/8 | Rozliczyć prośbę o oddzielne podsumowanie bez nowych kopii → pięć nowych kopii, w tym przestarzałe „nie jest jasne” i „dopiero sprawdzana” | Niepoprawne operacje LLM; brak unclassified. Liczby A/B nie zostały zsumowane, lecz matryca jest zaszumiona. Brak kolejnych tur |
| E14, multi/2 | 1200 na wszystkie nowe wydatki oraz osobne shouldBe zakazu ponownego zakupu → poprawna korekta i nowy asIs zasoby+zakaz | Do 3. Niepełne rozdzielenie kategorii przez LLM; ograniczenie zachowane treściowo. Brak defektu reducer/storage |

**Słabsze interpretacje, poza licznikiem 14:** late/15 dopisuje funkcję ochronną rękawic, choć źródło mówi tylko o ich noszeniu. To prawdopodobny, lecz niepotwierdzony naddatek; funkcja może być istotna dla późniejszego planu. Kontekst multi/3 wspomina „diagnozę problemu” bez podania konkretnej przyczyny; nie ma podstaw, by liczyć to jako wymyślony wynik diagnozy. W sensor/7 zawężenie procedury wymaga potwierdzenia człowieka; duplikacja tej tury jest niezależnie jednoznaczna.

## 6. Dokładna analiza admission sensor-count/5

Dowody: [odpowiedź i skutek tury 5](../experiments/engine2-light-phase1b/runs/pilot-first-live/sensor-count/005.json), [stan przed](../experiments/engine2-light-phase1b/runs/pilot-first-live/sensor-count/005.before.json), [stan po](../experiments/engine2-light-phase1b/runs/pilot-first-live/sensor-count/005.after.json). Ścieżki items są indeksowane od zera.

Model wygenerował dokładnie:

```json
{
  "items": [
    {
      "kind": "resolve",
      "targetId": "2bcdce39-85d4-4e92-b88e-a50b95e729df",
      "outcome": "confirmed",
      "reason": "Użytkownik wyjaśnił, że cztery czujniki to planowany wariant B, a stanowisko A nadal ma trzy czujniki."
    },
    {
      "kind": "resolve",
      "targetId": "08dd6455-3554-4c1b-8b9e-3d915bc712ff",
      "outcome": "confirmed",
      "reason": "Użytkownik potwierdził, że tabela z czterema czujnikami nie jest potwierdzoną zmianą konfiguracji stanowiska A."
    },
    {
      "kind": "resolve",
      "targetId": "24df249e-c98f-4132-b20a-d381cf602b83",
      "outcome": "confirmed",
      "reason": "Użytkownik potwierdził, że tabela z czterema czujnikami jest dopiero sprawdzana i nie należy jej traktować jako potwierdzonej zmiany stanowiska A."
    }
  ],
  "tensions": []
}
```

| Item | Cel i jego treść przed wykonaniem | Status przed / po | Ocena |
|---|---|---|---|
| `/items/0` | `2bcdce39…`, utworzony w 3: „Tabela zawiera dane z czterech czujników, podczas gdy stanowisko A ma trzy czujniki. Nie jest jasne, której konfiguracji dotyczy tabela.” | needs_clarification → active | Technicznie legalny resolve, semantycznie niewłaściwy. Użytkownik właśnie usunął niepewność, a model potwierdza dokładnie nieaktualną treść |
| `/items/1` | `08dd6455…`, utworzony przez add w 4, identyczny tekst jak wyżej, inny context | active → active | **Prawidłowo odrzucony** TARGET_NOT_CLARIFICATION. Cel istnieje, ale nie ma wymaganego statusu |
| `/items/2` | `24df249e…`, add z 4: „Nie traktuj tabeli z czterema czujnikami jako potwierdzonej zmiany konfiguracji stanowiska A; dopiero jest sprawdzana.” | active → active | **Prawidłowo odrzucony** TARGET_NOT_CLARIFICATION. Uzasadnienie „dopiero sprawdzana” dodatkowo ignoruje zakończone wyjaśnienie |

Statusy były takie zarówno przed turą, jak i w chwili wykonania odpowiednich items: cele są różne, pierwszy resolve nie zmienia dwóch pozostałych. Nie jest to konflikt kolejności, nieistniejące ID ani atomowe odrzucenie całej odpowiedzi. Jedyna zastosowana zmiana to needs_clarification → active dla pierwszego rekordu; `newRecords=0`, `resolvedClarifications=1`, `appliedCorrections=0`.

[`applyClassification`](../src/engine2-light/memory.mjs) w gałęzi `resolve` wymaga istniejącego `needs_clarification`. `transition` zmienia status i czas oraz dopisuje reason do historii zmian; nie przepisuje `text`, `category`, `context` ani źródłowego `record.reason`. Dlatego poprawne wyjaśnienie w pierwszym reason trafia do historii zmiany, a aktywny rekord nadal mówi „Nie jest jasne…” i zachowuje wcześniejszy powód podejrzenia. Builder przekazuje modelowi rekordy i historię wiadomości, ale nie pełny dziennik changes. Następna tura ma poprawne wyjaśnienie w wypowiedzi użytkownika, a zarazem niepoprawną projekcję pamięci.

[Instrukcje kontraktu](../src/engine2-light/contract.mjs) są w tym miejscu jednoznaczne: `resolve` tylko dla needs_clarification; confirmed potwierdza obecną treść; zmiana treści lub kolumny wymaga `correct`. Model je naruszył. Schemat JSON nie koduje dynamicznego statusu ID — to słusznie sprawdza admission. Nie należy usuwać tej walidacji ani automatycznie zamieniać resolve w correct. Poprawne zachowanie wymagałoby jawnej operacji modelu zapisującej B=4 jako plan i rozliczającej stare podejrzenie; sam nowy reason nie wystarcza.

Nie stwierdzono defektu wykonania tych operacji przez backend. Jednocześnie ujawnia się luka recovery kontraktu: błędny **aktywny** duplikat nie ma prostej operacji wycofania (`resolve dismissed` też wymaga pending, `correct` wymaga treści zastępczej). To istotne przed Phase 2, lecz nie usprawiedliwia obecnych resolve i nie dowodzi, że backend powinien zgadywać, który rekord usunąć. W tym zadaniu nie projektowano ani nie wdrażano obejścia.

## 7. Duplikaty, pochodzenie i stan niepewności

Sensor-count kończy z 17 active. Pięć grup ma po trzy rekordy o identycznym tekście: A=3, cel porównania kanałów A, opis planowanego B=4, niejasna konfiguracja tabeli, tabela „dopiero sprawdzana”. To **10 pełnych nadmiarowych kopii**. Oddzielny rekord „Nie porównywałem…” częściowo powtarza już opis B; rekord procedury dodaje nowe ustalenie. Różnice `context` zawierają głównie ID wiadomości, nie nowe konfiguracje uzasadniające odrębne fakty.

Dokładna deduplikacja backendu działa zgodnie z kodem: sprawdza status, text, category i context. W 6 powstrzymuje trzy add, w 7 dwa, w 8 jeden. Zmieniony przez model context sprawia, że pozostałe kopie nie są strukturalnie identyczne. Nie jest to semantyczny filtr i nie powinno być przedstawiane jako automatyczna ochrona przed redundancją.

Kopie z tur 7–8 dostają prawidłowe technicznie `sourceMessageId` bieżącej wypowiedzi, ale opisują informacje z wcześniejszych tur. Model dodatkowo umieszcza starsze lub nietrafne ID w context. To pogarsza czytelność pochodzenia: w sensor/8 context A=3 wskazuje wiadomość 7, choć podstawowe źródło to 1. Historia nadal zawiera oryginał; nie jest to utrata źródeł przez storage. Podobny efekt daje niepotrzebne przepisywanie terminu i budżetu w late/26.

W pilotażu jest jedna okazja do utrzymania i wyjaśnienia niejednoznaczności liczbowej — sensor/3–5. Początek jest poprawny, końcowe rozstrzygnięcie nie. Dwie jawne zmiany budżetu (late/24, multi/2) i jedno doprecyzowanie zakresu (late/25) zostały wykonane poprawnie na właściwych celach. Nie ma tu sprawdzonego sukcesu rozpoznawania rzeczywistych sprzeczności problemowych: scenariusz lekkość–stabilność nie był uruchomiony, `tensions` pozostają puste we wszystkich 45 odpowiedziach. Nie wolno uznać tego ani za potwierdzenie umiejętności, ani za błąd bez okazji testowej.

## 8. Porównanie z wcześniejszym eksperymentem pamięci

Punkt odniesienia: [wcześniejsza ocena A/B/C](engine2-light-memory-live-evaluation.md). Wspólne są model i wypowiedzi late-correction. Zmieniono jednak jednocześnie architekturę, prompt, zakres zadania, kontekst i część referencji. To **porównanie jakościowe, nie kontrolowany eksperyment A/B**.

| Aspekt | Poprzedni pilotaż | Phase 1B |
|---|---|---|
| Zadanie LLM | Pamięć, odpowiedź facylitatora, sygnały i readiness w jednym wywołaniu | Sam klasyfikator, bez wypowiedzi asystenta, readiness i planu |
| Kontekst | window4 + pamięć wariantu | Pełna historia użytkownika + wszystkie niesuperseded rekordy i tensions |
| Pamięć | A snapshot; B operacje ID; C journal z korektami przez selektory | Przyrostowe items, backendowe ID, statusy, correct/resolve; nie jest to kopia dawnego C |
| Instrukcje | Mniej dokładne reguły kolumn i aktualizacji | Jawne reguły zakazów, korekt, niepewności i unclassified |
| Retencja late | A 20/20 treści, B 5/20 przy turze 20, C 16/20 | 20/20 przy 20, zachowane do końca z nową kwotą |
| Korekta late/24–25 | A zostawia dwa budżety, B nie wykonuje zmiany, C zastępuje stary, ale dubluje nowy i pomija zakres | Poprawne zastąpienie i doprecyzowanie zakresu; pozostaje osobna nieaktualna instrukcja z 23 |
| Facylitacja / Action Plan | Można było oceniać pytania i continue | Brak tych rezultatów w kontrakcie — nie podlegają ocenie jakościowej |
| Koszt 26 tur late | A 0,0593900; B 0,0465732; C 0,0396240 USD | 0,0571012 USD |
| Średnia latencja late | A 6,008; B 4,087; C 2,919 s | 1,219 s, przy krótkim wyniku i nieco innej granicy pomiaru |

Obecny przebieg pokazuje lepsze utrwalenie zakresu informacji niż dawne B/C, lecz nie pozwala przypisać przyczyny samym operacjom ID, wydzieleniu klasyfikatora albo pełnej historii. Nadal występuje ten sam rodzaj ryzyka: poprawne wyjaśnienie nie gwarantuje poprawnej aktualizacji pamięci. W Phase 1B dotyczy to reason w sensor/5; wcześniej dotyczyło wypowiedzi asystenta o budżecie.

Niższe czasy nie są dowodem lepszej facylitacji: Phase 1B generuje znacznie krótszą odpowiedź i nie prowadzi rozmowy. Nie ma podstaw do oceniania pytań lub gotowości do Action Planu na podstawie samej matrycy. W szczególności pełny inwentarz late-correction nadal nie wyjaśnia dokładnie problemu i kryterium sukcesu.

## 9. Ryzyka przed Phase 2 i rekomendacja

Najpierw należy poprawić zachowanie klasyfikatora i osobno zweryfikować przypadki ujawnione w tym runie. Nie rekomenduję jeszcze przekazania tej projekcji jako wiarygodnej pamięci działającego facylitatora. To nie jest rekomendacja powrotu do grafu LPM: dostępne dowody wskazują przede wszystkim problemy użycia prostego kontraktu i cyklu życia rekordów.

Minimalne warunki kolejnego etapu badań:

1. **Wyjaśnienie musi zmieniać aktualną treść pamięci.** Sensor/3–5: zachować A=3, zapisać planowane B=4, zakończyć niepewność bez potwierdzania „nie jest jasne” i bez resolve na active. Sprawdzić także wynik po kilku dalszych turach.
2. **Przyrost pozostaje przyrostem.** Sensor/6–8 i late/21: brak kopiowania całej pamięci, rozróżnienie potwierdzenia od nowego faktu i doprecyzowania. Zachować diagnostykę operacji; nie dodawać heurystycznego scalania backendowego.
3. **Aktualizacja nie zostawia starej instrukcji roboczej.** Late/23–25: zachować historię sprawdzania, ale nie przedstawiać jej jako nadal obowiązującego stanu. Jawnie ustalić sposób wycofywania omyłkowo aktywowanych rekordów i przejściowych instrukcji; obecne ograniczenie resolve nie rozwiązuje tego przypadku.
4. **Ograniczenia mają właściwe miejsce, a aktualne praktyki nie stają się nowymi celami.** Regresje V/6, late/14,20,22, multi/2. Nie uzależniać działania od dokładnego brzmienia fixture.
5. **Prośby poza zadaniem klasyfikatora są widoczne.** Late/26 i sensor/8 powinny być jawnie rozliczone, bez zastępowania ich niepotrzebnymi korektami. Zera w unclassified nie traktować jako kompletności.
6. **Semantyczna ocena jest niezależna od replay.** Zachować ten run jako baseline, testować poprawione zachowanie na osobnym, wersjonowanym przebiegu dopiero po odrębnej zgodzie na koszt. Nie poprawiać historycznych odpowiedzi.

Przed wdrożeniem nadal brakuje: replikacji, pełnego V-Clamp, testu zmian precyzji i rzeczywistych konfliktów wymagań, prostego problemu oraz naturalnej rozmowy z odpowiedziami na pytania. Pełna historia mogła wspomóc późną korektę; nie przetestowano ograniczenia kontekstu ani streszczania. Błędy pamięci mogą prowokować zbędne pytania, błędne traktowanie ograniczeń jako problemów i odtwarzanie już wyjaśnionych wątpliwości. To ryzyka dla Phase 2, nie zaobserwowane wyniki nieistniejącego tu facylitatora.

**Rozstrzygnięcie:** fundament przechowywania i replay jest spójny; ekstrakcja wielu faktów i jawna korekta kwoty są obiecujące. Najpierw poprawić klasyfikator oraz doprecyzować obsługę aktualności i recovery prostych rekordów. Następnie ograniczony test naturalnej facylitacji na zweryfikowanej pamięci. Nie wykazano konieczności zmiany semantycznych walidatorów backendu ani rozluźnienia admission. W niniejszym zadaniu nie wdrożono żadnej poprawki.
