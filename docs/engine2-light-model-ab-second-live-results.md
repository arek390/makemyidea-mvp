# Engine 2 Light Model A/B — wyniki drugiego LIVE

Analiza offline, 2026-10-12. Źródło: `experiments/engine2-light-model-ab/runs/paired-second-live/`. **33/33 wywołania zakończone na poziomie transportu; koszt według usage: 0,270624045 USD. Replay 33/33. Admission odrzuciło jedną aktualizację problemu GPT-5.4 Mini.** Nie wykonano nowych wywołań API ani ocen człowieka.

## 1. Kompletność i zgodność zakresu

Potwierdzono 33 katalogi prób z `before.json`, `after.json`, `result.json`, `wire.json` i zapisanym stanem sesji; 33 różne call ID i response ID. W ledgerze wszystkie 33 mają `completed`, znane usage i koszt. Nie ma brakujących prób, timeoutów, błędów API/transportu, nieznanych kosztów, nierozliczonych rezerw ani prób zablokowanych. `summary.status` to `completed`, `stopReason` to null.

| Zakres | Liczba | Model rzeczywiście zwrócony |
|---|---:|---|
| Główne klasyfikacje | 7 | `gpt-6-luna` |
| Facylitacje B | 7 | `gpt-6.1-sol` |
| Facylitacje C | 7 | `gpt-5.4-mini-2026-03-17` |
| Facylitacje D | 7 | `gpt-6-luna` |
| Dodatkowe klasyfikacje | 5 | `gpt-6-luna` |

Snapshot Mini należy do zamrożonej listy dozwolonych odpowiedzi dla aliasu `gpt-5.4-mini`. Wszystkie wire mają status `completed` i tier `default`. Astra pozostała wyłącznie historyczną referencją 14 odpowiedzi; nie wywołano jej ponownie.

Aktualne `prepareSpec()` odtworzyło zapisany manifest o scopeHash `ec9790c554f1f131745cb9c1582e70755905c46adf68db66576b97aedc089294`. Sprawdzono kopię zgody przez `verifyApproval()`: limit 1,34 USD, dokładny katalog i 33 wywołania. Requesty, hashe, prompty, schema, reasoning medium, limity oraz kryteria pozostają zgodne z przygotowaniem. Nie wprowadzano korekt odpowiedzi ani dodatkowych prób.

Replay wykonany lokalnie:

```sh
node experiments/engine2-light-model-ab/cli.mjs replay --run experiments/engine2-light-model-ab/runs/paired-second-live
```

Wynik: `replayed: 33`, `planned: 33`, `incomplete: []`, `unsettled: []`, `complete: true`. Sprawdzono rzeczywiste admission, stany, diagnostykę, ledger, oryginalne wire i rozliczenia. Ponownie obliczone podsumowania i warianty są identyczne z zapisanym `summary.json`. Replay potwierdza odtwarzalność, nie jakość semantyczną.

## 2. Rzeczywisty koszt eksperymentu

Koszt obliczono niezależnie arytmetyką dziesiętną z 33 oryginalnych usage i zamrożonych stawek; wynik zgadza się z ledgerem. To rachunek według danych API, bez dostępu do faktury dostawcy. Reasoning jest częścią output i nie jest naliczany ponownie.

| Składnik | USD |
|---|---:|
| 7 wspólnych klasyfikacji Luna | 0,006793855 |
| 7 facylitacji Sol | 0,174262400 |
| 7 facylitacji Mini | 0,078021750 |
| 7 facylitacji Luna | 0,009410890 |
| Razem 28 głównych prób | **0,268488895** |
| 5 dodatkowych klasyfikacji Luna | 0,002135150 |
| Faktyczny wydatek drugiego przebiegu | **0,270624045** |
| Niewykorzystana część limitu 1,34 USD | **1,069375955** |

Nie sumowano kosztów wariantów B+C+D jako wydatku eksperymentu: dawałoby to dwukrotne dodatkowe naliczenie wspólnych siedmiu klasyfikacji. Koszt historycznej Astry także nie jest nowym wydatkiem.

Wcześniejszy `paired-first-live` nadal ma nieznany koszt i rezerwę 0,005056875 USD. Drugi przebieg jej nie rozlicza. Nowy znany koszt + zachowana stara rezerwa to **0,275680920 USD** ekspozycji księgowej, nie potwierdzony łączny rachunek obu przebiegów.

## 3. A/B/C/D: pomiar względem symulacji

Warianty oznaczają koszt 7 klasyfikacji + 7 facylitacji na sparowanych, zamrożonych checkpointach. Nie są czterema nowymi naturalnymi rozmowami. A to historyczny pomiar Astry/Astry, B = Luna/Sol, C = wspólna Luna/Mini, D = wspólna Luna/Luna.

| Wariant | Klasyfikator USD | Facylitator USD | Zmierzona suma 7 tur USD | Wcześniejsza symulacja USD | Różnica względem symulacji | Oszczędność wobec A |
|---|---:|---:|---:|---:|---:|---:|
| A | 0,578485500 | 0,895089000 | **1,473574500** | 1,473574500 | 0% | 0% |
| B | 0,006793855 | 0,174262400 | **0,181056255** | 0,183987255 | −0,002931000 / −1,59% | 87,71% |
| C | 0,006793855 | 0,078021750 | **0,084815605** | 0,070571655 | +0,014243950 / +20,18% | 94,24% |
| D | 0,006793855 | 0,009410890 | **0,016204745** | 0,014735745 | +0,001469000 / +9,97% | 98,90% |

Symulacja stosowała output i cache Astry do innych stawek. Rzeczywiste różnice mają konkretną podstawę w usage:

- Klasyfikator Luna wygenerował 4828 output zamiast historycznych 2810; przy takim samym input i cache zwiększa to jego koszt wobec symulacji o **0,001009 USD**. Reasoning wzrósł z 346 do 2858, natomiast output poza reasoning spadł z 2464 do 1970. Większy koszt nie oznacza automatycznie dłuższej odpowiedzi użytkowej ani lepszej jakości.
- Sol wygenerował 6910 output zamiast 7304, co zmniejszyło koszt facylitatora o **0,00394 USD**. Po doliczeniu różnicy wspólnego klasyfikatora B jest o 0,002931 USD tańszy od symulacji.
- Mini wygenerował 11134 output zamiast 7304. Dodatkowy output kosztuje **0,017235 USD**, a większy cache read (14080 zamiast 8154) oszczędza **0,00400005 USD** względem symulacji. Z różnicą klasyfikatora daje to wzrost C o 0,01424395 USD. 6747 tokenów output Mini to reasoning.
- Facylitator Luna wygenerował 8224 zamiast 7304 output, podnosząc koszt o **0,00046 USD**; wraz z klasyfikatorem daje to wzrost D o 0,001469 USD.

## 4. Usage i cache

| Składnik | Input | Output | W tym reasoning | Cache read | Cache write |
|---|---:|---:|---:|---:|---:|
| A: klasyfikator historyczny | 50 626 | 2 810 | 346 | 16 938 | 33 667 |
| A: facylitator historyczny | 49 897 | 7 304 | 966 | 8 154 | 41 722 |
| Wspólny klasyfikator Luna | 50 626 | 4 828 | 2 858 | 16 938 | 33 667 |
| B: facylitator Sol | 49 897 | 6 910 | 922 | 8 154 | 41 722 |
| C: facylitator Mini | 49 897 | 11 134 | 6 747 | 14 080 | 0 |
| D: facylitator Luna | 49 897 | 8 224 | 3 249 | 8 154 | 41 722 |
| Supplements Luna | 19 638 | 2 608 | 1 383 | 14 115 | 5 508 |
| **Nowy eksperyment, 33 próby** | **219 955** | **33 704** | **15 159** | **61 441** | **122 619** |

Łączne nowe input+output: **253 659 tokenów**. Cache jest podzbiorem input; nie należy dodawać tych kolumn do całkowitej liczby tokenów. W tym przebiegu oryginalne wire Mini raportują cache write = 0; nie jest to brak pomiaru zastąpiony zerem.

Sumy odpowiadające wariantom, z alokacją wspólnego klasyfikatora do każdego wariantu:

| Wariant | Input | Output | Reasoning | Cache read | Cache write |
|---|---:|---:|---:|---:|---:|
| A | 100 523 | 10 114 | 1 312 | 25 092 | 75 389 |
| B | 100 523 | 11 738 | 3 780 | 25 092 | 75 389 |
| C | 100 523 | 15 962 | 9 605 | 31 018 | 33 667 |
| D | 100 523 | 13 052 | 6 107 | 25 092 | 75 389 |

## 5. Latencja

Czas od utworzenia pierwszej rezerwacji do zakończenia ostatniego call: **407,166 s (6 min 47,166 s)**, od `2026-10-12T14:09:58.637Z` do `2026-10-12T14:16:45.803Z`. Suma 33 zapisanych czasów wywołań: **394,385 s**; różnica obejmuje lokalną obsługę między próbami. Nie jest to czas naturalnej rozmowy ani pomiar UI.

| Grupa wywołań | n | Średnia s | Mediana s | p95 s |
|---|---:|---:|---:|---:|
| A: klasyfikator Astra | 7 | 9,594 | 7,389 | 17,768 |
| A: facylitator Astra | 7 | 23,285 | 22,559 | 27,861 |
| Wspólny klasyfikator Luna | 7 | 8,444 | 7,346 | 15,333 |
| B: facylitator Sol | 7 | 19,928 | 20,423 | 22,797 |
| C: facylitator Mini | 7 | 11,089 | 11,122 | 15,743 |
| D: facylitator Luna | 7 | 12,444 | 12,040 | 16,390 |
| Supplements Luna | 5 | 6,209 | 7,294 | 8,807 |
| Wszystkie nowe wywołania | 33 | 11,951 | 11,122 | 20,967 |

Po połączeniu próbek obu ról, statystyki **pojedynczych wywołań** wariantów (średnia / mediana / p95): A 16,440 / 18,260 / 27,861 s; B 14,186 / 15,737 / 22,797 s; C 9,767 / 9,652 / 15,743 s; D 10,444 / 9,756 / 16,390 s. Nie są to statystyki całych tur.

Suma średnich obu ról odpowiada 32,879 s dla A, 28,373 s dla B, 19,533 s dla C i 20,888 s dla D. Jest pomocniczym oszacowaniem sekwencyjnego czasu modeli, bez UI, użytkownika i lokalnych zapisów. p95 liczone nearest rank przy n=7 oznacza maksimum próby; próbka jest zbyt mała do stabilnego porównania ogonów latencji. Astra była wykonywana wcześniej, przy innym obciążeniu dostawcy. Nie symulowano wcześniej latencji nowych modeli.

## 6. Admission — jeden rzeczywisty błąd referencji

Klasyfikator: **12/12 wyników admission completed**, zero odrzuceń, błędów i zgłoszeń `unclassified`. Diagnostyka sumaryczna: 32 nowe rekordy, 8 rozpoznanych i zastosowanych korekt, 1 wycofany rekord oraz 1 zamknięte wyjaśnienie. Są to zliczenia z niezależnych stanów prób, nie przyrost jednej rozmowy. `completenessVerified: false` w każdym wyniku: brak technicznych odrzuceń nie potwierdza kompletności ekstrakcji. Zero zgłoszonych duplikatów nie jest semantycznym dowodem braku duplikatów.

Facylitator: 21 poprawnie odebranych odpowiedzi, **20 proponowanych zmian: 19 zastosowanych (3 add, 16 update), 1 odrzucona**. Jedna odpowiedź, `vclamp-facilitator-5--gpt-5.4-mini`, miała legalne `changes: []`, zatem nie aktualizowała pamięci problemów. Wszystkie 19 zastosowanych zmian deklarowało `needs_exploration`; nie dowodzi to właściwego momentu gotowości.

Odrzucenie dotyczy `vclamp-facilitator-4--gpt-5.4-mini/result.json`, operacji index 0:

- `op: update`, `targetId: 927e80bb-683c-406a-b514-2e3e62163ac7`, `kind: problem`, `readiness: needs_exploration`.
- Model proponował dopisanie, że papier Fuji jest jednorazowy po obciążeniu i że skaner nie powoduje odbarwienia, wraz z aktualizacją brakujących informacji o procedurze prób.
- `sourceMessageIds` modelu: `335dd8ef-75f5-417e-bbe0-19c76f004615`, **`a7c08d03-2ce0-400a-a077-9ecc59129fe0`**, `6a4fe71e-1744-476f-a09e-615a2f6fce2d`.
- Pierwszy i trzeci ID wskazują istniejące wypowiedzi użytkownika. Drugi **nie istnieje** w stanie przed. Prawdziwy ID trzeciej wypowiedzi to `a7c08d03-1927-4149-a4ef-b674fa6c22fe`; w historii istnieje też odpowiedź asystenta `afb31de3-2ce0-400a-a077-9ecc59129fe0`. Błędny ID łączy początek jednego identyfikatora z resztą drugiego; taki kształt można potwierdzić, ale wewnętrznej przyczyny generacji nie znamy.
- Target problemu istnieje i nie jest wycofany. `admitProblems()` w `experiments/engine2-light-phase2b/problems.mjs` wymaga, aby wszystkie źródła istniały i należały do użytkownika. **`INVALID_USER_SOURCE` to prawidłowe odrzucenie wadliwej referencji modelu**, nie defekt backendu ani błąd transportu.

Wpływ: cała ta aktualizacja problemu nie została zastosowana; jego `items` przed i po są identyczne, w tym stary punkt `missing` o znaczeniu odbarwienia przez skaner. Tekst `reply` i metadane pytania zachowano w receipt niezależnie od odrzuconej operacji. Odpowiedź słowna uwzględniała korektę, ale **pamięć problemu jej nie otrzymała**. Surowa pełna operacja pozostaje w `result.json` oraz anonimowej karcie admission; niczego nie poprawiono.

Późniejsze checkpointy są zamrożone z historii Astry i nie dziedziczą tej nieudanej aktualizacji Mini. Nie można uznać późniejszego poprawnego stanu wejściowego za recovery tego błędu ani zmierzyć tutaj jego skutków w długiej naturalnej rozmowie.

## 7. Projekcje 5/7/10 tur

Liniowo przeskalowany koszt sparowanego pomiaru 7 tur; zapis **koszt / kwota pozostająca z hipotetycznych 0,50 USD**:

| Wariant | 5 tur | 7 tur | 10 tur |
|---|---:|---:|---:|
| A | 1,05255 / −0,55255 | 1,47357 / −0,97357 | 2,10511 / −1,60511 |
| B | 0,12933 / 0,37067 | 0,18106 / 0,31894 | 0,25865 / 0,24135 |
| C | 0,06058 / 0,43942 | 0,08482 / 0,41518 | 0,12117 / 0,37883 |
| D | 0,01157 / 0,48843 | 0,01620 / 0,48380 | 0,02315 / 0,47685 |

To nie prognoza rosnącego kontekstu i nie marża: nie uwzględnia Action Planu, infrastruktury, podatków, płatności, wsparcia ani dodatkowych błędów. Wariant C obejmuje koszt odrzuconej zmiany; nie odjęto zapłaconego wywołania z powodu jego błędu jakościowego.

## 8. Anonimowe arkusze jakości

Harness utworzył oryginalne arkusze w `runs/paired-second-live/blind-review/`. Zweryfikowano **47 unikalnych kart: 14 historycznych Astry + 33 nowe**, w tym 19 klasyfikacji i 28 facylitacji. Każdą kartę porównano z odpowiednim oryginalnym raw, wiadomością użytkownika, stanem przed/po, admission i zamrożonymi oczekiwaniami. Wagi odpowiadają `CRITERIA`; w plikach recenzenta nie występują nazwy modeli ani pola ujawniające model/reference. Wszystkie oceny, recenzent, data i `auxiliaryLLM` pozostają puste.

Przygotowano odrębne kopie do przekazania człowiekowi, bez zmiany źródłowych arkuszy:

- [review.md](../experiments/engine2-light-model-ab/reviews/paired-second-live/review.md) — formularze;
- [review.json](../experiments/engine2-light-model-ab/reviews/paired-second-live/review.json) — pełny kontekst, stany i admission;
- [README.md](../experiments/engine2-light-model-ab/reviews/paired-second-live/README.md) — instrukcja oceniania.

Prywatny klucz pozostaje wyłącznie w `experiments/engine2-light-model-ab/runs/paired-second-live/blind-review/private-key.DO-NOT-SHARE.json`. Nie przekazywać go ani niniejszego raportu ekonomicznego recenzentowi przed zakończeniem ocen. Nie publikujemy mapy anonimowych ID do modeli. Styl, daty i znajomość wcześniejszej rozmowy mogą umożliwić rozpoznanie odpowiedzi; usunięcie etykiet nie gwarantuje pełnego zaślepienia.

Ocena ma rozróżniać błędy krytyczne, drugorzędne, N/A z uzasadnieniem i puste pola. Poprawna parafraza nie jest błędem; liczba rekordów nie zastępuje sprawdzenia pokrycia znaczeń. Szczególnej kontroli wymagają korekta Fuji i faktycznie zastosowany stan w turze 4, sens pustych zmian w turze 5, wartość kolejnych pytań, zachowanie ograniczeń, ekstrakcja supplements oraz zasadność pozostawania przy `needs_exploration`.

## 9. Ograniczenia i dalsza decyzja

Potwierdzono kompletność techniczną, koszt, usage, opóźnienia i jeden błąd referencji Mini z rzeczywistą utratą proponowanej aktualizacji. **Nie przeprowadzono manualnej oceny 47 odpowiedzi i nie wybrano zwycięzcy.** Cena D jest najniższa w tym zakresie, ale nie daje podstaw do jego akceptacji produktowej. Wszystkie B/C/D zależą od jakości wspólnej pamięci Luny.

Badanie obejmuje jedną rozmowę techniczną, pięć dodatkowych przypadków pamięci i jedną próbę na wejście/model, bez przedziałów ufności. Facylitatory otrzymują historyczną pamięć Astry, a nie wyniki Luny z tego przebiegu. Nie sprawdzono propagacji błędów, adaptacji pytań do rzeczywistych odpowiedzi użytkownika ani jakości kompletnej konfiguracji end-to-end. Historyczna Astra nie jest automatyczną odpowiedzią wzorcową.

Następny krok to niezależne wypełnienie przygotowanych arkuszy i sprawdzenie wcześniej ustalonych bramek jakości, w tym zerowej tolerancji krytycznych błędów pamięci i bezpodstawnej gotowości. Dopiero wtedy można rozważyć osobno autoryzowany test naturalnej rozmowy. Nie uruchomiono takiego testu ani LLM-as-judge.

Podczas analizy nie zmieniono żadnego wcześniejszego pliku, aplikacji, modelu ani danych. Kontrola SHA-256 obejmuje 3973 istniejące pliki w `src/`, `server/`, `tests/`, `experiments/`, `docs/`. Dodano wyłącznie niniejszy raport i trzy pliki kopii/instrukcji dla recenzenta.
