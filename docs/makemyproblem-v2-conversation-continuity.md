# MakeMyProblem V2: odrzucenia referencji i ciągłość rozmowy

Audyt i poprawka lokalna, 2026-10-09. Bez wywołań produkcyjnego LLM i bez wdrożenia.

## Przyczyna potwierdzona w kodzie

1. `problemV2Insights.js`, `admitProblemInsights`: `insightId: null` tworzy insight. Niepusty identyfikator oznacza aktualizację. Jeśli nie wskazuje istniejącego insightu, backend zwraca `UNKNOWN_INSIGHT`. Nieznany identyfikator nie jest identyfikatorem tymczasowym nowej hipotezy. Dotychczasowy schemat dopuszczał dowolny string, a prompt nie mówił wprost, że tworzenie wymaga `insightId: null`.
2. `problemV2Questions.js`, `prepareQuestionPanel`: `INVALID_TEST_INSIGHT_REFERENCE` oznacza niepoprawną kombinację pól referencji, np. jednoczesne ustawienie ID i indeksu. Poprawnie ukształtowana referencja do nieistniejącego lub odrzuconego insightu daje **inny** błąd: `UNKNOWN_TEST_INSIGHT`. Zatem zgłoszonego błędu pytania nie można przypisać wyłącznie odrzuceniu hipotezy.
3. `buildFacilitatorContext` przekazywał jako `currentQuestions` wszystkie `currentQuestionIds`, również karty `answered`, pozostawiane w panelu przez runtime. Tymczasem backend dopuszcza `retain`/`retire` wyłącznie dla bieżących pytań `open`. To potwierdzona niespójność kontekstu z kontraktem i źródło mylących celów operacji LLM. Historia nie uprawnia do ponownego otwarcia pytania.
4. Po poprawnej odpowiedzi transportowej/strukturalnej runtime zapisywał niezależne poprawne wyniki i bezwarunkowo usuwał `pendingOperation`. Lokalne odrzucenie wszystkich pytań przy decyzji `EXPLORE` nie dawało użytkownikowi wyjaśnienia ani możliwości ponowienia facylitacji.

Nie znaleziono surowej odpowiedzi z opisanego incydentu. Test rekonstruuje warunki dające dokładnie zgłoszone kody, używając nieznanego `insightId`, obu ustawionych referencji pytania i trzech `retain` na pytaniach `answered`. To dowód zachowania walidatorów, nie dowód konkretnych wartości pól wysłanych w tej sesji przez model.

## Referencje i kolejność zapisu

| Operacja | Pola odpowiedzi |
| --- | --- |
| Utworzenie insightu | `problemInsights[i].insightId = null` |
| Aktualizacja insightu | `insightId = ID zapisane w kontekście` |
| Pytanie testujące nowy insight | `testsInsightId = null`, `testsInsightIndex = i` |
| Pytanie testujące istniejący insight | `testsInsightId = zapisane ID`, `testsInsightIndex = null` |
| Niezależne pytanie eksploracyjne | oba pola `null` |

Dotychczasowa kolejność była poprawna: walidacja dowodów → admission insightów → mapa oryginalny indeks propozycji/UUID → walidacja pytań w stanie uwzględniającym zaakceptowane insighty → zapis insightów przed pytaniami. Odrzucone insighty nie otrzymują mapowania. Indeksy nie są zagęszczane po odrzuceniu wcześniejszej propozycji. Aktualizacja zachowuje ID i `createdAt`.

Poprawka zachowuje tę kolejność i wszystkie walidatory. Schemat wysyłany do obu modeli ogranicza trwałe ID insightów do zapisanych ID lub `null`. Dla `retain`/`retire` dopuszcza tylko aktualne otwarte pytania; gdy ich nie ma, wymaga pustych tablic. Prompt doprecyzowuje tworzenie, aktualizację i indeksowanie, bez zmiany zasad semantycznych.

`currentQuestions` zawiera teraz tylko bieżące pytania `open`, w kolejności panelu. `questionHistory` zawiera pozostałe pytania, również nadal wyświetlane karty `answered`. Pełna rozmowa i powiązania odpowiedzi pozostają dostępne. `retain` zachowuje otwarte pytanie, `retire` zamyka je z zachowaniem historii; żadna operacja nie otwiera ponownie historii. Zachowano dotychczasowy priorytet nierozwiązanych weryfikacji oraz pozostawianie otwartych pytań niewymienionych w operacjach.

## Odzyskanie ciągłości

Po zapisaniu poprawnych wyników runtime rozpoznaje łącznie: `collecting`, zero aktualnych otwartych pytań, zero zastosowanych nowych pytań, dodatnią liczbę propozycji pytań, ich odrzucenia oraz decyzję `EXPLORE` lub `TEST`.

W takim przypadku:

- zwraca `ok: false`, `FACILITATION_CONTINUITY_REQUIRED`; sukces wywołania LLM pozostaje osobną informacją, a walidacja semantyczna ma `with_rejections`;
- zapisuje przyczyny w `backendResult.continuity` i `pendingOperation.recovery`, z odczytem po ponownym załadowaniu sesji;
- pokazuje komunikat o zachowaniu informacji oraz przycisk ponowienia; nie dopisuje pustej wiadomości asystenta;
- ręczne ponowienie wywołuje wyłącznie facylitatora z aktualnym stanem, historią i `facilitationRecovery`; treść następnego kroku wybiera LLM;
- przy sukcesie usuwa `pendingOperation`; ponowne `retry` po zakończeniu zwraca `NOTHING_TO_RETRY` bez wywołania modelu;
- przy kolejnym błędzie zachowuje stan i możliwość następnego ręcznego ponowienia.

Nie dodano automatycznego wywołania po odrzuceniu semantycznym. Fallback transportowy nadal działa wyłącznie po timeoutcie Astra, maksymalnie dwie próby na operację z dotychczasowym wspólnym budżetem. Nie uruchamia się interpreter ani legacy generator.

Poprawne `questions: []` nie wymusza ponowienia, także przy `EXPLORE`. Przejście `MOVE_ON` / `sufficient_for_plan` może zakończyć eksplorację bez pytań i bez minimalnej liczby inputów, jeżeli przejdzie istniejącą walidację. Guard nie zmienia gotowości, dowodów, sprzeczności ani ActionPlanInput. Istniejące otwarte pytanie również wystarcza do zachowania ciągłości mimo odrzucenia wszystkich nowych propozycji.

## Walidacja

- `npm run test:unit`: **850/850**, 51 plików, w tym 22 nowe scenariusze referencji, historii, odrzuceń, ponowień i gotowości.
- Dodatkowy `npx vitest run tests/unit/problemV2ContinuityRendering.test.ts`: **2/2**, komunikat i akcja po odczycie zapisanej sesji, PL/EN. Łącznie 852 przechodzące testy jednostkowe.
- `npm run build`: sukces. Ostrzeżenia: brak środowiskowych zmiennych Supabase dla tego lokalnego buildu oraz wielkość bundla.
- ESLint dla pięciu zmienionych plików kodu aplikacji: sukces.
- Dodano scenariusz Playwright obejmujący komunikat po reloadzie, ręczne ponowienie, zachowanie historii i odblokowanie czatu. Wykonanie zablokowane przy starcie Vite: `listen EPERM 127.0.0.1:5173`; brak wyniku wykonania w przeglądarce.

## Pliki i granice zmiany

Kod: `problemV2Facilitator.js`, `problemV2Flow.js`, `problemV2Session.js` w `src/lib/server/makemyproblem-v2/`; `ProblemV2Page.tsx` i `types.ts` w `src/makemyproblem-v2/`.

Testy: nowe `problemV2ConversationContinuity.test.ts`, `problemV2ContinuityRendering.test.ts`; dostosowane `problemV2FacilitatorContext.test.ts`, `problemV2Flow.test.ts`; rozszerzony `tests/e2e/problemV2.spec.ts`. Dokumentacja: ten raport i link w README V2.

Pozostaje do sprawdzenia na rzeczywistym API: wpływ zmiennego schematu z ID na opóźnienie oraz skuteczność instrukcji obu modeli. Schemat i walidatory ograniczają referencje; nie gwarantują jakości semantycznej ani powodzenia następnego wywołania. Dotychczasowa ochrona przed duplikatami obejmuje tożsamość ID i dokładne powtórzenia treści; semantyczne parafrazy nadal ocenia model.

Guard działa przy przetwarzaniu kolejnego wyniku facylitacji. Nie rekonstruuje wstecz decyzji LLM dla wcześniej zapisanych sesji, których `pendingOperation` został już wyczyszczony i które nie przechowują odrzuconej odpowiedzi.
