# Engine 2 Light — Phase 1C: klasyfikator i przyrostowa pamięć

Data: 2026-10-11. Podstawa: [Phase 1](engine2-light-phase1.md), [ocena 45 tur Phase 1B](engine2-light-phase1b-live-evaluation.md) i [wcześniejsze porównanie pamięci](engine2-light-memory-live-evaluation.md).

Zmieniono instrukcje klasyfikatora, dodano jedną operację `withdraw` i dopuszczono pusty przyrost. Zachowano architekturę: trwały czat, trzy kolumny, niezależny klasyfikator i backend sprawdzający techniczną dopuszczalność zapisów. Nie dodano modelu prawdziwości, grafu, semantycznych filtrów, facylitatora, readiness ani Action Planu.

**Wynik offline: 66/66 testów PASS.** Testy potwierdzają możliwość wykonania i utrwalenia poprawnych operacji, historię oraz ochronę referencji. Nie potwierdzają, że rzeczywisty LLM będzie konsekwentnie wybierał te operacje. Kryterium aktualnej, kompletnej matrycy bez semantycznych duplikatów wymaga nowego testu live; w tym zadaniu nie wykonano żadnego wywołania API.

## Zmienione pliki

| Plik | Zmiana |
|---|---|
| [contract.mjs](../src/engine2-light/contract.mjs) | Wersja 2, wersja promptu 2, zamknięty wariant `withdraw`, instrukcje aktualności, kategorii i przyrostu |
| [classifier.mjs](../src/engine2-light/classifier.mjs) | Nazwa strict schema `engine2_light_classifier_v2`; nadal ten sam builder pełnego kontekstu |
| [memory.mjs](../src/engine2-light/memory.mjs) | Wycofanie tylko active, kontrola kolizji zapisów, licznik `withdrawnRecords`, legalny pusty przyrost |
| [service.mjs](../src/engine2-light/service.mjs) | Blokada commitu zapisanej odpowiedzi innej/nieznanej wersji po restarcie |
| [README modułu](../src/engine2-light/README.md) | Znaczenie operacji, statusów, zgodność wersji i komenda testów |
| [phase1.test.mjs](../tests/engine2-light/phase1.test.mjs) | Aktualizacja testu pustego przyrostu oraz wersji fixture trwałego recovery |
| [phase1c.test.mjs](../tests/engine2-light/phase1c.test.mjs) | 18 nowych testów mechaniki i kontrolowanych interpretacji dla incydentów E1–E14 |
| [README harnessu Phase 1B](../experiments/engine2-light-phase1b/README.md) | Nowe katalogi i zgoda dla Phase 1C; ograniczenie historycznego replay bez zmiany jego kontroli |
| Ten raport | Wyniki, ograniczenia i propozycja dalszej weryfikacji |

Nie zmieniono runtime'u innych silników, routingu, SEO, płatności ani sesji produkcyjnych. Nie zmieniono kodu providera i harnessu Phase 1B, historycznych odpowiedzi live, referencji ani istniejących preflightów. Nie przeprowadzono migracji.

## Wersja i znaczenie kontraktu

- Kontrakt: `engine2-light-classifier-2` (`VERSION`).
- Prompt: `engine2-light-classifier-prompt-2` (`PROMPT_VERSION`), wskazany także w pierwszej linii wiadomości systemowej.
- Strict schema name: `engine2_light_classifier_v2`.
- Envelope pozostaje `{ "items": [...], "tensions": [...] }`; bez nowych pól stanu problemu.
- Statusy rekordów pozostają dokładnie `active`, `needs_clarification`, `superseded`. Istniejące `resolve.outcome="confirmed"` jest wynikiem operacji, nie nowym statusem prawdziwości.

`active` oznacza aktualne ustalenie z rozmowy. Może zawierać „według wstępnej informacji”, „może mieć” lub „użytkownik podejrzewa”. Sam taki język nie wymaga formalnego workflow potwierdzania. `needs_clarification` opisuje konkretną, istotną nierozstrzygniętą niezgodność. `superseded` zachowuje zastąpioną lub wycofaną informację w historii.

LLM nadal odpowiada za znaczenie i dobór operacji. Backend nie potrafi rozpoznać, czy uzasadnienie jest prawdziwe lub czy dwa różne teksty znaczą to samo. Ma sprawdzić strukturę, niepusty powód, dokładne ID, status i kolizje zapisów.

## Dokładna semantyka operacji

| Operacja | Warunek / dane | Skutek |
|---|---|---|
| `add` | Nowe istotne ustalenie; text, category, context | Nowy active. Dokładna istniejąca równość strukturalna może zatrzymać ponowny zapis; bez fuzzy matching |
| `correct` | Istniejący niesuperseded targetId, pełna nowa treść/kategoria/kontekst, reason | Stary rekord superseded, nowy active. Instrukcje obejmują jawną korektę, zmianę decyzji, istotne doprecyzowanie i wyjaśnienie zmieniające treść |
| `uncertain` | Istotna nierozstrzygnięta niezgodność, opis i powód, targetId lub null | Nowy needs_clarification; wcześniejsze ustalenie pozostaje. Nie służy oznaczaniu każdego przypuszczenia |
| `duplicate` | Dokładne ID istniejącego niesuperseded rekordu, reason | Deklaracja równoważności, bez nowego zapisu. Opcjonalna; potwierdzenie nie wymaga generowania operacji |
| `resolve` | Wyłącznie needs_clarification, outcome i reason | confirmed → active, dismissed → superseded. Nie zmienia tekstu, kategorii ani kontekstu; reason nie jest treścią zastępczą |
| **`withdraw`** | Wyłącznie istniejący active, dokładne targetId, niepusty reason | active → superseded; bez nowego rekordu; historia zmiany i licznik withdrawnRecords |
| `unclassified` | Dosłowny fragment i powód, np. organizacja rozmowy/prośba o plan | Diagnostyka bez rekordu matrycy. Nowe wymaganie w tej samej wiadomości nadal zapisywane niezależnie |

Przykład wycofania istniejącej, nieaktualnej instrukcji:

```json
{
  "items": [
    {
      "kind": "withdraw",
      "targetId": "existing-record-id",
      "reason": "Użytkownik zakończył sprawdzanie dokumentu i podał nową kwotę; instrukcja oczekiwania już nie obowiązuje."
    }
  ],
  "tensions": []
}
```

`existing-record-id` to ilustracyjny placeholder, nie mechanizm rozwiązywania referencji. Rzeczywisty model musi skopiować dokładne istniejące ID z kontekstu.

### Walidacja i częściowe przyjęcie

`withdraw` dla nieistniejącego ID, needs_clarification lub superseded daje `TARGET_NOT_ACTIVE`; nie zmienia rekordu i nie zgaduje celu. Pusty/blank reason jest odrzucany przez istniejące sprawdzenie `EMPTY_CONTENT`, a brak pola przez walidację schematu. Wskazanie rekordu tworzonego w tej samej odpowiedzi nadal jest niedozwolone.

Zbiór operacji zmieniających ten sam cel obejmuje teraz correct/resolve/withdraw. Wiele takich zapisów w jednej odpowiedzi nie może wycofać i zastąpić tego samego rekordu w zależności od kolejności: `MULTIPLE_TARGET_WRITES` blokuje mutacje celu. Dotychczasowy mechanizm zachowuje treść odrzuconej korekty jako needs_clarification. Niezależny poprawny add nadal może zostać zapisany.

Ponowne `withdraw` już wycofanego rekordu jest błędem statusu, nie kolejnym wpisem historii. Ponowienie analizy tego samego messageId na poziomie serwisu zwraca wcześniej zapisany wynik; nie aplikuje operacji drugi raz ani nie wywołuje modelu ponownie.

Usunięto wymuszanie `NO_MESSAGE_ACCOUNTING` dla pustego `items`. `{ "items": [], "tensions": [] }` jest legalnym przyrostem bez zmian pamięci. Nie dowodzi kompletności ekstrakcji: `completenessVerified` pozostaje false. Prośba „podsumuj” według instrukcji powinna trafić do unclassified, ale backend nie rozpoznaje semantycznie tej prośby i nie odrzuca na jej podstawie pustego przyrostu.

Zachowano dotychczasowe znaczenie `unclassified`: daje status klasyfikacji partial, nawet gdy pominięcie było prawidłowe i zamierzone. W efekcie memoryDiagnostics.current może być false z powodu jawnie rozliczonej organizacji rozmowy. Nie zmieniono tego na ukrytą deklarację pełnej kompletności. Przyszły facylitator musi odróżniać unclassified od errors i od rzeczywistego braku wiedzy.

## Zmiany instrukcji wynikające z pilotażu

1. **Nowa informacja kontra przepisywanie pamięci:** przed add model ma wybrać między nowym ustaleniem, powtórzeniem, doprecyzowaniem i zmianą. Samo potwierdzenie może dać pusty przyrost. Zmieniony context nie uzasadnia kopii; context ma opisywać znaczenie/zakres, nie ID i datę przepisywania.
2. **Wyjaśnienie A/B:** zachować A=3, poprawić istniejącą niepewność na planowane B=4 lub odrzucić pending i dodać B. Nie potwierdzać tekstu „nie wiadomo”. Ewentualne stare aktywne kopie wycofać jawnie. Brak wyjaśnienia pozostawia wcześniejsze ustalenia i opis niepewności.
3. **Jawna korekta i zmiana decyzji:** correct właściwego rekordu, bez dodatkowego potwierdzania i bez równoległych aktywnych sprzecznych wersji. Nie wykonuje się correct wyłącznie dla ponownego potwierdzenia wtorku/budżetu.
4. **Kategorie:** codzienna istniejąca archiwizacja i dwa badania próbki to asIs; wymaganie codziennej archiwizacji oraz zakaz wiercenia to shouldBe. Zasób i nowy zakaz ponownego zakupu wymagają właściwego rozdzielenia, bez powtarzania posiadanego wyposażenia.
5. **Organizacja rozmowy:** „sprawdzę dokument”, „podsumuj” i prośby o plan nie tworzą roboczych faktów matrycy. Jeśli zawierają nowe ograniczenie lub korektę, trzeba zapisać je osobno. Po wyjaśnieniu 2800 zamiast 2500 można jawnie wycofać stary aktywny nakaz utrzymywania 2500 — bez automatycznego usuwania innych rekordów zawierających tę liczbę.
6. **Rzeczywiste sprzeczności:** lekkość i stabilność pozostają aktywne; opcjonalna opisowa obserwacja tensions nie wycofuje żadnego wymagania. Zmiana koloru nie tworzy sztucznej sprzeczności.

To instrukcje dla LLM, nie nowe reguły semantyczne backendu. Zmiana promptu nie naprawia automatycznie starej odpowiedzi i nie gwarantuje poprawnego zachowania kolejnego wywołania.

## Historia, storage i zgodność wersji

Nie zmieniono układu rekordów ani sposobu przechowywania oryginalnych wiadomości. Withdraw aktualizuje status/updatedAt istniejącego rekordu; zachowuje jego ID, text, context, category, reason pochodzenia, sourceMessageId i createdAt. Dziennik changes zapisuje ID wycofanego rekordu, active → superseded, bieżący sourceMessageId, czas i powód wycofania. Nowa interpretacja nie nadpisuje historycznej treści. Correct nadal zachowuje stary rekord i dodaje nowy. Builder wyłącza superseded z aktualnej pamięci, zachowując pełny transkrypt.

Terminalne historyczne wyniki pozostają odczytywalne. Nowe analizy mają classification.version=2; session.version nadal oznacza wersję utworzenia sesji, więc nie wymaga przepisywania starych danych. Nie uruchamiano nowych analiz na istniejących sesjach użytkownika.

Dodano minimalną blokadę recovery: `commitSavedResponse` wymaga wersji zapisanej analizy równej VERSION. Dawne lub niewersjonowane response_saved nie zostanie po restarcie zastosowane według nowych reguł (np. potraktowane jako poprawny pusty przyrost zamiast dawnego błędu). Zwraca `CLASSIFIER_VERSION_MISMATCH`, zachowuje wszystkie dane i nie uruchamia API. Obsługa takiego zapisu wymaga oryginalnego runtime zgodnego z wersją; nie dopisujemy wersji ani nie migrujemy odpowiedzi automatycznie.

### Harness Phase 1B

Provider i harness nadal importują rzeczywisty kod Engine 2 Light. W nowych przebiegach dostają nowy prompt i schemat bez dodatkowego adaptera. Manifest obejmuje wersję kontraktu, hash promptu, schematu i plików źródłowych. Zmiana powoduje nowy scopeHash. Stara zgoda nie przechodzi verifyApproval; wymagane są nowy preflight, nowy katalog danych i osobna zgoda kosztowa.

**Świadome ograniczenie:** próba replay historycznego `pilot-first-live` pod nowym kodem kończy się `REPLAY_CODE_OR_SCOPE_CHANGED` (exit 1). Sprawdzono to bez API i bez zmiany artefaktów. Historyczny replay 45/45 PASS wykonano przed zmianą i opisano w raporcie Phase 1B. Nowa wersja nie może być przedstawiana jako równoważny historyczny reducer: ma nowe pole diagnostyki i zmienioną dopuszczalność pustych items. Nie wyłączono zabezpieczenia hashy.

Do ponownego odtworzenia starego runu potrzebny jest pełny oryginalny kod zgodny z manifest.sources, z zachowanej rewizji lub kopii sprzed Phase 1C. Same artefakty nie stanowią archiwum źródeł. Nie dodano równoległej implementacji starego reducera. Dla nowo utworzonych przebiegów offline aktualny replay działa; w testach odtworzono wszystkie 85 tur pełnego kontrolowanego zakresu.

README zawiera komendy przygotowania nowych preflightów. Nie utworzono nowej zatwierdzonej zgody, nie nadpisano prepared/pilot ani prepared/full, nie uruchomiono live. Dotychczasowe zakresy CLI to nadal pilot=45 i full=85; proponowany niżej krótki zakres nie został dodany do harnessu.

## Testy i powiązanie z incydentami

Przed zmianami: **48/48 PASS** (31 Phase 1 + 17 harnessu). Po zmianach wykonano:

```sh
node --test tests/engine2-light/*.test.mjs experiments/engine2-light-phase1b/harness.test.mjs
```

Wynik: **66 testów, 66 PASS, 0 FAIL, 0 SKIP**, około 71,3 s. W skład wchodzi 31 istniejących testów Phase 1, 18 nowych Phase 1C i 17 harnessu. Testy sieciowe adaptera używają wstrzykniętego fetch testowego; nie wysyłają requestów OpenAI. Storage testów znajduje się w osobnych katalogach tymczasowych.

| Incydenty Phase 1B | Kontrolowana regresja / sprawdzana mechanika |
|---|---|
| E1 V/6; E2 late/14; E3 late/20 | Przyjęcie ograniczenia shouldBe oraz odrębnych opisów praktyki asIs i wymagania shouldBe bez automatycznej zmiany ich znaczenia |
| E4 late/21 | Pusty przyrost potwierdzenia bez nowej kopii i bez nowych changes |
| E5 late/22 | Nowe ograniczenie zakupów zapisane niezależnie od istniejących zasobów |
| E6 late/23 | Organizacja rozmowy w unclassified; budżet i matryca bez zmian |
| E7 late/24 | Poprawienie budżetu oraz oddzielny test withdraw historycznej instrukcji; inny budżet z tą samą liczbą pozostaje |
| E8 late/26 | Prośba poza klasyfikatorem bez przepisywania terminu i budżetu; pełne 26 kontrolowanych tur z zakresem w 25 |
| E9 sensor/4 | Pending zachowane bez aktywnej kopii przy braku wyjaśnienia |
| E10 sensor/5 | Poprawna zmiana pending na B=4, pozostawienie A=3; wycofanie błędnych active kopii. Odtworzenie wzorca trzech historycznych resolve nadal daje dwa TARGET_NOT_CLARIFICATION |
| E11–E13 sensor/6–8 | Kontrolowany ciąg ośmiu tur: brak montażu i kolejność działań zapisane przyrostowo; podsumowanie bez nowych rekordów i sztucznej sprzeczności |
| E14 multi/2 | Trzy kontrolowane tury wielofaktowe: właściwe jednostki, nowy limit, osobny zakaz ponownego zakupu, cel nie mylony z wynikiem |

Dodatkowo: zamknięty schemat withdraw, brak dodatkowych statusów, błędne/spacjowane/nowe ID, pending jako niedozwolony cel, pusty reason, ponowne wycofanie, kolizje correct/withdraw w obu kolejnościach, niezależny add obok błędu, trwałość po restarcie i idempotencja, naturalna niepewność bez statusu hipotezy, brak automatycznego veta semantycznego, zmiana koloru bez nowego napięcia, zachowanie obu sprzecznych wymagań, wersjonowanie recovery i odrzucenie starej zgody kosztowej.

Test odtwarzający problem sensor/5 świadomie pokazuje też ograniczenie: confirmed nadal może technicznie przyjąć nieaktualny tekst pending, jeśli model tak zdecyduje. Backend nie poprawia jego znaczenia. Wymiana tego wywołania na kontrolowaną poprawną odpowiedź sprawdza możliwość naprawy, a nie dowodzi, że prompt skłoni model do niej samodzielnie.

## Pozostałe ryzyka semantyczne

- Withdraw umożliwia właściwe wycofanie, ale także szkodliwą decyzję LLM wobec poprawnego active. Backend sprawdzi cel/status/reason, nie prawdziwość powodu. Test celowo potwierdza brak ukrytego veta.
- Dwa odmienne teksty lub konteksty nadal mogą utworzyć duplikaty. Odpowiedzialność semantyczna pozostaje po stronie LLM; dokładna deduplikacja nie rozwiązuje tego problemu.
- Legalny pusty przyrost może zamaskować pominięcie nowej informacji. Nie należy utożsamiać completed lub current z pełną matrycą.
- Resolve confirmed nadal wymaga prawidłowego odczytania istniejącej treści przez model. Poprawne reason nie aktualizuje text.
- Model może wycofać jeden z rzeczywistych konfliktujących wymogów lub nadmiernie zawęzić zakres wypowiedzi mimo instrukcji. Offline nie mierzy częstości tych błędów.
- Pełna historia może wspomagać retencję, ale zwiększa koszt i rozmiar kontekstu. Nie przetestowano nowego promptu na rzeczywistym modelu ani przy ograniczeniu historii.
- Unclassified/partial jest diagnostyką materiału poza matrycą, nie automatycznym powodem ponownego pytania do użytkownika. Tę różnicę musi respektować przyszła facylitacja.

## Proponowany krótki test live przed Phase 2 — do osobnego zatwierdzenia

Proponuję jedną replikację na tym samym przypiętym modelu, **18 wywołań**, bez retry i bez ręcznych poprawek:

1. Sensor-count: oryginalne 8 tur, aby sprawdzić rozstrzygnięcie oraz brak narastających kopii w 6–8.
2. Budżet: 6 wcześniej ustalonych wypowiedzi: budżet+termin+zakaz komputera, potwierdzenie, organizacja sprawdzania, jawna korekta 2800, zakres wszystkich nowych wydatków, prośba o kierunek. To krótki test operacji, nie zastępstwo testu retencji po ponad 20 turach.
3. Multi-statement: oryginalne 3 tury.
4. V-Clamp: 1 wielozdaniowa wypowiedź zawierająca cel, obecne praktyki, zakaz ingerencji w korpus i wymaganie przyszłego działania.

Ten nowy zakres wymaga najpierw jawnego przygotowania fixture, referencji i preflightu. Obecne CLI go nie obsługuje; nie należy uruchamiać pilot=45, przedstawiając go jako 18 wywołań. Koszt należy zatwierdzić po wyliczeniu preflightu nowego zakresu. Dla kontroli retencji potrzebny będzie następnie pełny late-correction 26; test rzeczywistej sprzeczności i jawnej zmiany decyzji także pozostaje potrzebny przed szerszym wdrożeniem.

Ręcznie oceniane kryteria: jeden aktualny zapis A=3 i planowanego B=4, brak pozostawionego „nie wiadomo” po wyjaśnieniu, brak nowych kopii przy podsumowaniu, poprawny budżet i jego zakres, zachowanie niezwiązanych ograniczeń, właściwe kolumny i jawne rozliczenie organizacji rozmowy. Sam replay, liczba zaakceptowanych items i koszt nie rozstrzygają jakości.

Zakończono na Phase 1C. Nie uruchomiono płatnego testu ani Phase 2.
