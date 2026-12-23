# Engine 2 Light — Phase 2B


Aktualny kontrakt v3: facylitacja wzbogaca matrycę o odrębne ustalenia, szczególnie `notWorking` i `shouldBe`. Użytkownik decyduje o zakończeniu eksploracji. Zwykła tura ma dwa wywołania (klasyfikator i facylitator), wybór perspektywy jedno. Readiness v3, trzecie wywołanie i prezentacja gotowości zostały wycofane; materiały readiness poniżej opisują wcześniejsze etapy. Generator raportu nie jest implementowany w tym etapie.
Izolowany prototyp facylitacji pytaniami i przyrostowej listy problemów. Nie zmienia Phase 2A ani klasyfikatora Phase 1D. Brak generatora Action Planu. Tryb DEMO korzysta z jawnych fixture, nie ocenia jakości modelu.

## Offline / macOS

Z katalogu repozytorium:

```sh
node --test experiments/engine2-light-phase2b/*.test.mjs
node experiments/engine2-light-phase2b/server.mjs --mock
```

Otwórz `http://127.0.0.1:5189`. Nie uruchamiaj Vite ani `dev:all`. Dane DEMO: `experiments/engine2-light-phase2b/data/demo/`. Historia Phase 2A pozostaje w swoim katalogu. Mock nie korzysta z klucza API nawet jeśli jest ustawiony.

Test przeglądarkowy (wymaga lokalnego Chromium Playwright i możliwości otwarcia portu):

```sh
npx playwright test --config experiments/engine2-light-phase2b/playwright.config.ts
```

Test sam uruchamia **Node, nie Vite**, na 5190, z tymczasowymi danymi i kontrolowanym providerem. Nie używa istniejących sesji ani API. Nie wolno kierować go na live.

## Przygotowanie live — bez API

Domyślna konfiguracja: dwa `gpt-6-astra`, reasoning medium, wspólny limit 3 USD, limit sesji 3 USD i osobne limity 1,5 USD dla każdej roli na sesję. Maksymalnie 40 wywołań w sesji / 80 w katalogu (zwykle 2 na turę). To **proponowane limity, nie zgoda kosztowa**.

```sh
node experiments/engine2-light-phase2b/server.mjs --prepare-live
```

Tworzy `approval.NOT-APPROVED.json` z `approved: false`, manifestem i scopeHash. Plik został już przygotowany w tym zadaniu; komenda odmawia nadpisania istniejącego pliku. Jeśli zmieniasz kod/konfigurację, zachowaj stary preflight pod inną nazwą i przygotuj nowy. Nie edytuj historycznych zatwierdzeń. Zmiana modelu, promptu, schematu, kodu wykonania, limitów lub katalogu danych unieważnia zgodę.

Po **odrębnym zatwierdzeniu** dokładnego zakresu/budżetu można utworzyć kopię aktualnego szablonu `approval.APPROVED.json`, z `approved: true` i zatwierdzonymi, zgodnymi z manifestem limitami. Wcześniejsza zgoda Phase 2A nie działa. Następująca komenda jest przeznaczona wyłącznie do tak zatwierdzonego przyszłego uruchomienia (Node obsługujący `--env-file`):

```sh
LIGHT_DATA_NAME=live-first LIGHT_SESSION_USD=3 LIGHT_TOTAL_USD=3 LIGHT_CLASSIFIER_USD=1.5 LIGHT_FACILITATOR_USD=1.5 LIGHT_CLASSIFIER_MODEL=gpt-6-astra LIGHT_FACILITATOR_MODEL=gpt-6-astra node --env-file=.env.local experiments/engine2-light-phase2b/server.mjs --live --approval experiments/engine2-light-phase2b/approval.APPROVED.json
```

Klucz `OPENAI_API_KEY` jest odczytywany wyłącznie przez adapter, bez eksportowania go do diagnostyki. Nie używaj `source .env.local`. Live ma osobne `data/live-first/`. Uruchomienie serwera samo nie wywołuje modelu; wysłanie wiadomości rozpoczyna klasyfikację i następnie facylitację. Bez retry i fallbacku. Po błędzie kosztu/transportu sprawdź diagnostykę; nie uruchamiaj nowego katalogu, aby ominąć limit.

## Kontrakt i diagnostyka

`reply`, `changes`, `question`; szczegóły w `problems.mjs` i `../../docs/engine2-light-phase2b.md`. Dane `phase2b.problems` są odrębne od `records` matrycy. `changes` aktualizuje wyłącznie listę problemów. Backend zachowuje raw, przyjęte i odrzucone operacje, historię before/after oraz tekst odpowiedzi. Nie odgaduje referencji ani gotowości.

„Kopiuj diagnostykę” i „Eksport JSON” zawierają `problemMemory`, requesty, raw, realne admission, wersje, usage, koszt i czas. Nie publikuj eksportu bez sprawdzenia zawartości rozmowy. Restart odtwarza tylko zapisane odpowiedzi; odczyty, reload i ponowienie tego samego klucza nie wywołują modelu.


## Perspektywy — wersja v3 (jawne włączenie)

Wspólny pipeline obsługuje semantyczne perspektywy w istniejącym wywołaniu facylitatora. Nowa wersja jest izolowana od historycznych sesji v2. Szczegóły: [audyt i wdrożenie](../../docs/engine2-light-perspectives-readiness.md).

- Lokalny czat DEMO: `LIGHT_FACILITATOR_CONTRACT=v3 LIGHT_DATA_NAME=demo-perspectives node experiments/engine2-light-phase2b/server.mjs --mock` (port 5189).
- Natural E2E DEMO: `node experiments/engine2-light-natural-e2e/cli.mjs demo --perspectives`.
- Po propozycji wybierz przycisk w czacie albo `/continue` / `/explore` w CLI. Kliknięcie wywołuje tylko facylitatora; nie dodaje faktów i nie uruchamia klasyfikatora. Zajmuje jedną turę technicznego limitu eksperymentu, ale nie zwiększa licznika odpowiedzi w perspektywie.
- Brak flagi zachowuje v2. Nie przełączaj kontraktu w istniejącym katalogu danych; kontrola konfiguracji odrzuci zmianę.
- Preflight nowego zakresu Natural E2E, bez API: `node experiments/engine2-light-natural-e2e/cli.mjs preflight --perspectives`. Wynik: `prepared-perspectives/`, `approved:false`, docelowo `data/live-perspectives/`. Odmowa nadpisania przygotowanych plików jest celowa.
- Modele, reasoning i limity pozostają takie jak wcześniej w danym launcherze. Nowy kontrakt unieważnia dawne zgody kosztowe. Powyższe komendy nie autoryzują LIVE.

Testy: `node --test experiments/engine2-light-phase2b/*.test.mjs experiments/engine2-light-natural-e2e/*.test.mjs experiments/engine2-light-autonomous-runner/*.test.mjs`. Testy przeglądarkowe: `npx playwright test --config experiments/engine2-light-phase2b/playwright.config.ts` (tymczasowy Node DEMO, bez API i Vite).
