# Engine 2: P0 reference contract i audyt identyfikatorów

Zakres: bieżący kod roboczy Engine 2 / MakeMyProblem, 2026-09-13. Audyt statyczny obejmuje sześć kontraktów structured output, ich prompty, parsowanie, normalizację, walidację, retry/repair, zastosowanie wyników oraz trwały `engine2.session.v6`. Nie wykonywano płatnych wywołań modeli. Zmiany obecne wcześniej w repozytorium nie są częścią tego P0.

## 1. Root cause

`buildEngine2StateAnalysisInput` przekazywał pełne identyfikatory findings, tensions, pytań i wiadomości do modelu. Structured output wymagał ponownego podania tych wartości. `canonicalizeOutput` normalizował stringi, ale nie rozwiązywał referencji. `validateEngine2StateAnalysisOutput` sprawdzał literalną obecność w zbiorach canonical IDs oraz zgodność `subjectRef` z groundingiem.

Usunięcie końcowego `d` z `engine2-finding-03d62789c3a68d23131d` powodowało dwa błędy: nieznany finding oraz brak tego findingu w `groundedInFindingIds`. Wspólna lista błędów unieważniała całą analizę. `analyzeEngine2State.ok=false` blokowało apply. Dodatkowo handler wycofywał cały staged delta, jeżeli po normalizacji ledgeru pozostawało mniej niż trzy pytania.

To błąd ownership kontraktu: model musiał odtwarzać techniczną tożsamość backendową. Sama instrukcja dokładnego kopiowania nie usuwa tej odpowiedzialności.

## 2. P0 implementation

Zmiany produkcyjne:

- [engine2ReferenceCatalog.js](../src/lib/server/engine2ReferenceCatalog.js): katalog, transport wejściowy, schemat aliasów, ścisłe resolution i kontrola struktury przed normalizacją.
- [engine2StateAnalyzer.js](../src/lib/server/engine2StateAnalyzer.js): osobny kontrakt transportowy i backendowy, integracja katalogu przy każdym wywołaniu, walidacja niezależnych candidates oraz diagnostics.
- [engine2Public.js](../src/lib/server/handlers/engine2Public.js): zastosowanie zaakceptowanego delta niezależnie od kompletności panelu i przekazanie diagnostics. Nie zmieniono legacy generatorów.
- [engine2LlmTurnPlanner.js](../src/lib/server/engine2LlmTurnPlanner.js), [sessionState.ts](../src/engine2/sessionState.ts): wyłącznie konieczna kompatybilność migracji ledgeru. Otwarte pytania mające canonical `identityKey` i `presentation=hidden` zachowują ukrycie po odczycie sesji. Kontrakt LLM `analyze_message` nie został zmieniony.
- [engine2-canonical-ab.mjs](../scripts/engine2-canonical-ab.mjs), [engine2-canonical-prompt-diagnostic.mjs](../scripts/engine2-canonical-prompt-diagnostic.mjs): konieczna kompatybilność konsumentów surowego wyniku canonical analyzera. Dekodowanie wybiera zapisany schemat requestu, więc historyczne canonical fixtures zachowują swój kontrakt.

```text
engine2.session.v6 / canonical IDs
  -> buildEngine2StateAnalysisInput
  -> buildEngine2ReferenceTransport: nowy katalog dla wywołania
  -> LLM: encje i referencje F1/F2, T1, M1, Q1
  -> parsed structured output: wyłącznie aliasy w polach referencji
  -> resolveEngine2ReferenceOutput: dokładny lookup (typ, alias)
  -> walidacja envelope + niezależnych candidates + zależności między nimi
  -> canonical output (tylko zaakceptowane candidates)
  -> applyEngine2StateAnalysis + canonical question ledger
  -> trwałe canonical IDs w session.v6
```

Katalog tworzy się wewnątrz `analyzeEngine2State`, po zbudowaniu wejścia, przed `runTask`. `createEngine2ReferenceCatalog` obsługuje typy `finding/F`, `tension/T`, `message/M`, `question/Q`; numeracja jest deterministyczna według posortowanych unikalnych IDs. Mapy odwrotne istnieją tylko w pamięci danego wywołania. Model dostaje listę dostępnych aliasów według typu, bez mapowania alias → canonical ID. Nie istnieje resolver dopuszczający canonical ID jako alternatywny transport.

Zachowano nazwy pól `...Id` / `...Ids`, aby nie zmieniać struktury semantycznego delta. Ich **wartości w transporcie** są aliasami; schemat określa odpowiedni prefiks, prompt opisuje ten kontrakt, a backend sprawdza dokładną przynależność do katalogu. `F999`, `F1 `, `f1`, `Q1` w polu findingu oraz pełny lub uszkodzony canonical finding ID są odrzucane. Regex w schemacie sprawdza format aliasu; nie naprawia żadnego stringu. Sam poprawny format `F999` nie oznacza istnienia referencji.

Wejściowe `id`, grounding, core findings, evidence, source refs, target refs, latest accepted refs i reply refs korzystają z aliasów. `trialId` nie jest potrzebny modelowi i nie jest wysyłany. `pairKey` i `identityKey` zawierające canonical IDs są pomijane w transporcie; ich dostępne komponenty strukturalne pozostają. Historyczne referencje poza katalogiem nie ujawniają canonical stringów i stają się `null`; nie tworzą nowych encji. Treść wypowiedzi i opisów pozostaje treścią, nie jest skanowana w celu zmiany występujących w niej stringów.

**Decyzja dotycząca `subjectRef`: wariant B.** Grounding może zawierać więcej findings niż właściwy przedmiot pytania. Przykładowo grounding `[F1,F2,F3]` nie określa, czy pytanie dotyczy F1, pary F1/F2, czy strony B istniejącego tension. Testy wcześniejszego kontraktu wprost rozdzielają dodatkowy grounding od tożsamości pytania. Wariant A wymagałby zawężenia grounding albo zgadywania semantyki. Dlatego `subjectRef.findingId/findingIds` pozostają jako aliasy, z dotychczasową kontrolą inclusion i pary dwóch różnych findings. `subjectRef.kind/side`, `intentKind` i `facetKind` pozostają bez zmian. `targetRef`, trwałe ID tension/pytania i `identityKey` nadal wyprowadza backend.

## 3. Candidate isolation

`validateEngine2StateAnalysisTransport` sprawdza osobno:

1. Top-level shape, wersję, dozwolone pola i typy tablic. Brak poprawnego envelope → brak apply.
2. Całe `tensionChanges`: strukturę, rozwiązywanie wszystkich refs i dotychczasowe invariants lifecycle. Niepoprawny lifecycle delta → brak apply; nie dodano częściowego stosowania sprzecznych zmian lifecycle.
3. Pierwotnie wygenerowaną liczbę pytań: nadal dokładnie trzy przy żądaniu panelu. Od początku niekompletna odpowiedź nie zostaje uznana za spełniającą kontrakt.
4. Każdy candidate: błędne refs odrzucają tylko ten candidate; inne błędy struktury lub dotychczasowych invariants również odrzucają tylko ten candidate. Rozdział następuje przed normalizacją usuwającą informacje o błędzie.
5. Pozostały delta przechodzi wspólną walidację. Konflikty między zaakceptowanymi candidates — np. powielone uncertainty keys, duplicate create pair lub duplicate refine target — nadal blokują zastosowanie. Nie wybieramy arbitralnie zwycięskiej zmiany.

`validateEngine2StateAnalysisOutput` i `applyEngine2StateAnalysis` pozostają ścisłymi funkcjami kontraktu backendowego. Isolation odbywa się na granicy LLM; apply otrzymuje już rozwiązany, przefiltrowany delta i ponownie sprawdza jego referencje. Handler nie wymaga ponownie trzech elementów od przefiltrowanego delta, ale nadal wymaga trzech widocznych pytań od końcowego panelu.

Przy A valid / B invalid ref / C valid: A i C trafiają do ledgeru, a B ma reject reason i pierwotny indeks `1`. Tensions pozostałych candidates i poprawne zmiany lifecycle mogą zostać zapisane. Jeżeli zostają tylko dwa pytania, są zachowane jako `hidden`; niepełny panel nie jest pokazywany jako poprawny. Zachowany jest istniejący błąd panelu z możliwością retry (`ENGINE2_STATE_ANALYSIS_FAILED`). Kolejne wywołanie istniejącego generation/retry flow może ponownie wykorzystać pytania według ich canonical identity i uzupełnić komplet. Nie ma dodatkowego automatycznego wywołania, nowego fill algorytmu ani nowych pytań z fallbacku. W canonical path nie było automatycznego fill z legacy; nie został przeniesiony do tej ścieżki.

Diagnostics w `validation` i `combinedTensionPanelDiagnostics`:

| Pole | Znaczenie |
| --- | --- |
| `referenceCatalogSize`, `referenceAliasesByType` | Rozmiar i dostępne krótkie aliasy, bez canonical mapping i treści użytkownika. |
| `referenceResolutionFailures`, `invalidReferenceAliases` | Dokładny alias, oczekiwany typ, pełna ścieżka z pierwotnym indeksem candidate’a. |
| `candidateValidationRejectedCount`, `candidateReferenceRejectedCount` | Oddzielne liczniki odrzuceń. |
| `rejectedCandidates` | Indeks, reject reason, błędy walidacji/rozwiązania; bez kopii treści candidate’a. |
| `acceptedCandidateIndexes` | Oryginalne indeksy zaakceptowanych candidates. |
| `partiallyAcceptedAnalysis`, `analysisDisposition` | M.in. `analysis envelope failed`, `candidate validation failed`, `candidate rejected but analysis usable`; reference rejection ma `candidate reference resolution failed`. |
| `analysisApplied`, `appliedCandidateCount` | Czy handler rzeczywiście zastosował poprawny wynik i ile candidates zachował. |
| `generatedQuestionCount`, `acceptedQuestionCount`, `panelContractSatisfied`, `panelContractErrors` | Odróżniają poprawną pierwotną liczbę pytań, wynik filtrowania i finalny panel. |

## 4. Audit table

Klasyfikacja `SAFE` oznacza ownership ID przez backend/klienta, nie dowód poprawności semantycznej. `LOW RISK` obejmuje symboliczne wartości bez canonical identity. `UNSAFE` oznacza literalne odtwarzanie istniejących IDs lub semantic keys pełniących rolę tożsamości. `DUPLICATED REFERENCE` jest dodatkową klasą relacji powtarzanej w output. `UNCLEAR` oznacza niejednoznaczną przestrzeń referencji. Wiersze grupują pola tylko tam, gdzie mają ten sam przepływ i ocenę.

Skróty lokalizacji (linki prowadzą do badanego kodu):

- **S** — [canonical analyzer](../src/lib/server/engine2StateAnalyzer.js), schema, prompt, normalize, validate i apply.
- **P** — [turn planner / analyze_message](../src/lib/server/engine2LlmTurnPlanner.js), `engine2.turn.v3`.
- **D** — [contradiction detector](../src/lib/server/engine2ContradictionDetector.js), `engine2.contradiction_detection.v1` oraz tension candidates.
- **C** — [combined legacy generator](../src/lib/server/engine2TensionPanelQuestionGenerator.js), `engine2.tension_panel_questions.v1`.
- **Q** — [panel generator](../src/lib/server/engine2PanelQuestionGenerator.js), `engine2.panel_questions.v1`.
- **R** — [readiness evaluator](../src/lib/server/engine2ReadinessEvaluator.js), `engine2.readiness.v2`.
- **E** — [shared contradiction evidence](../src/lib/server/engine2ContradictionEvidence.js).
- **H** — [public handler / ledger / decisions](../src/lib/server/handlers/engine2Public.js).

| Location | LLM-controlled field | Entity type | Current risk | Recommendation | Changed now? |
| --- | --- | --- | --- | --- | --- |
| S: candidates | `groundedInFindingIds` | Finding | Przed P0 UNSAFE; po P0 canonical ID SAFE, wybór semantyczny nadal Type B | Katalog F i exact lookup | Tak |
| S: create | `coreSideAFindingId`, `coreSideBFindingId` | Finding, kierunek pary | Przed P0 UNSAFE; po P0 canonical ID SAFE; Type B i DUPLICATED względem grounding | F; zachować wybór stron i inclusion | Tak |
| S: existing/refine, lifecycle | `targetTensionId` | Tension | Przed P0 UNSAFE; po P0 canonical ID SAFE; Type B | T; preserve existing core identity | Tak |
| S: lifecycle | `sourceFindingIds` | Finding | Przed P0 UNSAFE; po P0 canonical ID SAFE; Type B | F, confirmed-membership | Tak |
| S: lifecycle | `evidenceMessageIds`, `evidenceQuestionIds` | Message, question | Przed P0 UNSAFE; po P0 canonical ID SAFE; Type B | M/Q, lookup przed walidacją dowodów | Tak |
| S: question | `subjectRef.findingId`, `subjectRef.findingIds` | Finding / finding pair | DUPLICATED REFERENCE względem grounding; przed P0 UNSAFE | Wariant B: F + inclusion + dwa różne IDs | Tak |
| S: question | `subjectRef.kind`, `subjectRef.side`, `intentKind`, `facetKind` | Symboliczny rodzaj/strona | LOW RISK dla identity corruption; wybór strony może być Type B | Zachować enums i istniejącą semantykę | Nie |
| S: uncertainty | `uncertainty.key` | Lokalna nazwa uncertainty; seed semanticKey pytania | LOW RISK jako brak referencji do wcześniejszej encji; wpływa na seed ID, unikalność i możliwe kolizje ledgeru | Zachować guards; nie używać do wybierania subject/target | Nie |
| S: input | Encje `.id`, `latestAcceptedFindingIds`, `sourceMessageIds`, `sourceQuestionIds`, `answeredByMessageIds`, `replyToQuestionId`, `explicitReplyToQuestionId`, `targetRef`, `targetTensionId`, `subjectRef`, core/grounding/evidence refs | F/T/M/Q | SAFE jako źródło backendowe; wcześniej umożliwiały canonical round-trip | Aliasować wszystkie strukturalne wejściowe refs | Tak |
| S: input | `trialId`, `pairKey`, `identityKey` | Session, para, tożsamość pytania | SAFE ownership, ale zawierały canonical identity w input | Pominąć w transporcie, zostawić komponenty; trwały state bez migracji | Tak |
| S → H | `targetRef`, `targetTensionId`, `targetContradictionId`, `identityKey`, tension `.id`, `pairKey` w wyniku apply | Tension, question | SAFE: backend derive po resolution; Type B dziedziczony z wyboru encji | Zachować jedno źródło tożsamości | Tak, tylko wcześniejsza granica aliasów |
| P: revise/withdraw | `findingChanges[].findingId` → proposal `targetFindingId` | Istniejący finding | UNSAFE; Type A/B | Następny priorytet: katalog F; cel korekty pokazany przy decyzji użytkownika | Nie |
| P: add | `clientRef`; `evidenceFindingRefs` wskazujące same-turn clientRef | Nowa propozycja | UNCLEAR: mieszana przestrzeń clientRef/canonical ID/semanticKey, nie jest zamkniętym enum | Rozdzielić typed existing-ref od new-proposal-ref, kontrolować kolizje | Nie |
| P: add | `semanticKey` | Finding seed i klucz pośredni | UNSAFE jako efektywna tożsamość: seed hash, `addRefByKey` i powtórzenia kluczy | Rozdzielić etykietę semantyczną od backend identity/proposal slot | Nie |
| P: contradiction mutation | `contradictionId` przy update/resolve/dismiss/supersede | Contradiction | UNSAFE; exact lookup | Katalog osobnego typu contradiction | Nie |
| P: contradiction create | `contradictionId` | Nowa contradiction | SAFE: canonicalization zeruje podaną wartość; backend tworzy ID | Zachować backend ownership | Nie |
| P: contradiction evidence | `sourceFindingIds`, `sideASourceFindingIds`, `sideBSourceFindingIds`, `resolutionFindingIds` | Finding | UNSAFE; side/global evidence również DUPLICATED REFERENCE | F oraz osobne refs nowych propozycji; weryfikacja wszystkich stron | Nie |
| P: contradiction evidence | `sourceMessageIds`, `sideASourceMessageIds`, `sideBSourceMessageIds` | Message | UNSAFE; DUPLICATED względem provenance findings | M; po rozdzieleniu semantyki wyprowadzać redundantne provenance | Nie |
| P: contradiction verification | `verificationQuestionId` (parser również `resolutionQuestionId`) | Question | UNSAFE; backend sprawdza istnienie | Q; określić osobno rolę verification/resolution | Nie |
| P: close | `questionTransition.questionId` | Wybrane pytanie | UNSAFE mimo guard `effective reply question` | Wyprowadzić z jawnego request reply target; model wybiera outcome/evidence | Nie |
| P: close/presentation | `sourceMessageId` | Bieżąca wiadomość | UNSAFE mimo literalnej walidacji zgodności z bieżącą wiadomością | Wyprowadzić backendowo z requestu | Nie |
| P: close | `evidenceFindingRefs` wskazujące canonical IDs | Finding | UNSAFE; mieszanie clientRef i canonical ID | Typed F + osobny typ nowych propozycji | Nie |
| P → H | `coveredByFindingIds`, `answeredByMessageIds`, staged `evidenceFindingIds` | Finding/message evidence | SAFE jako backend projection; Type B dziedziczony z wybranego evidence | Derive po jednym resolution, nie wymagać osobnego output | Nie |
| P: activeQuestionPresentation | Backend dodawany `questionId` | Pytanie aktywne | SAFE: ID nie pochodzi z output modelu | Zachować | Nie |
| P/session: migracja ledgeru | Istniejące `identityKey` / `presentation` pytania | Canonical question | SAFE: projekcja backendowej tożsamości i wyboru panelu | Nie publikować hidden canonical questions przy rehydration | Tak, tylko kompatybilność P0 |
| P/D/R: contradiction semantic key | `semanticKey` | Efektywna contradiction identity | UNSAFE: hash/merge, w D i R także dopasowanie po istniejącym key | Rozdzielić semantic label i jedno typed entity ref | Nie |
| D: mutations | `contradictionId` (poza create) | Contradiction | UNSAFE; validator dopuszcza też istniejący semanticKey, co rozszerza przestrzeń | Jedno typed alias namespace + jednoznaczny resolver | Nie |
| D: evidence | `sourceFindingIds`, `resolutionFindingIds`, `sideASourceFindingIds`, `sideBSourceFindingIds` | Finding | UNSAFE; DUPLICATED global/side; repair może zmienić referencje | Katalog F; audyt side-membership i osobna decyzja o usunięciu repair | Nie |
| D: evidence | `sourceMessageIds`, `sideASourceMessageIds`, `sideBSourceMessageIds` | Message | UNSAFE; repair ma latest-message fallback | Katalog M; bez semantycznego zgadywania evidence | Nie |
| D: verification | `verificationQuestionId` | Question | UNSAFE; brak równoważnego do P pełnego guard istnienia w validatorze D | Q + membership/role validation | Nie |
| D: tension candidate | `candidateId` (parser także `id`) | Candidate lokalny | UNCLEAR: dowolny string; nie jest trwałym tension ID, może być użyty jako local ref | Backend slot/typed candidate alias, osobno od persisted tension | Nie |
| D: tension candidate | `supportingFindingIds`, `sourceMessageIds` | Finding/message | UNSAFE; findings bywają filtrowane przy apply, messages pozostają provenance | F/M; jawny reject zamiast cichej utraty części ref | Nie |
| D/C: relation | `relatedTensionId`, `duplicateOfTensionId` | Tension | UNSAFE; DUPLICATED przy wskazaniu tej samej relacji w obu polach | Jedno discriminated relation + alias T | Nie |
| D/C: cluster | `relatedClusterId` | Cluster | UNSAFE: exact existence, wpływ na przypisanie clusteru | Rozszerzyć katalog o cluster | Nie |
| D/C: fingerprint/key | `semanticKey`, `semanticFingerprint` | Tension/cluster effective identity | UNSAFE: exact normalized key/signature match może aktualizować/deduplikować istniejącą encję | Klucze do opisów; entity lookup wyłącznie przez typed ref | Nie |
| D/C: relevanceEvidence | `sourceMessageIds` | Dowód relacji z odpowiedzi użytkownika | UNSAFE; A/B. Istnieje guard targeted question/reply i evidence text, nie znosi ryzyka wyboru celu | M plus istniejący guard; testy poprawnego ID do złej relacji | Nie |
| D/C: metadata | `clusterRelation`, `processSource.kind/label`, `clusterTitle`, evidence/operation/status/type enums | Rodzaj relacji / opis | LOW RISK względem ID; `processSource` i title nie są lookup keys | Zachować; nie promować prose do identity | Nie |
| C: two-sided grounding | `sideAFindingIds`, `sideBFindingIds`, `supportingFindingIds` | Finding | UNSAFE + DUPLICATED REFERENCE; expansion sumuje zbiory | F; rozważyć derive global support ze stron, zachować kierunek | Nie |
| C: derived provenance | `sourceMessageIds` po expansion | Message | SAFE: wyprowadzone z findings; semantyka zależy od wskazanych findings | Zachować derive po alias resolution | Nie |
| C/Q: question grounding | `groundedInFindingIds` | Finding | UNSAFE | F i confirmed-membership | Nie |
| C/Q: question targets | `targetTensionId`, `targetContradictionId` (Q/parser także `targetContradictionRef`) | Tension/contradiction | UNSAFE + DUPLICATED REFERENCE; preferencja pól w mapperze może rozstrzygać niespójność | Jedno tagged target + typed aliases T/contradiction | Nie |
| C/Q: local target | `targetTensionCandidateId` → `candidateId` lub `semanticKey` | Candidate tej odpowiedzi, czasem existing ref | UNCLEAR; literalna zgodność lokalna i kolizje przestrzeni, DUPLICATED z targetTensionId | Backend candidate slots i rozdzielenie existing/new target | Nie |
| C/Q/R: question label | `clientRef`, `semanticKey` | Question candidate / efektywna question identity | `clientRef`: UNCLEAR dowolny lokalny symbol; `semanticKey`: UNSAFE przy historycznym reuse/skip lub seedzie ID | Backend slots/identity; label bez roli reference fallback | Nie |
| C/Q: exploration metadata | `nonTensionExplorationTarget`, `semanticExplorationKey`, `explorationArea` (fallback także `contradictionHypothesis`, `gapKey`) | Temat eksploracji | LOW RISK jako brak canonical entity ref; literalne porównania służą diversity i kontroli powtórzeń, nie zweryfikowanej tożsamości encji | Nie przenosić do canonical identity; diversity poza P0 | Nie |
| R: components | `evidenceFindingIds` | Finding | UNSAFE; walidacja potwierdzonego findingu wymaga exact ID | F; następnie Type-B evidence entailment | Nie |
| R: contradiction mutations/evidence | `contradictionId`, `sourceFindingIds`, `sourceMessageIds`, `sideASourceFindingIds`, `sideBSourceFindingIds`, `sideASourceMessageIds`, `sideBSourceMessageIds`, `resolutionFindingIds`, `verificationQuestionId` | Contradiction/F/M/Q | UNSAFE; DUPLICATED global/side provenance; verification i side refs mają słabszą walidację niż główne listy | Typed catalogs; wszystkie paths sprawdzane przed normalization | Nie |
| R: question output | `groundedInFindingIds`, `targetContradictionId` (parser także `targetContradictionRef`) | Finding/contradiction | UNSAFE; target dopuszcza też semanticKey świeżej contradiction | Typed existing/new refs; backend derive target projection | Nie |
| R: symbolic references | `components[].key`, `criticalMissing[].component` | Jeden z 6 komponentów | LOW RISK: zamknięty enum, nie canonical entity ID | Zachować istniejącą kontrolę zgodności | Nie |
| E oraz parsery P/D/R | `findingIds`, `messageIds`, `sideAFindingIds`, `sideBFindingIds`, `sideAMessageIds`, `sideBMessageIds`, `sideASources.findingIds/messageIds`, `sideBSources.findingIds/messageIds` | Kompatybilne nazwy evidence refs | UNSAFE, jeśli wpuszczone z permissive parserów; część aliasów odbudowuje backend jako DUPLICATED projekcję | Ujednolicić transport i odrzucać nieudokumentowane warianty na granicy | Nie |
| H / decisions | `decisions[].findingId`, `packageId`, `pendingDecisionPackageId`, `decisionSubmitPackageId` | Finding/proposal/package | SAFE względem LLM: request użytkownika i backend package hash | Zachować user decision guard | Nie |
| H / request / session | `replyToQuestionId`, `replyToGapId`, `effectiveReplyToGapId`, `activeQuestionId`, message `questionId` | Wybrane pytanie | SAFE ownership klient/backend; P ponownie kopiuje target w output (osobny UNSAFE wiersz) | Wyprowadzać redundantne refs z requestu | Nie |
| P/H/S / ledger | Event `.id`, `entityId`, `messageId`, event `findingId/packageId`, `assignedFindingId`, `assignedTensionId`, `assignedClusterId`, nowe question `.id` | Event/encje | SAFE: generowane po walidacji/apply; semantic seed i Type B opisane osobno | Zachować backend ownership i idempotencję | Nie |
| D/H/session | Cluster `.id`, `tensionIds`, `semanticClusterId`, `legacyContradictionId`, `resolvedExistingTensionId` | Cluster/tension/legacy projection | SAFE jako przypisane lub wyprowadzone backendowo; Type B może pochodzić z LLM relation/key | Typed relation upstream; nie żądać redundantnej projekcji od LLM | Nie |
| conversationGuide / UI | `sourceFindingId` | Finding w widoku mapy | SAFE: kopiowane bezpośrednio z finding.id przez frontend | Zachować | Nie |
| session/H/action-plan seed | `actionPlanSeed.sourceTensionIds`, facilitation `awaitingUserTurnId` | Tension/turn | SAFE względem LLM w obecnym flow; seed ma `not_started`, parser klienta resetuje go, handler przenosi snapshot | Przy przyszłym uruchomieniu planowania wymagać katalogu; obecnie brak LLM seed refs | Nie |
| diagnostics / usage | Trace/request/providerCall IDs, event refs, `turnId`, `rootUserMessageId`, provider request IDs | Telemetria/request/event | SAFE: backend/klient/provider; nie output semantyczny modelu | Zachować | Nie |
| Wszystkie sprawdzone schemas | `sourceRef`, `targetQuestionId`, top-level `entityId`, `packageId`, dowolne event refs w output LLM | Potencjalne encje | SAFE w obecnym strict output: takich pól nie ma; znalezione entity/package/event pola są po stronie request/ledger | Nie dodawać takich pól bez typed catalog | Nie |

`tensionId/tensionIds` nie występują jako dodatkowy nieopisany output LLM: rzeczywiste mutation refs mają nazwy target/related/duplicate, a `tensionIds` jest listą członków clusteru budowaną backendowo. `sourceFindingId` w liczbie pojedynczej występuje w widoku mapy; correction flow używa output `findingId`, a `targetFindingId` jest jego backendową projekcją. Nie znaleziono aktywnego LLM action-plan generatora w Engine 2.

### Konkretny przepływ `analyze_message`

1. H buduje planner input zawierający `session.findings`, conversation, questions, contradictions, `lastUserMessageId` i `replyToQuestionId`.
2. P schema dla `revise`/`withdraw` żąda `findingId` istniejącego findingu; prompt każe zwrócić korektę wcześniejszego findingu.
3. `canonicalFindingChanges` normalizuje string, `validateEngine2TurnDelta` robi `findingById.has(change.findingId)` i odrzuca rejected target.
4. `applyEngine2TurnDelta` robi exact `find`, tworzy pending correction proposal z nowym backend ID i `targetFindingId: target.id`; confirmed finding jest chroniony do decyzji.
5. H `applyEngine2Decisions` przy confirm/edit znajduje encję po zapisanym `targetFindingId` i stosuje revise/withdraw.

Type A blokuje turę i może uruchomić structural repair. Type B przechodzi membership: propozycja może dotyczyć niewłaściwego istniejącego findingu. Decyzja użytkownika ogranicza automatyczny skutek, ale nie dowodzi poprawnego celu. Zalecenie: następne P1 dla P z katalogiem F, rozdzieleniem nowych proposal refs oraz backendowym wyprowadzeniem bieżącego message ID i jawnego reply question ID.

### Normalization i repair/retry

- P: `canonicalizeEngine2TurnDelta` mapuje semanticKey nowych findings na clientRef, normalizuje reference stringi i zeruje create contradiction ID. Jedno structural-repair LLM dostaje błędy i poprzedni invalid output. Ten sam UNSAFE kontrakt obowiązuje także przy repair.
- D: normalizacja dopuszcza kompatybilne nazwy pól. `repairEngine2ContradictionDetectionOutput` usuwa nieznane finding/message refs, może użyć najnowszej wiadomości i odzyskać findings przez source messages. To istniejący mechanizm mogący zmienić semantykę evidence, nie alias resolver; pozostawiony do osobnej decyzji. Retry dotyczy m.in. uciętego output.
- E: gdy brak side evidence, legacy split może przypisać pierwsze dwa source findings do stron A/B; source messages może wyprowadzić z findings. Listy per-side nie są we wszystkich callerach walidowane tak rygorystycznie jak globalne listy. Oznacza to dodatkowe ryzyko A/B, nie tylko duplikację stringów.
- Q: normalizacja refs, per-candidate selection, diversity, retry przy truncation; warunek sprawdzania `targetContradictionId` zależy od niepustego zbioru active refs. Przy pustym zbiorze nieznany target może uniknąć tego konkretnego guard.
- C: expansion łączy support ze stron, wyprowadza messages, mapper szuka po candidateId/semanticKey/canonical ID; współistnienie trzech target fields wymaga późniejszego uproszczenia. Istniejące naprawianie wording pytań o unclear tension nie zostało zmienione.
- R: repair LLM ponawia cały kontrakt evidence IDs; terminal contradiction refs uwzględniają również semanticKey, co może wpłynąć na ocenę blockers. Progi readiness pozostają nietknięte.
- S po P0: jedna próba modelu, brak repair IDs, brak fuzzy matching, brak nowego fallbacku. Alias validation/resolution i candidate isolation przed canonical normalization/apply.
- Router i klient OpenAI przenoszą structured output oraz diagnostykę provider requestów; nie są resolverem domenowych entity refs.

## 5. Remaining Type-B semantic risks

Alias usuwa potrzebę reprodukowania canonical stringu, ale `F1` zamiast poprawnego `F2` nadal może być semantycznie błędnym wyborem istniejącej encji. Obecne safeguards sprawdzają shape, typ, istnienie, confirmed status, subset oraz część relacji, nie entailment dowodu.

Pozostałe przypadki i możliwe późniejsze zabezpieczenia:

- **Korekta niewłaściwego findingu:** pokazywanie targetu i zmiany obok siebie przy istniejącej decyzji użytkownika; osobny test/eval semantycznego celu korekty. Bez automatycznego wyszukiwania podobnego ID.
- **Grounding pytania vs subject:** zachować subset, parę i stronę; eval z celowo prawidłowym aliasem niepasującego findingu. Nie da się wyprowadzić subject z szerszego grounding bez dodatkowego kontraktu.
- **Create/refine/existing tension:** prawidłowe refs mogą wskazywać niewłaściwą parę, odwrotny kierunek albo inny tension. Existing core-pair guards i lifecycle separation zostają; później można oceniać uzasadnienie względem wybranej pary i provenance.
- **Evidence:** prawidłowa wiadomość/finding/pytanie mogą nie potwierdzać twierdzenia. Późniejszy evidence-entailment check lub jawny zestaw dopuszczalnych źródeł wynikający z aktualnego reply targetu, bez zgadywania na podstawie podobieństwa ID.
- **Redundantne message/question IDs:** w P bieżący message i jawny reply target można wyprowadzić backendowo. W C global support często można wyprowadzić ze stron; w E source messages można wyprowadzać dopiero po rozstrzygnięciu, czy reprezentują źródło findingu, czy osobny dowód relacji.
- **Duplicate/cluster oraz semanticKey:** istniejący poprawny target/semanticKey może skleić niewłaściwe encje. Później jedno tagged relation ref, odrębne namespaces i jawne guards zgodności relacji; nie zachowywać semanticKey jako alternatywnego canonical ID.
- **Readiness:** istniejący confirmed finding może nie pokrywać wskazanego komponentu; analiza dowodu jest osobnym safeguard, bez zmiany progów readiness.

Żadnego heurystycznego rozwiązania Type B nie dodano w P0.

## 6. Tests

Nowe regresje w [engine2ReferenceCatalog.test.ts](../tests/unit/engine2ReferenceCatalog.test.ts):

- F1/F2 → konkretne canonical IDs; szerszy grounding nie zmienia subject.
- Brak canonical IDs w strukturalnych danych wysyłanych do modelu; response schema przyjmuje aliasy i odrzuca canonical strings.
- Unknown F999, whitespace, inna wielkość liter, niepoprawny typ Q1, historyczny obcięty ID oraz pełny canonical ID zamiast aliasu.
- A/C zachowane po błędzie B, dokładny indeks/type/path/reject reason i brak dangling reference.
- Poprawne, ale niespójne aliasy w subject/grounding; candidate-level structural failure przed normalization.
- Finding-pair, tension side i deterministic backend target projection.
- F/T/M/Q resolution dla niezależnej zmiany lifecycle obok odrzuconego candidate’a; niepoprawny lifecycle reference blokuje delta.
- Błędny envelope; pierwotna liczba pytań; cross-candidate uniqueness; zero tensions bez panelu.
- Istniejący session.v6 odczytany przez `safeParseState`, zachowanie canonical identity, nowy katalog na nowe wywołanie i deterministyczna numeracja.
- Ukryte A/C zachowują status hidden po server/browser rehydration; odświeżenie strony nie publikuje niepełnego panelu.
- Diagnostic runner dekoduje aliasy według request schema; historyczne canonical fixtures nadal działają.

[engine2PublicFlow.test.ts](../tests/unit/engine2PublicFlow.test.ts) obejmuje dodatkowo A/B/C → zapis A/C jako hidden → retry → trzy pytania z zachowaniem wcześniejszych IDs. Obejmuje też invalid candidate bez pytania przy kompletnym panelu oraz zachowanie tensions przy kolizji ledgeru. Istniejące testy potwierdzają default canonical path i legacy wyłącznie przez explicit rollback flag.

Istniejące domain fixtures nadal zawierają canonical IDs; [engine2AliasTransport.mjs](../tests/fixtures/engine2AliasTransport.mjs) koduje wyłącznie provider mocks. Testy backend schema/validator zachowują ścisły canonical kontrakt. Nie osłabiono guards semantycznych w celu przepuszczenia testów.

Zmodyfikowane testy istniejącego kontraktu: `engine2StateAnalyzer.test.ts`, `engine2CanonicalFindingPair.test.ts`, `engine2CanonicalQuestionFirst.test.ts`, `engine2CanonicalAb.test.ts`, `engine2PublicFlow.test.ts`. Nowe pliki: `engine2ReferenceCatalog.test.ts` i fixture helper `engine2AliasTransport.mjs`.

Wynik `npx vitest run tests/unit/engine2*.test.ts tests/unit/llmRouter.test.ts`: **357/357 PASS, 22 pliki**. Obejmuje 20 testów nowego transportu i komplet regresji Engine 2, w tym cut-over/rollback, findings, questions, tensions, contradictions, readiness, session i diagnostics.

`npm run build` (`tsc -b && vite build`): PASS. Build zgłasza brak build-time `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` (auth wyłączony w tym lokalnym buildzie) i ostrzeżenie o rozmiarze bundla. Nie wykonywano live smoke testów OpenAI ani testów logowania. Kontrola składni zmienionych plików JS/MJS i `git diff --check`: PASS.

## 7. Scope confirmation

Nie zmieniono tension/readiness thresholds, strong/plausible definitions, strategii eksploracji, semantic diversity, liczby pytań jako decyzji produktowej, modeli AI, UX/copy ani action-plan logic. Zmiany promptu dotyczą tylko reprezentacji references. Default pozostaje `canonical_state_analyzer`, a legacy wymaga dotychczasowego explicit rollback flag. Zachowano session.v6 i backendowe canonical IDs.

Zmiana zachowania błędu jest intencjonalnym P0: poprawny częściowy delta może być zapisany mimo niekompletnego panelu, a istniejący retry pozostaje wymagany do jego pokazania. Inne miejsca UNSAFE opisane wyżej nie zostały refaktorowane.
