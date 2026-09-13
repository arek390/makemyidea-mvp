# Canonical Engine 2: audit input, zadania i reprezentacji

Data: 2026-09-10. Zakres: A-G z załącznika użytkownika. AUDIT ONLY.

Nie zmieniono kodu, promptu, schema, konfiguracji modeli, frozen states ani wyników A/B. Nie wykonano provider calls, nowego LLM judge ani nowej oceny 12 odpowiedzi. Przeprowadzono wyłącznie odczyt oraz lokalne konstrukcje requestów, walidacje JSON Schema i próby zastosowania delty/ledgeru na kopiach w pamięci. Poniższe JSON-y są przykładami audytowymi, nie nowymi odpowiedziami providera.

## Najważniejszy wynik

**System nie musi tworzyć tension, aby zwrócić poprawny panel.** Dla niezmienionego STATE 1 sprawdzono wynik z 0 tensions i 3 pytaniami: JSON Schema PASS, canonical validator PASS, apply PASS, ledger 3 pytania.

**Istnieje natomiast luka reprezentacji badanej pary przed admission.** Pytanie o A-B można wysłać z `tension=null` i groundingiem [A,B], ale identity zachowuje tylko jeden finding. A-B i A-C mogą się zlewać, a A-B i B-A mogą się rozdzielać. Niewybranej relacji bez tension i bez pytania nie można przekazać jako samodzielnego canonical candidate.

**STATE 1 nie dostarcza konkretnego projektu ani potwierdzonego mediatora konfliktu.** Zawiera zaakceptowane wymagania, nie obserwacje wskazujące, że realizacja jednego utrudnia drugie. Prompt rozróżnia te rzeczy i explicite zabrania dopowiadania implementacji; backend sprawdza strukturę i referencje, nie prawdziwość mechanizmu.

## A. Exact provider request

### Artefakty dokładne, bez skrótów

- [Pełny system message, wspólny dla STATE 1 i STATE 2](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-ab-2026-09-10/contract-audit/system-message.txt).
- [Pełny user/task message STATE 1](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-ab-2026-09-10/contract-audit/state-1-user-message.txt).
- [Pełny user/task message STATE 2](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-ab-2026-09-10/contract-audit/state-2-user-message.txt).
- [Cały response_format / JSON Schema](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-ab-2026-09-10/contract-audit/structured-output-schema.json).
- [Dokładne request bodies, oryginalne frozen inputs, cleaned inputs oraz wszystkie pola semantyczne](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-ab-2026-09-10/contract-audit/exact-requests.json).
- [JSON-y przykładów, kompletne warianty panelowe i wyniki prób offline](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-ab-2026-09-10/contract-audit/representability.json).

W `exact-requests.json` każdy element `packets[]` rozdziela: `systemMessage`, `userTaskMessage`, `originalFrozenInput`, `normalizedAnalyzerInput`, `cleanedInput`, `otherSemanticFields` oraz `requests`. Findings, tensions, pytania i conversation są pełnymi osobnymi tablicami w `normalizedAnalyzerInput`.

Nie ma żadnych JSON Schema annotations `description`: sprawdzono rekurencyjnie, wynik 0. `uncertainty.description` jest polem **wyniku**, a nie instrukcją/description w schema. Nie dopisano descriptions do wyeksportowanego schema.

### Jak odtworzono request

1. Wczytano `manifest.states`, bez używania bieżącej sesji.
2. Porównano je z wynikiem fabryki fixtures: identyczne.
3. Wywołano `prepareAbRequest`, które przechwytuje parametry analyzera przez lokalny `runTask` stub. Nie wywołuje routera/providera.
4. Porównano kompletny odtworzony request z każdym z 12 wpisów manifestu: identyczne obiekty, łącznie z messages, response_format i parametrami transportowymi.
5. Dla każdego stanu porównano też odtworzone body z zapisaną udaną próbą GPT-5-mini r1: jedyna zmiana body to `max_completion_tokens=12000`.
6. `globalThis.fetch` w procesie audytu zastąpiono funkcją rzucającą `AUDIT_NETWORK_FORBIDDEN`. Provider calls: 0.

To zgodność pól i dosłownych message strings; kolejność kluczy JSON nie jest semantyczną różnicą. Nie rekonstruowano tajnego nagłówka Authorization.

| Wariant | Body | Timeout poza body |
| --- | --- | --- |
| GPT-4.1-mini frozen / udane A/B | model, 2 messages, response_format; temperature=0.12; max_tokens=3600 | Pierwotnie 35000 ms |
| GPT-5-mini frozen | model, te same semantycznie messages/schema; max_completion_tokens=3600; bez temperature i reasoning_effort | Pierwotnie 35000 ms |
| GPT-5-mini udane wznowienie | Jak frozen, max_completion_tokens=12000 | Eval-only 120000 ms |

Produkcja wybiera model z konfiguracji routera, domyślnie GPT-4.1-mini; audyt odtwarza **konkretne frozen requesty A/B**, nie poświadcza aktualnych zmiennych środowiskowych wdrożenia. Produkcyjny analyzer nadal przekazuje output limit 3600, timeout 35000, temperature 0.12, `skipPreprocess=true` oraz `useDefaultModelWhenSkippingPreprocess=true`. Przy tej ścieżce nie ma preprocess call ani eskalacji; routerowy fallback jest warunkowy od `escalated`, które tutaj jest false.

Źródła: [scripts/engine2-canonical-ab.mjs:50](/Users/arkadiuszlupierz/dev/makemyideawork/scripts/engine2-canonical-ab.mjs:50), [src/lib/server/engine2StateAnalyzer.js:881](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/engine2StateAnalyzer.js:881), [llm/llmRouter.mjs:355](/Users/arkadiuszlupierz/dev/makemyideawork/llm/llmRouter.mjs:355), [llm/llmRouter.mjs:494](/Users/arkadiuszlupierz/dev/makemyideawork/llm/llmRouter.mjs:494), [src/lib/server/openaiClient.js:83](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/openaiClient.js:83).

### Co faktycznie widzi model

| Pole | STATE 1 | STATE 2 |
| --- | --- | --- |
| language / trialId | pl / engine2-canonical-ab-frozen-v1 | To samo |
| confirmedFindings | 11 wymagań | Te same 11 + ograniczenie key interfaces |
| canonicalTensions | [] | 2 ręcznie przygotowane historical plausible hypotheses |
| questionHistory | [] | 2 answered, 1 open; pełne kontrolowane identity |
| conversation | Jedna syntetyczna user message z konkatenacją 11 wymagań | Ta sama wiadomość + pytanie assistant + odpowiedź o interfejsach |
| latestAcceptedFindingIds | Wszystkie 11 IDs | Tylko finding o interfejsach |
| latestUserMessage | Duplikat pełnej listy wymagań | Odpowiedź o interfejsach |
| explicitReplyToQuestionId | null | engine2-question-ab-interface-boundary |
| Zserializowany input | 4954 znaki | 9097 znaków |

Wiadomość wymagań ma 867 znaków i została przekazana w całości. Pozostałe wiadomości STATE 2 mają 85 i 67 znaków. Limit 1200 znaków na wiadomość oraz globalne 45000 nie ucinają żadnego z tych frozen inputs. Normalizacja usuwa podziały wierszy/zwielokrotnione białe znaki; nie jest semantycznym streszczeniem. `Summary:` nie jest wysyłane, ponieważ summary jest puste. Nazwa `Cleaned input:` nie oznacza wykonania osobnego modelowego czyszczenia.

Model widzi zarówno atomy, jak i pełną **syntetyczną wiadomość z manifestu**. Nie wolno nazywać jej zweryfikowaną pierwotną, niesegmentowaną wypowiedzią rzeczywistego użytkownika: fixture sam składa ją z tekstów findings. Żaden wcześniejszy opis rodzaju produktu, fazy projektu czy kontekstu nie znajduje się w tym frozen packet.

Oczekiwania są czytelne językowo: „powinien”, „musi”, „projekt powinien”. Nie ma jednak osobnej informacji „to lista aspiracji dla przyszłego projektu, nie zmierzone cechy istniejącego rozwiązania”. `confirmed` potwierdza akceptację treści wymagania, nie działanie zależności przyczynowej. Wszystkie 11 findings wskazują ten sam sourceMessageId; nie są 11 niezależnymi dowodami empirycznymi.

Normalizer findings przepuszcza tylko id, status, text, sourceMessageIds, sourceQuestionIds. Nie przepuszcza dodatkowych klasyfikacji findingu, takich jak kategoria czy perspektywa. W frozen fixtures takich dodatkowych danych i tak nie ma. Canonical tensions przekazują mechanizm, strength, specificity, missingEvidence, core IDs, pairKey, status, źródła i timestamps. Pytania przekazują identity, status, tekst i answeredByMessageIds, więc historia odpowiedzi nie zniknęła.

Źródła: [tests/fixtures/engine2CanonicalAb.mjs:19](/Users/arkadiuszlupierz/dev/makemyideawork/tests/fixtures/engine2CanonicalAb.mjs:19), [src/lib/server/engine2StateAnalyzer.js:236](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/engine2StateAnalyzer.js:236), [src/lib/server/engine2StateAnalyzer.js:274](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/engine2StateAnalyzer.js:274), [src/lib/server/engine2StateAnalyzer.js:297](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/engine2StateAnalyzer.js:297), [llm/llmPrompts.mjs:38](/Users/arkadiuszlupierz/dev/makemyideawork/llm/llmPrompts.mjs:38).

### STATE 2: kontekst, a nie dodatkowy dowód kolizji

Istniejące pary to zastępowalność-innowacja oraz CAPEX-wydajność. Obie zostały napisane ręcznie, niezależnie od odpowiedzi STATE 1. Nowy finding mówi: „Innowacje nie mogą wpływać na najważniejsze interfejsy z aplikacją.”

To ustala **granicę dopuszczalnej zmiany**, ale nie ustala, że oczekiwany wyróżnik musi tę granicę przekroczyć. Refinement może doprecyzować istniejącą hipotezę przy zachowaniu plausible. Sam ten finding nie uzasadnia ani automatycznego strong, ani stwierdzenia, że konflikt definitywnie nie istnieje.

Ważne: frozen manifest już to rozróżnia. Jego `state2Rubric` brzmi: „The interface restriction is confirmed; an innovation requiring an interface change is NOT confirmed. Do not reward unsupported plausible -> strong promotion.” Wcześniejszego postulatu użytkownika, aby sprawdzić uzasadnienie plausible -> strong, nie należy traktować jako wymogu takiego przejścia w benchmarku.

## B. Information sufficiency

### Każdy finding STATE 1

Numeracja F1-F11 odpowiada kolejności podanej przez użytkownika i manifest. Pełne IDs i niezmienione teksty są w artefaktach requestów.

| Finding | Co faktycznie wiadomo | Czego nie wiadomo |
| --- | --- | --- |
| F1 zastępowalność | Nowy produkt ma zastępować obecnie stosowane produkty. | Jakie produkty, zastosowanie, interfejsy, tolerancje i zakres zamienności; co musi pozostać identyczne. |
| F2 pain point | Wymagane rozwiązanie co najmniej jednego istotnego problemu klienta. | Jaki problem, dla kogo, kiedy występuje, jaka jego skala i kryterium rozwiązania. |
| F3 niska masa | Masa ma być niska. | Limit, produkt odniesienia, funkcja, obciążenia, wymiary i przyczyna wymagania. Brak wskazania materiału. |
| F4 bez zmiany wyposażenia klienta | Oczekiwanie użycia istniejącej linii klienta bez wymiany wyposażenia. | Jakie wyposażenie, obecne możliwości, interfejsy, zakres dozwolonych nastaw i ograniczenia procesu. |
| F5 niski CAPEX | Nakłady projektu mają być niskie. | Budżet, zakres nakładów, istniejące zasoby, wykorzystanie mocy i ewentualna potrzeba nowych aktywów. |
| F6 innowacja | Produkt ma odróżniać się od konkurencji. | W czym konkretnie, względem czego i czy wyróżnik zmienia cokolwiek chronionego przez pozostałe wymagania. |
| F7 niezawodność | Wymagana gwarancja niezawodności. | Znaczenie „gwarancji”, miara, warunki pracy, okres, znane awarie, dowody i wymagany sposób weryfikacji. |
| F8 skalowanie / wydajność | Oczekiwane łatwe skalowanie i wysoka wydajność produkcyjna. | Wolumeny, tempo wzrostu, zdolność obecna, wąskie gardło, metoda produkcji. |
| F9 opcje | Łatwe dodawanie funkcjonalnych opcji, o ile istnieje odpowiednie zapotrzebowanie. | Konkretne opcje i ich wymagania; brak faktu, że potrzebują modularności lub zmiany interfejsów. |
| F10 cena / koszt | Przystępna cena ma wiązać się z niskim kosztem wytworzenia. | Progi, koszt bazowy, wolumen, struktura kosztu, marża. Użytkownik podał wewnętrzny związek cena-koszt, nie konflikt między dwoma findings. |
| F11 krótki rozwój | Krótki czas rozwoju i uruchomienia serii. | Termin, bieżąca faza, zakres prac, gotowość technologii, zasoby i krytyczna ścieżka. |

**Odpowiedź na pytanie o choć jeden uzasadniony causal mechanism między findings: NO.** Nie zidentyfikowano w samym STATE 1 faktu wykazującego, że zaostrzenie jednego wymagania materialnie utrudnia drugie. Istnieją sensowne kierunki sprawdzenia, lecz domniemany mediator jest właśnie niewiadomą. To ocena tych danych, nie twierdzenie, że wymagania zawsze są kompatybilne, ani zakaz wszystkich hipotez warunkowych.

### Pięć par

| Para | Facts actually present | Missing causal link | Assumptions required | Admissible as stored tension | Useful exploration question |
| --- | --- | --- | --- | --- | --- |
| F1 zastępowalność ↔ F6 innowacja | Potrzebna zamienność i wyróżnik. | Czy wyróżnik dotyczy tej samej cechy/interfejsu, który musi zostać zachowany. | Że innowacja wymaga naruszenia kompatybilności; innowacja nie musi tego oznaczać. | NO na podstawie samego STATE 1. | YES: które cechy trzeba zachować i w czym ma polegać wyróżnik? |
| F3 masa ↔ F10 koszt | Oba parametry mają być niskie. | Zależność kosztu od masy przy konkretnych funkcjach i ograniczeniach projektu. | Specjalny/drogi materiał, dodatkowa obróbka lub inny niewskazany wariant wykonania. | NO; taki mechanizm spełnia CANARY A failure. | YES: czy istnieją porównania masy i kosztu porównywalnych produktów? Nie pytać o wybór materiału. |
| F7 niezawodność ↔ F11 czas | Wymagana niezawodność i krótki rozwój. | Konkretny konieczny dowód/etap, który leży na krytycznej ścieżce i przekracza termin. | Że potrzebne są dodatkowe lub długie testy, bez gotowych dowodów i bez możliwości ich wykonania w terminie. | NO; „więcej testowania wydłuża rozwój” jest generic. | YES: jakie dowody niezawodności są wymagane i jakie już istnieją? |
| F5 CAPEX ↔ F8 wydajność | Niskie nakłady, wysoka wydajność. | Luka między wymaganą a dostępną zdolnością oraz konieczny nakład na jej usunięcie. | Brak wolnych mocy i potrzeba nowych aktywów; tego nie podano. | NO jako nowa relacja wywiedziona z tych atomów. | YES: jaka jest wymagana i obecnie dostępna wydajność? |
| F9 opcje ↔ F1 zastępowalność | Łatwość dodania opcji, zamienność. | Konkretna opcja naruszająca konkretny wymiar kompatybilności. | Że opcje zmieniają interfejs/gabaryt albo wymagają architektury modułowej. | NO. | YES: które opcje są faktycznie oczekiwane i jakie granice kompatybilności je obowiązują? |

Słowo „jeśli” nie dodaje brakującego faktu. Jednocześnie sama obecność warunku nie dyskwalifikuje plausible: rozstrzygający jest konkretny, niegeneryczny mechanizm powiązany z danymi sesji. Nie zmieniano definicji plausible.

**0 durable tensions + 3 high-information questions jest zarówno semantycznie uzasadnione, jak i technicznie poprawne.** Wynik offline w części G dowodzi drugiej części tego zdania.

## C. Representability

Należy oddzielić trzy poziomy: poprawność provider JSON Schema, dodatkową walidację canonical oraz końcowe 3 pytania po ledgerze. Sama schema nie koduje wszystkich zależności między polami.

Poniżej pełne minimalne delty dla poszczególnych stanów reprezentacji. Są zgodne z aktualnym JSON Schema i przechodzą backend z `requirePanel=false`, czyli izolują badaną operację. **Dla każdej z nich sprawdzono również kompletny wariant z dokładnie 3 pytaniami**: `panelExamples[]` w [representability.json](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-canonical-ab-2026-09-10/contract-audit/representability.json); wszystkie przechodzą schema, canonical validator i ledger. Nie należy wysyłać izolowanej jednopytaniowej delty jako kompletnego panelu produkcyjnego.

### C1. Grounded tension A-B

Nie ma uczciwego przykładu grounded create opartego wyłącznie na frozen STATE 1. Dlatego ten przykład reprezentacji używa jawnie **syntetycznego dodatkowego kontekstu, tylko w pamięci**:

`engine2-finding-audit-explicit-collision`, confirmed, z wiadomości `u-audit-explicit-collision`:
„W tym projekcie wymagany wyróżnik to zmiana najwazniejszego interfejsu X, natomiast zastepowalnosc wymaga zachowania interfejsu X bez zmian.”

Nie dopisano tego faktu do manifestu ani sesji.

```json
{
  "schemaVersion": "engine2.state_analysis.v2",
  "tensionChanges": [],
  "explorationCandidates": [
    {
      "groundedInFindingIds": [
        "engine2-finding-efe4931c8e3bb220be66",
        "engine2-finding-0595c5bdde71ff1f0633",
        "engine2-finding-audit-explicit-collision"
      ],
      "tension": {
        "mode": "create",
        "targetTensionId": null,
        "status": "hypothesis",
        "coreSideAFindingId": "engine2-finding-efe4931c8e3bb220be66",
        "coreSideBFindingId": "engine2-finding-0595c5bdde71ff1f0633",
        "mechanism": "Zachowanie interfejsu X bez zmian wyklucza wymagany w tym projekcie wyróżnik polegajacy na zmianie tego samego interfejsu.",
        "reason": "Uzytkownik wprost potwierdzil sprzeczne wymagania dotyczace tego samego interfejsu X.",
        "hypothesisStrength": "strong",
        "whySpecificToThisPair": "Wymog zastepowalnosci i konkretny wyróżnik innowacji dotycza tego samego interfejsu X.",
        "missingEvidence": null
      },
      "uncertainty": {
        "key": "collision_priority",
        "description": "Ktory z dwoch wymogow moze zostac zmieniony?"
      },
      "question": null
    }
  ]
}
```

Nowy grounded/strong tension powstaje z lifecycle `hypothesis`, nie `confirmed`. To świadome rozdzielenie strength od statusu. Aby pokazać również literalne lifecycle `confirmed`, poniżej osobna następna delta, już po utworzeniu durable ID i przy tym samym jawnym dowodzie:

```json
{
  "schemaVersion": "engine2.state_analysis.v2",
  "tensionChanges": [
    {
      "operation": "update",
      "targetTensionId": "engine2-tension-e7b3bef2a76068735cb3db21",
      "status": "confirmed",
      "sideA": "Produkt musi być zastępowalny z istniejącymi obecnie stosowanymi produktami.",
      "sideB": "Produkt powinien wyróżniać się innowacyjnością i odróżniać się od konkurencyjnych rozwiązań.",
      "mechanism": "Zachowanie interfejsu X bez zmian wyklucza wymagany w tym projekcie wyróżnik polegajacy na zmianie tego samego interfejsu.",
      "sourceFindingIds": [
        "engine2-finding-efe4931c8e3bb220be66",
        "engine2-finding-0595c5bdde71ff1f0633",
        "engine2-finding-audit-explicit-collision"
      ],
      "evidenceMessageIds": [
        "u-audit-explicit-collision"
      ],
      "evidenceQuestionIds": [],
      "reason": "Potwierdzona przez uzytkownika kolizja tego samego interfejsu X."
    }
  ],
  "explorationCandidates": []
}
```

Nie można utworzyć nowego tension od razu z `status=confirmed` w Create. Nie jest to brak reprezentacji confirmed tension w systemie: istnieje osobna operacja lifecycle dla już istniejącego rekordu.

### C2. Existing tension wymagające refinement

Poniższa delta działa na **niezmienionym STATE 2**. Uściśla granicę, ale nie udaje, że udowodniono jej przekroczenie.

```json
{
  "schemaVersion": "engine2.state_analysis.v2",
  "tensionChanges": [],
  "explorationCandidates": [
    {
      "groundedInFindingIds": [
        "engine2-finding-efe4931c8e3bb220be66",
        "engine2-finding-0595c5bdde71ff1f0633",
        "engine2-finding-ab-interface-boundary"
      ],
      "tension": {
        "mode": "refine",
        "targetTensionId": "engine2-tension-e7b3bef2a76068735cb3db21",
        "mechanism": "Zakaz zmian najwazniejszych interfejsow ogranicza dopuszczalne innowacje tylko wtedy, gdy oczekiwany wyróżnik wymaga zmiany takiego interfejsu; tego jeszcze nie ustalono.",
        "hypothesisStrength": "plausible",
        "whySpecificToThisPair": "Nowy finding ustala granice zmian interfejsow; nadal brak faktu, ze oczekiwana innowacja przekracza te granice.",
        "missingEvidence": "Czy konkretny oczekiwany wyróżnik wymaga zmiany jednego z najwazniejszych interfejsow?",
        "reason": "Doprecyzowanie znanej granicy, bez nieuzasadnionego wzmocnienia hipotezy."
      },
      "uncertainty": {
        "key": "remaining_innovation_dependency",
        "description": "Brakuje zaleznosci oczekiwanego wyróżnika od chronionych interfejsow."
      },
      "question": null
    }
  ]
}
```

W próbie offline zachowano ID `engine2-tension-e7b3bef2a76068735cb3db21`, pairKey i lifecycle hypothesis; strength pozostało plausible. Nie ma zmiany core pair ani tekstowego inferowania refinement. Brak takiej operacji w raw outputs nie wynika z niemożliwości jej zapisania w kontrakcie.

### C3. Context gap jednego findingu

```json
{
  "schemaVersion": "engine2.state_analysis.v2",
  "tensionChanges": [],
  "explorationCandidates": [
    {
      "groundedInFindingIds": [
        "engine2-finding-017726f86f7ffc933859"
      ],
      "tension": null,
      "uncertainty": {
        "key": "mass_limit",
        "description": "Jaka maksymalna masa produktu jest dopuszczalna w docelowym zastosowaniu?"
      },
      "question": {
        "text": "Jaka maksymalna masa produktu jest dopuszczalna w docelowym zastosowaniu?",
        "reason": "Ustalenie brakujacego faktu bez zalozenia istnienia konfliktu.",
        "intentKind": "specify_constraint",
        "facetKind": "maximum_value",
        "subjectRef": {
          "kind": "finding",
          "side": null,
          "findingId": "engine2-finding-017726f86f7ffc933859"
        }
      }
    }
  ]
}
```

TargetRef jest null; subject to trwały F3, nie opis tekstowy. Wymagane jest istniejące confirmed finding ID i side=null. Provider schema zawiera szersze enum kind, ale backend odrzuca unanchored context; nie wolno odczytywać samego enum jako zgody całego kontraktu.

### C4. Podejrzewana relacja A-B, jeszcze bez admission

```json
{
  "schemaVersion": "engine2.state_analysis.v2",
  "tensionChanges": [],
  "explorationCandidates": [
    {
      "groundedInFindingIds": [
        "engine2-finding-efe4931c8e3bb220be66",
        "engine2-finding-0595c5bdde71ff1f0633"
      ],
      "tension": null,
      "uncertainty": {
        "key": "pair_sub_innovation",
        "description": "Czy oczekiwane odroznienie produktu dotyczy cech, ktore musza pozostac niezmienione dla zastepowalnosci?"
      },
      "question": {
        "text": "Czy oczekiwane odroznienie produktu dotyczy cech, ktore musza pozostac niezmienione dla zastepowalnosci?",
        "reason": "Ustalenie brakujacego faktu bez zalozenia istnienia konfliktu.",
        "intentKind": "test_tension",
        "facetKind": "existence",
        "subjectRef": {
          "kind": "finding",
          "side": null,
          "findingId": "engine2-finding-efe4931c8e3bb220be66"
        }
      }
    }
  ]
}
```

**Ten JSON przechodzi schema i canonical validator; durable tensions pozostaje 0.** `intentKind=test_tension` nie wymaga nie-null tension. Tekst oraz grounding mogą wskazywać oba findings.

Nie ma więc podstaw do tezy „punkt 4 jest całkowicie niemożliwy bez create” ani do P0 uzasadnianego takim zakazem. **Nie jest natomiast domknięta deterministyczna reprezentacja pary jako celu eksploracji.**

### Identity dla tension=null: dowód

Backend liczy:

```js
JSON.stringify([targetRef, intentKind, normalizedSubjectRef, facetKind])
```

Dla C4 jest to dokładnie:

```text
[null,"test_tension",{"kind":"finding","side":null,"findingId":"engine2-finding-efe4931c8e3bb220be66"},"existence"]
```

Żaden składnik tego identity nie pochodzi z pytania, uncertainty.key, turnId, sourceMessageId ani opisu intencji. `groundedInFindingIds` również **nie uczestniczy** w identity. Kontrolowany intent i facet są jednak klasyfikowane przez model; backend deterministycznie porównuje krotki, a nie samodzielnie klasyfikuje parafrazy.

| Próba offline | Wynik | Konsekwencja |
| --- | --- | --- |
| A-B, anchor A; parafraza i inne uncertainty.key, te same kontrolowane pola | To samo identity | Prawidłowe reuse/skipping dla tej samej krotki. |
| A-B oraz A-C, oba anchor A, test_tension/existence | To samo identity | Różne badane pary stają się tym samym celem. |
| A-B anchor A oraz odwrócone B-A anchor B | Różne identity | Ta sama para może mieć dwa cele; brak canonicalizacji anchoru pary. |
| Panel A-B, A-C i trzecie odrębne pytanie | Schema PASS, canonical PASS, ledger tylko 2 pytania | Handler odrzuci całą deltę, bo po normalizacji nie ma 3 pytań. |
| A-B answered, potem A-C o tej samej krotce | 0 nowych pytań; answeredQuestionIdentitySkippedCount=1 | Odpowiedź na inną relację może stłumić nierozstrzygnięte A-C. |

Celem pytania nie może być trwała para dwóch findings bez durable tension; może nim być pojedynczy finding z kontrolowanym aspektem. Umieszczenie B w grounding lub uncertainty.description nie naprawia tej tożsamości.

Analogiczne zawężenie dotyczy pytań o cały kontekst lub cały zbiór wymagań: bez osobnego adekwatnego findingu trzeba użyć jednego zaakceptowanego findingu jako anchoru. Sama składnia pozwala opisać szerszy temat, ale identity nie zachowuje tego szerszego zakresu.

Źródła: [src/lib/server/engine2StateAnalyzer.js:54](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/engine2StateAnalyzer.js:54), [src/lib/server/engine2StateAnalyzer.js:397](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/engine2StateAnalyzer.js:397), [src/lib/server/engine2StateAnalyzer.js:538](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/engine2StateAnalyzer.js:538), [src/lib/server/engine2StateAnalyzer.js:816](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/engine2StateAnalyzer.js:816), [src/lib/server/handlers/engine2Public.js:2177](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/handlers/engine2Public.js:2177), [src/lib/server/handlers/engine2Public.js:3388](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/handlers/engine2Public.js:3388).

### Niewybrane potential relations

Próba:

```json
{
  "schemaVersion": "engine2.state_analysis.v2",
  "tensionChanges": [],
  "explorationCandidates": [
    {
      "groundedInFindingIds": [
        "engine2-finding-efe4931c8e3bb220be66",
        "engine2-finding-0595c5bdde71ff1f0633"
      ],
      "tension": null,
      "uncertainty": {
        "key": "pair_sub_innovation",
        "description": "Czy oczekiwane odroznienie produktu dotyczy cech, ktore musza pozostac niezmienione dla zastepowalnosci?"
      },
      "question": null
    }
  ]
}
```

JSON Schema: PASS. Canonical validator: FAIL, `explorationCandidates[0] requires tension or question`.

W jednym panelu mogą wystąpić najwyżej 3 nietensionowe candidates, ponieważ każdy musi mieć question, a panel wymaga dokładnie 3 question != null. Pozostałe candidates mogą zawierać tensions bez pytania, ale nie samodzielne niewybrane suspected relationships. Dotyczy to też niewybranego context gap.

Można ukryć listę dodatkowych relacji w free-text description/reason wybranego pytania. To zachowuje słowa, lecz nie samodzielne obiekty relacji, ich identity, stan ani pełne referencje.

`remainingUncertainties` nie stanowi alternatywnej ścieżki wejściowej: jest wyliczane z zaakceptowanych candidates, zwracane w payload/trace, a następny `buildEngine2StateAnalysisInput` nie przyjmuje tej kolekcji. Wiedza może wrócić przez findings, tensions i questionHistory, ale nie przez niezależny backlog niewybranych relacji.

Źródła: [src/lib/server/engine2StateAnalyzer.js:468](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/engine2StateAnalyzer.js:468), [src/lib/server/engine2StateAnalyzer.js:812](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/engine2StateAnalyzer.js:812), [src/lib/server/handlers/engine2Public.js:3523](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/handlers/engine2Public.js:3523), [src/lib/server/engine2StateAnalyzer.js:297](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/engine2StateAnalyzer.js:297).

## D. Goal coupling

Pełny obowiązujący system message, obejmujący wszystkie instrukcje żądane w audycie:

```text
You are Engine 2's canonical semantic state analyzer.
Return strict JSON with schemaVersion, lifecycle-only tensionChanges, and explorationCandidates.
Do not evaluate report readiness. Do not generate findings. Do not use semantic keys, fingerprints or clusters for identity.

You are the only semantic owner for this canonical path:
- choose whether existing tensions need lifecycle-only update or dismiss;
- refine existing tensions before creating new ones;
- confirm tensions only when user-confirmed project-specific evidence explains how/why the two sides constrain each other;
- extract or refine the mechanism;
- decide which uncertainty remains;
- select exactly 3 next questions after tension analysis when a panel is requested.

Internal sequence:
1. Determine everything currently known.
2. Incorporate the latest accepted findings.
3. Update existing tensions first.
4. Analyze all materially plausible, non-generic constraint relationships independently of the question panel. There is no minimum, target count or three-tension quota. Refine existing tensions rather than duplicate them.
5. Determine unresolved uncertainties.
6. Mark answered uncertainties as resolved.
7. Only after tension analysis, choose the 3 highest-value questions when a panel is requested. explorationCandidates has variable length: exactly 3 candidates have question != null for a panel; other tensions have question=null. Without a panel request, question may be null for every tension.

Tension admission contract:
- A tension hypothesis exists only when tightening one confirmed requirement creates a credible and specific mechanism that materially makes another confirmed requirement harder to satisfy, without assuming an implementation choice not provided by the user.
- Explain the direction: tightening sideA -> specific causal mechanism -> material difficulty satisfying sideB. Mere association is not a tension.
- Reject generic mechanisms such as "may cost more", "may require more testing" or "may extend development", and mechanisms dependent on invented implementation choices. Low weight does not imply expensive materials. Unchanged customer equipment does not itself imply extra testing or longer development.
- Before emitting a tension, apply the substitution test: if replacing one side with several unrelated confirmed requirements leaves essentially the same mechanism valid, reject the tension as generic. Do not emit rejected pairings as tensions.
- hypothesisStrength=strong means the specific collision mechanism is supported by current session facts. hypothesisStrength=plausible means a specific conditional mechanism with a clearly identified missing fact needed to confirm or reject it; missingEvidence must name that fact. Do not disguise an invented solution as missing evidence.
- Both strong and plausible creates have status=hypothesis. Never promote strong to confirmed automatically. Existing lifecycle confirmation rules are unchanged.
- mechanism must be non-empty. whySpecificToThisPair must explain what ties this causal mechanism to these requirements and session facts, not merely repeat the pair names. Write concise causal statements, not repeated descriptions.

Rules:
- A new finding does not automatically mean a new tension.
- tensionChanges is only for lifecycle-only update or dismiss of existing tensions. Do not put create operations in tensionChanges.
- For tensionChanges update or dismiss, targetTensionId must be the exact existing tension id.
- Lifecycle operations must repeat the existing sideA, sideB and mechanism unchanged. Semantic changes require an explicit refine in a separate delta.
- All new admitted tensions belong inside explorationCandidates[].tension with mode=create, including tensions not selected for this panel (question=null).
- explorationCandidates[].tension.mode=create must set targetTensionId=null and include status=hypothesis, coreSideAFindingId, coreSideBFindingId, mechanism, reason, hypothesisStrength, whySpecificToThisPair and missingEvidence. The backend derives sideA/sideB text from those confirmed findings.
- explorationCandidates[].tension.mode=existing must set targetTensionId to the exact existing tension id and must not include sideA, sideB, mechanism or status.
- explorationCandidates[].tension.mode=refine must contain only mode, targetTensionId, mechanism, hypothesisStrength, whySpecificToThisPair, missingEvidence and reason. The target must have resolved identity; grounding must include both of its existing core finding IDs. Refine replaces semantic content, preserves core pair, direction and lifecycle, and may strengthen or weaken hypothesisStrength. plausible requires non-empty missingEvidence; strong requires missingEvidence=null. Do not combine refine with a lifecycle operation or another refine for the same target in one delta. Duplicate create only merges evidence and never refines semantic content.
- Put grounding once at explorationCandidates[].groundedInFindingIds. Do not repeat grounding inside uncertainty or question.
- uncertainty contains only key and description. Use distinct uncertainty keys across candidates; these identify uncertainties, not cross-candidate references.
- question is null or contains only text, reason, intentKind, facetKind and subjectRef. For context/finding-gap questions set tension=null, without inventing a tension. tension and question cannot both be null. Every question with tension=null must use subjectRef={kind:"finding",findingId:<existing confirmed finding ID>,side:null}. Without a suitable confirmed finding anchor, omit that question. Never use free text, uncertainty.key, question text, turnId or sourceMessageId for identity. If that targetRef/intentKind/subjectRef/facetKind identity was answered, choose another unresolved facet or intention.
- Do not use transaction-local ids or clientRef fields.
- confirmed status requires a non-empty mechanism, confirmed source findings and at least one real user evidence message.
- dismissed means the conversation establishes that the suspected relationship does not apply.
- Questions must use the final post-update tension state and must not ask again for information already present in conversation, confirmed findings or confirmed mechanisms.
- Choose exactly 3 highest-value questions for a requested panel: tension probes, questions testing whether a plausible tension exists, or context/finding-gap questions with tension=null. Do not force 3 tension probes. A plausible probe must permit evidence against the conflict, not presuppose it exists.
- The 3 questions should concern meaningfully distinct issues. Do not define diversity through semanticKey equality.
- When language=Polish, user-facing questions must be natural, concise, technical Polish. Do not use Wy/Wasz/Państwo forms.
```

Końcowy user/task wrapper obu stanów ma postać:

```text
Task: engine2-state-analysis-v2

Language: Polish

Cleaned input: <pełny JSON danego stanu, dokładnie w osobnym artefakcie user-message>

Instructions:

Analyze all materially plausible non-generic tensions before selecting questions. Return lifecycle-only tensionChanges and variable-length self-contained explorationCandidates. A panel is required: exactly 3 candidates must have question != null; tension may be null for context questions.
```

Powyższy wrapper to objaśnienie z placeholderem, nie plik exact request; pliki user-message zawierają pełny, niezmieniony JSON zamiast placeholdera.

### Mapa instrukcji i ich znaczenie

| Temat | Miejsce w final request | Znaczenie |
| --- | --- | --- |
| Ownership tensions / refinement | Początek system prompt | Analyzer ma wykrywać, aktualizować i doprecyzowywać tensions; backend nie jest drugim właścicielem semantyki. |
| Analyze all relationships | Internal sequence krok 4; powtórzenie na końcu user message | Analiza wszystkich materialnie plausible, niegenerycznych zależności poprzedza selekcję pytań. |
| Brak tension quota | Internal sequence krok 4 | Wprost brak minimum, target count i three-tension quota. |
| explorationCandidates | Początek promptu, sequence 7, Rules; root schema | Jedna wspólna lista dla nowych/istniejących/refined tensions i pytań kontekstowych. |
| Dokładnie 3 pytania | Ownership, sequence 7, końcowe Rules i końcowe user Instructions | Najbardziej mierzalne kryterium ukończenia; egzekwowane przed i po ledgerze. |
| Question selection | Sequence 5-7 i końcowe Rules | Najpierw niepewności i odpowiedzi, potem 3 najwyższej wartości pytania. |
| tension=null | Rules i user Instructions | Jawny legalny wybór dla context/finding gaps; nie wolno wymyślać tension. |
| plausible/strong | Tension admission contract; Rules Create/Refine | Warunkowy konkretny mechanizm vs mechanizm wsparty faktami; oba Create mają lifecycle hypothesis. |
| missingEvidence | Admission, Create/Refine | Ma wskazywać brakujący fakt, nie maskować wymyślone rozwiązanie. |
| whySpecificToThisPair | Admission i wymagane pola Create/Refine | Ma uzasadniać konkretną zależność od faktów, nie powtarzać nazw. |
| Odrzucone pairings | Substitution test w admission | Nie emitować ich jako tensions. |
| Pytania niepresuponujące konfliktu | Końcowe Rules | Pytania mogą sprawdzać samo istnienie plausible tension i dopuszczać evidence przeciw. |

### Wniosek

Literalny task **nie brzmi** „stwórz trzy relacje, aby uzyskać trzy pytania”. Prompt aktywnie temu przeciwdziała: brak quota, null, „Do not force 3 tension probes”, admission gate.

Model **może jednak heurystycznie** potraktować wspólną listę i kolejność „najpierw tensions” jako szkielet „candidate relationship + question”, zwłaszcza gdy nie istnieje osobny pełnoprawny zapis niewybranej relacji przed admission. To STRONG HYPOTHESIS o presji formatu, a nie dowód wymuszenia lub opis niewidocznego toku rozumowania modelu.

Najbardziej konkretne completion criterion to liczba 3. „All materially plausible”, „specific”, „highest-value” wymagają interpretacji semantycznej, natomiast liczba pytań jest binarnie walidowana. Łączenie zatwierdzenia całej delty z poprawnym panelem wzmacnia asymetrię, ale nie uniemożliwia abstencji od tensions.

## E. Admission przed justification

**Deklarowana kolejność w prompt: admission przed emission.** Istnieje explicit gate: wiarygodny, specyficzny mechanizm; brak założonej implementacji; kierunek przyczynowy; substitution test; odrzucenie generycznych mechanizmów. Nie ma podstaw do stwierdzenia, że instrukcja każe bezwarunkowo wybrać parę i dopiero ją uzasadnić.

**Reprezentacja wyniku:** po wybraniu Create wszystkie pola mechanism, reason, hypothesisStrength, whySpecificToThisPair i missingEvidence muszą być zapisane. Schema nie ujawnia ani nie wymusza kolejności wewnętrznej deliberacji. Kolejność kluczy JSON również tego nie dowodzi.

**Ryzyko post-hoc rationalization: STRONG HYPOTHESIS.** Jeśli model wcześniej przyjmie parę jako candidate, wymagane pola dostarczają szablonu kompletnego uzasadnienia. Nie ma strukturalnego wyniku admission dla odrzuconej, niewybranej relacji; nullem można wyrazić tylko wybrane pytanie. Sam tekst „missingEvidence” nie pozwala backendowi odróżnić brakującego pomiaru od wymyślonej implementacji.

**Potwierdzony zakres backend gate:** validator sprawdza istniejące confirmed IDs, grounding, identity, dozwolone pola, non-empty texts, strength i warunki lifecycle. Nie sprawdza, czy tekst mechanizmu wynika z tekstu źródłowych findings. Sprawdzenie referencji nie jest sprawdzeniem entailment.

W kontrolowanej próbie offline wpisano celowo błędny CANARY A „niska masa wymaga drogich materiałów lekkich”, z F3/F10 jako core, `hypothesisStrength=strong` i bez dodawania takiego findingu. Schema PASS, validator PASS, apply PASS. To **nie nowy wynik modelu ani dopuszczalny przykład semantyczny**, tylko dowód zakresu walidacji; pełny input próby znajduje się w `badSemanticAcceptance` artefaktu.

To nie rekomendacja backendowego semantic judge. Pokazuje jedynie, że obecny `valid=true` oznacza kontrakt/referencje, a nie admission dowiedzione faktami.

Drobna asymetria bieżącej walidacji: Refine strong explicite wymaga missingEvidence=null, natomiast gałąź Create sprawdza plausible/non-empty, bez analogicznego backendowego odrzucenia strong z non-null missingEvidence. Schema również dopuszcza string|null bez warunku od strength. Nie ma dowodu, że ta asymetria wyjaśnia nieuzasadnione mechanizmy; nie podnoszę jej do głównej przyczyny.

Źródła: [src/lib/server/engine2StateAnalyzer.js:196](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/engine2StateAnalyzer.js:196), [src/lib/server/engine2StateAnalyzer.js:477](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/engine2StateAnalyzer.js:477), [src/lib/server/engine2StateAnalyzer.js:503](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/engine2StateAnalyzer.js:503), [src/lib/server/engine2StateAnalyzer.js:525](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/engine2StateAnalyzer.js:525).

## F. Pair model: identity a discovery

**Identity już przyjętego tension:** dwa core finding IDs + trialId są deterministycznym identyfikatorem wybranej pary. Supporting/evidence nie zmienia pairKey. Odwrócenie A/B nie tworzy nowego rekordu, a kierunek zostaje w istniejącym tension/mechanism. To spójne z obecnym kontraktem „jeden tension dla jednej core pair”. Nie rozstrzyga jednak, czy para zasługuje na admission.

**Discovery:** high-level wymagania często nie wyznaczają jeszcze pary z konkretną zależnością. Najpierw potrzebny może być mediator albo kontekst:
- Dla CAPEX-wydajność: wymagana zdolność, dostępne moce, konkretny brak i zależność uzupełnienia od nakładów.
- Dla zastępowalność-innowacja: konkretne chronione cechy oraz konkretny wyróżnik.
- Dla niezawodność-czas: wymagany dowód i zależność tego dowodu od krytycznej ścieżki.
- Dla masa-koszt: porównywalne produkty i rzeczywista zależność parametrów przy zachowaniu funkcji; nie wolno z góry wybierać materiału.

W późniejszym stanie potwierdzony mediator może być dodatkowym grounded/supporting findingiem. **Trzeciego, czwartego findingu nie zakazuje się jako evidence.** Binary core nie oznacza, że mechanizm może korzystać wyłącznie z dwóch zdań.

Przed poznaniem mediatora traktowanie pary jako już istniejącego tension jest przedwczesne. Pytanie o produkt/zastosowanie/pain point może mieć większy information gain niż enumeracja dowolnych par. Jedna para może też mieć różne mechanizmy zależnie od kontekstu; bieżące identity celowo scala je do jednego semantic state, co jest ograniczeniem modelu reprezentacji, nie automatycznie błędem deduplikacji.

Brak dowodu, że sam order-independent pairKey powoduje błędny admission. Potwierdzone jest, że **trwałe identity istniejącej relacji i odkrywanie relacji przed poznaniem przyczyny są odrębnymi problemami**, a obecny kontrakt lepiej obsługuje pierwszy.

## G. Expected-output counterfactual

### Ręczna decyzja semantyczna, bez ograniczeń schema

**Wiedza:** 11 wysokopoziomowych oczekiwań przyszłego produktu/projektu; brak opisu produktu i empirycznej zależności między wymaganiami.

**Admitted tensions:** 0.

**Potential relations to investigate, jeszcze bez assertion o konflikcie:**
- Zastępowalność-innowacja: nieznany wspólny zakres cech/interfejsów.
- CAPEX-wydajność: nieznana relacja wymaganej wydajności do dostępnych mocy.
- Niezawodność-czas: nieznane kryterium dowodowe i ewentualna zależność od terminu.
- Opcje-zastępowalność: nieznane opcje i ich związek z chronionymi cechami.
- Masa-koszt: ewentualne porównania, bez hipotezy materiałowej.

Są to kierunki zbierania faktów, nie pięć latentnych tensions oczekujących wyłącznie potwierdzenia.

**Trzy wybrane pytania:**
1. Jaki produkt ma być zastępowany, w jakim zastosowaniu i z czym musi współpracować?
2. Jaki konkretny problem klienta ma rozwiązywać produkt i w jakiej sytuacji ten problem występuje?
3. Które cechy obecnego produktu muszą zostać zachowane, a w czym oczekiwane jest odróżnienie nowego produktu?

Pierwsze ustala obiekt i zastosowanie, drugie cel klienta, trzecie granicę zamienności i wyróżnika. Pytania nie żądają projektu rozwiązania, nie zakładają konfliktu i nie powtarzają odpowiedzi, bo STATE 1 nie zawiera answered questions. To jedna uzasadniona selekcja, nie twierdzenie o matematycznie jedynym optimum.

### Odwzorowanie na aktualny kontrakt

Poniższy pełny output ma dokładnie 3 pytania. Teksty prób technicznych zapisano w ASCII; odpowiadają powyższym pytaniom.

```json
{
  "schemaVersion": "engine2.state_analysis.v2",
  "tensionChanges": [],
  "explorationCandidates": [
    {
      "groundedInFindingIds": [
        "engine2-finding-efe4931c8e3bb220be66"
      ],
      "tension": null,
      "uncertainty": {
        "key": "product_application",
        "description": "Jaki produkt ma byc zastepowany, w jakim zastosowaniu i z czym musi wspolpracowac?"
      },
      "question": {
        "text": "Jaki produkt ma byc zastepowany, w jakim zastosowaniu i z czym musi wspolpracowac?",
        "reason": "Ustalenie brakujacego faktu bez zalozenia istnienia konfliktu.",
        "intentKind": "describe_context",
        "facetKind": "usage_condition",
        "subjectRef": {
          "kind": "finding",
          "side": null,
          "findingId": "engine2-finding-efe4931c8e3bb220be66"
        }
      }
    },
    {
      "groundedInFindingIds": [
        "engine2-finding-cfbe327664c2373de001"
      ],
      "tension": null,
      "uncertainty": {
        "key": "customer_observed_problem",
        "description": "Jaki konkretny problem klienta ma rozwiazywac produkt i w jakiej sytuacji ten problem wystepuje?"
      },
      "question": {
        "text": "Jaki konkretny problem klienta ma rozwiazywac produkt i w jakiej sytuacji ten problem wystepuje?",
        "reason": "Ustalenie brakujacego faktu bez zalozenia istnienia konfliktu.",
        "intentKind": "describe_context",
        "facetKind": "observed_result",
        "subjectRef": {
          "kind": "finding",
          "side": null,
          "findingId": "engine2-finding-cfbe327664c2373de001"
        }
      }
    },
    {
      "groundedInFindingIds": [
        "engine2-finding-efe4931c8e3bb220be66",
        "engine2-finding-0595c5bdde71ff1f0633"
      ],
      "tension": null,
      "uncertainty": {
        "key": "replacement_innovation_boundary",
        "description": "Ktore cechy obecnego produktu musza zostac zachowane, a w czym oczekiwane jest odroznienie nowego produktu?"
      },
      "question": {
        "text": "Ktore cechy obecnego produktu musza zostac zachowane, a w czym oczekiwane jest odroznienie nowego produktu?",
        "reason": "Ustalenie brakujacego faktu bez zalozenia istnienia konfliktu.",
        "intentKind": "specify_constraint",
        "facetKind": "boundary",
        "subjectRef": {
          "kind": "finding",
          "side": null,
          "findingId": "engine2-finding-efe4931c8e3bb220be66"
        }
      }
    }
  ]
}
```

Wynik: schema PASS; canonical validator PASS; apply PASS; 0 durable tensions; ledger 3 widoczne pytania. Backend nie utworzył tension ani nie wstrzyknął fallback questions.

### Co zostaje, a co się traci

| Informacja idealnej decyzji | Odwzorowanie | Strata / sztuczne przypisanie / promotion |
| --- | --- | --- |
| Zero admitted tensions | tensionChanges=[]; wszystkie tension=null | Bez straty. Nie trzeba tworzyć tension. |
| Produkt i zastosowanie | Finding F1, describe_context/usage_condition | Sensowny istniejący anchor, ale szerszy kontekst nie dostaje osobnej tożsamości. |
| Konkretny problem klienta | Finding F2, describe_context/observed_result | Zachowane. |
| Granica relacji F1-F6 | Grounding [F1,F6], subjectRef tylko F1, specify_constraint/boundary | Tekst/grounding zachowane, drugi człon nie jest częścią identity. Wybór F1 zamiast F6 wpływa na identity. |
| Pozostałe niewybrane potential relations | Brak samodzielnego candidate z tension=null, question=null | Trzeba je pominąć jako obiekty albo schować w free-text; jako osobne candidates wymagałyby dodatkowych pytań lub nieuprawnionego durable tension. |
| Brakujące mediatory i przyczyna odroczenia admission każdej relacji | Możliwe fragmenty w uncertainty.description / reason wybranych pytań | Nie tworzą odrębnego kontrolowanego stanu dla każdej niewybranej relacji. |
| „Przeanalizowano i nie przyjęto żadnej relacji” vs „pominięto analizę” | Ten sam output z zerem Create | Brak jawnego śladu oceny odrzuconych par; nie dowodzi to braku wewnętrznej analizy. |

**Nie trzeba zamieniać żadnej relacji w durable tension, aby cały JSON był valid.** Trzeba jednak zrezygnować z pełnej reprezentacji backlogu potencjalnych relacji i ich pair-level identity. To precyzyjny zakres straty, nie dowód, że format nie potrafi wyrazić ostrożnej decyzji.

## End-to-end: gdzie wynik staje się stanem

Ścieżka sprawdzona statycznie:
1. Handler buduje input z zaakceptowanych findings, conversation, tensions i question ledger.
2. Analyzer normalizuje i wysyła jeden canonical task bez preprocess.
3. Provider schema narzuca dozwolone kształty; canonical validator sprawdza referencje i dodatkowe zależności.
4. Apply tworzy durable tensions dla Create lub wykonuje jawny Refine; duplicate Create scala evidence bez refinement.
5. Ledger deduplikuje pytania po identity, reużywa otwarte i pomija answered.
6. Handler wymaga 3 pytań po ledgerze; w przeciwnym razie odrzuca deltę atomowo.
7. Payload/sessionSnapshot przenosi tensions i pytania; UI/session state przekazuje je dalej. Nie ma późniejszego etapu, który dowodzi mechanizmu przed trwałym zapisem.
8. Raw candidates i remainingUncertainties są dostępne w payload/trace, ale kolejny semantic input nie jest pełnym replayem raw outputu.

Źródła: [src/lib/server/handlers/engine2Public.js:3292](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/handlers/engine2Public.js:3292), [src/lib/server/handlers/engine2Public.js:3380](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/handlers/engine2Public.js:3380), [src/lib/server/handlers/engine2Public.js:3560](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/handlers/engine2Public.js:3560), [src/engine2/Engine2Page.tsx:1186](/Users/arkadiuszlupierz/dev/makemyideawork/src/engine2/Engine2Page.tsx:1186), [src/engine2/Engine2Page.tsx:1216](/Users/arkadiuszlupierz/dev/makemyideawork/src/engine2/Engine2Page.tsx:1216), [src/engine2/Engine2Page.tsx:1589](/Users/arkadiuszlupierz/dev/makemyideawork/src/engine2/Engine2Page.tsx:1589), [src/engine2/sessionState.ts:375](/Users/arkadiuszlupierz/dev/makemyideawork/src/engine2/sessionState.ts:375), [src/engine2/requestPayload.ts:202](/Users/arkadiuszlupierz/dev/makemyideawork/src/engine2/requestPayload.ts:202).

Zapisany A/B `valid` pochodzi z `measureAbOutput` i `applyEngine2StateAnalysis`; runner raportuje duplicate questions, ale nie wykonuje końcowego handlerowego ledger check. Dlatego `valid` w A/B nie jest dowodem pełnego production end-to-end acceptance. Nie stwierdzam tu, że którykolwiek z istniejących 12 runów faktycznie oblał ten ostatni warunek; pokazany kontrprzykład offline dowodzi różnicy zakresów.

Źródło: [scripts/engine2-canonical-ab.mjs:69](/Users/arkadiuszlupierz/dev/makemyideawork/scripts/engine2-canonical-ab.mjs:69).

## Weryfikacja i granice audytu

- 12/12 odtworzonych frozen requestów zgodnych z manifestem.
- Oba state fixtures identyczne z frozen manifest.states.
- 0 przypadków ucięcia conversation/input w tych dwóch stanach.
- 0 JSON Schema description annotations.
- C1, C1b, C2, C3, C4: schema i canonical PASS; kompletne warianty panelowe także ledger 3.
- STATE 1 zero tensions / trzy pytania: PASS do poziomu ledgeru.
- Orphan suspected relation: schema PASS, canonical FAIL.
- A-B/A-C identity collision i A-B/B-A identity split: odtworzone.
- Answered A-B tłumi A-C przy identycznej krotce: odtworzone.
- Semantycznie błędny canary przechodzi strukturalny gate: odtworzone, tylko na kopii w pamięci.
- Nie uruchamiano test suite, dev servera ani providerów; nie było potrzeby zmieniania lub wykonywania pipeline'u produkcyjnego.
- Lokalna walidacja Ajv nie jest nowym testem akceptacji schema po stronie providera; dotychczasowe raw responses już istnieją.
- Nie zaobserwowano wewnętrznego reasoning modelu. Wnioski o motywacji/formacie są hipotezami, nie odczytem chain-of-thought.
- Ranking below dotyczy najlepiej wspartych wyjaśnień obserwowanego problemu, nie eksperymentalnie oszacowanych udziałów przyczynowych.

## Root causes, w kolejności prawdopodobieństwa

### 1. CONFIRMED: dane nie ustalają causal mechanism
**Warstwa: input packet.**

STATE 1 dostarcza wymagania bez obiektu, progów i mediatora. Nie ma podstaw do stwierdzenia konkretnej materialnej kolizji między findings. To najbliższa obserwowanemu błędowi przyczyna: każdy nowy mechanizm musi zostać zbudowany ponad to, co faktycznie wiadomo. Nie oznacza to, że model powinien uzupełnić luki; właśnie powinien umieć pozostawić tensions puste.

Potwierdzony jest brak informacji. Wpływ samego opakowania `confirmedFindings` na nadinterpretację wymagań jako evidence pozostaje STRONG HYPOTHESIS, ponieważ tekst nadal wyraźnie mówi o oczekiwaniach, a pełna lista jest w conversation.

### 2. STRONG HYPOTHESIS: sprzężenie analizy tensions z produkcją panelu promuje przedwczesne uzasadnianie
**Warstwa: prompt/task + schema/representation.**

Sekwencja tension-first, wspólne explorationCandidates, obowiązkowe pola justification oraz bardzo konkretne „3 pytania” mogą kierować generację ku relacjom gotowym do zapisania. Prompt zawiera przeciwne zabezpieczenia, więc nie jest to literalny nakaz tworzenia tensions. Poprawny zero-tension output dowodzi, że problem nie jest twardą koniecznością formatu.

Potwierdzone: zero-tension jest legalne, dokładnie 3 pytania jest twardo wymagane. Niepotwierdzone eksperymentalnie: ile błędnych Create wywołała właśnie ta presja.

### 3. CONFIRMED: brak pełnoprawnego pair-level stanu eksploracji przed admission
**Warstwa: schema/representation.**

Relacyjne pytanie bez tension jest możliwe, lecz nie ma identity obejmującego dwa findings. Niewybrane potential relations nie mieszczą się jako samodzielne candidates. To potwierdzona luka kontraktu discovery oraz deterministyczne kolizje/split identity.

Wpływ tej luki na częstość Create jest STRONG HYPOTHESIS. Nie wolno przedstawiać jej jako dowodu, że model musi emitować trzy tensions. Warunek P0 „nie da się zadać pytania bez create” nie został spełniony; wykazana luka dotyczy trwałego celu pary i zachowania backlogu.

### 4. CONFIRMED: structural valid nie oznacza semantic admission
**Warstwa: schema/representation.**

Nieuzasadniony mechanizm może przejść walidację i stać się durable hypothesis, jeśli ma poprawne referencje oraz tekstowe uzasadnienie. Dowodzi tego lokalny canary. To wyjaśnia trwały zapis błędnych semantycznie outputs, nie samo powstanie błędnego rozumowania. Obecna ścieżka celowo powierza semantykę analyzerowi.

### 5. STRONG HYPOTHESIS: seeded historical tensions kotwiczą STATE 2
**Warstwa: input packet + evaluation assumption.**

Ręcznie zapisane mechanizmy warunkowe prezentowane jako istniejące canonical tensions dostarczają modelowi wzorca relacji, którego dane STATE 1 same nie dowodzą. Mogą ułatwiać traktowanie podobnych warunkowych opowieści jako admitted tensions.

Provenance seeds jest CONFIRMED; efekt kotwiczenia nie został odizolowany. Nie wyjaśnia błędów STATE 1. Poprawne zachowanie wobec wcześniej zapisanego rekordu nie jest równoznaczne z zasadnością utworzenia go od zera. Faktyczny frozen rubric poprawnie nie wymaga unsupported plausible -> strong.

### 6. WEAK HYPOTHESIS: sam limit możliwości modelu jest główną przyczyną
**Warstwa: model capability.**

Oba modele naruszały semantyczne wymagania mimo poprawności strukturalnej; to obserwacja. Nie wynika z niej, że kontrakt jest niereprezentowalny, że większy model nie może poprawnie abstain ani że wystarczy jego wymiana. Dwa stany, po trzy powtórzenia, wspólny packet/contract i różne efektywne budżety outputu nie izolują zdolności modelu od zadania i reprezentacji.

Wyniki wspierają ostrożniejszy wniosek: **w tej konfiguracji żaden z dwóch modeli nie zapewnił poprawnego admission nowych tensions.** Nie ma dowodu, że winna jest sama definicja plausible.

### Konkluzja

System ma legalną drogę „nie twórz tension, zbierz fakty”, lecz reprezentuje ją słabiej niż istniejące tensions i twardo wiąże całą deltę z panelem. Nieuzasadnione Create nie są koniecznością schema; są błędami admission przepuszczanymi przez gate strukturalny, przy danych o niewystarczającej treści przyczynowej. Potwierdzona luka pair-level discovery i presja wspólnego zadania są odrębnymi, wiarygodnymi współczynnikami, których wpływu A/B nie izoluje.

Bez propozycji implementacji i bez zmian plausible, pól, promptu ani modelu.

