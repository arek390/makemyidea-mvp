# MakeMyProblem LPM — implementacja B1: schema i compiler

Data: 2026-10-10. Zakres: izolowane moduły dla `problem-lpm-v1`. Dokument nadrzędny: [Semantic Decision Contract](engine2-lpm-semantic-contract.md), po zamknięciu B1–B5 z [review Astry](engine2-lpm-semantic-contract-review.md).

**Zaimplementowano tłumaczenie, nie admission/commit ani integrację live.** Aktywny Controller, provider/schema OpenAI, Integrity, reducer, ledger, routing, baza i DEV UI pozostają bez zmian. Nie wykonano API, migracji ani browser E2E.

## Pliki

- `src/lib/server/problem-lpm/semanticDecision.ts`: domenowe typy, statyczny zamknięty JSON Schema i parser wersji `lpm-semantic-decision-1`.
- `src/lib/server/problem-lpm/semanticCompiler.ts`: czysty compiler `lpm-semantic-compiler-1`, kontekst snapshot/bindings, graf, Batch, nieprzyjęty presentation intent i wymagania integracyjne.
- `tests/fixtures/problemLpmSemantic.ts`: dane offline, niezależne od sesji live.
- `tests/unit/problemLpmSemanticSchema.test.ts`: testy schematu/parsera.
- `tests/unit/problemLpmSemanticCompiler.test.ts`: testy tłumaczenia i błędów.
- `tests/unit/problemLpmSemanticIntegrationContract.test.ts`: istniejące funkcje na kopiach stanu, jawne luki i przyszłe kryteria integracji.
- [Pełny przykład ASK](examples/lpm-semantic-b1-ask.json): oryginalne źródło, kompletna odpowiedź modelu oraz rzeczywisty wynik compiler z pełnymi IDs.
- Niniejszy dokument. Dokument nadrzędny i review nie są przepisywane.

## Wejście i wyjście

```ts
parseSemanticDecision(raw: unknown, version: string): SemanticDecision
prepareSemanticCompilation(session: Session, rootStepId: string, aliases?: SlotAlias[]): SemanticCompilationContext
compileSemanticDecision(raw: unknown, session: Session, context: SemanticCompilationContext): CompiledSemanticDecision
```

Odpowiedź modelu ma wyłącznie `understanding`, `decision`, `response`. Wszystkie obiekty są zamknięte, wszystkie właściwe pola wymagane. Tworzenie/aktualizacja i warianty response mają osobne definicje. Nie ma opIds, local, dependsOn, group, revision, zakresów ani expectation od LLM. Schema nie ma dynamicznych enumów IDs.

Parser interpretuje ograniczony zestaw konstrukcji dokładnie tego statycznego schema: object/array/scalars, required/additionalProperties, anyOf, `$defs/$ref`, enum i limity. Nie zastępuje Integrity. Runtime limit string jest w UTF-16, tak jak istniejące LPM; API JSON Schema interpretuje maxLength według własnego standardu, więc backendowy limit UTF-16 pozostaje obowiązkowy. Akceptacja schema przez provider nie była testowana.

Server-owned kontekst zamraża revision, hash semantycznego snapshotu i retain bindings `{targetId,targetRevision,fieldPath,evidenceHash}`. Hash obejmuje matrix, sources, interactions, steps i engineVersion; nie obejmuje technicznego controllerRuns. Zmiana któregokolwiek odczytywanego stanu wymaga nowego legalnego reserve/CAS, bez automatycznego rebase. Wersja jest jawna; nie ma autodetekcji ani fallbacku.

Wynik zawiera:

- obecny `Batch`, z dokładnie jedną strategy i jedną grupą dla całej delty;
- bindings semantycznych nazw/targetów do slotów, opIds, local i przewidywanych entity IDs;
- jawne krawędzie zależności z przyczyną/path oraz operacje w porządku topologicznym;
- presentation intent z resultId, kolejnością, wersjami istniejących kart lub opId tworzącą nową wersję, proceduralnym nextAction;
- `integration.commitReady:false`, `admission:not_evaluated`, listę obowiązkowych integracji i końcowych kontroli;
- informacje o status-only claim update, przy którym przyszły reducer musi zachować user review.

**Presentation intent nie jest AcceptedResultView.** Nie ma presentationRevision/event ani flagi deliveryAccepted. Dopiero rzeczywisty atomowy admission/commit może nadać wersje i przyjąć manifest. Batch wyjęty z wyniku nie może zostać podłączony do aktywnego Gateway przed spełnieniem wymagań poniżej.

## Mapowanie i przykład

| Semantyka | Typed Operations / artefakt |
|---|---|
| subject.new | create; local i opId nadane przez compiler; entityId zgodne z obecnym reducerem: stableId(sessionId,rootStepId,opId) |
| subject.id | update istniejącego targetu z jego exact revision; unknown/wrong kind nigdy nie staje się create |
| decision | create/update strategy singleton z niezmienionym mode/reason/focus/assessment |
| QuestionItem | interaction.create, kind:question; bez notice/pytania zastępczego |
| directions/confirmation | Uporządkowany intent kart; prezentacja istniejących kart nie tworzy sztucznego update |
| await_user | Referencje do istniejących pytań lub formalnych workflow controls |
| sourceId + quote | Dosłowny jednoznaczny fragment przez istniejący resolveQuotedEvidence i validateEvidence |
| sourceId + quote:null | Pełny oryginał `[0,content.length)`, następnie validateEvidence |
| retain:true | Dokładna canonical lista tego samego pola/target ID/revision/hash; bez ponownego wyszukiwania |

Przykład ASK w [JSON](examples/lpm-semantic-b1-ask.json) tworzy cel `cel`, wątek `pomiar`, strategy ASK i pytanie `metoda`. Nowy wątek wskazuje nowy cel, focus i pytanie wskazują nowy wątek. Poniższe G/T/S/Q są wyłącznie skrótami dokumentacyjnymi rzeczywistych opIds z pliku JSON:

```text
G: create goal        evidence = dokładne source_1[0:content.length)
T: create thread      linked = [goal entityId]; dependsOn = [G]
S: create strategy    mode = ASK; focus = [thread entityId]; dependsOn = [T]
Q: create interaction kind = question; thread = thread entityId; dependsOn = [T]
expectation = {kind: interaction, opIds: [Q]}
```

Treść pytania pozostaje „Jak obecnie mierzysz siłę?”. Wszystkie cztery operacje należą do jednej grupy. Oczekiwane entity IDs są wyliczone zgodnie z reducerem, a payload Ref używa `{kind,id}`. W osobnym teście porównano predicted IDs z rzeczywistą materializacją obecnego czystego reducera na kopii. Nie wykonano commitu do repozytorium.

Nazwy są dosłowne, unikalne per `(kind,new)` i odrębne dla pytań. Unicode/spacje nie są kopiowane do technicznych ASCII identifiers. Slot/ID nie zależy od tekstu pytania ani pozycji listy. Zmianę nazwy zachowującą slot może wyłącznie jawnie przypisać backend przez SlotAlias; compiler nie rozpoznaje podobieństwa. Ledger musi zweryfikować pochodzenie takiego przypisania i przechować je w correction/reserve. Dwie deklaracje nie mogą współdzielić slotu.

## B1–B5: wdrożone tłumaczenie i granica integracji

| Obszar | W B1 | Nadal wymagane |
|---|---|---|
| Historyczne evidence | Retain goal/claims, relation/resolutionEvidence, thread/triggerEvidence, importance.evidence; ścisła ponowna walidacja zakresów; immutable kind/endpoints/sources | Zawężenie resetu claim review w reducerze. Compiler nie ustawia review, więc obecny reducer status-only nadal resetuje do pending |
| Aktualność | Przed/po referencje, transitive contradiction endpoints, dosłowne overlaps replacement/data_conflict przed promocją; PLAN coverage; wykrywanie cykli i affectedConfirmedIds | Końcowa kontrola candidate całej grupy przez wspólne Integrity helpers, w tym nietknięte dotąd aktualne confirmed. Lista affected jest konserwatywna; nie jest dowodem eligibility |
| PLAN | Tylko complete assessment i await_user.prepare_plan; standard ≥3/simple 1–2/sufficient:true; brak backendowej zmiany strategii | Pełne validatePlanAssessment na rzeczywistym final candidate, review/eligibility/dispositions, aktualny prepare_plan i simpleConsent |
| Wyniki bez interaction | Uporządkowany identyfikowalny intent, exact istniejące revision/event refs albo oczekujące opRefs | Atomowy accepted manifest i wspólna historyczna projekcja UI/Context; rendererVersion/presentationEvent, reload/history |
| Jedna ścieżka pytań | QuestionItem wymagający thread; historyczne questions refs; brak provide_information, nextAction.reason, notice; root question budget odczytany ze snapshotu | Trwałe slots i naliczanie wyłącznie przy admission, retire/ghost pending/retry, powiązanie odpowiedzi przez Gateway |

Source-only obejmuje całe źródło. Compiler nie zawęża go dla „niezwiązanego” claim; graf używa rzeczywistych zakresów. Dotknięcie szerokiej podstawy będzie ocenione przez obecne reguły Integrity. Nie ma fuzzy matching, dedup/rankingu pytań, automatycznego merge, zamknięcia thread ani tworzenia brakujących planItems.

Warunki PLAN dotyczące finalnej eligibility/review są **admission**, nie wynikiem samej kompilacji. Compiler może przygotować typowane operacje z poprawnym strukturalnie assessment, które zostaną odrzucone przez przyszły final guard. Testy oddzielają te dwie granice i bezpośrednio wywołują obecny validatePlanAssessment przy ready i pending fixtures. Nie ma profilu wyłączającego walidację.

## Błędy i kontrakt dla recovery

Parser zwraca SemanticContractError z code, JSON pointer path i konkretnym wymaganiem technicznym. Compiler opakowuje je w SemanticCompilationError, dodając baseRevision, snapshotHash i **częściowy** trace bindings/grafu z flagą graphComplete. Przy malformed JSON trace jest pusty; graf nie jest rekonstruowany z domysłów. Nie ma częściowego Batch ani flagi accepted na błędzie.

Przykłady: UNKNOWN_REFERENCE, UNKNOWN_NEW_REFERENCE, UNKNOWN_TARGET, MULTIPLE_WRITES, DEPENDENCY_CYCLE, AMBIGUOUS_QUOTE, QUOTE_NOT_FOUND, STALE_RETAIN_BINDING, STALE_COMPILATION_SNAPSHOT, IMMUTABLE_RELATION_SOURCES, MISSING_PROPOSE_DIRECTIONS, MISSING_CONFIRMATION_RESULT, INVALID_PLAN_RESPONSE, QUESTION_LIMIT. Błąd wskazuje pole, nie alternatywny semantyczny wybór wykonany przez backend.

Przyszły ledger musi zapisać original semantic proposal, pinned kontekst, error/trace oraz nieprzyjęte slots. Niepełny graph nigdy nie dowodzi niezależności. Błąd relacji zachowuje trwałą tożsamość z bindings i quarantine; brak rozpoznanego zakresu oznacza unknown scope. Compiler nie kasuje istniejących relation blockers. Correction pełnej decyzji i jej retire/limit maksymalnie jednej automatycznej próby pozostają do implementacji, tak jak diagnostyka kosztu atomowości.

## Wymagania przed podłączeniem Controllera

1. Nowy przypięty profil atomowego admission: te same Integrity validators, końcowy guard przed przeniesieniem changes; zero semantycznej delta przy błędzie response/guard. Historyczne replay bez rewalidacji.
2. Reguła status-only claim review zgodna z §3 specyfikacji; model nadal bez uprawnienia zmiany review.
3. Ledger: trwałe slots/aliases, rejected/corrected/applied/superseded, retire nieprzyjętych pytań, blockery relacji, idempotencja, root question limit i full semantic correction w istniejącym wspólnym budżecie.
4. Jeden CAS commit obejmujący LPM, receipt/ledger, accepted manifest i aktualne assessment; żadnej późniejszej finalizacji starzejącej PLAN.
5. Jedna historyczna accepted projection dla UI i Context, exact porządek/version/event i proceduralny nextAction; rejected raw tylko w recovery/diagnostyce.
6. Wersja przy begin/reserve, również faktyczne response_format, parser i historyczny resume. Żadnych fallbacków/zgadywania; aktywny provider nie został teraz zmieniony.
7. Diagnostyka atomowości z tego samego admission kernel, trwała historia i bezpieczne eksporty zgodnie z §9–10. Nie jest zaimplementowana przez sam trace compiler.

## Testy i ograniczenia wyniku

Nowe testy offline: **53 PASS**, w tym 20 schema, 25 compiler i 8 testów granicy z obecnymi czystymi funkcjami. **2 SKIPPED** to wykonywalne przyszłe kryteria nowego reducera (review/final guard); **4 TODO** to późniejsze ledger/manifest/projection/provider acceptance. Żaden skipped/TODO nie jest zaliczeniem.

```sh
./node_modules/.bin/vitest run tests/unit/problemLpmSemanticSchema.test.ts tests/unit/problemLpmSemanticCompiler.test.ts tests/unit/problemLpmSemanticIntegrationContract.test.ts
./node_modules/.bin/tsc -p tsconfig.lpm-runner.json --noEmit
```

Ścisłe sprawdzenie TypeScript objęło także nowe fixtures/testy przez tymczasowy config poza repozytorium. Kompilacja TS nie emituje zmian aplikacji. Oddzielnie uruchamiane dotychczasowe testy LPM sprawdzają brak regresji aktywnego kontraktu; ich wyniki nie dowodzą integracji nowego kontraktu.

Wynik końcowy: `vitest run tests/unit/problemLpm*.test.ts` — **130 PASS**, 2 skipped, 4 TODO (53 nowych zaliczonych + 77 istniejących); `vitest run --config vitest.lpm.config.ts` — **55 PASS** istniejącej integracji ze scripted/stubbed providerami i rzeczywistym Gateway/SQLite. Oba sprawdzenia TypeScript — PASS. Porównanie hashów 117 istniejących plików objętych ochroną — bez zmian; w aktywnym kodzie nie ma importów nowych modułów.

Pokryto ASK, DEEPEN, PROPOSE bez pytania, CONFIRM explicit i formalne confirmation, PLAN standard/simple, kilka nowych refs, wrong-kind/unknown/duplicate/cycles, evidence/source-only/Unicode/whitespace/retain/stale, replacement/data_conflict i transitive dependencies, permutation/names, historyczne wersje rezultatów, limity i zakaz alternatywnego pola pytań. Nie badano semantycznego znaczenia tekstu; schema nie może dowieść, że model nie ukrył prośby w uzasadnieniu. To nadal reguła promptu/modelu, bez NLP backendu.

**B1 kończy się na schema/compiler i jawnej granicy integracji.** Nie jest to potwierdzenie poprawnego trwałego commitu, jakości facylitacji ani gotowości nowego kontraktu do live. Dalsze etapy wymagają osobnego zlecenia.
