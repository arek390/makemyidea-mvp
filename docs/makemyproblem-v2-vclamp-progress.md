# V-Clampy: referencje, powtórzenia pytań i postęp facylitacji

Audyt załączonej diagnostyki z 2026-10-09 i minimalna poprawka lokalna. Wycinek kontekstu, surowego wyniku i odrzuceń zapisano jako `tests/fixtures/problemV2VClampProgress.json`; dane tokenów, kosztów i identyfikatory żądań dostawcy nie są potrzebne do odtworzenia błędu.

## Ustalenia potwierdzone

### Błąd techniczny: schemat dopuszczał sprzeczny kontrakt referencji

`problemV2Questions.js` wymaga jednej z form:

- istniejący insight: `testsInsightId = ID`, `testsInsightIndex = null`;
- insight z bieżącej tablicy propozycji: `testsInsightId = null`, `testsInsightIndex = indeks`;
- niezależne pytanie: oba pola `null`.

W załączniku pytanie zawiera ID `4f6706a1-ba5e-43cc-b42a-a54dc79296c4` **i** indeks `2`. Insight istnieje, a propozycja pod indeksem 2 aktualizuje właśnie jego. Admission insightu i mapa indeks/UUID działają poprawnie. Backend odrzuca kombinację dwóch referencji, zanim sprawdzi jej cel. Nie ma błędu kolejności zapisu ani brakującego insightu.

Poprzedni schemat ograniczał dozwolone ID, ale oba pola nadal były niezależnie nullable. Pozwalał więc wygenerować kombinację zabronioną przez walidator. Poprawka koduje wykluczające się formy w gałęziach `anyOf` schematu pytania. Nawet aktualizacja insightu nie wymaga dwóch referencji. Backend nadal odrzuca jednoczesne ID/indeks, nieistniejące cele, nieprawidłowe indeksy i insighty wycofane; niczego nie naprawia przez zgadywanie ani usuwanie drugiego pola.

### Problem jakości LLM i ograniczenie walidatora duplikatów

Kontekst zawiera całą rozmowę, cztery pytania `answered`, jawne `replyToQuestionId` oraz tekst odpowiadanego pytania. Obie odpowiedzi „nie” są widoczne. `currentQuestions` jest prawidłowo puste. Przyczyną nie jest utrata historii.

Pierwsze pytanie o wcześniejsze rozważenie/stosowanie modelowania ma późniejszą parafrazę o tym samym celu. Następna, najnowsza propozycja jest już **identyczna tekstowo** z tą parafrazą. Dotychczas backend sprawdzał tylko dokładną zgodność po `trim()`, a ocenę parafraz pozostawiał instrukcji LLM. Ta instrukcja w załączonej sesji nie zadziałała.

Najnowsza propozycja nie została zastosowana: odrzucono ją wcześniej z powodu referencji. Test odtwarza oryginalny błąd, a następnie pokazuje, że po poprawieniu samej referencji uzyskujemy `EXACT_QUESTION_ALREADY_ASKED`.

Interpreter zwrócił `no_information` dla „nie” na pytanie „Czy rozważałeś…?”. To błąd klasyfikacji LLM, nie deterministyczna reguła backendu. Prompt już wcześniej rezerwował tę klasę dla niewiedzy, ale nie zawierał wyraźnego przeciwprzykładu dla odpowiedzi przeczącej. Runtime oznacza wybrane pytanie jako `answered`, nie tworzy kart interpretacji i od razu uruchamia facylitatora. Źródła `no_information` nie mogą być dowodami domenowymi ani potwierdzeniem ważności.

### Problem jakości decyzji LLM: brak kierunków

Wynik zawiera `actionPlan.directions: []`, `inputs: []`, `collecting`, bez błędów admission ActionPlan. Model sam wybiera `EXPLORE`. Uzasadnienie rozpoznaje, że użytkownik nie rozważał modelowania, ale proponowane pytanie ponownie pyta, czy je rozważał. Uzasadnienie i wybrana czynność są niespójne.

Zapisane osiem interpretacji, cztery insighty i cztery odpowiedzi nie są źródłami ActionPlanInput ani progami przejścia. Insight nie staje się automatycznie potwierdzonym kierunkiem. W tym wyniku aktualizacje czterech insightów powtarzają wcześniejsze treści; `insight_updated` nie jest dowodem nowej wiedzy. `exploredAreas` to pamięć tematów, bez mechanizmu odblokowującego ponowne zadanie pytania.

Ścieżka kierunków jest aktywna: `admitActionPlanOutput` działa w każdym poprawnym wywołaniu, a runtime zapisuje przyjęte kierunki/inputy. Kandydat wymaga powiązanego pytania `importanceConfirmation`; potwierdzony kierunek wymaga oryginalnych dowodów ważności i może zostać ujęty w inpucie już w tym samym wyniku. Nie wymaga sprzeczności ani dowiedzenia hipotezy. Test na oryginalnym celu „Zależy mi na poznaniu rzeczywistego rozkładu…” potwierdza możliwość bezpośredniego capture. Osobny test przechodzi kandydat → pytanie o ważność → odpowiedź → potwierdzenie → input.

## Zakres poprawki

1. Schemat generacji wyklucza podwójną referencję pytania; normalne walidatory referencji pozostają nienaruszone.
2. Pytania w kontekście mają również `answers`: dokładne powiązane wypowiedzi użytkownika, identyfikatory i zapisany rodzaj wiadomości. Pełna rozmowa nadal jest przekazywana. Starych `no_information` nie przeklasyfikowujemy ani nie promujemy do dowodów.
3. Każde pytanie w schemacie wysyłanym do LLM wymaga `novelty`: `new`, `follow_up` albo `repeat`, odniesienia do wcześniejszego pytania i krótkiego uzasadnienia różnicy. Backend sprawdza kształt i referencję; `repeat` odrzuca jako `SEMANTIC_QUESTION_ALREADY_ASKED`. `follow_up` jest dozwolone także po odpowiedzi i w tym samym temacie. Dokładna kontrola duplikatów pozostaje aktywna niezależnie od deklaracji LLM. Starsze formaty odpowiedzi zachowują dotychczasową kompatybilność odtwarzania.
4. Instrukcja rozróżnia ponowne pytanie o tę samą informację od pogłębienia, np. pytania o dostępne warunki brzegowe zamiast ponownego „czy rozważałeś symulację?”. Aktualizacja insightu i tematy w `exploredAreas` nie uzasadniają powtórzenia.
5. Interpreter otrzymuje przeciwprzykłady: „nie” w kontekście pytania tak/nie jest odpowiedzią przeczącą; „nie wiem” oznacza niewiedzę; „chcę rozwiązania” jest prośbą o zmianę kroku rozmowy. Nie dodano słownikowego klasyfikatora.
6. Facylitator przed `EXPLORE` ma ocenić możliwość syntezy i capture celu pracy. Zakaz generowania gotowego rozwiązania nie blokuje identyfikacji kierunków. Prośba o rozwiązanie nie jest automatycznym potwierdzeniem ważności konkretnej interwencji. Powód dalszej eksploracji ma określać materialną lukę informacyjną.

Odrzucenie wszystkich pytań nadal korzysta z istniejącego komunikatu i ręcznego retry z przyczynami odrzuceń. Nie dodano wywołania recenzenta, dodatkowego automatycznego retry, heurystyki podobieństwa tekstów, limitu tur ani zmiany readiness. Transport, fallback, struktura Action Planu, dowody i admission kierunków pozostają bez zmian.

## Testy i ograniczenia

- Pełne `npm run test:unit`: **873/873**, 53 pliki.
- **21** nowych przypadków w `problemV2VClampProgress.test.ts`: odtworzenie incydentu i przesłoniętego duplikatu; istniejący/aktualizowany insight; indeks aktualizacji; referencje nieznane i podwójne; schemat XOR; odrzucenie parafrazy oznaczonej przez LLM jako `repeat`; poprawny follow-up; błędna ocena nowości; historia i retry; trzy rodzaje wypowiedzi; bezpośredni capture i pełna ścieżka potwierdzenia ważności.
- `npm run build`: sukces; istniejące ostrzeżenia o brakujących lokalnych zmiennych Supabase i wielkości bundla.
- ESLint dla trzech zmienionych plików aplikacji: sukces.

Testy odtwarzają rzeczywisty zapis diagnostyki oraz sterowane odpowiedzi dostawcy. Nie dowodzą trafności klasyfikacji i oceny semantycznej rzeczywistych modeli po zmianie promptu. Ocena `novelty` pochodzi z tego samego LLM: błędne oznaczenie parafrazy jako `new`/`follow_up` może nadal ją przepuścić. Backend nie udaje niezależnego rozumienia znaczenia. Dodane instrukcje i pola powiększają prompt/wynik; wpływ na czas obu modeli i jakość capture wymaga sprawdzenia na API. Nie wykonano wywołań live ani wdrożenia.

## Zmienione pliki

- `src/lib/server/makemyproblem-v2/problemV2Facilitator.js`
- `src/lib/server/makemyproblem-v2/problemV2Interpreter.js`
- `src/lib/server/makemyproblem-v2/problemV2Questions.js`
- `tests/unit/problemV2ConversationContinuity.test.ts` — dostosowanie testów schematu
- `tests/unit/problemV2VClampProgress.test.ts`
- `tests/fixtures/problemV2VClampProgress.json`
- ten raport i link w `src/makemyproblem-v2/README.md`
