# Engine 2 Light — audyt perspektyw i gotowości

Data: 2026-10-13. Status: audyt oraz implementacja uzgodnionego kontraktu v3. Użytkownik zaakceptował trzy decyzje opisane poniżej. Modele i historyczne dane pozostają bez zmian; nie wykonano API.

## Wniosek

Brakuje trwałego modelu perspektyw, decyzji użytkownika i licznika rund. Gotowość do eksperymentu diagnostycznego jest już dopuszczona w instrukcji Mini, ale `auto-second` pokazuje niewystarczające wykonanie tej instrukcji przez model. Backend nie blokował `ready`: model konsekwentnie zapisywał `needs_exploration`.

Najmniejsza spójna zmiana to wersjonowane rozszerzenie istniejącego facylitatora i stanu `phase2b`, z techniczną obsługą decyzji użytkownika w obecnym `ChatEngine` i lokalnym czacie. Nie jest potrzebny nowy klasyfikator, graf semantyczny, dodatkowy model ani backendowa ocena podobieństwa.

## Potwierdzone zależności

| Obszar | Kod i odpowiedzialność | Znaczenie dla zmiany |
|---|---|---|
| Pamięć | `src/engine2-light/service.mjs`: `appendMessage`, `analyzeMessage`; istniejący storage sesji | Zachować klasyfikację faktów i korekty. Nie dopisywać decyzji UI jako nieprzeanalizowanej wiadomości użytkownika: kolejne `analyzeMessage` może zwrócić `EARLIER_MESSAGE_PENDING`. |
| Pipeline | `experiments/engine2-light-phase2b/engine.mjs`: `ChatEngine.create`, `submit`, `process`, `commitFacilitator`, `initialize` | Wspólna implementacja zapisu, idempotencji, wywołań, admission i recovery. Brak perspektyw i tur kontrolnych. |
| Mini | `experiments/engine2-light-phase2b/facilitator.mjs`: `facilitatorInstructions`, `buildFacilitatorRequest` | Prompt v2, pełna historia, matryca, problemy i diagnostyka. Brak semantycznej identyfikacji perspektyw. |
| Kontrakt | `experiments/engine2-light-phase2b/problems.mjs`: `facilitatorSchema`, `admitProblems` | Zamknięty JSON: `reply`, `changes`, `question`. Nowe pole wymaga nowej wersji; obecny admission odrzuca dodatkowe pola. |
| Gotowość | Ten sam plik: `readiness` | Co najmniej jeden niewycofany problem `ready`; brak zależności od liczby tur i perspektyw. Zachować tę niezależność. |
| Transport | `experiments/engine2-light-phase2b/transport.mjs`: `bodyFor`, `CallLedger.reserve`, `paidCall` | Kontrola dokładnej wersji, promptu i schematu; trwała rezerwacja kosztu przed wywołaniem. Rozszerzyć wersjonowanie, nie wyłączać walidacji. |
| HTTP/UI | `experiments/engine2-light-phase2b/server.mjs`: `createServer`; `public/app.js`, `index.html`, `style.css` | Lokalny czat, domyślnie port 5189. POST obsługuje tylko `key,text`; brak przycisków wyboru perspektywy. UI ma responsywny układ i diagnostykę. Generator Action Planu nie jest zaimplementowany. |
| Eksperyment | `experiments/engine2-light-natural-e2e/pilot.mjs`: `PilotEngine`; autonomiczny runner | Korzystają z `ChatEngine`. Natural E2E ma Luna/Mini; domyślna konfiguracja lokalnego Phase 2B jest odrębna. Nie zmieniać modeli przy wdrożeniu funkcji. |
| Zgody | Preflight Phase 2B, Natural E2E i runnera | Haszowane są źródła i kontrakty. Nowe zachowanie wymaga nowego preflightu i zgody LIVE; poprzednia zgoda nie obejmuje zmiany. |

Perspektywy w `src/App.tsx` należą do istniejącego produktu i mapowania kolumn. Nie odpowiadają semantycznym perspektywom Light. Nie należy ich przenosić ani zmieniać. Produkcyjny LPM i legacy Engine 2 pozostają poza zakresem.

## Dowody z auto-second

Źródło: `experiments/engine2-light-autonomous-runner/data/auto-second/`: `summary.json`, `report.json`, `stop.json`, zapis sesji i migawki `turns/*`.

- 9 tur, 18 udanych wywołań, zero błędów admission i nierozliczonych wywołań.
- Koszt zapisany w ledgerze: 0,10288139 USD. Input: 109998; output: 19410, w tym raportowane reasoning: 13325. Nie doliczać reasoning ponownie do output.
- Średnia latencja wywołania: 7779,11 ms; mediana: 6562,5 ms; p95: 15839 ms.
- Zakończenie: `TESTER_FACT_QUEUE_EXHAUSTED`, nie `ready`, timeout ani błąd backendu.
- Otwarcie, siedem wiadomości z kolejki faktów i jedna odpowiedź o braku dalszych danych. Kolejka podawała informacje także bez jawnego pytania Mini; nie wolno uznać tego postępu za wyłącznie efekt pytań facylitatora.
- We wszystkich dziewięciu migawkach `conversationReady=false`.

Poniższe grupowanie jest oceną audytową znaczenia rozmowy, a nie wynikiem nowego klasyfikatora perspektyw.

| Tura | Nowa informacja / odpowiedź | Zachowanie Mini i interpretacja perspektywy |
|---|---|---|
| 1 | Układ V-Clamp, trzy czujniki, niski odczyt naprzeciw śruby; cel odwzorowania docisku uszczelki | Proponuje obrót / zamianę czujników. Dominująca perspektywa: wiarygodność stanowiska i przypisanie asymetrii geometrii lub czujnikowi. |
| 2 | Cała siła przechodzi przez czujniki | Wraca do czujnika względem pozycji obwodowej; kontynuacja tej samej perspektywy. |
| 3 | Próby Fuji i podatnej uszczelki nie dały jednoznacznych wyników | Ponownie obrót / zamiana czujników. Informacja o uszczelce nie prowadzi do rozwinięcia odrębnego celu analizy. |
| 4 | Papier Fuji odczytywany skanerem, jednorazowy | Przyjmuje wyjaśnienie, wraca do tego samego rozróżnienia. |
| 5 | Nowa uszczelka na każdą próbę | Ponownie sugeruje rozdzielenie wpływu czujnika i pozycji. |
| 6 | Obrót o 120°/240°: minimum pozostaje względem aktualnego położenia śruby | Pyta o zamianę czujników między sektorami. Nadal ta sama perspektywa, choć dane zawężają hipotezy. |
| 7 | Brak dodatkowych danych | Zapowiada „jeden test rozdzielający te dwie hipotezy”, bez konkretnego protokołu. `changes=[]`; problem pozostaje `needs_exploration`. |
| 8 | Powyżej około 120 mm brak zera, około 90 mm zero | Zmiana analizowanego parametru geometrii, nie automatycznie nowa perspektywa. |
| 9 | Czujniki już maksymalnie odsunięte; nie znaleziono mniejszych | Kontynuuje analizę ograniczeń geometrii. Brak przejścia do wykonalnego planu weryfikacji. |

W `missing` model wielokrotnie wymagał wyniku próby referencyjnej. Wynik może być potrzebny do ustalenia przyczyny, ale nie musi być warunkiem przygotowania samej próby. Jest to błąd rozumowania o gotowości, nie wykazane veto backendu. Ocena wykonalności konkretnej próby nadal wymaga uwzględnienia dostępności stanowiska i ograniczeń; samo hasło „wykonaj eksperyment” nie wystarcza.

## Proponowany minimalny kontrakt

Poniższa propozycja została zaakceptowana; szczegóły finalnej implementacji i różnice nazw pól opisano w dodatku wdrożeniowym.

1. Dodać do sesji `phase2b.perspectives`: wersję, perspektywy z backendowymi UUID, ich nazwą i celem analizy, `activeId`, rundę, identyfikatory policzonych odpowiedzi, oczekującą propozycję oraz historię decyzji użytkownika. Nie dublować faktów z matrycy.
2. Nowa wersja odpowiedzi istniejącego Mini opisuje semantyczną relację do aktywnej perspektywy: kontynuacja, pogłębienie aspektu lub propozycja innej perspektywy. Model podaje cel i uzasadnienie różnicy, a istniejące UUID kopiuje z kontekstu. Backend nadaje UUID nowym pozycjom. Nazwa nie jest tożsamością perspektywy.
3. Backend sprawdza wyłącznie kształt, referencje, idempotencję i dopuszczalność przejścia. Nie ocenia podobieństwa nazw, nie scala tematów i nie tworzy alternatyw. Inny UUID sam w sobie nie jest dowodem semantycznej odrębności.
4. Model otrzymuje aktualną perspektywę, licznik, wcześniejsze propozycje i decyzje. Nie może wybrać innej aktywnej perspektywy za użytkownika. Samo wykrycie nowego tematu w wiadomości nie jest zgodą na przełączenie.
5. Licznik dotyczy wiadomości będących odpowiedziami użytkownika w rundzie, nie pytań Mini. Kontynuacja i pogłębienie tej samej perspektywy nie resetują rundy. Ponowny zapis/commit tej samej wiadomości nie zwiększa licznika. Błąd metadanych perspektywy nie może udawać udanego przypisania odpowiedzi ani usuwać poprawnie zapisanej rozmowy.
6. Po osiągnięciu uzgodnionego progu i uzyskaniu semantycznej alternatywy UI pokazuje jedną parę przycisków w czacie. Brak alternatywy jest widoczny w diagnostyce; backend nie wymyśla zastępczego tematu. Nie ma stale rozwiniętej mapy.
7. Kliknięcie jest idempotentną, trwałą decyzją powiązaną z konkretną propozycją. Nieaktualna propozycja, podwójny klik i równoległe wysyłanie tekstu nie mogą powodować dwóch przejść ani dwóch analiz. Wybór kontynuacji rozpoczyna nową rundę tej samej perspektywy; odrzucona alternatywa pozostaje w kontekście Mini.
8. `ready` pozostaje w istniejących operacjach problemów i niezależnym `readiness()`. Wzmocnić instrukcję: rozróżniaj niewiadomą blokującą wykonanie od niewiadomej będącej wynikiem zaplanowanego eksperymentu. Przy `ready` uzasadnienie powinno wskazywać konkretne działanie, dostępne warunki, obserwację i znaczenie możliwych wyników. Nie dodawać backendowego progu ani semantycznego veta.
9. Zachować v2 do historycznych sesji i replay; nowa wersja dla jawnie wybranych nowych sesji. Nie podmieniać globalnie eksportów używanych przez dawne eksperymenty. Rozszerzyć kontrolę transportu o rozpoznawaną nową wersję, zachowując kontrolę promptu i schematu.

Przykład różnicy semantycznej do oceny, nie stała taksonomia: „czy geometria i sztywność toru pomiarowego powodują minimum odczytu” kontra „jak zweryfikować, że zmierzony rozkład odpowiada dociskowi rzeczywistej podatnej uszczelki”. Obrót śruby, średnica stanowiska i położenie czujników mogą pozostać aspektami pierwszej perspektywy.

## Decyzje przedstawione użytkownikowi przed implementacją

Użytkownik zaakceptował wszystkie trzy rekomendacje oraz wykluczył wywołanie Luny po kliknięciu:

1. Czy zakresem jest lokalny czat Phase 2B oraz wspólna ścieżka Natural E2E (rekomendacja), czy na razie sama logika offline? Nazwa „LPM” nie wskazuje jednoznacznie interfejsu; produkcyjny LPM jest innym silnikiem.
2. Czy kliknięcie ma natychmiast uruchamiać odpowiedź Mini (rekomendacja), czy tylko zapisywać wybór do następnej wiadomości? To określa liczbę wywołań, zachowanie historii i recovery. Decyzja UI nie jest odpowiedzią merytoryczną liczoną do rundy.
3. Czy proponować po trzech odpowiedziach (rekomendacja), czy po dwóch? Rekomendacja wyłącza opis otwierający i kliknięcia; kontynuacja rozpoczyna nową rundę, a odrzucona alternatywa nie wraca bez nowego semantycznego uzasadnienia.

Przy natychmiastowej odpowiedzi trzeba jawnie rozstrzygnąć techniczną ścieżkę tury kontrolnej. Nie wolno wstawić nieprzeanalizowanej wiadomości `user` i ominąć klasyfikatora, ponieważ naruszy to kolejność `LightMemoryService`. Proponowana decyzja UI powinna być zdarzeniem sterującym sesji, nie źródłem faktów problemu; nowa ścieżka musi zachować obecny ledger i recovery. Szczegółowy kontrakt zależy od odpowiedzi na punkt 2.

Autonomiczny tester nie jest użytkownikiem podejmującym dowolne decyzje UX. Kolejny eksperyment musi jawnie określać decyzje testowe dotyczące przycisków; nie należy automatycznie wybierać „Zbadaj” i przedstawiać tego jako naturalnej decyzji człowieka. W tej pracy nie przygotowuje się ani nie uruchamia LIVE.

## Regresje do implementacji po uzgodnieniu

| Test | Co może wykazać offline |
|---|---|
| Historia auto-second 1–9, etykiety audytowe celu i aspektów | Spójność danych i oczekiwań; samo odtworzenie nie potwierdza rozpoznawania przez nowy model. |
| Kontynuacja i pogłębienie, jedna wiadomość / wiele zdań, retry i reload | Poprawne liczenie odpowiedzi i trwałość identyfikatorów. |
| Nowa propozycja bez wyboru | Brak samoczynnego przełączenia. |
| Oba przyciski, ponowny klik, nieaktualna propozycja, równoległy tekst | Poprawne przejście, idempotencja i brak podwójnego wywołania. |
| Kontynuacja i odrzucona alternatywa | Nowa runda; przekazanie decyzji Mini i brak automatycznego ponownego pokazywania tej samej propozycji. |
| Różne nazwy tego samego celu i odmienny cel przy wspólnym słownictwie | Fixture sprawdza kontrakt i kontekst. Jakość rozpoznawania semantycznego wymaga późniejszej oceny prawdziwych odpowiedzi modelu. |
| Tura 7: brak dodatkowych danych i odpowiedź z wykonalną próbą | Przyjęcie `ready` bez znajomości przyczyny, niezależnie od licznika. Kontrolowana odpowiedź nie dowodzi, że Mini ją wygeneruje. |
| Nieznany UUID / niepełna odpowiedź / restart po zapisanym raw | Zachowanie referencji, niezależność poprawnego tekstu i gotowości od odrzuconych metadanych, recovery bez ponownego API. |
| Stare kontrakty i replay | Brak regresji historycznej ścieżki v2 i pozostałych eksperymentów. |
| UI w wąskim i szerokim widoku | Dwa czytelne przyciski przy propozycji, zachowany czat, brak mapy; wynik E2E dopiero po faktycznym uruchomieniu przeglądarki. |

## Weryfikacja wykonana teraz

Offline replay: `node experiments/engine2-light-autonomous-runner/cli.mjs replay --run experiments/engine2-light-autonomous-runner/data/auto-second`.

Wynik: `replayed=9`, `turns=9`, `calls=18`, `testerVerified=9`, `complete=true`, `incomplete=[]`, `unsettled=[]`. Nie zmieniano historycznych artefaktów.

Testy istniejącego kodu uruchomione jako punkt odniesienia:

```sh
node --test experiments/engine2-light-phase2b/*.test.mjs experiments/engine2-light-natural-e2e/*.test.mjs experiments/engine2-light-autonomous-runner/*.test.mjs
```

Wynik: **61/61 PASS**, 0 fail, 0 skipped, około 73,7 s. Obejmuje istniejące testy pipeline’u, transportu z kontrolowanym providerem, limitów, recovery i rzeczywistego procesu CLI w PTY DEMO. Był to wynik sprzed implementacji; nowe regresje opisano poniżej. Nie uruchomiono przeglądarki ani LIVE.

## Gotowość

Audyt zakończył się uzgodnieniem decyzji, po którym wykonano opisaną niżej implementację. Gotowość po wdrożeniu opisano w dodatku; testy offline nie potwierdzają poprawy jakości facylitacji Mini.


## Implementacja po akceptacji

### Stan i semantyczna decyzja

Nowe sesje uruchamiane z `facilitatorContract: "v3"` mają `phase2b.perspectives` w wersji `light-perspectives-1`. Zawiera `items` z UUID, nazwą i celem, `activeId`, `round.number`, `round.answerIds`, `countedMessageIds`, pojedynczą `offer`, `decisions` i idempotentne `admissions` z raw i błędami. Wersja kontraktu jest zapisana w sesji; brak nowego pola oznacza dotychczasowe v2. Nie migrujemy istniejących katalogów ani sesji.

Mini w istniejącym wywołaniu zwraca dodatkowe `perspective`:

```json
{
  "relation": "deepen",
  "activeId": "UUID skopiowany z aktywnej perspektywy",
  "name": null,
  "purpose": null,
  "rationale": "Nowy parametr nadal służy ustaleniu wiarygodności stanowiska.",
  "alternative": {
    "existingId": null,
    "name": "Odwzorowanie docisku uszczelki",
    "purpose": "Sprawdzić zgodność pomiaru z dociskiem w docelowym zastosowaniu.",
    "contrast": "Badamy zgodność z podatną uszczelką, a nie przyczynę minimum w sztywnym stanowisku.",
    "evidenceMessageIds": ["dokładny UUID wiadomości użytkownika"],
    "renewedReason": null
  }
}
```

Przykład ilustruje kształt; napisów zastępujących UUID nie wolno wysłać jako rzeczywistych referencji. Dla pierwszego celu `initialize` używa `activeId:null`, `name` i `purpose`. Później `continue` i `deepen` zaliczają jedną nową odpowiedź do rundy. `different` sygnalizuje odmienny cel wiadomości, ale nie przełącza sesji ani nie zalicza jej do aktywnej perspektywy. Opis otwierający i decyzje UI nie zwiększają licznika.

Oferta jest przyjmowana po co najmniej trzech zaliczonych odpowiedziach, tylko jeśli Mini dostarczył uzasadnioną alternatywę i technicznie prawidłowe źródła. Backend nie ocenia semantycznej odrębności. Zapisuje jedną ofertę i nie odtwarza jej co turę. `alternative:null` nie uruchamia żadnej propozycji zastępczej. Znany odrzucony UUID wymaga uzasadnienia ponowienia oraz źródła nowszego od decyzji; sens tych nowych przesłanek nadal ocenia Mini. Nie ma filtra podobieństwa wykrywającego próbę obejścia przez nowy UUID — to jawna granica tej implementacji i kryterium następnego LIVE.

### Kliknięcie, kolejność i recovery

`POST /api/sessions/:id/perspective-choices` przyjmuje wyłącznie `key`, `offerId`, `choice: continue|explore`. `ChatEngine.choosePerspective` w jednej transakcji weryfikuje aktualność oferty, zapisuje decyzję, rozpoczyna nową rundę i zajmuje turę `kind: perspective_choice`. Wybór `explore` zmienia `activeId`; `continue` zachowuje go.

Tura sterująca zachowuje granicę ostatniej prawdziwej wiadomości użytkownika dla referencji, ale **nie dopisuje wiadomości user i nie tworzy klasyfikacji**. Ma `classifierStatus: skipped_control`, uruchamia tylko facylitatora i dopisuje jego odpowiedź. Następna prawdziwa wiadomość przechodzi zwykłą klasyfikację Luny; nie powstaje `EARLIER_MESSAGE_PENDING`. Zdarzenia są widoczne w czacie i diagnostyce, a do modelu trafiają w odrębnym polu `control` i historii decyzji.

Wszystkie wywołania korzystają z dotychczasowego `paidCall`, ledger, rezerwacji i limitów. Tura sterująca zajmuje jedną turę technicznego limitu eksperymentu i jedno wywołanie; nie jest odpowiedzią liczoną do rundy perspektywy. Duplikat klucza zwraca poprzedni stan; zmieniony payload daje konflikt. Równoległe żądanie jest odrzucane, nie kolejkowane do kolejnego płatnego wywołania. Limit tur sprawdzany jest również wewnątrz transakcji.

Restart nie wznawia API. Zapisany raw facylitatora może zostać przyjęty i dopisany idempotentnie. Jeśli przerwano przed rezerwacją lub uzyskaniem odpowiedzi, tura jest `interrupted`; decyzja użytkownika pozostaje zapisana, Luna nie jest uruchamiana. Błąd wywołania Mini nie cofa decyzji użytkownika ani matrycy. Natural E2E zachowuje dotychczasową zasadę zatrzymania po awarii/admission; czat pokazuje błąd oraz zapisany stan.

### Gotowość

Nie zmieniono `readiness()` ani operacji problemów. Prompt v3 wyraźnie odróżnia nieznaną przyczynę od niemożności zaplanowania działania; wynik diagnostyki nie jest wymagany przed gotowością do jej zaplanowania. `rationale` powinno opisywać działanie, warunki, obserwację i znaczenie wyniku. Backend nie dopisuje eksperymentu, nie ustawia `ready` za model i nie blokuje `ready` z powodu licznika. Pełny generator Action Planu nadal nie jest częścią prototypu.

### Koszt kontekstu i kompatybilność

Prompt systemowy rośnie z 3736 do 7113 bajtów UTF-8; sam schema JSON z 1695 do 2604 bajtów. To rozmiary bajtowe, nie pomiar tokenów. Kontekst perspektyw przekazuje cele, rundę, ofertę i decyzje oraz cztery ostatnie diagnozy, bez ponownego wysyłania raw wszystkich admission. Limity requestu, output, czasu i kosztu pozostają niezmienione; większy request może wcześniej osiągnąć istniejący limit.

Włączenie jest jawne: Phase 2B `LIGHT_FACILITATOR_CONTRACT=v3`, Natural E2E `--perspectives` lub `openPilot({contract:"v3", ...})`. Domyślny v2 pozostaje dla dotychczasowych uruchomień i sesji. Nowe dane v3 muszą mieć osobny katalog. Natural E2E zachowuje Luna/Mini; lokalny serwer Phase 2B zachowuje swą wcześniejszą konfigurację modeli. Funkcja nie zmienia modeli żadnego z tych launcherów.

`bodyFor` wiąże dokładny prompt i schema z wersją konfiguracji. Preflight uwzględnia nowy moduł i wersję. Dawna zgoda nie autoryzuje v3. Nie utworzono żadnej nowej zatwierdzonej zgody.

Historyczne manifesty wiążą się z hashami dawnych źródeł. Aby nie przepisywać historii i nie wyłączać kontroli, dodano zamkniętą listę dokładnych hashy zastanych manifestów **wyłącznie dla offline replay**. Zmodyfikowany manifest nie przechodzi tej ścieżki. Nadal porównywane są requesty, raw, operacje, projekcje, usage i koszty. Weryfikacja uruchomienia LIVE i approval nie korzysta z tej listy; nadal wymaga bieżącego preflightu. Kompatybilność historycznego pipeline’u v2 nie oznacza automatycznej zgodności innych, dawnych wersji polityki autonomicznego testera.

### Zmienione pliki

W `experiments/engine2-light-phase2b/`:

- `perspectives.mjs` — nowy zamknięty schema, pamięć, admission i decyzje.
- `facilitator.mjs`, `problems.mjs`, `transport.mjs` — wersjonowany v3, kontekst i kontrola transportu; zachowany v2.
- `engine.mjs`, `config.mjs`, `server.mjs` — tury sterujące, recovery, opt-in, preflight i endpoint.
- `public/app.js`, `public/style.css` — para przycisków w czacie, zdarzenia sterujące, idempotentny zapis i widok mobilny.
- `fixtures/auto-second-perspectives.json`, `perspectives.test.mjs` — historyczne wypowiedzi, jawne etykiety audytowe oraz regresje.
- `browser/chat.spec.ts`, `playwright.config.ts`, `README.md` — scenariusz przeglądarkowy v3 i instrukcje.

W `experiments/engine2-light-natural-e2e/`:

- `config.mjs`, `cli.mjs`, `pilot.mjs` — wybór v3, osobny zakres danych/zgody, komendy decyzji i zapis migawki tury bez Luny.
- `replay.mjs`, `replay-compatibility.mjs` — odtwarzanie tur sterujących i ograniczona zgodność z zastanymi manifestami.
- `README.md` — obsługa v3.

Ponadto `experiments/engine2-light-autonomous-runner/replay.mjs` rozpoznaje dokładne archiwalne manifesty do replay oraz niniejszy raport. Kod testera, modele, klasyfikator Light, Engine 1, produkcyjny Engine 2, LPM, routing, SEO i płatności nie zostały zmienione.

### Uruchomienie offline i ograniczenia

DEMO lokalnego czatu, bez API, na odrębnych danych:

```sh
LIGHT_FACILITATOR_CONTRACT=v3 LIGHT_DATA_NAME=demo-perspectives node experiments/engine2-light-phase2b/server.mjs --mock
```

Adres: `http://127.0.0.1:5189/`. DEMO korzysta z jawnych fixture, nie rozpoznaje semantyki.

Natural E2E DEMO: `node experiments/engine2-light-natural-e2e/cli.mjs demo --perspectives`. W CLI `/continue` i `/explore` odpowiadają obu przyciskom. Preflight przyszłego LIVE bez API: `node experiments/engine2-light-natural-e2e/cli.mjs preflight --perspectives`. Tworzy nowy `prepared-perspectives/` z `approved:false` dla `data/live-perspectives/`; nie nadpisuje istniejącego katalogu przygotowania. Koszt wymaga osobnej autoryzacji.

Test przeglądarkowy do wykonania poza sandboxem na macOS:

```sh
npx playwright test --config experiments/engine2-light-phase2b/playwright.config.ts
```

Uruchamia tylko tymczasowy serwer Node DEMO, bez Vite, danych LIVE i API. W tym środowisku serwer nie mógł otworzyć portu (`EPERM`); przeglądarka nie wykonała testu. To **nie jest E2E PASS**.

Nowe testy kontrolowanych odpowiedzi potwierdzają przejścia, źródła, liczniki, przyjęcie diagnostycznego `ready` i przekazanie instrukcji. Nie dowodzą, że Mini semantycznie rozróżni perspektywy, uniknie przeformułowanych propozycji albo wygeneruje dobry eksperyment. Te trzy kwestie pozostają kryteriami przyszłego kontrolowanego LIVE. Automatyczny tester nie otrzymał nowej polityki wyboru przycisków; najpierw rekomendowany jest ręcznie sterowany czat v3 z zapisanymi decyzjami.


### Końcowe wyniki weryfikacji

- **18 nowych regresji perspektyw: PASS**. Obejmują licznik na dziewięciu historycznych wypowiedziach, oba wybory, restart przed rezerwacją i po zapisaniu raw, powtórzenie klucza, równoległy tekst/kliknięcie, UUID i źródła, ograniczenia tur/wywołań, kontrolę wersji transportu, HTTP, brak sztucznej alternatywy oraz przyjęcie konkretnej próby diagnostycznej po historycznej turze 7.
- Pełny końcowy przebieg obejmował **79 testów: 78 PASS, 1 FAIL**. Jedyny błąd dotyczył istniejącego testu procesu autonomicznego CLI (`spawnSync`, limit 20 s): proces zwrócił `status:null`, zamiast zakończenia `0`. Ponowne uruchomienie wyłącznie tego testu, bez zmiany kodu i timeoutu, zakończyło się **PASS w 3,44 s** (pozostałe 19 testów pliku pominięto przez filtr nazwy). Nie ustalono jednoznacznie zewnętrznej przyczyny przerwania procesu w przebiegu zbiorczym. Łącznie każdy z 79 testów uzyskał PASS, ale nie przedstawiamy przebiegu zbiorczego jako 79/79.
- Wcześniejsze 61 testów, przed dodaniem ostatnich regresji, przeszło jako **61/61 PASS**. W pośrednim przebiegu zmiana haszowanego transportu podczas trwania testów spowodowała rozjazd preflightu i brak dalszego artefaktu testera; po zamrożeniu kodu oba przypadki przeszły. Kontroli scopeHash nie osłabiano.
- Natural E2E v3: offline replay kontrolowanego scenariusza **9 tur / 16 wywołań**, `complete:true`. Dwie tury sterujące nie uruchamiają klasyfikatora. Kontrolowany provider nie wykonuje API.
- Historyczny `auto-second`: pełny replay pipeline’u i decyzji testera **9/9 tur, 18 wywołań, complete:true**, bez naprawiania danych.
- Historyczny `auto-first`: sam pipeline v2 **2/2 tury, 4 wywołania, complete:true**. Osobne odtworzenie polityki testera nie przechodzi: historyczny format decyzji nie ma obecnego `facilitatorObservation`. To różnica wcześniejszych wersji testera, nie błąd parsowania/admission v2. Nie dopisywano tego pola do historii i nie uznawano całego runner replay za zaliczony.
- Test Playwright został przygotowany i podjęto próbę uruchomienia. Lokalny serwer Node nie wystartował przez `EPERM`; brak faktycznego przebiegu Chromium. Testy obsługi HTTP bez otwierania portu przeszły, lecz nie zastępują sprawdzenia UI w przeglądarce.

**Ocena gotowości:** ścieżka v3 jest przygotowana do osobno autoryzowanego, kontrolowanego sprawdzenia semantyki przez Natural E2E CLI. Przed rozmową w UI należy zaliczyć przygotowany test Playwright w zwykłym Terminalu macOS. Nie potwierdzono poprawy jakości Mini ani jakości Action Planu; nie wdrażano produkcji. Następny test powinien sprawdzić przede wszystkim semantyczną tożsamość celów, sens nowych przesłanek po odrzuceniu alternatywy i konkretność diagnostycznego `ready`, przy niezmienionych modelach i nowym scopeHash.
