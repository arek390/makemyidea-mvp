# Engine 2 Light — Phase 2B: Question-led Facilitation + Problem Readiness

Data: 2026-10-12. Stan: zaimplementowany izolowany prototyp, walidacja offline; bez nowego płatnego wywołania. Jakość pytań i semantycznej gotowości rzeczywistego modelu pozostaje niezweryfikowana.

## 1. Zakres i minimalna architektura

Phase 2B działa w `experiments/engine2-light-phase2b/`, niezależnie od historycznego Phase 2A. Zastosowano lokalną kopię niewielkiej infrastruktury prototypu, aby zachować poprzednią wersję, jej scopeHash i zapisane sesje jako punkt odniesienia. Nie utworzono drugiej implementacji klasyfikatora: oba prototypy korzystają z niezmienionego `LightMemoryService`, `FileSessionStore`, buildera kontekstu, admission i kontraktu Phase 1D w `src/engine2-light/`.

Przepływ:

1. Trwały zapis wiadomości użytkownika z kluczem idempotencji.
2. Istniejące wywołanie klasyfikatora → rzeczywiste admission matrycy.
3. Jedno wywołanie facylitatora z historią, matrycą, niepewnościami, diagnostyką oraz listą problemów.
4. Trwały raw w ledgerze → techniczne admission przyrostu problemów → trwała naturalna odpowiedź asystenta.
5. UI pokazuje matrycę, problemy i gotowość obliczoną z zapisanych ocen LLM.

Domyślnie obie role używają `gpt-6-astra`, reasoning medium. Nie dodano trzeciego wywołania readiness, selektora pytań, grafu semantycznego, podobieństwa tekstów ani generatora planu. Odpowiedzi asystenta trafiają do niezmiennej historii; nie są samodzielnie klasyfikowane jako fakty użytkownika.

## 2. Facylitacja

Nowa wersja instrukcji: `engine2-light-facilitator-prompt-2`. Instrukcja preferuje jedno krótkie pytanie, wyjątkowo dwa powiązane; jego odpowiedź powinna zmieniać zrozumienie problemu lub przyszłe działanie. Nakazuje pogłębianie konkretnego wątku, odróżnianie hipotez od ustaleń, brak powtórzeń po uzyskaniu odpowiedzi i zmianę podejścia po „nie wiem”. Nie narzuca stałej sekwencji tematów.

Wyraźna prośba o poradę dopuszcza rzeczowe wyjaśnienie, z zachowaniem celu facylitacji. Brak pytania jest legalny (`question: null`). Osiągnięcie jednej pozycji ready nie zamyka rozmowy. Pytania, opis problemu i ocena gotowości pochodzą wyłącznie od LLM; backend ich nie przepisuje.

Lista problemów ma obejmować odrębne kwestie wymagające praktycznych działań. Pojedyncza obserwacja, niewiadoma lub przypuszczalna przyczyna nie staje się automatycznie problemem. Nie dodano statusu kandydata: niepewność jest jawna w opisie, brakach i uzasadnieniu; jej znaczenie nadal wymaga oceny modelu.

## 3. Kontrakt odpowiedzi i listy problemów

Wersja danych: `engine2-light-problems-1`. Strict Structured Output ma trzy pola:

```json
{
  "reply": "Na jakiej średnicy leżą czujniki w porównaniu ze średnicą V-Clampy? To pomoże ocenić wpływ geometrii podparcia.",
  "changes": [{
    "op": "add",
    "kind": "problem",
    "description": "Niewiarygodny pomiar siły osiowej podczas skręcania V-Clampy.",
    "sourceMessageIds": ["<dokładne ID wiadomości użytkownika z history>"],
    "readiness": "needs_exploration",
    "missing": ["Geometria podparcia względem średnicy obejmy"],
    "rationale": "Geometria może zmienić sposób weryfikacji pomiaru."
  }],
  "question": {
    "purpose": "Rozróżnić wpływ geometrii od błędu pomiaru.",
    "expectedImpact": "Wybrać właściwy eksperyment weryfikacyjny."
  }
}
```

ID w przykładzie jest symbolem ilustracyjnym, nie legalnym źródłem produkcyjnym.

| Operacja | Dane modelu | Skutek |
|---|---|---|
| `add` | kind, description, sourceMessageIds, readiness, missing, rationale | Backend nadaje UUID; dodaje jedną pozycję |
| `update` | targetId i wszystkie powyższe pola | Zmienia jedną pozycję, zachowując jej UUID; może cofnąć ready |
| `withdraw` | targetId, sourceMessageIds, reason | Wycofuje pozycję bez usuwania historii |
| brak operacji | `changes: []` | Zachowuje wszystkie pozycje |

`kind`: `problem` / `contradiction`. `readiness`: `needs_exploration` / `ready`. `withdrawn` jest techniczną flagą cyklu życia, niezależną od readiness. Ponowne aktualizowanie wycofanej pozycji jest odrzucane; brak niejawnej reaktywacji. Przyszły wybór zakresu planu może odwoływać się do UUID bez przebudowy listy; wyboru ani struktury planu nie zaimplementowano.

Dane są w `session.phase2b.problems`:

- `items`: bieżące pozycje, także wycofane, z datami utworzenia i aktualizacji;
- `history`: operacja, indeks, turnId/messageId, źródła w operacji, before/after;
- `admissions`: paragon wykonania dla tury, raw, naturalny tekst, diagnostyka pytania, applied/rejected/errors.

Aktualizacja może zmienić zestaw bieżących źródeł; wcześniejsze źródła pozostają w before/after i niezmiennej historii czatu. Istnienie sourceId nie dowodzi semantycznego poparcia opisu — backend weryfikuje wyłącznie prawdziwe ID wiadomości użytkownika nie późniejszej niż bieżąca tura. Źródło asystenta, nieistniejące ID i źródło z przyszłości są odrzucane.

Techniczne zabezpieczenia: zamknięte schematy, wymagane pola, niepuste opisy/uzasadnienia, unikalne niepuste źródła, legalne statusy, istniejący niewycofany target, najwyżej jeden zapis na target w pakiecie, odrzucenie identycznego opisu tego samego rodzaju przy add. Ostatni warunek jest literalny; nie używa podobieństwa. Semantycznie podobne problemy musi rozpoznać model.

Schemat ma obiekt w korzeniu, wymagane wszystkie pola i `additionalProperties: false`; alternatywy operacji są zagnieżdżonym `anyOf`, a brak pytania reprezentuje null. Odpowiada to [udokumentowanemu podzbiorowi Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses). Transport stosuje `text.format` Responses API dla obu niezależnych schematów. Nie przeprowadzono nowej walidacji przez płatne API.

## 4. Readiness — decyzja A

`readiness()` liczy wyłącznie niewycofane pozycje:

| Stan | Status rozmowy |
|---|---|
| Brak pozycji | Rozpoznawanie problemu |
| Są pozycje, żadna ready | Pogłębianie |
| Co najmniej jedna ready | Gotowe do Action Planu |

Backend nie wyznacza readiness pozycji. Nie ma progów liczby pytań, rekordów czy sprzeczności. Trzy problemy, z których jeden jest ready, wystarczają; pozostałe są nadal widoczne jako wymagające pogłębienia. LLM może cofnąć ready przez update, gdy nowe fakty unieważnią poprzednie przesłanki.

Ready oznacza kontekst wystarczający do konkretnych wykonalnych działań z jawnymi założeniami, także eksperymentu; nie wymaga znalezienia ostatecznego rozwiązania. To instrukcja modelu, a nie semantyczna reguła backendu.

Przycisk „Przejdź do Action Planu” jest zawsze nieaktywny. Wyjaśnienie niedostępności generatora jest niezależne od gotowości. UI informuje neutralnie o możliwości dalszej eksploracji. Podczas analizy lub po błędzie przypomina, że widoczna lista reprezentuje ostatni zapisany stan.

## 5. Trwałość, częściowe odrzucenie i diagnostyka

Przyrost problemów i paragon admission są zapisane wspólnie w transakcji istniejącego FileSessionStore. Niezależne poprawne operacje pozostają przyjęte po błędzie innej operacji. Poprawny `reply` jest zachowany nawet przy odrzuceniu wszystkich zmian; błędna diagnostyka pytania również nie usuwa tekstu. Niepoprawny JSON pozostaje w raw, ale nie jest pokazywany jako naturalna wypowiedź.

Następnie istniejący serwis zapisuje odpowiedź asystenta ze stabilnym kluczem `assistant:turnId`. Restart między zapisem raw, admission i odpowiedzi odtwarza już zapisany wynik bez API. Paragon zapobiega ponownemu zastosowaniu add; klucz wiadomości zapobiega powieleniu wypowiedzi. Zmieniony raw dla tego samego paragonu jest konfliktem, nie nową decyzją.

Nie ma automatycznego retry modelu ani naprawy semantycznej. Kolejna tura przekazuje ostatnie cztery paragony problemów z rzeczywistymi odrzuceniami oraz bieżącą listę; to ograniczony kontekst diagnostyczny, nie rejestr automatycznie naprawionych błędów. Pełna historia pozostaje w eksporcie. Backend nie uznaje błędu za rozwiązany tylko dlatego, że zniknął z nowej odpowiedzi.

Eksport i kopiowanie zawierają `problemMemory`, źródła i historię, rationale/missing, question purpose/expectedImpact, applied/rejected/errors oraz istniejące requesty, raw, model, promptVersion, usage, reasoning tokens, koszt i latencję. Status transportu `completed` jest oddzielony od `facilitatorStatus: partial/failed` po admission.

Nie zmieniono statusów klasyfikatora. UI oddziela liczbę błędów admission/analizy od fragmentów poza matrycą. W historycznej sesji V-Clamp Phase 2A były **dwie tury**, obie partial, **zero błędów admission**; unclassified oznaczało prośbę o poradę i pytanie o wpływ średnicy, bez nowych faktów do matrycy. Partial nie jest tu dowodem wadliwej ekstrakcji.

## 6. Pliki

Wszystkie pliki implementacji są nowe w `experiments/engine2-light-phase2b/`:

- `problems.mjs` — kontrakt, techniczne admission, historia, readiness A;
- `facilitator.mjs` — prompt v2, pełny kontekst i strict schema;
- `engine.mjs` — użycie rzeczywistego klasyfikatora, commit problemów/odpowiedzi, replay i diagnostyka;
- `transport.mjs`, `config.mjs`, `server.mjs` — izolowana infrastruktura, niezależny scope, limity i lokalny serwer;
- `public/index.html`, `public/app.js`, `public/style.css` — chat, matryca, problemy, status i niedostępny plan;
- `prototype.test.mjs`, `problems.test.mjs` — regresje offline;
- `browser/chat.spec.ts`, `playwright.config.ts` — przeglądarkowy test realnego UI i backendu z mock providerem;
- `fixtures/v-clamp-first-message.txt` — kopia pierwszej oryginalnej wypowiedzi, bez zależności testów od prywatnego katalogu historycznego;
- `README.md`, `.gitignore` — lokalne uruchamianie i izolacja danych.

Lokalnie wygenerowano `approval.NOT-APPROVED.json` (gitignored). Raport: `docs/engine2-light-phase2b.md`. Nie zmieniano kodu żadnego wcześniejszego silnika, routingu, SEO, płatności ani historycznych sesji. Kontrola hashy 102 chronionych plików Phase 2A, Phase 1E i `src/engine2-light` wykazała zero zmian.

## 7. Testy

Pełny przebieg regresji: **141/141 PASS**, 119,76 s, obejmujący 114 wcześniejszych testów oraz 27 nowych. Po końcowej poprawce obsługi przerwanego zapisu dodano jeszcze jedną regresję; końcowy zestaw Phase 2B liczy 28 testów (17 infrastrukturalnych i 11 problemów/scenariuszy) i zakończył się **28/28 PASS**, 21,90 s. Wcześniejszych 114 testów nie zmieniono. Oba przebiegi wykonano bez API.

| Wymaganie | Co sprawdza kontrolowany test |
|---|---|
| A/B | Oryginalna wypowiedź V-Clamp, pytanie o geometrię, następnie autorska odpowiedź o średnicach i pogłębienie; następny kontekst widzi poprzednią odpowiedź |
| C/D/E | Jedna ready; trzy problemy z jednym ready; zero ready → Pogłębianie |
| F/G | Dodanie bez utraty starych pozycji; update zachowuje UUID i historię |
| H/I/L | Problem organizacyjny, „nie wiem”, prośba o poradę; dostarczony tekst i cel pytania zachowane bez przepisywania |
| J | Nowy fakt cofa ready; before/after dokumentuje zmianę |
| K | Restart, paragon, brak ponowienia i pełne dane do eksportu; osobny test przeglądarkowy obejmuje schowek/reload |
| Admission | Niepoprawne źródło/target, wycofanie, konflikt dwóch zapisów, duplikat literalny, niezależne poprawne zmiany i odpowiedź |
| Recovery | Crash po raw przed admission, po admission przed zakończeniem oraz obsłużony błąd zapisu odpowiedzi; brak dodatkowego API i podwójnych ID |
| Transport | Odrębne strict schematy, reasoning, limity, timeout/unknown cost, brak retry, odrzucenie starej zgody |

To testy kontrolowanych odpowiedzi. **Nie potwierdzają trafności rzeczywistych pytań Astra ani poprawności semantycznej ocen ready.** Test H/I/L weryfikuje przepływ przygotowanych wypowiedzi, nie umiejętność modelu reagowania na „nie wiem”. Testy nie mają ukrytych wywołań API.

Próba `npx playwright test --config experiments/engine2-light-phase2b/playwright.config.ts` została zablokowana przez `EPERM` przy uruchomieniu lokalnego serwera Node. Chromium nie uruchomił się; **brak E2E PASS**. UI ma testy przygotowane do wykonania lokalnie poza sandboxem. Nie zastąpiono ich sztucznymi asercjami zaliczenia.

## 8. Przykład V-Clamp i porównanie z Phase 2A

W kontrolowanym przebiegu:

1. Oryginalna pierwsza wypowiedź opisuje sztywne mandrele, trzy czujniki co 120°, niższy/zerowy odczyt naprzeciw śruby oraz cel pomiaru siły i rozkładu docisku uszczelki.
2. Facylitator pyta o relację średnic, dodaje jedną roboczą kwestię niewiarygodnego pomiaru i wskazuje brak geometrii. Nie tworzy osobnego problemu z każdej hipotezy.
3. Testowa odpowiedź: „V-Clamp ma średnicę 200 lub 300 mm, a czujniki zawsze leżą na średnicy 60 mm”. **To autorska fixture, nie treść historycznej sesji.**
4. Facylitator pyta o zachowanie sposobu centrowania przy zmianie średnicy; aktualizuje tę samą pozycję i jej brakujące informacje, nie tworzy duplikatu.

Historyczny Phase 2A zawiera dwie obszerne odpowiedzi eksperckie. Druga wypowiedź użytkownika była pytaniem o wpływ średnicy, nie podaniem średnic. Nie ma podstaw do porównania jakości pogłębienia po odpowiedzi liczbowej na podstawie samej historii.

Przyszłe kontrolowane porównanie: te same zamrożone wejścia użytkownika, model/effort, limity oraz stany początkowe w osobnych katalogach. Oceniać osobno trafność i wpływ pytań, zwięzłość, brak powtórzeń, odrębność problemów, uzasadnienie gotowości, korekty i zachowanie pamięci. Różne odpowiedzi asystenta zmieniają kolejne konteksty klasyfikatora, więc porównanie całych ścieżek nie izoluje samej zmiany promptu. Naturalną rozmowę ocenić dodatkowo; nie dopasowywać zamrożonych odpowiedzi do oczekiwań jednego wariantu. Żadnego z tych płatnych porównań nie wykonano.

## 9. Preflight i ograniczenia

ScopeHash przygotowanego zakresu:

`3b9b57eb3d2a9b141fe6295cf60086575d9fefa4800018c020b99720172ec43e`

Katalog live: `experiments/engine2-light-phase2b/data/live-first/`. Astra medium dla obu ról. Proponowane limity: wspólne 3 USD / sesja 3 USD / klasyfikator 1,5 USD / facylitator 1,5 USD. Zgoda ma **approved: false**. To nie kontynuacja starego zatwierdzenia za 3 USD. Hash obejmuje nowy prompt, schema, problem admission, kod wykonania, klasyfikator, modele, stawki, limity i katalog danych. Odrzucenie starego zakresu i niezatwierdzonego szablonu sprawdzono offline.

Prompt facylitatora wzrósł z 2240 do 3736 bajtów UTF-8; schemat ma 1695 bajtów. Ilustracyjny request z pierwszą wypowiedzią V-Clamp i pustą matrycą ma 7194 bajty; rzeczywisty request po klasyfikacji będzie większy. To bajty, nie tokeny ani pomiar kosztu live. Pełna historia, bieżące problemy i diagnostyka zwiększają kontekst; 64 kB pozostaje twardym limitem technicznym, bez cichego przycinania.

Ledger rezerwuje koszt przed transportem, osobno kontroluje limity roli, sesji i katalogu. Nierozliczony timeout utrzymuje rezerwę i blokuje kolejne płatne żądania. Ceny i model są przejętym profilem badawczym Phase 2A, nie nowym pomiarem rachunku API; przed nowym płatnym badaniem trzeba potwierdzić aktualność profilu i uzyskać odrębną zgodę.

Pozostałe ryzyka:

- Model nadal może nadmiernie mnożyć problemy, przypisywać źródłom niepoparte znaczenie lub przedwcześnie deklarować ready. Techniczne admission nie wykrywa tych błędów.
- Krótkie pytanie może nie mieć wartości; poprawny JSON i opis expectedImpact nie dowodzą trafności.
- Historia i diagnostyka rosną; po przekroczeniu limitu nie ma automatycznego streszczania.
- Częściowe odrzucenie może pozostawić listę niezgodną z nową wypowiedzią asystenta. UI pokazuje ostrzeżenie i realne admission, nie przerabia tekstu modelu.
- Po nieudanej analizie widoczna gotowość jest ostatnim zapisanym stanem, nie nową oceną po najnowszym fakcie.
- Kopia infrastruktury prototypu wymaga świadomego utrzymania; współdzielenie/refaktoryzacja wcześniejszych eksperymentów zostały poza zakresem.
- Brak live i niedostępna w sandboxie przeglądarka ograniczają potwierdzenie UX i jakości facylitacji.

Instrukcja mock, preflight i przyszłego zatwierdzonego live: [README](../experiments/engine2-light-phase2b/README.md). Domyślny mock uruchamia się przez `node experiments/engine2-light-phase2b/server.mjs --mock` pod `http://127.0.0.1:5189`. Nie uruchamiano Vite, `dev:all` ani produkcyjnej aplikacji.
