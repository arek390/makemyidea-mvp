# B4 — trwała diagnostyka atomowości i recovery

Wdrożono wyłącznie B4 dla `problem-lpm-v1`. Diagnostyka jest odczytem faktów technicznych, bez oceny jakości pytań lub kierunków. Nie uruchomiono płatnego API, sesji live ani przeglądarki. Nie rozpoczęto B5.

## Zakres i zmienione pliki

Przeczytano kontrakt docelowy, review oraz raporty B2 i B3. Sprawdzono wskazane zależności: Compiler, B2 admission, reducer/Integrity/final guard, Controller, correction, Gateway/repository/ledger oraz DEV projection/export. Nie wykonano ponownego audytu legacy Engine 2.

| Plik | Zmiana |
|---|---|
| `src/lib/server/problem-lpm/atomicDiagnostics.ts` | Typowane, wersjonowane fakty próby; bounded classifier używający B2; jedna projekcja root-level |
| `src/lib/server/problem-lpm/controllerTypes.ts` | Opcjonalne `Attempt.atomicDiagnostic`, bez nowego lifecycle |
| `src/lib/server/problem-lpm/semanticControllerLedger.ts` | Zapis observation po rozstrzygnięciu faktycznego admission/rejection |
| `src/lib/server/problem-lpm/controllerLedger.ts` | Fakty `not_admitted` dla transportu/stale, w istniejącym finish |
| `src/lib/server/problem-lpm/devProjection.ts` | `atomicDiagnostics` z projekcji backendowej |
| `src/lib/server/problem-lpm/devSessionReport.ts` | Wspólna oczyszczona projekcja eksportu, Markdown/JSON, bezpieczne semantic proposals i istniejące manifesty jako metadane |
| `src/lib/server/problem-lpm/devHttp.ts` | Istniejący uwierzytelniony `GET .../report` zwraca Markdown i JSON jednego snapshotu |
| `dev/lpm-ui/main.tsx` | Wymagane liczniki, rozwijane kroki, pobranie pełnego JSON |
| `dev/lpm-ui/sessionReport.ts` | Pobieranie `.md` albo `.json` |
| `tests/unit/problemLpmAtomicDiagnostics.test.ts` | 11 testów izolowanej klasyfikacji i parity |
| `tests/integration/problem-lpm/atomicDiagnostics.test.ts` | 11 testów Controllera/Gateway/pliku SQLite i eksportu |
| `docs/engine2-lpm-semantic-diagnostics-b4.md` | Ten raport |

Porównanie z hashami plików na początku B4 potwierdziło brak zmian w Compilerze, schemacie/promptach, correction builderze, reducerze, Integrity, repository/storage, legacy Engine 2, MakeMyIdea i produkcyjnym UI. Nie przeprowadzono migracji bazy ani zmiany reguł PLAN lub generatora Action Planu.

## Fakty i trwałość

Każdy zakończony semantic attempt dopisuje `lpm-atomic-diagnostics-1` do istniejącego trwałego wpisu ControllerRun:

- `sessionId`, `rootStepId`, `runId`, `attempt`, `commandId`, `contractVersion`;
- exact `baseRevision`, `matrixRevision`, hash i rozmiar odpowiedzi, hash skompilowanego batcha, wersje grafu i walidacji;
- faza `applied`, `atomic_rejected` lub `not_admitted`;
- pierwotne błędy, graf, own errors, blocked ancestors, pozytywne proof hashes lub powody unknown;
- proposed/knownProposed/accepted/held, pokrycie i budżet pomiaru;
- dostępność przyjętego rezultatu, jego trwałe resultId; `deliveryObserved:null`.

Observation, receipt, event i snapshot zapisuje dotychczasowa transakcja SQLite. Nie ma osobnego writera ani mutowalnych tabel liczników. `applyCommitted` i replay zachowują te fakty. Agregacja czyta aktualne snapshoty trwałych prób, nie sumuje powtarzanych kopii ControllerRun w event logu. Przyszłe zmiany lifecycle nie przepisują historycznego observation.

Retry identycznego commandId wraca z dotychczasowego cache receipts przed CAS i callbackiem. Test sprawdza, że callback ponownej komendy finish w ogóle nie jest wykonywany. Resume zachowuje rootStepId i historyczne fakty; nowy run nie jest nową logiczną decyzją.

Starsze wpisy B3 bez observation mogą dowodzić odrzucenia przez zachowane semantic lifecycle i receipt profilu atomowego. Nie odtwarzamy ich counterfactual proof na późniejszym snapshotcie. Pierwsza odrzucona próba bez observation daje `coverage:unavailable`, `unknownCount:null`; nie zastępuje jej klasyfikacja późniejszej próby. Nie dopisujemy historycznych faktów do bazy.

## Liczniki i outcome

Jednostka agregacji to `(sessionId, rootStepId)`. Stabilny opId identyfikuje slot pod tym root.

| Pole | Definicja |
|---|---|
| `atomicDecisionsRejected` | Distinct roots z co najmniej jednym wykazanym odrzuceniem semantycznego pakietu. Correction/retry nie dodaje decyzji |
| `firstAttemptRejected` | Odrzucenie pierwszej generacji całego root, także gdy później odzyskano decyzję |
| `finalFailure` | Odrzucony root bez accepted result, obecnie zakończony niepowodzeniem lub wymagający recovery; aktywne generowanie nie jest finalFailure |
| `atomicCollateralOperations` | Udowodnione collateral slots pierwszej odrzuconej próby. Kolejne próby nie sumują tego samego kosztu ponownie |
| `atomicCollateralPlanItems` | Subset powyższej baseline: docelowe `candidate` i `confirmed` osobno; jeden slot/status w observation |
| `collateralRecovered` / `collateralStillUncommitted` | Baseline slots faktycznie applied / nadal unapplied w trwałym kroku |
| `atomicRecoverySucceeded` | Distinct rejected roots z późniejszym pełnym przyjęciem; rozbicie `recoveredAutomatic` i `recoveredManual` |
| `unknownDecisions` | Rejected roots bez kompletnego baseline proof. Znane liczniki nie przedstawiają unknown jako udowodnionego zera błędów |

Transport/auth/timeout/stale przed oceną pakietu zapisuje `not_admitted`; nie zwiększa atomic rejection ani atomic recovery. Sukces API jest osobnym faktem `apiSucceeded`, a nie sukcesem facylitacji.

Outcome jest mapowaniem istniejącej historii:

- accepted manifest w pierwszej generacji: `applied_first_attempt`;
- accepted manifest w kolejnej generacji lub jawnym resume: `applied_after_correction`;
- bez przyjęcia, needs_recovery/wygasły running lub superseded z trwałym relation blockerem: `needs_recovery`;
- definitywnie nieaktywny/superseded bez przyjęcia i drogi resume: `failed_without_commit`;
- aktywne generowanie: `outcome:null`.

Accepted history ma pierwszeństwo przed późniejszą flagą superseded rodzica. `awaiting_review` pozostaje statusem wykonania, a nie informacją o gotowości PLAN; projekcja pokazuje osobno `runStatus` i `deliveryType`. Nie zmieniono lifecycle ani limitu dwóch generacji na cykl.

## Klasyfikacja i wspólny kernel

`classifyAtomicOperations` pracuje na exact pre-admission snapshotcie, pełnym Compiler batchu i rzeczywistym admission receipt/grafie. Nie kompiluje fragmentów odrzuconej odpowiedzi.

1. **own_error**: konkretna operacja z własnym błędem rzeczywistej walidacji; także exact schema/compiler field error przypisany jednoznacznie do bindingu. Błąd final guard całej grupy nie jest automatycznie przypisywany wszystkim odrzuconym receipts.
2. **dependency_blocked**: prerequisite closure zawiera wykazany own_error albo jego dependent. Zachowujemy opIds blokujących ancestors i pełne krawędzie, bez odczytania starej wersji zamiast wadliwego update.
3. **atomic_collateral**: prerequisite closure przechodzi `reduceCompiledSemanticDecision → reduceBatch` z `lpm-semantic-admission-1`, włącznie z istniejącym Integrity i final guard. Proof zawiera hash operacji, closure, snapshotu, baseRevision i policy/version.
4. **unknown**: niekompletna kompilacja/graf, niewiarygodna koperta, brak przypisywalnej przyczyny, nieudowodniony ancestor lub wyczerpany budżet. Unknown nie zwiększa known collateral.

Dry batch usuwa wyłącznie etykietę synthetic decision-wide group i obejmuje domknięcie prerequisites. Inne wymagane grupy są zachowane. Profil B2 nadal przyjmuje lub odrzuca całe domknięcie atomowo; nie uruchamiamy legacy admission dla luźnych operacji. `matrix_only` jest neutralną expectation wyłącznie dla dowodu mutation validity, nie dowodem facylitacji lub prezentacji. Identyfikatory, revision, data, prerequisites, durable blockery i final guard pozostają te same.

Actual kernel receipt musi potwierdzać kompletny graf, zgodny z Compiler edges. Globalny błąd koperty bez takiego receipt nie może zostać przepakowany na udane pojedyncze operacje. Własny błąd ma pierwszeństwo nad collateral. Unknown ancestor nie może produkować collateral consumer. Limit pytań jest sprawdzany na pełnym faktycznym zbiorze przez rzeczywiste admission; pytania z wykazanym QUESTION_LIMIT nie stają się poprawne przez symulację pojedynczych pytań.

Domyślny budżet: najwyżej 64 probe, 1024 operacje łącznie w probe oraz 40 ms sprawdzane pomiędzy probe. To synchroniczny, kooperatywny limit czasu; nie przerywa wykonania pojedynczego wywołania reducera. Niewykonane pomiary pozostają unknown. Wynik dry session/receipt jest odrzucany; do ledgeru trafia tylko observation. Nie ma Repository.execute, SQL, API, publikacji ani zmiany rzeczywistego questionCount w probe.

Brak kompletnej kompilacji oznacza brak pozytywnego proof, nawet gdy treść candidate wygląda poprawnie. Rozpoznane own field errors mogą pozostać znane; pozostałe bindings są unknown. Przy niewiarygodnej liczbie operacji `proposed:null`, `unknownCount:null` i `coverage:unavailable`; `knownProposed` pokazuje jedynie rozpoznane tożsamości.

## Brak wpływu na admission i decyzje modelu

Instrumentacja wykonuje się po dotychczasowym rozstrzygnięciu actual admission lub rejection. Nie podmienia jego batcha, receipt, błędów correction, accepted manifestu, statusu run albo delta LPM. Pozytywny dry proof nie autoryzuje osobnego zapisu. Nie wprowadzono częściowych commitów.

`Attempt.atomicDiagnostic` nie trafia do correction ani kontekstu LLM. Test porównuje correction przed i po usunięciu observation i sprawdza rzeczywisty drugi request do adaptera OpenAI z fetch stubem. Test parity porównuje actual receipt/event/session przed i po klasyfikacji oraz sprawdza identyczny kernel dla dokładnej closure, base i profilu.

Na błędzie cała actual delta nadal jest pusta. Odrzucone pytanie nie pojawia się w interactions ani jako accepted result. Poprawny planItem jest trzymany diagnostycznie do correction, bez semantycznego wyboru backendu.

## DEV UI i eksport

Panel korzysta wyłącznie z `projectAtomicDiagnostics` backendu. Pokazuje wszystkie wymagane summary, unknown coverage, rozwijane root details, wszystkie próby i błędy, wynik correction oraz dostępność rezultatu.

`buildLpmSessionExport` daje wspólną serializowalną, oczyszczoną projekcję. `renderLpmSessionMarkdown` renderuje ją; istniejący `/api/lpm-dev/sessions/:id/report` zwraca `{sessionId,markdown,json}` tego samego odczytu. „Kopiuj sesję” kopiuje Markdown; „Pobierz pełny JSON” pobiera nowy eksport backendowy. Nie liczy się metryk w React.

Snapshot, events i receipts są ograniczone do jednej matrixRevision/lastEventSequence. Uwierzytelnienie local owner, kontrola lokalnego origin i dotychczasowa ochrona mutations pozostają aktywne. JSON zawiera LPM, sources/interactions/history, receipts, wersje i telemetry, wszystkie atomic facts, bezpieczne pełne semantic proposals oraz metadane istniejących accepted manifestów. Nie dodano wspólnej projekcji historycznej treści rezultatów B5.

Eksport nie zawiera requestów, system promptów, headers ani raw model/API responses. Semantic proposal jest eksportowane tylko po pełnym parsowaniu zamkniętego kontraktu; malformed schema/JSON pozostaje hash/bytes/errors/unknown. Wspólna redakcja usuwa aktywne klucze, credential/cookie/CSRF, tokeny i Authorization także osadzone w tekstach. Oryginalne sources/evidence w storage pozostają bez zmian; zakresy eksportowanych evidence opisują oryginały.

`resultAvailable` oznacza przyjęty, wersjonowany manifest dostępny do prezentacji. `deliveryObserved:null` jawnie informuje, że ten ledger nie mierzy doręczenia HTTP, wyrenderowania lub przeczytania. Bez B5 nie deklarujemy renderowania historycznych kierunków w rozmowie.

## Testy i wyniki

Wynik końcowy: **204 testy jednostkowe PASS, 106 testów integracyjnych PASS; 1 istniejący TODO dotyczący przyszłej projekcji historycznej B5**. Łącznie 310 PASS. B4 dodaje 22 PASS (11 unit, 11 integration).

Uruchomione:

```sh
npx vitest run tests/unit/problemLpm*.test.ts tests/unit/lpm*.test.ts
npm run test:lpm:integration
npx tsc -p tsconfig.lpm-runner.json --noEmit
npm run check:lpm:ui
npx tsc --noEmit --strict --noUnusedLocals --noUnusedParameters --skipLibCheck --allowImportingTsExtensions --target ES2022 --module ESNext --moduleResolution Bundler --types node tests/unit/problemLpmAtomicDiagnostics.test.ts tests/integration/problem-lpm/atomicDiagnostics.test.ts
```

| Wymagany scenariusz | Dowód |
|---|---|
| Candidate + wadliwe opcjonalne pytanie | Pełna realna kompilacja; duplicate tests Ref odrzuca Integrity; candidate ma closure proof; zero rzeczywistej delta |
| Goal + wadliwy zależny claim | Jawny techniczny graph fixture z zależnością claim→goal; goal collateral, claim own_error. Canonical ClaimData nadal nie ma goal Ref |
| Wadliwy producer/ref + dependent planItem | Typed kernel fixture wykazuje own_error producer i dependency_blocked planItem. Nie sugeruje, że Compiler przepuszcza błędny evidence source |
| Poprawny pierwszy pakiet | File SQLite, jeden accepted manifest, applied_first_attempt |
| Reject + poprawna correction | Ta sama logiczna decyzja; recoveredAutomatic:1, stable slots; jeden zapisany candidate, zero odrzuconych pytań |
| Dwie nieudane próby | Jedno rejection w summary, finalFailure:1, needs_recovery, oba API successes bez accepted facilitation |
| Retry commandId | Cached Controller run i cached rzeczywista komenda finish; callback nie wykonany, niezmienione events/receipts/metryki |
| Restart SQLite | Close/open pliku; dokładnie te same observations/summary, poprawny event replay; manual recovery pod tym samym root |
| Globalna błędna koperta | Unknown, unknownCount:null; brak partial commit i brak produkowania closure proof z niepełnego grafu |
| Niezależna operacja z własnym final guard | Update claim unieważniający wcześniej legalny confirmed: own_error z final guard, nie collateral |
| Candidate zatrzymany atomowością | Pozytywny dowód na realnej podstawie; first rejection baseline i recovered/stillUncommitted |
| Confirmed z nieaktualną podstawą | Replacement/currentness graph i B2 blokują promocję; brak confirmed collateral |

Dodatkowo: pozytywny confirmed collateral liczony osobno od candidate, globalny relation blocker nigdy nie jest czyszczony w dry, kontrola probe budget, starsze B3 observations bez backfill, niezmienność historycznych facts, parity kernelu i niezmieniony correction/context, wspólne dane UI/MD/JSON, redakcja sekretów oraz właścicielska kontrola HTTP.

Dwa testy technicznych błędów na typed operation fixtures celowo dotyczą kernelu. W rzeczywistym Compilerze nierozwiązywalne source/ref może zatrzymać kompilację wcześniej; integracja sprawdza wtedy own field error i unknown dla nieudowodnionych elementów, bez fałszywego collateral. Testy Compilera/dry-run same w sobie nie są dowodem commitu; testy integracyjne używają rzeczywistego pliku SQLite i istniejącego Gateway.

## Przykład odrzuconego kroku

Przypadek z testu integracyjnego: istniejące basis/thread, PROPOSE tworzące candidate i strategy, opcjonalne pytanie z dwukrotnym wskazaniem tego samego claim. Dwie identycznie błędne próby:

```json
{
  "summary": {
    "atomicDecisionsRejected": 1,
    "firstAttemptRejected": 1,
    "finalFailure": 1,
    "atomicCollateralOperations": 2,
    "atomicCollateralPlanItems": { "candidate": 1, "confirmed": 0 },
    "collateralRecovered": 0,
    "collateralStillUncommitted": 2,
    "atomicRecoverySucceeded": 0,
    "lastDecisionStatus": "needs_recovery"
  },
  "root": {
    "outcome": "needs_recovery",
    "correctionPerformed": true,
    "correctionResult": "rejected_or_unavailable",
    "coverage": "complete",
    "unknownCount": 0,
    "resultAvailable": false,
    "deliveryObserved": null,
    "attempts": [
      { "attempt": 1, "apiSucceeded": true, "proposed": 3, "accepted": 0, "held": 3 },
      { "attempt": 2, "apiSucceeded": true, "proposed": 3, "accepted": 0, "held": 3 }
    ],
    "operations": [
      { "kind": "interaction", "classification": "own_error", "code": "DUPLICATE_REFERENCE" },
      { "kind": "planItem", "classification": "atomic_collateral", "planStatus": "candidate" },
      { "kind": "strategy", "classification": "atomic_collateral" }
    ]
  }
}
```

To skrót pełnej projekcji: rzeczywiste fakty zawierają session/root/run/command IDs, revision, ścieżki, graf, proof hashes i wszystkie błędy. Nie jest surowym kształtem odpowiedzi endpointu. Licznik collateral nie wynosi cztery po drugiej próbie; punkt odniesienia pozostaje pierwszy rejection. Udana późniejsza korekta tego przypadku daje recovery:1 i applied_after_correction, bez nowego logical root.

## Pozostałe zależności B5 i UNVERIFIED

B5 pozostaje niezaimplementowane: wspólna projekcja przyjętych historycznych rezultatów z dokładnymi entity versions/order, podłączenie tej historii do kontekstu i renderowania kierunków/nextAction w DEV/CLI. Zachowano istniejący B3 guard wymagający B5 dla dalszej tury po rezultacie innym niż pojedyncze pytanie. Nie obchodzimy go diagnostyką.

UNVERIFIED:

- jakość decyzji/facylitacji rzeczywistego modelu; testy używają odpowiedzi offline i nie dowodzą jej poprawy;
- rzeczywiste wyrenderowanie panelu i pobranie pliku w przeglądarce; nie uruchomiono browser E2E ani serwera Vite;
- doręczenie HTTP i przeczytanie accepted result przez użytkownika; jawnie null;
- koszt/latencja synchronicznego dry-run na bardzo dużych sesjach; limit czasu jest kooperatywny, nie twardym przerwaniem pojedynczego kernelu;
- działanie w środowisku produkcyjnym; zmiany eksportu dotyczą wyłącznie lokalnego istniejącego DEV API.

Na tym etapie zatrzymano pracę. Żaden nowy live test ani B5 nie został rozpoczęty.
