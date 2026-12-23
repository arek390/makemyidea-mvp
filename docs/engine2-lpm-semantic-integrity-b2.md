# LPM B2 — evidence, user review i integralność końcowego stanu

Data: 2026-10-10. Zakres: izolowane wykonanie Semantic Decision Contract przez Compiler B1, istniejący reducer, Integrity i istniejące SQLite repository. Aktywny Controller nadal używa starego kontraktu. B3–B5 nie wdrożono.

Specyfikacja: [kontrakt](engine2-lpm-semantic-contract.md), [review](engine2-lpm-semantic-contract-review.md), [B1](engine2-lpm-semantic-compiler-b1.md). Tych dokumentów nie zmieniono.

## Przyczyny i rozwiązanie

1. Stary reducer porównuje hash całego `claim.data`, dlatego zmiana `status` resetuje review. Nowy profil porównuje dokładnie `statement` i kanoniczne `evidence`; zmiana samego statusu zachowuje accepted/rejected/pending. `claim.kind` nadal podlega `IMMUTABLE_CLAIM_KIND`. Zmiana treści lub dowodów wymaga pending. Goal nadal wymaga ponownego review po zmianie statement, successCriterion lub evidence. Model nie uzyskuje uprawnienia do ustawiania review.
2. Walidacja pojedynczej operacji nie chroni nietkniętego confirmed planItem przed późniejszą zmianą aktualności jego podstawy. Nowy profil wykonuje final guard na rzeczywistym, kompletnym group candidate, przed przeniesieniem jakiejkolwiek delty do przyjętego stanu.
3. Compiler B1 miał już zależności replacement/data_conflict według nakładania zakresów oraz transytywne zależności contradiction. Brakowało zależności naprawy zapisanego relation blockera: naprawa contradiction albo blockera o nieznanym zakresie też musi poprzedzić promocję. Dodano tę krawędź dla dokładnego opId; zmiana nazwy albo pominięcie operacji nie czyści blockera.

Backend nie zastępuje podstawy A podstawą B, nie zmienia strategii/statusów/pytania i nie ocenia podobieństwa treści.

## Kontrakt integracyjny i izolacja

Nowy adapter:

```ts
reduceCompiledSemanticDecision(previous, compiled, commandId, requestHash)
// → { session, event, receipt }
```

Sprawdza dokładne wersje `lpm-semantic-decision-1` i `lpm-semantic-compiler-1`, baseRevision oraz hash snapshotu Compiler B1. Wywołuje ten sam `reduceBatch`, z serwerowym profilem `lpm-semantic-admission-1`. Wykonuje się wewnątrz istniejącej synchronicznej callback repository, z kontrolą owner, cache command/hash i CAS. Nie ma nowego writera ani endpointu.

`reduceBatch(previous, raw, commandId, requestHash)` zachowuje poprzednie zachowanie. Opcjonalny piąty argument jest polityką serwera, a nie polem odpowiedzi LLM. Nieznany profil jest odrzucany; nie ma fallbacku. `gateway.applyDecision` i `controllerLedger.controllerCommit` nadal wywołują czteroargumentowe API. Nie importują nowego adaptera.

Nowy profil łączy wszystkie nieprzyjęte operacje w jedną grupę, nawet po utracie etykiety `group`. W topological sort remisy rozstrzyga techniczny opId. Zapisane wcześniej operacje pozostają historyczne: profil nie wycofuje istniejących postimages. Pełne wykonanie i wersjonowanie rootStep w aktywnym runtime pozostają późniejszym etapem.

Receipt nowego profilu zawiera `admissionProfile`. Błąd final guard dodaje minimalną przyczynę `integrityFailure: {phase, entityKind, entityId, code}`. Dla nietkniętego błędnego planItem nie przypisujemy winy zgadywanej pojedynczej operacji — odrzucana jest cała grupa, z identyfikacją właściwego rekordu. Nie wdrożono systemu diagnostyki atomowości, metryk ani projekcji raportów B3–B5.

## Dokładne niezmienniki final guard

`validateFinalIntegrity(original, candidate, changes)`:

1. Waliduje każdy nowy/zmieniony rekord za pomocą istniejącego `validateData`, na finalnym candidate, względem oryginalnego preimage. Obejmuje zamknięty zestaw pól, legalne statusy/przejścia, istniejące referencje, literalne evidence, immutable kind/endpoints/evidence, reopen trigger, merge target oraz formalne interaction/confirmation links.
2. Każdy zmieniony confirmed planItem przechodzi istniejący `validatePlanItem` w finalnym stanie: eligible basis, ważność, distinctness, poprawne powiązanie anchored answer/score/target oraz brak blokujących relation blockers. Nie ma nowego progu ważności ani alternatywnego walidatora.
3. Dla **każdego nietkniętego confirmed, który przechodził `validatePlanItem` przed decyzją**, ponownie wykonuje walidację w finalnym candidate. Zakres jest konserwatywnie szerszy niż lista `affectedConfirmedIds` z Compilera. Wykrywa replacement/data_conflict, zmianę treści/review/statusu claim oraz transytywne podstawy contradiction, także przy brakującej krawędzi grafu.
4. Nietknięte confirmed, które były nieeligible już przed decyzją, mogą pozostać historyczne. Nie stają się current ani gotowe do PLAN; ich aktualizacja/promocja podlega pełnej walidacji. Guard nie usuwa historii.
5. Zmieniona strategia PLAN ponownie przechodzi dotychczasowy `validatePlanAssessment` na finalnym candidate, wraz z pending review, standard ≥3/simple 1–2, sufficient/complexity, confirmed selected i pełnymi dispositions. Zasady PLAN oraz osobna zgoda użytkownika na simple pozostają bez zmian.
6. Guard następuje przed adopcją `groupChanges`; błąd wyklucza wszystkie nowe changes i delivery z tej decyzji. Oryginalne źródła pozostają niezmienne. Pomyślnie przygotowane naprawy blockerów są widoczne w candidate; po odrzuceniu nie czyszczą trwałych blockerów.

Walidacja targetów/referencji deklarowanych w semantic response nadal wynika z Compilera i przypiętego snapshotu. Trwały accepted-result manifest, końcowa prezentacja i completion w aktywnym Gateway nie są wdrożone. B2 nie zmienia `compiled.integration.commitReady:false` ani `presentation.admission:not_evaluated` w dowód facylitacji.

## Historyczne evidence

Wykorzystano istniejące mapowanie B1 `{retain:true}` związane z target ID/revision/polem/hash evidence; pozycje nie są szukane ponownie po cytacie. W materiale testowym zachowano drugi `A`, zakres `[2,3)`, w oryginale `A A` — rozwiązywanie nowego quote-only `A` nadal kończy się `AMBIGUOUS_QUOTE`.

Przez Compiler, reducer i Integrity przetestowano zachowanie:

- goal.evidence i claim.evidence;
- thread.evidence oraz thread.triggerEvidence;
- relation.evidence i relation.resolutionEvidence, wraz z niezmiennymi endpoints;
- importance.evidence dla explicit_user i anchored_answer; w drugim wariancie także istniejący interaction/replyTo/score=1.

Historyczne zakresy, źródła, cytaty, Unicode, CRLF, taby i spacje są dosłowne. Retain nie przechodzi przy wadliwym dawnym zakresie, niezgodnym bindingu albo zmienionym snapshotcie. Nowe evidence nadal wymaga prawidłowego źródła i dokładnego, jednoznacznego cytatu; nie używa fuzzy matching. `controllerEvidence.ts` i jego stary resolver pozostały niezmienione.

## Rollback, retry i replay

Są dwa rozróżnione przypadki:

- **Odrzucenie przez Integrity:** event i receipt z recovery/pending/blockerami są trwale zapisane. Revision/event sequence rośnie zgodnie z obecnym modelem. `event.changes=[]`; goal/claims/relations/threads/strategy/interactions nie otrzymują żadnej nowej zmiany. Licznik pytań i deliveredInteractions nie rosną.
- **Awaria transakcji SQL:** istniejące repository wycofuje również snapshot, event i receipt. Po usunięciu błędu ten sam command można przyjąć raz.

Po utracie odpowiedzi i ponownym otwarciu bazy dokładny commandId/hash zwraca zapisany receipt przed kontrolą nieaktualnej revision. Callback/reducer nie wykonuje się ponownie; nie powstaje drugi event, blocker ani pytanie. Inny hash dla tego commandId daje `COMMAND_ID_CONFLICT`.

Osobno przetestowano nową, ręcznie dostarczoną kompletną decyzję naprawczą na aktualnym snapshotcie tego samego odrzuconego rootStep: jawny downgrade kierunku, stabilne IDs, usunięcie dokładnego blockera, jeden zapis pytania. To test admission — bez nowego correction buildera czy automatycznego API retry.

Replay używa zapisanych postimages, zgodnie z dotychczasowym `applyCommitted`. Nie uruchamia Compilera ani nowego guarda na historycznych events. Odtwarza dokładnie tę samą LPM, także po rejected event i naprawie.

## Testy

Wykonane polecenia:

```sh
./node_modules/.bin/vitest run tests/unit/problemLpm*.test.ts
./node_modules/.bin/vitest run --config vitest.lpm.config.ts
./node_modules/.bin/tsc -p tsconfig.lpm-runner.json --noEmit
./node_modules/.bin/tsc --noEmit --strict --noUnusedLocals --noUnusedParameters --skipLibCheck --target ES2022 --module ESNext --moduleResolution Bundler --allowImportingTsExtensions --types node tests/unit/problemLpmSemanticAdmission.test.ts tests/unit/problemLpmSemanticIntegrationContract.test.ts tests/integration/problem-lpm/semanticAdmission.test.ts
```

| Zakres | Wynik |
|---|---|
| Unit LPM: stary runtime, historyczne odpowiedzi live offline, schema, Compiler i B2 | **161 PASS**, 4 TODO przyszłej integracji |
| Nowy plik B2 pure admission | **29 PASS**; to testy reducera/Integrity, nie trwałego commitu |
| Dwa wcześniej skipped kryteria B1 | **2 PASS** po rzeczywistym włączeniu profilu B2; istniejące testy starego zachowania pozostają |
| Integration: rzeczywiste SQLite/Gateway, Controller i DEV HTTP | **63 PASS** |
| Nowy plik B2 SQLite | **8 PASS** |
| TypeScript: źródła/runner i wskazane testy strict | **PASS** |

Łącznie regresje B2 obejmują **114 permutacji operacji**: 48 odrzuceń replacement/data_conflict + promocja na starej podstawie, 48 przyjęć po jawnym status repair, 6 przyjęć po jawnym basis repair na wcześniej zaakceptowane B, 12 przyjęć po dokładnej naprawie blockera o znanym/nieznanym zakresie. Dodatkowo porównano graf po zmianie nowych nazw i wykazano final rejection po celowym usunięciu currentness edge z rzeczywiście skompilowanego pakietu.

| Obowiązkowe kryterium użytkownika | Potwierdzenie |
|---|---|
| A A: zachowanie dokładnego zakresu przy update | Unit wszystkich evidence fields + SQLite status/reason |
| Relation.reason bez zmiany evidence | Unit + SQLite reopen/replay |
| Status-only bez resetu user review | Unit accepted/rejected/pending + SQLite |
| Rzeczywista zmiana treści/dowodów → pending | Unit statement/evidence, SQLite statement + jawny downgrade |
| Replacement A→B + confirmed na A, kolejność | Unit: wszystkie 24 permutacje; analogicznie data_conflict |
| Final guard chroni nietknięty confirmed | Unit basis/importance/status/contradiction + SQLite |
| Cały atomowy rollback | Unit goal/claim/relation/question + SQLite wszystkie changes=[] |
| Idempotentny rejected retry | SQLite: restart, cached receipt, callback nigdy niewywołany |
| Replay poprawnej decyzji | SQLite: sukces, retry, naprawa oraz identyczny snapshot |

Dwa skipped kryteria B1 oznaczono PASS dopiero po ich implementacji i wykonaniu. Cztery TODO dotyczące ledger/provider/projekcji pozostają jawnie niezaimplementowane. Testy offline nie dowodzą poprawy jakości facylitacji. Nie wykonano płatnego API, nowej sesji live ani browser E2E.

## Zmienione pliki

| Plik | Zmiana |
|---|---|
| `src/lib/server/problem-lpm/integrity.ts` | Profile constant, precyzyjna reguła review, final guard używający istniejących walidatorów |
| `src/lib/server/problem-lpm/reducer.ts` | Opcjonalny izolowany profil, jedna grupa, stabilny sort, final guard przed adopcją |
| `src/lib/server/problem-lpm/model.ts` | Opcjonalny profil i dokładna przyczyna final rejection w receipt |
| `src/lib/server/problem-lpm/semanticCompiler.ts` | Zależność naprawy dokładnego relation blockera przed promocją |
| `src/lib/server/problem-lpm/semanticAdmission.ts` | Nowy adapter B1→B2 z kontrolą wersji/snapshotu |
| `tests/unit/problemLpmSemanticAdmission.test.ts` | Nowe 29 regresji real Compiler/reducer/Integrity |
| `tests/unit/problemLpmSemanticIntegrationContract.test.ts` | Dwa B1 pending kryteria uruchomione na profilu B2 |
| `tests/integration/problem-lpm/semanticAdmission.test.ts` | Nowe 8 regresji real file SQLite |
| `docs/engine2-lpm-semantic-integrity-b2.md` | Ten raport i granice przyszłej integracji |

Porównanie hashy plików względem początku B2 potwierdza brak innych zmian w objętych kontrolą katalogach aplikacji/testów/dokumentów. Nie zmieniono providera, Controllera, Gateway, starego resolvera, repository/schema SQLite, UI, eksportu, routingu, legacy Engine 2 ani nadrzędnych dokumentów projektu/review/B1.

## Rozbieżności, ryzyka i wymagania przed dalszym podłączeniem

Nie wprowadzono odstępstwa od reguł evidence, currentness, referencji lub gotowości PLAN. Guard konserwatywnie sprawdza wszystkie wcześniej poprawne confirmed, zamiast ufać wyłącznie compilerowej liście affected IDs; koszt tej walidacji rośnie z liczbą kierunków/relacji. Używa tej samej istniejącej reguły eligible/currentness.

Celowo nie zbudowano pełnego semantic commitu w aktywnym Gateway. Przed podłączeniem Controllera dalszy etap musi domknąć:

- jawne przypięcie wersji run/rootStep oraz zgodny dispatch provider/parser, bez odgadywania kontraktu;
- ledger slots/blockery, complete correction, wspólny budżet i maksymalną liczbę generacji;
- accepted-result manifest z wersjami/porządkiem i completion, w tej samej transakcji co LPM/assessment;
- wspólną projekcję rezultatów dla Context Builder i UI oraz osobno diagnostykę atomowości.

B2 nie implementuje tych elementów ani nie przechodzi automatycznie do B3–B5. Cztery pozostałe TODO utrzymują tę granicę widoczną.

Ryzyko regresji starego Controllera ogranicza opt-in profilu, zachowane czteroargumentowe API i **55 dotychczasowych integration PASS** oraz istniejące unit/regresje historycznych live odpowiedzi. Oznacza to zachowanie starego runtime, również jego dotychczasowych braków review/final guard — nie ich ciche naprawienie. Po późniejszym podłączeniu profilu model musi jawnie rozliczać unieważnione confirmed i nowe pending review; cała decyzja może być odrzucona zamiast częściowo przyjęta. Skuteczność takich odpowiedzi wymaga późniejszej sesji live po ukończeniu integracji. Sama zmiana B2 nie uzasadnia jeszcze testu live nowego kontraktu w aktywnym UI.
