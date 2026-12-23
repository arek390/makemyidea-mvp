# Engine 2 Light — Natural Chat Prototype (Phase 2A)

Izolowany lokalny czat. Korzysta bez zmian z `src/engine2-light/` (Phase 1D), własnego facylitatora i osobnego storage. Nie korzysta z aplikacyjnego Vite, routingu, baz ani providerów innych silników.

## Bezpłatne uruchomienie na macOS

Z głównego katalogu repozytorium, z zainstalowanymi zależnościami:

```sh
node experiments/engine2-light-phase2a/server.mjs --mock
```

Otwórz **http://127.0.0.1:5187/**. `--mock` jest również trybem domyślnym. Nawet obecność `OPENAI_API_KEY` nie włącza sieci. Demo zapisuje dosłowną wiadomość jako kontrolowany rekord i odpowiada stałym tekstem; nie jest alternatywnym klasyfikatorem ani miarą jakości rozmowy.

Dane: `experiments/engine2-light-phase2a/data/demo/`. Wybór zapisanej rozmowy i reload nie wywołują modeli. „Nowa sesja” zachowuje poprzednie sesje. „Kopiuj diagnostykę” pobiera kompletny JSON z backendu; w razie odmowy schowka otwiera tekst do ręcznego skopiowania. „Eksport JSON” pobiera plik. Brak logowania; serwer nasłuchuje tylko na loopback i odrzuca obcy Host/Origin. Nie wystawiaj go jako serwisu publicznego. Układ telefoniczny można sprawdzić w responsywnym widoku przeglądarki; loopback laptopa nie jest adresem dostępnym z telefonu przez Wi-Fi.

## Testy bez API

```sh
node --test experiments/engine2-light-phase2a/prototype.test.mjs
```

Pełna regresja pamięci i harnessów:

```sh
node --test tests/engine2-light/*.test.mjs experiments/engine2-light-phase1b/*.test.mjs experiments/engine2-light-phase1e/*.test.mjs experiments/engine2-light-phase2a/prototype.test.mjs
```

Test przeglądarkowy (uruchom poza sandboxem, jeżeli blokuje lokalne porty):

```sh
npx playwright test --config experiments/engine2-light-phase2a/playwright.config.ts
```

Konfiguracja uruchamia **wyłącznie własny serwer Node w mock na 5188**, z nowym tymczasowym katalogiem danych, bez Vite i bez używania istniejących sesji. Wymaga zainstalowanego Chromium Playwright. Nie podłączaj tego testu do serwera live. Artefakty przeglądarki trafiają do ignorowanego `test-results/`.

## Przygotowanie live — bez wywołania API

Domyślnie oba zadania używają `gpt-6-astra`, reasoning medium. Modele mają osobną konfigurację, ale nie ma automatycznego downgrade ani fallbacku. Obsługiwane profile: Astra i `gpt-4.1-mini-2025-04-14`.

Zmienne opcjonalne (ustaw identycznie podczas preflightu i startu):

| Zmienna | Domyślnie | Znaczenie |
|---|---|---|
| `LIGHT_CLASSIFIER_MODEL` | `gpt-6-astra` | Model klasyfikacji |
| `LIGHT_FACILITATOR_MODEL` | `gpt-6-astra` | Model naturalnej odpowiedzi |
| `LIGHT_CLASSIFIER_USD` | 3 | Limit klasyfikacji w jednej sesji |
| `LIGHT_FACILITATOR_USD` | 3 | Limit facylitacji w jednej sesji |
| `LIGHT_SESSION_USD` | 5 | Wspólny limit sesji |
| `LIGHT_TOTAL_USD` | 10 | Wspólny limit wszystkich sesji w katalogu eksperymentu |
| `LIGHT_DATA_NAME` | `live-first` dla live | Nowy podkatalog `data/`; tylko litery, cyfry, `_`, `-` |

40 wywołań na sesję, 80 na katalog; normalna tura to dwa wywołania. Każde ma maksymalnie 6000 output tokens wraz z reasoning i timeout 180 s. Maksymalnie 64 000 B requestu; historia nie jest po cichu obcinana. Po przekroczeniu limitu tekst pozostaje zapisany, tura kończy się widocznym błędem.

```sh
node experiments/engine2-light-phase2a/server.mjs --prepare-live
```

Powstaje `approval.NOT-APPROVED.json`, z `approved:false`. Polecenie nie czyta klucza i nie wykonuje API. Szablon wiąże modele, ceny, prompt/schema, kod, limity i katalog danych poprzez scopeHash. Nie nadpisuje istniejącego pliku. Przy nowym zakresie zachowaj poprzednią zgodę osobno przed przygotowaniem nowej. Zmiana konfiguracji istniejącego katalogu danych jest blokowana.

**10 USD w szablonie to propozycja limitu, nie zatwierdzenie kosztu.** Dopiero po odrębnej zgodzie użytkownika przygotuj kopię `approval.APPROVED.json` z `approved:true` dla zatwierdzonego zakresu. Inny budżet wymaga ponownego preflightu z odpowiednimi zmiennymi, a nie samego powiększenia `maxUsd` w zgodzie.

## Pierwsza naturalna rozmowa — dopiero po zgodzie

Klucz pozostaje wyłącznie w środowisku backendu. Po zatwierdzeniu właściwej zgody:

```sh
node --env-file=.env.local experiments/engine2-light-phase2a/server.mjs --live --approval experiments/engine2-light-phase2a/approval.APPROVED.json
```

Jeżeli `.env.local` zawiera zmienne `LIGHT_*`, muszą odpowiadać preflightowi. Alternatywnie ustaw `OPENAI_API_KEY` w środowisku powłoki i pomiń `--env-file`. Nie wpisuj klucza do czatu, pliku zgody ani przeglądarki.

Otwórz http://127.0.0.1:5187/, sprawdź znacznik LIVE, rozpocznij nową sesję i opisz własny problem. Odpowiadaj naturalnie na pytania, wprowadź jedną jawną korektę i sprawdź zachowanie niezwiązanych ograniczeń. Potem sprawdź odniesienie do wcześniejszej propozycji („ten drugi”), reload oraz „Kopiuj diagnostykę”. Oceniaj użyteczność pytań i kierunków osobno od poprawności pamięci. Nie trzeba sztucznie wywoływać sprzeczności ani zapełniać kolumn. To ręczny eksperyment, nie pętla scenariuszy.

## Błędy i przerwanie procesu

- Partial klasyfikacji przekazuje aktualny stan i diagnostykę do facylitatora. Unclassified polecenie rozmowy jest jawnie odróżnione od odrzucenia operacji w eksporcie.
- Failed klasyfikacji zatrzymuje turę przed facylitatorem; tekst użytkownika pozostaje zapisany.
- Failed facylitacji zachowuje wiadomość użytkownika i przyjęte zmiany pamięci. Nie dopisuje odpowiedzi zastępczej.
- Utrata odpowiedzi HTTP pozwala ponowić **zapis tym samym kluczem**; zakończonego wywołania modelu nie powtarza. Polling/reload to tylko odczyty.
- Nieznany koszt (np. timeout) zachowuje konserwatywną rezerwę i blokuje następne płatne wywołania w tym katalogu. Brak automatycznego zwalniania rezerwy; wymaga sprawdzenia rozliczeń i osobnej decyzji przed dalszym eksperymentem. Nowa sesja w tym samym katalogu nie omija blokady ani wspólnego limitu.
- Restart może zapisać już otrzymaną, trwale zachowaną odpowiedź bez kolejnego API. Nieotrzymanej odpowiedzi nie odtwarza: zapisuje interrupted.
- Jeden proces posiada katalog danych. Po zwykłym Ctrl+C czeka na bieżącą turę i zwalnia `server.lock`. Po wymuszonym zabiciu procesu blokada może pozostać. Najpierw potwierdź, że poprzedni proces nie działa; dopiero wtedy ręcznie usuń pusty katalog `server.lock`. Nie usuwaj ledger ani plików sesji, aby „odblokować” koszt. Niższe blokady `*.lock` storage wymagają tej samej ostrożności po awarii dysku/procesu.

Koszty w UI wynikają z usage i przypiętych cen, nie z odczytu faktury. Input cache, cache writes i reasoning rozliczane są osobno; reasoning jest podzbiorem output. Rezerwacja wykorzystuje konserwatywną liczbę bajtów plus margines, a nie tokenizer dostawcy. Awaria API nie pozwala zagwarantować poznania finalnego obciążenia.

Ograniczenia i wyniki wykonanych testów: [raport Phase 2A](../../docs/engine2-light-phase2a.md).
