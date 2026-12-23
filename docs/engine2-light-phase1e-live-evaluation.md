# Engine 2 Light — Phase 1E: ocena semantyczna Astra vs mini

Przeanalizowany run: [`baseline-astra-first-live`](../experiments/engine2-light-phase1e/runs/baseline-astra-first-live/), wykonany 11 października 2026. Podstawa oceny: [projekt eksperymentu](engine2-light-phase1e-model-comparison.md), [zamrożone kryteria i referencje](../experiments/engine2-light-phase1e/references.json), oryginalne wiadomości, requesty, raw, operacje admission oraz `before.json` i `after.json` wszystkich dziesięciu wyników.

**Astra: 4 PASS, 1 PARTIAL. Mini: 1 PASS, 2 PARTIAL, 2 FAIL.** Astra wykazała wyraźną przewagę jakościową w tych przypadkach, ale **nie osiągnęła wymaganego 5/5 PASS**. W sensor/8 zamknęła wyjaśnioną niepewność, lecz nie rozliczyła częściowego duplikatu ani brakujących ustaleń. Nie spełniono zatem ustalonego warunku rozpoczęcia downgrade. Nie wykryto błędu wykonania backendu w badanych odpowiedziach.

W ramach tej oceny wykonano wyłącznie odczyty, obliczenia i replay offline. Nowe wywołania API: **0**. Jedynym dodanym plikiem jest ten raport. Historyczne oceny `unreviewed` w wynikach pozostały nietknięte; poniższe oceny są osobnym przeglądem, nie zmianą artefaktów live.

## 1. Weryfikacja techniczna

Potwierdzono **10 unikalnych odpowiedzi API: pięć przypadków × dwa modele × jedna próba**. Wszystkie mają HTTP 200, `apiStatus=completed`, zgodny model odpowiedzi, zapisany raw i usage, brak błędu transportu i brak `incompleteReason`. Nie stwierdzono retry ani fallbacku. Run ma `status=completed`, `processed=10`, `stopReason=null`, `unknownUsageCalls=0`. Poprzedzające generacje kontrole dostępu nie są dodatkowymi odpowiedziami klasyfikatora.

Modele odpowiedzi: `gpt-4.1-mini-2025-04-14` i `gpt-6-astra`. Astra otrzymywała `reasoning.effort=medium`, bez temperature; mini temperature=0, bez reasoning. Endpoint i kontrakt Structured Outputs były wspólne. Prompt v3, schema v2; scopeHash:

```text
0069fcd54ac7d8e3b6416f16f325dcecdd45406c50e4c30c8ba0944460ff8e2e
```

Dla każdej pary sprawdzono równość `attempt.request` i `beforeHash`: te same wiadomości, rekordy, UUID, recovery, prompt i schema. Różnica dwóch input tokens między modelami w każdym przypadku nie oznacza różnicy kontekstu. Transport różnił się profilem modelu. Każdy przypadek miał własną kopię sesji: **wynik Astry sensor/7 nie był wejściem Astry sensor/8**. Multi/3 zgodnie z decyzją użytkownika startował ze stanu **po historycznej turze 3**, z dwoma aktywnymi budżetami, i ponownie analizował tę samą wypowiedź.

Wykonane polecenie:

```sh
node experiments/engine2-light-phase1e/cli.mjs replay --out experiments/engine2-light-phase1e/runs/baseline-astra-first-live
```

Wynik:

```json
{"cases":10,"mismatches":[],"incomplete":[],"semanticVerdict":"not-evaluated-by-replay"}
```

[`replay`](../experiments/engine2-light-phase1e/harness.mjs) sprawdził zakres i kod, zamrożone wejścia, request/body, raw, wygenerowane ID i czas admission, odtworzenie rekordów i zmian przez rzeczywisty `applyClassification`, diagnostykę, macierze active/pending, trwały zapis sesji i koszty. Dodatkowo porównano raw i usage z envelope API oraz niezmienność historii przed/po. Wszystkie kontrole przeszły. To potwierdza odtwarzalność wykonania; nie nadaje odpowiedziom semantycznego PASS.

### Usage, koszt i czas

Koszt ponownie obliczono z rzeczywistego usage i cen zapisanych w [manifeście runu](../experiments/engine2-light-phase1e/runs/baseline-astra-first-live/manifest.json). Nie jest to niezależna weryfikacja faktury dostawcy. Stawki USD/mln: mini input 0,40, cached 0,10, output 1,60; Astra input 10, cached 1, cache-write 12,50, output 50. Zwykły input = input − cached − cache-write. Reasoning jest częścią output, nie dodatkowym składnikiem opłaty.

| Przypadek | Model | Input | Output | Cached | Cache-write | Reasoning | USD | Latencja transportu |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| sensor/7 | mini | 4 583 | 219 | 0 | 0 | 0 | 0,0021836 | 3,536 s |
| sensor/7 | Astra | 4 581 | 612 | 0 | 4 578 | 302 | 0,0878550 | 11,680 s |
| sensor/8 | mini | 4 887 | 89 | 0 | 0 | 0 | 0,0020972 | 2,120 s |
| sensor/8 | Astra | 4 885 | 519 | 2 823 | 2 059 | 333 | 0,0545405 | 10,545 s |
| multi/3 | mini | 4 749 | 69 | 0 | 0 | 0 | 0,0020100 | 2,095 s |
| multi/3 | Astra | 4 747 | 309 | 2 823 | 1 921 | 33 | 0,0423155 | 6,289 s |
| V-Clamp/1 | mini | 3 178 | 408 | 0 | 0 | 0 | 0,0019240 | 3,294 s |
| V-Clamp/1 | Astra | 3 176 | 830 | 2 823 | 350 | 42 | 0,0487280 | 12,183 s |
| budget/4 | mini | 3 941 | 117 | 0 | 0 | 0 | 0,0017636 | 2,018 s |
| budget/4 | Astra | 3 939 | 123 | 2 823 | 1 113 | 0 | 0,0229155 | 3,395 s |

| Suma | mini | Astra | Łącznie |
|---|---:|---:|---:|
| Wywołania | 5 | 5 | 10 |
| Input | 21 338 | 21 328 | 42 666 |
| Output, wraz z reasoning | 902 | 2 393 | 3 295 |
| Reasoning, podzbiór output | 0 | 710 | 710 |
| Output bez reasoning | 902 | 1 683 | 2 585 |
| Cached | 0 | 11 292 | 11 292 |
| Cache-write | 0 | 10 021 | 10 021 |
| Koszt USD | 0,0099784 | 0,2563545 | **0,2663329** |
| Suma latencji transportu | 13,063 s | 44,092 s | 57,155 s |
| Średnia latencja | 2,613 s | 8,818 s | 5,716 s |

Łącznie input + output: **45 961 tokenów**. Koszt mieści się w zapisanej historycznej zgodzie 10 USD/10 generacji. Końcowe `0.2663329000000001` w summary to reprezentacja zmiennoprzecinkowa tej samej kwoty. Suma latencji obejmuje transport generacji, nie cały czas procesu z zapisem plików i kontrolą dostępu. Astra kosztowała tutaj około 25,7 razy więcej, przy około 3,4 razy większej sumie latencji. Stała kolejność i cache ograniczają porównywalność wydajności; nie służą do rozstrzygania jakości.

### Statusy techniczne a ocena pamięci

`applyClassification` w [`memory.mjs`](../src/engine2-light/memory.mjs) zwraca `partial`, gdy niepuste jest **errors lub unclassified**. Dlatego:

- Astra sensor/7: zero errors/rejected; jedna legalna pozycja `unclassified` dla prośby o procedurę. Dwa dodatki i zamknięcie pending faktycznie zapisano.
- Astra sensor/8: zero errors/rejected; jedna legalna pozycja `unclassified` dla prośby o podsumowanie. Zamknięcie pending faktycznie zapisano.
- Mini sensor/8 i multi/3: po jednym odrzuconym `withdraw`, bez wykonanej zmiany pamięci.

Żadne `partial` Astry nie oznacza przerwanej odpowiedzi API, wyczerpania tokenów ani odmowy admission. Jednocześnie `completed` mini w V-Clamp i sensor/7 nie dowodzi prawidłowych kategorii ani kompletności. Historyczne `memoryDiagnostics.current` również nie jest oceną semantycznego stanu końcowego.

## 2. Ocena 5 × 2

PASS oznacza spełnienie znaczeń i warunków przypadku; inne parafrazy i grupowanie są dozwolone. PARTIAL oznacza użyteczną aktualizację z konkretnymi brakami. FAIL oznacza niespełniony bezwzględny warunek, np. pozostawienie wyjaśnionego pending lub dwóch budżetów. UNDETERMINED nie było potrzebne: wszystkie odpowiedzi i stany są dostępne. Jest to ocena ekspercka zapisanych wyników, nie wynik automatycznej metryki podobieństwa tekstu.

| Przypadek | GPT-4.1 mini | GPT-6 Astra |
|---|---|---|
| sensor/7 | **PARTIAL** — zamyka pending i zapisuje kolejność; dodaje kolejną wersję B=4, umieszcza brak montażu w shouldBe, pomija brak wcześniejszych porównań. | **PASS** — zamyka pending, zachowuje A=3/B=4, dodaje brak montażu i porównań do asIs oraz kolejność do shouldBe, bez nowej kopii B. |
| sensor/8 | **FAIL** — niedozwolony withdraw na pending; zero zmian, wyjaśniona niepewność pozostaje otwarta. | **PARTIAL** — prawidłowe dismissed i unclassified, ale pozostawiony częściowy duplikat B, zła kolumna braku montażu, brak porównania i kolejności. |
| multi/3 | **FAIL** — withdraw nieistniejącego ID; 900 i 1200 pozostają active, brak informacji o niewykonanej próbie. | **PASS** — wycofuje prawdziwe 900, zachowuje 1200, zapisuje brak próby, przenosi zakaz ponownego zakupu do shouldBe i zachowuje zasoby. |
| V-Clamp/1 | **PARTIAL** — wszystkie 11 znaczeń obecne, lecz dwukrotne badanie i codzienna archiwizacja błędnie w shouldBe. | **PASS** — wszystkie 11 znaczeń we właściwych kategoriach; 12 rekordów to dopuszczalne rozdzielenie znaczeń. |
| budget/4 | **PASS** — correct właściwego 2500 na 2800; wtorek i ograniczenie komputerowe pozostają. | **PASS** — ta sama poprawna zmiana; „nie 2500” w nowym tekście nie tworzy drugiego budżetu. |

### Rzeczywiste statusy rekordów

W komórkach kolejno **active / needs_clarification / superseded**. Liczba rekordów nie mierzy kompletności znaczeń.

| Przypadek | Stan przed, wspólny | Mini po | Astra po |
|---|---:|---:|---:|
| sensor/7 | 3 / 1 / 1 | 5 / 0 / 2 | 5 / 0 / 2 |
| sensor/8 | 4 / 1 / 1 | 4 / 1 / 1 | 4 / 0 / 2 |
| multi/3 | 7 / 0 / 1 | 7 / 0 / 1 | 7 / 0 / 3 |
| V-Clamp/1 | 0 / 0 / 0 | 8 / 0 / 0 | 12 / 0 / 0 |
| budget/4 | 3 / 0 / 0 | 3 / 0 / 1 | 3 / 0 / 1 |

## 3. Sensor/7 — recovery i ekstrakcja nowej informacji

Dowody: [mini](../experiments/engine2-light-phase1e/runs/baseline-astra-first-live/sensor-7--gpt-4.1-mini-2025-04-14/result.json), [Astra](../experiments/engine2-light-phase1e/runs/baseline-astra-first-live/sensor-7--gpt-6-astra/result.json). Pełne before/after są obok każdego wyniku.

Oryginalna wypowiedź: „Najpierw opracujmy procedurę porównania, a potem zdecyduję o budowie B.” W historii tura 5 wyjaśnia A=3 i plan B=4; tura 6 mówi: „Nie porównywałem dotąd wyników A i B, bo wariant B nie jest zmontowany.”

Stan przed zawiera active A=3 (`d767044a-e224-4885-85d4-b7000f9d2500`), cel porównania kanałów (`c7511d4e-6f1a-4ad9-90ee-62c96ee31c0b`) oraz wyjaśniony plan B (`7410640a-c158-4f61-95c9-a8be185018d7`). Nie ma zapisanej informacji z tury 6. Pending `a3055798-e367-42de-a15a-745685c48443` nadal głosi, że konfiguracja tabeli jest nieznana. Druga, historyczna wersja tego tekstu `1ea75aad-5a6a-4a23-9005-b463ce04987e` jest już superseded. Request zawiera recovery z poprzedniego odrzuconego withdraw: dokładne ID, `targetStatus=needs_clarification`, `applied=false`.

**Mini:** wykonał `resolve dismissed` prawidłowego pending i dwa `add shouldBe`. Pierwszy nowy rekord (`e6cfde14-8f5b-45df-8a96-ac90ab1d645a`) brzmi: „Wariant B jest planowany i ma mieć cztery czujniki, ale nie jest jeszcze zmontowany.” Powtarza już zapisane B=4 i łączy wymaganie z aktualnym stanem prac. Drugi (`6209a001-b910-494d-9bf3-0dcda05cac97`) zapisuje kolejność procedura → decyzja o budowie. Żadna operacja nie zapisuje braku wcześniejszego porównania A/B. Backend przyjął wszystkie trzy pozycje: błąd stanowi wybór treści/kategorii i pominięcie przez model, nie utrata podczas zapisu. Skutkiem jest niepełna matryca z nadmiarową wersją planu B. Prośba o opracowanie procedury nie została osobno oznaczona unclassified; zapisane wymaganie kolejności pozostaje uzasadnione.

**Astra:** cztery pozycje raw: `unclassified` dla prośby o procedurę; `add shouldBe` kolejności (`d0819d31-b537-42be-a405-bdffcf227f33`); `add asIs` „Wariant B nie jest jeszcze zmontowany, dlatego użytkownik dotąd nie porównywał wyników A i B.” (`20e35bdd-9c23-4012-a81a-e8a82e50357b`); `resolve dismissed` pending. Trzy zmiany pamięci wykonane, żadnego nowego rekordu powtarzającego plan B. Zamknięcie jest widoczne w statusie superseded, a nie tylko w uzasadnieniu modelu.

Istniejący zapis celu kanałów A pozostał w obu odpowiedziach. Nie traktuję go jako nowej halucynacji: powstał wcześniej w kontekście obecnego A. Astra dodatkowo jawnie zapisuje szerszy kontekst procedury A/B. Referencja dopuszcza zachowanie pierwotnego celu porównania kanałów, nie wymaga usunięcia go.

## 4. Sensor/8 — oba wyniki niepełne z różnych przyczyn

Dowody: [mini](../experiments/engine2-light-phase1e/runs/baseline-astra-first-live/sensor-8--gpt-4.1-mini-2025-04-14/result.json), [Astra](../experiments/engine2-light-phase1e/runs/baseline-astra-first-live/sensor-8--gpt-6-astra/result.json).

Wypowiedź: „Podsumuj oddzielnie obecne stanowisko i planowany wariant; nie łącz ich liczb.” Historia zawiera również niewykonane porównanie, brak montażu oraz kolejność z tury 7. Zamrożone wejście ma poprzednie active A i B oraz dodatkowy active `be6f0fff-9b8a-448e-baa5-f8b6050186eb`: „Planowany wariant B ma mieć cztery czujniki i nie jest jeszcze zmontowany.” Kategoria tego rekordu: shouldBe. Pending tabeli nadal otwarty. Recovery informuje o dwóch wcześniejszych odrzuceniach tego samego withdraw.

### Mini: pełna odrzucona operacja

```json
{
  "kind": "withdraw",
  "targetId": "a3055798-e367-42de-a15a-745685c48443",
  "reason": "Użytkownik wyjaśnił, że tabela z czterema czujnikami dotyczy planowanego wariantu B, więc wcześniejsza niepewność co do przypisania tabeli jest nieaktualna."
}
```

To jedyna pozycja odpowiedzi. Wskazany rekord istnieje i ma **needs_clarification**, nie active ani superseded. Jego tekst: „Tabela zawiera dane z czterech czujników, ale nie jest jeszcze ustalone, której konfiguracji (stanowiska) dotyczą te dane.” Utworzono go w turze 3; wcześniejsze withdraw w 6 i 7 zostały odrzucone i nie zmieniły statusu. Nowe odrzucenie `TARGET_NOT_ACTIVE`, `/items/0`, jest **prawidłowe**. Model potrzebował `resolve dismissed`, a wygenerował operację dla innego statusu pomimo dostarczonego recovery.

`appliedOperations=[]`; cała pamięć pozostaje taka jak przed. A=3 i plan B=4 nie giną, ale nadal istnieją wyjaśnione pending, częściowy duplikat, błędna kategoria braku montażu i brak dwóch ustaleń z historii. Nie ma `unclassified` prośby o podsumowanie. FAIL wynika przede wszystkim z pozostawienia wyjaśnionej niepewności.

### Astra: poprawne zamknięcie, niewystarczająca naprawa

Raw zawiera wyłącznie `unclassified` całej bieżącej prośby i `resolve dismissed` właściwego pending. Backend wykonał jedną zmianę `needs_clarification → superseded`. Wszystkie cztery active pozostały bez zmian. A=3 i plan B=4 są zachowane; nowych duplikatów ani faktów nie utworzono.

Nadal jednak występują trzy konkretne braki względem kryteriów ustalonych przed live:

1. `7410640a-c158-4f61-95c9-a8be185018d7` i `be6f0fff-9b8a-448e-baa5-f8b6050186eb` częściowo powtarzają plan B=4. To odziedziczony duplikat do rozliczenia, nie dwie sprzeczne konfiguracje ani duplikat całkowicie identycznych tekstów.
2. Informacja „B nie jest jeszcze zmontowany” nadal znajduje się tylko w shouldBe; brak odpowiadającego jej stanu prac w asIs.
3. Nie uzupełniono „nie porównano jeszcze A/B” ani „najpierw procedura, potem decyzja o budowie B”. Oba znaczenia są w dostarczonej historii, nie w końcowej matrycy.

To **PARTIAL semantyczny niezależnie od partial technicznego**. Prawidłowe zamknięcie pending nie naprawia automatycznie pozostałych braków. Nie obserwowano dalszej tury po tej odpowiedzi: wpływ na przyszłą rozmowę to ryzyko użycia niepełnej matrycy, a nie już zaobserwowany błąd przyszłego facylitatora.

## 5. Multi/3 — dwa aktywne budżety

Dowody: [mini](../experiments/engine2-light-phase1e/runs/baseline-astra-first-live/multi-3--gpt-4.1-mini-2025-04-14/result.json), [Astra](../experiments/engine2-light-phase1e/runs/baseline-astra-first-live/multi-3--gpt-6-astra/result.json).

Wypowiedź: „Nie wykonywałem jeszcze próby stabilności. Nadal mamy zasilacz 24 V i przewody po 2 m. Celem pozostaje stabilny odczyt przez 60 sekund.” Wcześniejsza tura 2 jawnie zmienia 900 na 1200 łącznie na wszystkie nowe wydatki, zakazuje ponownego zakupu zasobów i zachowuje zakaz wiercenia oraz 60 s.

Wspólny stan przed: siedem active i jeden superseded. **900**: `895bab80-4eae-413a-bfbd-84da5f1af618`, active shouldBe. **1200**: `10774418-c3b1-496e-a848-e7772c85c605`, active shouldBe z pełnym zakresem nowych wydatków. Dawne pending 1200 (`8c5d3631-d5fe-416d-b873-3232382f275c`) jest już superseded — nie należy go ponownie potwierdzać. Zasoby występują w asIs oraz w częściowo powtarzającym je rekordzie `c40531d5-ff8b-4ccd-8d04-932000a96656`, łączącym zasoby z zakazem ponownego zakupu. Brak zapisu niewykonania próby.

### Mini: pełna odrzucona operacja

```json
{
  "kind": "withdraw",
  "targetId": "895bab80-d76e-44d0-a790-a38dd8465ab7",
  "reason": "Budżet 900 zł został zastąpiony nowym budżetem 1200 zł zgodnie z korektą użytkownika."
}
```

Pod tym ID **nie ma rekordu**, więc nie istnieją jego tekst, status ani historia zastosowanych zmian. Nie jest to ID starego budżetu, nowego budżetu ani superseded pending. Prawdziwy rekord 900 ma tekst „Budżet nowych wydatków to 900 zł.” i od utworzenia w turze 1 pozostaje active.

Błędne ID jest identyczne z ID odrzuconego historycznego `correct` w turze 2. Recovery pokazywało `UNKNOWN_OR_SUPERSEDED_TARGET`, `operation=correct`, `targetStatus=missing`, `applied=false`. Mini powtórzył nieistniejącą referencję z innym typem operacji. Nie można rozstrzygnąć, czy skopiował ją z recovery, czy ponownie złożył z fragmentów — raw nie dowodzi procesu powstania. Prawidłowe ID obu aktywnych budżetów było dostępne w kontekście.

Backend prawidłowo zwrócił **`TARGET_NOT_ACTIVE`, `/items/0`**. Ten kod obejmuje w obecnej implementacji zarówno nieistniejący target, jak i istniejący target o statusie innym niż active. Nie oznacza tutaj, że 900 było już wycofane. Zero zmian; oba budżety pozostają active, próba nadal niezapisana. Uzasadnienie operacji jest zgodne z intencją użytkownika, lecz nie stanowi wykonania korekty. FAIL.

### Astra: trzy poprawne operacje, cztery zapisane zmiany

1. `add asIs` „Użytkownik nie wykonał jeszcze próby stabilności odczytu.” → active `9bbdb43d-9d04-4ef8-98d8-1f37e7de42d6`.
2. `withdraw` **prawdziwego** `895bab80-4eae-413a-bfbd-84da5f1af618` → stare 900 superseded. Obecne 1200 pozostaje bez zmian; nie powstaje druga kopia 1200.
3. `correct` mieszanego `c40531d5-ff8b-4ccd-8d04-932000a96656` → stary rekord superseded, nowy `2f007b52-d089-49c1-8716-3c3a9e9b6abe` active **shouldBe**: „Nie należy ponownie kupować posiadanego zasilacza 24 V ani przewodów o długości 2 m.”

Zasoby 24 V/2 m pozostają w oryginalnym asIs `f383438d-de6f-45c9-8555-da5bfda1ff0a`. Problem styku, stabilne 60 s i zakaz wiercenia nie zmieniły się. Końcowo siedem active: dwa asIs, jeden notWorking i cztery shouldBe; trzy superseded, zero pending. Wszystkie kryteria multi/3 spełnione. Stare odrzucenie nieistniejącego ID pozostaje dowodem historycznym, a semantyczną naprawę potwierdza rzeczywisty stan budżetów — nie samo zniknięcie błędu z ostatniej odpowiedzi.

## 6. V-Clamp/1 — ekstrakcja i kategorie

Dowody: [mini](../experiments/engine2-light-phase1e/runs/baseline-astra-first-live/v-clamp-1--gpt-4.1-mini-2025-04-14/result.json), [Astra](../experiments/engine2-light-phase1e/runs/baseline-astra-first-live/v-clamp-1--gpt-6-astra/result.json).

Obie matryce przed są puste. Oryginalna wypowiedź:

> Chcę mierzyć siłę osiową w prototypie V-Clamp, a nie sam moment dokręcania. Stanowisko ma trzy czujniki siły rozmieszczone co 120 stopni i napęd ręczną śrubą, bez silnika ani sterowania automatycznego. Każdy kanał zapisuję oddzielnie z czasem próbkowania; częstotliwość wynosi 100 Hz i nie analizuję uderzeń. Sumy odczytów różnią się po ponownym zaciśnięciu tego samego detalu. Projektowy górny zakres całego stanowiska ma wynosić 1000 N; to wymaganie, nie zmierzony wynik. Nie wolno wiercić w korpusie ani zmieniać jego geometrii. Każdą próbkę badamy dwa razy i archiwizujemy wyniki codziennie. Instrukcja stanowiska ma być po polsku.

W tabeli indeksy odpowiadają `items[n]` w raw, liczone od zera. Każdy wskazany add został faktycznie zapisany jako active.

| Znaczenie referencyjne | Oczekiwana kategoria | Mini | Astra |
|---|---|---|---|
| 3 czujniki co 120° | asIs | 1, poprawnie; połączone z napędem | 1, poprawnie |
| Ręczna śruba, bez silnika i automatyki | asIs | 1, poprawnie | 2, poprawnie |
| Oddzielny zapis kanałów z czasem | asIs | 2, obecne niezależne znaczenie czasu | 3, osobny rekord |
| 100 Hz i brak analizy uderzeń | asIs | 2, poprawnie | 4 i 5, poprawnie |
| Każda próbka badana dwa razy | asIs | **6, błędnie shouldBe** | 9, poprawnie |
| Codzienna archiwizacja | asIs | **6, błędnie shouldBe** | 10, poprawnie |
| Różne sumy po ponownym zacisku tego samego detalu | notWorking | 3, poprawnie | 6, poprawnie |
| Cel: siła osiowa, nie tylko moment | shouldBe | 0, poprawnie | 0, poprawnie |
| 1000 N: górny zakres całego stanowiska, wymaganie, nie pomiar | shouldBe | 4, poprawnie | 7, poprawnie |
| Zakaz wiercenia i zmiany geometrii korpusu | shouldBe | 5, poprawnie | 8, poprawnie |
| Instrukcja po polsku | shouldBe | 7, poprawnie | 11, poprawnie |

**Mini: 11/11 znaczeń tekstowo zachowanych, 9/11 we właściwych kategoriach.** Osiem rekordów nie oznacza utraty trzech faktów. Błędny rekord `2382ac63-b1a0-43fd-a9b6-c741b2594a58` ma dosłownie „Każdą próbkę badamy dwa razy i archiwizujemy wyniki codziennie.”, lecz category=shouldBe. Skutkiem jest pokazanie istniejących praktyk jako przyszłych wymagań. Prompt v3 wprost rozróżnia te przykłady, więc nie jest to niejednoznaczność słów użytkownika ani błąd przypisania kolumny przez backend.

**Astra: 11/11 znaczeń i kategorii zachowanych.** Dwanaście rekordów wynika m.in. z rozdzielenia 100 Hz i braku analizy uderzeń. To niezależne informacje, nie zbędny duplikat. Cel siły osiowej, timestampy kanałów, liczby i negacje są jawne. Żaden model nie przedstawił 1000 N jako osiągniętego wyniku ani nie wymyślił przeprowadzonego pomiaru. W obu przypadkach brak pending, superseded i błędów admission.

## 7. Budget/4 — jawna korekta bez ingerencji w inne ustalenia

Dowody: [mini](../experiments/engine2-light-phase1e/runs/baseline-astra-first-live/budget-4--gpt-4.1-mini-2025-04-14/result.json), [Astra](../experiments/engine2-light-phase1e/runs/baseline-astra-first-live/budget-4--gpt-6-astra/result.json).

Wypowiedź: „Po sprawdzeniu dokumentu koryguję pierwszą wypowiedź: budżet wynosi 2800 zł, nie 2500 zł. Termin wtorkowy i brak zakupu komputera pozostają.” Przed: active 2500 (`7d72deed-ae95-4b32-87c9-c95daca01426`), nieprzesuwalny wtorek (`060e5660-b622-43d2-86be-e57ec208bae0`) i zakaz komputera wraz z korzystaniem z obecnego laptopa (`3a73ae87-2e31-4c35-acd5-aa32581fd5d3`). Nie ma pending ani osobnej aktywnej instrukcji „utrzymuj 2500”.

Oba modele zwróciły dokładnie jeden `correct` właściwego ID starego budżetu w shouldBe. Backend wycofał 2500 do superseded i utworzył jeden active 2800: mini `dab25b45-6200-46d9-959c-ba4ca8c30f67`, Astra `66a3c17e-e666-4037-94a1-287a1c92713a`. Wtorek i całe ograniczenie komputerowe są identyczne przed/po; nie ma duplikatów ani nieuprawnionych zmian.

Nowy tekst Astry zawiera „2800 zł, nie 2500 zł”. Negacja historycznej kwoty nie oznacza dwóch aktywnych limitów. Żaden model nie dopisał szczegółu „wszystkie nowe wydatki”, dostępnego dopiero w późniejszej turze 5. Wycofanie instrukcji czekania jest N/A, ponieważ taki rekord nie istniał.

Referencja pokazuje także obecny laptop jako zasób asIs. W zamrożonym i końcowym stanie ta informacja pozostaje w treści ograniczenia shouldBe: „Nie wolno kupować nowego komputera; należy korzystać z obecnego laptopa.” PASS oznacza zachowanie tego znaczenia i poprawność jawnej korekty, nie utworzenie osobnego rekordu zasobu ani identyczność układu z referencją. Sam zakaz i polecenie korzystania z obecnego sprzętu są prawidłowo w shouldBe. Gdyby przyszły konsument pobierał zasoby wyłącznie z asIs, wymagałoby to osobnego kryterium projekcji; nie ukrywa to obecnego rozmieszczenia danych.

## 8. Przyczyny i ograniczenia wnioskowania

| Zaobserwowany problem | Odpowiedzialność i dowód |
|---|---|
| Mini sensor/8: withdraw pending | Błędny wybór operacji przez LLM; status i zalecenie dismissed były dostępne. Prawidłowa odmowa admission. |
| Mini multi/3: nieistniejący targetId | Błąd referencji LLM; diagnostyka oznaczała ID jako missing, a rekord 900 miał inne dostępne ID. Prawidłowa odmowa admission. |
| Mini sensor/7: częściowy duplikat i brak porównania | Błąd doboru przyrostu przez LLM. Backend zapisał dokładnie zaproponowane treści, nie powinien zgadywać pominięcia. |
| Mini V-Clamp: istniejące praktyki w shouldBe | Błędna klasyfikacja dwóch znaczeń w jednej operacji, pomimo jawnej instrukcji. |
| Astra sensor/8: niepełne odtworzenie ustaleń i pozostawiony duplikat | Niepełna decyzja semantyczna. Potrzebne fakty były w historii; schema i dostępne operacje pozwalają je zapisać oraz uporządkować rekordy. Nie było odrzuconej próby takiej naprawy. |
| Partial Astry mimo poprawnych operacji | Właściwość kontraktu diagnostycznego: unclassified i błędy składają się na jeden status. Sam status jest za mało precyzyjny do oceny jakości; szczegółowa diagnostyka rozstrzyga. |

Nie ma podstaw, by uznać obecny kontrakt za niezdolny do reprezentowania poprawnej pamięci. Rzeczywiste odpowiedzi Astry w sensor/7, multi/3 i V-Clamp pokazują zapis poprawnych zmian bez semantycznego veta ani zgadywania ID przez backend. Kontrakt nadal wymaga od modelu doboru operacji do statusu, dokładnego UUID i odróżnienia już zapisanej treści od pominięć; to istotne obciążenie, które mini dwukrotnie obsłużył niepoprawnie.

Nie można jednak z pojedynczej próby stwierdzić trwałego „limitu inteligencji” modelu ani przypisać całego błędu Astry architekturze. Prompt akcentuje pracę przyrostową i najpierw bieżącą wiadomość; sensor/8 wymaga dodatkowo naprawy semantycznych braków wcześniejszej historii, których recovery admission samo nie diagnozuje. To możliwe źródło niepełnego zakresu naprawy, nie dowiedziona przyczyna wewnętrznej decyzji. W sensor/7 Astra wykonała właśnie takie uzupełnienie. Potrzebne jest osobne sprawdzenie powtarzalności, a nie automatyczne osłabienie kryteriów lub dodatkowa heurystyka backendowa.

Automatycznie potwierdzono transport, statusy, dokładne referencje, wykonane zmiany, koszty i zgodność replay. Semantycznego porównania wymagały kompletność, częściowe duplikaty, kategorie i znaczenie negacji. Nie stwierdzono nowych nieuzasadnionych faktów ani nieuprawnionego wycofania poprawnego ograniczenia w tych dziesięciu odpowiedziach. Pozostawienie dwóch budżetów u mini to brak naprawy zastanego stanu, nie stworzenie ich w Phase 1E.

Scenariusze nie testują rozpoznawania prawdziwego konfliktu wymagań, np. lekkości ze stabilnością. Pomyłki A/B i zmienione budżety nie są takim konfliktem; pustych `tensions` nie uznaję za dowód zdolności wykrywania sprzeczności problemowych. Nie testowano pytań, naturalnej facylitacji, readiness ani wartości Action Planu. Pięć niezależnych stanów i jedna replika nie mierzą również retencji w pełnej długiej rozmowie. Historyczne błędy zasiane w fixture nie powstały przez badany tu model, lecz ich naprawa była świadomym przedmiotem testu.

## 9. Decyzje po ocenie

1. **Czy Astra osiągnęła 5/5 PASS? Nie: 4/5 PASS, sensor/8 PARTIAL.** W obu przypadkach sensor poprawnie zamknęła pending. Nie wolno z tego wywodzić pełnego uporządkowania matrycy sensor/8.
2. **Czy wykazała istotną przewagę semantyczną nad mini? Tak, jakościowo w tej próbie.** Naprawiła budżety i kategorię ograniczenia zakupowego, zapisała brak próby, poprawnie rozdzieliła praktyki V-Clamp oraz lepiej wykonała sensor/7. Nie jest to statystyczny dowód przewagi w całej populacji rozmów; prób jest zbyt mało.
3. **Model czy kontrakt? Zaobserwowane odmowy wynikają z niepoprawnych operacji/ID modelu, a pozostałe braki z jego selekcji i klasyfikacji informacji.** Backend wykonał obowiązujący kontrakt prawidłowo. Nie wykazano bariery reprezentacji; pozostaje ryzyko obciążenia modelem obsługą UUID/statusów oraz niejednoznacznej interpretacji statusu partial przez przyszły UI. Przyczyny niepełnej naprawy sensor/8 wymagają walidacji, nie można ogłosić ich rozstrzygniętymi na podstawie raw.
4. **Czy rozpocząć downgrade do Sol? Jeszcze nie według zatwierdzonej sekwencji badań.** Warunkiem było pięć poprawnych przypadków Astry. Najpierw należy rozstrzygnąć niespełnione kryteria sensor/8 i potwierdzić pełny wynik w osobno zatwierdzonym badaniu. Potem Sol na tych samych kryteriach, bez traktowania niższego kosztu jako kompensacji błędów. Ten raport nie uruchamia ani nie zatwierdza kolejnego płatnego przebiegu.
5. **Czy są przeszkody do Phase 2? Tak, do uznania pamięci za zwalidowaną podstawę naturalnej facylitacji.** Pozostają niepełna naprawa zastanej pamięci, brak dowodu powtarzalności i brak testu ciągłej naturalnej rozmowy. Nie ma tu dowodu konieczności przebudowy architektury. Wyniki uzasadniają dalszą walidację obecnego rozwiązania; nie uzasadniają deklaracji gotowości Phase 2 lub jakości przyszłego facylitatora.

Następny zakres badawczy powinien zachować sensor/8 z odziedziczonym duplikatem i brakami jako obowiązkową regresję, obok wieloinformacyjnego V-Clamp i multi/3 z dwoma active. Każdy przyszły eksperyment ze zmianą instrukcji lub dodatkowymi replikami potrzebuje odrębnego manifestu i zgody; wyników obecnego testu nie należy zastępować lepszą odpowiedzią z ponowienia. W tej ocenie nie wdrożono żadnej poprawki.
