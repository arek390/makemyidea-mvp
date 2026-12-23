# Niezależny przegląd Semantic Decision Contract — MakeMyProblem LPM

Data: 2026-10-10. **Ocena: APPROVE WITH CHANGES.** Projekt usuwa istotne źródła błędów transportowych, ale wymaga pięciu wskazanych poniżej poprawek przed implementacją. Nie wymaga projektowania LPM od początku.

Przegląd dotyczy [Semantic Decision Contract](engine2-lpm-semantic-contract.md), w odniesieniu do [architektury docelowej](engine2-target-architecture.md) i [planu migracji](engine2-migration-plan.md). Sprawdzono konkretne zależności w aktualnych modułach LPM, wybrane regresje oraz fixture drugiej sesji. Nie wykonano audytu całego repozytorium. Nie zmieniono projektu źródłowego ani kodu aplikacji.

Wykonano 56 istniejących testów i małe próby diagnostyczne na rzeczywistych funkcjach reducera/Integrity, z ręcznie przygotowanym stanem, bez sieci i bez zapisu do sesji użytkownika. Nie jest to test nowego kompilatora, którego jeszcze nie ma, ani ocena jakości LLM.

## BLOCKERS

### B1 — Pełne aktualizacje nie potrafią zachować części istniejących dowodów

**Fragment projektu:** §2, „`content` jest kompletną domenową treścią zmienianego rekordu”; §4, cytat musi występować dokładnie raz, alternatywą jest całe źródło. Jednocześnie projekt obiecuje zachowanie historycznej integralności.

**Kod:** [controllerEvidence.ts](../src/lib/server/problem-lpm/controllerEvidence.ts), `resolveQuotedEvidence`; [integrity.ts](../src/lib/server/problem-lpm/integrity.ts#L39), `validateEvidence`, oraz `validateData`, gałąź relation, linia 157; [reducer.ts](../src/lib/server/problem-lpm/reducer.ts#L193), `reduceBatch`, materializacja danych i ustalanie review.

**Scenariusz:** historyczne źródło ma treść `A A`, a istniejąca relacja poprawne Evidence `{start:0,end:1,quote:"A"}`. Model zmienia wyłącznie jej uzasadnienie. Musi ponownie podać całe content, w tym evidence. `quote:"A"` daje `AMBIGUOUS_QUOTE`; rozszerzenie cytatu lub `quote:null` zmienia zakres i daje `IMMUTABLE_RELATION_SOURCES`. Żadna z dwóch form nowego Evidence nie reprezentuje niezmienionej historycznej referencji. Ten problem dotyczy również wieloetapowej aktualizacji wątku i zmiany statusu claim. Dla claim rozszerzenie źródła może dodatkowo zresetować zaakceptowane review.

**Potwierdzenie offline:** historyczna relacja przechodzi `validateData`; quote-only zwraca `AMBIGUOUS_QUOTE`; aktualizacja relacji z całym źródłem zwraca `IMMUTABLE_RELATION_SOURCES`. Aktualizacja evidence zaakceptowanego claim do całego źródła ustawia review na `pending`.

**Minimalna zmiana projektu:** dla aktualizacji dodać zamknięty wariant „zachowaj istniejące evidence tego pola”, rozwiązywany z dokładnego target ID i wersji snapshotu. Przy niezmiennych relation evidence wystarczy zachowanie całej listy. Nowe i jawnie zmieniane dowody nadal używają `sourceId/quote`; bez offsetów od LLM, szukania podobnego zakresu i dowolnego JSON Patch. Jawnie objąć wszystkie pola evidence/triggerEvidence/resolutionEvidence/importance.evidence, w których ma być możliwe zachowanie danych. Nie wystarczy obietnica poprawnego odczytu starych events — trzeba umożliwić aktualizację takich rekordów.

### B2 — Jedna grupa nie gwarantuje „zmiana pochodzenia przed promocją”

**Fragment projektu:** §5 pkt 6–8: zależności z typowanych referencji, kolejność topologiczna i jedna group; §8: wykorzystanie obecnego reducera bez zmian domenowych.

**Kod:** [reducer.ts](../src/lib/server/problem-lpm/reducer.ts#L131), `reduceBatch`, inferencja zależności; linia 173 sortuje **grupy** zawierające relacje przed pozostałymi, a linie 185–198 walidują operacje sekwencyjnie. [integrity.ts](../src/lib/server/problem-lpm/integrity.ts#L51), `currentEvidence`, `eligibleBasis`, `validatePlanItem`.

**Scenariusz:** zaakceptowany claim A jest podstawą nowego confirmed planItem. W tej samej decyzji powstaje replacement A→B. PlanItem nie wskazuje tej relacji bezpośrednio — wskazuje claim A. Obie operacje mogą więc nie mieć krawędzi między sobą. Przy jednej group sortowanie grup przestaje wymuszać wcześniejsze zastosowanie relacji. Poprawna topologicznie kolejność `planItem → replacement` dopuszcza promocję na podstawie starego stanu; późniejsze utworzenie relacji unieważnia tę podstawę. Nie ma końcowej walidacji wszystkich wcześniej zastosowanych operacji grupy.

**Potwierdzenie offline:** przy `group:"all"` kolejność `planItem → relation` daje `technicalStatus:applied`, zapisuje oba obiekty, lecz końcowe `eligibleBasis` jest false, a `validatePlanItem` zwraca `INELIGIBLE_BASIS`. Odwrotna kolejność odrzuca grupę i nie zapisuje planItem. Dotyczy to samej promocji; późniejszy PLAN nadal ma własną walidację i może ten stan zatrzymać. Nie twierdzę, że próba dowodzi obejścia finalnego handoffu.

**Minimalna zmiana projektu:** jawnie opisać w kompilatorze zależności od zmian pochodzenia dowodów, nie tylko bezpośrednich Ref. Relacje wpływające na używane zakresy i naprawy ich blockerów muszą poprzedzać zależne walidacje importance/confirmed/assessment. Wynik admission ma być niezależny od kolejności tablic modelu i leksykograficznego porządku nazw. Można to zapewnić technicznymi krawędziami na podstawie zakresów i istniejących reguł Integrity; bez oceny sensu relacji. Samo ustawienie jednej group ani topological sort nie wystarczają.

### B3 — PLAN oczekujący review jest sprzeczny z istniejącym kontraktem StrategyData

**Fragment projektu:** §3: „PLAN może oczekiwać review/przedstawiać dalsze działanie bez deklarowania gotowości”; §5: decision mapuje się bez zmiany treści na strategy.

**Kod:** [integrity.ts](../src/lib/server/problem-lpm/integrity.ts#L177), `validateData`, gałąź strategy: każdy `mode:PLAN` uruchamia `validatePlanAssessment`. Ta funkcja wymaga `sufficient:true`, odpowiedniego zestawu confirmed inputs i braku pending review. [gateway.ts](../src/lib/server/problem-lpm/gateway.ts#L90), `LpmCommandGateway.execute`, `prepare_plan`.

**Scenariusz:** model zgodnie z nowym opisem zwraca PLAN + await_user/review_interpretations, bez gotowości. `assessment:null` jest odrzucane jako `INVALID_OBJECT`; `sufficient:false` jako `INSUFFICIENT_ASSESSMENT`; poprawny assessment przy pending review jako `PENDING_REVIEW`. Atomowość blokuje też nowe karty, które użytkownik miał zatwierdzić. Schema dopuszczałaby więc wariant przedstawiony jako legalny, którego nie można zapisać przy zachowaniu dotychczasowego Integrity.

**Minimalna zmiana projektu:** usunąć legalność PLAN bez spełnionych wymagań istniejącego assessment. Oczekiwanie na review jest wynikiem innego trybu wybranego przez model. Backend nie zmienia strategii automatycznie. Jeśli intencją produktu byłoby rozdzielenie „zamierzam PLAN” od obecnego `mode:PLAN`, byłaby to osobna zmiana domenowa — poza tym kontraktem i obecnym zakazem zmiany reguł PLAN.

### B4 — Wynik bez interaction nie wraca do kontekstu następnej tury

**Fragment projektu:** §3 i §5 dopuszczają zero response items, prezentację istniejących kierunków oraz tekst `nextAction.reason` z przyjętego attempt. §8 wymienia dla context buildera korektę semantyczną, IDs, LPM i źródła, ale nie historię takich przyjętych rezultatów.

**Kod:** [controllerContext.ts](../src/lib/server/problem-lpm/controllerContext.ts#L14), `buildControllerContext`: przekazuje LPM, interactions i odpowiedzi; `previousResult` zawiera status/liczniki/receipts, bez treści response, kolejności prezentacji czy nextAction. [devProjection.ts](../src/lib/server/problem-lpm/devProjection.ts#L5), `projectLpmDev`, wymaga analogicznego rozszerzenia projekcji.

**Scenariusz:** PROPOSE prezentuje istniejące kierunki w kolejności B, A, bez nowych interactions i bez aktualizacji kart. Użytkownik odpowiada „ten drugi jest ważny” albo „dlaczego proponujesz ten pierwszy?”. Kolejna LPM zawiera A i B, ale nie mówi, w jakiej kolejności i w jakim kontekście pokazano je użytkownikowi. Samo zachowanie manifestu w ledger i odtworzenie UI nie zapewniają modelowi dostępu do tej informacji. Powstaje ponownie rozjazd widocznej rozmowy i pamięci facylitatora.

**Minimalna zmiana projektu:** zdefiniować odczytową projekcję ostatnich przyjętych rezultatów w zwykłym context packet, również poza correction. Powinna obejmować typ, kolejność wskazanych IDs, tekst widocznego nextAction oraz wersję prezentowanego wyniku. Historyczne karty należy identyfikować także przez właściwy event/revision, aby późniejsza zmiana target nie przepisywała dawnej propozycji. Dane wyprowadzać z obecnych accepted attempts/events; bez drugiego zapisywalnego stanu semantycznego. Jedna zasada projekcji powinna zasilać UI i kontekst modelu.

### B5 — `provide_information` otwiera drugą ścieżkę zadawania pytań

**Fragment projektu:** §3: await_user ma nie zawierać nowych pytań, ale dopuszcza „opisaną prośbę o nowe dane” w `nextAction.reason`, przy pustych items/targets, następnie wyświetlaną użytkownikowi.

**Kod:** [reducer.ts](../src/lib/server/problem-lpm/reducer.ts#L156), `reduceBatch`, limit liczy wyłącznie create interaction z `kind:question`; increment w linii 226. [integrity.ts](../src/lib/server/problem-lpm/integrity.ts#L184), `validateData`, wymagane thread/intent/novelty i confirmation. [controllerContext.ts](../src/lib/server/problem-lpm/controllerContext.ts#L8), `interactionView`, oraz Gateway `append_message`, odpowiadanie przez interaction ID.

**Scenariusz:** poprawnie stosując opis `provide_information`, model umieszcza w reason prośbę o typ, dokładność, kalibrację i geometrię czujników. Użytkownik dostaje nowy zestaw pytań, lecz ledger nalicza zero. Brakuje też interaction ID, thread/novelty i standardowego powiązania odpowiedzi. Problem nie wymaga modelu celowo obchodzącego reguły: sam kontrakt wskazuje ten kanał jako miejsce prośby o dane.

**Minimalna zmiana projektu:** nowe pytania/prośby służące pozyskaniu informacji muszą występować jako question items i podlegać istniejącemu licznikowi. `await_user` zachować dla wskazania istniejącego zadania, review, oceny już przedstawionego kierunku lub zatwierdzenia przejścia. Usunąć swobodny `provide_information` bez interaction albo jednoznacznie powiązać go z już opublikowanym pytaniem. To reguła struktury i instrukcji modelu; nie należy dodawać backendowego wykrywania pytań po treści.

## RISKS

### Atomowość i recovery

Atomowość całej decyzji jest wykonalna przez obecne group, ale nie jest bezkosztowym uproszczeniem. Przy dwóch nieudanych próbach poprawny nowy candidate pozostaje wyłącznie w raw output, poza aktywną LPM. To funkcjonalnie ponownie wiąże zachowanie nowego kierunku z poprawnością opcjonalnego pytania. [Plan migracji](engine2-migration-plan.md), M09/M21/D06, zakładał jego niezależność. Projekt uczciwie opisuje odstępstwo, dlatego traktuję je jako wysokie ryzyko wymagające świadomej akceptacji, a nie ukrytą utratę danych z bazy.

Nie rekomenduję teraz nowego mechanizmu automatycznego partial commit. Minimalna ochrona: doprecyzować, że correction może zastąpić wadliwy **nieprzyjęty** opcjonalny response legalnym rezultatem bez pytania, zachowując poprawne understanding; decyzja należy do LLM. Po nieudanej korekcie użytkownik powinien mieć dostęp do recovery tej zachowanej decyzji. Zmierzyć odsetek sytuacji, w których poprawny candidate nie staje się dostępny, zamiast oceniać sukces wyłącznie po spójności transakcji.

| Przypadek | Skutek projektu i uwaga |
|---|---|
| Jedna błędna referencja | Cała nowa delta czeka na correction. Poprawne istniejące dane pozostają. Błąd musi wskazywać pole; nie wolno zgadywać celu. |
| Nieistniejące źródło | Odrzucenie całej delty jest bezpieczne, ale nie może oznaczać zamiany na „najbliższe” źródło. Poprawna nazwa źródła nadal należy do decyzji LLM. |
| Niepoprawny rezultat strategii | Powinien być wykryty przed publikacją i zapisem delty. Obecny `reduceBatch` potrafi zapisać operacje mimo expectationErrors, więc sama group nie zapewnia tej gwarancji: nowy adapter musi walidować response i finalizować commit spójnie. |
| Timeout | Brak przyjętego semantic wyniku; źródło zostaje. Obecny Controller nie robi automatycznego retry transportu, a manual resume zachowuje budżet sesji. Nie należy odzyskiwać części wygenerowanego JSON. |
| Błędna correction | Zero nowych danych aktywnej LPM, zachowany raw i needs_recovery. Jedna correction nie gwarantuje naprawy kilku błędów: reducer kończy walidację grupy przy pierwszym błędzie. |
| Candidate poprawny, pytanie błędne | Candidate z tej decyzji nie jest przyjęty. Dopuszczalne jako świadomy koszt v1, lecz regresja względem celu M21. Nie wolno przedstawiać tego jako „zachowano candidate w LPM”. |
| Utrata odpowiedzi po commit | Ten sam commandId musi odczytać dotychczasowy run/receipt, bez ponownej generacji. Istniejący mechanizm to wspiera. UI nie może wygenerować nowego commandId dla retry tej samej fazy. |

### Pozostałe ryzyka wymagające kontroli implementacyjnej

- **Nowy lifecycle Step.** Projekt przewiduje usuwanie nieprzyjętych slots z pending/requiredInteractions i zapis precompile relation blockers. To rzeczywista zmiana protokołu wykonania w `controllerLedger`, a nie samo mapowanie pól. Obecny reducer usuwa pending i blocker głównie przez przyjęcie tej samej opId. Potrzebna jest zamknięta tabela przejść: reserved → rejected → corrected/applied/superseded; pominięte pytanie nie może pozostawić ghost pending, a pominięta relacja nie może zniknąć jako blocker. Zmiana nazwy nieprzyjętej relacji nie może odłączyć jej od pierwotnego blockera.
- **Granice scope korekty.** Przy brakującym planItem trzeba dopuścić utworzenie jego brakujących podstaw i referencji, nie tylko edycję `/response/planItems`. Przy zmianie nazwy wszystkie odwołania muszą być objęte naprawą. Przy malformed JSON nie istnieje użyteczne domknięcie grafu: trzeba jawnie dopuścić ponowną pełną odpowiedź. Żadna z tych sytuacji nie uzasadnia backendowego dopisywania treści.
- **Source-only poszerza zakres aktualności.** `currentEvidence` działa na nakładaniu zakresów. Gdy wiele claims odwołuje się do całej wypowiedzi V-Clamp, korekta jednego fragmentu może unieważnić ich wszystkie jako bieżące podstawy. Nie jest to fuzzy matching ani błąd pochodzenia; to konsekwencja szerokiej referencji. Prompt powinien wyjaśniać stosowanie dokładnych fragmentów przy replacement/data_conflict. Backend nie może sam wybierać „właściwego” fragmentu.
- **Brakuje pliku providera w planie zmian.** [controllerProvider.ts](../src/lib/server/problem-lpm/controllerProvider.ts#L28), `OpenAIControllerProvider.prepare`, wstawia jedną importowaną `CONTROLLER_SCHEMA`. Version dispatcher context/parsera nie wystarczy do obsługi historycznego resume. Trzeba dodać ten plik do zakresu i przekazywać przypięty kontrakt również do `response_format`; polityka modelu/endpoint nie musi się zmienić. Wersję zapisać już przy begin, aby crash przed reserve nie pozbawiał jej run.
- **Historyczna zgodność może się rozrosnąć.** Utrzymywanie starych rootSteps jest uzasadnione, ale potrzebuje jawnego zakresu obsługiwanych wersji i testów. Nie dodawać autodetekcji formatów, fallbacku między schema ani starego silnika. Nie traktować nowej sesji live jako weryfikacji poprawnego resume historycznej sesji.
- **Nazwa semantyczna nadal jest symbolem.** Błędy nazwy/rodzaju nie znikną. Jeśli dozwolone są polskie znaki/spacje, compiler ma zamieniać nazwę na własny techniczny symbol przez stabilne mapowanie, zamiast kopiować ją do `local`, które podlega ASCII `identifier()`. Bez normalizacji nazwy i dopasowywania podobnych symboli.
- **Manifest nie może autoryzować siebie.** `deliveryAccepted` musi wynikać z rzeczywistego admission i istniejących targetów; nie z samego zadeklarowanego typu response. Raw z rejected attempt nie trafia do rozmowy. Zapis manifestu/completion po osobnej transakcji PLAN postarzyłby assessment (`strategy.revision !== matrixRevision`), więc finalizacja musi pozostać wspólnym commit.

## SIMPLIFICATIONS

### Co już uproszczono, a co pozostało ciężkie

Model rzeczywiście przestaje podawać opId, finalne nowe IDs, zależności, revision i osobne expectation. Offsety są usunięte również w obecnym `lpm-controller-3`; dodatkowy zysk nowego projektu to source-only. `new` nadal wymaga poprawnego wiązania symboli, ale model nie ma budować z nich drugiej listy dependsOn. To realne uproszczenie, mimo że nie usuwa wszystkich pomyłek referencyjnych.

Poniżej policzono pola właściwości JSON i obiekty dla konkretnych niewielkich odpowiedzi według §2 projektu, wliczając wrappery, null i powtarzane Ref; tablice nie są liczone jako obiekty. To miara rozmiaru struktury, nie liczba tokenów, koszt API ani minimalny możliwy JSON. Wszystkie warianty mają 19 pól stałego szkieletu przed rozwinięciem obiektów.

| Typowy wariant | Pola / obiekty | Założenia |
|---|---:|---|
| ASK, początek | 54 / 16 | Nowy goal z jednym source-only Evidence, nowy thread linked do goal, focus i jedno pytanie |
| DEEPEN | 34 / 8 | Istniejący thread, jedno pytanie, brak zmiany rekordu wątku |
| PROPOSE | 33 / 9 | Jeden nowy candidate na istniejącym claim, bez pytania/notice |
| PROPOSE z nową podstawą | 42 / 13 | Dodatkowo jeden nowy claim z source-only Evidence; bez goal/thread |
| CONFIRM, pytanie | 41 / 11 | Istniejący thread i planItem, jedno pytanie z dwoma kotwicami |
| CONFIRM, explicit_user | 44 / 13 | Pełna aktualizacja planItem, importance z jednym dowodem, nextAction z targetem |
| PLAN simple | 37 / 10 | Jeden już confirmed input, complexity, bez dodatkowych dispositions |
| PLAN standard | 47 / 15 | Trzy już confirmed inputs, bez zmian rekordów i dodatkowych dispositions |

Każda disposition dodaje pięć pól i dwa obiekty. Każda aktualizacja thread wymaga ośmiu pól content, także gdy zmienia się tylko status/outcome. Pierwszy bardziej realistyczny PROPOSE z goal, claims, thread i kilkoma kandydatami będzie istotnie większy niż podany mały wariant. PLAN może mieć największy koszt ze względu na pełne rozliczenie kandydatów, wątków i relacji, nawet przy braku nowych pytań.

Konkretne możliwości uproszczenia, bez nowej architektury:

1. **Nie powtarzać zestawu PLAN trzy razy.** Dla handoffu `assessment.selected`, `response.planItems` i `nextAction.targets` mogą opisywać ten sam zestaw w różnej kolejności. Wyprowadzić targety prezentacji/prepare_plan z selected albo jawnie ustanowić jedno źródło i sprawdzać zgodność. Wyprowadzenie jest mechaniczne i nie wybiera kierunków za LLM.
2. **Warianty response zamiast obowiązkowych pustych pól.** Zamknięte warianty questions/directions/handoff mogą wymagać tylko właściwych dla siebie pól. Nie ma potrzeby podawania pustego planItems przy każdym pytaniu i null nextAction tam, gdzie wynika on jednoznacznie z typu. Nadal jeden strict, statyczny kontrakt.
3. **Nie wymagać globalnej unikalności nazw różnych rodzajów.** Referencja już ma kind. Unikalność `(kind,new)` plus odrębna przestrzeń response names wystarcza do jednoznaczności; compiler może nadać globalnie unikalne techniczne local. Pozwala uniknąć odrzucenia nazw identycznych dla thread i planItem.
4. **Zachowywać istniejące evidence jawnie, jak w B1.** Zmniejsza kopiowanie i chroni user review. Nie rozszerzać tego od razu do dowolnego patchowania całego rekordu.
5. **Nie żądać sztucznego notice.** `InteractionData` wymaga dziewięciu pól również dla notice, w tym expectedInformationGain/noveltyReason. Dla poprawnej prezentacji kierunków lub review preferować już projektowane karty/nextAction, po domknięciu B4–B5. Nie uzupełniać brakujących pól notice zmyślonym tekstem backendu.

### Granica odpowiedzialności

Opis kompilatora nie daje mu prawa wyboru strategii, wartości pytania, zamknięcia wątku, merge, distinctness ani similarity. Schematy i sprawdzanie Ref/statusów mogą pozostać deterministyczne. B2 wymaga technicznej zależności pochodzenia, nie semantycznego veto. B1 wymaga zachowania znanego zakresu, nie szukania znaczenia dowodu. B3 wymaga poprawienia opisu legalnych wariantów, nie backendowej zamiany PLAN na DEEPEN.

Największe ryzyko odtworzenia Engine 2 jest w implementacji „napraw” scope/response: automatycznego usunięcia pytania, dodania notice albo stworzenia brakującego candidate. Żadna z rekomendacji tego przeglądu tego nie dopuszcza. Po poprawkach compiler może być deterministycznym adapterem; obecny dokument nie wystarcza jeszcze do dowiedzenia, że każde mapowanie jest bezpieczne.

## VERIFIED

### Zależności potwierdzone w kodzie

| Element | Potwierdzenie i granica |
|---|---|
| Stable IDs i brak zgadywania Ref | `primitives.stableId`, `reducer.resolveSymbols`, `integrity.reference`: dokładne mapowanie rodzaju/symbolu i istniejącego ID; nieznane ID nie tworzy obiektu |
| Kilka nowych powiązanych obiektów | `reduceBatch` rezerwuje IDs, wyprowadza zależności Ref i stosuje grupy. Potrzebne uzupełnienie kolejności pochodzenia opisane w B2 |
| Jeden writer i trwały replay | `Gateway.recordController` → `SqliteLpmRepository.execute`; transakcja snapshot/event/source/receipt, CAS i sprawdzenie zgodności z `applyCommitted` |
| Retry po utracie odpowiedzi | Repository sprawdza owner i cached command/hash przed stale revision; `LpmStrategyController.run` zwraca zapisany run tego commandId |
| Budżet i współbieżność | reserve przed API, najwyżej dwie generacje w cyklu, wspólny deadline; `controllerCommit` blokuje równoległe aktywne runs i late/stale results |
| Aktualizacja wątku | `validateData(thread)` wymaga outcome dla closed oraz reason i niepustego triggerEvidence przy active po closed/deferred. Znaczenia i nowości informacji nie ocenia kod |
| Korekta faktu i user review | `reduceBatch` zachowuje review przy identycznym data; zmieniona treść wraca do pending. `edit_review` zapisuje nowy oryginał i akceptację użytkownika. Model nie może podać review w data |
| Typy i historyczne źródła | Claim kind jest niezmienny; relation kind/endpoints/evidence są niezmienne przy update. Replacement wymaga późniejszego źródła; oryginały nie są nadpisywane |
| Literalne evidence | `validateEvidence` sprawdza dokładny slice i UTF-16; quote resolver wykrywa brak, wielokrotność i nakładanie. Source-only to dopiero planowane rozszerzenie |
| Brak semantycznego dedup | Reducer nie porównuje znaczenia ani podobieństwa pytań; istnieją testy tej samej treści pod różnymi tożsamościami |

### Droga do Action Planu

- **Kierunek po pierwszej wypowiedzi jest osiągalny:** nowe claims mogą być pending, a candidate wymaga istniejących referencji do podstaw, bez wymogu zaakceptowanego review podstaw na tym etapie. Dopiero confirmed wymaga eligible basis. Goal sam nie jest legalną basis planItem; potrzebny jest claim lub relation.
- **PROPOSE bez pytań jest osiągalne:** obecny `matrix_result` i testy integracyjne obsługują zapis candidate i widoczne karty bez notice/question. Prezentacja już istniejących kart wymaga nowego manifestu i B4.
- **Ważność można potwierdzić bez pytania:** explicit_user z rzeczywistym źródłem albo anchored_answer z poprawnym linked score 1–10 i pytaniem confirmation. Brak backendowego progu znaczenia. Jest też obecna ścieżka contradiction.
- **Simple jest osiągalne:** `validatePlanAssessment` dopuszcza 1–2 confirmed inputs przy sufficient i complexity.simple; Gateway wymaga osobnej simpleConsent. Sama mała liczba inputs nie wybiera tej ścieżki.
- **Standard jest osiągalne:** co najmniej trzy confirmed inputs plus aktualny assessment, podstawy, review i dispositions. Różne UUID nie dowodzą odrębności znaczeniowej — tę deklaruje LLM.
- **Eksplorację można zakończyć bez nowych pytań:** PLAN nie wymaga interaction question. Otwarte pytania nie są automatycznym veto; otwarte wątki/kandydaci/relacje wymagają rozliczenia. Nie trzeba sztucznie zamykać wszystkich wątków. Należy usunąć sprzeczny wariant B3.

### Wyniki wykonanej weryfikacji

Polecenie: `./node_modules/.bin/vitest run tests/unit/problemLpmReducer.test.ts tests/unit/problemLpmSecondLive.test.ts`.

**56/56 PASS:** 39 testów reducera, 17 drugiej sesji live. Są to istniejące testy aktualnego kodu, nie nowego Semantic Decision Contract. Pełnego integration suite ani browser E2E nie uruchamiano w tym przeglądzie.

Dodatkowe próby offline wywołały aktualne funkcje, transpiluąc TypeScript w pamięci, bez tworzenia testowych plików w repo:

| Próba | Wynik |
|---|---|
| Jedna group: confirmed planItem przed replacement jego podstawy | Oba applied; końcowa ponowna walidacja: `INELIGIBLE_BASIS` |
| Ta sama group w odwrotnej kolejności | Całość rejected, planItem niezapisany |
| Historyczny dokładny zakres pierwszego `A` w `A A` | Poprawny canonical Evidence/relacja |
| Ten zakres jako nowy quote-only | `AMBIGUOUS_QUOTE` |
| Ten zakres zamieniony na whole-source w relation update | `IMMUTABLE_RELATION_SOURCES` |
| Zmiana wąskiego evidence accepted claim na whole-source | Review staje się `pending` |
| PLAN z null assessment, przewidziane jako oczekiwanie na review | `INVALID_OBJECT` |

To kontrprzykłady dla zależności projektu. Nie wykonują projektowanego kompilatora, nie mierzą skuteczności facylitacji i nie zmieniają danych żadnej sesji live.

## Testowalność i minimalne uzupełnienia regresji

Plan §9 obejmuje trzy historyczne rodziny błędów: opIds/expectation, offsety/quote i niepełne correction. W nowym kontrakcie część błędów ma zniknąć z przestrzeni odpowiedzi modelu, a nie być „naprawiana” permissive walidacją. Surowe historyczne odpowiedzi nadal mają pozostać błędne/archiwalne; ręcznie poprawione semantic odpowiedzi muszą być opisane jako rekonstrukcje.

Same trzy fixtures nie wykryją B1–B5 ani błędnego version dispatch. Wystarczą następujące dodatkowe przypadki, bez rozbudowy ogólnego benchmarku:

1. **Historyczne evidence przy update:** relacja z powtarzającym się cytatem i konkretnym zakresem; zmiana reason/status zachowuje dokładne evidence. Analogiczny no-op update accepted claim nie zmienia review. Pokrywa B1.
2. **Permutation test pochodzenia:** te same semantic zmiany replacement/data_conflict + dependent confirmed planItem, różne kolejności/nazwy; wynik identyczny, brak promocji na unieważnionej podstawie. Wariant recovery z już zapisanym blockerem. Pokrywa B2.
3. **PLAN awaiting_review:** nie jest dokumentowany ani akceptowany jako legalny PLAN; correction modelu wybiera legalny review step bez automatycznej zmiany mode przez backend. Poprawny PLAN ma wspólny commit statusu/manifestu i nadal przechodzi prepare_plan. Pokrywa B3.
4. **Dwie tury bez interaction:** directions B,A → reload → „ten drugi”; kontekst zawiera kolejność i właściwe wersje przyjętej prezentacji. Rejected attempt nie trafia ani do UI, ani do historii przyjętych rezultatów. Pokrywa B4.
5. **Jedna ścieżka nowych pytań:** prośba o nowe informacje jest question item, nalicza limit, ma ID i odpowiedź w historii; await_user odsyła tylko do istniejącego zadania/akcji. Nie pisać regex testu znaczenia tekstu. Pokrywa B5.
6. **Version dispatch na rzeczywistym adapterze bez sieci:** sprawdzić body przygotowanego requestu dla nowego run i starego resume oraz restart po begin przed reserve. Ten sam kontrakt musi trafić do providera, parsera i correction. Obecny scripted provider pomijający `prepare` tego nie dowiedzie.

W istniejących planowanych testach correction doprecyzować: usunięcie czwartego nieprzyjętego pytania, zmiana błędnej nazwy relacji i brak implicit clear blockera; kompletny candidate + wadliwe opcjonalne pytanie + failure correction. Nie trzeba dodawać kolejnych ogólnych testów nieznanego ID czy podstawowego source ownership — te przypadki są już obecne lub zaplanowane.

## UNVERIFIED

- Czy `gpt-4.1-mini` będzie wybierać i wypełniać nowy kontrakt poprawniej, tworzyć wartościowe kierunki i unikać bezcelowych powtórzeń. Redukcja pól technicznych jest uzasadniona; poprawa jakości wymaga nowych sesji live.
- Rzeczywista akceptacja nowego strict schema przez API, liczba tokenów, opóźnienia i skuteczność jednej correction w budżecie. Liczby pól w tym raporcie nie są pomiarem tokenów.
- Kompilator, manifest i nowy lifecycle recovery nie są zaimplementowane, więc ich deterministyczność, replay i bezpieczeństwo dopiero wymagają zaplanowanych regresji.
- Browser UI po tej zmianie: prezentacja bez interactions, odpowiedzi po reload, utrata HTTP i właściwe blokady. Przeglądarki w tym przeglądzie nie uruchamiano.
- Wydajność rosnącego context/ledger, wiele workerów, docelowy runtime, auth i trwałość infrastruktury produkcyjnej. Istniejąca lokalna transakcja SQLite nie jest dowodem gotowości produkcyjnej.

## Decyzja końcowa

**APPROVE WITH CHANGES.** Usunięcie technicznego grafu z odpowiedzi LLM i pozostawienie istniejącego writera/reducera jest właściwym kierunkiem. Przed implementacją trzeba domknąć B1–B5: zachowanie historycznych dowodów, zależności pochodzenia wewnątrz jednej grupy, zgodność PLAN, ciągłość rezultatów bez interaction i jedną ścieżkę zadawania nowych pytań.

Atomowość całej decyzji może pozostać świadomie przyjętym kompromisem v1, z opisanym kosztem dla nowych candidates. Nie ma podstaw, by już teraz ogłaszać sukces facylitacji albo bezwarunkową zgodność projektu z obecnym backendem.

Jedyny utworzony artefakt tego przeglądu: `docs/engine2-lpm-semantic-contract-review.md`. Przegląd kończy się na tym raporcie; nie rozpoczęto implementacji.
