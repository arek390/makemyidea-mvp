# Engine 2 Light — Phase 1: niezależna pamięć i klasyfikacja

Zaimplementowano osobny moduł `src/engine2-light/`: sesje i trwałą historię wiadomości, przyrostową matrycę trzech kolumn, oddzielny kontrakt i wykonanie klasyfikatora, korekty oraz diagnostykę. Nie podłączono modułu do aplikacji ani publicznego API. Nie zmieniono Engine 1, istniejącego Engine 2 ani LPM.

Punkty odniesienia: [audyt Engine 1](engine1-audit-engine2-light-proposal.md), [eksperyment pamięci](engine2-light-memory-experiment.md), [ocena pilotażu](engine2-light-memory-live-evaluation.md). Najważniejsza uwzględniona obserwacja pilotażu: płynna odpowiedź asystenta nie dowodzi aktualizacji pamięci. W Phase 1 klasyfikator nie generuje odpowiedzi rozmówcy; jego rezultat jest niezależnie utrwalany i diagnozowany. Nie jest to kopia wariantu C: nie ma selektorów opartych na kopiowaniu tekstu i kontekstu; korekta wskazuje jedno istniejące backendowe ID.

## Pliki

Wszystkie poniższe pliki są nowe:

| Plik | Odpowiedzialność |
|---|---|
| [contract.mjs](../src/engine2-light/contract.mjs) | Wersjonowany zamknięty schemat, walidator typów i instrukcje samodzielnego klasyfikatora |
| [classifier.mjs](../src/engine2-light/classifier.mjs) | Budowa pełnego kontekstu, strict schema, jawnie wstrzykiwany provider, timeout i limity rozmiaru |
| [memory.mjs](../src/engine2-light/memory.mjs) | Niezależne zastosowanie interpretacji, korekty, statusy, minimalna historia i diagnostyka aktualności |
| [store.mjs](../src/engine2-light/store.mjs) | Odrębny trwały storage plikowy z blokadą między procesami i atomowym zastąpieniem pliku |
| [service.mjs](../src/engine2-light/service.mjs) | Własność sesji, idempotencja, kolejność, zapis wiadomości przed analizą, trwałe wykluczenie podwójnej analizy |
| [README.md](../src/engine2-light/README.md) | Interfejsy, uruchomienie testów i ograniczenia adaptera |
| [phase1.test.mjs](../tests/engine2-light/phase1.test.mjs) | Testy kontraktu, providera, trwałości, współbieżności, korekt i sześciu scenariuszy offline |
| [engine2-light-phase1.md](engine2-light-phase1.md) | Niniejszy raport |

Nie zmieniono routingu, handlerów, promptów innych silników, `package.json`, bazy, domen, SEO, płatności, istniejących sesji ani wyników eksperymentu. Moduły runtime importują tylko własny katalog i standardową bibliotekę Node. Wyłącznie testy wykorzystują wcześniejszy syntetyczny korpus scenariuszy.

## Model danych

Sesja ma `id`, `ownerId`, wersję kontraktu, czas utworzenia oraz proste listy `messages`, `records`, `changes`, `tensions`. Dodatkowo utrzymuje techniczne mapy idempotencji wiadomości i wykonań klasyfikacji. Nie ma claims, threads, relations ani planItems.

Wiadomość:

```json
{
  "id": "backend-uuid",
  "sessionId": "light_<hash-właściciela-i-klucza-żądania>",
  "role": "user",
  "text": "  Dostępny zasilacz ma 24 V.\n",
  "seq": 1,
  "createdAt": "2026-10-11T12:00:00.000Z"
}
```

Backend zachowuje dokładny tekst, w tym whitespace, końce linii i Unicode. `seq` jest wspólne dla wiadomości user/assistant. Czas i ID nadaje backend. Nie ma operacji edycji lub usuwania wiadomości. Metoda zapisu przyjmuje także wiadomość asystenta z przyszłej, odrębnej facylitacji, ale nie generuje jej.

Rekord matrycy:

```json
{
  "id": "backend-record-uuid",
  "sessionId": "light_<hash>",
  "text": "Budżet wszystkich nowych wydatków wynosi 2800 zł.",
  "category": "shouldBe",
  "context": "Kwota zastępuje wcześniejsze 2500 zł, nie jest dodatkiem.",
  "sourceMessageId": "message-with-explicit-correction",
  "status": "active",
  "reason": null,
  "createdAt": "2026-10-11T12:24:00.000Z",
  "updatedAt": "2026-10-11T12:24:00.000Z"
}
```

Kategorie: `asIs`, `notWorking`, `shouldBe`. Statusy: `active`, `needs_clarification`, `superseded`. Źródłem nowego rekordu jest analizowana wiadomość użytkownika; LLM nie liczy offsetów ani nie generuje identyfikatorów źródeł. Korekta zachowuje stary rekord i jego pierwotne źródło, zmienia jego status i tworzy nowy rekord. `changes` zawiera wyłącznie czas, recordId, sourceMessageId, status przed/po i powód. Nie utrzymuje grafu zależności.

Potwierdzenie niezmienionej treści `needs_clarification` pozostawia jej pierwotne źródło; źródło późniejszego potwierdzenia jest w `changes`. Surowa odpowiedź klasyfikatora dokumentuje dokładny target każdej interpretacji.

`tensions` to proste źródłowe notatki o konfliktach wymagań. Nie mają semantycznych krawędzi, nie unieważniają rekordów i w Phase 1 nie deklarują, że konflikt został rozwiązany.

## Kontrakt klasyfikatora

Wersja backendu: `engine2-light-classifier-1`. Schema strict: `engine2_light_classifier_v1`. Model zwraca wyłącznie `items` i `tensions`, bez technicznych ID nowych rekordów, revision, grafu zależności, offsetów, expectation, facylitacji, readiness i planu.

Przykład odpowiedzi na nową wiadomość o wyposażeniu i zakazie zakupu komputera:

```json
{
  "items": [
    {
      "kind": "add",
      "text": "Dostępny zasilacz ma 24 V.",
      "category": "asIs",
      "context": "Dostępne wyposażenie stanowiska."
    },
    {
      "kind": "add",
      "text": "Nie kupujemy nowego komputera.",
      "category": "shouldBe",
      "context": "Ograniczenie nowych wydatków; używany jest obecny laptop."
    }
  ],
  "tensions": []
}
```

Sześć prostych wariantów `items`:

| Kind | Dane modelu | Efekt |
|---|---|---|
| `add` | text, category, context | Nowy rekord `active` |
| `correct` | targetId lub null, pełny text/category/context, reason | Przy jednoznacznym istniejącym celu: stary `superseded`, nowy `active`; w przeciwnym razie nowy `needs_clarification` z diagnostyką |
| `uncertain` | targetId lub null, text/category/context, reason | Zachowanie podejrzenia jako `needs_clarification`, bez zmiany starego faktu |
| `duplicate` | targetId, reason | Model uznaje wypowiedź za powtórzenie istniejącego ustalenia; bez nowego rekordu |
| `resolve` | targetId, outcome: confirmed/dismissed, reason | Wyłącznie istniejące `needs_clarification` przechodzi do `active` lub `superseded` |
| `unclassified` | text, reason | Fragment poza matrycą pozostaje jawny w diagnostyce, z oryginalną wiadomością w historii |

Każdy obiekt jest zamknięty. Referencje mogą wskazywać wyłącznie rekordy istniejące przed odpowiedzią. Nie ma odwoływania się do elementu tworzonego wcześniej w tym samym pakiecie.

Prompt podaje znaczenie kolumn, w tym zaliczenie terminów, limitów i zakazów do `shouldBe`. Oddziela brak zasobu od rzeczywistego problemu; zabrania wyprowadzania potwierdzeń z wypowiedzi asystenta. Wymaga zachowania jednostek, przybliżeń, negacji, konfiguracji i zakresu oraz rozliczenia niesklasyfikowanej części wiadomości. Nie stosuje domyślnego progu istotności różnicy liczbowej.

Provider jest wstrzykiwany przez interfejs `generate(request, { signal })`. Builder i wykonanie klasyfikacji są zaimplementowane; nie dostarczono adaptera sieciowego ani nie podłączono istniejącego klienta API innego silnika. Nie ma domyślnego modelu, odczytu `.env`, klucza, płatnego wykonania, fallbacku lub automatycznej korekty odpowiedzi.

## Korekty i niejednoznaczność

- **3 → 4 czujniki bez wyjaśnienia:** kontrolowana interpretacja `uncertain` zachowuje trzy aktywne czujniki i dopisuje wymagający wyjaśnienia zapis o czterech. Backend nie rozstrzyga konfiguracji.
- **„Pomyliłem się, są 4”:** `correct` wskazuje istniejący rekord trzech czujników. Jeżeli wcześniej utworzono osobne podejrzenie, odrębne `resolve` zamyka właśnie je. Poprawność semantycznego rozstrzygnięcia należy do modelu.
- **Cztery dotyczą innego wariantu:** można skorygować treść i kolumnę rekordu wymagającego wyjaśnienia na planowany wariant B, zachowując aktywne trzy czujniki w A.
- **3 kg → 3,1 kg:** brak progu tolerancji. Model ocenia zakres, precyzję i znaczenie. Backend potrafi zachować niepewność lub przyjąć osobne konfiguracje; nie wybiera między nimi na podstawie liczby.
- **Zielony → niebieski:** jawna zmiana decyzji może zastąpić wskazany rekord bez zmiany pozostałych wymagań.
- **Lekkość i stabilność:** oba wymagania pozostają aktywne, a konflikt jest opisową notatką `tensions`. Nie staje się automatycznie pomyłką.

`targetId: null`, nieistniejący lub już wycofany cel poprawnie sformatowanej korekty nie prowadzi do zgadywania. Nowa treść otrzymuje `needs_clarification`, stary stan pozostaje, a diagnostyka podaje powód. Jeżeli dwa items próbują zmienić ten sam cel, żaden nie wycofuje go automatycznie; niezależne poprawne dodania nadal przechodzą.

Backend rozpoznaje tylko dokładną równość text/category/context/status przy tworzeniu identycznego rekordu. Nie normalizuje tekstu i nie używa podobieństwa. Parafrazy wymagają deklaracji `duplicate` przez model. Błędna deklaracja równoważności modelu nadal jest możliwa: jest zapisana w raw, lecz nie jest semantycznie odrzucana przez backend.

## Trwałość, idempotencja i rozdzielenie etapów

`appendMessage` zapisuje wiadomość niezależnie od `analyzeMessage`. Klucz zapisu jest trwale powiązany z dokładnym tekstem i rolą. Powtórzenie zwraca tę samą wiadomość; zmieniona treść pod tym samym kluczem daje `IDEMPOTENCY_CONFLICT`. Dwa identyczne teksty z różnymi kluczami pozostają dwiema rzeczywistymi wypowiedziami.

Przed wywołaniem modelu backend atomowo zapisuje `processing`. Kolejne żądanie analizy tej samej wiadomości zwraca ten stan lub zapisany wynik; nie wykonuje drugiego modelu. Inna wiadomość nie może być analizowana równolegle w tej sesji. Jej zapis do rozmowy jest jednak dozwolony. Wiadomości użytkownika analizowane są w kolejności, bez cichego przeskakiwania wcześniejszej nieprzetworzonej tury.

Po otrzymaniu wyniku osobny trwały zapis przechowuje raw i `response_saved`. Następny commit zapisuje matrycę, minimalną historię i końcowy stan wykonania wspólnie. Po utracie odpowiedzi dla wywołującego lub restarcie `response_saved` można zastosować bez ponownego modelu. Wielokrotne zastosowanie nie duplikuje rekordów.

Storage to jawnie wskazany, odrębny katalog lokalny. Stosuje blokadę katalogową między procesami, plik tymczasowy, synchronizację pliku, rename i synchronizację katalogu. Test sprawdza również konkurencyjny zapis tego samego klucza z dwóch osobnych procesów Node. Nie przeprowadzono migracji do bazy aplikacji.

## Błędy i diagnostyka

Niepoprawny JSON lub envelope nie zastępuje starej pamięci. W poprawnym envelope każdy item jest walidowany osobno. Niezależne poprawne informacje przechodzą mimo błędnej kategorii, referencji lub innej interpretacji. Żadna część klasyfikacji nie usuwa wiadomości.

Surowa odpowiedź, request bez sekretów, usage/metadane zwrócone przez provider, czas, status i diagnostyka są zachowane w wykonaniu. Dowolna treść wyjątku providera nie jest serializowana, ponieważ może zawierać sekrety; zapisywany jest bezpieczny kod błędu. Rozróżniono m.in. timeout, brak providera, pustą odpowiedź, limity kontekstu/odpowiedzi, błąd providera, JSON/schema i referencje.

Każdy wynik klasyfikacji podaje:

- liczbę nowych rekordów, duplikatów, rozpoznanych i zastosowanych korekt;
- liczbę nierozstrzygniętych podejrzeń i rozstrzygniętych wyjaśnień;
- listę niesklasyfikowanych fragmentów z powodem;
- odrzucone interpretacje, ścieżki i kody błędów;
- `completenessVerified: false` — strukturalna poprawność nie dowodzi kompletnego zrozumienia.

`memoryDiagnostics` pokazuje ostatnią wiadomość użytkownika, ostatnią przetworzoną sekwencję, oczekujące/błędne/częściowe wykonania i liczbę rekordów `needs_clarification`. `current` oznacza komplet technicznych wykonań `completed`, a nie prawdziwość faktów. Częściowo przetworzona wiadomość może być ostatnią przetworzoną, ale nie daje `current: true`. Dawne luki pozostają jawne, nawet jeśli późniejsze wiadomości przetworzono poprawnie. Otwarte wyjaśnienie jest oddzielne od tego wskaźnika.

Nie da się bez interpretacji wykryć każdego pominiętego faktu, jeżeli model go przemilczy. Wymóg `unclassified`, sygnał `NO_MESSAGE_ACCOUNTING` dla pustego items i przechowanie oryginału ujawniają część problemów; nie są semantycznym dowodem pokrycia wiadomości. Nie dodano backendowego sędziego podobieństwa lub kompletności.

## Wyniki testów

Polecenie bez API:

```sh
node --test tests/engine2-light/phase1.test.mjs
```

Wynik końcowy: **31 testów PASS, 0 FAIL**. W ramach sześciu testów scenariuszowych odtworzono **82 tury**: V-Clamp 24, czujniki 8, precyzja 10, lekkość–stabilność 8, późna korekta 26, prosty problem 6. Wszystkie oryginalne wypowiedzi pozostały zapisane; stan był porównywany z oczekiwanymi faktami po każdej turze.

Testy są rozdzielone funkcjonalnie: kontrakt i izolowany builder/provider; deterministyczne zastosowanie klasyfikacji; integracja serwisu z rzeczywistym storage plikowym; sześć scenariuszy z kontrolowanymi interpretacjami. Nie są testami jakości modelu live.

Pokryto dokładny tekst/Unicode i role, kolejność, własność sesji, restart, zapis przed analizą, konflikt klucza idempotencji, dwa równoległe żądania jednej analizy, zapis kolejnej wiadomości w trakcie, dwa procesy zapisujące ten sam klucz, przerwanie po zapisaniu raw, osierocone processing bez powtórzenia API, timeout i spóźniony wynik, awarię zapisu przed analizą, błędny JSON/envelope/item/referencję, niezależny częściowy sukces, korekty i źródła historyczne, niejednoznaczność, pomyłkę konfiguracji, zmianę koloru, brak progów liczbowych, duplikaty, konflikt wymagań, niesklasyfikowaną treść i jawne limity rozmiaru.

Test późnego budżetu sprawdza pojedyncze aktywne 2800, brak aktywnego 2500, zachowanie wtorku i zakazu nowego komputera oraz doprecyzowanie, że budżet obejmuje wszystkie nowe wydatki. Testy nie zmieniają wcześniejszej fixture; dla Phase 1 jawnie dodają kontrolowaną interpretację dostępności wyposażenia i zakresu wydatków. Wymóg polskiej instrukcji trafia do `shouldBe`, zamiast powielać niejednoznaczność starej referencji.

**Ograniczenie:** kontrolowany provider zna autorskie interpretacje. Wynik potwierdza, że zadeklarowane poprawne interpretacje można bezpiecznie utrwalić, a określone błędy zachowują się zgodnie z kontraktem. Nie dowodzi, że LLM sam wydobędzie wszystkie fakty, rozpozna istotność różnicy 3/3,1 kg lub dobierze poprawne cele korekt. Nowe płatne wywołania API: **0**.

## Ryzyka i otwarte decyzje

1. **Adapter produkcyjnego storage i uwierzytelnianie.** Implementacja jest lokalna, trwała i izolowana. Nie jest rozwiązaniem dla wielu hostów, efemerycznych dysków lub NFS. `ownerId` musi pochodzić z zaufanej warstwy wywołującej; nie ma jeszcze publicznego endpointu ani middleware logowania.
2. **Niepewny wynik po awarii procesu.** `response_saved` wznawia się bez modelu. `processing` bez odpowiedzi oraz pozostawiona blokada wymagają przeglądu operatora. Celowo nie przejmuje się ich po arbitralnym TTL i nie powtarza potencjalnie płatnego wywołania. Procedura ręcznego odblokowania i autoryzowanego ponowienia pozostaje do zaprojektowania przed udostępnieniem użytkownikom.
3. **Ponowienie błędnej klasyfikacji.** Wynik failed/partial pozostaje idempotentnie przypisany do wiadomości; nie ma jeszcze polecenia reanalizy z nowym ID wykonania. Kolejna wiadomość może wnieść korektę, lecz nie zamyka automatycznie starych diagnostycznych luk. To jawne ograniczenie tej fazy, nie ukryty mechanizm recovery.
4. **Semantyczna kompletność, deduplikacja i poprawność źródeł.** Backend nie ocenia, czy cytowana nowa wiadomość rzeczywiście uzasadnia cały rekord. Zła interpretacja, zła deklaracja duplicate lub pominięcie nadal są możliwe. Potrzebne będą oceniane odpowiedzi rzeczywistego klasyfikatora, osobno od facylitacji.
5. **Istotność różnic liczbowych i reguły pytań.** Nie ustalono arbitralnego progu 3 kg/3,1 kg. Ocena zależy od problemu i precyzji. Ta faza utrwala needs_clarification, lecz nie generuje pytania. Zasady priorytetyzacji wyjaśnień wymagają przyszłej facylitacji.
6. **Konflikty wymagań.** Zachowywane są opisowe obserwacje i oba wymagania. Cykl życia rozwiązanych lub błędnie rozpoznanych napięć nie został jeszcze zaimplementowany; historia napięć nie może być później traktowana jako zawsze aktualny zbiór problemów.
7. **Rozmiar i koszty.** Kontekst zawiera pełną rozmowę do analizowanej wiadomości i bieżące rekordy. Limity to 300 kB requestu, 200 kB odpowiedzi i 60 s na provider; przekroczenie daje jawny błąd, bez cichego skracania. Strategia długich rozmów, model, adapter API oraz limity tokenów/kosztów wymagają osobnego etapu i zgody na badania płatne.

Nie zaimplementowano produkcyjnego czatu, facylitatora, readiness, Action Planu, płatności, migracji ani integracji publicznego MakeMyProblem.work. Po Phase 1 zatrzymano prace.
