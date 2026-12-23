# Engine 2 Light — Model A/B: wynik uruchomienia LIVE

2026-10-12. **Eksperyment zatrzymany po pierwszej awarii transportu. Nie wykonano kompletnego porównania modeli.** Z 33 zaplanowanych prób rozpoczęto jedną; nie uzyskano żadnej nowej odpowiedzi modelu. Nie wykonano retry, fallbacku, nowego wywołania Astry ani LLM-as-judge.

## 1. Zgoda i kontrole przed uruchomieniem

Wykorzystano jawną zgodę użytkownika na maksymalnie **1,34 USD / 33 próby**. Z aktualnego `prepared/approval.NOT-APPROVED.json` utworzono nowy, wyłącznie zapisywany plik `experiments/engine2-light-model-ab/approval.APPROVED.json`, zmieniając tylko `approved` na `true`. Weryfikacja przed zapisem i po ponownym odczycie odbyła się przez istniejący `verifyApproval()`.

- ScopeHash: `8adaac4a08a99a9a262b0d10e4945eb1d03e84990b17e83776f20e403f1b78b8`.
- Ponowne `prepareSpec()` było w całości zgodne z zapisanym `prepared/preflight.json`; odtworzenie źródeł potwierdziło zamrożone requesty i stany.
- Plan: 7 wspólnych klasyfikacji Luna + 21 facylitacji Sol/Mini/Luna + 5 dodatkowych klasyfikacji Luna. Zero nowych prób Astry.
- Suma konserwatywnych rezerw: **1,335640000 USD**; limit **1,34 USD**.
- Katalog `runs/paired-first-live/`, plik zatwierdzenia i niniejszy raport wcześniej nie istniały. Nie nadpisano wcześniejszych wyników ani zgód.
- Klucz sprawdzono przez obecność `OPENAI_API_KEY` po odczycie `.env.local`; jego wartości nie wypisywano ani nie utrwalano w artefaktach.
- Testy offline: **11/11 PASS**, 14,681 s. Obejmują rezerwację kosztu, zgodę, zatrzymanie po awarii, nierozliczony timeout, idempotencję, replay i niezmienność wejść.
- Wymagany replay `runs/offline-validation/`: **33/33**, zero braków i nierozliczonych pozycji. To walidacja mechaniki na kontrolowanych odpowiedziach, nie jakości nowych modeli.

Uruchomiono dokładnie raz zatwierdzone polecenie:

```sh
node --env-file=.env.local experiments/engine2-light-model-ab/cli.mjs live --approval experiments/engine2-light-model-ab/approval.APPROVED.json
```

Nie uruchamiano aplikacji, Vite, `dev:all` ani testu E2E.

## 2. Faktyczny przebieg i przyczyna zatrzymania

| Pole | Wynik |
|---|---|
| Zaplanowane próby | 33 |
| Rozpoczęte próby transportu | 1 |
| Zakończone odpowiedzi API | 0 |
| Nieudane próby | 1 |
| Próby niewykonane | 32, w tym wszystkie 5 supplements |
| Checkpoint | `vclamp-classifier-1--gpt-6-luna` |
| Call ID | `fe3ff81a-4633-4980-8dbd-5ba2af049bab` |
| Rezerwacja zapisana UTC | `2026-10-12T11:08:31.135Z` |
| Zapis zakończenia UTC | `2026-10-12T11:08:31.255Z` |
| Czas transportu według ledger | 79 ms |
| Błąd | `TRANSPORT_ERROR` |
| Status ledger | `unknown` |
| Status eksperymentu | `stopped` |
| Odpowiedź / usage / billed / actualModel | wszystkie `null` |
| Zachowana nierozliczona rezerwacja | **0,005056875 USD** |

Nie powstał `wire.json`: transport nie zapisał odpowiedzi API. Nie można potwierdzić dostarczenia requestu do dostawcy ani jego wykonania. To nie jest stwierdzony błąd schematu, odmowa dostępu do modelu ani timeout 180 s.

Środowisko wykonania ma ograniczony dostęp sieciowy oraz zabronioną eskalację uprawnień. Izolacja sieci jest możliwą przyczyną, ale istniejący transport redukuje wyjątek do bezpiecznego kodu `TRANSPORT_ERROR`; nie zachowuje przyczyny systemowej, statusu DNS/TLS ani errno. **Nie da się na podstawie tych artefaktów rzetelnie wskazać konkretnej przyczyny sieciowej.** Nie wykonano kolejnego requestu ani zmiany transportu w celu diagnozy.

Serwis klasyfikatora zapisał `status: failed`, diagnostykę `CLASSIFIER_PROVIDER_ERROR` i `completenessVerified: false`. Nie otrzymał decyzji do admission: **zero operacji modelu i zero merytorycznych odrzuceń admission**. Stan po różni się wyłącznie polem `classifications`, zawierającym zapis nieudanej próby; wiadomości i matryca pozostały bez zmian. `row.error: null` nie oznacza sukcesu — serwis utrwalił awarię w wyniku klasyfikacji, a harness zatrzymał się na statusie i błędzie ledger.

Proces CLI zakończył się kodem systemowym 0, ponieważ poprawnie zapisał podsumowanie zatrzymanego przebiegu. **Kod 0 nie jest tu sukcesem eksperymentu**; rozstrzygające są `summary.status: stopped` i `stopReason: TRANSPORT_ERROR`.

## 3. Koszt faktycznie rozpoczętego eksperymentu

Rozliczona suma z dostępnego usage wynosi **0 USD**, lecz **ostateczny rzeczywisty koszt jest nieznany**, ponieważ jedyna próba ma `usage: null`, `billed: null`, `unknownCostCalls: 1`. Nie należy przedstawiać zera w `summary.usd` jako potwierdzenia bezpłatnego wykonania. Analogicznie zerowe sumy tokenów oznaczają brak pomiaru, a nie potwierdzone zużycie zero.

Ledger zachowuje **0,005056875 USD** rezerwacji i blokuje dalsze wydatki w obecności nierozliczonego wywołania. Nie przekroczono zatwierdzonego zakresu prób ani rezerwacji. Pozostałych 32 rezerwacji nie utworzono. Wspólnej próby klasyfikatora nie naliczono trzykrotnie; B/C/D odnoszą się do tej samej jednej nieudanej próby. Koszt historycznej Astry nie jest wydatkiem tego uruchomienia.

| Wariant | Klasyfikator USD | Facylitator USD | Pomiar odpowiadający 7 turom USD | Zmierzone oszczędności wobec A |
|---|---:|---:|---:|---:|
| A — historyczna Astra/Astra | 0,5784855 | 0,8950890 | 1,4735745 | punkt odniesienia |
| B — Luna/Sol | nieznany, 1 nieudana próba | brak prób | brak kompletnego pomiaru | brak podstaw |
| C — wspólna Luna/Mini | ta sama nieznana próba | brak prób | brak kompletnego pomiaru | brak podstaw |
| D — wspólna Luna/Luna | ta sama nieznana próba | brak prób | brak kompletnego pomiaru | brak podstaw |

## 4. Tokeny i latencja

Jedynymi kompletnymi pomiarami pozostają historyczne wywołania Astry:

| Rola A | Input | Output, w tym reasoning | Reasoning | Cache read | Cache write | Średnia / mediana / p95 wywołania |
|---|---:|---:|---:|---:|---:|---|
| Klasyfikator, n=7 | 50 626 | 2 810 | 346 | 16 938 | 33 667 | 9,594 / 7,389 / 17,768 s |
| Facylitator, n=7 | 49 897 | 7 304 | 966 | 8 154 | 41 722 | 23,285 / 22,559 / 27,861 s |
| Łącznie, n=14 | 100 523 | 10 114 | 1 312 | 25 092 | 75 389 | 16,440 / 18,260 / 27,861 s |

Reasoning jest częścią output, nie dodatkowo naliczanym zużyciem. Średnia suma czasu dwóch ról w historycznej turze wynosi 32,879 s. Statystyki łączne w tabeli dotyczą pojedynczych wywołań, nie latencji całych tur. p95 obliczono metodą nearest rank; przy siedmiu próbach oznacza maksimum próbki.

Dla B/C/D input/output/reasoning/cache read/write są **niedostępne**. Jedyna próbka 79 ms daje arytmetycznie średnią, medianę i p95 po 79 ms, lecz mierzy czas **awarii transportu**, nie generowania odpowiedzi Luny. Nie można użyć jej do porównania szybkości modeli. Sol i Mini nie były wywołane.

## 5. Symulacja na tokenach Astry — nie wynik nowych modeli

Poniższe wartości pochodzą z niezmienionego preflightu. Zakładają historyczne tokeny Astry i rozkład cache, przeliczone według zamrożonych stawek innych modeli. Nie potwierdzają kosztów nowych odpowiedzi.

| Wariant | Klasyfikator USD | Facylitator USD | 7 tur USD | Symulowana oszczędność |
|---|---:|---:|---:|---:|
| A | 0,5784855 | 0,8950890 | 1,4735745 | 0% |
| B | 0,005784855 | 0,178202400 | 0,183987255 | 87,51% |
| C | 0,005784855 | 0,064786800 | 0,070571655 | 95,21% |
| D | 0,005784855 | 0,008950890 | 0,014735745 | 99,00% |

Liniowe projekcje: **koszt / pozostała kwota z hipotetycznych 0,50 USD**. A bazuje na pomiarze historycznym; B/C/D wyłącznie na symulacji. Brak nowych projekcji opartych na pomiarze kandydatów.

| Wariant | 5 tur | 7 tur | 10 tur |
|---|---:|---:|---:|
| A | 1,05255 / −0,55255 | 1,47357 / −0,97357 | 2,10511 / −1,60511 |
| B | 0,13142 / 0,36858 | 0,18399 / 0,31601 | 0,26284 / 0,23716 |
| C | 0,05041 / 0,44959 | 0,07057 / 0,42943 | 0,10082 / 0,39918 |
| D | 0,01053 / 0,48947 | 0,01474 / 0,48526 | 0,02105 / 0,47895 |

Pozostała kwota nie jest marżą. Nie obejmuje Action Planu, infrastruktury, podatków, płatności i wsparcia. Skalowanie średniej nie uwzględnia wzrostu kontekstu ani zmienności output/reasoning/cache. Suma B+C+D nie jest kosztem eksperymentu, bo wielokrotnie uwzględnia wspólnego klasyfikatora.

## 6. Replay i niezmienność

Po zatrzymaniu wykonano wyłącznie lokalnie:

```sh
node experiments/engine2-light-model-ab/cli.mjs replay --run experiments/engine2-light-model-ab/runs/paired-first-live
```

Wynik: **replayed: 1, planned: 33, incomplete: 32, unsettled: 1, complete: false**. Odtworzono i sprawdzono zapis jednej nieudanej próby oraz niezmienione wiadomości/stany pamięci. Nie było surowej decyzji do ponownego zastosowania admission. Nie jest to replay 33 odpowiedzi ani pełny PASS LIVE.

Porównanie SHA-256 **3785 istniejących plików** w `src/`, `server/`, `tests/`, `experiments/` i `docs/` przed uruchomieniem i po nim: **zero zmian lub usunięć**. Zachowano historyczne źródła, preflight, prompty, kontrakty, klasyfikator, facylitator i pozostałe silniki. Dodano tylko zgodę, nowy katalog przebiegu i niniejszy raport.

## 7. Artefakty i anonimowa ocena

Katalog przebiegu: `experiments/engine2-light-model-ab/runs/paired-first-live/`.

- `manifest.json`: niezmieniony zakres i kopia zgody.
- `summary.json`: zatrzymanie, nieznany koszt, niekompletne warianty.
- `control/light_3c6762803f876d3fcd9e424ddd6b247de0f8bfcbb92ed6739fff0ade3f2171be.json`: trwały ledger i zachowana rezerwa.
- `vclamp-classifier-1--gpt-6-luna/{before,after,result}.json` oraz `sessions/`: stan i diagnostyka nieudanej próby. Brak odpowiedzi API, dlatego brak `wire.json`.
- Arkusze dla recenzenta: `blind-review/review.md` i `blind-review/review.json`.
- Prywatne mapowanie: `blind-review/private-key.DO-NOT-SHARE.json`. Nie udostępniać recenzentowi przed zakończeniem ocen.

Arkusze zawierają **15 kart: 14 historycznych odpowiedzi Astry i 1 kartę awarii bez odpowiedzi**. Nie ma 47 odpowiedzi; brakujące 32 karty kandydatów nie zostały sfabrykowane. Zachowano przygotowane wagi i kryteria. Wszystkie pola manualnych ocen i recenzenta są puste, nie uruchomiono dodatkowego oceniającego LLM.

Można potwierdzić zatrzymanie po awarii, zachowanie stanu, brak nowych operacji pamięci i dostępność 14 historycznych odpowiedzi do oceny. **Nie ma nowych obserwacji jakości klasyfikacji ani facylitacji kandydatów.** Kompletność, korekty, interpretacje, wartość pytań, problemy i readiness wymagają człowieka oraz brakujących odpowiedzi. Także Astra pozostaje referencją podlegającą ocenie, nie automatycznym gold standardem.

## 8. Wniosek

Nie można wybrać zwycięzcy A/B/C/D ani porównać rzeczywistych kosztów i latencji nowych modeli. Mechanizm bezpieczeństwa zatrzymał zakres zgodnie z wymaganiem użytkownika. Nie wykonano drugiego płatnego przebiegu ani obejścia blokady istniejącego katalogu.

Przed ewentualnym przyszłym badaniem potrzebne jest rozpoznanie dostępności transportu w dozwolonym środowisku i rozliczenie nieznanej próby, a następnie osobna decyzja o dalszym wykonaniu. Nie usuwać katalogu ani nierozliczonej pozycji, aby wymusić ponowienie. Obecne uprawnienia tej sesji nie pozwalają na eskalację poza sandbox. Nie wdrożono konfiguracji modeli, nie zmieniono cen i nie rozpoczęto E2E.
