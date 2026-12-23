# Engine 2 Light — przygotowanie Natural E2E Pilot: Luna + Mini

2026-10-12. **Gotowe do odrębnego zatwierdzenia kosztu. Nie wykonano LIVE ani nowego wywołania API.** Propozycja: jedna naturalna sesja V-Clamp, zwykle 7–10 tur, maksymalnie 12 tur / 24 wywołania, łączny limit 1,08 USD. Klasyfikator `gpt-6-luna`, facylitator `gpt-5.4-mini`, reasoning medium dla obu. Nie wywołujemy Sol i nie implementujemy eskalacji ani Action Planu.

## 1. Izolacja i wybór interfejsu

Nowy katalog: `experiments/engine2-light-natural-e2e/`. Sprawdzono istniejące UI, serwer, `ChatEngine`, transport i admission Phase 2B. Interfejs Phase 2B pozwala wysyłać kolejne wiadomości po `partial`; pokazuje diagnostykę, lecz nie egzekwuje zatrzymania sesji uznanej za niewiarygodną. Jego serwer ma również własne ścieżki publicznych zasobów, rozpoznawane kody błędów i konfigurację modeli.

Samo przełączenie modeli nie spełniłoby warunku przerwania badania po utracie istotnej aktualizacji. Aby nie zmieniać wcześniejszego prototypu ani nie przebudowywać UI, przygotowano dozwolony w zadaniu **interaktywny CLI**. Zachowuje oryginalne pytania i teksty facylitatora. Tester wpisuje dowolną wieloliniową wypowiedź i zatwierdza `/send`; po odpowiedzi widzi również pełną diagnostykę. Nie uruchamia się serwera HTTP, Vite, `dev:all` ani aplikacji produkcyjnej.

Współdzielone, niezmienione komponenty:

- Phase 2B `ChatEngine`: trwały zapis wiadomości i tur, kolejność dwóch ról, idempotencja, rzeczywiste budowanie kontekstu facylitatora, append odpowiedzi.
- `src/engine2-light/LightMemoryService`, `FileSessionStore`, builder klasyfikatora, `applyClassification`: rzeczywista pamięć i admission.
- Phase 2B `buildFacilitatorRequest`, `admitProblems`, `readiness`: niezmienione instrukcje, schemat, walidacja źródeł i ocena gotowości.
- Phase 2B `CallLedger`, `paidCall`, `ResponsesAdapter` przez adapter transportu A/B: rezerwa przed POST, granice kosztu/tokenu/czasu, brak retry/fallbacku, strict Structured Outputs.
- A/B: istniejąca adaptacja snapshotu Mini i cache accounting, zapis oryginalnego wire, helpery replay klasyfikatora i problemów oraz podsumowanie usage.

Nie stworzono alternatywnego parsera, klasyfikatora ani facylitatora. `PilotEngine` rozszerza `ChatEngine` wyłącznie o zapis snapshotów, granicę jednej sesji/12 tur i techniczną blokadę dalszego eksperymentu po odrzuceniu lub awarii. Nie ingeruje w znaczenie rekordów, pytania ani readiness. Istniejący adapter A/B rejestruje profile w pamięci izolowanego procesu; aktywna konfiguracja pilotażu dopuszcza tylko Luna/Mini i nie ma ścieżki wywołania Sol.

## 2. Nowe pliki

W `experiments/engine2-light-natural-e2e/`:

| Plik | Odpowiedzialność |
|---|---|
| `config.mjs` | stały zakres, modele, limity, preflight i odrębna zgoda |
| `pilot.mjs` | obserwacja istniejącego pipeline, snapshoty, zatrzymanie niewiarygodnej sesji, podsumowanie |
| `cli.mjs` | interaktywna rozmowa, DEMO, start LIVE po zgodzie, eksport |
| `replay.mjs` | lokalne sprawdzenie ciągłości, raw, admission i kosztów bez API |
| `pilot.test.mjs` | 8 regresji offline |
| `README.md` | dokładne komendy macOS, obsługa i lokalizacja danych |
| `TESTER-GUIDE.md`, `first-message.txt` | scenariusz człowieka; dosłowny pierwszy wpis historyczny |
| `.gitignore` | dane i zgody poza kontrolą wersji |

Wygenerowano `prepared/preflight.json`, `prepared/approval.NOT-APPROVED.json` oraz kontrolowane `data/offline-validation/`. Nie utworzono `approval.APPROVED.json` ani `data/live-first/`. Raport: niniejszy plik. **Zmiany w istniejących silnikach i wcześniejszych eksperymentach: zero.**

## 3. Naturalna ciągłość

Każde `/send` realizuje:

`bieżący user → Luna → rzeczywiste admission matrycy → Mini z aktualną matrycą i historią → admission problemów → oryginalne reply + readiness`

Następny request zawiera wiadomości i pamięć tej samej bieżącej sesji, w tym wcześniejsze odpowiedzi Mini. Nie używa zamrożonych checkpointów, oryginalnych odpowiedzi Astry ani przyszłych wypowiedzi. Poza importem funkcji technicznych żadna historia A/B nie jest wczytywana przez LIVE. Materiały testera są hashowane w preflight, lecz nie dołączane do requestów.

Jedna sesja ma stały klucz w osobnym katalogu. Równoległa nowa tura jest blokowana; odczyt lub ponowne przekazanie tego samego klucza wiadomości nie wywołuje modelu ponownie. Nie uruchamiamy kolejnego wywołania z powodu błędu lub `partial`.

CLI wymaga nowego katalogu danych: po zatwierdzeniu scopeHash i klucza tworzy go wyłącznie, bez nadpisania. Drugi start do tego samego katalogu zostaje odrzucony. Nie implementowano płatnego resume; po awarii można odtworzyć zapisane dane offline. Przy nagłym przerwaniu procesu brakujące snapshoty/rezerwy są raportowane jako niekompletne, a nie dopisywane jako poprawne odpowiedzi.

## 4. Scenariusz V-Clamp i ocena przez testera

[TESTER-GUIDE.md](../experiments/engine2-light-natural-e2e/TESTER-GUIDE.md) zawiera katalog faktów z oryginalnych siedmiu wypowiedzi. [first-message.txt](../experiments/engine2-light-natural-e2e/first-message.txt) zachowuje dokładny pierwszy wpis, łącznie z pisownią i historycznym „do środka”. Nie poprawiono go z użyciem informacji z późniejszej tury o maksymalnym rozsunięciu na zewnątrz.

Tester może naturalnie podawać drogę siły przez trzy czujniki, próby Fuji z miką/grafitem, trwałe zabarwienie pod naciskiem i rolę skanera, nową uszczelkę w każdej próbie, przyczynę odejścia od Fuji, wykonane obroty 120°/240°, obserwacje około 90 mm i powyżej około 120 mm, maksymalne rozsunięcie oraz brak znalezionych mniejszych czujników. Nie ma obowiązkowej kolejności ani obowiązku ujawnienia wszystkich faktów. Brakujące w historii wymiary należy oznaczyć jako nieznane, a nie wymyślać.

Przewodnik wskazuje kryteria i puste pola oceny:

- konkretność oraz użyteczność pytań, powtarzanie wcześniej rozstrzygniętych kwestii;
- zachowanie celu, korekt, ograniczeń, liczb, niepewności i rzeczywistych problemów;
- odróżnienie hipotez od faktów, zwięzłość wyjaśnień;
- faktyczne zastosowanie aktualizacji, nie tylko trafny tekst reply;
- pierwsza tura z wystarczającymi danymi do konkretnych działań i zgodność z decyzją modelu;
- użyteczność opcjonalnej zmiany perspektywy po 2–3 rundach, z numerami tur i uzasadnieniem;
- wartość dla użytkownika i akceptowalne/nieakceptowalne uchybienia.

Akceptowalne mogą być mniej eleganckie sformułowania, pominięcie szczegółu drugorzędnego lub pojedyncze dodatkowe pytanie. Nieakceptowalne są błędy zmieniające działanie, utrata istotnej korekty/ograniczenia, wymyślone fakty, niezauważony brak zapisu, powtarzanie rozstrzygniętych pytań i uniemożliwianie planowania mimo wystarczających danych. Żadnych ocen człowieka nie wypełniono.

## 5. INVALID_USER_SOURCE i niezastosowana aktualizacja

Zachowano dokładne sprawdzanie UUID i ról źródeł. Nie ma fuzzy matching, składania identyfikatorów, źródeł dobieranych po podobieństwie ani backendowej naprawy semantycznej.

- Przy błędzie admission klasyfikatora nowe przyjęte fakty pozostają zapisane, odrzucone operacje są widoczne, a Mini zostaje pominięty. Sesja zatrzymuje się jako niewiarygodna do pełnej oceny E2E.
- Przy odrzuceniu zmiany problemu oryginalne reply może zostać zapisane przez istniejący `ChatEngine`, ale aktualizacja nie jest uznawana za sukces. CLI pokazuje `partial`, kod odrzucenia, operację, rzeczywisty niezmieniony stan i wyraźny STOP. Następna nowa wiadomość nie może uruchomić kolejnego call.
- Poprawne `unclassified`, np. polecenie podsumowania, bez błędów admission nie powoduje zatrzymania. To rozróżnienie technicznego odrzucenia od informacji poza matrycą, bez oceniania jej znaczenia przez backend.
- Przy awarii transportu pozostaje pierwotna wypowiedź, diagnostyka i ewentualna nierozliczona rezerwa. Nie ma fallbacku ani próby naprawczej.

Regresja podaje poprawny problem w pierwszej turze, a w drugiej `update` z `nonexistent-user-uuid`. Potwierdzono `INVALID_USER_SOURCE`, zero zastosowanych zmian tej operacji, identyczne `problems.items` przed/po, zachowanie reply, blokadę trzeciej tury, idempotencję ponownego klucza i replay obu tur. To test techniczny z kontrolowanym providerem, nie dowód, że Mini nie popełni kolejnego błędu UUID.

Zatrzymanie po każdym technicznym odrzuceniu jest konserwatywną regułą ważności tego badania. Backend nie próbuje odgadnąć, czy odrzucona treść była „drobna”. Kryteria akceptowalnych błędów semantycznych pozostają dla człowieka.

## 6. Readiness i granice interpretacji

Nie zmieniono promptu ani reducerowej projekcji Phase 2B. Obecna instrukcja już określa ready jako wystarczającą podstawę konkretnych wykonalnych działań z jawnymi założeniami, także eksperymentu, bez konieczności znajomości rozwiązania. Jedna aktywna pozycja ready wystarcza do gotowości rozmowy; nie ma liczby tur wymuszającej ready.

CLI pozwala zakończyć eksplorację przez `/end`, także wtedy, gdy tester uważa dane za wystarczające mimo `needs_exploration`. Nie zmienia wówczas oceny modelu. W podsumowaniu każdej tury są faktyczna gotowość, problem, `missing` i rationale oraz puste `manual.enoughForActionPlan`. Globalne `firstReadyOpportunityTurn` służy późniejszemu porównaniu.

Przykłady pomiaru, eksperymentu rozdzielającego hipotezy i analizy geometrii umieszczono wyłącznie w przewodniku człowieka. Nie dodano podpowiedzi V-Clamp do promptu. Test kontrolowany potwierdza możliwość ready już po pierwszej turze, lecz nie ocenia trafności takiej decyzji live.

Na etapie przygotowania nie ma obserwacji, w których zmiana perspektywy byłaby korzystna, ani podstaw do oceny potrzeby Sol. Po teście trzeba wskazać konkretne tury. Utrata aktualizacji źródła, błąd klasyfikatora, zbyt ostrożne readiness i słabe pytanie Mini są różnymi klasami problemów; Sol nie jest automatycznym rozwiązaniem każdej z nich.

## 7. Diagnostyka i replay

Każda rozpoczęta tura zachowuje user i istniejący ledger. Dodatkowe pliki:

- `turns/<turnId>/before.json`: stan po trwałym zapisie nowej wiadomości, przed klasyfikatorem. Poprzedni `after.json` jest stanem przed tą wiadomością.
- `classified.json`: rzeczywisty wynik admission klasyfikatora, raw i applied/rejected w klasyfikacji/historii zmian.
- `after.json`: końcowa matryca, lista problemów, reply w historii oraz status tury; także po obsłużonym błędzie.
- `diagnostics.json`: pełny eksport aktualnego stanu, raw propozycji, requestów i kosztów.
- `wire/<callId>.json`: oryginalny model odpowiedzi i usage, przed istniejącą normalizacją aliasu/cache Mini. Ledger może zawierać alias oczekiwany przez wspólny transport; wire zachowuje rzeczywisty snapshot.
- `summary.json` przy zakończeniu: liczba tur, znany koszt i nieznane koszty, tokeny input/output/reasoning/cache, role, średni i maksymalny czas od zgłoszenia tury do zapisu jej końca, korekty, odrzucenia, readiness po każdej turze oraz puste pola manualne. `export.json` zachowuje pełną diagnostykę.

Reasoning jest częścią output, nie dodatkowo naliczanym zużyciem. Brak usage nie jest zerowym kosztem: istniejący ledger zachowuje rezerwę, a sesja zostaje zatrzymana. Nie raportujemy niezweryfikowanej kompletności jako sukcesu.

Replay nie inicjalizuje silnika ani nie uruchamia adaptera. Odtwarza admission z raw istniejącymi funkcjami, sprawdza ciągłość między snapshotami, request klasyfikatora i facylitatora, historię reply oraz koszt z oryginalnego wire. Techniczne nowe ID/czas admission problemów porównuje istniejącym helperem A/B; nie toleruje zmian treści, istniejących referencji czy decyzji. Brakujące snapshoty i nierozliczone calls są jawnie raportowane.

## 8. Koszt i preflight

Preflight: `experiments/engine2-light-natural-e2e/prepared/preflight.json`.

ScopeHash: `11ecad333cb1cc679b295de6b95fc88e90e92cc7ac2e0411104bb983f42c8c54`.

Szablon: `experiments/engine2-light-natural-e2e/prepared/approval.NOT-APPROVED.json`, **approved: false**. Ścieżka przyszłych danych: `experiments/engine2-light-natural-e2e/data/live-first/`. Zgody A/B/Phase 2B nie pasują; nie kopiowano ich. Hash obejmuje użyte źródła, modele i stawki, prompty/schema, granice, ścieżkę, jedną sesję, zakaz retry i materiały testera.

Konserwatywna rezerwa jednego maksymalnego requestu według dotychczasowego ledgera:

`((64000 + 4096) × max(input, write) + 6000 × output) / 1 000 000`.

Stawki pozostają zamrożone z A/B, nie wprowadzono nowego cennika ani testu dostępu API.

| Rola | Maksymalna rezerwa call USD | Maks. calls | Rezerwa 12 calls USD | Limit roli USD |
|---|---:|---:|---:|---:|
| Luna classifier | 0,011512 | 12 | 0,138144 | 0,14 |
| Mini facilitator | 0,078072 | 12 | 0,936864 | 0,94 |
| Razem | 0,089584 na turę | 24 | **1,075008** | **1,08 wspólnie** |

Limit sesji = limit eksperymentu = 1,08 USD. Oddzielne granice roli działają równocześnie z limitem wspólnym. Maksymalnie jedna sesja i 12 tur. Nie trzeba dochodzić do maksimum; stop przy 7–10 lub wcześniej jest decyzją testera. Osiągnięcie limitu nie ustawia ready.

Orientacyjny punkt odniesienia z pomiaru wariantu C: 7 tur kosztowało 0,084815605 USD; liniowe 10 tur to 0,12116515 USD. **Nie jest to prognoza naturalnego E2E**: zmienią się kontekst, długości odpowiedzi, cache i możliwe błędy. Limit 1,08 USD wynika z granic transportu, nie z pomnożenia średniej. Request przekraczający 64 kB jest odrzucony, nie przycięty; rozmowa może zakończyć się technicznie przed 12 turami. Nie podnosi się limitów automatycznie.

Starsza nieznana próba A/B pozostaje we wcześniejszym ledgerze bez zmian; budżet nowego pilotażu jej nie rozlicza. Nie jest to wznowienie żadnego poprzedniego zakresu.

## 9. Uruchomienie macOS

Pełna procedura i polecenie wyłącznego utworzenia APPROVED **dopiero po osobnej autoryzacji** są w [README](../experiments/engine2-light-natural-e2e/README.md). Nie wykonano tej komendy ani nie utworzono zgody true.

DEMO, bez API:

```sh
cd /Users/arkadiuszlupierz/dev/makemyideawork
node experiments/engine2-light-natural-e2e/cli.mjs demo
```

Przyszły LIVE, dopiero z zatwierdzoną zgodą, w zwykłym Terminalu macOS poza sandboxem:

```sh
cd /Users/arkadiuszlupierz/dev/makemyideawork
node --env-file=.env.local experiments/engine2-light-natural-e2e/cli.mjs live --approval experiments/engine2-light-natural-e2e/prepared/approval.APPROVED.json
```

Po wklejeniu wiadomości wpisz `/send` w osobnej linii. `/status` pokazuje stan bez API; `/end` kończy. Nie ma adresu HTTP — to interaktywny CLI. Żadna czynność przygotowawcza nie uruchamia płatnego testu połączenia.

Przyszły replay:

```sh
node experiments/engine2-light-natural-e2e/cli.mjs replay --run experiments/engine2-light-natural-e2e/data/live-first
```

## 10. Testy offline i ograniczenia

Zestaw nowego pilotażu plus niezmienione testy Phase 2B (`prototype.test.mjs`, `problems.test.mjs`) i A/B: **47/47 PASS**, 41,286 s. Po końcowym dodaniu hashy materiałów testera i obsługi pustego ledgera ponownie uruchomiono cały zestaw pilotażu: **8/8 PASS**, 8,483 s.

Osiem regresji obejmuje:

1. Dwie naturalnie następujące tury, realny pipeline, własną pamięć Luny, własną historię Mini i replay.
2. Błędny source UUID aktualizacji problemu, prawidłowe odrzucenie, zachowanie reply i starego stanu, trwałą blokadę następnej tury, brak napraw/retry.
3. Odrzucenie klasyfikatora przed facylitatorem oraz odróżnienie legalnego `unclassified`.
4. Awarię transportu, zachowanie user, brak wycieku dowolnego błędu providera, brak fallbacku.
5. Równoległą turę, ponowny klucz, jedną sesję, limit tur bez wymuszenia ready.
6. Wyliczenie rezerw, fałszywą/starszą zgodę i odmowę utworzenia LIVE bez zgody.
7. Limit roli i limit wspólny przed providerem, na istniejącym ledgerze.
8. Przyjęcie ready już po pierwszej turze bez automatycznego Action Planu.

Zapisany kontrolowany przebieg `data/offline-validation/`: **2 tury, 4 wywołania mock, replay 2/2, zero braków i nierozliczonych pozycji**. Dodatkowo rzeczywisty proces CLI z wejściem wieloliniowym `/send` wykonano w DEMO; jego replay również potwierdził 2 tury / 4 wywołania mock. Koszt tych prób to zero, brak API także przy kluczu w środowisku. Nie uruchamiano przeglądarki, ponieważ pilot używa CLI.

Te wyniki dowodzą mechaniki zapisu, blokad i odtworzenia. Nie dowodzą jakości Luny/Mini, kompletności ekstrakcji, trafności pytań ani gotowości do wdrożenia. Ocena użyteczności naturalnej rozmowy, właściwego momentu przejścia do planowania i ewentualnej potrzeby Sol pozostaje zadaniem po osobno zatwierdzonym LIVE.

Kontrola hashy 3977 wcześniejszych plików potwierdza brak zmian w Engine 1, istniejącym Engine 2, LPM, Phase 2B, A/B i danych historycznych. Nie zmieniono routingu, SEO, Supabase ani płatności. Przygotowanie zakończone; nie uruchomiono LIVE.
