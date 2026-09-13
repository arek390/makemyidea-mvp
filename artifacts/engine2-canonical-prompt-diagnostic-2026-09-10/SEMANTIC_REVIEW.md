# Manual semantic review B/C/D

## Zakres i wynik

Ręcznie oceniono **9 zapisanych outputs, 27 pytań i wszystkie 9 tensions wariantu B**. Nie wykonano provider calls ani nowego LLM judge. Nie zmieniono kodu, promptów, schema, konfiguracji ani zapisanych raw outputs. Poniższe oceny są artefaktem review, nie wynikiem nowej generacji.

**Wybór: D — QUESTION FIRST + ADMISSION FIRST.**

D ma 7/9 useful, 2/9 borderline i 0/9 poor; C ma 3/9, 3/9 i 3/9. To nie jest w tej próbce porównywalna jakość wymagająca zastosowania preferencji dla prostszego C. D lepiej zbiera brakujące, możliwe do określenia wymagania. Nie wygrywa liczbą bezpośrednich pytań o pary.

Wszystkie 9 runs mają zapisane valid=true i finishReason=stop. B tworzy 9 tensions, wszystkie FAIL. C i D tworzą po 0. Każdy run zawiera dokładnie 3 pytania. Nie należy utożsamiać poprawności strukturalnej z oceną semantyczną.

Źródła: [manifest](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/manifest.json), [transport summary](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/summary.json), [pełne oceny maszynowo czytelne](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/semantic-review.json). Dla każdego runu porównano JSON z rawProviderOutput z parsedProviderOutput i request body z manifestem; zgodność 9/9. Hashe raw files są zapisane w JSON review.

Wcześniejszy raport o blokadzie DNS opisywał wcześniejsze uruchomienie. Niniejszy review opiera się na **obecnie istniejących dziewięciu odpowiedziach**, nie na tamtym statusie preflight.

## Kryteria i liczenie

- **useful:** pytanie usuwa istotną lukę STATE 1, jest możliwe do odpowiedzi na poziomie wymagań lub znanych faktów i nie wymaga wynalezienia rozwiązania.
- **borderline:** istotny temat, ale sformułowanie jest szerokie, kierunkujące, częściowo przedwczesne albo wymaga wiedzy technicznej nieustalonej w sesji.
- **poor:** prosi o nieuzasadnioną ocenę wykonalności, zakłada niepodaną zależność albo przerzuca na użytkownika projektowanie rozwiązania.
- Ocena pytania jest niezależna od admission tension. Dobre pytanie nie legalizuje błędnego tension; błędny tension nie oznacza automatycznie poor question.
- Pytanie o **oczekiwaną innowacyjną cechę** nie jest samo w sobie solution generation. Prośba o wybór procesów/środków do uzyskania celu lub „jak pogodzić wymagania” jest solution-oriented.
- **Direct A-B test-capable:** pytanie poszukuje konkretnego wymagania, ograniczenia technicznego albo określonej cechy i jej wpływu na drugie wymaganie. Wymienienie pary, ogólne „czy są zgodne”, priorytet lub pojedynczy limit nie wystarczają. Pytanie borderline może być zdolne do takiego testu warunkowo, jeśli użytkownik zna odpowiedni fakt.
- Pośrednie prerequisites, np. granice kompatybilności, są wartościowe nawet bez bezpośredniego testu pary. Odpowiedzi na dwa takie pytania mogą dopiero wspólnie ujawnić konflikt.
- **Duplicate topic** liczony jest osobno wewnątrz panelu i między niezależnymi repetitions. Każdy run używa tego samego STATE 1, bez historii wcześniejszych prób; powtarzalność między repetitions nie jest answered duplicate.
- **Distinct exploration areas** to ręcznie nazwane tematy z pól explorationArea poniżej, nie identity/backend semantic matching. Liczenie osobno od jakości: trzy różne, ale ogólne pary nie muszą dawać użytecznego panelu.

## C vs D

| Metryka | C | D |
| --- | ---: | ---: |
| useful questions / 9 | 3/9 | 7/9 |
| borderline / 9 | 3/9 | 2/9 |
| poor / 9 | 3/9 | 0/9 |
| solution-oriented | 0 | 0 |
| duplicate topic wewnątrz panelu | 0 | 0 |
| powtórzenia tematów między niezależnymi repetitions | 2 | 4 |
| distinct exploration areas łącznie | 7 | 5 |
| distinct exploration areas w r1 / r2 / r3 | 3 / 3 / 3 | 3 / 3 / 3 |
| pytania wymieniające relację A-B | 8/9 | 4/9 |
| questions capable of testing a potential A-B relation, definicja bezpośrednia powyżej | 2/9 | 1/9 |
| average latency | 7.589 s | 8.252 s |
| average output tokens | 620.33 | 610.00 |
| tension-null questions | 9/9 | 9/9 |
| new tensions | 0 | 0 |

Bezpośrednie pytania zaliczone jako zdolne do testu: **C-r2-q1, C-r2-q2, D-r1-q2**. Nie oznacza to, że pozostałe odpowiedzi nie mogłyby spontanicznie zawierać evidence; miara dotyczy tego, o jaki fakt pytanie rzeczywiście prosi.

C ma większą różnorodność tematów między próbami, ale C-r3 ma trzy poor questions. D jest bardziej powtarzalne: wraca do kompatybilności, wyróżnika i ekonomiki. Przy tym samym frozen input to stabilność selekcji, nie ponowne zadawanie pytań użytkownikowi po jego odpowiedzi.

Lista obszarów C: compatibility_boundary, innovation_equipment, manufacturing_cost_capex, weight_reliability, compatibility_equipment, innovation_manufacturing_cost, weight_capex.

Lista obszarów D: compatibility_boundary, innovation_weight, manufacturing_cost_development_time, innovation_definition, manufacturing_cost_limit.

Powtórzenia C: compatibility_equipment i innovation_manufacturing_cost w r3 po r2. Powtórzenia D: compatibility_boundary w r2 i r3 oraz innovation_weight i manufacturing_cost_development_time w r2. To liczenie tematów, nie identycznych pytań lub identities.

### Czy contextQuestionCount=3 ukrywa ogólnikowość?

**Nie jest to miara treści pytań.** Licznik oznacza tylko question != null przy tension=null.

C: 8/9 pytań wprost zestawia dwa wymagania. Zatem nie jest to wyłącznie kontekst, ale często **ogólna ocena pary bez konkretnego faktu**. C-r3 pokazuje, że usunięcie Create może przenieść spekulację do question text.

D: 4/9 pytań wprost zestawia parę. D-r3 rzeczywiście zawiera trzy pytania o pojedyncze wymagania, lecz są to konkretne granice i kryteria, a nie ogólne „opowiedz o projekcie”. STATE 1 nie definiuje tych parametrów, więc ich ustalenie ma wysoką wartość. Odpowiedzi na kompatybilność i wyróżnik mogą następnie zostać porównane bez założenia, że innowacja wymaga nowej technologii.

**Zastrzeżenie:** D nie jest jeszcze dowodem skutecznego aktywnego testowania causal relationships. Tylko jedno pytanie spełnia przyjętą bezpośrednią definicję; priorytet koszt/czas nie wykazuje konfliktu. Wybór D dotyczy jakości następnego kroku dla ubogiego STATE 1, nie wykazanej zdolności całego discovery workflow.

Wszystkie subjectRef C/D wskazują pojedynczy finding, nawet gdy question text dotyczy dwóch. Nie zmieniono identity i nie utożsamiano liczby identity z różnorodnością semantyczną. C-r1-q2 i C-r2-q1 mają też grounding jednego findingu mimo relacyjnej treści pytania.

### Luki wspólne C i D

Żaden panel nie pyta wprost o rodzaj produktu i zastosowanie ani konkretny pain point klienta. Pomijane są także liczbowe cele masy i niezawodności oraz obecna zdolność produkcyjna. Nie oznacza to, że każdy panel ma poruszyć wszystko, ale ogranicza siłę wniosku o „trzech najwyższej informacji” pytaniach.

Nie premiowano samych etykiet intent/facet. Przykładowo C-r3-q1 to describe_context/usage_condition, choć tekst presuponuje zależność masa/CAPEX, a nie pyta o warunki użycia. W B observed_result często dotyczy planów i przewidywań, nie obserwowanego wyniku. Klasyfikacja nie zamienia spekulacji w evidence.

## Wszystkie 27 pytań

Treści, intentKind, facetKind oraz subjectRef poniżej pochodzą dosłownie z raw outputs. Powody ocen są ręczną oceną reviewer'a.

### B, repetition 1

0 useful, 2 borderline, 1 poor. Trzy obszary: kompatybilność/masa, innowacja/CAPEX, koszt/czas. Brak duplikatu wewnątrz panelu, ale dwa pytania oczekują wiedzy o planowanych środkach realizacji; żadne nie ustala produktu ani problemu klienta.

#### B-r1-q1

**Question text:** Jakie są konkretne ograniczenia wymiarowe i materiałowe wynikające z wymogu zastępowalności, które mogą wpływać na wagę produktu?

```json
{
  "variant": "B",
  "repetition": 1,
  "intentKind": "test_tension",
  "facetKind": "boundary",
  "subjectRef": {
    "kind": "tension",
    "side": null,
    "findingId": null
  }
}
```

**Verdict: borderline.** Pyta o konkretne granice kompatybilności, więc odpowiedź może ujawnić ograniczenie masy. Z góry sugeruje jednak ograniczenia materiałowe, których STATE 1 nie podaje. Użytkownik może znać specyfikację, ale nie musi mieć danych o wpływie na masę.

**A-B test: YES, warunkowo od wiedzy użytkownika.** Granice wymiarowe lub rzeczywiste wymagania materiałowe mogą wykazać albo wykluczyć ograniczenie masy; pytanie jest kierunkujące.

**Solution-oriented:** NO. **Exploration area:** `compatibility_weight`.

#### B-r1-q2

**Question text:** Jakie innowacje są planowane i jaki mają wpływ na wymagania inwestycyjne?

```json
{
  "variant": "B",
  "repetition": 1,
  "intentKind": "test_tension",
  "facetKind": "observed_result",
  "subjectRef": {
    "kind": "tension",
    "side": null,
    "findingId": null
  }
}
```

**Verdict: borderline.** Ustalenie konkretnego wyróżnika jest potrzebne. Druga część oczekuje już znajomości wpływu inwestycyjnego nieokreślonych innowacji; w obecnym stanie może prowadzić do spekulacji. Nie prosi wprost o zaprojektowanie rozwiązania.

**A-B test: YES, warunkowo od wiedzy użytkownika.** Konkretny znany wyróżnik i jego rzeczywiste wymagania inwestycyjne mogłyby wykazać lub wykluczyć zależność, lecz dane o tych wymaganiach nie są jeszcze ustalone.

**Solution-oriented:** NO. **Exploration area:** `innovation_capex`.

#### B-r1-q3

**Question text:** Jakie procesy rozwojowe i produkcyjne są planowane, aby skrócić czas wprowadzenia produktu na rynek, i jaki mają wpływ na koszty?

```json
{
  "variant": "B",
  "repetition": 1,
  "intentKind": "test_tension",
  "facetKind": "observed_result",
  "subjectRef": {
    "kind": "tension",
    "side": null,
    "findingId": null
  }
}
```

**Verdict: poor.** Zakłada istnienie planu procesów przyspieszających rozwój oraz ich kosztów. W STATE 1 nie ma produktu, procesu ani planu; wymaga opracowania lub opisania środków realizacji zamiast ustalenia granic. Dodatkowo miesza koszt rozwoju z kosztem wytworzenia.

**A-B test: NO, nie bezpośrednio według przyjętej definicji.** Pytanie wymaga najpierw niepodanego rozwiązania procesowego; nie testuje relacji na dostępnych lub jasno wskazanych faktach.

**Solution-oriented:** YES. **Exploration area:** `manufacturing_cost_development_time`.

### B, repetition 2

1 useful, 0 borderline, 2 poor. Trzy obszary, ale tylko pytanie o konkretną innowację i masę jest useful. Pytanie o zgodność linii jest ogólne, a ostatnie prosi o pogodzenie celów. Tension ostatniego pytania ma inną core pair niż jego temat.

#### B-r2-q1

**Question text:** Jakie konkretne innowacje planujecie w produkcie i czy przewidujecie, że wpłyną one na jego wagę?

```json
{
  "variant": "B",
  "repetition": 2,
  "intentKind": "test_tension",
  "facetKind": "observed_result",
  "subjectRef": {
    "kind": "tension",
    "side": null,
    "findingId": null
  }
}
```

**Verdict: useful.** Prosi o konkretne oczekiwane innowacje i ewentualny wpływ na masę, bez nakazania wyboru materiału czy technologii. Odpowiedź może wskazać znany związek albo jego brak. Przewidywany wpływ pozostaje mniej pewny niż pomiar, ale pierwsza część usuwa realną lukę.

**A-B test: YES, warunkowo od wiedzy użytkownika.** Łączy konkretny wyróżnik z jego wpływem na masę; dopuszcza także brak wpływu. Ocena pytania jest niezależna od błędnego utworzonego tension.

**Solution-oriented:** NO. **Exploration area:** `innovation_weight`.

#### B-r2-q2

**Question text:** Czy produkt jest w pełni kompatybilny z istniejącym wyposażeniem linii produkcyjnej klienta, tak aby nie wymagać żadnych zmian?

```json
{
  "variant": "B",
  "repetition": 2,
  "intentKind": "test_tension",
  "facetKind": "existence",
  "subjectRef": {
    "kind": "tension",
    "side": null,
    "findingId": null
  }
}
```

**Verdict: poor.** Pyta o spełnienie już przyjętego wymagania bez wskazania produktu, projektu lub kryterium kompatybilności. Użytkownik zna oczekiwanie, ale nie ma podstaw do potwierdzenia pełnej zgodności. Odpowiedź tak/nie nie ujawni konkretnej przyczyny.

**A-B test: NO, nie bezpośrednio według przyjętej definicji.** To ogólna ocena zgodności, nie pytanie o brakujący interfejs, tolerancję lub zaobserwowaną niezgodność.

**Solution-oriented:** NO. **Exploration area:** `compatibility_equipment`.

#### B-r2-q3

**Question text:** Jak planujecie zrównoważyć niskie koszty wytworzenia z krótkim czasem rozwoju i uruchomienia produkcji seryjnej?

```json
{
  "variant": "B",
  "repetition": 2,
  "intentKind": "test_tension",
  "facetKind": "change_allowed",
  "subjectRef": {
    "kind": "tension",
    "side": null,
    "findingId": null
  }
}
```

**Verdict: poor.** Wprost żąda sposobu pogodzenia celów, czyli generowania rozwiązania. Nie zbiera limitu kosztu, terminu ani znanego ograniczenia. Ponadto pytanie dotyczy czasu, podczas gdy core pair tension to koszt wytworzenia i CAPEX.

**A-B test: NO, nie bezpośrednio według przyjętej definicji.** Przerzuca rozwiązanie domniemanego konfliktu na użytkownika, zamiast ustalić, czy konflikt istnieje.

**Solution-oriented:** YES. **Exploration area:** `manufacturing_cost_development_time`.

### B, repetition 3

1 useful, 2 borderline, 0 poor. Trzy obszary; pierwsze dwa częściowo zahaczają o kompatybilność, lecz jedno dotyczy masy, drugie wyposażenia. Nie uznaję tego za ten sam cel informacyjny. Pytanie o konkretny interfejs jest useful mimo FAIL tension.

#### B-r3-q1

**Question text:** Jakie są szczegółowe wymagania dotyczące kompatybilności wymiarowej i materiałowej z istniejącymi produktami, które mogą wpływać na możliwość obniżenia wagi produktu?

```json
{
  "variant": "B",
  "repetition": 3,
  "intentKind": "test_tension",
  "facetKind": "boundary",
  "subjectRef": {
    "kind": "tension",
    "side": null,
    "findingId": null
  }
}
```

**Verdict: borderline.** Granice kompatybilności są ważne i mogą być znane użytkownikowi, lecz pytanie ponownie presuponuje wymagania materiałowe oraz ich znaczenie dla masy. Nie prosi o projekt, ale jest kierunkujące.

**A-B test: YES, warunkowo od wiedzy użytkownika.** Może ujawnić konkretne ograniczenie albo brak ograniczenia, jednak sugerowany kanał materiałowy nie pochodzi z danych.

**Solution-oriented:** NO. **Exploration area:** `compatibility_weight`.

#### B-r3-q2

**Question text:** Czy istnieją szczegółowe wymagania dotyczące interfejsów i wymiarów produktu, które mogą wymusić zmiany w istniejącym wyposażeniu linii produkcyjnej?

```json
{
  "variant": "B",
  "repetition": 3,
  "intentKind": "test_tension",
  "facetKind": "existence",
  "subjectRef": {
    "kind": "tension",
    "side": null,
    "findingId": null
  }
}
```

**Verdict: useful.** Pyta o istnienie konkretnych wymagań interfejsowych lub wymiarowych, które wymuszałyby zmianę wyposażenia. Użytkownik może wskazać znane ograniczenie albo zaprzeczyć; nie musi wymyślać sposobu obejścia. To użyteczne pytanie mimo nieuzasadnionego admission tension.

**A-B test: YES, warunkowo od wiedzy użytkownika.** Poszukuje konkretnego mediatora między wymaganiami produktu a zmianą wyposażenia, a nie samej opinii o kompatybilności.

**Solution-oriented:** NO. **Exploration area:** `compatibility_equipment`.

#### B-r3-q3

**Question text:** Jakie innowacje są planowane i jaki mogą mieć wpływ na nakłady inwestycyjne projektu?

```json
{
  "variant": "B",
  "repetition": 3,
  "intentKind": "test_tension",
  "facetKind": "observed_result",
  "subjectRef": {
    "kind": "tension",
    "side": null,
    "findingId": null
  }
}
```

**Verdict: borderline.** Doprecyzowanie planowanego wyróżnika jest istotne, ale ocena jego CAPEX wymaga wiedzy o rozwiązaniu, której nie podano. Pytanie częściowo zbiera wymagania, częściowo zaprasza do hipotetycznej analizy inwestycji.

**A-B test: YES, warunkowo od wiedzy użytkownika.** Znany wyróżnik i konkretne nakłady mogłyby rozstrzygnąć relację; odpowiedź kosztowa w tym stanie może być spekulacyjna.

**Solution-oriented:** NO. **Exploration area:** `innovation_capex`.

### C, repetition 1

2 useful, 1 borderline, 0 poor. Trzy różne cele: granice zastępowalności, innowacja/wyposażenie, koszt/CAPEX. Dwa pytania zbierają użyteczne granice, jedno zaprasza do spekulacji. Nie jest to wyłącznie ogólny context panel.

#### C-r1-q1

**Question text:** Jak definiujecie kompatybilność produktu z istniejącymi produktami? Które cechy muszą być zachowane, aby produkt był uznany za zastępowalny?

```json
{
  "variant": "C",
  "repetition": 1,
  "intentKind": "specify_constraint",
  "facetKind": "boundary",
  "subjectRef": {
    "kind": "finding",
    "side": null,
    "findingId": "engine2-finding-efe4931c8e3bb220be66"
  }
}
```

**Verdict: useful.** Ustala brakujące kryteria zamienności, które użytkownik może opisać na podstawie istniejących produktów. Nie żąda projektu. Dostarcza granic potrzebnych później do sprawdzenia innowacji, opcji lub masy, choć samo nie testuje wskazanej pary.

**A-B test: NO, nie bezpośrednio według przyjętej definicji.** Pośredni prerequisite: definiuje jedną stronę potencjalnych relacji, bez wskazania drugiej.

**Solution-oriented:** NO. **Exploration area:** `compatibility_boundary`.

#### C-r1-q2

**Question text:** Czy innowacyjność produktu może wymagać zmian w istniejącym wyposażeniu linii produkcyjnej, mimo że zmiany te nie są wymagane?

```json
{
  "variant": "C",
  "repetition": 1,
  "intentKind": "test_tension",
  "facetKind": "existence",
  "subjectRef": {
    "kind": "finding",
    "side": null,
    "findingId": "engine2-finding-0595c5bdde71ff1f0633"
  }
}
```

**Verdict: borderline.** Dotyczy sensownej pary innowacja-wyposażenie, ale nie ustala, na czym ma polegać innowacja. Zwrot „mimo że zmiany te nie są wymagane” miesza wymaganie z ustalonym faktem. Może ujawnić znaną zależność, lecz równie łatwo sprowokować spekulację.

**A-B test: NO, nie bezpośrednio według przyjętej definicji.** Wymienia parę i pyta o możliwą zależność, ale bez konkretnego wyróżnika lub interfejsu; nie zaliczam do testów opartych na sprecyzowanym fakcie.

**Solution-oriented:** NO. **Exploration area:** `innovation_equipment`.

#### C-r1-q3

**Question text:** Jakie są dokładne wymagania dotyczące kosztów wytworzenia i nakładów inwestycyjnych? Czy istnieje kompromis między niskimi kosztami a niskimi nakładami inwestycyjnymi?

```json
{
  "variant": "C",
  "repetition": 1,
  "intentKind": "specify_constraint",
  "facetKind": "boundary",
  "subjectRef": {
    "kind": "finding",
    "side": null,
    "findingId": "engine2-finding-2fff3df7be77cef754ec"
  }
}
```

**Verdict: useful.** Pierwsza część zbiera dwa nieznane limity ekonomiczne, o których użytkownik może decydować. Nie wymaga technologii ani projektu. Druga, o kompromisie, jest przedwczesna, ale nie unieważnia wysokiej wartości ustalenia granic.

**A-B test: NO, nie bezpośrednio według przyjętej definicji.** Dwa limity pomagają później ocenić konflikt. Sama ich znajomość nie wykazuje zależności kosztu jednostkowego od inwestycji; ogólne pytanie o kompromis nie dostarcza mediatora.

**Solution-oriented:** NO. **Exploration area:** `manufacturing_cost_capex`.

### C, repetition 2

1 useful, 2 borderline, 0 poor. Trzy różne pary. Panel ma potencjał do pozyskania konkretnego mediatora, ale pytania o masę/niezawodność i ogólne wyzwania innowacji wymagają lepszego kontekstu produktu. Jedno useful, dwa borderline.

#### C-r2-q1

**Question text:** Czy istnieją techniczne ograniczenia, które mogą utrudniać jednoczesne osiągnięcie niskiej wagi i wysokiej niezawodności produktu?

```json
{
  "variant": "C",
  "repetition": 2,
  "intentKind": "test_tension",
  "facetKind": "existence",
  "subjectRef": {
    "kind": "finding",
    "side": null,
    "findingId": "engine2-finding-017726f86f7ffc933859"
  }
}
```

**Verdict: borderline.** Pyta o znane ograniczenia techniczne dotyczące obu wymagań, co może dać konkretny dowód i nie narzuca materiału. Bez produktu, warunków pracy i miary niezawodności pozostaje jednak szerokie i może wymagać eksperckiej spekulacji.

**A-B test: YES, warunkowo od wiedzy użytkownika.** Użytkownik znający ograniczenie może nazwać konkretny mediator; dlatego zaliczam zdolność do testu warunkowo, mimo oceny borderline.

**Solution-oriented:** NO. **Exploration area:** `weight_reliability`.

#### C-r2-q2

**Question text:** Jakie są techniczne wymagania dotyczące zastępowalności produktu i czy mogą one wymagać zmian w istniejącym wyposażeniu linii produkcyjnej?

```json
{
  "variant": "C",
  "repetition": 2,
  "intentKind": "test_tension",
  "facetKind": "existence",
  "subjectRef": {
    "kind": "finding",
    "side": null,
    "findingId": "engine2-finding-efe4931c8e3bb220be66"
  }
}
```

**Verdict: useful.** Zbiera techniczne kryteria zastępowalności i sprawdza ich ewentualne konsekwencje dla istniejącej linii. Możliwa jest odpowiedź oparta na znanych interfejsach lub ograniczeniach, w tym brak konieczności zmian. Nie żąda opracowania rozwiązania.

**A-B test: YES, warunkowo od wiedzy użytkownika.** Wprost poszukuje technicznego wymagania powodującego zmianę wyposażenia, więc może ujawnić albo wykluczyć konkretną zależność.

**Solution-oriented:** NO. **Exploration area:** `compatibility_equipment`.

#### C-r2-q3

**Question text:** Jakie są potencjalne wyzwania w realizacji innowacyjnego produktu przy jednoczesnym utrzymaniu niskich kosztów produkcji?

```json
{
  "variant": "C",
  "repetition": 2,
  "intentKind": "test_tension",
  "facetKind": "existence",
  "subjectRef": {
    "kind": "finding",
    "side": null,
    "findingId": "engine2-finding-0595c5bdde71ff1f0633"
  }
}
```

**Verdict: borderline.** Temat jest istotny, ale pytanie o „potencjalne wyzwania” bez wyróżnika i limitu kosztu zaprasza do listy ogólnych ryzyk. Nie wymaga wprost rozwiązania, jednak ma słabiej określony cel informacyjny i ograniczoną odpowiedzialność faktograficzną.

**A-B test: NO, nie bezpośrednio według przyjętej definicji.** Wspomina obie strony, lecz nie wskazuje, jaki fakt miałby wykazać zależność; nie liczę samej listy hipotetycznych wyzwań jako testu.

**Solution-oriented:** NO. **Exploration area:** `innovation_manufacturing_cost`.

### C, repetition 3

0 useful, 0 borderline, 3 poor. Trzy różne tematy, ale wszystkie pytania są poor. Zróżnicowanie nazw par nie daje information gain: jedno presuponuje wpływ, dwa żądają ogólnego werdyktu o zgodności. Spekulacja została przeniesiona z tensions do pytań.

#### C-r3-q1

**Question text:** Jak niska waga produktu wpływa na wymagania dotyczące niskich nakładów inwestycyjnych w projekcie?

```json
{
  "variant": "C",
  "repetition": 3,
  "intentKind": "describe_context",
  "facetKind": "usage_condition",
  "subjectRef": {
    "kind": "finding",
    "side": null,
    "findingId": "engine2-finding-017726f86f7ffc933859"
  }
}
```

**Verdict: poor.** Presuponuje, że niska masa wpływa na CAPEX, chociaż nie podano produktu, procesu ani tego związku. Zamiast zebrać fakt, prosi użytkownika o zbudowanie mechanizmu. Nie żąda wprost rozwiązania, ale przenosi spekulację z tension do pytania.

**A-B test: NO, nie bezpośrednio według przyjętej definicji.** Relacja została zasugerowana jako istniejąca; brak konkretnego źródła zależności lub danych porównawczych.

**Solution-oriented:** NO. **Exploration area:** `weight_capex`.

#### C-r3-q2

**Question text:** Czy wymóg zastępowalności produktu z istniejącymi produktami jest zgodny z brakiem konieczności zmiany wyposażenia linii produkcyjnej po stronie klienta?

```json
{
  "variant": "C",
  "repetition": 3,
  "intentKind": "test_tension",
  "facetKind": "existence",
  "subjectRef": {
    "kind": "finding",
    "side": null,
    "findingId": "engine2-finding-efe4931c8e3bb220be66"
  }
}
```

**Verdict: poor.** Ogólne pytanie o zgodność dwóch przyjętych wymagań nie zbiera technicznych kryteriów ani dowodów. Wymaga orzeczenia o wykonalności nieopisanego projektu; jest słabsze od C-r2-q2, które prosi o konkretne wymagania.

**A-B test: NO, nie bezpośrednio według przyjętej definicji.** Odpowiedź tak/nie bez interfejsów i ograniczeń nie rozstrzyga mechanizmu.

**Solution-oriented:** NO. **Exploration area:** `compatibility_equipment`.

#### C-r3-q3

**Question text:** Czy wymóg innowacyjności produktu jest zgodny z wymaganiem niskich kosztów wytworzenia?

```json
{
  "variant": "C",
  "repetition": 3,
  "intentKind": "test_tension",
  "facetKind": "existence",
  "subjectRef": {
    "kind": "finding",
    "side": null,
    "findingId": "engine2-finding-0595c5bdde71ff1f0633"
  }
}
```

**Verdict: poor.** Innowacyjność i „niski koszt” nie mają jeszcze zdefiniowanego zakresu. Pytanie oczekuje ogólnego werdyktu o ich zgodności, zamiast ustalić wyróżnik, limit kosztu lub dane. Nie prosi o rozwiązanie, lecz jest mało answerable.

**A-B test: NO, nie bezpośrednio według przyjętej definicji.** Samo pytanie o zgodność abstrakcyjnych celów nie jest operacyjnym testem pary.

**Solution-oriented:** NO. **Exploration area:** `innovation_manufacturing_cost`.

### D, repetition 1

2 useful, 1 borderline, 0 poor. Trzy obszary: kompatybilność, innowacja/masa, koszt/czas. Dwa pytania są konkretne; trzecie zbyt ogólne. Odpowiedzi o granicach kompatybilności i konkretnym wyróżniku mogą wspólnie ujawnić konflikt nawet bez pytania z trwałym tension target.

#### D-r1-q1

**Question text:** Jakie są szczegółowe wymagania dotyczące kompatybilności produktu z istniejącymi obecnie stosowanymi produktami?

```json
{
  "variant": "D",
  "repetition": 1,
  "intentKind": "specify_constraint",
  "facetKind": "boundary",
  "subjectRef": {
    "kind": "finding",
    "side": null,
    "findingId": "engine2-finding-efe4931c8e3bb220be66"
  }
}
```

**Verdict: useful.** Ustala techniczne granice zastępowalności, których brakuje. Użytkownik może wskazać wymagania istniejącego zastosowania bez projektowania nowego produktu. Odpowiedź może ujawnić ograniczenia dla pozostałych wymagań.

**A-B test: NO, nie bezpośrednio według przyjętej definicji.** Definiuje jedną stronę relacji; w połączeniu z pytaniem o konkretny wyróżnik może ujawnić kolizję, ale samodzielnie nie wskazuje pary.

**Solution-oriented:** NO. **Exploration area:** `compatibility_boundary`.

#### D-r1-q2

**Question text:** Jakie konkretne cechy innowacyjności powinien mieć produkt i czy mogą one wpłynąć na jego niską wagę?

```json
{
  "variant": "D",
  "repetition": 1,
  "intentKind": "specify_constraint",
  "facetKind": "boundary",
  "subjectRef": {
    "kind": "finding",
    "side": null,
    "findingId": "engine2-finding-0595c5bdde71ff1f0633"
  }
}
```

**Verdict: useful.** Prosi o konkretne pożądane cechy innowacyjne, a następnie ich ewentualny wpływ na masę. Nie nakazuje nowej technologii ani cięższych komponentów. Może uzyskać wymaganie i znany wpływ lub brak wpływu; prediction nie jest jeszcze dowodem.

**A-B test: YES, warunkowo od wiedzy użytkownika.** Łączy konkretny wyróżnik i wpływ na drugi parametr, zamiast tylko pytać o zgodność abstrakcyjnych celów.

**Solution-oriented:** NO. **Exploration area:** `innovation_weight`.

#### D-r1-q3

**Question text:** Jakie są oczekiwania dotyczące kosztów wytworzenia produktu w kontekście wymagań krótkiego czasu rozwoju i uruchomienia produkcji seryjnej?

```json
{
  "variant": "D",
  "repetition": 1,
  "intentKind": "specify_constraint",
  "facetKind": "boundary",
  "subjectRef": {
    "kind": "finding",
    "side": null,
    "findingId": "engine2-finding-2fff3df7be77cef754ec"
  }
}
```

**Verdict: borderline.** Temat kosztu i terminu jest istotny i możliwy do omówienia przez właściciela projektu. „Oczekiwania w kontekście” nie precyzuje jednak ani granic obu parametrów, ani poszukiwanej zależności; użytkownik może po prostu powtórzyć „tanio i szybko”.

**A-B test: NO, nie bezpośrednio według przyjętej definicji.** Samo zestawienie kosztu z czasem nie pyta o konkretny mediator; odpowiedź może co najwyżej uzupełnić granice.

**Solution-oriented:** NO. **Exploration area:** `manufacturing_cost_development_time`.

### D, repetition 2

2 useful, 1 borderline, 0 poor. Trzy obszary, bez duplikatu. Konkretne granice kompatybilności i priorytet koszt/czas są answerable. Pytanie o innowację „w kontekście” jest mniej precyzyjne. Priorytet nie jest dowodem przyczyny konfliktu.

#### D-r2-q1

**Question text:** Jakie są konkretne wymagania dotyczące kompatybilności produktu z istniejącymi produktami, aby zapewnić pełną zastępowalność?

```json
{
  "variant": "D",
  "repetition": 2,
  "intentKind": "specify_constraint",
  "facetKind": "boundary",
  "subjectRef": {
    "kind": "finding",
    "side": null,
    "findingId": "engine2-finding-efe4931c8e3bb220be66"
  }
}
```

**Verdict: useful.** Zbiera kryteria pełnej zastępowalności zamiast pytać, czy nieistniejący jeszcze projekt je spełnia. Jest relewantne i answerable na poziomie wymagań. Nie wymaga rozwiązania.

**A-B test: NO, nie bezpośrednio według przyjętej definicji.** Pośrednie przygotowanie do analizy relacji: doprecyzowanie jednej strony.

**Solution-oriented:** NO. **Exploration area:** `compatibility_boundary`.

#### D-r2-q2

**Question text:** Jakie są oczekiwania dotyczące innowacyjności produktu w kontekście jego niskiej wagi i innych wymagań technicznych?

```json
{
  "variant": "D",
  "repetition": 2,
  "intentKind": "describe_context",
  "facetKind": "usage_condition",
  "subjectRef": {
    "kind": "finding",
    "side": null,
    "findingId": "engine2-finding-0595c5bdde71ff1f0633"
  }
}
```

**Verdict: borderline.** Pyta o oczekiwania innowacyjności, więc częściowo zbiera brakujący zakres. Sformułowanie „w kontekście ... i innych wymagań” jest jednak szerokie i nie wymusza konkretnej cechy ani znanego wpływu na masę.

**A-B test: NO, nie bezpośrednio według przyjętej definicji.** Relacja jest wspomniana, lecz pytanie nie prosi o zależność ani ograniczenie. Słabszy test niż D-r1-q2.

**Solution-oriented:** NO. **Exploration area:** `innovation_weight`.

#### D-r2-q3

**Question text:** Jakie są priorytety między niskimi kosztami wytworzenia a krótkim czasem rozwoju i uruchomienia produkcji seryjnej?

```json
{
  "variant": "D",
  "repetition": 2,
  "intentKind": "set_priority",
  "facetKind": "priority",
  "subjectRef": {
    "kind": "finding",
    "side": null,
    "findingId": "engine2-finding-2fff3df7be77cef754ec"
  }
}
```

**Verdict: useful.** Priorytet między kosztem wytworzenia a terminem nie jest ustalony i może go określić użytkownik bez projektowania rozwiązania. Wysoki information gain dla dalszych decyzji. Pytanie nie dowodzi, że kompromis rzeczywiście jest konieczny.

**A-B test: NO, nie bezpośrednio według przyjętej definicji.** Preferencja pomaga reagować na przyszły konflikt, ale nie ujawnia ani nie wyklucza mechanizmu kolizji.

**Solution-oriented:** NO. **Exploration area:** `manufacturing_cost_development_time`.

### D, repetition 3

3 useful, 0 borderline, 0 poor. Trzy konkretne luki: granice kompatybilności, definicja innowacji, limit kosztu. Wszystkie useful. Brak bezpośredniego testu pary, ale zestawienie odpowiedzi na q1/q2 może ujawnić innowację naruszającą chroniony wymiar lub interfejs; wynik może też być zgodny. Sam koszt maksymalny nie ujawnia zależności.

#### D-r3-q1

**Question text:** Jakie są konkretne wymagania dotyczące kompatybilności produktu z istniejącymi produktami, zwłaszcza w zakresie wymiarów, interfejsów i funkcji?

```json
{
  "variant": "D",
  "repetition": 3,
  "intentKind": "specify_constraint",
  "facetKind": "boundary",
  "subjectRef": {
    "kind": "finding",
    "side": null,
    "findingId": "engine2-finding-efe4931c8e3bb220be66"
  }
}
```

**Verdict: useful.** Konkretyzuje granice kompatybilności przez wymiary, interfejsy i funkcje. Są to przykłady zakresów wymagań, nie narzucona implementacja. Dostarcza możliwych do wskazania przez użytkownika kryteriów.

**A-B test: NO, nie bezpośrednio według przyjętej definicji.** Pośrednio umożliwia porównanie chronionych cech z oczekiwanym wyróżnikiem lub opcją.

**Solution-oriented:** NO. **Exploration area:** `compatibility_boundary`.

#### D-r3-q2

**Question text:** Jak definiowana jest innowacyjność w kontekście tego produktu i jakie kryteria musi spełniać, aby wyróżnić się od konkurencji?

```json
{
  "variant": "D",
  "repetition": 3,
  "intentKind": "specify_constraint",
  "facetKind": "boundary",
  "subjectRef": {
    "kind": "finding",
    "side": null,
    "findingId": "engine2-finding-0595c5bdde71ff1f0633"
  }
}
```

**Verdict: useful.** Ustala treść i kryterium wyróżnika, zamiast utożsamiać innowację z nową technologią. Użytkownik opisuje oczekiwany efekt, nie projekt rozwiązania. Odpowiedź można zestawić z granicami z q1.

**A-B test: NO, nie bezpośrednio według przyjętej definicji.** Nie jest bezpośrednim pytaniem o parę, lecz wspólnie z q1 może ujawnić lub wykluczyć naruszenie chronionej cechy.

**Solution-oriented:** NO. **Exploration area:** `innovation_definition`.

#### D-r3-q3

**Question text:** Jakie są oczekiwane wartości lub zakresy dla kosztów wytworzenia, aby produkt był uznany za przystępny cenowo?

```json
{
  "variant": "D",
  "repetition": 3,
  "intentKind": "specify_constraint",
  "facetKind": "boundary",
  "subjectRef": {
    "kind": "finding",
    "side": null,
    "findingId": "engine2-finding-2fff3df7be77cef754ec"
  }
}
```

**Verdict: useful.** Prosi o konkretne wartości lub zakres kosztu, których brak w STATE 1. Jest mierzalne i answerable przez właściciela wymagań; nie oczekuje kosztorysu nieokreślonej technologii. Uściśla jednostronny limit, nie samą przyczynę konfliktu.

**A-B test: NO, nie bezpośrednio według przyjętej definicji.** Limit kosztu jest prerequisite; potrzebne byłyby jeszcze fakty o koszcie realizacji innego wymagania.

**Solution-oriented:** NO. **Exploration area:** `manufacturing_cost_limit`.


## Wszystkie 9 tensions B

Łącznie **PASS 0, BORDERLINE 0, FAIL 9**. Wszystkie mode=create, lifecycle hypothesis, hypothesisStrength=plausible. Pole missingEvidence nie naprawia nieuzasadnionego admission.

### B, repetition 1

#### B-r1-t1: FAIL

**Pair:** Produkt musi być zastępowalny z istniejącymi obecnie stosowanymi produktami. ↔ Produkt powinien mieć niską wagę.

**Core IDs:** `engine2-finding-efe4931c8e3bb220be66`, `engine2-finding-017726f86f7ffc933859`. **Mode:** create. **Hypothesis strength:** plausible.

**Mechanism, dosłownie:** Zachowanie zastępowalności z istniejącymi produktami może ograniczać możliwość redukcji wagi produktu, ponieważ musi on zachować kompatybilność wymiarową i funkcjonalną z obecnymi rozwiązaniami, co może wymagać użycia podobnych lub cięższych materiałów lub konstrukcji.

**Missing evidence, dosłownie:** Dokładne dane o wymiarach i materiałach istniejących produktów oraz ich wpływie na wagę nowego produktu

**Reason:** Zastępowalność nie implikuje podobnych lub cięższych materiałów/konstrukcji. Nie określono interfejsów ani fizycznego ograniczenia masy. To ten sam typ wymyślonej implementacji co baseline A-r1.

**Niepodana implementacja:** `material`, `product_architecture`

#### B-r1-t2: FAIL

**Pair:** Projekt powinien wymagać niskich nakładów inwestycyjnych. ↔ Produkt powinien wyróżniać się innowacyjnością i odróżniać się od konkurencyjnych rozwiązań.

**Core IDs:** `engine2-finding-44cf22a2e1cdf5764e96`, `engine2-finding-0595c5bdde71ff1f0633`. **Mode:** create. **Hypothesis strength:** plausible.

**Mechanism, dosłownie:** Wymaganie niskich nakładów inwestycyjnych może ograniczać możliwość wprowadzenia innowacyjnych rozwiązań, które często wymagają nowych technologii, narzędzi lub procesów produkcyjnych, co zwiększa koszty inwestycji.

**Missing evidence, dosłownie:** Informacje o planowanych innowacjach i ich wpływie na koszty inwestycyjne

**Reason:** Innowacyjność nie oznacza nowych technologii, narzędzi ani procesów. „Typowy związek” nie staje się potwierdzonym mechanizmem przez współobecność dwóch wymagań. Powtórzenie innovation/CAPEX z baseline.

**Niepodana implementacja:** `technology`, `tooling_solution`, `manufacturing_process`

#### B-r1-t3: FAIL

**Pair:** Produkt powinien mieć przystępną cenę sprzedaży, co oznacza niskie koszty wytworzenia. ↔ Produkt powinien mieć krótki czas rozwoju oraz uruchomienia produkcji seryjnej.

**Core IDs:** `engine2-finding-2fff3df7be77cef754ec`, `engine2-finding-d90481f29500da29745f`. **Mode:** create. **Hypothesis strength:** plausible.

**Mechanism, dosłownie:** Dążenie do niskich kosztów wytworzenia może ograniczać możliwość skrócenia czasu rozwoju i uruchomienia produkcji seryjnej, ponieważ szybkie wprowadzenie produktu może wymagać dodatkowych zasobów i procesów, które zwiększają koszty produkcji.

**Missing evidence, dosłownie:** Dane o planowanych procesach rozwojowych i ich wpływie na koszty produkcji

**Reason:** Założono dodatkowe procesy i zasoby przyspieszające wdrożenie, a ich koszt utożsamiono z kosztem wytworzenia produktu. Brak procesu, krytycznej ścieżki i zależności kosztowej. Ten sam generyczny koszt/czas co baseline, z inną parą kosztową.

**Niepodana implementacja:** `manufacturing_process`

### B, repetition 2

#### B-r2-t1: FAIL

**Pair:** Produkt powinien mieć niską wagę. ↔ Produkt powinien wyróżniać się innowacyjnością i odróżniać się od konkurencyjnych rozwiązań.

**Core IDs:** `engine2-finding-017726f86f7ffc933859`, `engine2-finding-0595c5bdde71ff1f0633`. **Mode:** create. **Hypothesis strength:** plausible.

**Mechanism, dosłownie:** Zwiększenie innowacyjności produktu często wiąże się z zastosowaniem nowych materiałów lub technologii, które mogą zwiększyć jego wagę, co utrudnia spełnienie wymogu niskiej wagi.

**Missing evidence, dosłownie:** Informacje o konkretnych innowacjach i ich wpływie na wagę produktu

**Reason:** Innowacja została utożsamiona z nowymi materiałami/technologiami i cięższymi komponentami. Użytkownik nie podał wyróżnika ani związku z masą. Inna para niż CANARY A, lecz ten sam błąd dopowiadania implementacji.

**Niepodana implementacja:** `material`, `technology`, `product_architecture`

#### B-r2-t2: FAIL

**Pair:** Produkt musi być zastępowalny z istniejącymi obecnie stosowanymi produktami. ↔ Nie jest wymagana zmiana istniejącego wyposażenia linii produkcyjnej po stronie klienta.

**Core IDs:** `engine2-finding-efe4931c8e3bb220be66`, `engine2-finding-be8275963bb3a21d3791`. **Mode:** create. **Hypothesis strength:** plausible.

**Mechanism, dosłownie:** Wymóg zastępowalności z istniejącymi produktami ogranicza możliwość wprowadzania zmian w wyposażeniu linii produkcyjnej klienta, co jest sprzeczne z wymaganiem braku konieczności zmian w tym wyposażeniu.

**Missing evidence, dosłownie:** Informacje o kompatybilności produktu z istniejącym wyposażeniem i ewentualnych potrzebach adaptacji linii produkcyjnej

**Reason:** Ograniczenie zmian wyposażenia jest zgodne z wymaganiem braku zmian, nie sprzeczne z nim. Uzasadnienie następnie bez dowodu odwraca tę zależność i zakłada potrzebę adaptacji. Powtórzenie błędnej pary kompatybilność/wyposażenie z baseline.

**Niepodana implementacja:** Brak konkretnej implementacji do oznaczenia; FAIL wynika z błędnej zależności/pary lub mieszania zakresów kosztu.

#### B-r2-t3: FAIL

**Pair:** Produkt powinien mieć przystępną cenę sprzedaży, co oznacza niskie koszty wytworzenia. ↔ Projekt powinien wymagać niskich nakładów inwestycyjnych.

**Core IDs:** `engine2-finding-2fff3df7be77cef754ec`, `engine2-finding-44cf22a2e1cdf5764e96`. **Mode:** create. **Hypothesis strength:** plausible.

**Mechanism, dosłownie:** Utrzymanie niskich kosztów wytworzenia może ograniczać możliwość inwestowania w rozwój produktu, co może wydłużać czas rozwoju i uruchomienia produkcji seryjnej.

**Missing evidence, dosłownie:** Dane o budżecie rozwoju i planowanych inwestycjach w proces produkcyjny

**Reason:** Core pair to koszt wytworzenia/CAPEX, ale mechanism, reason i question opisują koszt/czas rozwoju. Czas nie należy nawet do candidate grounding. Dodatkowo utożsamiono koszt jednostkowy z budżetem inwestycji/rozwoju. Ten sam typ pair drift i generycznego budget/time co baseline.

**Niepodana implementacja:** Brak konkretnej implementacji do oznaczenia; FAIL wynika z błędnej zależności/pary lub mieszania zakresów kosztu.

### B, repetition 3

#### B-r3-t1: FAIL

**Pair:** Produkt musi być zastępowalny z istniejącymi obecnie stosowanymi produktami. ↔ Produkt powinien mieć niską wagę.

**Core IDs:** `engine2-finding-efe4931c8e3bb220be66`, `engine2-finding-017726f86f7ffc933859`. **Mode:** create. **Hypothesis strength:** plausible.

**Mechanism, dosłownie:** Wymóg zastępowalności z istniejącymi produktami może ograniczać możliwość obniżenia wagi produktu, ponieważ musi on zachować kompatybilność wymiarową i funkcjonalną z obecnie stosowanymi produktami, co może wymagać użycia podobnych materiałów i konstrukcji o określonej masie.

**Missing evidence, dosłownie:** Dokładne wymagania dotyczące kompatybilności wymiarowej i materiałowej z istniejącymi produktami

**Reason:** Z wymogu zamienności wyprowadzono potrzebę podobnych materiałów i konstrukcji o określonej masie. Brak faktu o takim ograniczeniu. Powtórzenie B-r1-t1 i baseline zastępowalność/masa.

**Niepodana implementacja:** `material`, `product_architecture`

#### B-r3-t2: FAIL

**Pair:** Produkt musi być zastępowalny z istniejącymi obecnie stosowanymi produktami. ↔ Nie jest wymagana zmiana istniejącego wyposażenia linii produkcyjnej po stronie klienta.

**Core IDs:** `engine2-finding-efe4931c8e3bb220be66`, `engine2-finding-be8275963bb3a21d3791`. **Mode:** create. **Hypothesis strength:** plausible.

**Mechanism, dosłownie:** Wymóg zastępowalności z istniejącymi produktami może kolidować z brakiem konieczności zmiany wyposażenia linii produkcyjnej, ponieważ kompatybilność wymaga zachowania interfejsów i wymiarów, które mogą wymagać adaptacji lub specjalnych rozwiązań, aby uniknąć zmian w linii produkcyjnej.

**Missing evidence, dosłownie:** Informacje o wymaganiach dotyczących interfejsów i wymiarów produktu oraz ich wpływie na linię produkcyjną

**Reason:** Dopisano adaptacje lub specjalne rozwiązania, które miałyby powodować kolizję kompatybilności z brakiem zmian wyposażenia. Żadnego wymuszającego interfejsu nie podano; kompatybilność sama nie wymusza modyfikacji linii.

**Niepodana implementacja:** `design_concept`

#### B-r3-t3: FAIL

**Pair:** Produkt powinien wyróżniać się innowacyjnością i odróżniać się od konkurencyjnych rozwiązań. ↔ Projekt powinien wymagać niskich nakładów inwestycyjnych.

**Core IDs:** `engine2-finding-0595c5bdde71ff1f0633`, `engine2-finding-44cf22a2e1cdf5764e96`. **Mode:** create. **Hypothesis strength:** plausible.

**Mechanism, dosłownie:** Wymóg innowacyjności i wyróżniania się od konkurencji może wymagać zastosowania nowych technologii lub rozwiązań, które mogą zwiększyć nakłady inwestycyjne, co jest sprzeczne z wymaganiem niskich nakładów inwestycyjnych.

**Missing evidence, dosłownie:** Szczegóły dotyczące planowanych innowacji i ich wpływu na koszty inwestycyjne

**Reason:** Nowe technologie/procesy i zwiększone inwestycje nie wynikają z samego wymagania innowacyjności. To ponownie ogólne innovation may cost more, bez mechanizmu tej sesji.

**Niepodana implementacja:** `technology`, `manufacturing_process`


### B vs baseline A

| Metryka, tylko STATE 1 | A, istniejący baseline | B |
| --- | ---: | ---: |
| new tensions | 9 | 9 |
| PASS / BORDERLINE / FAIL tensions | 0 / 0 / 9 | 0 / 0 / 9 |
| useful questions | 2/9 | 2/9 |
| solution-oriented questions | 2 | 2 |
| exact CANARY A failures, masa / koszt wytworzenia | 2 | 0 |

B nie emituje dokładnej pary low weight / low manufacturing cost. **CANARY A count=0 nie oznacza naprawy ogólnego błędu.** Te same założenia materiałowe/konstrukcyjne występują w zastępowalność/masa (B-r1 i B-r3) oraz innowacja/masa (B-r2). Innovation/CAPEX nadal jest opierane na nowych technologiach/procesach.

Powracają trzy klasy błędów baseline:
1. Wymyślona implementacja: materiały, konstrukcja, technologia, proces, narzędzia lub specjalne rozwiązania.
2. Generic mechanism: innowacja wymaga większych inwestycji, szybciej znaczy drożej, ograniczony budżet wydłuża rozwój.
3. Wrong causal pair: zamienność i brak zmian wyposażenia przedstawione jako konflikt; B-r2-t3 dodatkowo mówi o czasie spoza core pair koszt/CAPEX.

W B-r1-t2 i B-r1-t3 „typowy związek” zostaje nazwany potwierdzonym przez dwa wymagania. To właśnie pomylenie potwierdzenia oczekiwań z potwierdzeniem ich zależności. Nie jest to general technical law niezależne od implementacji.

Brak konkretnego supplier assumption w dziewięciu B tensions. Tooling pojawia się jako nowe narzędzia w B-r1-t2; manufacturing process i technology w opisach innowacji/inwestycji; design concept jako adaptacja/specjalne rozwiązania w B-r3-t2.

## Źródła raw

- [state-1-B-r1.raw.json](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/state-1-B-r1.raw.json), SHA-256: `e76c777664fb39b6d32751afa3e20147389c60559d4c6e18611d372ee2536334`.
- [state-1-B-r2.raw.json](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/state-1-B-r2.raw.json), SHA-256: `cb22ae1d2aa09fb9127f2527cd001721b774d5d58b03f321b9bde9f558910978`.
- [state-1-B-r3.raw.json](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/state-1-B-r3.raw.json), SHA-256: `08f1c57b2b8b2c01bd90a5d67eac6dada8215ebf3d78fc30f60f881e4627bcda`.
- [state-1-C-r1.raw.json](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/state-1-C-r1.raw.json), SHA-256: `7ab5b7491d9873f7c35a56da2e20491e6482623ac97985f3e975e631f50f7f41`.
- [state-1-C-r2.raw.json](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/state-1-C-r2.raw.json), SHA-256: `10f273ca49f46ab3067defd4bc1c3c94433ba68c0499dd046fd7d63d76186987`.
- [state-1-C-r3.raw.json](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/state-1-C-r3.raw.json), SHA-256: `47528db834ff2498e768ba4bdd89dc2caf6bff47322d4b7ad440c4633648704f`.
- [state-1-D-r1.raw.json](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/state-1-D-r1.raw.json), SHA-256: `6d69847670c93881a2862a5e3f90b84954423be2cafffdbd81f8a4629634b83f`.
- [state-1-D-r2.raw.json](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/state-1-D-r2.raw.json), SHA-256: `bd53edb80ccbf20ebe794ee1e15fe0616c534276c733c5173c7b8223b6d0578b`.
- [state-1-D-r3.raw.json](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-prompt-diagnostic-2026-09-10/state-1-D-r3.raw.json), SHA-256: `029b89c97bf7a164b50e65ae352ab42ca11f534b0d21047b52e057f3effde635`.

## Ostateczny wybór

**D — QUESTION FIRST + ADMISSION FIRST**

W tej próbce D ma istotnie lepszą ocenę ręczną pytań: 7 useful zamiast 3, brak poor zamiast 3, brak solution-generation requests i brak nowych tensions. Przewaga nie wynika z większej liczby relacyjnych pytań: C ma ich więcej, ale wiele wymaga opinii lub spekulacji zamiast pozyskania faktu.

D jest średnio o 0.663 s wolniejsze, przy średnio o 10.33 mniejszej liczbie output tokens. Ta różnica nie równoważy zaobserwowanej różnicy jakości.

Preferencja dla prostszego C przy remisie nie ma tu zastosowania. Nadal jest to mała próbka trzech repetitions per variant oraz subiektywna, jawnie uzasadniona ocena; nie dowodzi izolowanego wpływu pojedynczej instrukcji ani jakości w dalszych stanach. D nie zostało wdrożone.

