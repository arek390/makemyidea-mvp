# MakeMyProblem LPM — Semantic Decision Contract

Status: **Etap A, rewizja projektu po review Astry — do zatwierdzenia przed implementacją etapu B.** Data: 2026-10-10. Zakres: izolowany `problem-lpm-v1`. Aktualizowano wyłącznie ten dokument; kod, testy i konfiguracja nie są zmieniane. Review pozostaje osobnym, niezmienionym dokumentem historycznym.

## 1. Decyzje nadrzędne i stan weryfikacji

LLM Strategy Controller zwraca `understanding`, `decision` i zamknięty wariant `response`. Deterministyczny compiler zamienia je na istniejące Typed Operations. Command Gateway, Integrity i obecny reducer pozostają jedyną drogą zapisu. LPM pozostaje jedynym stanem semantycznym; nie wprowadzamy drugich zbiorów facts, kierunków ani inputs.

LLM wybiera cel, interpretacje, hipotezy, relacje, przebieg wątków, nowość pytań, strategię, planItems, znaczenie kierunków, odrębność i wystarczalność. Backend nadaje identyfikatory, rozwiązuje referencje i zależności, sprawdza literalne źródła i uprawnienia, wykonuje walidację, wersjonowanie, transakcję, idempotencję i recovery. Nie zmienia strategii ani treści, nie rankuje pytań i nie dopisuje brakujących propozycji.

**Przyjęta decyzja v1: jeden logiczny SemanticDecision = jedna atomowa aktualizacja LPM.** Nie implementujemy teraz partial commit nowych decyzji. Append oryginalnej wypowiedzi jest wcześniejszą, osobną komendą. Odrzucenie analizy nie usuwa źródła ani już przyjętych danych. Historyczny mechanizm częściowych Typed Operations pozostaje dla dawnych rootSteps.

To świadome odstępstwo od partial preservation opisanego w D06/M09/M21 wcześniejszego planu. Koszt dla poprawnych, nieprzyjętych operacji jest mierzoną cechą v1 (§9), a nie dowodem jakości facylitacji. Przyjęta atomowość nie oznacza, że samo `group` zapewnia kompletne końcowe sprawdzenie integralności.

### Materiały i konkretne zależności

Przeczytano w całości projekt sprzed niniejszej rewizji i [review Astry](engine2-lpm-semantic-contract-review.md). Weryfikacja zależności korzysta z [architektury](engine2-target-architecture.md), [migracji](engine2-migration-plan.md), [vertical slice](engine2-lpm-vertical-slice.md) i [Controllera](engine2-lpm-controller.md). Dokument Controllera opisuje starszy kontrakt; aktualny kod używa `lpm-controller-3`/`lpm-strategy-3`.

Sprawdzone miejsca w `src/lib/server/problem-lpm/`:

| Funkcja / moduł | Stan obecny i wymagana konsekwencja |
|---|---|
| `controllerEvidence.resolveQuotedEvidence`, `integrity.validateEvidence` | Jednoznaczny dosłowny cytat i ścisły zakres UTF-16; potrzebne source-only oraz jawne zachowanie istniejącego Evidence |
| `reduceBatch`, materializacja i review (obecnie linie 193–196) | Hash całego data resetuje review także przy zmianie statusu claim; konieczna jawna reguła zachowania user review opisana w §3 |
| `reduceBatch`, zależności i grupy (131–198) | Relacje są porządkowane między grupami; brak gwarancji kolejności i końcowej kontroli wewnątrz jednej grupy — §4 |
| `integrity.currentEvidence`, `eligibleBasis`, `validatePlanItem`, `validatePlanAssessment` | Reguły literalnych zakresów, aktualności i PLAN pozostają wspólne dla admission i diagnostyki |
| `validateData(strategy)`, `Gateway.execute(prepare_plan)` | Każde PLAN wymaga pełnego assessment; assessment musi być aktualne przy kliknięciu użytkownika |
| `buildControllerContext`, `projectLpmDev` | Historia interactions nie obejmuje dotychczas rezultatów bez interaction; wspólna projekcja §6 |
| `OpenAIControllerProvider.prepare` | Wstawia importowaną statyczną schema; version dispatch musi obejmować rzeczywiste `response_format` |
| `controllerCommit`, `buildControllerCorrection`, `repairOperationIds` | Zachować reserve/budżet/rootStep, zastąpić dla nowych decyzji ręczną naprawę opIds korektą semantic; rozliczyć nieprzyjęte slots i blockery |
| `SqliteLpmRepository.execute`, `applyCommitted` | CAS, cache commandId/hash, atomowy event/snapshot/receipt i replay pozostają podstawą trwałości |
| `buildLpmSessionReport`, `reportSanitizer`, DEV HTTP/report | Rozszerzyć odczytowe eksporty i redakcję; nie eksportować requestów, nagłówków i sekretów |

W tym etapie projektowym nie wykonano nowych regresji, browser E2E ani płatnego API. Wynik 56 testów i kontrprzykłady offline są wynikami wcześniejszego review, nie potwierdzeniem implementacji niniejszej rewizji.

### Trzy historyczne sesje V-Clampy

| Sesja | Obserwacja, którą zachowujemy w regresjach |
|---|---|
| `lpm_962c3942-19ea-4b0d-9b8e-3083770b7d27` | Expectation wskazywała strategy zamiast interaction; focus wskazywał goal, również po zmianie id na local. Brak rzeczywistego kierunku/interakcji. |
| `lpm_67dc7e88-7745-49b0-bb0d-cc8659d2ca91` | Cytat 808 UTF-16 z end 494; dependsOn zawierał lokalne g1 zamiast opId; brak n1. Correction dodała tylko notice, bez niezastosowanej strategii i grupy. |
| `lpm_be5ef7fa-e294-4fae-bf1a-037e8db5acfb` | Cytaty zawierały dopisane wielokropki; goal odrzucony, dependents blocked. Correction zwróciła tylko pytanie, bez strategii; dodatkowo pytanie nie miało wymaganego thread. |

API success nie oznacza zapisu ani wartościowej facylitacji. Pierwsze dwie próby nie zawierały planItems; compiler nie może stworzyć ich z zapowiedzi „mogę zaproponować”. Ręcznie poprawione odpowiedzi oznaczamy jako rekonstrukcje, osobno od niezmienionego raw replay i archiwalnych receipts.

## 2. Poprawiony strict Semantic Decision Contract

Server-owned wersja nowego, jeszcze niewdrożonego kontraktu: `lpm-semantic-decision-1`; niniejsza rewizja jest jego projektem przed pierwszym wdrożeniem. Dokładnie trzy pola korzenia, statyczne definicje i zamknięte warianty z `additionalProperties:false`. Wariant wybierany jest po zadeklarowanych polach, nie po interpretacji tekstu. Nie generujemy dynamicznych enumów wszystkich IDs.

```ts
SemanticDecision = {
  understanding: {
    goal: RecordChange<GoalContent> | null,
    claims: RecordChange<ClaimContent>[],
    threads: RecordChange<ThreadContent>[],
    relations: RecordChange<RelationContent>[],
    planItems: RecordChange<PlanItemContent>[]
  },
  decision: {
    strategy: 'ASK' | 'DEEPEN' | 'PROPOSE' | 'CONFIRM' | 'PLAN',
    focus: SemanticRef<'thread'>[],
    reason: string,
    expectedProgress: string,
    observedProgress: string,
    unresolvedNeeds: string[],
    assessment: SemanticAssessment | null
  },
  response: Response
}
RecordChange<T> = { subject: { new: string } | { id: string }, content: T }
SemanticRef<K> = { kind: K, new: string } | { kind: K, id: string }
SourceEvidence = { sourceId: string, quote: string | null }
EvidenceField = SourceEvidence[] | { retain: true }

QuestionItem = {
  name: string,
  text: string,
  thread: SemanticRef<'thread'>,
  tests: SemanticRef<'claim'>[],
  intent: string,
  expectedInformationGain: string,
  noveltyReason: string,
  previousInteractions: ExistingRef<'interaction'>[],
  confirmation: {
    planItem: SemanticRef<'planItem'>, anchor1: string, anchor10: string
  } | null
}
Response =
  | { type: 'questions', questions: QuestionItem[] }
  | { type: 'directions', planItems: SemanticRef<'planItem'>[], questions: QuestionItem[] }
  | { type: 'confirmation', planItems: SemanticRef<'planItem'>[], questions: QuestionItem[] }
  | { type: 'await_user', action: AwaitAction }
AwaitAction =
  | { type: 'answer_existing', interactions: ExistingRef<'interaction'>[] }
  | { type: 'review_interpretations', targets: SemanticRef<'goal' | 'claim'>[] }
  | { type: 'confirm_existing_direction', planItems: ExistingRef<'planItem'>[] }
  | { type: 'prepare_plan' }
```

To zapis statycznych typów projektowych, nie kod do wykonania. `ExistingRef` dopuszcza tylko `{kind,id}`. Nowy rekord dopuszcza w polach evidence wyłącznie listy; `retain` jest osobnym, zamkniętym wariantem aktualizacji istniejącego rekordu. Wszystkie pola właściwe dla wybranego wariantu są required; `null` dopuszczamy tylko tam, gdzie ma ustalone znaczenie. Nie ma wspólnego response z obowiązkowymi pustymi planItems/items/nextAction. Nie ma swobodnego `nextAction.reason`, `provide_information`, notice ani osobnego expectation od modelu.

### Referencje i zakres delty

- Puste listy understanding i goal:null oznaczają brak zmiany, nie usunięcie kolekcji. Zmieniany rekord ma pełne domenowe content; jedynym szczególnym sposobem zachowania pola jest EvidenceField.retain. Bez JSON Patch i bez całej matrycy w odpowiedzi.
- `{subject:{new:"pomiar"}}` tworzy semantyczny symbol; `{kind:"thread",new:"pomiar"}` musi wskazywać dokładnie tę deklarację właściwego rodzaju. Unikalność `(kind,new)`; QuestionItem.name ma odrębną przestrzeń. Nazwy do 128 znaków traktujemy dosłownie, bez normalizacji. Compiler nadaje im własne bezpieczne techniczne local — nie kopiuje dowolnej nazwy do ASCII identifier.
- `{subject:{id:"..."}}` oznacza istniejący rekord z kontekstu; unknown ID nigdy nie jest create. Goal jest singletonem: new przy pustym goal albo update jego rzeczywistego ID. Strategy jest singletonem wyprowadzanym z decision; model nie nadaje jej ID.
- Model nie zwraca opId, local, dependsOn, group, rootStepId, revision, eventSequence, końcowych IDs nowych rekordów ani offsetów. Zachowuje jedynie istniejące IDs i nazwy potrzebne do rzeczywistych powiązań.
- Nazwa pytania i symbol rekordu są powiązane z trwałym slotem na rootStep; nie zależą od indeksu tablicy ani treści pytania. Korekta nazwy rozwiązuje się jawnie do tego samego slotu na podstawie błędnej ścieżki i poprzednich bindings; bez zgadywania podobieństwa. Niejednoznaczna zmiana nazwy wymaga doprecyzowania.

### Pola domenowe pozostające w content

| Typ | Pełne pola, z EvidenceField w odpowiednich miejscach |
|---|---|
| Goal | statement, successCriterion, evidence |
| Claim | kind, statement, evidence, status; dotychczasowe statusy zależne od kind |
| Thread | focus jako tekst, status, linked, outcome, evidence, reopenReason, triggerEvidence |
| Relation | kind, endpoints tylko claims, evidence, reason, status, resolutionEvidence |
| PlanItem | target, basis tylko claims/relations, threads, status, importance, distinctnessReason, mergedInto |
| Importance | Zamknięte dotychczasowe explicit_user/anchored_answer/contradiction; w dwóch pierwszych wariantach evidence jako EvidenceField |
| Assessment | route, sufficient, reason, distinctnessReason, selected, complexity, dispositions — dotychczasowe wymagania |

Limity pozostają: ≤64 wynikowe operacje razem ze strategy i pytaniami, ≤256 elementów list, ≤16 000 UTF-16 w polu tekstowym, pakiet kontekstu ≤64 000 bajtów. Source-only po rozwinięciu podlega limitom kanonicznego Evidence. Przekroczenie wymaga jawnego dokładnego fragmentu, nie automatycznego przycięcia. Maksymalnie trzy nowe pytania na rootStep, także przez correction/manual resume.

## 3. B1 — zachowanie historycznych dowodów i decyzji użytkownika

### Dokładne znaczenie retain

Przykład dla aktualizacji claim:

```json
{
  "subject": {"id": "istniejacy_claim"},
  "content": {
    "kind": "hypothesis",
    "statement": "Istniejąca treść",
    "evidence": {"retain": true},
    "status": "supported"
  }
}
```

Marker dotyczy wyłącznie tego samego pola tego samego target ID. Server-owned bindings zamrażają `{targetId,targetRevision,fieldPath,evidenceHash}` w kontekście/rezerwowanej próbie. Revision pochodzi z dokładnego snapshotu requestu, nie z odpowiedzi LLM. Compiler kopiuje canonical listę `{sourceId,start,end,quote}` znak w znak z tej wersji i ponownie sprawdza ją przez `validateEvidence`. Nie wyszukuje quote w źródle i nie rozszerza zakresu. Snapshot/CAS lub target revision konflikt → błąd, bez rebase do późniejszej wersji.

Zapis reducer update: marker znika przed admission; `changes.evidence` zawiera dokładną zachowaną listę albo pole evidence jest pominięte w Partial changes, jeżeli identyczność udowodniono. W obu formach końcowe dane i hash evidence muszą być te same. To kontrolowany mapping konkretnego pola, nie dowolny patch.

| Pole | Retain podczas update | Ograniczenie |
|---|---|---|
| goal.evidence, claim.evidence | Tak | Ten sam target ID/revision; zmiana statement/evidence nadal wymaga review |
| relation.evidence | Tak | Zachować całą listę i kolejność. Nie zmieniać kind/endpoints ani zakresów; jawna nowa relacja przy innych podstawach |
| relation.resolutionEvidence | Tak | Przy przejściu do resolved istniejąca lista musi spełniać obecne warunki; pusta zachowana lista nie zastępuje nowych dowodów rozstrzygnięcia |
| thread.evidence, thread.triggerEvidence | Tak | Reopen nadal wymaga reason i poprawnych triggerów; retain nie dowodzi nowości informacji |
| planItem.importance.evidence | Tak | To samo pole istniejącego importance; brak tego pola/importance:null → `RETAIN_FIELD_MISSING`. Nowy tryb i decyzja importance nadal przechodzą pełną walidację |

Retain na create, nieznanym ID, innym polu lub brakującym dawnym polu jest błędem. Pusta istniejąca lista może być zachowana, ale nie omija minimum evidence wymaganej przez stan docelowy. Zachowany dawny dowód może być historyczny/disputed — nie staje się przez retain eligible podstawą promocji.

### Zachowanie accepted/rejected review

Samo retain nie wystarcza: obecny `reduceBatch` resetuje review przy każdej zmianie hash(data), także przy zmianie samego statusu claim. Etap B obejmuje jawne zawężenie reguły, bez pozwalania modelowi ustawiać review:

- claim: zmiana `statement` lub kanonicznego `evidence` wymaga pending; zmiana samego epistemic/status zachowuje poprzednie review, również accepted/rejected;
- claim.kind pozostaje niezmienne zgodnie z `IMMUTABLE_CLAIM_KIND`; zachowanie review nie pozwala zmienić rodzaju interpretacji;
- goal: zmiana statement, successCriterion lub evidence wymaga pending;
- create goal/claim nadal pending; user accept/edit/reject nadal tylko przez istniejące Gateway commands;
- relations i threads nie mają review — zmiana reason/status nie zmienia review powiązanych claims; aktualność dowodów sprawdza osobno Integrity;
- withdraw/reject status claim nadal wyklucza eligible basis, mimo zachowanego user review. Zachowanie review nie jest ponowną akceptacją treści ani uprawnieniem do potwierdzenia planItem.

To wymagana, konkretna zmiana `reducer.ts` w etapie B. Wcześniejsza deklaracja „reducer bez żadnych zmian” zostaje zastąpiona wskazanym zakresem reguły review i końcowej walidacji (§4). Nie powstaje drugi reducer.

### Nowe dowody i source-only

`{sourceId,quote:null}` materializuje dokładny pełny oryginał `[0,content.length)`. String quote musi być niepustym, dosłownym, jednoznacznym ciągłym fragmentem. Zero dopasowań → QUOTE_NOT_FOUND, wiele/nakładające → AMBIGUOUS_QUOTE. Bez trim, Unicode normalization, zmian CRLF/whitespace, fuzzy i interpretacji wielokropka. Model może sam wybrać inne poprawne źródło/fragment; backend nie wybiera go za model.

`currentEvidence` działa na nakładaniu zakresów. Source-only może więc obejmować kilka ustaleń z jednej wypowiedzi; replacement jednego fragmentu nakłada się na taki szeroki dowód i wyklucza go jako aktualną podstawę. Nie wolno twierdzić, że backend automatycznie uratuje niezwiązany fragment szerokiego dowodu. Przy niezależnych claims LLM powinien od początku wybierać odpowiednie dokładne fragmenty, a przy correction jawnie przepisać podstawę właściwego claim do nienaruszonego fragmentu lub nowego źródła, z wymaganym review. Retain nie zawęża zakresu. Prompt opisuje tę konsekwencję; Integrity nie zmienia znaczenia overlaps ani nie ocenia podobieństwa.

## 4. B2 — graf aktualności i kontrola końcowego stanu

Zależności techniczne obejmują więcej niż bezpośrednie Ref. Compiler wyprowadza wspólny graf `mustApplyBefore` z complete przed/po obrazów aktualizowanych rekordów, deklaracji nowych obiektów, canonical ranges i istniejących relacji/blockerów.

1. Creates/updates wymaganych targets poprzedzają ich konsumentów. Uwzględniamy referencje zachowane z wcześniejszej wersji, nie tylko nowe pola. Nie wolno korzystać ze starego targetu, gdy jego update z tej decyzji jest odrzucony.
2. Zmiany claim status/evidence, relation kind/status/evidence/resolution oraz importance wchodzą do grafu wpływu aktualności. Reguły wpływu są dokładnie tymi używanymi w `currentEvidence`, `eligibleBasis`, importance i `validatePlanItem`; nierozpoznany zakres nie oznacza braku wpływu.
3. Replacement/data_conflict wpływające na używane ranges poprzedzają walidację zależnego importance/confirmed. Naprawa relation blockera poprzedza promocję, która go odczytuje. Dla contradiction uwzględniamy endpoints i eligible basis. Zamknięcie/wycofanie relacji jest również zmianą odczytywaną przez zależne oceny.
4. PLAN zależy od całego zmienianego zbioru używanego do oceny i coverage, nie tylko selected. Merge i zmiany wątków poprzedzają assessment, jeśli są odczytywane przez jego dispositions.
5. Stały topological sort; przy remisie techniczny klucz. Porządek wyświetlenia pytań/kierunków pochodzi osobno z response. Techniczny remis nie może wpływać na powodzenie walidacji. Cykl → jawna correction; bez usuwania krawędzi i interpretowania tekstu.

### Obowiązkowy final integrity guard

Krawędzie nie są jedyną ochroną. W obecnym `reduceBatch` group candidate jest budowany na kopii. Etap B dodaje dla nowego server-owned profilu admission końcową kontrolę **przed** przeniesieniem groupChanges do przyjętego stanu:

- struktura, referencje i legalne przejścia wszystkich nowych/zmienionych rekordów, względem original preimages;
- ponowna walidacja wszystkich nowych/zmienionych confirmed planItems na finalnym candidate;
- walidacja istniejących confirmed, których wcześniej aktualna basis/importance została dotknięta zmianą tej decyzji: nie można pozostawić nowo unieważnionego bieżącego confirmed input. Model musi jawnie zmienić jego podstawę albo status. Compiler nie robi automatycznego downgrade;
- aktualne assessment PLAN i kompletność dispositions, brak nowych nierozstrzygniętych blockerów w używanych podstawach;
- właściwy wynik response i wszystkie jego targety w tym samym candidate.

Używamy tych samych `validateData`, `validatePlanItem`, `validatePlanAssessment`, `currentEvidence`, `eligibleBasis`, reference i evidence helpers; dodatkowy helper Integrity jedynie wyznacza dotknięte rekordy i wywołuje te reguły. Nie tworzymy uproszczonej kopii warunków. Dowody/historyczne rekordy już nieeligible przed decyzją mogą pozostać jako historia; nie są przez to uznawane za current lub gotowe do PLAN. Ochrona nie usuwa dawnych oryginałów i nie pozwala nowej promocji na nieeligible podstawie.

Błąd final guard odrzuca całą grupę, bez LPM changes/delivery. Event zachowuje receipt, semanticPath i blocker; nie wolno zapisać delty, a dopiero potem oznaczyć run needs_recovery. Profil jest przypięty serwerowo do wersji wykonania; historyczne events odtwarzamy z postimages, bez rewalidacji nowym algorytmem.

**Test obowiązkowy T-B2:** replacement A→B + confirmed oparty na A, wszystkie permutacje i zmiany technicznych nazw. Wynik zawsze rejection bez nowego confirmed. Po jawnej zmianie podstawy/statusu wynik zawsze ten sam legalny post-state. Warianty data_conflict i istniejącego blockera. Przy alpha-renaming nowych symboli porównujemy wynik i graf po normalizacji IDs, nie oczekujemy identycznych IDs różnych nowych symboli.

## 5. B3/B5 — strategia i jedna ścieżka pytań

### Legalne rezultaty

| Response | Warunki | Widoczny rezultat i nextAction wyprowadzany mechanicznie |
|---|---|---|
| questions | 1–3 QuestionItems; thread obowiązkowy | Interactions w kolejności modelu; nextAction answer_interactions wskazuje ich IDs |
| directions | ≥1 planItem candidate/confirmed po admission; 0–3 pytań | Karty w kolejności planItems, opcjonalnie formalne pytania; brak wymogu pytania o samą propozycję |
| confirmation | Wskazane planItems i formalne confirmation questions albo jawna update importance na rzeczywistym user evidence | Pytania z kotwicami lub karty zapisanej decyzji; nie wymuszamy notice ani skali, gdy istnieje explicit_user |
| await_user.answer_existing | Niepusta lista istniejących question IDs; zero nowych pytań | Odwołanie do tych pytań i ich istniejącego zadania |
| await_user.review_interpretations | Rzeczywiste pending goal/claims | Karty review i istniejące accept/edit/reject controls |
| await_user.confirm_existing_direction | Istniejące kierunki do istniejącej akcji oceny/confirm_direction | Karty i istniejący control; nie tworzy nowego pytania, kotwic ani liczbowej odpowiedzi bez confirmation |
| await_user.prepare_plan | mode PLAN i kompletne aktualne assessment | Handoff/zgoda użytkownika; selected i route tylko z assessment, bez powtarzania zestawu w response |

PROPOSE jako dostarczona propozycja wymaga directions i rzeczywistych planItems. Może zostać wybrane po pierwszej wypowiedzi. PROPOSE + review_interpretations jest przygotowaniem i awaiting_review, nie ukończoną propozycją. Inne PROPOSE bez directions → konkretna correction brakującego kierunku albo zmiana strategii **przez LLM**. Bez semantic veto jakości planItem.

**PLAN jest legalne tylko przy spełnieniu obecnego `validatePlanAssessment`.** Jedyny jego wynik w nowym kontrakcie: await_user.prepare_plan. Brak pending review, sufficient:true, standard ≥3 confirmed albo simple 1–2 z complexity/simple judgment, eligible podstawy, distinctness i pełne dispositions. User prepare_plan nadal osobno wymaga aktualnej revision i simpleConsent dla simple. PLAN przed review/ważnością, null/false assessment lub niespełnioną bramką jest błędem; model wybiera inną strategię. Backend nie zmienia trybu. Nie narzucamy sekwencji ASK→DEEPEN→PROPOSE→CONFIRM→PLAN.

### Pytanie jako jedyny nowy request o odpowiedź

Każda nowa prośba o informacje lub ocenę w treści rozmowy musi być QuestionItem, również pytanie o znaczenie kierunku. Compiler mapuje je na istniejące `interaction.create`, `kind:question`; model nie podaje technicznego ID ani kind. Stabilny slot daje interaction ID, thread/intent/novelty pozostają treścią modelu, odpowiedzi dopisuje Gateway jako źródła z replyToInteractionId.

Status pytania jest odczytowy: open/answered oraz stan powiązanego thread, jak w istniejącej projekcji interactions. Nie dodajemy modelowego pola status do niezmiennego InteractionData ani drugiej tablicy pytań. Niepublikowany slot ma wyłącznie techniczny lifecycle §8. Wszystkie przyjęte nowe pytania wchodzą do limitu ≤3 na rootStep. Review controls/zgoda na plan są istniejącymi komendami użytkownika, nie nowymi pytaniami eksploracyjnymi.

Await_user odwołuje się do istniejących pytań lub formalnych workflow actions. Nie ma miejsca na swobodną nową prośbę: usunięto provide_information i nextAction.reason. Teksty etykiet controls są ustalone w UI; nie są pytaniami zastępczymi. Jeśli LLM potrzebuje nowej informacji, wybiera wariant z QuestionItem. Nie analizujemy question marks, słów ani jakości tekstu po stronie backendu. Reguła jest wymagana przez kontrakt i prompt; semantycznej zgodności modelu nie da się dowieść samym schema.

## 6. B4 — wspólna odczytowa historia przedstawionych rezultatów

Nowa czysta funkcja `projectAcceptedResults(session, events)` zasila **zarówno DEV UI, jak i Context Builder**, także w zwykłej następnej turze, nie tylko correction. To pochodna accepted attempts/events i historycznych wersji LPM; nie ma osobnego writera ani konkurencyjnej kolekcji semantycznej.

```ts
AcceptedResultView = {
  resultId: string, rootStepId: string, runId: string, attempt: number,
  presentationRevision: number, presentationEventSequence: number,
  type: 'questions' | 'directions' | 'confirmation' | 'review' | 'await_existing' | 'handoff',
  orderedItems: {
    kind: 'interaction' | 'planItem' | 'goal' | 'claim',
    id: string, entityRevision: number, entityEventSequence: number,
    // content odczytane z właściwego zdarzenia; nie z aktualnego targetu
    content: HistoricalContent
  }[],
  nextAction: DerivedAction,
  rendererVersion: string
}
```

Manifest w accepted attempt przechowuje wyłącznie porządek, exact ID/revision/event references, typ, admission i rendererVersion. Treść kart odczytywana jest z `event.changes` właściwej wersji lub odtworzenia stanu do presentationRevision. Question text pochodzi z niezmiennej interaction. UI nie podmienia dawnej karty na późniejszy target. DerivedAction używa wyłącznie wskazanych targets/assessment i deterministycznych istniejących controls, bez dopisywania treści pytania.

Prezentacja obejmuje wynik dopuszczony do pokazania, nie dowód, że człowiek go przeczytał. Utrata HTTP może opóźnić pokazanie; reload wyświetla ten sam trwały wynik raz. Retry nie dodaje nowego presentation event. Kryterium accepted result: pełny atomic admission oraz pozytywny final guard i response validation w tej samej transakcji. Nie wystarczy parsed response, receipt „częściowy” ani run.complete bez manifestu. Rejected/superseded attempts są tylko w diagnostyce, nigdy w accepted conversation history.

Context packet zawiera uporządkowaną historię przyjętych rezultatów niezbędną do bieżącej odpowiedzi, ich exact refs, latestSource i dotychczasową historię pytań. Również przy zerze nowych interactions. Wszystkie instrukcje/źródła nadal należą do tej sesji. Limit 64 000 bajtów pozostaje jawny; przy przekroczeniu CONTEXT_LIMIT, bez cichego wyrzucenia ostatniej prezentacji. Manifest pominiętych starszych rezultatów jest odczytowy; nie tworzymy nowego retrieval w tym etapie.

**T-B4:** directions B,A, bez interactions → reload → dowolna późniejsza zmiana aktualnego A → user „ten drugi jest ważny”. Context nadal wskazuje A jako drugi w historycznej prezentacji, z pierwotnym target/version; current matrix pozostaje oddzielnie dostępna. Interpretacji importance dokonuje LLM. Backend nie parsuje „drugi”.

## 7. Compiler, mapping i jedna transakcja

```mermaid
flowchart LR
  L[LLM: SemanticDecision] --> C[Deterministyczny compiler]
  C --> O[Istniejące Typed Operations i graf aktualności]
  O --> I[Integrity i istniejący reducer na kopii]
  I --> F[Final integrity guard]
  F --> G[Gateway: jeden atomowy commit]
  G --> D[SQLite: LPM, event, receipt i ledger]
  D --> P[Wspólna projekcja przyjętych rezultatów]
```

Compiler jest czystą funkcją semantic decision, snapshot/bindings i rootStep. Nie wykonuje sieci/SQL, nie tworzy semantycznej treści. Resolves refs, retain/evidence i expectedRevision, buduje backend opIds, graph/order i jedną group. ID pochodzi z session/rootStep/rodzaju/stabilnego slotu, nie tekstu ani pozycji listy. Reserve przed API i CAS finish nadal chronią użyty snapshot.

| Wejście | Mapping na obecny backend |
|---|---|
| Record subject.new / subject.id | create z local albo update rzeczywistego target z server-owned expectedRevision |
| Pełne content | Canonical data/Partial changes po literalnej materializacji; bez metadata/review od modelu |
| decision | Dokładnie jedna strategy create/update z mode oraz niezmienionymi polami semantycznymi |
| QuestionItem | interaction.create, kind:question, pozostałe obecne wymagane pola ze wskazanej treści |
| directions/confirmation | Manifest wskazanych kart; sama prezentacja existing ID nie tworzy sztucznego update |
| await_user | Manifest istniejących pytań/kart/workflow action; nie generuje notice ani pytania |

Backend nadal może używać wewnętrznych expectation interaction/matrix_result/matrix_only. Expectation dla nowych questions wskazuje wyłącznie ich opIds; dla zapisanych w kroku kart matrix_result; dla prezentacji istniejących kart/state-only matrix_only plus accepted manifest. Model nie otrzymuje ani nie powtarza expectation. Controller/ledger wylicza delivery i spójny step/receipt/run outcome ze rzeczywistego wyniku admission, nie tylko mode.

Pure reducer candidate i final guard są obliczane w obecnej synchronous repository callback albo przed callback z ponownym CAS sprawdzającym dokładny baseRevision/hash; bez SQL commit do dry-run. Faktyczny event zapisuje accepted changes tylko przy pełnym powodzeniu; przy błędzie wyłącznie diagnostykę i techniczny recovery/blockery. Nie wolno przenieść zmian do snapshotu, a potem „cofnąć” statusu bez cofnięcia changes. Wszystkie wymagane kontrole pozostają w autoryzowanej granicy Gateway.

Telemetry, manifest, completion i zmiany PLAN zapisujemy razem. Osobny późniejszy commit finalizacji postarzyłby assessment w `prepare_plan`, dlatego jest niedopuszczalny.

## 8. Atomowość, correction, lifecycle i version dispatch

### Jedna grupa i zachowana nieprzyjęta propozycja

Original SemanticDecision pozostaje w server-side attempt.result i śladzie kompilacji. Nieprzyjęte understanding nie jest aktywną LPM, ale jest dostępne correction i manual recovery z pełną historią błędów. UI pokazuje je wyłącznie jako nieprzyjęte elementy diagnostyczne. Brak aktywnego candidate po odrzuceniu całej decyzji jest jawnie raportowany.

Correction dostaje current LPM, dosłowne źródła, poprzednią pełną decyzję, wszystkie wykazane błędy/semanticPaths, poprzednie bindings i dopuszczalny zakres naprawy. LLM zwraca pełną semantic decyzję; compiler odtwarza kompletne operacje. Samo pytanie bez understanding i decision nie naprawia odrzuconej grupy.

Zakres naprawy obejmuje wszystkie nieprzyjęte powiązane elementy, brakujących producers i referencje. Poprawne understanding ma zostać zachowane, chyba że wykazano w nim błąd albo jego zależność. Wadliwy **opcjonalny, nieprzyjęty** response można zmienić/wycofać przez LLM i zastąpić legalnym rezultatem bez pytania. Compiler nie wybiera, które pytanie zostawić. Brak rzeczywistego PROPOSE pozwala LLM utworzyć uzasadnione planItems albo wybrać inną strategię; nie pozwala backendowi je dopisać.

Malformed JSON/global envelope bez wiarygodnej struktury → jawne pełne ponowne wygenerowanie odpowiedzi; nie tworzymy grafu z domysłów. Jedna automatyczna correction w cyklu, najwyżej dwie generacje łącznie i wspólny deadline 45 s z rezerwą na commit. Te same limity session calls/cost; nie ma dodatkowego API na kompilację lub diagnostykę. Po drugim błędzie albo braku czasu na correction: needs_recovery. Manual resume jest jawnie nowym ograniczonym cyklem, z tym samym rootStep i wspólnymi limitami sesji; retry tego samego commandId nie rozpoczyna cyklu.

### Lifecycle slots

| Przejście | Wymagany skutek trwały |
|---|---|
| reserved → applied | Pełny atomic admission; zapis entity/postimage/hash, delivery i question count. Nie publikuje pojedynczej operacji samodzielnie |
| reserved → rejected | Własny błąd lub odrzucenie grupy; zachowane raw, bindings, przyczyna i klasyfikacja §9; brak semantycznego zapisu |
| rejected → corrected → applied | Ten sam slot z nową, nieprzyjętą wcześniej treścią; compiler odbudowuje grupę; tylko wtedy nalicza delivery |
| rejected → superseded | Jawnie zastąpiony/wycofany nieprzyjęty response slot; usuwa ghost pending/requiredInteractions, ale nie usuwa opublikowanego pytania ani relation blockera |
| applied → retry | Idempotentny zwrot wcześniejszego wyniku; zmiana hash pod tym ID jest konfliktem |
| new source → superseded run | Nieprzyjęta propozycja historyczna zostaje w logu; relation blockers nadal trwałe, do poprawnej naprawy |

Dozwolony retire dotyczy nieprzyjętych slots response; nie jest usunięciem źródła/kandydata z LPM. Wycofanie powiązanego nieprzyjętego elementu understanding wymaga braku pozostałych konsumentów i jawnego powodu correction; nie wolno tak wyczyścić blockerów relacji. Relacja ma stabilny slot mimo korekty nazwy. Blocker usuwa przyjęta naprawa tej relacji przez istniejący mechanizm, nie jej pominięcie, rename lub zmiana strategy. Precompile błąd relacji zapisuje ten sam techniczny blocker; przy nieznanym zakresie scope ogólny. Naprawa w nowym kontekście nadal musi jawnie rozliczyć źródła.

Po nieudanej correction `pending` reprezentuje wyłącznie żywe nieprzyjęte slots. `requiredInteractions` nie zawiera wycofanego nieprzyjętego czwartego pytania; `deliveredInteractions`/questionCount nigdy nie są zmniejszane. Lifecycle i diagnostyka są zapisywane w event/ledger, nie w frontendzie.

### Version dispatch

Begin zapisuje server-owned contractVersion, promptVersion, compilerVersion i admission/diagnostic policyVersion **przed pierwszym reserve/API**. Resume dziedziczy rootStep versions. Provider.prepare otrzymuje właściwą schema oraz kontrakt jawnie; `response_format`, context, parser, compiler, correction i ledger używają tej samej wersji. Test inspectuje rzeczywiste request body, nie tylko scripted provider.

Historyczne rootSteps używają przypiętego dawnego kontraktu wewnątrz LPM; nowe rootSteps tylko nowego strict schema. Przy brakujących metadanych dopuszczamy wyłącznie deterministyczne ustalenie z zachowanego exact request/schema, porównanego do jawnej listy obsługiwanych wersji. Bez zgadywania z shape response i bez fallbacku między kontraktami. Brak jednoznacznej wersji → błąd migracji bez API. Replay historycznych events nie wywołuje compiler/walidatora. Nie konwertujemy nowej sesji do legacy Engine 2.

## 9. Diagnostyka skutków atomowości

### Jednostki pomiaru i brak podwójnego liczenia

Jednostka decyzji: `(sessionId,rootStepId)`, nie runId, request HTTP ani numer próby. Próby/cykle resume pozostają pod tym kluczem. Applied operation jest identyfikowana przez stabilny slot; już applied/already_applied nie jest collateral.

Metryki są **projekcją trwałych attempt/event facts**, nie mutowalnymi licznikami frontendowymi. Każda próba zapisuje baseRevision, input/compiled hash, graphVersion, validationVersion, pierwotną przyczynę, wykazane op errors, blokujące krawędzie, collateral proof refs, unknown reasons i wynik admission/correction. Accepted commit albo rejection zapisuje te facts atomowo z receipt. Retry cached command nie dodaje observation. Agregacja bierze ostatni snapshot właściwego attempt z eventów, nie sumuje kolejnych kopii run zawierających tę samą próbę.

| Metryka | Dokładna definicja |
|---|---|
| `atomicDecisionsRejected` | Distinct roots z co najmniej jednym odrzuceniem atomic admission z powodu wadliwego semantic pakietu; osobne pola `firstAttemptRejected` i `finalFailure`. Nie sumujemy tych faz jako nowych decyzji. Timeout/transport/auth przed oceną pakietu nie jest odrzuceniem elementu atomic decyzji |
| `atomicCollateralOperations` | Liczba distinct nieprzyjętych slots z **udowodnionym** niezależnym technicznym admission, zatrzymanych wyłącznie przez decision-wide atomic group. Rozbicie first-attempt, końcowe nieprzyjęte i recovered. Własny błąd/dependency_blocked/unknown nie zwiększają known count |
| `atomicCollateralPlanItems` | Podzbiór poprzedniej metryki według docelowego statusu materializowanego planItem: candidate i confirmed osobno. Pozostałe statusy w detalach, nie w tych dwóch licznikach. Jedno slot/status na observation; po correction nie sumujemy obu wersji jako dwa utracone planItems |
| `atomicRecoverySucceeded` | Distinct roots z wcześniejszym odrzuceniem pakietu i późniejszym accepted pełnym atomic commit po technicznej correction. Pole recoveryKind automatic/manual rozróżnia drogę. Nigdy dwa razy za retry/reload |
| `decisionOutcome` | Finalny outcome logical root wg mapowania poniżej; osobno run.status i deliveryType, żeby awaiting_review nie było utożsamiane z gotowym planem/propozycją |

`firstAttemptRejected` dotyczy pierwszej generacji całego rootStep, nie pierwszej generacji każdego resume. `finalFailure` to bieżący stan root, który pozostał bez accepted commit po zakończeniu ograniczonego cyklu; historyczny fakt takiego zakończenia pozostaje w attempt timeline. Po skutecznym manual recovery bieżący finalFailure przestaje być aktywny, a atomicRecoverySucceeded rośnie tylko raz. Pole `everFinalFailure` może być pokazane jako historyczny fakt, nie druga decyzja. Distinct roots liczone do atomicDecisionsRejected pozostają policzone po odzyskaniu, gdyż odrzucenie faktycznie nastąpiło.

Collateral w summary oznacza koszt **pierwszej odrzuconej próby** (odtwarzalny punkt odniesienia), z dodatkowymi polami `stillUncommitted` i `recovered` wg slotów. Szczegóły każdej kolejnej próby są dostępne oddzielnie, bez dodawania ich do tej samej metryki jako nowych operacji. Przy braku klasyfikacji pierwszej próby nie zastępujemy jej po cichu wynikiem późniejszej; coverage pozostaje jawne.

### Mapowanie outcome i stanów wykonania

| Outcome logicznej decyzji | Mapowanie istniejącego lifecycle |
|---|---|
| applied_first_attempt | Pełny accepted manifest w pierwszej generacji; run complete albo awaiting_review |
| applied_after_correction | Pełny accepted manifest w kolejnej generacji pod tym rootStep, po correction lub jawnym resume nieprzyjętej próby; run complete/awaiting_review |
| needs_recovery | Brak przyjęcia po błędzie/correction/timeout albo wygasłym reserve wymagającym jawnego resume; run needs_recovery lub wygasły running z needs_recovery w odczytowej projekcji |
| failed_without_commit | Nieprzyjęty root definitywnie superseded/nieaktywny bez drogi kontynuacji tej decyzji. Jeśli pozostaje relation blocker i jawne resume jest możliwe, outcome pozostaje needs_recovery |

W trakcie aktywnej generacji zachowujemy `running`, outcome:null; to nie wynik końcowy. Udane resume po timeout/transport bez wykazanego odrzucenia pakietu ma applied_after_correction, ale nie zwiększa atomicRecoverySucceeded ani atomicDecisionsRejected. Błąd auth przed begin nie tworzy logical root i nie jest sztucznie liczony. Nowa wiadomość może supersede nieprzyjętą decyzję; już accepted root zachowuje historię applied, nawet jeśli poprzedni run po resume ma status superseded. Sama flaga run superseded nie wystarcza do outcome — decyduje historia admission.

### Klasyfikacja operacji

Każda wiarygodnie rozpoznana nieprzyjęta operacja otrzymuje jedną kategorię:

- `own_error`: konkretny własny błąd literalnego pola, referencji, statusu, wersji albo limitu, wykazany przez rzeczywistą walidację; kod i semanticPath;
- `dependency_blocked`: wykazana zależność od own_error albo nierozwiązywalnego wymaganego producer; ścieżka krawędzi. Nie jest collateral;
- `atomic_collateral`: zamknięty technicznie zestaw prerequisites przechodzi identyczne reguły admission/final guard na kopii; nie zależy od błędnego elementu i nie wymaga usunięcia rzeczywistego blockera. Zatrzymuje go wyłącznie sztuczna group całej decyzji;
- `unknown`: własnej poprawności/niezależności nie udało się dowieść, brak pełnej struktury/grafu, nieznany wpływ pochodzenia lub ograniczenie pomiaru. Konkretny unknownReason.

Klasyfikacja własnego błędu ma pierwszeństwo nad collateral. Dependents udowodnionego own_error nie są liczone jako collateral nawet wtedy, gdy mogłyby odwołać się do dawnej wersji targetu. Przy błędzie unknown ancestor consumer jest unknown/dependency nieudowodniona, nigdy znane collateral. Status receipt `blocked` sam w sobie nie rozróżnia tych przypadków: obecny reducer tak oznacza też poprawne elementy whole group.

### Suchy pomiar przed rzeczywistym commitem

1. Actual atomic evaluation działa na niezmiennej kopii exact base snapshot z kompletnym grafem i wspólnymi bindings; obejmuje schema/refs/Evidence, obecne Integrity, admission i final guard. Sukces → knownCollateral:0; wykonanie commit bez partial. Przy błędzie zachowujemy pierwszą przyczynę, nie kończymy na ogólnym „INTEGRITY_REJECTED”.
2. Diagnostyka jest kontrfaktyczna **wyłącznie w technicznym sensie**. Dla rozpoznanych operations wyznacza prerequisites closure z tego samego pełnego grafu Ref/proweniencji/PLAN. Obejmuje wszystkie poprawne wymagane producers, nie ignoruje dependencies i nie używa starego stanu zamiast odrzuconego update. Niezależność oznacza niezależność od błędnych elementów, nie możliwość pominięcia koniecznych poprawnych producers.
3. Closure i każdą własną walidację uruchamiamy przez **ten sam czysty reducer/admission kernel i te same Integrity/final guard helpers** co właściwe przyjęcie. W kopii usuwamy wyłącznie synthetic decision-wide group; zachowujemy rzeczywiste wymagane grupy, edges, revision, już przyjęte relacje/step blockery, limity i IDs. Neutralne techniczne matrix_only dla samej próby mutation nie dowodzi delivery/facylitacji; response validation pozostaje osobno rzeczywistym błędem pakietu. Nie ma drugiego, uproszczonego walidatora.
4. Closure przecinające wykazany błąd nie służy jako dowód collateral. Dodatkowe bariery wpływu od błędnej relacji są brane z rzeczywistego grafu/quarantine; nie usuwamy relation blockera, aby wymusić pozytywny wynik. Brak zakresu błędnej relacji daje conservative unknown dla potencjalnie dotkniętych promocji. Błędy limitu pytań dotyczą właściwego pełnego zbioru pytań kroku — nie uruchamiamy pojedynczych pytań, by nazwać cztery poprawnymi po pominięciu limitu.
5. Pozytywny dowód zawiera operation/closure hashes, input revision, policyVersion i wynik tych samych reguł. Wynik dry-run jest odrzucany jako stan: żadnego `Repository.execute`, SQL/event, dopisania źródła, publikacji, zużycia questionCount ani kosztu API. Można zapisać tylko observation diagnostyczne we właściwym finish event.
6. Jeśli graf jest niepełny, envelope wadliwa lub decyzja niesparsowana, nie kompilujemy „ocalałych” części przez heurystykę. Znana lista nierozpatrzonych slots → unknown count; brak wiarygodnej liczby → unknownCount:null i coverage:unavailable. Nie pokazujemy null jako zero. Przy wyczerpaniu ograniczonego budżetu diagnostycznego pozostałe pozycje unknown, bez dodatkowej generacji i bez osłabienia właściwej walidacji.

Rzeczywisty commit nadal zapisuje **albo całą delta, albo zero delta**. Pozytywny suchy wynik pojedynczej operacji nie autoryzuje jej zapisu. Diagnostyka nie jest wskazówką backendu, że pytanie/kierunek jest dobre merytorycznie. Correction może otrzymać techniczne przyczyny, ale decyzję zmiany treści podejmuje LLM.

Refactoring potrzebny w `reducer.ts` może wydzielić istniejące czyste fazy do wspólnych helpers, aby actual i dry-run używały tej samej implementacji. Nie powstaje nowy writer ani alternatywny reducer. Test parity musi dowieść, że ta sama closure/base/policy daje identyczny technical result w dry i actual kernel. Pozytywnego wyniku uproszczonego `validateData` bez full dependencies/final guard nie uznajemy za collateral proof.

## 10. Diagnostyka UI i eksport

W DEV `/dev/engine2-lpm` summary pokazuje:

- atomicDecisionsRejected distinct roots, osobno first-attempt i finalFailure;
- first-attempt known collateral operations oraz unknown count/coverage;
- collateral planItems candidate/confirmed osobno;
- atomicRecoverySucceeded automatic/manual;
- outcome ostatniego logical root, oddzielnie run status i rodzaj dostarczonego rezultatu.

Szczegóły tury: pierwotny error/code/path, own_error, dependency_blocked z krawędzią, atomic_collateral z proof, unknownReason, proposed/accepted, pełna historia correction i końcowy outcome. Etykiety mówią „technicznie możliwe, nieprzyjęte”, nie „wartościowe kierunki”. Nieprzyjęta propozycja nie trafia do rozmowy jako wykonana facylitacja.

Jedna `projectAtomicDiagnostics` wyprowadza dane z ledger/event history i zasila widok, „Kopiuj sesję” i pełny JSON. Summary nie jest lokalnie inkrementowany. Replay/reload po cache retry daje te same wartości.

Eksport w etapie B:

1. istniejący markdown report zawiera summary, per-root attempts/klasyfikacje/unknown i accepted results;
2. nowy pełny **JSON diagnostyczny** obejmuje LPM, source/history, accepted results, bezpieczne semantic proposals, receipts i wszystkie opisane atomic facts/metryki; nie jest surowym dumpem pamięci procesu;
3. `devSessionReport` buduje wspólną serializowalną export projection. Markdown i JSON używają tej samej redakcji `reportSanitizer` i exact-value redaction aktywnych sekretów. Nie eksportują API keys, cookies, CSRF, credentials, headers, pełnych requestów/system prompts ani nieparsowalnych raw API responses. Dla malformed JSON wystarczą hash/rozmiar/kod i unknown — bez raw payloadu;
4. redakcja dotyczy tylko eksportu, nigdy oryginałów i zakresów Evidence w storage. Snapshot/event/receipt/export są ograniczone do tej samej matrixRevision, także przy równoległym commit;
5. dodać lokalny autoryzowany GET JSON export w istniejącym DEV API i przycisk pobrania. Zachować local-only, owner i existing CSRF zasady dla mutacji; żadnego endpointu produkcyjnego.

## 11. Konkretny zakres implementacji etapu B

Nazwy modułów bez prefiksu odnoszą się do `src/lib/server/problem-lpm/`. To lista planowanych zmian; nic z niej nie jest teraz implementowane.

| Plik | Zakres |
|---|---|
| Nowe `semanticDecision.ts`, `semanticCompiler.ts` | Strict domain types, mapping retain/refs, slots i provenance graph, pełny technical Batch |
| `controllerSchema.ts`, `controllerPrompt.ts` | Jeden nowy closed schema, warianty response, source/retain, legalny PLAN i wyłączna ścieżka nowych pytań; historyczne kontrakty przez explicit version registry |
| `controllerTypes.ts`, `model.ts` | Server-owned versions oraz optional technical attempt manifests/observations i lifecycle metadata. Bez nowych kolekcji/znaczeń LPM i bez pola status modelowego w InteractionData |
| `controller.ts`, `controllerProvider.ts` | Version przy begin, registry do rzeczywistego response_format/parsera, istniejące reserve/API/time budgets; bez nowej polityki modelu |
| `controllerEvidence.ts` | Whole source, exact quote, retain z zamrożonego target ID/revision/pola i ponowną ścisłą walidacją |
| `integrity.ts` | Wspólny helper dotkniętych postconditions wywołujący obecne validators; współdzielony literalny graf wpływu ranges. Bez zmiany standard/simple, skali ani semantic veto |
| `reducer.ts` | Zawężenie review do zmiany interpretowanej treści/dowodu, final guard przed zastosowaniem whole group, współdzielone czyste fazy actual/dry admission. Bez drugiego reducera/partial writer |
| `controllerCorrection.ts`, `controllerLedger.ts` | Full semantic correction, scope, slots/ghost pending/relation blockers, jedna auto correction, atomic outcome i observations/manifest w jednej transakcji |
| Nowe `acceptedResultsProjection.ts`, `atomicDiagnostics.ts` | Czyste wspólne odczytowe projekcje oraz bounded dry measurement używający tego samego kernel; bez drugiej semantycznej pamięci |
| `controllerContext.ts`, `devProjection.ts` | Accepted history z porządkiem/historycznymi wersjami, atomic summary/details, recovery proposal/history |
| `devSessionReport.ts`, `devHttp.ts` | Shared sanitized export projection, markdown i JSON, poprawne versions/events/diagnostics; wyłącznie istniejący DEV routing |
| `dev/lpm-ui/main.tsx`, `dev/lpm-ui/sessionReport.ts` | Render result cards/nextAction bez notice, atomic panel i bezpieczne pobieranie JSON; zachować save → Controller i idempotencję UI |
| `scripts/lpmRunner.ts` | Odczytowa prezentacja accepted results i atomic summary/details |
| Nowe testy `problemLpmSemanticCompiler`, `problemLpmSemanticLiveReplay`, `problemLpmAtomicDiagnostics`, `problemLpmAcceptedResults` | Contract, provenance/permutations, retain, history, metryki i replay |
| `tests/fixtures/problemLpmVClampLive.json`, obecne unit/integration/browser LPM tests | Zamrożone trzy historyczne próby i osobno nowe semantic fixtures przez rzeczywisty Gateway/SQLite; browser dopiero przy faktycznym środowisku |
| `docs/engine2-lpm-controller.md`, niniejszy projekt | Wyniki techniczne implementacji i osobny stan live/quality |

Gateway/SQLite repository/transaction model pozostają istniejące; nie potrzebują drugiej ścieżki zapisu ani nowych tabel semantycznych. Dodatkowe metadata mieszczą się w wersjonowanych JSON events/snapshots. Nie zmieniamy legacy Engine 2, MakeMyIdea, produkcyjnego routingu/UI, generatora Action Planu ani zasad wyboru strategii. Historyczne replay nie przelicza dawnych events nowymi regułami.

## 12. Regresje i tabela zamknięcia review

| Blocker | Rozwiązanie na poziomie projektu | Sekcja projektu | Test potwierdzający w etapie B |
|---|---|---|---|
| B1 | EvidenceField.retain związane z target ID/revision/polem; zawężona reguła resetu review | §3 | T-B1: `A A`, update relacji/claim status bez zmiany zakresów/review, stale retain odrzucone |
| B2 | Provenance mustApplyBefore + ten sam final integrity guard przed zapisem grupy | §4, §7 | T-B2: permutacje replacement/data_conflict + confirmed, repair blocker, brak nowo nieeligible bieżącego confirmed |
| B3 | PLAN tylko przy kompletnym obecnym assessment; response prepare_plan; brak backendowego fallbacku | §5 | T-B3: legalny standard/simple i rejected PLAN awaiting review/null/false assessment |
| B4 | Jedna projectAcceptedResults dla UI i context, exact versions/porządek/event | §6 | T-B4: PROPOSE B,A → reload/późniejsza zmiana target → „ten drugi” z właściwym historycznym kontekstem |
| B5 | Wszystkie nowe requests w QuestionItem; await_user wyłącznie istniejące pytania/workflow; bez swobodnej nowej prośby | §2, §5 | T-B5: IDs/thread/history/reply/limit 3, brak provide_information/notice drogi zastępczej |

„Zamknięte” oznacza tu rozwiązanie w specyfikacji. Implementacyjne potwierdzenie nastąpi dopiero po testach etapu B; nie zmieniamy retroaktywnie wyniku review Astry.

### Obowiązkowe testy diagnostyki atomowości

| Test | Oczekiwany wynik |
|---|---|
| T-A1: candidate na istniejącej legalnej podstawie + błędne opcjonalne pytanie niezależne od niego | Zero rzeczywistej delta; pytanie own_error, candidate udowodnione atomic_collateral(candidate:1), rejection first-attempt |
| T-A2: poprawny goal + błędny zależny claim | Goal collateral tylko po pozytywnym closure proof, claim own_error; zero zapisu. Canonical ClaimData nie ma Ref do goal: test zależności używa jawnego technicznego graph fixture kernel, nie zakłada jej z samego tekstu/shared source |
| T-A3: błędny producer/ref blokuje dependent planItem | Own_error producer/consumer ref, dependent planItem dependency_blocked; candidate/confirmed collateral nie rośnie |
| T-A4: cały poprawny pakiet | applied_first_attempt, wszystkie collateral:0, brak rejection, dokładnie jeden accepted result |
| T-A5: reject primary → dobra correction | Jeden rejected root(firstAttempt), jeden recovery success, applied_after_correction; first-attempt collateral recovered przez te same slots |
| T-A6: dwie nieudane próby | Jedna decyzja, firstAttempt i finalFailure rozróżnione, needs_recovery, trwała propozycja/graph/history i brak delivery |
| T-A7: retry tego samego commandId | Brak nowego API/observation/interaction i niezmienione wszystkie distinct-root/slot metrics |
| T-A8: restart/reload/event replay | Summary i per-attempt klasyfikacje/unknown/outcomes identyczne z trwałego ledger; brak zależności od pamięci frontendowej |
| T-A9: globalny błąd envelope, pozornie poprawne elementy | unknown, nie inferred collateral. UnknownCount:null przy nierozpoznawalnej liczbie; coverage unavailable, brak partial commit |
| T-A10: dry/actual parity | Ta sama closure/base/versions → identyczne technical wyniki tych samych validators; żadnych efektów storage/questionCount/events/API ze dry-run |
| T-A11: malformed relation scope + promotion; poprawna relacja + wadliwe pytanie | Conservative unknown/blocked zależnie od rzeczywiście wykazanego wpływu; nie czyszczenie blockerów w dry; wyjaśnienie atomic collateral bez rankingu jakości |
| T-A12: same metric observations w UI/MD/JSON + sekrety w danych diagnostycznych | Identyczne counts/outcomes/unknown, wszędzie redakcja; request/cookie/key niewyeksportowane; źródła w storage niezmienione |

### Pozostałe wymagane regresje

- Wszystkie wcześniejsze testy trzech live V-Clamp: niezmieniony raw/receipt historyczny, current replay z jawnymi różnicami i osobno poprawne semantic rekonstrukcje, bez płatnego API.
- Minimalna semantic tura goal + thread + strategy + pytanie przez realny SQLite/Gateway; nowa hipoteza i question tests w jednym kroku. Unknown ID/new name/wrong kind/duplicate/cycle nie są zgadywane.
- Source-only i dokładny unikalny quote: Unicode/surrogates, diakrytyka, CRLF/tab/spaces, powtórzenia/nakładanie, wielokropek dosłowny, wrong owner/role, historyczny błędny zakres nadal rejected. Retain dla każdego pola §3 i dla importance:null/stale target.
- PROPOSE od pierwszej wypowiedzi, directions z 0 pytań i istniejące karty bez sztucznego update; sama obietnica nie jest ukończonym PROPOSE. Poprawny state-only review zapisany i prezentowany bez interaction.
- Explicit_user i anchored_answer(1 oraz 10), brak progu; contradiction basis; standard2 rejected/standard3 z gates, simple1–2 z osobną zgodą, zero rejected; nowe pending/stale basis/niepełne dispositions blokują PLAN.
- Cztery nieprzyjęte pytania → LLM wybiera trzy, bez ghost pending; niedozwolona zmiana accepted hash, duplicate publication lub omijanie limitu przez nowy runId/resume.
- Correction uzupełnia brakujące goal/thread/strategy/producers; malformed JSON dopuszcza full regenerate w tym samym budżecie; wadliwy opcjonalny response wycofany przez LLM, understanding zachowane.
- Relation blocker survives rename/omit/new source/reload; poprawna naprawa usuwa go pod właściwym slotem i jest widoczna w current context.
- Version dispatch inspect actual OpenAIControllerProvider.prepare body dla new run i historycznego resume; crash po begin przed reserve; provider/parser/correction ta sama wersja, nieznana wersja bez API.
- CAS, late result, crash/reserve/cost, utrata HTTP po commit i równoległe kliknięcia; manifest/PLAN telemetry w tym samym commit, prepare_plan aktualne.
- Browser: tekst → jeden „Wyślij i analizuj” → jeden append → jedno uruchomienie Controller → widoczny przyjęty wynik/diagnostyka; zero duplicate przy retry. Zaliczenie dopiero po rzeczywistym starcie przeglądarki, bez nowego Vite dla obejścia izolacji.

## 13. Otwarte ryzyka i gotowość

| Ryzyko | Kontrola / pozostała weryfikacja |
|---|---|
| Poprawne propozycje nadal czekają na atomową naprawę | Przyjęty koszt v1; jawne known/unknown collateral i recovered/stillUncommitted, nieprzyjęty raw dostępny recovery |
| Closure proof może być drogi albo niepełny | ≤64 operations, ograniczone suche przebiegi/cache hash, wspólny deadline; niedowiedzione pozycje unknown. Nie upraszczać walidatora, aby uzyskać wyższy wynik collateral |
| Przepisanie review jest rzeczywistą zmianą reducera | Jawnie określona projekcja treści; test accepted/rejected/status-only oraz zmiany statement/evidence. Nie dawać review uprawnień modelowi |
| Kolejność/final guard ujawni dalsze dependent inputs | Scope closure i final postconditions; LLM jawnie rozlicza podstawy/statusy. Bez automatycznego wycofania kierunków |
| Source-only ma szeroką eligibility | Literalne zakresy i wyjaśnienie w prompt; przy wąskich korektach wybór exact quote przez LLM, bez backendowego zawężania |
| Symbol/revision/correction scope niejednoznaczne | Stałe slots/bindings, no guessing; malformed full regenerate; version pin przed API |
| Historię presentation można błędnie odczytać z current | Exact event/revision refs i wspólna projekcja; T-B4 z późniejszą zmianą targetu |
| Trwałe blockery mogą zatrzymać późniejsze promocje | Widoczne current context/diagnostics, explicit repair tej samej relacji; unknown scope nie znika przez omission |
| Global schema error nie pozwala policzyć utraty pracy | unknownCount/null/coverage, nie zero ani szacowanie merytorycznej wartości |
| API strict schema, latency i koszt actual response | Wymagają osobnego limitowanego live za zgodą. Projekt i scripted-provider nie są dowodem akceptacji API ani jakości |
| Rzeczywista nowość pytań i odrębność/ważność kierunków | Nadal LLM/człowiek; niezależny live rubric. Żadne known collateral nie oznacza merytorycznego postępu |
| Browser, wiele workerów i docelowy hosting | Osobne środowiskowe testy; brak deklaracji E2E/produkcji na podstawie dokumentu/SQLite jednostkowo |

**Projekt jest przygotowany do zatwierdzenia etapu B:** B1–B5 mają określone mappingi i testy, atomowość v1 jest przyjęta, a jej koszt ma odtwarzalną specyfikację pomiaru z jawnym unknown. Nie jest to potwierdzenie działania implementacji ani poprawy jakości facylitacji.

Praca zatrzymuje się po aktualizacji tego dokumentu. Implementacja nastąpi po zatwierdzeniu; rzeczywisty płatny test pierwszej tury wymaga osobnej zgody. Nie wykonano teraz zmian kodu, testów, konfiguracji ani live API.
