# Engine 2 Light v3: Human Chat i Fixed Replay

Etap 1 oddziela politykę eksperymentu od swobodnej rozmowy. Oba adaptery używają tego samego `ChatEngine` Phase 2B, `LightMemoryService`, admission pamięci/problemów/perspektyw, promptów, readiness i ledgera. Nie zmieniono publicznego Engine 2, modeli ani limitów: 12 tur (z decyzjami), 24 wywołania, 1,08 USD. Nie wykonano nowego LIVE.

## Przepływ

Przed zmianą: UI → BrowserPilot (historyczny scenariusz i kolejność decyzji) → PilotEngine (reliability jako bramka) → ChatEngine.

Po zmianie:

- Human: UI → HumanBrowserSession (lifecycle, faktyczne limity i obowiązkowa oferta) → HumanChatEngine (obserwacyjne raportowanie) → ChatEngine.
- Fixed Replay: UI → BrowserPilot (każda historyczna wiadomość i ustalona kolejność decyzji) → PilotEngine (wymagania eksperymentu) → ten sam ChatEngine.

Human przyjmuje dowolną poprawną pierwszą i kolejną wiadomość. Jeśli istnieje ważna oferta perspektywy, wymaga wyboru, ale oba `continue` i `explore` są dostępne. Nie ma zakończenia po dziewiątej wiadomości ani zależności dostępności od pytajnika, question metadata czy readiness. Błędy pojedynczych odrzuconych operacji nie obchodzą admission: odrzucenia pozostają widoczne, a niezależne poprawne dane i odpowiedź są zachowywane.

W Human `evaluationReliability` służy raportowaniu. Failed/interrupted wykonania, awarie podstawowego zapisu, nierozliczone wywołania, budżet i niepoprawny stan obowiązkowej decyzji nadal blokują. Snapshoty i wire są opcjonalną obserwacją: błąd zapisu trafia do `observationFailures`, bez utraty odpowiedzi ani rozliczenia. Trwałe raw w ledgerze i podstawowe transakcje nie są opcjonalne. Ostrzeżenia obserwacji są dostępne podczas działania procesu; nie gwarantujemy ich trwałości po restarcie przy niesprawnym storage diagnostycznym.

Nie wykonano etapu 2 (pełna centralizacja dostępności) ani etapu 3 (optymalizacja promptów/kontekstu lub asynchroniczna diagnostyka).

## DEMO bez API

Z katalogu repozytorium:

```sh
node experiments/engine2-light-natural-e2e/browser.mjs demo
```

Otwórz http://127.0.0.1:5189/, kliknij „Rozpocznij DEMO” i opisz dowolny problem. Każdy start używa świeżego katalogu tymczasowego. Nawet ustawiony klucz nie włącza API. Reload strony zachowuje sesję i nie generuje odpowiedzi. To kontrolowane odpowiedzi DEMO, nie ocena modeli.

Oddzielny Fixed Replay:

```sh
node experiments/engine2-light-natural-e2e/browser.mjs demo --fixed-replay
```

Tutaj każda wiadomość musi odpowiadać kolejnemu tekstowi historycznemu, pierwsza oferta wymaga `continue`, druga `explore`, a dziewiąta wiadomość kończy scenariusz. Te reguły są sprawdzane w backendzie wyłącznie tego adaptera.

Regresje DEMO bez API:

```sh
node experiments/engine2-light-natural-e2e/browser.mjs demo --fixture partial-advice
node experiments/engine2-light-natural-e2e/browser.mjs demo --fixture human-diagnostics
```

Pierwsza fixture odtwarza zachowaną odpowiedź bez pytania; druga jest syntetyczna i dodaje błędną pomocniczą diagnostykę pytania oraz unclassified. Launcher odrzuca fixture w LIVE.

## Zachowane dane i zgody

Historyczny `data/live-perspectives-browser/`, ledger, zgody i raporty pozostają bez zmian. Nowy Human ma osobną przestrzeń `data/human-chat-browser/` i osobny kontrakt zgody `human-chat-browser-approval-1`. Stara zgoda CLI/BrowserPilot nie autoryzuje Human. Start LIVE wymaga nowej jawnej autoryzacji, odpowiadającego scopeHash i nieistniejącego katalogu docelowego; nie można wznowić opłaconego runu przez ponowne uruchomienie launchera.

Nie uruchamiano przygotowania ani odnowienia zgody. Ewentualne przyszłe `prepare` domyślnie dotyczy Human i zapisuje wyłącznie nowy `prepared-human-browser/` z `approved:false`; `prepare --fixed-replay` dotyczy eksperymentu. Żadna z tych komend sama nie autoryzuje kosztu.

Start/Finish i reload zachowują trwały lifecycle. Ctrl+C kończy sesję jako `SERVER_STOPPED`. Raporty pozostają w `browser-finish/`: summary, transcript, export, stop. Jeśli brakuje opcjonalnego snapshotu, transcript korzysta z trwałej historii; brak historycznej migawki jest jawny, nie zastępujemy jej bieżącym stanem perspektyw. Nieudany eksport nie daje `exportSaved:true`; można ponowić Finish bez API. Kopiowanie i eksport diagnostyki nadal korzystają z backendu.

Offline replay historycznych danych pozostaje odczytowy. Dokładne hashe dwóch zastanych manifestów v3 dodano do istniejącej listy kompatybilności replay; nie uczestniczą w zatwierdzaniu LIVE. Requesty, raw, admission, źródła, perspektywy i rozliczenia nadal są porównywane.

## Walidacja

```sh
node --test experiments/engine2-light-natural-e2e/human.test.mjs experiments/engine2-light-natural-e2e/browser.test.mjs experiments/engine2-light-natural-e2e/pilot.test.mjs experiments/engine2-light-phase2b/prototype.test.mjs experiments/engine2-light-phase2b/perspectives.test.mjs
npx --no-install playwright test --config experiments/engine2-light-natural-e2e/playwright.browser.config.ts
```

Playwright ma cztery niezależne procesy DEMO i katalogi tymczasowe: Fixed Replay (5191), historyczna regresja P0 w Human (5192), swobodny Human z odwróconą kolejnością decyzji i dziesiątą wiadomością (5193), Human z niekrytycznymi błędami metadanych (5194). Rzeczywisty DOM, POST, pamięć i reload są sprawdzane przez lokalny backend, bez mockowania endpointów w przeglądarce.

W bieżącym sandboxie próba serwera zwraca `EPERM`. Testów Playwright nie wykonano; discovery, kompilacja i testy handlerów bez otwierania portu nie stanowią browser E2E PASS. Należy uruchomić powyższy zestaw w środowisku umożliwiającym lokalny nasłuch, przed nowym LIVE.
