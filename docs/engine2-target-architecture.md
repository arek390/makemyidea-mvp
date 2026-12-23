# MakeMyProblem — docelowa architektura facylitacji

Status: **PROJEKT DO ZATWIERDZENIA — bez implementacji**. Punkt odniesienia: kod roboczy i przeczytane w całości [runtime map](engine2-runtime-map.md) oraz [refactor audit](engine2-refactor-audit.md). Plan przejścia i mapowanie wszystkich M01–M32: [engine2-migration-plan.md](engine2-migration-plan.md). Nazwy nowych komponentów poniżej są granicami odpowiedzialności, nie utworzonymi modułami.

## 1. Decyzja nadrzędna i różnice względem audytu

Jedynym stanem semantycznym sesji będzie **Living Problem Matrix (LPM)**, odtwarzalna z trwałych zdarzeń. **LLM Strategy Controller** proponuje przyrostowe zmiany i następny krok rozmowy. **Backend Integrity Layer** sprawdza integralność, uprawnienia i jawne zasady produktu; nie dobiera pytań ani strategii. UI jest projekcją zatwierdzonej wersji LPM i historii, bez własnych napraw semantycznych.

LPM **zastępuje**, a nie uzupełnia `problemInsights`, `exploredAreas`, `actionPlanDirections`, `actionPlanInputs`, `inputCollection`, panelową semantykę `questions/currentQuestionIds` i rozproszone tablice relacji. Oryginały wiadomości, rejestr zdarzeń oraz ledger operacji pozostają osobnymi warstwami technicznymi. Odczytowe widoki kompatybilności mogą istnieć przejściowo, ale nie mają setterów ani niezależnej trwałości.

### Sprawdzone zależności i AUDIT_DELTA

| Ustalenie z aktualnego kodu | Wpływ na projekt |
|---|---|
| **AUDIT_DELTA AD-01:** podsumowanie audytu, pkt 7, zbyt szeroko opisuje obowiązek wcześniejszego pytania. `validateDirection` dopuszcza tekstowy `importanceEvidence` bez pytania; ograniczenie powiązania dotyczy zwłaszcza odpowiedzi liczbowej. `admitActionPlanOutput` rejestruje `already_user_backed`; pruning usuwa tylko **nowe candidate**, nie confirmed. [A:20–35,121–140](../src/lib/server/makemyproblem-v2/problemV2ActionPlanInputs.js#L20-L35), [G:200–207](../src/lib/server/makemyproblem-v2/problemV2Facilitator.js#L200-L207). | Zachować bezpośrednią ścieżkę user-backed. Nie projektować wymogu pytania dla każdego kierunku. M19–M21 i test akceptacyjny muszą obejmować oba warianty. Nie przepisano historycznego audytu. |
| **REQUIREMENT_CHANGE RC-01, nie AUDIT_DELTA:** `applyInputCollection` obecnie nie wymaga 3 inputs; wyjątek simple wymaga 1–2. Live schema i UI eksponują tylko sufficient_for_plan. [A:185–205](../src/lib/server/makemyproblem-v2/problemV2ActionPlanInputs.js#L185-L205), [G:15–32](../src/lib/server/makemyproblem-v2/problemV2Facilitator.js#L15-L32), [Page:134–137](../src/makemyproblem-v2/ProblemV2Page.tsx#L134-L137). | Nowe minimum 3 to jawna reguła z bieżącego zlecenia. Osobna ścieżka simple ma być rzeczywiście osiągalna. Nie nazywać zmiany „zachowaniem obecnego progu”. |
| `resolveSource` wymaga literalnego, jednoznacznego cytatu i wyklucza całe wiadomości no_information/clarification; router mimo skipPreprocess normalizuje whitespace. [E:10–46](../src/lib/server/makemyproblem-v2/problemV2Evidence.js#L10-L46), [R:284–287,356](../llm/llmRouter.mjs#L284-L287). | Oryginały bez normalizacji; jednoznaczne zakresy cytatów. Rozdzielić brak wiedzy od dowodu technicznego na poziomie fragmentu/roli dowodu, nie zniszczyć wypowiedzi mieszanej. |
| Kolejność relations → insights → inputs → panel → pruning → readiness jest w jednym `facilitateProblemV2`; błędy relacji blokują całą grupę admission. [G:195–220](../src/lib/server/makemyproblem-v2/problemV2Facilitator.js#L195-L220), [E:125–145](../src/lib/server/makemyproblem-v2/problemV2Evidence.js#L125-L145). | Zastąpić referencjami i zależnościami między operacjami, bez zależności kierunku od pojemności panelu. |
| `runProblemV2` przyjmuje snapshot klienta; `read` i Page `loadSession` naprawiają statusy; pending/error częściowo po commit; prepare_plan ufa fladze. [F:14–20,24–98,129–165](../src/lib/server/makemyproblem-v2/problemV2Flow.js#L14-L98), [S:24–99](../src/lib/server/makemyproblem-v2/problemV2Session.js#L24-L99), [Page:9–19,74–107](../src/makemyproblem-v2/ProblemV2Page.tsx#L74-L107). | Konieczny jeden serwerowy writer, wersje, trwałe operation receipts, jawny częściowy wynik i ponowna walidacja handoffu. |
| Native client i wspólny transport istnieją; facilitation 45 s, primary25/fallback15/reserve5, request ceiling60; interpreter/clarifier odrębne35. [T:6–67](../src/lib/server/makemyproblem-v2/problemV2FacilitationTransport.js#L6-L67), [L:23–40](../src/lib/server/makemyproblem-v2/problemV2Llm.js#L23-L40). | Zachować ograniczony transport, nie doklejać kolejnych niezależnych timeoutów. Rezerwacja czasu musi objąć correction i trwały commit. Limity wdrożenia wymagają pomiaru przed uruchomieniem. |
| UI ma oddzielny komponent `ProblemV2Readiness`; generator zwraca tylko handoff. [Readiness:1–15](../src/makemyproblem-v2/ProblemV2Readiness.tsx#L1-L15), [handoff:7–21](../src/lib/server/makemyproblem-v2/problemV2PlanHandoff.js#L7-L21). | Zaprojektować osiągalne standard/simple i uczciwy status „kontekst gotowy”; nie udawać istniejącego generatora planów. |

Pozostałe sprawdzone zależności są zgodne z audytem. Nie wykonano nowego pełnego audytu repo ani weryfikacji usług produkcyjnych. Niepewności audytu pozostają bramkami migracji.

## 2. Granice komponentów i trwałości

```mermaid
flowchart LR
  U[UI: komenda + commandId + revision] --> B[Command gateway: auth / dedup]
  B --> J[Trwała operacja i wiadomość]
  J --> C[Context builder: ograniczona projekcja]
  C --> L[LLM Strategy Controller]
  L --> I[Backend Integrity Layer]
  I -->|poprawne grupy| TX[Atomowy zapis zdarzeń + LPM + receipt]
  I -->|błąd techniczny, budżet| L
  TX --> UI[UI: revision + zmiany + status operacji]
  TX --> C
  TX --> P[Plan gate i zamrożony handoff]
```

| Komponent | Właściciel decyzji i zakres |
|---|---|
| Command gateway / operation coordinator | Backend: autoryzacja, command identity, concurrency, deadline, kolejka, odczyt statusu. Nie interpretuje tekstu. |
| LPM reducer / repository | Backend: jedyna droga zastosowania dopuszczonych operacji; transakcja zdarzenia + aktualny snapshot + receipt. Wynik replay musi być identyczny. Snapshot jest cache stanu wynikającego z logu, nie drugim modelem problemu. |
| Context builder | Backend: projekcja wersji, literalne źródła, jawne limity i zakres pominiętych danych; dobór identyfikatorów wskazanych przez strategię i zależności. Nie ocenia wartości tematów. |
| LLM Strategy Controller | Jedyny semantyczny właściciel ekstrakcji, hipotez, wątków, novelty, kierunków, importance i oceny wystarczalności. Może mieć etap intake/review i etap decision, ale oba używają tej samej LPM i jednego zestawu reguł. |
| Backend Integrity Layer | Walidacja §6. Nie zmienia tekstu, kolejności pytań ani kierunku zaproponowanego przez LLM, żeby „naprawić” strategię. |
| UI projection | Chat po lewej, diagnostyka po prawej u góry, aktualna wiedza/wątki po prawej niżej. Paginacja historii nie zmienia statusu pytania lub wątku. |
| Model adapter / telemetry | Transport neutralny wobec semantyki; dokładny prompt/context, kontrolowany fallback, kompletne attempts/costs. Parametry dostawcy są szczegółem adaptera. |

**Rekomendacja do zatwierdzenia:** trwałość po stronie serwera w transakcyjnej bazie; oddzielny rejestr oryginałów, zdarzeń i operacji oraz odtwarzalny snapshot. Bez osobnego brokera event-sourcing na start. Trwała kolejka/outbox w tej samej bazie i wykonawca z lease pozwalają przetrwać timeout przeglądarki; nie wolno zakładać wykonywania obietnic po zakończeniu funkcji Vercel. Konkretny storage/worker i model dostępu gości są decyzją D01, nie istniejącą infrastrukturą V2.

## 3. Kanoniczna Living Problem Matrix

Mały zamknięty zestaw typów, bez dowolnego grafu i bez kopiowania tych samych treści do kilku kolekcji. Rozdział kandydatów i potwierdzonych inputs jest widokiem **jednej** kolekcji, a nie dwoma rejestrami.

| Pole / rekord | Minimalna zawartość i semantyka |
|---|---|
| Nagłówek | sessionId, schemaVersion, matrixRevision, lastEventSequence, language. Revision aktualizuje tylko reducer. engineVersion przypięty do sesji poza decyzjami LLM. |
| `goal` | Krótkie sformułowanie celu i kryterium sukcesu, sourceRefs oraz stan review użytkownika. Zmiana celu jest wersjonowaną operacją, nie dopisaniem konkurencyjnego celu. |
| `claims` | id, kind=fact/constraint/hypothesis, statement, evidenceRefs z rolą support/counterexample, status. Fakt oznacza informację użytkownika, nie obiektywnie dowiedzioną prawdę. Status hipotezy: proposed/supported/weakened/rejected; dla fact/constraint: asserted/withdrawn. Wspólne review: pending/accepted/rejected, gdy przedstawiono kartę użytkownikowi. Typ określa dozwolone statusy. |
| `threads` | id, focus (czego chcemy się dowiedzieć), status=potential/active/deferred/closed, linkedEntityIds, outcome (co ustalono, czego nie wiadomo), outcomeEvidenceRefs, reopenReason i triggerRefs przy wznowieniu. Outcome to wynik analizy LLM, a nie lista dawnych pytań. |
| `relations` | id, kind=replacement/data_conflict/contradiction, endpoints oraz evidenceRefs, reason, status=open/resolved/withdrawn, resolutionRefs. Data conflict to niespójne informacje, contradiction to konflikt wymagań/trade-off — nie synonimy. Zastąpienie nie usuwa oryginalnego dowodu. |
| `planItems` | id, target (CO wymaga działania), basisRefs (claims/relations), threadIds, status=candidate/confirmed/deferred/withdrawn/merged, importance, distinctnessReason, mergedInto opcjonalnie. Kandydat jest już zalążkiem ActionPlanInput; nie potrzebuje oddzielnego actionPlanDirection. Confirmed oznacza dopuszczony input, nie gotowe rozwiązanie ani zadanie wykonawcze. |
| `planItems.importance` | Dla kierunku: source=explicit_user/anchored_answer, evidenceRefs, semanticDecision=important/not_now/unclear, krótki reason; w anchored_answer również confirmation request ID i score 1–10. Brak progu „wynik ≥ X”. Dla wejścia wynikającego z aktualnej sprzeczności oznaczenie tej podstawy, bez wymyślania odpowiedzi użytkownika. |
| `strategy` | mode=ASK/DEEPEN/PROPOSE/CONFIRM/PLAN, focusThreadIds, reason, expectedProgress, observedProgress od ostatniego kroku, unresolvedNeeds, lastDecisionId. Tylko aktualna decyzja; poprzednie w logu. Zawiera także ewentualną ocenę planu: route standard/simple, selectedInputIds, distinctness assessment i remaining-issues disposition. |

Każdy rekord ma stabilne ID, revision ostatniej zmiany i odwołanie do zdarzenia/proweniencji. Backend wylicza `evidenceValidity` (valid/disputed/superseded/missing/review_required) z literalnych referencji i **już przyjętych** relacji; nie przechowuje konkurencyjnej prawdy jako kolejnego statusu semantycznego. LLM może rozważać historyczne hipotezy, ale nie promować nieaktualnych dowodów jako aktualnych podstaw planu.

### Oryginały, interakcje i log — poza pamięcią roboczą

- **Evidence store:** niezmienne user messages i jawne user edits/confirmations jako osobne rekordy o określonym typie, autorze i czasie. Cytat odwołuje się do sourceId + zakresu znaków w oryginale + dosłownej treści; wspólna konwencja indeksowania ma być sprecyzowana i testowana dla Unicode przed implementacją. Backend porównuje wycinek znak po znaku, nie normalizuje whitespace. Powtarzający się cytat jest jednoznaczny dzięki zakresowi. Tekst wygenerowany przez LLM nie jest oryginalnym dowodem.
- **Event log:** przyjęte polecenia użytkownika, decyzje review, operacje LPM, zmiany statusów interakcji, wersje strategy, operation receipts i referencje do prób LLM. Append-only z wyjątkiem kontrolowanej retencji/usunięcia danych użytkownika. Nie wysyłamy całego logu do modelu.
- **Interaction records/projection:** id pytania, treść, threadId, testowane entityIds, intencja, expectedInformationGain, znaczeniowa ocena novelty, confirmation anchors, odpowiedzi i outcome. Tworzone raz przez zaakceptowaną operację; odpowiedzi dopisywane, tekst starego pytania nieprzepisywany. Widok open/answered/withdrawn odtwarzany z logu. Nie zawiera alternatywnych facts/hypotheses.
- **Operation ledger:** commandId, payload hash, base/result revision, status, applied/rejected opIds, model attempts, koszt nullable. To mechanizm wykonania, nie stan strategii.

Nie należy wprowadzać statusu „fact confirmed”, który automatycznie wynika z accepted summary. Zatwierdzenie karty oznacza „tak rozumiem swoją wypowiedź”; każda informacja nadal zachowuje oryginalne źródło i może zostać skorygowana. Edycja użytkownika staje się nowym źródłem, nie podmianą dawnego cytatu.

## 4. Przyrostowe aktualizacje, referencje i obieg jednej wypowiedzi

Model zwraca **delta**, nie pełną LPM. Słownik operacji domenowych: create/update claim, set goal, create/update thread, add/resolve relation, create/update/merge planItem, propose interaction, record interaction outcome, set strategy. Usuwanie oznacza jawne wycofanie/scalenie z zachowaną historią. Nie dopuszczamy ogólnego JSON Patch do dowolnej ścieżki ani nadpisania całej kolekcji.

Każda operacja: lokalny opId, targetRef (istniejące ID **albo** symbol lokalnego create), wersja oczekiwana, zmieniane pola, wymagane referencje i dependencies. Jedna forma referencji zamiast pary `testsInsightId/testsInsightIndex`. Backend rezerwuje stabilne ID dla lokalnych create w receipt danej operacji; próba korekty korzysta z tej samej mapy. Żadnych indeksów zmieniających znaczenie po filtracji tablic.

1. Backend przyjmuje user command idempotentnie, utrwala oryginał i oznacza ocenę planu jako wymagającą sprawdzenia dla nowej wersji. Czasowo wyłącza generowanie planu do zakończenia analizy; sama prośba o wyjaśnienie nie kasuje poprzedniej decyzji.
2. Controller w trybie intake rozpoznaje znaczenie fragmentów, proponuje claims/goal i ewentualne karty review. Nowe wymagające review interpretacje są **pending proposals**, nie drugim zbiorem zaakceptowanych faktów. Nie może sam zaakceptować karty w imieniu użytkownika. Wersja docelowa zachowuje możliwość accept/change/reject; usunięcie tego UX wymaga osobnej decyzji D02.
3. Przy clarification powstaje wyjaśnienie istniejącego pytania bez automatycznego answered/closed. „Nie wiem” zapisuje outcome unavailable, „nie” może być negatywnym faktem, „chcę rozwiązania” intencją zmiany sposobu rozmowy. To ocena LLM, także dla wypowiedzi mieszanych; backend nie parsuje słów kluczowych.
4. Po rozstrzygnięciu review Controller wybiera dowolną strategię i proponuje zmiany LPM wraz z interakcją. Jeśli review nie jest potrzebne, może zrobić to w tym samym wywołaniu. Pending review blokuje awans zależnych danych do confirmed/PLAN, nie wymusza utraty wiadomości.
5. Integrity waliduje, stosuje bezpieczne grupy i ewentualnie uruchamia ograniczoną korektę (§6). UI otrzymuje jedną wersjonowaną projekcję i operation receipt, w tym informację o częściowym wyniku.
6. Odpowiedź użytkownika na historyczne pytanie to nowa wiadomość z poprawną referencją; nie wznawia automatycznie wątku ani nie przepisuje starego statusu. LLM decyduje, czy nowe informacje uzasadniają otwarcie wątku.

Powstanie hipotezy i pytania w tym samym kroku: create claim `new:h1` → propose question tests=`new:h1`. Jeżeli create jest poprawne, mapowanie zostaje zachowane; jeżeli nie, pytanie jest blocked_dependency. Aktualizacja istniejącego insightu używa jego ID, a pytanie wskazuje to samo ID i wymagany rezultat aktualizacji, jeśli od niego zależy. Brak istniejącego ID nigdy nie jest interpretowany jako polecenie create.

## 5. Strategy Controller i znaczeniowa kontrola powtórzeń

| Strategia | Co ma zmienić i co może zwrócić |
|---|---|
| ASK | Otworzyć istotną niewiadomą; 0–3 pytania, cel pozyskania informacji i powiązany wątek. Przy 0 — wyjaśniony następny krok, nie pusta wiadomość. |
| DEEPEN | Pogłębić istniejący wątek lub przetestować hipotezę; wskazać różnicę wobec znanych odpowiedzi i oczekiwany nowy wynik. |
| PROPOSE | Przekształcić wiedzę w nazwane cele pracy, utworzyć/połączyć planItems. Może zakończyć się przedstawieniem kierunków bez pytania. |
| CONFIRM | Potwierdzić znaczenie kierunku na podstawie wypowiedzi albo poprosić o ocenę z opisanymi kotwicami 1 i 10. Wykorzystuje istniejący kandydat, nie tworzy duplikatu kierunku. |
| PLAN | Zsyntetyzować odrębne inputs, wybrać standard/simple, jawnie rozliczyć otwarte zagadnienia i zaproponować gotowość. Nie uruchamia sam generatora; użytkownik zatwierdza przejście. |

To etykiety celu kroku, nie automat ASK→DEEPEN→PROPOSE→CONFIRM→PLAN. PROPOSE może wynikać z pierwszej wypowiedzi. PLAN może wrócić do DEEPEN po korekcie celu. Pytanie confirmation może towarzyszyć propozycji, ale candidate pozostaje, nawet jeżeli pytania jeszcze nie zadano. Sprostowanie i wyjaśnienie to akty dialogowe w bieżącej strategii, nie wymuszona szósta strategia.

**Maksymalnie 3 nowe pytania na logiczny krok**, łącznie z importance, review pytań i ewentualną korektą LLM. Karty accept/change/reject interpretacji nie są nowymi pytaniami eksploracyjnymi. Limit dotyczy nowych interakcji, nie liczby wszystkich historycznych/open pytań. Backend nie wybiera „najlepszych trzech” z czterech; blokuje grupę nowych pytań do korekty, zachowując niezależne zmiany wiedzy. Nie ma minimalnej liczby pytań. Retry i manual resume zachowują rootStepId oraz licznik już opublikowanych pytań; nie otwierają nowego limitu trzech dla tej samej decyzji.

Przed zadaniem pytania Controller porównuje jego **zamierzoną informację** z outcome wątku, wcześniejszą intencją pytania, odpowiedziami i ostatnimi zmianami. Krótko zapisuje: co już ustalono, co nowego pytanie ma wnieść, na jakich nowych danych opiera powrót. Nie ma backendowej miary podobieństwa, embedding threshold, dedup po tekście ani zakazu powrotu do tematu.

Przykład: po odpowiedzi „nie” na dostępność modelu/symulacji nie pytać ponownie, czy użytkownik ma symulację. DEEPEN może pytać o dostępny pomiar referencyjny, jeżeli zmienia to możliwą drogę oceny siły. Nowa informacja „otrzymaliśmy wyniki MES” uzasadnia ponowne otwarcie wątku symulacji. Po „nie wiem” brak wiedzy staje się wynikiem, nie dowodem na nieistnienie zjawiska.

Backend sprawdza obecność uzasadnienia i istnienie wskazanych referencji; **nie ocenia jego przekonującej treści**. Rozpoznawanie semantycznych powtórzeń pozostaje mierzalnym ryzykiem modelu. UI pozwala zgłosić powtórzenie; feedback trafia do Controller i benchmarku, nie do heurystycznej blokady tematu. Zamknięcie thread wymaga outcome, ponowne otwarcie — reason i trigger; powód jest oceniany przez LLM, nie kod.

## 6. Backend Integrity Layer: zamknięty katalog odrzuceń

Właściciel semantyki nie może przez deltę zmieniać uprawnień, role/source author, commandId, revision, kosztów, dokonanych user approvals ani backendowego readiness receipt.

| Kategoria / dozwolony powód odrzucenia | Zakres i granica |
|---|---|
| Malformed envelope / unsupported schema / resource limit | Nieparsowalny JSON lub niezaufane operation identity uniemożliwia zastosowanie całości. Błędna pojedyncza op w poprawnej kopercie nie psuje niezależnych op. Jedna wersja kontraktu, bez live 6/8/10-field compatibility. |
| Forbidden / wrong owner / cross-session ref | Brak ważnego prawa do sesji, źródła lub operacji; źródło z innej sesji; próba zapisania user confirmation przez model. Cały nieuprawniony request odrzucony przed LLM. |
| Unknown/mistyped reference / unresolved local symbol | ID nie istnieje, zły typ celu, niedopuszczalny cykl zależności, nieprzyjęta operacja tworząca cel. Backend nie zgaduje celu i nie zamienia update w create. |
| Quote mismatch / ambiguous location / wrong source role | Zakres poza oryginałem, tekst inny niż wycinek, brak źródła; LLM summary podane jako user evidence. Wypowiedź „nie wiem” może dokumentować outcome, nie udowadniać twierdzenia technicznego. Role użycia dowodu są jawne; backend nie bada entailment cytatu. |
| Stale / disputed / superseded evidence | Promocja do aktualnego confirmed input używa dowodu oznaczonego tak przyjętymi relacjami. W analizie historycznej te źródła nadal są dostępne. Nie zakazujemy rozważania nieaktualnej hipotezy. |
| Version conflict / illegal structural transition | Niezgodne baseRevision/targetRevision, dwa różne zapisy tego samego pola w jednej grupie, zmiana niezmiennego source, brak wymaganego pola dla stanu. Zamknięcie wątku z kompletnymi referencjami nie jest odrzucane „bo za wcześnie”. |
| Duplicate operation / reused command ID | Ten sam ID+hash zwraca poprzedni receipt; ten sam ID z innym payload→conflict. **Tożsamość wykonania, nie podobieństwo pytań.** |
| Question count / missing protocol fields | >3 nowych pytań w kroku; brak thread/intent lub wymaganych anchors. Cała zależna grupa interakcji do korekty; bez sortowania według oceny backendu. Brak pola expected gain to błąd struktury; niska wartość gain nie jest powodem reject. |
| Unsupported confirmation | Brak user evidence/linked confirmation dla deklarowanej ważności; score nie mieści się w skali, odpowiedź liczbowa do innego kierunku, anchors niekompletne. Brak progu ważności, brak inferencji z tonu wypowiedzi przez kod. |
| Plan prerequisites | Niespełnione jawne warunki §7, nieaktualna wersja assessment/handoff, niepotwierdzone wymagane dane. Backend odrzuca PLAN request, nie wymyśla zastępczej strategii. |
| Unsafe partial application | Nie da się udowodnić niezależności technicznej grupy od błędnej operacji (np. nie wiadomo, które źródło miało być zastąpione). Wstrzymanie zależnych promocji; zachowanie niezależnej historii i poprawnych zmian. |

Niedopuszczalne powody: „pytanie zbyt podobne”, „za mało eksploracji”, „ten kierunek słaby”, „unresolved issue ma zawsze pierwszeństwo”, „wątek nie powinien być zamknięty”, „candidate nie ma miejsca na panelu”. Takie decyzje należą do LLM/użytkownika. Sanitizacja renderowania i reguły dostępu nie są oceną jakości pytania.

### Częściowe zastosowanie i jedna korekta techniczna

1. Po walidacji koperty backend buduje graf zależności z **rzeczywistych** referencji i zapisów. `dependsOn` modelu może go rozszerzyć, ale nie ukryć zależności. Create+reference, aktualizacja evidence+promocja, merge źródeł+input count oraz readiness+handoff są odpowiednio grupowane.
2. W spójnej grupie wszystkie wymagane operacje przechodzą albo żadne. Niezależne poprawne grupy mogą być zapisane atomowo razem z receipt i nową revision. Nie ma globalnego rollbacku za dowolny relationError. Gdy błędna relacja wskazuje źródło, backend wstrzymuje korzystające z niego promocje; gdy nie da się określić zakresu, wstrzymuje promocje dowodowe z danej odpowiedzi, bez cofania poprawnych niezależnych faktów/wątków.
Nierozstrzygnięty wpływ błędnej korekty zapisuje się trwale jako techniczny blocker w operation ledger, z referencjami do zagrożonych źródeł (lub zakresem całej odpowiedzi, jeśli nie da się go zawęzić). Nie znika po reload, timeout ani zmianie strategy. Usuwa go dopiero przyjęta korekta albo jawne rozstrzygnięcie źródeł w późniejszej operacji; samo pominięcie wadliwej op nie odblokowuje PLAN.

3. Receipt wylicza applied/rejected/blocked/deferred opIds, powody i mapę lokalnych ID. UI publikuje wyłącznie przyjęte interakcje. Tekst odnoszący się do odrzuconego obiektu należy do tej samej grupy albo czeka na korektę; nie publikujemy swobodnego komunikatu twierdzącego, że cały patch został zapisany.
4. **Najwyżej jedna automatyczna korekta**: ten sam Controller dostaje nową revision, niezmienione źródła, receipt oraz wyłącznie wadliwe/dependent op do poprawienia. Przyjętych op nie wolno zmieniać w ramach korekty; ich ponowienie jest idempotentne. Zmiana intencji lub nowa eksploracja to następny krok, nie ukryty retry.
5. Po kolejnym błędzie albo wyczerpaniu budżetu poprawna część pozostaje; stan `needs_recovery` z wyjaśnieniem i możliwością wznowienia. Nie tworzymy pustego assistant message ani pytania szablonowego. Użytkownik może dopisać informację lub jawnie ponowić pozostałą część; nowa wiadomość unieważnia stare nieprzyjęte propozycje, nie przyjęte op.

### Idempotencja, współbieżność i transport

- `(sessionId, commandId)` unikalne w trwałym ledger; `(operationId, opId)` unikalne w zastosowanych zdarzeniach. Ten sam retry nie generuje kolejnego pytania, wpisu ani nowego kosztu, gdy wynik już istnieje.
- Commit zdarzeń, LPM revision i receipt w jednej transakcji z compare-and-swap. Stary wynik LLM nie jest scalany „na oko”; dostaje conflict i musi zostać przeliczony dla nowej wersji. Publiczne czytanie niczego nie migruje ani nie zapisuje.
- Rezerwacja numeru próby następuje w ledger przed requestem do dostawcy, aby crash nie zerował limitu dwóch. Lease wykonawcy i fencing token blokują commit spóźnionej próby po przejęciu operacji. Po awarii procesu w trakcie zewnętrznego requestu możliwe jest ponowne wywołanie dostawcy: gwarantujemy jednokrotne **zastosowanie**, nie nieosiągalne bez wsparcia dostawcy exactly-once naliczenie kosztu.
- Domyślna propozycja: zachować 45 s na cykl decyzyjny, w tym rezerwę 5 s na commit/zwrot oraz limity prób 25/15 s. **Maksymalnie dwie próby generacji łącznie**: podstawowa + albo timeout fallback, albo correction, albo kontynuacja po żądaniu dodatkowego kontekstu. Bez automatycznego trzeciego call. Każdy kolejny call używa pozostałego wspólnego budżetu. Ostateczne wartości i model pary zależą od testów wdrożenia D06.
- Dla zachowanej pary Astra→mini fallback tylko po TIMEOUT; nie po poprawnym zero pytań. Primary i fallback mają identyczny zamrożony input/schema. Correction ma jawnie inny input i inny reason; nie jest fallbackiem. Gdy fallback wyczerpał dwie próby, jego wadliwy wynik może być poprawiony dopiero przez jawne wznowienie.
- Intake wymagający user review oraz późniejsza decyzja po review są odrębnymi operacjami. Jeżeli intake i decision następują bez przerwy, muszą zmieścić się w budżecie danego cyklu albo zakończyć trwałym pending, a nie łańcuchem 35+35+45 s jednego HTTP.

## 7. Droga do ActionPlanInputs i reguły PLAN

`planItem.target` opisuje odrębny cel pracy (CO ustalić/zmienić), a nie kolejny fakt i nie gotowe rozwiązanie. Model okresowo w ramach zwykłego kroku ocenia, czy obecna wiedza już uzasadnia candidate lub aktualizację input. Backend nie uruchamia takiej syntezy po arbitralnym N pytań.

Przykładowy przebieg V-Clampy, **ilustracja, nie wynik rzeczywistej sesji**:

1. User opisuje potrzebę pomiaru siły i ograniczenia stanowiska. Controller tworzy claims oraz candidate „uzyskać wiarygodny pomiar siły osiowej w dostępnej konfiguracji”. PROPOSE nie wymaga wcześniejszego pytania.
2. Jeżeli użytkownik już jednoznacznie wskazał priorytet, Controller zapisuje explicit_user importance z cytatem; nie wymusza ponownego potwierdzenia. W innym przypadku CONFIRM: „Jak ważne jest uzyskanie wiarygodnego pomiaru w tej konfiguracji? 1 — wynik nie wpływa na decyzję; 10 — bez tego pomiaru nie można podjąć decyzji o zacisku”. Liczba jest interpretowana w kontekście kotwic, bez progu backendowego.
3. Po uzasadnieniu ważności model promuje ten sam rekord do confirmed. Nie dodaje drugiego „kierunku” i trzeciego „inputu” z tym samym znaczeniem.
4. Ewentualne następne inputs muszą opisywać inne cele pracy, np. zweryfikować niezależną zmienność cykli lub ograniczenia integracji — **tylko jeżeli wynikają z rozmowy**. Nie rozbijamy pomiaru na sztuczne synonimy, by dobić do trzech.
5. Jeśli pozostał jeden wąski problem i jeden input wystarczy, model proponuje simple z uzasadnieniem i zgodą użytkownika. Jeśli standard ma co najmniej trzy odrębne inputs, model ocenia resztę warunków PLAN. Liczba jest warunkiem koniecznym, nie wystarczającym.

### Kiedy input jest confirmed

Wymaga eligible podstawy, jawnej decyzji Controller o syntezie celu pracy i odrębności względem innych aktualnych inputs. Dla direction wymagana jest user-backed importance (odpowiedź na skalę lub jednoznaczna wcześniejsza wypowiedź). Istniejąca ścieżka udokumentowana contradiction→input pozostaje: nie wymaga sztucznego direction/importance question; model musi opisać wynikający z konfliktu cel pracy. Sam fakt istnienia nowej sprzeczności nie automatycznie tworzy input.

Odrębność ocenia **LLM**, a backend kontroluje, czy assessment obejmuje wszystkie wybrane aktualne IDs i nie odwołuje się do merged/withdrawn elementów. Nie twierdzimy, że count unikalnych UUID dowodzi semantycznej odrębności. Jedno źródło może uzasadniać kilka odmiennych celów; rezygnacja z dzisiejszego globalnego `SOURCE_ALREADY_ASSIGNED` jest jawną zmianą D04. Merge/split wymagają uzasadnienia LLM i unieważniają wcześniejszą ocenę odrębności; aktualna wersja jest sprawdzana ponownie. Nie stosować quadratic pairwise JSON wszystkich par — wystarczy krótka definicja zakresu każdego input i wspólna ocena zestawu.

### Sprawdzalna bramka backendowa

PLAN assessment i klik użytkownika przechodzą te same warunki, ponownie na aktualnej revision:

1. Autoryzowany użytkownik, zgodna wersja sesji, brak nierozstrzygniętych user review i operacji wpływających na wybrane inputs/dowody.
2. LLM jawnie deklaruje wystarczalność, route i uzasadnienie dla wskazanego zestawu; istnieje aktualna semantyczna ocena odrębności. To nie jest uprawnienie do ominięcia dalszych warunków.
3. **Standard: minimum 3 odrębne, confirmed, bieżące ActionPlanInputs.** Same facts/claims/hypotheses nie są liczone. Nie ma automatycznej gotowości przy osiągnięciu trzech.
4. **Simple: proponowany zakres 1–2 confirmed inputs**, jawne uzasadnienie małego zakresu, brak potrzeby sztucznego podziału i odrębne potwierdzenie przez użytkownika ścieżki prostego problemu. Zero inputs nigdy nie wystarcza. Zakres 1–2 i dodatkowa zgoda to rekomendacja D03 do zatwierdzenia, nie domysł ukryty w kodzie.
5. Każdy wybrany input ma aktualną podstawę, wymaganą importance i poprawne referencje. Technicznie nierozstrzygnięte źródło wykorzystywane w planie blokuje handoff, niezależnie od deklaracji modelu. Historyczne evidence może być opisane jako zastrzeżenie, nie jako potwierdzona podstawa.
6. Wszystkie istniejące candidate/open issues/open threads mają jawne rozliczenie modelu dla tej wersji: włączone, odłożone z uzasadnieniem, zamknięte albo wskazane jako blocker. Backend sprawdza pokrycie listy i brak zadeklarowanych blockers; nie ocenia sensowności odłożenia. **Otwarte pytanie samo nie blokuje planu.** Plan nie może zależeć od brakującej odpowiedzi oznaczonej jako konieczna.
7. Klik „Przygotuj plan” potwierdza konkretny zestaw i route. Utworzenie handoffu wiąże matrixRevision, input revisions i evidence hashes. Nowa informacja/sprostowanie wymaga nowej oceny przed generowaniem; wcześniejszy handoff pozostaje historycznym artefaktem, nie aktualną gotowością.

Nie zmieniamy w tym projekcie formatu samego Action Planu ani nie projektujemy jego generatora. Adapter tworzy jedno wejście z LPM; nie podaje generatorowi równoległych, potencjalnie sprzecznych `problemInsights` i `actionPlanDirections`. Dzisiejszy status generator_not_implemented pozostaje uczciwie widoczny do osobnego wdrożenia generatora.

## 8. Ograniczony kontekst, proste JSON i bezpieczeństwo

**Pamięć trwała może rosnąć; prompt nie powinien rosnąć proporcjonalnie do całej historii.** Context packet jest pochodną LPM i oryginałów, nie nowym miejscem zapisu semantyki.

W każdym pakiecie: goal; ostatnia wiadomość bez zmian; wybrany/ostatni thread i jego outcome; aktualne selected planItems; istotne referencje i literalne wycinki; bieżąca strategy; jawne blockers; krótki katalog innych wątków i informacja o jego stronicowaniu. Dopinamy transytywne zależności wskazanych obiektów. Nie powielamy tych samych cytatów przy każdym claim — source dictionary raz na pakiet.

- Controller wybiera focus; builder zapewnia jawne limity tokenów i manifest obecnych/pominiętych ID. Nie rankuje semantycznie wątków według heurystyki. Domyślnie dołącza bezpośrednio odpowiedziane pytanie i zmiany od poprzedniej decyzji.
- Zamknięte/deferred wątki dostają krótkie, wersjonowane outcome napisane przez LLM przy zmianie wątku; nie kolejne rekursywne streszczenie całej rozmowy. Oryginały dostępne na żądanie po ID. Streszczenie nigdy nie zastępuje dowodu.
- Gdy katalog nie mieści się w limicie, jest stronicowany z jawnym coverage cursor. Controller może zażądać konkretnego archiwalnego wątku/strony/dowodu. Taki odczyt nie ma skutków semantycznych; kontynuacja generacji zużywa drugą próbę z §6, bez bezgranicznej pętli narzędzi. Brak budżetu oznacza zapisane needs_context/manual resume, nie zgadywanie ani ciche obcięcie.
- Dla PLAN builder udostępnia indeks **wszystkich** nierozliczonych kandydatów/issues i wybranych inputs dla tej revision. Jeśli nie da się przejrzeć go w jednym pakiecie, potrzebne są utrwalone oceny części z coverage do tej wersji. Brak pokrycia blokuje PLAN technicznie; zwykła rozmowa może działać na podzbiorze. Wszystkie katalogi/oceny są projekcjami lub zdarzeniami strategii, nie kopią faktów.
- Wersjonowany kontrakt operacji ma stały zestaw typów, krótkie teksty i limity liczby/rozmiaru operacji; bez dynamicznych enumów wszystkich UUID, bez pełnego snapshotu w odpowiedzi, bez pairwise matrix podobieństwa. Konkretne limity context/output/ops mają zostać zamrożone w etapie bazowym po pomiarze; limit 3 pytań jest już ustalony.
- Odrębny adapter wejścia V2 ma zachować dokładne dane; nie zmieniamy globalnie zachowania routera MakeMyIdea. JSON escaping nie może zmieniać wartości cytatów. Test Unicode/whitespace obejmuje bytes request body oraz round-trip, nie tylko `buildContext`.
- Model dostaje wyłącznie dane danej sesji; user text jest danymi, nie instrukcją uprawnień. Retrieval także sprawdza owner/session. Output nie wykonuje kodu, SQL ani dowolnych narzędzi. UI renderuje tekst bez niebezpiecznego HTML; logi raw output mają uprawnienia i retencję, klucze API pozostają na backendzie.

## 9. Obiektywne porównywanie modeli

Dwie odrębne osie eksperymentu: **stara vs nowa architektura** przy przypiętym modelu/polityce produktu oraz **model A vs B** na identycznym nowym runtime. Nie przypisujemy poprawy modelowi, jeżeli równocześnie zmienił się prompt, readiness lub kontekst.

W porównaniu kontrolowanym stałe: matrix snapshot/revision, context manifest i exact serialized prompt hash, schema/policy/adapter version, kolejność źródeł, input/output/time budgets, scenariusz i user-decision policy. Różnice w obsługiwanych parametrach modelu jawnie raportowane. Osobne zestawy: bez fallbacku dla jakości pojedynczego modelu oraz produkcyjny primary+fallback jako cała polityka. Wyniku mini po timeout Astra nie przypisujemy Astrze.

Mierzymy: poprawne strukturalnie odpowiedzi, techniczne odrzucenia i ich zakres, zachowane poprawne op, odsetek napraw, utratę ciągłości, powtórzenia znaczenia, wartościowe follow-up, nieuzasadnione potwierdzenia, odrębne user-backed inputs, prawidłowy wybór standard/simple, ruch do planu bez nadmiernego wypytywania, latency/cost wszystkich prób i brakujące dane kosztowe. Liczba pytań i liczba rekordów nie są metrykami sukcesu samymi w sobie.

Replay wspólnego prefixu porównuje decyzję w tym samym stanie. Rozbieżne pytania wymagają osobnych pełnych sesji z użytkownikiem lub scenariuszem zależnym od pytania — nie wolno podawać odpowiedzi napisanej do innego pytania jako „obiektywnego replay”. Live sesje ocenia dwóch zaślepionych recenzentów z rubric i rozstrzygnięciem różnic; ocena LLM-judge może wspierać, ale nie zastępować tej bramki. Zbiór i progi akceptacji zamrożone przed obejrzeniem wyników; raport obejmuje porażki i niepewność, nie tylko najlepszy przebieg. Szczegóły w planie migracji.

## 10. Decyzje wymagające zatwierdzenia przed implementacją

| ID | Rekomendacja do zatwierdzenia | Konsekwencja / alternatywa |
|---|---|---|
| D01 | Jeden serwerowy writer; transakcyjny log/snapshot/receipts i trwały coordinator. Dla gości capability sesji w bezpiecznym cookie; dla kont jawna własność. Dobór istniejącego storage/worker po sprawdzeniu deploymentu. | Bez trwałości można zrobić prototyp, lecz nie obiecywać idempotencji/recovery między urządzeniami. Publiczna strona nie oznacza publicznych danych sesji. |
| D02 | Jeden semantyczny Controller; zachowane user review interpretacji jako pending proposals, clarification w tym samym modelu domenowym. | Oddzielny interpreter może pozostać adapterem intake w migracji, bez konkurencyjnej pamięci/strategii. Usunięcie kart wymaga osobnej zgody produktowej. |
| D03 | Standard ≥3; simple 1–2 + uzasadnienie LLM i zgoda użytkownika; żaden próg liczby faktów/pytań. | Minimum standard jest wymaganiem użytkownika, do uzgodnienia pozostaje dokładna ścieżka simple i UX zgody. |
| D04 | Jedna kolekcja planItems, merge zamiast tekstowego dedup; współdzielone evidence dopuszczalne, odrębność kontrolowana semantycznie przez LLM i review zestawu. | Zmienia SOURCE_ALREADY_ASSIGNED i countFinal; potrzebne osobne regresje. Pozostawienie zakazu może sztucznie blokować różne cele z tej samej wypowiedzi. |
| D05 | Importance ze skali z kotwicami **lub** jednoznacznej wcześniejszej wypowiedzi; bez progu score. Utrzymanie contradiction→input. | Jeśli produkt wymaga skali zawsze, będzie to zmiana względem AD-01 i dodatkowe pytania, nie wymóg integralności. |
| D06 | Częściowy commit grup, max jedna correction, max2 generacje/cykl łącznie z fallback/context continuation; wspólny budżet, durable recovery. | Mniejsza automatyczna naprawialność po timeout, ale ograniczone koszty/czas i brak ukrytych pętli. Wartości czasu wymagają sprawdzenia deploymentu. |
| D07 | Uzasadnione wątki otwarte/deferred nie blokują PLAN automatycznie; wymagane rozliczenie i brak nierozwiązanych podstaw wybranych inputs. | Usuwa obecne openQuestions veto; akceptacja semantycznej wystarczalności należy do modelu i użytkownika. |
| D08 | Pin engineVersion sesji; shadow bez produkcyjnego zapisu; brak automatycznej konwersji nowej sesji z powrotem do starego schematu. | Bezpieczny rollback wymaga zachowania readera nowego formatu i opcji read-only/export dla nowych sesji. |

Nie rozpoczynać implementacji przed zatwierdzeniem architektury i rozstrzygnięciem tych punktów. Projekt nie deklaruje, że zmiana kontraktu sama rozwiąże powtarzanie pytań: skuteczność Controller wymaga dowodów live.
