# MakeMyProblem LPM — etap 1: backend Vertical Slice

Status: zaimplementowany izolowany backend domenowy i trwały adapter SQLite; **bez podłączenia do produkcyjnego API/UI i bez Controllera LLM**. Podstawa: `engine2-runtime-map.md`, `engine2-refactor-audit.md`, `engine2-target-architecture.md`, `engine2-migration-plan.md` oraz doprecyzowania bieżącego zlecenia. Nie zmieniono promptów, płatności, starej strategii ani historycznych sesji.

## 1. Infrastruktura i granica wdrożenia

| Ustalenie | Dowód / konsekwencja |
|---|---|
| Supabase już istnieje: klient administracyjny, SSR/cookies, weryfikacja użytkownika. | `src/lib/server/supabaseAdmin.js:getSupabaseAdmin`, `supabaseServer.js:createSupabaseServerClient`, `server.mjs` wywołuje `auth.getUser()`. Nie potrzeba nowego dostawcy. |
| Cloud save nie jest transakcyjnym repository LPM. | `src/lib/cloudSessions.ts:saveSessionToCloud` robi upsert całego `payload` do `user_sessions`. `supabase.sql` ma własność `user_id`, unique `(user_id,session_id)` i RLS. To nie zapewnia wspólnego CAS snapshotu, oryginałów, event logu i ledgeru. |
| Istnieją też starsze tabele i pliki migracji. | `supabase/migrations/001_sessions.sql` tworzy `sessions/session_state`; nie są nowym repozytorium. Migracje SQL i RPC dotyczą również innych funkcji aplikacji. Samo ich istnienie nie potwierdza wdrożonego schematu ani uprawnień. |
| Obecny MakeMyProblem V2 przyjmuje snapshot klienta. | `api/problem_v2.js` → `problemV2Flow.js` → `readProblemV2Session`; nie ma writerów nowej bazy. |
| Działający lokalny SQLite jest już zależnością. | `package.json`: `better-sqlite3`; `db/db.cjs` używa `data/app.db`. Nowy adapter nie importuje tego połączenia ani starego schematu: otrzymuje osobną ścieżkę pliku. |
| Lokalny Postgres nie był dostępny do testów. | Brak `psql`, `postgres`, Docker i Supabase CLI; brak lokalnego stosu Supabase i dedykowanego bezpośredniego połączenia testowego. Obecność konfiguracji Supabase nie upoważnia do testowania zapisów na produkcji. Nie wykonywano zdalnych zapisów ani migracji. |
| Runtime lokalny różni się od deklarowanego. | Testy: Node 20.19.0, SQLite 3.51.2. `package.json` deklaruje Node 24.x. Natywny adapter wymaga osobnej weryfikacji w docelowym obrazie Node 24. |
| Guest flag nie stanowi uwierzytelnienia serwera. | `src/lib/guest.ts` używa localStorage. Nowa domena nie ufa tej fladze ani przekazanemu `userId`. |

**Decyzja dla tego etapu:** wykorzystano istniejącą bibliotekę SQLite do rzeczywistych transakcji na trwałym pliku, z odseparowanymi tabelami. Jest to adapter dla pojedynczego hosta z trwałym dyskiem, nie zamiennik Postgresa na Vercel. Odrzuca `:memory:` oraz uruchomienie przy ustawionym `VERCEL`. Testy korzystają z osobnych plików tymczasowych, zamykają i otwierają bazę ponownie; pliki usuwane są dopiero po testach.

**Część zależna zatrzymana:** adapter produkcyjnego Supabase/Postgres, nowe tabele/RLS/RPC i HTTP auth gościa. Wymagają wydzielonego środowiska testowego, zatwierdzenia zakresu uprawnień oraz migracji z rollbackiem. Nie dodano sekretów ani niedziałającego adaptera udającego Postgresa. Domena, Gateway i testy SQLite są ukończone niezależnie od tej decyzji.

Zgodnie z dokumentacją [Supabase database functions](https://supabase.com/docs/guides/database/functions) i [RPC](https://supabase.com/docs/reference/javascript/rpc), transakcyjny zapis można umieścić w funkcji bazy. Sekwencja kilku niezależnych wywołań JS `.insert()` nie zastępuje jednej transakcji. Przyszły adapter musi zachować identyczny kontrakt commit/CAS/receipt; może wykonywać operacje asynchronicznie (`RepositoryResult`).

`vercel.json` ustawia **60 s** dla istniejącego `api/problem_v2.js`; konfiguracji nie zmieniono. Faktyczne ograniczenia konta i deploymentu są **UNVERIFIED**. `waitUntil`/`after` nie oznacza trwałej kolejki ani wykonania bez limitu funkcji: [Vercel duration](https://vercel.com/docs/functions/configuring-functions/duration), [Functions API](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package). Nowy slice nie uruchamia pracy po odpowiedzi HTTP ani żadnych wywołań LLM. Przyszły coordinator/outbox/lease pozostaje osobnym etapem.

## 2. Kod i architektura

```mermaid
flowchart LR
  U[Komenda użytkownika] --> G[LpmCommandGateway]
  C[Przyszły adapter Controllera] -->|applyDecision| G
  G --> A[Principal i właściciel]
  A --> R[Repository: transakcja i CAS]
  R --> D[Integralność oraz czysty reducer]
  D --> R
  R --> S[(Snapshot + oryginały + zdarzenia + receipts)]
  S --> O[Odczyt / deterministyczny replay]
```

Moduły są w `src/lib/server/problem-lpm/`:

| Plik | Odpowiedzialność |
|---|---|
| `model.ts` | `problem-lpm-v1`, kanoniczna LPM, typowane dane, operacje, events/receipts/steps. |
| `primitives.ts` | Ścisłe pola i typy, identyfikatory, kanoniczny hash i stabilne ID. |
| `integrity.ts` | Referencje, literalne źródła, legalne struktury/statusy, aktualność dowodów i prerequisites PLAN. |
| `reducer.ts` | Zależności, lokalne symbole, atomowe grupy, częściowy commit, recovery, replay. |
| `auth.ts` | Zweryfikowane principals; konto przez `auth.getUser(token)`, gość przez sekret capability. |
| `repository.ts` | Granica storage z możliwością adapterów synchronicznych/asynchronicznych; reducer transakcji pozostaje synchroniczny i bez sieci. |
| `sqliteRepository.ts` | Rzeczywiste SQL, kontrola właściciela, CAS i idempotencja, odczyty, ochrona append-only. |
| `gateway.ts` | Jedyna aplikacyjna granica komend; odczytuje stan serwera zamiast ufać klientowi. |

`matrix` zawiera tylko `goal`, `claims`, `threads`, `relations`, `planItems`, `strategy` oraz nagłówek wersji/języka. Nie zawiera starych `problemInsights`, `actionPlanDirections`, `actionPlanInputs` ani `exploredAreas`. Potwierdzone inputs są stanem tych samych `planItems`, nie drugim zbiorem.

Poza LPM: oryginalne `sources`, niezmienne `interactions`, techniczny ledger kroków, events i receipts. Nie zaimplementowano jeszcze pakietu kontekstu dla LLM; odczyt repository nie jest gotowym promptem. Historia może rosnąć bez obowiązku przesyłania jej w każdym wywołaniu modelu.

## 3. Rzeczywiście dostępne operacje

Gateway:

- `createSession`: przypięcie `engineVersion`, właściciela, języka i ID z przestrzeni `lpm_`.
- `append_message`: append-only oryginał z zachowaniem spacji, Unicode i nowych linii; opcjonalny link do interakcji oraz wynik skali.
- `review`: użytkownik akceptuje/odrzuca konkretną revision pending claim/goal. Model nie może zapisać review ani zmienić autora źródła.
- `applyDecision`: serwerowe wejście przyszłego Controllera, oddzielone od dispatcherów komend użytkownika. Nie jest publicznym endpointem.
- `prepare_plan`: ponowna kontrola aktualnej oceny i zapis user approval z route, revision, wersjami inputów i hashem podstaw. **Nie generuje Action Planu** i nie wywołuje starego handoffu.
- `read`, `events`, `receipts`: dostęp tylko właściciela.

Operacje delty: `create` i `update` goal, claim, thread, relation, planItem i strategy; `create` interaction. Opublikowane interactions są niezmienne; aktualizacja jest odrzucana. Nie ma operacji usuwania oryginału, swobodnego patchowania snapshotu ani modelowego potwierdzania danych w imieniu użytkownika.

Stany claims: fact/constraint asserted–withdrawn, hypothesis proposed/supported/weakened/rejected. Wątki: potential/active/deferred/closed; zamknięcie wymaga outcome, wznowienie z closed/deferred — jawnego reason i trigger evidence. Backend sprawdza obecność i źródła, nie sens decyzji. Relacje: replacement/data_conflict/contradiction; ich opis i wybór pochodzą z delty, nie z detektora backendu. Zmiana źródeł/kind istniejącej relacji jest niedozwolona; należy jawnie utworzyć inną relację i wycofać poprzednią.

Lokale `{kind, local}` są rozwiązywane do `{kind, id}` przed walidacją. ID pochodzi z `(sessionId, rootStepId, opId)`, nie z losowania podczas redukcji. Nie ma `testsInsightIndex`, priorytetu ID nad indeksem ani zgadywania celu. Dwa zapisy tego samego obiektu w batchu są odrzucane; create powinien zawierać cały stan początkowy, zamiast create+update tego samego obiektu w jednym kroku.

## 4. Integralność i częściowe wyniki

1. Gateway sprawdza wersję silnika i kopertę; repository sprawdza principal/własność przed cache idempotencji.
2. Ta sama komenda i hash zwracają wcześniejszy receipt nawet przy nieaktualnej base revision. Ten sam commandId z inną treścią daje `COMMAND_ID_CONFLICT`.
3. Inna komenda wymaga aktualnej `expectedRevision`; update wymaga także aktualnej revision obiektu.
4. Reducer wyprowadza zależności z referencji, zapisów i deklarowanego `dependsOn`. Uwzględnia odrzucone aktualizacje: konsument nie może zamiast nich użyć starej wersji danych. Jawny `group` może wzmocnić atomowość.
5. Każdy komponent grafu jest atomowy. Zależne claim/thread/question są zapisywane razem lub razem odrzucane. Niezależne komponenty można przyjąć w jednym commit.
6. PLAN zależy od całego zmienianego zbioru danych do oceny, nie tylko od wybranych inputów. Wadliwa relacja zostawia trwały blocker źródeł; nieczytelny zakres blokuje promocje dowodowe szerzej. Blocker usuwa poprawna korekta tej samej operacji, nie jej pominięcie ani zmiana strategy.
7. Osobne `technicalStatus` (`applied/partial/rejected`) i `facilitationStatus` (`complete/needs_recovery/not_requested`). Przyjęta część matrycy bez zaplanowanej interakcji pozostaje `needs_recovery`. Pusty lub porządkujący batch nie usuwa zaległych problemów.
8. `expectation` identyfikuje zaplanowane interakcje. Żadna nie jest generowana heurystycznie. Backend nie publikuje odrzuconego pytania ani pustej wiadomości asystenta.
9. Maksymalnie 3 nowe pytania na `rootStepId`, także łącznie z korektą; backend nie wybiera „najlepszych trzech”. Tożsamość kroku nada przyszły zaufany coordinator, nie treść modelu.
10. Przyjęte operacje mają hash i stabilne ID. Ich ponowienie nie zapisuje drugi raz encji. Próba zmiany przyjętego opId jest odrzucona i nie zmienia przyjętej operacji w zaległe zadanie.

Cytat = dokładny wycinek źródła, zakres UTF-16 `[start,end)`, bez rozcinania pary surrogate. Brak normalizacji spacji, wyszukiwania przybliżonego i sprawdzania entailment. Zastąpione/sporne źródła pozostają w historii; są technicznie niekwalifikowalne jako bieżąca podstawa confirmed input. Backend **nie ocenia podobieństwa pytań**: test jawnie akceptuje dwie identyczne treści o różnych ID.

Limity aktualnej walidacji: 64 operacje/batch, 256 elementów listy, 16 000 jednostek UTF-16/pole tekstowe, ID do 128 znaków. Są to granice techniczne, nie progi eksploracji. Warstwa HTTP, limity całego body i budżet czasu/kosztów LLM pozostają zadaniem integracji.

## 5. Zapis, auth i izolacja

Osobny plik przekazany konstruktorowi `SqliteLpmRepository`; nie ma domyślnego podłączenia do `data/app.db` ani `user_sessions`. WAL, `synchronous=FULL`, foreign keys, busy timeout 5000 ms. `BEGIN IMMEDIATE` obejmuje odczyt aktualnego snapshotu, redukcję, CAS, zapis eventu/oryginału i receipt. Odczyt snapshotu i źródeł ma wspólną transakcję. Busy timeout jest limitem oczekiwania na blokadę SQLite, **nie timeoutem LLM**.

| Tabela | Rola i zabezpieczenia |
|---|---|
| `lpm_sessions` | Owner, niezmienny engineVersion, revision i snapshot bez oryginałów. Owner/version/ID chronione triggerem. |
| `lpm_sources` | Kanoniczne oryginały; zakaz UPDATE/DELETE. |
| `lpm_events` | Sekwencyjne zdarzenia; przyjęte postimages i zaproponowany batch wraz z odrzuceniami w receipt. Zakaz UPDATE/DELETE. |
| `lpm_commands` | Unique sessionId+commandId, hash treści i receipt; zakaz UPDATE/DELETE. |

Repository sprawdza zgodność wyniku redukcji z odtworzeniem eventu. Replay sprawdza tożsamość sesji i ciągłość numeracji; nie wywołuje ponownie LLM ani walidatora semantycznego. Nie ma czasu/zewnętrznego losowania w reducerze. Oryginał występuje również w niezmiennym zdarzeniu jego dodania, co umożliwia pełny replay.

Konto: `authenticateAccount` wymaga poprawnego `getUser(token)`. Gość: losowy sekret 256-bitowy, w bazie jedynie wyprowadzony hash właściciela; publiczny ID sesji nie jest uprawnieniem. Principal to obiekt wystawiony przez moduł auth; przekopiowanie `{verified:true}` go nie zastępuje. Testy trwałości/auth wykonano dla gościa; **nie testowano live Supabase Auth**, cookies, CSRF, expiry ani przepływu odzyskania capability. Z tego powodu nie wystawiono endpointu produkcyjnego.

SQLite jest zaufanym storage serwera; kontrola dostępu jest w repository, nie w RLS. Dostęp administratora do pliku bazy pozostaje poza tą granicą. Retencja/usuwanie danych i rotacja guest capability wymagają osobnego mechanizmu; triggery append-only nie są kompletną polityką retencji.

Izolacja starego kodu: `runProblemV2` odrzuca zadeklarowany `engineVersion`, a `readProblemV2Session` odrzuca wersję LPM oraz przestrzeń ID `lpm_`. Nowe moduły nie importują starych generatorów, routera, heurystyk ani writerów. Stara sesja bez `engineVersion` działa dotychczasową ścieżką. Rollback aktywacji nowego silnika nie konwertuje jego sesji do V2.

## 6. D01–D08, AD-01 i RC-01

| Decyzja | Stan etapu 1 |
|---|---|
| D01 | Jeden Gateway/writer, ownership, prawdziwe transakcje/log/receipts. Trwały coordinator/lease oraz produkcyjny Postgres i cookie guest — później. |
| D02 | Jedna pamięć semantyczna i pending user review. Brak drugiego interpretera/Controllera. Edycja interpretacji wymaga nowego źródła i jawnej aktualizacji; gotowego UI tego procesu jeszcze nie ma. |
| D03 / RC-01 | Standard minimum 3 confirmed inputs plus assessment. Simple 1–2 **oraz** ocena złożoności i wystarczalności LLM, aktualne podstawy i osobna zgoda użytkownika. Liczba facts nie daje readiness. |
| D04 | Jedna kolekcja planItems; współdzielenie źródeł legalne, merge jawny. Odrębność deklaruje model; backend nie wywodzi jej z różnych UUID. |
| D05 / AD-01 | Direct explicit-user importance bez wcześniejszego pytania lub odpowiedź z powiązaniem i kotwicami 1–10, bez progu score. Jest też kontrakt contradiction→input z aktualnymi podstawami. |
| D06 | Częściowe grupy i trwałe recovery. Liczba wywołań/correction/fallback i transport nie są jeszcze implementowane — nie ma żadnego wywołania LLM. |
| D07 | Model rozlicza otwarte/deferred wątki; nie muszą być zamknięte przed PLAN. Brak automatycznej strategii backendu. Niezrealizowany krok recovery nie stanowi sukcesu i blokuje user prepare. |
| D08 | Nowy engineVersion, osobny storage i brak powrotnego importu do starego writera. Publiczny reader/export i przełącznik wdrożeniowy nie są jeszcze podłączone. |

## 7. Testy i ich znaczenie

Polecenia:

```sh
npm run test:unit
npm run test:lpm:integration
npm run build
npm run test:e2e
```

Wynik w tym środowisku:

- **Unit: 906/906, 54 pliki**, w tym **33 nowe testy reducera/integralności**. Zachowano istniejące testy MakeMyIdea, Engine 2 i MakeMyProblem V2.
- **Integration + rzeczywisty storage SQLite: 17/17**. Są to wywołania prawdziwego Gateway/reducera/adaptera, bez mocków repository i bez `:memory:`.
- **Build i kontrola TypeScript: zaliczone.** Prebuild ostrzegał o braku zmiennych `VITE_SUPABASE_*` w środowisku procesu; Vite zgłosił duży istniejący bundle. Build nie dowodzi działania produkcyjnego auth.
- **E2E: nieuruchomione skutecznie.** Playwright przerwał start serwera: `listen EPERM 127.0.0.1:5173`. Nie zmieniono testów ani konfiguracji E2E w celu obejścia ograniczenia.
- **Postgres/Supabase storage: NOT RUN. Live LLM: NOT RUN. Vercel deployment: NOT RUN.**

| Wymagany scenariusz | Pokrycie |
|---|---|
| 1. Utworzenie sesji | Gateway + plik SQLite, owner i engineVersion. |
| 2. Oryginalna wypowiedź | Zachowanie spacji/Unicode, SQL append-only. |
| 3. Claim i thread | Create, pending review, stabilne ID. |
| 4. Thread/outcome | Update/close oraz odrzucenie reopen bez jawnych pól. |
| 5. PlanItem | Candidate; następnie user review, direct importance i confirmed. |
| 6. Pytanie do nowej hipotezy | Lokalny symbol, także question przed create w tablicy; dodatkowo istniejący claim aktualizowany w tym commit. |
| 7. Błędna referencja | Odrzucenie bez pytania/osieroconych obiektów. |
| 8. Częściowe zatwierdzenie | Niezależny thread przy odrzuconym pytaniu, jawne recovery. |
| 9. Odczyt/replay | Zamknięcie i ponowne otwarcie pliku; odtworzenie eventów równe odczytowi. |
| 10. Retry | Utracona odpowiedź, ponowny principal z tego samego sekretu, idempotentny receipt; korekta bez podwójnych interakcji. |
| 11. Konflikt wersji | Dwa rzeczywiste połączenia, odczyt tej samej revision i odrzucony drugi zapis. To test CAS, nie benchmark wieloprocesowego obciążenia. |
| 12. Izolacja | Stary runtime i reader odrzucają nową sesję/ID; nowy snapshot i event log pozostają bez zmian. |

Dodatkowo: wymuszony błąd SQL na ostatnim INSERT ledgeru cofa **snapshot, źródło i event**; pending recovery i blocker relacji przeżywają ponowny odczyt; błędne koperty operacji nie omijają zależności; brak heurystyk powtórzeń; max3 w ramach retry; zakresy UTF-16; skala 1 akceptowana bez arbitralnego progu; aktualizacja źródła unieważnia assessment.

Testy używają ręcznie określonych delty/ocen Controllera. Dowodzą technicznej integralności, nie sensowności diagnozy, odrębności inputs ani skuteczności facylitacji.

## 8. Następny etap i gotowość

**Fundament nadaje się do izolowanego podłączenia realnego Controllera i jego testów na trwałym lokalnym storage. Nie jest gotowy do włączenia produkcyjnego LPM na Vercel.** Podstawą pierwszej oceny są także rzeczywiste transakcje/odczyty/recovery SQLite, nie wyłącznie unit tests.

Przed publicznym wdrożeniem wymagane:

1. Wydzielony Postgres testowy; adapter i pojedyncza atomowa ścieżka commit z CAS/idempotencją. Sprawdzić realne blokady, przerwanie połączenia, lost response i retry. Własność musi być weryfikowana także w docelowej granicy bazy/RPC.
2. Zatwierdzenie osobnego schematu/tabel, RLS/uprawnień i migracji. Rollback: najpierw wyłączenie tworzenia nowych sesji/komend LPM, zachowanie readera i danych; nie drop tabel z aktywnymi sesjami ani konwersja do V2. Rollback DDL najpierw na pustym środowisku testowym. Żadnej produkcyjnej migracji w tym zadaniu.
3. HTTP auth/cookies gościa, CSRF/expiry/recovery, odpowiednie limity body i polityka retencji. Nie mapować wszystkich publicznych komend na `applyDecision`.
4. Coordinator nadający rootStepId, outbox/lease, budżet czasu i maksymalnie dwie generacje łącznie z fallback/correction. Obecny Gateway wykonuje wyłącznie krótkie transakcje; nie wolno trzymać blokady SQL podczas LLM.
5. Obsługa unieważnienia zaległych propozycji po nowej wiadomości, rozstrzygania porzuconych recovery i jawnego zakończenia/nowego kroku przez coordinator. Obecny slice pozwala naprawić wadliwą operację pod tym samym rootStepId, a nie automatycznie zapominać jej po nowej wiadomości. CAS chroni przed commit starej revision.
6. Adapter context packet i rzeczywiste testy sesji/live LLM: ASK/DEEPEN/PROPOSE/CONFIRM/PLAN, jakość odrębności, powtórzenia, „nie wiem”, direct importance, simple. Bez deklarowania powodzenia na podstawie fixture-based tests.
7. Kompilacja/bundlowanie modułów TS w docelowym entrypoint oraz weryfikacja Node 24. Nie podłączono nowego endpointu, UI, płatności ani generatora planu.

Przegląd końcowy ujawnił i objął regresjami: odczyt starej wersji po wadliwym update, pomijanie wadliwej relacji w kolejności grup, rozpoznawanie planowanej interakcji mimo błędnej struktury, trwałość recovery, porównywanie niezmiennych referencji niezależnie od kolejności kluczy JSON po odczycie SQL oraz mieszanie eventów różnych sesji. Pozostałe granice nieweryfikowane wymieniono powyżej; nie są zastąpione mockami.

## 9. Pliki zmienione w tym etapie

Nowe: osiem modułów `src/lib/server/problem-lpm/{model,primitives,integrity,reducer,auth,repository,sqliteRepository,gateway}.ts`; `tests/fixtures/problemLpm.ts`; `tests/unit/problemLpmReducer.test.ts`; `tests/integration/problem-lpm/storage.test.ts`; `vitest.lpm.config.ts`; niniejszy dokument.

Zmodyfikowane: `package.json` (wyłącznie skrypt `test:lpm:integration`); `src/lib/server/makemyproblem-v2/problemV2Flow.js` i `problemV2Session.js` (wyłącznie bramki izolacji engineVersion/ID).

Istniejące wcześniej zmiany w `server.mjs`, `src/App.tsx`, `llm/llmRouter.mjs`, `openaiClient.js`, `vercel.json`, dokumentacji audytu i plikach Engine 2 nie są częścią tego etapu. Nie resetowano ich.
