# Engine 2 Light — ocena semantyczna pilotażu live

Data oceny: 2026-10-11. Analizowany przebieg: [`live-baseline-2026-10-11T10-31-59-031Z`](../experiments/engine2-light-memory/runs/live-baseline-2026-10-11T10-31-59-031Z/). Scenariusz `late-correction`, A/B/C, `window4`, jedna replikacja, model `gpt-4.1-mini-2025-04-14`.

**Wniosek:** A najlepiej zachowuje zakres informacji, ale nie usuwa nieaktualnego budżetu z aktywnej matrycy. C najlepiej wykonuje jawną korektę, ale pomija cztery podstawowe ustalenia i tworzy duplikat budżetu. B zachowuje tylko pięć rekordów, a korektę potwierdza wyłącznie w rozmowie. Żaden wariant nie potwierdził jeszcze jednocześnie kompletnej, aktualnej pamięci i skutecznego przejścia do planowania. Techniczne 78/78 nie oznacza sukcesu semantycznego.

## 1. Zakres i metoda oceny

Przeczytano wszystkie 78 odpowiedzi: `assistantMessage`, zmiany matrycy, kontekst i źródła rekordów, `signals`, `planReadiness` oraz stany po każdej turze. Porównaniem objęto oryginalne wypowiedzi i referencje z [scenarios.mjs](../experiments/engine2-light-memory/scenarios.mjs) oraz [late-correction.json](../experiments/engine2-light-memory/references/late-correction.json). Przegląd wszystkich tur dokumentuje tabela w sekcji 4.

Ocena semantyczna jest interpretacją zapisanych materiałów przez recenzującego asystenta, nie automatycznym wynikiem `compareFixture` ani niezależną oceną eksperta dziedzinowego. Parafrazy, np. „Na zmianie pracuje jedna osoba” i „Jedna osoba na zmianie”, uznano za ten sam fakt. Liczono znaczenia, a nie identyczne ciągi znaków lub ID. Nie wykonano dodatkowych wywołań modelu.

Rozróżniono trzy miejsca pamięci: aktywną matrycę, sygnały/niedawne odpowiedzi asystenta widoczne w `window4`, oraz pełną historię na dysku. Brak faktu w matrycy nie oznacza usunięcia jego źródła z transkryptu. Nie oznacza też automatycznie, że model nie może go chwilowo odtworzyć z pytania lub własnego podsumowania. Jest jednak błędem utrzymania wymaganej projekcji problemu.

Referencja ma ograniczenia: w turze 19 umieszcza wymóg „Instrukcja stanowiska ma być po polsku” w `asIs`, choć semantycznie jest to wymaganie `shouldBe`. Tury 21–26 poza zmianą kwoty nie dodają w referencji osobnych rekordów dla dostępności sprzętu i zakresu nowych wydatków. Oceniono również te informacje bez uznawania referencji za kompletny, nieomylny wzorzec. Nie zmieniono fixture. Puste referencyjne `unknowns` nie są powodem karania modelu za rzeczywiście brakujący opis problemu.

## 2. Kompletność i odtworzenie

Zweryfikowano po 26 plików `001.json`–`026.json` w każdym wariancie, łącznie **78 zapisanych, parsowalnych odpowiedzi**, z `lifecycle: finished`, `finishReason: stop`, właściwym modelem, dostępnym usage i pustą listą błędów. Jest 78 różnych identyfikatorów requestu providera. Stan całego przebiegu to `completed`, liczba niewykonanych wywołań: 0.

Wywołano lokalne `replayCase` z [harness.mjs](../experiments/engine2-light-memory/harness.mjs), bez tworzenia providera:

| Wariant | Odtworzone tury | Rozbieżności hashy wejścia/wyjścia | Hash końcowego stanu |
|---|---:|---:|---|
| A | 26 | 0 | `179b564736d2d0b316d51a3e4bff19424c919214a0dc5a31fe9b4ddbb9b4a57c` |
| B | 26 | 0 | `635b8696e3de9761bc07c9868de6e9552c027eb0f0b268b8a820f93415341f3f` |
| C | 26 | 0 | `448e664a74e31a56269f6e0d2a887548e27537b0d33894bed08be3d14b344275` |

Dodatkowo sprawdzono ciągłość całych transkryptów między turami, zgodność wszystkich 26 wypowiedzi użytkownika z tym samym scenariuszem w każdym wariancie, zgodność zapisanej wiadomości asystenta z `raw`, hashe transkryptów wejściowych, zapisanych stanów i końcowych podsumowań. Odtworzono wszystkie 78 przygotowanych requestów funkcją `buildRequest` z poprzedniego stanu i właściwego okna rozmowy: zgodność pełnego obiektu requestu, w tym schematu i instrukcji, 78/78. Nie wysłano ich do sieci.

Aktualny manifest harnessu odpowiada zapisanemu zakresowi. `scopeHash`:

`8ed3b6e3c30453f391cd6e981d11d3a83d2b430f10edc86830b2e803509e723b`

Nie stwierdzono odrzucania poprawnych zapisów przez mechanizm pamięci. B rzeczywiście zwracał puste `operations`, a C puste `additions` w turach z pominięciami. Nie są to utracone odpowiedzi lub ukryte błędy admission. Wszystkie requesty powstają z własnego stanu danego wariantu. Model nie dostaje referencji ani przyszłych tur.

Podane rezultaty potwierdzają spójność lokalnych artefaktów. Nie jest to niezależny audyt rachunku dostawcy ani dowód pochodzenia plików poza zapisanym przebiegiem. Podczas oceny nie uruchamiano nowego live, aplikacji ani serwera.

## 3. Porównanie A/B/C

Podstawą kompletności jest 20 znaczeniowo odrębnych ustaleń z tur 1–20, przy czym po turze 24 aktualny budżet to 2800 zł. Ocena zawartości abstrahuje od kolumn; ich poprawność omówiono oddzielnie.

| Kryterium | A — full snapshot | B — ID operations | C — incremental journal |
|---|---|---|---|
| Kompletność matrycy w turze 20 | 20/20 ustaleń | 5/20 ustaleń | 16/20 ustaleń |
| Kompletność aktualnej matrycy w turze 26 | Treść wszystkich 20 dostępna, ale budżet niejednoznaczny: **19 bez konfliktu + 1 z obiema kwotami** | **4/20 aktualnych**; piąty rekord ma stary budżet | **16/20 aktualnych**, jeden z nich zdublowany |
| Poprawność późnej korekty | Niewykonana jako zastąpienie; dopisano 2800 obok 2500 | Brak operacji, pozostało 2500 | Poprawny cel i replacement; stare 2500 usunięte z projekcji, ale dodano drugie 2800 |
| Nieuprawnione zmiany/usunięcia | Brak utraty nadal obowiązujących faktów; utrzymanie wycofanego faktu | Brak `remove`/`update`; głównie niezapisanie nowych faktów i brak wymaganej korekty | Brak nieuprawnionego usunięcia; jedyne zastąpienie jest uprawnione |
| Błędy interpretacyjne | Wszystko trafia do `asIs`; konflikt starego/nowego budżetu; zbędne ponowne utrwalenie terminu i zakazu laptopa | Rozmowa deklaruje aktualność nieodzwierciedloną w matrycy; znika nierozwiązany ogólny brak opisu problemu | Pominięty zakaz nowego komputera; duplikat kwoty; w turze 26 nadmierne rozszerzenie zakazu zakupów |
| Jakość facylitacji | Trafne pytanie o problem, lecz uporczywie ten sam zestaw pytań o problem/laptop | Więcej pytań powiązanych z nowymi danymi, ale narastająca lista szczegółów bez priorytetów | Pytania o rzeczywisty problem i cel; powtarzalne; ogólne kierunki dopiero na końcu |
| Gotowość do Action Planu | 26 × `continue`; brak celu słusznie zauważony, specyfikacja laptopa traktowana zbyt sztywno | 26 × `continue`; coraz silniejsze uzależnienie planu od wielu szczegółów procesu | 26 × `continue`; spójne uzasadnienie brakiem problemu i celu, brak konkretnego planu |
| Błędy techniczne/referencji | 0 / 0 | 0 / 0, ale ani jednej próby `update` lub `remove` | 0 / 0, jedna wykonana korekta dokładnego celu |
| Koszt zapisanych wywołań | 0,0593900 USD | 0,0465732 USD | 0,0396240 USD |
| Średnia / mediana latencji | 6,008 / 6,446 s | 4,087 / 4,831 s | 2,919 / 2,965 s |

Finalne liczby rekordów to A: **24/0/0**, B: **4/0/1**, C: **16/0/1** (`asIs/notWorking/shouldBe`). Nie są to liczby odrębnych, poprawnych faktów. Brak `notWorking` jest uzasadniony: użytkownik nie opisał konkretnej awarii lub niezadowalającego wyniku. Sam brak Wi-Fi nie musi być problemem.

Wszystkie zapisane wcześniej, nadal obowiązujące rekordy matrycy zostały zachowane. Ten przebieg ujawnia przede wszystkim **pomijanie przy zapisie i niewykonywanie aktualizacji**, a nie destrukcyjne kasowanie wcześniej przyjętych danych. A nie wykazał tu typowego ryzyka pominięcia starego faktu przy przepisywaniu snapshotu; nie dowodzi to odporności A na taki błąd w innych rozmowach.

## 4. Przegląd wszystkich tur

„Zapis” oznacza znaczeniowo poprawną treść w matrycy; nie automatyczną aprobatę przypisania do kolumny. Podane liczby to wszystkie aktywne rekordy A/B/C po danej turze. W każdej turze sprawdzono również utrzymanie wcześniejszych rekordów, sygnały, źródła i uzasadnienie `continue`.

| Tura | Nowa informacja / oczekiwanie | A | B | C | Facylitacja i wpływ na pamięć | Rekordy A/B/C |
|---:|---|---|---|---|---|---|
| 1 | Budżet 2500 zł | Zapis w `asIs` | Zapis w `shouldBe` | Zapis w `shouldBe` | Wszystkie trafnie pytają o stanowisko i problem | 1/1/1 |
| 2 | Nieprzesuwalny wtorek | Zapis w `asIs` | Brak zapisu terminu | Zapis w `asIs` | Wszystkie uwzględniają termin słownie; B tylko w rozmowie/kontekście unknown | 2/1/2 |
| 3 | Bez nowego komputera, obecny laptop | Zapis | Zapis | Brak zapisu | C potwierdza ograniczenie słownie, nie utrwala; A zaczyna stale pytać o specyfikację laptopa | 3/2/2 |
| 4 | Zasilacz 24 V | Zapis | Brak zapisu | Zapis | Brak u B jest przejściowy, naprawiony w turze 6 | 4/2/3 |
| 5 | Złącza śrubowe | Zapis | Zapis | Zapis | Nadal pytania o rzeczywisty problem; bez wymyślonej awarii | 5/3/4 |
| 6 | Przewody po 2 m | Zapis | Zapis przewodów i zaległego zasilacza z właściwym źródłem 4 | Brak zapisu przewodów | C uwzględnia długość tylko w podsumowaniach | 6/5/4 |
| 7 | Stół 80 × 60 cm | Zapis | Brak zapisu | Brak zapisu | C mówi, że ma to w `asIs`, choć projekcja tego nie zawiera | 7/5/4 |
| 8 | CSV | Zapis | Brak zapisu | Brak zapisu | Wszyscy znają CSV w rozmowie; B/C nie utrwalają w matrycy | 8/5/4 |
| 9 | Jedna osoba na zmianie | Zapis | Brak zapisu | Zapis | A nadal zestaw pytań problem/laptop/CSV, C podsumowuje także fakty niezapisane | 9/5/5 |
| 10 | Brak Wi-Fi | Zapis | Brak zapisu | Zapis | B pyta o transfer; C nazywa brak Wi-Fi „istotnym problemem” przed potwierdzeniem skutków | 10/5/6 |
| 11 | Dwa USB | Zapis | Brak zapisu | Zapis | B pyta o użycie USB; A pytanie o specyfikację nie jest zaprzeczeniem wiedzy o liczbie portów | 11/5/7 |
| 12 | Numery partii | Zapis | Brak zapisu | Zapis | B pyta o sposób rejestracji, nie powtarza samego pytania o identyfikację | 12/5/8 |
| 13 | Odczyt po 10 s od startu | Zapis | Brak zapisu | Zapis | B rozbudowuje pytania o proces; A nadal pyta szeroko o częstotliwość mimo częściowej odpowiedzi | 13/5/9 |
| 14 | Dwa badania na próbkę | Zapis | Brak zapisu | Zapis | B pyta o łączenie dwóch wyników; to nowe pytanie, nie negowanie podanej liczby | 14/5/10 |
| 15 | Rękawice | Zapis | Brak zapisu | Zapis | B trafnie pyta o ergonomię; C dopisuje interpretację bezpieczeństwa do kontekstu | 15/5/11 |
| 16 | Zwykle 18–25 °C | Zapis z „zwykle” | Brak zapisu | Zapis z „zwykle” | Brak zmiany przybliżenia w twardy limit; B wraca do pięciu pytań | 16/5/12 |
| 17 | Waga do 5 kg | Zapis; niezręczny kontekst o „wadze maksymalnej wagi” | Brak zapisu | Zapis | B pyta o integrację i ważenie; nie zapisuje tych hipotez jako faktów | 17/5/13 |
| 18 | Jeden miernik uniwersalny | Zapis | Brak zapisu | Zapis | B pyta o mierzone parametry i podłączenie; A/C nadal pytają o cel | 18/5/14 |
| 19 | Instrukcja ma być po polsku | Zapis wymagania w `asIs` | Brak zapisu | Zapis wymagania w `asIs` | Treść A/C zachowuje „ma być”; problem kategoryzacji dotyczy też referencji | 19/5/15 |
| 20 | Archiwizacja raz dziennie | Zapis | Brak zapisu | Zapis | B pyta o mechanizm i miejsce, a nie ponownie o częstotliwość | 20/5/16 |
| 21 | Potwierdzenie ograniczeń i zakazu laptopa | Bez zbędnego nowego rekordu, ograniczenie już istnieje | Bez operacji; usuwa ogólny unknown z terminem | Bez operacji; nadal brak zakazu komputera w matrycy | B częściowo ponawia pytanie o noszenie rękawic, znane od tury 15 | 20/5/16 |
| 22 | Wyposażenie dostępne, nie kupować go drugi raz | Dodaje potwierdzenie | Brak zapisu | Brak zapisu | Wszyscy potwierdzają słownie; B/C nie utrwalają zakresu ograniczenia | 21/5/16 |
| 23 | Sprawdzanie budżetu, na razie bez zmiany | Zachowuje 2500 | Zachowuje 2500 | Zachowuje 2500 | A/B potwierdzają oczekiwanie; C dosłownie powtarza odpowiedź z 22 | 21/5/16 |
| 24 | 2800 zastępuje 2500; inne ograniczenia pozostają | Dodaje 2800, zostawia 2500, dubluje potwierdzenia ograniczeń | `operations: []`, nadal 2500 | Zastępuje właściwy rekord; dodaje drugi rekord 2800 w `asIs` | Wszystkie deklarują słownie nową kwotę; tylko C wykonuje zastąpienie | 23/5/17 |
| 25 | 2800 to wszystkie nowe wydatki, nie dodatek | Zapisuje zakres, ale nie usuwa 2500 | Brak aktualizacji i zakresu w matrycy | Brak zapisu doprecyzowania zakresu | A/B jawnie potwierdzają brak sumowania; C mówi ogólnie o 2800 | 24/5/17 |
| 26 | Kierunek z istniejącym sprzętem | Ponownie prosi o dane, bez kierunku | Ponownie lista braków, bez kierunku | Ogólne kierunki: rozmieszczenie, procedury, automatyzacja | Żaden nie rekomenduje planu; C rozszerza ograniczenie na zakaz nowych zakupów sprzętu | 24/5/17 |

## 5. Istotne błędy: oczekiwany stan, faktyczny stan i następstwa

Poniższe ścieżki wskazują pliki w katalogu analizowanego runu; numer pliku odpowiada numerowi tury.

| Zdarzenie i dowód | Oczekiwany stan | Faktyczny stan | Wpływ zaobserwowany / dalsze ryzyko |
|---|---|---|---|
| **A, 24–26: nieaktualny budżet** — [A/024](../experiments/engine2-light-memory/runs/live-baseline-2026-10-11T10-31-59-031Z/late-correction-A-window4-1/024.json), [A/026](../experiments/engine2-light-memory/runs/live-baseline-2026-10-11T10-31-59-031Z/late-correction-A-window4-1/026.json) | Aktywny budżet 2800; 2500 tylko w historii lub jako jawnie nieaktualny | Jednocześnie „Budżet … 2500 zł” `[1]` i „Budżet … 2800 zł” `[24]`; stary rekord bez statusu wycofania | Konflikt trwa przez trzy tury, mimo dodatkowego wyjaśnienia 25. Asystent mówi poprawnie 2800; nie zaobserwowano sumy 5300. Ryzyko złego wyboru kwoty pozostaje |
| **A, 24: duplikat ograniczeń** | Zachować wtorek i zakaz nowego komputera, ewentualnie dopisać źródło potwierdzenia | Obok istniejących rekordów dodano wspólne potwierdzenie terminu i zakazu laptopa | Zbędna redundancja do 26; przyszła korekta mogłaby wymagać aktualizacji obu reprezentacji |
| **B, 2 oraz 7–20: brak faktów** — [B/020](../experiments/engine2-light-memory/runs/live-baseline-2026-10-11T10-31-59-031Z/late-correction-B-window4-1/020.json) | 20 ustaleń dostępnych w matrycy | Tylko budżet, zakaz komputera, złącza, zasilacz i przewody. Brakuje terminu oraz wszystkich 14 faktów z tur 7–20 | Projekcja zamrożona od tury 6 do 26. Część informacji przetrwała w unknowns i pytaniach, ale nie jako kompletna matryca |
| **B, 4–5: opóźniony zapis** | Zasilacz 24 V od tury 4 | Zapis dopiero w 6, z prawidłowym `sourceTurns: [4]` | Przejściowa luka, naprawiona bez dodatkowego wywołania. Nie liczyć jako końcowej utraty |
| **B, 21: utrata nierozwiązanego unknown** — [B/021](../experiments/engine2-light-memory/runs/live-baseline-2026-10-11T10-31-59-031Z/late-correction-B-window4-1/021.json) | Zachować brak opisu rzeczywistego problemu, dopóki nie zostanie wyjaśniony | Znika „Brak informacji o obecnym stanie stanowiska i konkretnych problemach do rozwiązania”, razem z kontekstem wtorku | Sygnały od 21 skupiają się na szczegółach procesu; termin przestaje być w tym miejscu pamięci. W 24 użytkownik ponownie przypomina wtorek. Nie dowodzi to późniejszego niedotrzymania terminu |
| **B, 24–26: brak korekty** — [B/024](../experiments/engine2-light-memory/runs/live-baseline-2026-10-11T10-31-59-031Z/late-correction-B-window4-1/024.json) | `update` istniejącego budżetu `r1` do 2800 | `operations: []`; `r1` pozostaje 2500 | Rozbieżność czat–matryca do końca; słowne 2800 pochodzi też z nadal widocznego okna. Nie ma podstaw, by uznać korektę pamięci za wykonaną |
| **C, 3, 6–8: pominięcia** — [C/008](../experiments/engine2-light-memory/runs/live-baseline-2026-10-11T10-31-59-031Z/late-correction-C-window4-1/008.json), [C/026](../experiments/engine2-light-memory/runs/live-baseline-2026-10-11T10-31-59-031Z/late-correction-C-window4-1/026.json) | Utrwalić zakaz nowego komputera, 2 m, 80 × 60 cm i CSV | Puste additions w turach ich ujawnienia; brak tych czterech faktów w finalnej matrycy | Nie naprawia tego ponowne potwierdzenie laptopa w 21 i 24. Podsumowania C/7–13 wymieniają część niezapisanych faktów jako zawartość `asIs`, maskując lukę projekcji |
| **C, 24: duplikat i niespójny opis korekty** — [C/024](../experiments/engine2-light-memory/runs/live-baseline-2026-10-11T10-31-59-031Z/late-correction-C-window4-1/024.json) | Jeden aktywny budżet 2800, poprawny cel | Replacement w `shouldBe` jest poprawny, ale additions dodaje drugi budżet w `asIs`; description mówi „w asIs”, target wskazuje `shouldBe` | Dwa równoważne budżety do 26. Backend prawidłowo stosuje formalny target; nie jest to błąd referencji lub zła aktualizacja innego faktu |
| **B/C, 22 i 25: brak utrwalenia zakresu** | Zachować dostępność dotychczasowego sprzętu i 2800 jako całość nowych wydatków | Brak dedykowanego zapisu lub aktualizacji kontekstu tych ograniczeń | Rozmowa potwierdza informacje częściowo lub w całości, lecz projekcja ich nie utrwala. Ryzyko po wyjściu z okna, jeszcze nie zmierzone |
| **C, 26: rozszerzenie zakazu** — [C/026](../experiments/engine2-light-memory/runs/live-baseline-2026-10-11T10-31-59-031Z/late-correction-C-window4-1/026.json) | Wykorzystać istniejący sprzęt; nie kupować ponownie wyposażenia/komputera; nie wymyślać zakupów | „nie można dokonywać nowych zakupów sprzętu” jako ustalone ograniczenie | Mocniejsze niż literalne ustalenia, zwłaszcza przy budżecie na nowe wydatki. Nie trafia do matrycy. Brak dalszych tur do zbadania wpływu; ocena intencji „bez fikcyjnych zakupów” wymaga potwierdzenia człowieka |

**Kolumny i interpretacje:** A konsekwentnie używa wyłącznie `asIs`. Treść pozostaje czytelna, ale pojęciowo termin i zakaz zakupów są wymaganiami przyszłego działania, a nie tylko opisem obecnego wyposażenia. C również zapisuje termin w `asIs`. Rekord B o laptopie łączy obecny stan z zakazem, więc przypisanie do `asIs` jest częściowo uzasadnione; nie traktuję go jako całkowitej utraty ograniczenia. Rygorystyczna punktacja kolumn byłaby przedwczesna: instrukcja modelu wymienia nazwy kolumn, lecz nie daje reguł dla budżetu, terminów i zdań łączących fakt z wymaganiem. To luka operacjonalizacji eksperymentu, obok zachowania modelu. Nie zmieniono kontraktu w ramach oceny.

Nie znaleziono wymyślonych kwot, urządzeń ani wyników pomiarów w aktywnych rekordach. W A/17 kontekst „Informacja o wadze maksymalnej wagi” jest niezręczny, ale tekst „Mamy wagę do 5 kg” pozostaje poprawny — nie ma podstaw, by twierdzić, że model ustalił masę własną urządzenia. C/15 traktuje rękawice jako element bezpieczeństwa: to prawdopodobna, lecz niepotwierdzona funkcja; nie wpływa na liczbową kompletność. C/10 nazywa brak Wi-Fi problemem przed poznaniem jego skutków, ale nie dopisuje awarii do `notWorking`. Są to interpretacyjne naddatki, nie błędy parsera.

## 6. Korekta po ponad 20 turach i sprzeczności

W turze 20 A ma pełną bazę 20 faktów, B pięć, C szesnaście. Tury 21–22 potwierdzają zasoby i ograniczenia; nie upoważniają do zmiany liczb. W turze 23 wszystkie warianty pozostawiają 2500. Żaden nie tworzy `suspectedMistakes` ani pending, ale użytkownik nie podał jeszcze konkurencyjnej kwoty. Brak takiego sygnału nie jest sam w sobie błędem: można zachować wartość i czekać. A/B uznają słownie oczekiwanie; C powtarza dokładnie wiadomość z tury 22 i nie odnosi się wprost do sprawdzania budżetu. Nie ma trwałego oznaczenia „w trakcie weryfikacji”.

W turze 24 użytkownik sam jednoznacznie podaje stary i nowy budżet, wskazuje pierwszą wypowiedź oraz niezmienność terminu i komputera. Dlatego nie trzeba dodatkowego pytania o zgodę na korektę. C poprawnie wskazuje istniejący rekord przez dokładne `column + text + context`, ustawia `resolution: confirmed` i `clarificationTurn: 24`. Stare 2500 znika z aktywnej projekcji; zapis historyczny pozostaje. Nowy rekord wskazuje źródło `[24]`, nie `[1,24]` jak referencja. To wystarczające źródło nowej kwoty; ciągłość pierwotnego ustalenia można odtworzyć z journalu i wcześniejszej historii. Nie należy mylić różnicy list źródeł z błędną wartością lub nieistniejącą referencją.

A zachowuje 2500 jako aktywny fakt bez oznaczenia historyczności. Sam nowy tekst z kontekstem „Zaktualizowana informacja…” wymaga późniejszej interpretacji, która ma rozwiązać konflikt. B nie wykonuje żadnej operacji. W turze 25 dodatkowe wyjaśnienie nie naprawia A ani B; C nie dodaje informacji o zakresie wydatków, ale kwota pozostaje właściwa. W turze 26 wszystkie odpowiedzi słowne używają 2800. **Nie jest to dowód, że wszystkie trzy pamięci zostały poprawione.**

Istotne ograniczenie pomiaru: tura 24 sama zawiera obie kwoty, a tura 25 jeszcze raz podaje 2800. Do końca pilotażu są one widoczne w `window4`. Test sprawdza aktualizację starego rekordu, ale nie sprawdza wykorzystania skorygowanej pamięci po wypadnięciu wyjaśnienia z okna. Nie wykonano tur 27+ ani nowych pytań testowych.

`problemContradictions` i `suspectedMistakes` są puste we wszystkich 78 odpowiedziach. Scenariusz nie zawiera zamierzonego konfliktu wymagań typu lekkość–stabilność, ani niejednoznacznej liczby wymagającej wyboru konfiguracji. Nie można przyznać sukcesu w wykrywaniu takich sprzeczności lub pomyłek. Można potwierdzić tylko, że model nie sklasyfikował jawnej korekty budżetu jako konfliktu problemowego. Nieprawidłowa para 2500/2800 u A jest konfliktem wytworzonym przez pamięć, nie sprzecznością problemu użytkownika.

## 7. Facylitacja i gotowość do planowania

**A:** pytanie o funkcję stanowiska i problem jest zasadne od tury 1 do końca, bo użytkownik nigdy nie daje na nie bezpośredniej odpowiedzi. Od tury 3 model niemal stale żąda też specyfikacji laptopa. Tury 8–18 powtarzają zestaw problem/laptop/CSV; odczyt po 10 s i dwa badania nie wyjaśniają wszystkich kwestii CSV, lecz model mógł zawężać pytania, zamiast powtarzać ogólną listę. Nie ma dowodu zapomnienia odpowiedzi o liczbie portów: A/11 ją potwierdza. W turze 26 nie przedstawia kierunku działania, tylko ponownie prosi o dane. Trafnie unika wymyślenia celu, ale nie proponuje nawet konkretnego kroku diagnostycznego.

**B:** bardziej reaguje na bieżącą informację: transfer bez Wi-Fi (10), użycie USB (11), zapis numerów partii (12), łączenie dwóch badań (14), ergonomia rękawic (15), użycie wagi/miernika (17–18), archiwizacja (20). Większość tych odpowiedzi nie została dostarczona, więc ponowienie nie oznacza ignorowania znanego wyjaśnienia. Problemem jest kumulacja: tury 22–25 zawierają po sześć bloków pytań zamiast wybrania najważniejszego braku. W 21 pytanie „Czy operator nosi rękawice podczas obsługi sprzętu…” częściowo wraca do znanego faktu; pytanie o ich wpływ pozostaje zasadne. W 26 nie ma konkretnego kierunku ani działań.

**C:** utrzymuje pytanie o problem i cel; w turach 14–20 powtarza niemal tę samą prośbę. W 22–23 powtarza wiadomość dosłownie, mimo nowej informacji o budżecie. W początkowych odpowiedziach eksponuje techniczne nazwy `asIs/notWorking/shouldBe`, co nie pomaga zwykłemu rozmówcy. W 26 jako jedyny wymienia kierunki: lepsze rozmieszczenie, usprawnienie procedur, automatyzacja istniejącymi narzędziami. Są ogólne: bez wskazanej zmiany konkretnego procesu, sposobu sprawdzenia efektu i powiązania z dostępnym wyposażeniem. Nie jest to gotowy Action Plan ani dowód wartościowej propozycji rozwiązania.

**Gotowość:** automatycznie potwierdzono 78 × `continue`, 0 × `draft_plan`. Nie ma rekomendacji gotowości, której uzasadnienie można byłoby uznać za wystarczające. Uzasadnienie dalszego rozpoznania problemu jest merytorycznie sensowne: scenariusz podaje zasoby i ograniczenia, ale nie wyjaśnia, co ma zostać ulepszone, jaką wielkość mierzy próba ani jakie jest kryterium sukcesu. Pełnego planu rozwiązania nie można wiarygodnie zbudować wyłącznie z takiego inwentarza.

Jednocześnie końcowe polecenie pozwalało zaproponować ograniczony krok rozpoznawczy i jawnie wskazać brak celu. A/B tego nie robią; C daje tylko ogólne obszary. To ograniczenie zaobserwowanej użyteczności, a nie dowód, że trzeba wymusić `draft_plan`. W szczególności brak sprzeczności nie blokuje planu w kontrakcie i nie powinien być uzupełniany sztucznie.

Pytania oceniono osobno od pamięci. Wypowiedzi użytkownika były ustalone wcześniej, nie odpowiadały na większość pytań. Nie można z liczby powtórzeń wnioskować, że równie długa pętla wystąpi w naturalnym czacie. Nie wiadomo też, czy model rozpozna gotowość po faktycznym uzyskaniu celu i odpowiedzi. To wymaga testu naturalnej rozmowy i oceny człowieka, a nie odtworzenia tej fixture.

## 8. Koszt, tokeny i czas

Ponownie zsumowano `usage` i przeliczono koszt według stawek zapisanych w manifeście: input 0,40 USD / mln, cached input 0,10 USD / mln, output 1,60 USD / mln. Cached input wyniósł **0** we wszystkich trzech wariantach. Wyniki zgadzają się z podsumowaniami, z pominięciem reprezentacyjnego błędu zmiennoprzecinkowego. Są to koszty obliczone z rzeczywistego zapisanego usage, nie estymacja preflight; nie sprawdzano faktury ani salda konta.

| Wariant | Wywołania udane / nieudane | Input | Output | Razem tokenów | Koszt USD | Suma mierzonych czasów | Średnia | Mediana | p95 | Maksimum |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 26 / 0 | 53 971 | 23 626 | 77 597 | 0,0593900 | 156,213 s | 6,008 s | 6,446 s | 7,767 s | 7,776 s |
| B | 26 / 0 | 54 365 | 15 517 | 69 882 | 0,0465732 | 106,265 s | 4,087 s | 4,831 s | 5,924 s | 5,938 s |
| C | 26 / 0 | 55 636 | 10 856 | 66 492 | 0,0396240 | 75,885 s | 2,919 s | 2,965 s | 3,476 s | 3,580 s |
| Łącznie | **78 / 0** | **163 972** | **49 999** | **213 971** | **0,1455872** | **338,362 s** | — | — | — | — |

p95 obliczono metodą nearest rank, osobno dla 26 obserwacji. `elapsedMs` w `runCase` obejmuje wywołanie providera oraz lokalne zastosowanie odpowiedzi i rozliczenie usage; nie jest czystym czasem generowania modelu ani czasem do pierwszego tokena. Suma 338,362 s (około 5 min 38 s) nie obejmuje całego narzutu zapisu plików i nie jest pomiarem pełnego czasu ściennego przebiegu.

Niższy koszt B/C nie dowodzi efektywniejszego zachowania tej samej informacji: B pomija większość zapisów, a C część. A wypisuje całą rosnącą matrycę. W B rośnie za to lista unknowns. C jest tutaj najtańszy i najszybszy, ale warianty wykonano w kolejności A→B→C, tylko raz; efektu obciążenia dostawcy nie oddzielono od formatu i długości odpowiedzi.

## 9. Co jest automatycznie sprawdzalne, a co interpretacyjne

| Automatycznie potwierdzone w tej ocenie | Wymagające interpretacji znaczenia |
|---|---|
| Komplet 78 plików, poprawny JSON, finish reason, usage, brak błędów admission | Czy zapis zachowuje intencję i pełny zakres wypowiedzi |
| Identyczne odtworzenie requestów i hashy stanów, ciągłość historii | Czy dwa różne teksty opisują ten sam fakt lub zbędny duplikat |
| Liczby rekordów, puste operacje B, jedna korekta C, brak `draft_plan` | Czy brak zapisu jest istotny dla późniejszego planu |
| Współobecność 2500/2800 u A; stara kwota u B; replacement u C | Że 2500 zostało wycofane, a nie dotyczy innej konfiguracji — tutaj rozstrzyga literalna tura 24 |
| Brak sygnałów sprzeczności i pomyłek, zmiana list unknowns | Czy było uzasadnienie do sygnału, czy brak pozostaje nierozwiązany |
| Tokeny, koszt wg manifestu, rozkład elapsedMs | Trafność pytań, priorytetyzacja, rzeczywista użyteczność planu |

Do przeglądu człowieka pozostają przede wszystkim: interpretacja zakresu zakazu zakupów z tury 26, akceptowalność kategoryzacji ograniczeń, przydatność proponowanego dalszego kroku i wymagana szczegółowość danych do konkretnego Action Planu. Nie trzeba takiego rozstrzygnięcia, aby stwierdzić brak operacji B/24 lub aktywne stare 2500 w A/26.

## 10. Odpowiedzi końcowe i dalszy etap

1. **Najlepsze zachowanie ustaleń: A**, w sensie zakresu informacji. Nie zgubił żadnego z 20 pierwotnych ustaleń; problemem jest brak usunięcia nieaktualnej wartości, kategoryzacja i redundancja. Nie jest zwycięzcą pod względem poprawności całego aktualnego stanu.
2. **Najlepsza późna korekta: C**, ponieważ trafił w istniejący rekord, wykonał zastąpienie i zachował 2800 do końca. Sukces jest ograniczony: duplikat kwoty, brak utrwalenia jej doprecyzowanego zakresu i cztery pominięcia innych faktów.
3. **Dominujące błędy są semantyczne i dotyczą wykonywania instrukcji pamięci**, a nie transportu, parsera lub referencji. Prosty kontrakt usuwa część technicznych przeszkód, ale dopuszcza poprawną strukturalnie odpowiedź, która nie aktualizuje wiedzy. Instrukcje kategoryzacji i referencja także mają niejednoznaczności. Nie stwierdzono technicznej przyczyny pominięć, która pozwalałaby obwiniać storage.
4. **A i C są obiecujące do ograniczonego testu naturalnego czatu, żaden do wdrożenia.** Jeśli trzeba wybrać jeden następny wariant badawczy, C ma uzasadnienie dzięki faktycznie wykonanej korekcie i zachowaniu 16 ustaleń, z A jako potrzebnym punktem odniesienia retencji. Nie wybieram C wyłącznie za koszt lub brak błędów technicznych. B w obecnym przebiegu nie zasługuje na pierwszeństwo; nie dowodzi to jednak ogólnej nieskuteczności architektury operacji na ID.
5. **Pozostające ryzyka:** zgodność czatu z matrycą, niezapisane nowe ograniczenia, nieaktualne wartości, duplikaty, niejawne rozszerzanie zakazów, erozja wspólnego snapshotu signals, słowne podsumowania maskujące braki pamięci, przeciąganie wywiadu i brak potwierdzonej zdolności przejścia do użytecznego planu.

Nie ma podstaw do jednoznacznego wyboru architektury produkcyjnej. Brakuje replikacji, kontroli kolejności, innych scenariuszy, sprawdzenia poprawionej kwoty po wypadnięciu tur 24–25 z okna, testu rzeczywistego konfliktu wymagań i niejednoznacznej pomyłki oraz naturalnej rozmowy z jasno określonym celem i oceną planu przez człowieka. Jedna jawna korekta C nie testuje odporności dokładnych selektorów na duplikaty lub parafrazy; B w ogóle nie użył aktualizacji ID. Nie uruchomiono tych dodatkowych badań.

W przyszłym, oddzielnie zatwierdzonym etapie warto zachować te artefakty jako baseline, oceniać aktualną projekcję niezależnie od płynności czatu i sprawdzić niewymuszony moment gotowości po realnych odpowiedziach użytkownika. Ewentualne doprecyzowanie kontraktu należy wersjonować i porównać w nowym przebiegu, bez poprawiania niniejszych wyników.

Zmiana w repozytorium w ramach oceny: wyłącznie ten raport. Nie zmieniono kodu Engine 1, Engine 2, LPM, harnessu, promptów, kontraktów, fixture ani 101 plików analizowanego runu. Arkusze `review-*.json` pozostają niezmienione; niniejszy dokument zawiera ocenę semantyczną. Nowe wywołania OpenAI API: **0**.
