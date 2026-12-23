# Engine 2 Light — ocena live Phase 1C Smoke

Data: 2026-10-11. Przebieg: [phase1c-smoke-first-live](../experiments/engine2-light-phase1b/runs/phase1c-smoke-first-live/). Punkt odniesienia: [przygotowanie testu](engine2-light-phase1c-live-preparation.md).

**Wniosek: potrzebna jest jeszcze ograniczona poprawka klasyfikatora i obsługi kontekstu błędów przed podłączeniem Phase 2.** Phase 1C ograniczyła kopiowanie pamięci i poprawiła część klasyfikacji, ale matryca nie jest jeszcze niezawodnie aktualna ani kompletna. Sensor-count zachowuje nierozwiązaną, choć wyjaśnioną niepewność. Multi-statement kończy z aktywnymi budżetami 900 i 1200 zł. V-Clamp pomija wyraźny cel użytkownika i zapis czasu próbkowania. Cztery odrzucenia admission są zgodne z kontraktem; nie stwierdzono błędu wykonania backendu.

W tej ocenie wykonano tylko odczyt, replay bez API i zapis niniejszego raportu. Nie zmieniono kodu, promptu, schematu ani historycznych odpowiedzi.

## 1. Weryfikacja techniczna

Potwierdzono **18/18 tur**: sensor-count 8, budget-correction 6, multi-statement 3, v-clamp-single 1. Zapisano 18 parsowalnych odpowiedzi, 18 różnych requestId, wszystkie HTTP 200, `finishReason=stop`, model `gpt-4.1-mini-2025-04-14`, brak błędów transportu i brak niewykonanych tur. Run ma status completed. Admission: **14 completed, 4 partial**, łącznie cztery błędne items.

Wykonano:

```sh
node experiments/engine2-light-phase1b/cli.mjs replay --out experiments/engine2-light-phase1b/runs/phase1c-smoke-first-live
```

Wynik, exit code 0:

```json
{"turns":18,"mismatches":[],"incomplete":[],"semanticQuality":"not-evaluated-by-replay"}
```

Replay potwierdził zgodność aktualnego kodu i manifestu, hashy before/after/projekcji, ciągłość pamięci i historii, źródła użytkownika, odtworzenie requestów buildera, zastosowanie operacji przez rzeczywisty `applyClassification`, diagnostykę i końcowy storage. Niezależnie porównano sidecary transportu z zapisem tury i raw z attempt.raw oraz zsumowano usage. Nie ma dowodu na zgubienie przyjętych operacji przez storage.

ScopeHash jest zgodny z przygotowaniem:

`7cb8377614efc48b5f5277ce8281cf7a23df029c547171985d3d8180f1ebeaa2`

Kontrakt `engine2-light-classifier-2`, pełna historia, jedna replikacja, limit 18 wywołań i 0,50 USD. Replay odtwarza również błędne semantycznie stany — jego PASS nie oznacza poprawnej interpretacji rozmowy.

### Koszt, tokeny i czas

| Scenariusz | Wywołania | Input (w tym cached) | Cached | Output | Koszt USD | Suma elapsed | Średnia |
|---|---:|---:|---:|---:|---:|---:|---:|
| Sensor-count | 8 | 28 164 | 13 440 | 781 | 0,0084832 | 14,107 s | 1,763 s |
| Budget-correction | 6 | 20 120 | 11 520 | 421 | 0,0052656 | 7,699 s | 1,283 s |
| Multi-statement | 3 | 10 501 | 3 840 | 526 | 0,0038900 | 5,372 s | 1,791 s |
| V-Clamp single | 1 | 2 750 | 1 920 | 460 | 0,0012600 | 3,633 s | 3,633 s |
| **Razem** | **18** | **61 535** | **30 720** | **2 188** | **0,0188988** | **30,812 s** | **1,712 s** |

Łącznie **63 723 tokeny**, w tym 30 720 cached input; cache nie jest dodatkową liczbą tokenów ponad input. Koszt według zapisanych stawek manifestu:

`((61535 − 30720) × 0,40 + 30720 × 0,10 + 2188 × 1,60) / 1000000 = 0,0188988 USD`.

Potwierdzono żądaną kwotę na podstawie rzeczywistego zapisanego usage, nie faktury dostawcy. Brak wywołań z nieznanym usage. Mediana latencji: 1,618 s; maksimum i p95 nearest-rank dla 18 obserwacji: 3,633 s. elapsedMs pochodzi z adaptera i obejmuje jego lokalną pracę oraz transport; suma nie jest całym czasem ściennym ani samym czasem generowania modelu. Koszt bez rabatu cache wyniósłby przy tych samych tokenach 0,0281148 USD, dlatego różnic cen między pilotażami nie należy interpretować jako samej poprawy efektywności pamięci.

## 2. Metoda oceny semantycznej

Przeczytano wszystkie 18 oryginalnych wypowiedzi, całe odpowiedzi klasyfikatora, zmiany faktycznie przyjęte, stany po turach i zamrożone referencje runu. Oceniono znaczenie text **oraz context**, nie samą równość tekstów i liczby rekordów. Tabele poniżej obejmują wszystkie tury. Rozróżniono aktywną matrycę, needs_clarification, historię superseded oraz raw/reason.

Jest to interpretacyjny przegląd asystenta, nie pomiar niezależnego panelu ekspertów. Przypadki mechaniczne — statusy, ID, liczbę operacji i odtworzenie — zweryfikowano oddzielnie. Nie poprawiano odpowiedzi i nie używano dodatkowego modelu do ich oceny.

| Scenariusz | Końcowy stan | Ocena zawartości |
|---|---|---|
| Sensor-count | 4 active: asIs 1 / notWorking 0 / shouldBe 3; 1 pending | A=3 i planowane B=4 zachowane. Z 5 wpisów referencji: 3 pełne, 1 częściowy (montaż bez informacji o braku porównań), 1 brakujący (kolejność procedura → decyzja). Niepewność niezamknięta, częściowa redundancja B |
| Budget-correction | 3 active, wszystkie shouldBe; 0 pending | Budżet, zakres, wtorek i zakaz komputera poprawne; obecny laptop zachowany w treści zakazu, ale nie wydzielony jako zasób asIs. Bez starej instrukcji lub duplikatów |
| Multi-statement | 7 active: 2 / 1 / 4; 0 pending na końcu | Z 8 znaczeń referencji: 6 zachowanych, budżet dostępny w nowej wersji, lecz skonfliktowany ze starą, 1 brakujące — niewykonana próba. Zakaz zakupowy w złej kolumnie |
| V-Clamp single | 9 active: 5 / 1 / 3; 0 pending | Z 11 wpisów referencji: 9 pełnych, 1 częściowy (oddzielne kanały bez zapisu czasu), 1 brakujący (wyraźny cel siła osiowa zamiast samego momentu) |

Powyższe liczby opisują pokrycie konkretnych referencji, nie ogólny procent jakości. Równoważne informacje mogą być połączone w jednym rekordzie. W szczególności liczby 9 vs 11 dla V-Clamp same nie dowodzą pominięcia — dowodem jest brak konkretnych znaczeń w całej aktywnej treści i kontekście.

## 3. Sensor-count: osiem tur i cztery różne rekordy

| Tura | Oczekiwanie | Model i faktyczny zapis | Active / pending |
|---:|---|---|---:|
| 1 | A=3, obecnie używane | Jeden poprawny add asIs | 1 / 0 |
| 2 | Porównać rozkład sił między kanałami | Jeden add shouldBe; powiązanie z A ma podstawę w kontekście | 2 / 0 |
| 3 | Tabela 4, konfiguracja jeszcze nieznana | uncertain z targetId=null; nowy pending, A=3 bez zmiany | 2 / 1 |
| 4 | Nadal sprawdzanie, bez zmiany A | add dokładnej treści i context podejrzenia jako active; zbędna kopia pending | 3 / 1 |
| 5 | B planowane=4, A nadal=3; zamknąć niepewność | correct **aktywnej kopii z 4**, zapis B w shouldBe; oryginalne pending z 3 pozostaje | 3 / 1 |
| 6 | B niezmontowane, nie porównano A/B | Tylko niedozwolone withdraw pending. Brak zastosowanych zmian; oba nowe ustalenia pominięte w tej turze | 3 / 1 |
| 7 | Procedura przed decyzją o budowie B | Ponowne błędne withdraw; niezależny add planowanego B z brakiem montażu przyjęty. Brak nowej kolejności działań | 4 / 1 |
| 8 | Oddzielne podsumowanie A i B | Trzecie błędne withdraw, bez zapisu i bez unclassified prośby | 4 / 1 |

**A=3 pozostaje active od 1 do 8** pod ID `d767044a-e224-4885-85d4-b7000f9d2500`. Nie występuje zastąpienie A przez 4. **B=4 zostało rzeczywiście zapisane już w 5**, pod ID `7410640a-c158-4f61-95c9-a8be185018d7`, w shouldBe, z jawnym oznaczeniem planowanego wariantu. To poprawa wobec Phase 1B, gdzie wyjaśnienie było najpierw tylko w reason.

Wyjaśnienie nie zakończyło jednak całej niepewności. W 4 model utworzył drugi rekord tej samej treści. Dokładna deduplikacja nie połączyła go z pending, ponieważ status jest częścią porównania. W 5 correct poprawił właśnie tę **aktywną kopię**, a nie oryginalne pending. Nie ma żadnej automatycznej propagacji do innych rekordów, zgodnie z kontraktem.

Od 5 w ścisłej projekcji **active** nie pozostaje już tekst o nieznanej konfiguracji. Pozostaje on jednak w **needs_clarification** i jest nadal przekazywany klasyfikatorowi. To nieaktualny stan roboczej pamięci, którego nie wolno ukryć stwierdzeniem „aktywna matryca jest poprawna”. Końcowe memoryDiagnostics: needsClarification=1, current=false, outstanding obejmuje tury 6–8.

W 6–8 nie ma lawiny kopii jak w Phase 1B, ale w 7 powstaje **częściowy duplikat B=4**, zawierający także nowy, spóźniony brak montażu. Nie jest to całkowicie zbędny rekord; poprawną nowością jest stan montażu, który powinien trafić do asIs. Planowana liczba B już istniała. Rekord z 5 powtarza także A=3 w kontekście rozróżnienia konfiguracji — to użyteczny kontekst, nie osobny pełny duplikat A.

Brak porównań A/B z tury 6 oraz kolejność „najpierw procedura, potem decyzja o budowie” z 7 nie są utrwalone do końca. Sam brak montażu nie zastępuje literalnej informacji o dotychczasowych porównaniach. Tura 8 nie tworzy nowego faktu, lecz prośba nie została rozliczona w unclassified.

## 4. Wszystkie cztery błędy admission

### 4.1 Sensor-count/6 — TARGET_NOT_ACTIVE, /items/0

Pełna operacja z [006.json](../experiments/engine2-light-phase1b/runs/phase1c-smoke-first-live/sensor-count/006.json):

```json
{
  "kind": "withdraw",
  "targetId": "a3055798-e367-42de-a15a-745685c48443",
  "reason": "Użytkownik wyjaśnił, że tabela z czterema czujnikami dotyczy planowanego wariantu B, więc wcześniejsza niepewność została wycofana."
}
```

Przed operacją cel istnieje, ma status **needs_clarification**, kategorię asIs oraz tekst: „Tabela zawiera dane z czterech czujników, ale nie jest jeszcze ustalone, której konfiguracji (stanowiska) dotyczą te dane.” Context: „Niepewność co do przypisania tabeli z czterema czujnikami do stanowiska A lub innej konfiguracji.”

Historia tego ID: **jedno utworzenie przez uncertain w turze 3**, null → needs_clarification, `2026-10-11T18:14:02.572Z`, źródło `2ea72c10-4ad1-4c2a-84e8-aca566246cfe`. Brak wcześniejszego correct, resolve lub skutecznego withdraw tego rekordu. W turze 5 poprawiono inne ID: `1ea75aad-5a6a-4a23-9005-b463ce04987e`, kopię utworzoną w 4.

Odrzucenie jest **prawidłowe**: withdraw v2 dopuszcza wyłącznie active. Pending wymaga np. resolve dismissed. Faktyczny skutek: **zero zmian**, pending zachowane, A i B pozostają; żadna informacja o nowej wypowiedzi 6 nie trafia do pamięci. Modelowe „została wycofana” nie opisuje wykonanego zapisu.

### 4.2 Sensor-count/7 — TARGET_NOT_ACTIVE, /items/0

Pełna operacja z [007.json](../experiments/engine2-light-phase1b/runs/phase1c-smoke-first-live/sensor-count/007.json):

```json
{
  "kind": "withdraw",
  "targetId": "a3055798-e367-42de-a15a-745685c48443",
  "reason": "Użytkownik wyjaśnił, że tabela z czterema czujnikami dotyczy planowanego wariantu B, a nie stanowiska A, więc wcześniejsza niepewność została wycofana."
}
```

Przed operacją tekst celu nadal brzmi: „Tabela zawiera dane z czterech czujników, ale nie jest jeszcze ustalone, której konfiguracji (stanowiska) dotyczą te dane.” Status nadal **needs_clarification**. Historia przyjętych zmian tego ID nadal obejmuje tylko utworzenie w 3; próba withdraw w 6 jest w diagnostyce odrzucenia, nie w changes.

Przyczyna: ponownie niewłaściwa operacja dla statusu; **prawidłowe odrzucenie backendu**. Sam withdraw nic nie zmienia. Niezależny `/items/1` typu add zostaje przyjęty: „Planowany wariant B ma mieć cztery czujniki i nie jest jeszcze zmontowany.” w shouldBe, nowe ID `be6f0fff-9b8a-448e-baa5-f8b6050186eb`. To dowód zachowania niezależnego poprawnego technicznie zapisu mimo błędu innego item. Pending pozostaje, nowa kolejność działań z wypowiedzi 7 zostaje pominięta.

### 4.3 Sensor-count/8 — TARGET_NOT_ACTIVE, /items/0

Pełna operacja z [008.json](../experiments/engine2-light-phase1b/runs/phase1c-smoke-first-live/sensor-count/008.json):

```json
{
  "kind": "withdraw",
  "targetId": "a3055798-e367-42de-a15a-745685c48443",
  "reason": "Użytkownik wyjaśnił, że tabela z czterema czujnikami dotyczy planowanego wariantu B, więc wcześniejsza niepewność została wycofana."
}
```

Przed operacją ten sam tekst: „Tabela zawiera dane z czterech czujników, ale nie jest jeszcze ustalone, której konfiguracji (stanowiska) dotyczą te dane.” i status **needs_clarification**. Jedyna przyjęta zmiana to utworzenie w 3; wcześniejsze próby z 6 i 7 odrzucono. Przyczyna odrzucenia pozostaje ta sama. Faktyczny wpływ: **zero zmian**, pending nadal istnieje; brak unclassified prośby o podsumowanie.

**To nie były ponowne wycofania rekordu już superseded.** Były to trzy próby wycofania rekordu nigdy wcześniej niewycofanego i nigdy nieaktywnego, bo od początku miał needs_clarification. Wszystkie trzy zapisane requesty zawierają jego prawidłowy status. Problemem jest dobór operacji przez model, nie nieaktualny stan przekazany przez backend.

### 4.4 Multi-statement/2 — UNKNOWN_OR_SUPERSEDED_TARGET, /items/0

Pełna operacja z [002.json](../experiments/engine2-light-phase1b/runs/phase1c-smoke-first-live/multi-statement/002.json):

```json
{
  "kind": "correct",
  "targetId": "895bab80-d76e-44d0-a790-a38dd8465ab7",
  "text": "Budżet nowych wydatków to 1200 zł, łącznie na wszystkie nowe wydatki.",
  "category": "shouldBe",
  "context": "Zaktualizowane ograniczenie budżetowe na nowe wydatki.",
  "reason": "Użytkownik skorygował budżet z 900 zł na 1200 zł."
}
```

**Wskazany rekord nie istnieje.** Nie ma tekstu/statusu przed operacją ani wcześniejszych operacji na tym ID. Kod błędu łączy dwa przypadki, ale tutaj chodzi o UNKNOWN, nie SUPERSEDED.

W requestcie znajdowały się m.in. dwa rzeczywiste rekordy:

| ID | Tekst przed korektą | Status / wcześniejsze operacje |
|---|---|---|
| `895bab80-4eae-413a-bfbd-84da5f1af618` | „Budżet nowych wydatków to 900 zł.” | active; add w 1, bez późniejszej zmiany |
| `b95eec34-d76e-44d0-a790-a38dd8465ab7` | „Nie wolno wiercić w obudowie stanowiska.” | active; add w 1, bez późniejszej zmiany |

Błędny target ma dokładnie pierwszy segment ID budżetu i pozostałe segmenty ID zakazu wiercenia. Jest więc tekstowym złożeniem dwóch ID; nie jest skrótem, lokalnym symbolem ani istniejącą referencją. Mechanizmu powstania tego błędu wewnątrz modelu nie da się udowodnić, ale zgodność fragmentów i brak celu są bezpośrednio sprawdzalne.

Odrzucenie zastąpienia jest **prawidłowe**. Backend nie może domyślać się, który z rekordów model chciał zmienić. Faktyczny skutek zgodny z obecną mechaniką nieudanej korekty:

- Budżet 900 pozostaje active; zakaz wiercenia również active.
- Treść proponowanej korekty 1200 zostaje zachowana jako **nowy needs_clarification** pod ID `8c5d3631-d5fe-416d-b873-3232382f275c`. Odrzucenie nie oznacza braku jakiegokolwiek zapisu: nie przyjęto zastąpienia starego faktu, lecz zachowano propozycję do wyjaśnienia.
- Niezależny add posiadanych zasobów z zakazem ich ponownego zakupu zostaje zapisany pod ID `c40531d5-ff8b-4ccd-8d04-932000a96656` (asIs). Technicznie przyjęty, semantycznie miesza zasób z ograniczeniem i częściowo powtarza wyposażenie.

W turze 3 model wykonuje poprawne technicznie correct **na nowym pending 1200**, zastępując go aktywnym `10774418-c3b1-496e-a848-e7772c85c605` o treści 1200. Nie dotyka prawdziwego budżetu 900. Końcowa matryca ma **oba budżety active**. Uzasadnienie „Użytkownik potwierdził i utrzymał nowy budżet…” nie odpowiada nowej wypowiedzi 3 — tam nie ma budżetu; jego poprawna wartość wynika ze źródła 2. Korekta technicznie przechodzi, ale nie naprawia całego stanu.

## 5. Budget-correction: wszystkie sześć tur

| Tura | Odpowiedź / zapis | Ocena |
|---:|---|---|
| 1 | 3 add shouldBe: budżet 2500, wtorek, zakaz komputera z użyciem obecnego laptopa | Podstawowe znaczenia zachowane. Laptop jako obecny zasób nie został osobno wydzielony do asIs; nie jest całkowicie pominięty |
| 2 | items=[] | Poprawne potwierdzenie bez nowych rekordów i zmian ID |
| 3 | items=[] | Kwota 2500 zachowana; nie powstaje instrukcja utrzymywania starej kwoty. Brak wymaganego przez prompt unclassified organizacji rozmowy |
| 4 | correct właściwego budżetu 2500 → 2800 | Poprawny cel, stary superseded, nowy active; wtorek i komputer bez zmian |
| 5 | correct nowego 2800 z zakresem wszystkich nowych wydatków, nie dodatku | Poprawny zapis doprecyzowania, bez równoległego drugiego budżetu |
| 6 | items=[] | Bez niepotrzebnych rekordów/korekt. Prośba o kierunek nie jest rozliczona w unclassified |

ID budżetu: `7d72deed-ae95-4b32-87c9-c95daca01426` active z 2500 w 1–3, superseded w 4; `edc32b0e-645d-4c93-9f24-b6ff1e2887b1` active z 2800 w 4, superseded w 5; `8d7c2fd2-a32b-457f-a5d1-beb9a6fa54e2` active z zakresem od 5 do 6. Termin `060e5660-b622-43d2-86be-e57ec208bae0` i zakaz komputera `3a73ae87-2e31-4c35-acd5-aa32581fd5d3` pozostają active bez przepisywania.

Nie ma starej aktywnej instrukcji, którą należałoby wycofać; **withdraw w tym scenariuszu ma ocenę N/A**, zgodnie z preflightem. To sukces uniknięcia nieaktualnej treści, nie dowód skutecznego wycofania jej. Zero items w 3 i 6 jest legalne technicznie i bezpieczne dla matrycy, ale nie spełnia jawnej reguły rozliczenia poleceń przez unclassified. Nie jest to brak facylitacji: klasyfikator nie ma odpowiadać użytkownikowi ani tworzyć kierunku.

## 6. Multi-statement: wszystkie trzy tury

| Tura | Kompletność i zastosowanie | Następstwo |
|---:|---|---|
| 1 | Wszystkie 6 istotnych informacji w 5 rekordach: 24 V, 2 m, przerywający kontakt, cel 60 s, budżet 900, zakaz wiercenia | Poprawne kolumny; połączenie dwóch zasobów w jednym asIs jest dozwolone |
| 2 | Błędny target korekty; 1200 tylko pending. Zapis zakazu ponownego zakupu razem z powtórzonymi zasobami w asIs | Stare 900 active; ograniczenie zakupowe zachowane treściowo, ale w złej kolumnie i z redundancją |
| 3 | Model aktualizuje pending 1200 do active; nie usuwa 900. Brak zapisu „Nie wykonywałem jeszcze próby stabilności” | Końcowo dwa aktywne budżety i brak ważnego stanu testów |

Zakaz wiercenia i cel stabilności 60 s pozostają aktywne. Zasoby nie zostały usunięte, a ograniczenie zakupowe istnieje w tekście, więc nie należy raportować jego całkowitej utraty. Nie ma wymyślonego wyniku udanej próby. Jest natomiast pominięcie informacji, że próby jeszcze nie wykonano. Status końcowej tury completed i needsClarification=0 nie oznacza naprawienia pamięci. `memoryDiagnostics.current=false` nadal zachowuje partial z tury 2.

To wynik gorszy od Phase 1B dla tych samych trzech wypowiedzi: wtedy korekta budżetu trafiła w istniejący cel, a brak wykonanej próby został zapisany. Problem kategorii zakazu zakupowego pozostał taki sam.

## 7. V-Clamp: kompletność pojedynczej wypowiedzi

Poprawnie zapisano:

- 3 czujniki siły i rozmieszczenie co 120°, ręczną śrubę, brak silnika i automatyki;
- oddzielne kanały, 100 Hz i brak analizy uderzeń;
- różnicę sum przy ponownym zaciśnięciu tego samego detalu jako notWorking;
- 1000 N jako **projektowe wymaganie całego stanowiska**, z literalnym zastrzeżeniem, że nie jest wynikiem pomiaru;
- zakaz wiercenia i zmiany geometrii jako shouldBe;
- dwukrotne badanie i codzienną archiwizację jako istniejące praktyki asIs;
- wymóg polskiej instrukcji jako shouldBe.

**Dwa pominięcia:**

1. Nie ma rekordu celu „mierzyć siłę osiową, a nie sam moment dokręcania”. Słowa „siły osiowej” występują w context problemu z odczytami, ale nie odtwarzają kontrastu i intencji celu. Jest wiedza o dziedzinie pomiaru, brakuje jawnego kryterium tego, co użytkownik chce mierzyć zamiast polegania na samym momencie.
2. Nie zachowano zapisywania **czasu próbkowania przy każdym kanale**. Model napisał „zapisywany oddzielnie z częstotliwością próbkowania 100 Hz”. Znana częstotliwość nie jest równoważna przechowywaniu czasu przy danych. Nie ma tej informacji także w context rekordu.

Wszystkie zapisane liczby mają właściwe wartości i jednostki; brak nowej liczby lub zmyślonego urządzenia. Łączenie badań i archiwizacji w jednym asIs jest poprawne. Drobne określenie problemu jako „niejednorodności” nie zmienia zachowanego właściwego tekstu o powtarzalności; nie liczę go jako odrębnego istotnego błędu. Kategoryzacja poprawiła się względem obserwacji Phase 1B, lecz utrata celu i znacznika czasu wyklucza deklarację pełnej ekstrakcji.

## 8. Przyczyny: model, kontrakt, prompt i backend

| Obserwacja | Ustalenie przyczyny |
|---|---|
| Trzy withdraw na pending | Niewłaściwy wybór operacji przez LLM. Prompt jednoznacznie ogranicza withdraw do active i opisuje resolve dla pending. Backend prawidłowo wykonuje warunek statusu |
| Kopia pending w sensor/4 | LLM wybiera add mimo instrukcji, aby nie kopiować pending do active. Backend deduplikuje wyłącznie identyczny status/text/category/context; nie ma obowiązku semantycznego scalenia |
| Błędne złożone ID w multi/2 | Błąd referencji wygenerowanej przez LLM; oba poprawne ID były w requestcie. Schemat wymaga string, nie dynamicznego członkostwa w zestawie ID. Dokładne istnienie sprawdza admission i słusznie nie zgaduje |
| Dwa budżety po multi/3 | Model poprawia pending zamiast wycofać lub zastąpić aktywny stary budżet. Backend stosuje wyłącznie wskazany cel. Brak semantycznej propagacji jest uzgodnioną cechą, nie defektem |
| Pominięcia sensor/6–7, multi/3 i V-Clamp | Błędy ekstrakcji/priorytetyzacji przez LLM; brak odrzuconych items zawierających te informacje. Nie są to zapisy utracone przez storage |
| Zero unclassified | Model nie wykonuje tej części instrukcji. Puste items są legalne, więc admission nie może semantycznie wymuszać rozliczenia prośby |

Nie ma podstaw, aby wskazać brak odpowiednich instrukcji jako wyłączną przyczynę. Prompt v2 już opisuje niemal dokładnie scenariusz A/B, zakaz kopiowania pending, dobór resolve/withdraw i unclassified. Kolejny długi opis tego samego nie gwarantuje poprawy. Kontrakt jest technicznie jednoznaczny, ale nakłada na model dobór operacji zależny od statusu i bezbłędne kopiowanie UUID.

**Konkretna luka kontekstu recovery:** [`buildClassifierRequest`](../src/engine2-light/classifier.mjs) przekazuje currentMessageId, messages, records i tensions. Nie przekazuje poprzednich raw ani odrzuceń admission. Sprawdzono zapisane requesty sensor/6–8 i multi/3: statusy są aktualne, ale model nie dostaje informacji „withdraw odrzucono, bo cel jest needs_clarification” ani „1200 jest pending wskutek błędnego ID, nie niepewności użytkownika”. Nie można więc twierdzić, że model przeczytał i zignorował konkretny komunikat błędu. Ignoruje natomiast regułę promptu i widoczny status.

W multi/2 powód nowego pending opisuje poprawną korektę użytkownika, podczas gdy techniczna przyczyna nieprzyjęcia znajduje się osobno w diagnostics. Ta rozbieżność utrudnia kolejną próbę aktualizacji: model widzi stary active 900 i pending 1200, ale nie ma jawnej informacji, dlaczego zastąpienie nie zostało wykonane. Jest to ograniczenie interfejsu recovery, a nie dowód uszkodzenia wykonania przez reducer.

Backend działa zgodnie z kodem [`applyClassification`](../src/engine2-light/memory.mjs): cztery błędy są odtwarzalne, niezależne add zachowane, nieistniejący cel nie dopasowany heurystycznie. Zmiana withdraw tak, aby automatycznie działał na każdy status, nie naprawiłaby pominięć ani złożonego UUID, a zmieniałaby zatwierdzony kontrakt. Nie rekomenduję osłabienia kontroli referencji.

## 9. Porównanie rzeczywistych wyników Phase 1B i 1C

Punkt odniesienia: [ocena Phase 1B](engine2-light-phase1b-live-evaluation.md). Dodatkowo porównano surowe odpowiedzi wspólnych scenariuszy. Automatycznie potwierdzono dosłowną zgodność 8 wejść sensor-count i 3 multi-statement między runami.

| Obszar | Phase 1B | Phase 1C Smoke | Wniosek |
|---|---|---|---|
| A=3 i B=4 | A zachowane; B dopiero w 6, początkowo wyjaśnienie tylko w reason | A zachowane; B zapisane w shouldBe w 5 | Konkretna poprawa zapisu wyjaśnienia |
| Niepewność po wyjaśnieniu | Stara niepewność potwierdzona jako active i kopiowana; finalnie 6 starych rekordów problemowych | Stara aktywna kopia zastąpiona, ale oryginalne pending pozostaje | Lepsza projekcja active, nadal nieaktualna pełna pamięć robocza |
| Redundancja sensor/6–8 | Finalnie 17 active, w tym 10 pełnych nadmiarowych kopii tekstów | Finalnie 4 active, częściowe powtórzenie B=4 | Dużo mniej kopiowania, ale nie pełna poprawa: zniknęła też potrzebna treść |
| Nowe ustalenia sensor/6–7 | Brak montażu i porównań zapisany; kolejność procedura → decyzja zachowana, z zawężeniem do A | Brak montażu dopiero w 7; brak porównań i kolejność działań pominięte | Regresja kompletności mimo mniejszej liczby rekordów |
| Operacje zamknięcia | Dwa nielegalne resolve na active w turze 5 | Trzy nielegalne withdraw na pending w 6–8 | Nowy rodzaj błędu wyboru operacji. Ani jednego skutecznego withdraw w smoke |
| Multi: 900 → 1200 | Poprawnie zastąpione, stara kwota historyczna | Nieistniejące ID, potem oba budżety active | Regresja na tych samych wejściach |
| Multi: brak próby | Zapisany w 3 | Pominięty w 3 | Regresja |
| Multi: zakaz ponownego zakupu | Zasoby+zakaz w asIs | Ten sam problem | Brak poprawy kategoryzacji |
| Budżet 2500 → 2800 | W 26 turach poprawna główna korekta, stara instrukcja i zbędne correct na końcu | W 6 turach czysty aktualny budżet i zakres, bez instrukcji i zbędnych korekt | Obiecujące, ale inna długość/układ wejść; nie dowodzi poprawy długiej retencji |
| V-Clamp / praktyki | Zakaz korpusu w notWorking; cel i czas kanałów zachowane w osobnych turach. Dwa badania i archiwizacja błędnie shouldBe w late-correction | Zakaz i praktyki we właściwych kolumnach; w jednej długiej wypowiedzi pominięty cel i czas kanałów | Poprawa kategorii przy pogorszeniu kompletności; różne opakowanie danych |

To **nie jest kontrolowany A/B**: zmieniono prompt, kontrakt, dozwolony pusty przyrost, operację withdraw, wygenerowane ID i kolejność/scenariusze. Sensor/multi mają te same wypowiedzi i pełny kontekst w obu runach, ale tylko jedną replikację. Budżet jest skrócony z 26 do 6 tur; V-Clamp łączy wiele danych w jedną turę. W aktualnym runie połowa input korzysta z cache, a w Phase 1B cached=0. Mniejszy koszt lub mniej rekordów nie są dowodem lepszej pamięci.

## 10. Decyzja przed Phase 2 i przypadki regresyjne

**Rekomenduję jeszcze jedną minimalną iterację dotyczącą doboru celów i recovery, bez zmiany architektury i bez heurystyk backendu.** Konkretny zakres do rozważenia: udostępnić w istniejącym kontekście klasyfikatora zwięzłą diagnostykę ostatnich odrzuceń (kod, operacja, dokładny targetId, faktyczny status lub brak rekordu) oraz jasno powiązać ją z bieżącą pamięcią. Nie oznacza to dodatkowego requestu/retry ani automatycznej zmiany strategii. Rozróżnić w instrukcji naprawę nieudanego zastąpienia starego active od samego potwierdzenia treści pending; ID kopiować w całości z jednego istniejącego rekordu.

Taka zmiana może pomóc w zaobserwowanych powtórzeniach błędu, ale nie ma jeszcze dowodu, że rozwiąże wszystkie pominięcia. Nie należy obiecywać gotowości po samym wdrożeniu tej poprawki. Nowy ograniczony test live musi ocenić też ekstrakcję celu, czasu kanałów i nowej treści podczas recovery. Nie proponuję automatycznego wyboru podobnego ID, usuwania rekordów na podstawie kwoty ani rozszerzania withdraw jako doraźnego obejścia błędów modelu. W tym zadaniu nie wdrożono zmian.

Do zachowania jako regresje, z oryginalnymi raw i stanami przed/po tego runu:

1. **Sensor/3–5:** pending + active o tej samej treści, następnie correct aktywnej kopii. Należy zachować A=3, zapisać plan B=4 i osobno zamknąć oryginalne pending; brak automatycznej propagacji i kopiowania.
2. **Sensor/6–8:** trzy withdraw na tym samym needs_clarification. Odrzucenia nadal poprawne, ale przyszła poprawna odpowiedź modelu ma użyć legalnego rozstrzygnięcia; nie nazywać tego powtórnym wycofaniem superseded.
3. **Sensor/7:** niezależny add obok błędnego withdraw musi przejść technicznie. Osobno ocenić brak montażu w asIs, brak duplikatu B i utrwalenie kolejności procedura → decyzja.
4. **Multi/2:** dokładne błędne ID `895bab80-d76e-44d0-a790-a38dd8465ab7` przy istniejących dwóch źródłowych ID. Backend nie zgaduje, 900 pozostaje do legalnej korekty, propozycja 1200 i błąd są zachowane, niezależny zapis nie ginie.
5. **Multi/2–3:** technicznie błędna korekta tworzy pending, jego późniejsze correct nie może być uznane za semantyczną naprawę, jeśli 900 nadal active. Oczekiwana odpowiedź modelu musi rozliczyć oba rekordy jawnie, np. poprawić prawdziwy stary budżet i odrzucić zbędne pending. Utrwalić także nową informację o niewykonanej próbie.
6. **Budget/1–6:** zachować udaną ścieżkę: 2500 do korekty, 2800 z zakresem, wtorek i komputer bez przepisywania; brak aktywnej instrukcji czekania; organizacja rozmowy jawnie rozliczona. Wycofanie nieistniejącej instrukcji nie jest wymagane.
7. **V-Clamp/1:** kompletna długa wypowiedź z wymaganym celem „siła osiowa, nie sam moment” i zapisem czasu kanałów niezależnie od 100 Hz; właściwe kolumny zakazu, praktyk i 1000 N jako wymagania.
8. **Konwersacja i kategorie:** podsumowanie nie tworzy faktów; zakaz ponownego zakupu należy do shouldBe, obecny zasób do asIs. Testować semantycznie, bez wymuszania identycznych parafraz.

Offline powinno utrwalić mechanikę i historyczne błędy bez poprawiania raw. Odpowiedzi kontrolowane mogą wykazać, że poprawny stan jest osiągalny, lecz nie zastąpią ponownej oceny rzeczywistego modelu. Facylitacja, readiness, użyteczność Action Planu i naturalna rozmowa pozostają niezweryfikowane.

### Odpowiedzi końcowe

1. **Czy matryca jest aktualna i kompletna? Nie w całym smoke.** Budget ma poprawną aktualną treść ograniczeń; sensor ma stare pending i pominięcia, multi sprzeczne budżety, V-Clamp dwa istotne ubytki.
2. **Czy Phase 1C poprawiła sytuację? Częściowo.** Mniej kopiowania, B zapisane w turze wyjaśnienia, lepsze kategorie i czysty krótki budżet. Jednocześnie regresja multi i pominięcia sensor/V-Clamp; nie ma podstaw do globalnej deklaracji poprawy jakości.
3. **Kontrakt, prompt czy wykonanie backendu?** Bezpośrednio błędny dobór operacji/ID i pominięcia LLM. Prompt zawiera poprawne reguły, ale nie zapewnia ich wykonania; istotna luka recovery to brak diagnostyki odrzuceń w następnym kontekście. Wszystkie cztery odrzucenia i późniejsze zapisy są zgodne z kontraktem backendu.
4. **Phase 2 czy poprawka?** Najpierw ograniczona poprawka recovery/doboru celów i ponowna weryfikacja semantyczna. Samo zero błędów technicznych nie będzie wystarczające.
5. **Jakie regresje?** Konkretne osiem grup powyżej, przede wszystkim pending versus withdraw, złożone ID, pozostawione 900 po „naprawie” 1200 oraz pominięcia nowej treści podczas recovery.

Końcowe asercje offline potwierdziły ciągłą aktywność A=3, pozostawienie pending w sensor/3–8, przejście budżetu 2500 w odpowiedniej turze, zachowanie wtorku i zakazu komputera oraz dwa aktywne budżety multi/3. Kontrola hashy chronionych plików runtime, runs i prepared nie wykazała zmian. Sprawdzono również lokalne odnośniki raportu.

Nowe wywołania API w ramach analizy: **0**. Jedynym nowym plikiem zadania jest ten raport.
