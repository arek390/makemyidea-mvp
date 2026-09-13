# Focused fix: question subjectRef

## Wynik

LLM decides meaning and target type.
Backend only validates integrity and persists identity/state.

Dodano single-finding oraz finding-pair exploration bez durable tension. Nie dodano bytu relacji, heurystyk, semantic matching, quality scoring, keyword filters, LLM judge ani automatycznej konwersji single -> pair / pair -> tension.

Provider calls: **0**. Regresja odwzorowująca live shape daje po zmianie **0 tensions i 3 zapisane pytania**.

## Finalny LLM-facing union

```ts
type SubjectRef =
  | { kind: "finding"; findingId: string }
  | { kind: "finding_pair"; findingIds: [string, string] }
  | {
      kind: "tension";
      side: "sideA" | "sideB" | "both" | null;
      findingId: null;
    };
```

Każda gałąź JSON Schema ma additionalProperties=false oraz wszystkie jej pola required. Side nie istnieje w gałęziach finding i finding_pair. FindingId=null pozostało w wariancie tension, aby zachować jego wcześniejszy kształt i identity.

[Dokładne schema subjectRef](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-question-subject-contract-2026-09-10/subjectRef.schema.json).

Dla tension=null dopuszczalne są finding i finding_pair. Wariant tension wymaga existing/admitted tension target. To walidacja referencji, nie ocena sensowności pytania.

### Integralność referencji

Single: ID ma prawidłowy typ/długość, istnieje jako confirmed finding i jest obecne w candidate-level groundedInFindingIds.

Pair: tablica ma dokładnie dwa niepuste string IDs, IDs po normalizacji technicznej są różne, oba istnieją jako confirmed findings i oba są obecne w groundedInFindingIds. Dodatkowe grounded findings nie zmieniają identity.

Nie sprawdza się, czy tekst pytania „naprawdę” dotyczy tych findings. Ten wybór pozostaje po stronie LLM. Schema może dopuszczać strukturalnie poprawne, ale nieistniejące lub powtórzone IDs; odrzucenie ich przez backend jest oczekiwaną referential/identity integrity, nie ponownym schema/validator drift.

## Identity rules

Single:
```js
JSON.stringify([
  null,
  intentKind,
  { kind: "finding", findingId },
  facetKind
])
```

Pair:
```js
JSON.stringify([
  null,
  intentKind,
  { kind: "finding_pair", findingIds: [findingIdA, findingIdB].sort() },
  facetKind
])
```

Tension, bez zmiany:
```js
JSON.stringify([
  durableTensionId,
  intentKind,
  { kind: "tension", side, findingId: null },
  facetKind
])
```

Sortowana jest kopia IDs do klucza identity. SubjectRef zachowuje przekazaną kolejność; nie zmieniono kierunku żadnego tension.

Potwierdzone testami:
- A+B == B+A; istniejące otwarte pytanie jest reused z tym samym durable question ID.
- A+B != A+C; answered A+B nie blokuje A+C.
- Answered A+B blokuje ponowne B+A.
- Question text, reason, uncertainty.key/description, extra grounding, turnId i timestamp nie uczestniczą w identity.
- Finding_pair nie tworzy tension ani tension events.
- Niepoprawna referencja odrzuca całą canonical deltę atomowo, także jeśli zawiera ona poprawny Create.

## Usunięcie driftu

Przed zmianą odtworzono offline problem:
```json
{
  "schemaValid": true,
  "backend": [
    "explorationCandidates[0].question context requires a confirmed finding subjectRef with side = null",
    "explorationCandidates[1].question context requires a confirmed finding subjectRef with side = null",
    "explorationCandidates[2].question context requires a confirmed finding subjectRef with side = null"
  ]
}
```

Schema miało jeden szeroki obiekt kind/side/findingId. Pozwalało na finding + side=both, podczas gdy validator wymagał side=null dla context question.

Po zmianie:
1. Schema ma trzy rozłączne shape variants, wybierane przez kind.
2. Validator wybiera odpowiadającą gałąź tego samego schema do kontroli required/additional fields, potem sprawdza typy oraz referencje.
3. Stare finding+side=both jest odrzucane zarówno przez schema, jak i validator. Nie następuje jego „naprawa” na podstawie treści.
4. Nowe finding_pair bez side jest akceptowane przez obie warstwy przy poprawnych referencjach.
5. Testy parity obejmują finding/finding_pair dla wszystkich 5 intentKind i 9 facetKind, a także prawidłowe strony tension i niepoprawne shape variants.

Fixture live regression używa tych samych neutralnych tekstów pytań w obu reprezentacjach. Weryfikuje wyłącznie kontrakt shape, nie semantykę tekstu.

## Stan historyczny i round-trip

- Dotychczasowe jawne single-finding identity z subject={kind:finding,side:null,findingId} jest technicznie migrowane do tego samego finding subject bez side.
- Migracja parsuje wyłącznie istniejący, kompletny identity tuple. Nie rekonstruuje identity z pytania, reason, semanticKey lub grounding.
- Durable question ID, status i answered state pozostają bez zmian.
- side=both nie jest interpretowane jako pair, także w historycznych strukturach.
- Rekordy bez canonical identity pozostają bez niej; brak text/semantic fallback.
- Analyzer i handler używają tej samej funkcji normalizacji/identity, zamiast dwóch niezależnych implementacji.
- Hydratacja sesji oraz payload openQuestions zachowują identityKey, targetRef, targetTensionId, intentKind, facetKind i subjectRef. Wcześniej te pola były pomijane w tych projekcjach. To utrzymanie danych kontraktu, nie nowa warstwa semantyczna.
- Test przechodzi ledger -> zapis sesji -> odtworzenie -> request -> analyzer history -> deterministyczna deduplikacja answered pair.

## Prompt i niezmienniki

Zmieniono wyłącznie reprezentacyjny fragment Output formatting dotyczący question.subjectRef:
- Jedno finding -> kind=finding.
- Relacja dwóch confirmed findings bez admission -> kind=finding_pair, oba IDs.
- Oba rodzaje bez side; wszystkie anchor IDs w grounding.
- Nie tworzyć tension tylko po to, aby reprezentować pytanie o parę.

Porównanie before/after potwierdza:
- engine2.state_analysis.v2 pozostaje.
- Całe structured-output schema poza subjectRef jest identyczne.
- Question-first, admission-first i tension justification przed instrukcjami reprezentacji pozostają identyczne.
- Create/Existing/Refine oraz lifecycle semantics nie zmieniono.
- Tension pair identity nie zmieniono.
- Router, klient transportu, readiness, contradiction detector i diagnostic runner mają niezmienione SHA-256.
- Model gpt-4.1-mini, temperatura, timeout, retry behavior, liczba provider calls i legacy rollback routing nie zostały zmienione.
- Nie uruchamiano live eval.

## Changed files

- [src/lib/server/engine2StateAnalyzer.js](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/engine2StateAnalyzer.js)
- [src/lib/server/handlers/engine2Public.js](/Users/arkadiuszlupierz/dev/makemyideawork/src/lib/server/handlers/engine2Public.js)
- [src/engine2/conversationGuide.ts](/Users/arkadiuszlupierz/dev/makemyideawork/src/engine2/conversationGuide.ts)
- [src/engine2/sessionState.ts](/Users/arkadiuszlupierz/dev/makemyideawork/src/engine2/sessionState.ts)
- [src/engine2/requestPayload.ts](/Users/arkadiuszlupierz/dev/makemyideawork/src/engine2/requestPayload.ts)
- [tests/fixtures/engine2CanonicalFindingPair.mjs](/Users/arkadiuszlupierz/dev/makemyideawork/tests/fixtures/engine2CanonicalFindingPair.mjs)
- [tests/fixtures/engine2CanonicalQuestionFirst.mjs](/Users/arkadiuszlupierz/dev/makemyideawork/tests/fixtures/engine2CanonicalQuestionFirst.mjs)
- [tests/unit/engine2CanonicalFindingPair.test.ts](/Users/arkadiuszlupierz/dev/makemyideawork/tests/unit/engine2CanonicalFindingPair.test.ts)
- [tests/unit/engine2StateAnalyzer.test.ts](/Users/arkadiuszlupierz/dev/makemyideawork/tests/unit/engine2StateAnalyzer.test.ts)
- [tests/unit/engine2CanonicalAb.test.ts](/Users/arkadiuszlupierz/dev/makemyideawork/tests/unit/engine2CanonicalAb.test.ts)
- [tests/unit/engine2PublicFlow.test.ts](/Users/arkadiuszlupierz/dev/makemyideawork/tests/unit/engine2PublicFlow.test.ts)

Pozostałe pliki zmienione przed tym zadaniem pozostawiono bez ingerencji. Dodatkowo zapisano wyłącznie niniejsze artefakty weryfikacji.

## Pełny wynik testów

```text
npm run test:unit

Test Files  31 passed (31)
Tests       415 passed (415)
Start at    22:45:24
Duration    5.31s
Exit code   0
```

Nowy plik engine2CanonicalFindingPair.test.ts: **29/29 PASS**; obejmuje także 90 kombinacji intent/facet w dwóch testach parity. Pozostałe testy identity, public flow, round-trip, prompt ordering, readiness i legacy przechodzą w pełnym suite.

Pierwszy przebieg miał 414 PASS / 1 FAIL z powodu błędnej ścieżki pola w nowym teście round-trip (engine2State zamiast sessionSnapshot). Test poprawiono; powyżej wynik pełnego ponownego uruchomienia, nie tylko selektywnego retestu.

[Pełny zapis stdout/stderr ostatniego test runu](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-question-subject-contract-2026-09-10/test-unit.log).

`./node_modules/.bin/tsc -b --pretty false`: **PASS, exit code 0**, bez błędów.

[Weryfikacja maszynowo czytelna](/Users/arkadiuszlupierz/dev/makemyideawork/artifacts/engine2-question-subject-contract-2026-09-10/verification.json).

