# Engine 2 Light — Phase 2A: Natural Chat Prototype

## Wynik i granice weryfikacji

Zbudowano izolowany lokalny prototyp: **czat → istniejąca pamięć Phase 1D → osobny facylitator → trwała odpowiedź**, z matrycą i kopiowaniem pełnej diagnostyki. Adres po uruchomieniu: **http://127.0.0.1:5187/**. Serwer to osobny proces Node, bez nowego Vite ani zmian publicznego routingu. Domyślny tryb DEMO nie wykonuje sieciowych wywołań modeli.

**114/114 testów offline PASS**, w tym 97 wcześniejszych i 17 nowych. **E2E niezaliczone / niewykonane:** próba Playwright zatrzymała się na `EPERM` podczas uruchamiania lokalnego serwera w sandboxie, przed startem Chromium. Nie potwierdzono jeszcze zachowania schowka i układu w rzeczywistej przeglądarce. **Płatne API: 0.** Nie oceniano jakości nowego facylitatora.

Wdrożenie wynika z jawnego zlecenia Phase 2A jako prototypu badawczego. Nie zmienia wniosku [Phase 1E](engine2-light-phase1e-live-evaluation.md): Astra uzyskała 4/5 PASS, a pamięć sensor/8 pozostała niepełna. Nie naprawiano w tym zadaniu tych braków, nie zmieniano promptu v3 ani kontraktu v2 klasyfikatora. Pełna historia i jawne ograniczenia pamięci trafiają do facylitatora, aby można było zbadać rzeczywistą rozmowę bez udawania zakończonej walidacji pamięci.

## Pliki

Wszystkie nowe moduły są w [`experiments/engine2-light-phase2a/`](../experiments/engine2-light-phase2a/). Istniejących plików aplikacji nie zmieniono.

| Plik | Odpowiedzialność |
|---|---|
| [`config.mjs`](../experiments/engine2-light-phase2a/config.mjs) | Modele osobno dla dwóch ról, przypięte ceny, limity, scopeHash, weryfikacja zgody |
| [`facilitator.mjs`](../experiments/engine2-light-phase2a/facilitator.mjs) | Nowy prompt, builder kontekstu facylitatora, projekcja trzech kolumn |
| [`transport.mjs`](../experiments/engine2-light-phase2a/transport.mjs) | Adapter Responses dla strict klasyfikatora i tekstowego facylitatora, ledger wywołań, rezerwacje/usage/koszt, kontrolowany provider DEMO |
| [`engine.mjs`](../experiments/engine2-light-phase2a/engine.mjs) | Koordynacja tury przez rzeczywisty LightMemoryService, idempotencja, diagnostyka, odtworzenie zapisu po restarcie |
| [`server.mjs`](../experiments/engine2-light-phase2a/server.mjs) | Izolowany HTTP i statyczny UI, preflight/start, lokalny storage i blokada procesu |
| [`public/index.html`](../experiments/engine2-light-phase2a/public/index.html) | Dostępne kontrolki czatu, wybór sesji, panel pamięci, kopiowanie/eksport |
| [`public/app.js`](../experiments/engine2-light-phase2a/public/app.js) | Zapis jednym kliknięciem, statusy i odczyty, reload, idempotentne ponowienie zapisu, schowek/download |
| [`public/style.css`](../experiments/engine2-light-phase2a/public/style.css) | Czat i matryca obok siebie na desktopie, zwijany panel na telefonie |
| [`prototype.test.mjs`](../experiments/engine2-light-phase2a/prototype.test.mjs) | 17 testów offline rzeczywistego serwisu, storage, koordynacji, transportu i eksportu |
| [`playwright.config.ts`](../experiments/engine2-light-phase2a/playwright.config.ts), [`browser/chat.spec.ts`](../experiments/engine2-light-phase2a/browser/chat.spec.ts) | Test pełnej tury, reload, kopiowania i eksportu oraz ochrony endpointu; wyłącznie mock, osobny serwer 5188 i tymczasowe dane |
| [`.gitignore`](../experiments/engine2-light-phase2a/.gitignore), [`README.md`](../experiments/engine2-light-phase2a/README.md) | Izolacja danych/zgód i instrukcja macOS |
| Ten raport | Zakres, wyniki, ograniczenia |

Preflight utworzył również lokalny, ignorowany przez Git `approval.NOT-APPROVED.json`, z `approved:false`. Nie powstała aktywna zgoda live. Porównanie SHA-256 przed/po potwierdziło niezmienność **789 chronionych plików**: istniejących plików śledzonych przez Git oraz kodu i historycznych artefaktów objętych snapshotem Phase 1B/1E i pamięci Light. Nie zmieniono Engine 1, istniejącego Engine 2, LPM, płatności, SEO ani sesji użytkownika.

## Architektura i przepływ

```mermaid
sequenceDiagram
    participant U as Lokalny UI
    participant C as Koordynator Phase 2A
    participant S as LightMemoryService / FileSessionStore
    participant K as Klasyfikator Phase 1D
    participant F as Facylitator
    U->>C: POST tekst + stabilny klucz tury
    C->>S: Trwałe zgłoszenie tury i wiadomość user
    C-->>U: 202 + zapisany stan
    C->>K: Istniejący builder, prompt v3, schema v2
    K->>S: Surowa odpowiedź, rzeczywisty admission i zmiany
    alt completed lub partial
        C->>F: Pełna historia, matryca, diagnostyka i recovery
        F->>S: Trwały wynik wywołania i wiadomość assistant
    else failed
        C->>S: Jawny błąd; facilitator skipped
    end
    U->>C: GET status / reload / diagnostyka
    C-->>U: Odczyt trwałego stanu, bez nowego API
```

Używane są niezmienione `LightMemoryService`, `FileSessionStore`, `buildClassifierRequest`, `applyClassification` i `buildAdmissionRecovery`. Koordynator nie interpretuje semantycznie rekordów, nie zmienia pytań i nie naprawia ID. Matrycę zmienia wyłącznie dotychczasowy admission klasyfikatora. Facylitator korzysta ze wspólnej infrastruktury transportowej, lecz ma własny prompt, kontekst, model i adapter formatu **zwykłego tekstu**; nie jest kolejnym wywołaniem klasyfikatora.

W nowej sesji przechowywana jest osobna sekcja techniczna `phase2a` z wersją, konfiguracją i turami. Nie zmienia ona operacji/statusów pamięci Phase 1D. Wypowiedzi asystenta trafiają do tej samej uporządkowanej historii; następna analiza użytkownika otrzymuje również ich treść, aby rozumieć odpowiedzi typu „ten drugi”. Samo zapisanie wypowiedzi asystenta **nie uruchamia klasyfikacji i nie dopisuje faktów**.

Oddzielny ledger trwale zapisuje rezerwację przed każdym POST. Trwałość danych korzysta z istniejącego adaptera plikowego z blokadą, fsync i atomowym rename. Katalogi DEMO i live są różne. Nie importuje się runtime'u, baz ani providerów innych silników.

### Awarie, aktualność i współbieżność

- Każda tura ma jeden klucz. Powtórzony klucz/tekst zwraca wcześniejszą turę; inny tekst pod tym samym kluczem jest konfliktem. Druga karta nie może rozpocząć innej tury podczas aktywnej tury tej samej sesji.
- UI zapisuje klucz niezakończonego żądania lokalnie przed wysłaniem. Po utracie HTTP użytkownik może jawnie ponowić zapis tym samym kluczem. Backend nie ponawia z tego powodu klasyfikatora ani facylitatora. Odświeżanie statusu wysyła tylko GET.
- `partial` klasyfikatora nie blokuje facylitacji: przekazywane są przyjęte rekordy, niepewności, errors/rejected/unclassified i recovery. `completed` nie jest deklaracją kompletnego zrozumienia. Historyczne partial nie są przepisywane na sukces.
- `failed` klasyfikacji zatrzymuje turę, zachowując wiadomość i raw, jeżeli dotarł. Facylitator ma `skipped`. Błąd facylitacji zachowuje matrycę i wiadomość użytkownika; nie powstaje odpowiedź zastępcza.
- Po restarcie nie wykonuje się nowych wywołań modeli. Już trwale zapisany wynik można dokończyć lokalnie: admission zapisanej odpowiedzi klasyfikatora albo idempotentny zapis otrzymanej odpowiedzi asystenta. Inny przerwany stan jest jawnie `interrupted`; wiadomość zgłoszonej tury zostaje zachowana.
- Techniczny `memoryDiagnostics.current` nadal ma znaczenie Phase 1D. UI wyraźnie opisuje ograniczenia: przetworzenie wiadomości nie dowodzi semantycznej poprawności ani kompletności.

Nie dodano automatycznego retry płatnego requestu ani „napraw” semantycznych. Po awarii nowa wiadomość może kontynuować rozmowę, o ile pozwalają budżet i stan rozliczeń; nie jest to powtórzenie starej analizy.

## Kontrakt facylitatora

Wersja: **`engine2-light-facilitator-prompt-1`**. Wejście obejmuje systemową instrukcję i obiekt danych rozmowy:

```text
history: pełne wiadomości user/assistant w oryginalnej kolejności
currentMessageId
activeMatrix: asIs / notWorking / shouldBe
needsClarification
problemContradictions
memoryDiagnostics
classifier: status + rzeczywista diagnostyka bieżącej klasyfikacji
admissionRecovery: bieżące i wcześniejsze odrzucenia w projekcji Phase 1D
limitations: brak dowodu kompletności; propozycje asystenta nie są faktami użytkownika
```

Wyjście: **jedna niepusta odpowiedź tekstowa**, zapisywana dosłownie jako `assistant`. Brak JSON odpowiedzi facylitatora, formalnych strategii, compilerów, grafu, readiness procentowego i generatora Action Planu. Instrukcja dopuszcza konkretne kierunki bez pytania, wymaga unikania powtórzeń i rozróżnia pomyłki danych od konfliktów wymagań. Zaleca jawne przyznanie braku informacji i zachowanie ograniczeń, ale backend nie ocenia wartości odpowiedzi heurystyką.

Transport używa Responses API, `text.format.type=text` dla facylitatora oraz dotychczasowego strict schema dla klasyfikatora. Dla Astra: `reasoning.effort=medium`, bez temperature/top_p. Brak narzędzi, previous_response_id, fallbacku i automatycznej kompakcji. `store=false`, `stream=false`, `truncation=disabled`, `service_tier=default`. Model odpowiedzi musi być zgodny z żądanym modelem. Parametry tekstu i reasoning sprawdzono w [OpenAI Docs: Text generation](https://developers.openai.com/api/docs/guides/text) oraz [Reasoning models](https://developers.openai.com/api/docs/guides/reasoning). Nie wykonano autoryzowanego live nowego adaptera; poprawne stuby HTTP nie są dowodem jego zachowania dla obecnego klucza.

## Interfejs i diagnostyka

Desktop: czat po lewej, trzy kolumny i diagnostyka po prawej. Na szerokości telefonu panel pamięci startuje zwinięty, kolumny układają się pionowo. Jest nowa sesja, wybór zapisanej rozmowy, stan generowania, jawny błąd tury, liczniki rekordów, niepewności, napięcia, modele, statusy i usage. Nie ma edytora ręcznego przenoszenia rekordów. Treści rozmowy i modelu trafiają do DOM przez `textContent`, bez wykonywania HTML.

**Kopiuj diagnostykę** pobiera z backendu czytelny, kompletny JSON. Eksport JSON korzysta z tego samego źródła. Po reloadzie nie zależy od pamięci komponentu ani konsoli. Raport zawiera:

| Dane | Pole / źródło |
|---|---|
| ID i wersje sesji, konfiguracja | `version`, `session.id`, `session.version`, `session.phase2a` |
| Cała rozmowa i kolejność | `session.messages` |
| Wszystkie rekordy, także superseded | `session.records`; osobno `activeMatrix`, `pending` |
| Korekty, wycofania i źródła | `session.changes`, `sourceMessageId`, `classificationOperations.applied` |
| Sprzeczności | `session.tensions` |
| Raw, request i status klasyfikatora | `session.classifications` oraz `calls` |
| Odrzucone operacje i admission | `classificationOperations.rejected`, `admission`, diagnostyka każdej klasyfikacji |
| Recovery wysłane i obecne | request klasyfikatora/facylitatora; `admissionRecovery` w eksporcie |
| Kontekst i odpowiedź facylitatora | `calls[role=facilitator].request`, `.raw`, trwała wiadomość assistant |
| Model, prompt, usage, reasoning, koszt, czas | `calls`, `totals`, `roleTotals` |
| Kolejność, etap, rezerwacje i błędy | `calls.order/status/error`, `session.phase2a.turns` |

Nie serializuje się środowiska, klucza API ani nagłówków HTTP. Wyjątki dostawcy są zastępowane dozwolonym kodem, a nie zapisywane przez `error.message`. Odpowiedź API jest mapowana na potrzebne pola; nie eksportuje nieznanych metadanych/nagłówków. Nie ma automatycznej wysyłki diagnostyki na zewnątrz. Oryginalna treść wpisana przez użytkownika pozostaje oryginalna — jeżeli użytkownik sam wklei sekret do rozmowy, należy traktować cały taki eksport jako poufny; backend nie zmienia jego wypowiedzi.

## Model kosztowy i zgoda

Domyślnie klasyfikator i facylitator: **GPT-6 Astra medium**, osobno konfigurowane. Dostępny jest także jawny profil mini; nie uruchomiono porównania ani downgrade.

| Limit | Ustawienie początkowe |
|---|---:|
| Klasyfikator / sesja | 3 USD |
| Facylitator / sesja | 3 USD |
| Łącznie / sesja | 5 USD |
| Wszystkie sesje w katalogu eksperymentu | 10 USD |
| Wywołania / sesja; wszystkie | 40; 80 |
| Output na wywołanie, wraz z reasoning | 6000 tokenów |
| Timeout transportu; klasyfikatora | 180 s; 185 s |
| Request; odpowiedź API | 64 000 B; 250 000 B |
| Wiadomość użytkownika | 16 000 B |

Ceny Astra: input 10, cached 1, cache-write 12,50, output 50 USD/mln tokenów; sprawdzone w [oficjalnej karcie modelu](https://developers.openai.com/api/docs/models/gpt-6-astra). Ceny mini są przypięte do profilu Phase 1E: input/cache-write 0,40, cached 0,10, output 1,60 USD/mln. Dane wejściowe ograniczono do rozmiarów daleko poniżej progu długiego kontekstu. Nie używa się Fast/Flex/Batch ani specjalnych endpointów regionalnych.

Przed POST zapisywana jest rezerwa: `(requestBytes + 4096) × najwyższa stawka input/cache-write + max_output_tokens × output`. To konserwatywne oszacowanie wejścia tekstowego z marginesem, nie tokenizer API ani gwarancja kwoty faktury. Po poprawnym usage rezerwę zastępuje wyliczony koszt. Cache-read, cache-write i zwykły input są rozłączne; reasoning nie jest dodawane drugi raz do output.

Pomiar offline krótkiego przykładu o niestabilnym odczycie siły, z pustą matrycą: request klasyfikatora 11 418 B, rezerwa **0,493925 USD**; facylitatora 3 228 B, rezerwa **0,39155 USD**. Drugi rzeczywisty request będzie większy o przyjętą pamięć/diagnostykę. Nie są to koszty rzeczywistych odpowiedzi. Warunkowo: łącznie 8000 input i 1800 output w dwóch zadaniach Astry daje około 0,17 USD bez cache lub 0,19 USD, gdy całe wejście jest cache-write. Dłuższa historia i więcej reasoning zmieniają wynik; nie obiecujemy liczby tur, którą sfinansuje limit.

Nieznane usage, timeout lub przerwanie z rezerwacją pozostawiają nierozliczoną kwotę i blokują kolejne płatne wywołania w katalogu. Nowa sesja nie zeruje globalnego limitu. UI osobno pokazuje znany koszt i nierozliczone rezerwy. Jedna tura może skończyć się po klasyfikatorze, jeżeli nie wystarcza rezerwy dla facylitatora; taki częściowy postęp zostaje zachowany.

Zgoda wiąże konfigurację, modele, ceny, prompt/schema, kod koordynatora/transportu i pamięci oraz absolutny katalog danych. Przygotowany scopeHash:

```text
c0adf7a174b819384cb29aba081307e94a96a561a2056c9321517270567f95c3
```

Zweryfikowano zgodność szablonu z aktualnym kodem i `approved:false`. **Propozycja 10 USD nie oznacza zgody na wydatek.** Stare zgody Phase 1B/1E nie autoryzują Phase 2A. Start live bez właściwej zgody lub klucza zostaje przerwany przed API.

## Wykonane testy

Polecenie:

```sh
node --test tests/engine2-light/*.test.mjs experiments/engine2-light-phase1b/*.test.mjs experiments/engine2-light-phase1e/*.test.mjs experiments/engine2-light-phase2a/prototype.test.mjs
```

**114 PASS, 0 failed, 0 skipped; 106,80 s.** Zachowano 97 poprzednich testów i dodano 17. Nowe regresje obejmują:

1. Zapis wiadomości przed providerem, rzeczywiste admission, kontekst facylitatora, trwały zapis assistant i odczyt po restarcie.
2. Podwójne zgłoszenie tego samego klucza, konflikt tekstu, druga karta, utrata potwierdzenia i brak powtórnych wywołań po restarcie.
3. Awarię klasyfikatora, zachowanie wiadomości, pominięcie facylitatora i brak sekretu z wyjątku w diagnostyce.
4. Awarię facylitatora przy zachowaniu przyjętej matrycy.
5. Partial admission obok poprawnego add, unclassified, napięcia i jawne recovery przekazane facylitatorowi.
6. Wcześniejszą odpowiedź asystenta w następnej klasyfikacji, bez automatycznego zapisywania jej jako faktu.
7. Niepoprawny JSON klasyfikatora z zachowanym raw i bez facylitacji.
8. Blokowanie przed transportem przez limit roli, sesji i całego katalogu.
9. Rozdzielenie strict klasyfikatora od tekstowego facylitatora; niezależne modele i parametry.
10. Adapter Responses z kontrolowaną odpowiedzią, koszt reasoning/cache i rozróżnienie limitu output od błędnego JSON.
11. Timeout, utrzymanie rezerwy, blokadę następnego kosztu i brak nadpisania wyniku przez spóźnionego providera.
12. Zgodę związaną z modelem, limitem, katalogiem, kodem i promptami; domyślne mock.
13. Lokalny zapis już otrzymanej odpowiedzi po awarii, dokładnie raz, bez API.
14. Izolację importów od innych silników i obecność kontrolki diagnostyki.
15. Osobny limit facylitatora oraz zachowanie kosztu udanej klasyfikacji po odmowie następnego wywołania.
16. Odzyskanie wiadomości zgłoszonej przed awarią, bez automatycznej analizy.
17. Rzeczywiste handlery HTTP wywołane bez otwierania portu: zapis, diagnostyka, ochrona Origin i brak dostępu do `.env.local`.

Sprawdzono również składnię nowych modułów UI/serwera i wygenerowano preflight bez sieci. Testy kontrolowanych odpowiedzi nie dowodzą jakości facylitacji ani poprawy semantyki pamięci.

### Próba przeglądarkowa

Uruchomiono Playwright; konfiguracja próbowała wystartować własny serwer Node na 5188. Wynik:

```text
[WebServer] Phase 2A: EPERM
Error: Process from config.webServer was not able to start. Exit code: 1
```

Nie uruchomiono nowego Vite, nie używano serwera na 5173/5176. Blokada wystąpiła przed uruchomieniem testów i Chromium, więc nie jest dowodem błędu selektora/UI ani dowodem blokady samej przeglądarki. W tej sesji nie ma możliwości eskalacji uprawnień sandboxa.

Do wykonania poza sandboxem jest **jedno polecenie**:

```sh
npx playwright test --config experiments/engine2-light-phase2a/playwright.config.ts
```

Pierwszy test korzysta z faktycznego UI i backendu oraz kontrolowanego providera: klik → jedna wiadomość → klasyfikacja → facylitacja → zapis → matryca, następnie powtórne kliknięcie, reload, rzeczywisty schowek, eksport pliku, panel mobilny i powrót do starej sesji. Drugi sprawdza Origin oraz niedozwoloną ścieżkę. Oba pozostają niezweryfikowane w rzeczywistym przebiegu przeglądarkowym.

## Uruchomienie i pierwszy test naturalny

Pełna [instrukcja macOS](../experiments/engine2-light-phase2a/README.md) opisuje tryb mock, preflight, zmienne limitów i warunkowy start live. Szybki start bez API:

```sh
node experiments/engine2-light-phase2a/server.mjs --mock
```

Następnie http://127.0.0.1:5187/. Demo pozwala przejść mechanikę rozmowy i eksportu, ale odpowiada kontrolowanym tekstem. Pierwszy naturalny test wymaga osobnej zgody na budżet, aktywnej kopii zgody i klucza wyłącznie po stronie backendu. Zalecana kolejność: najpierw uruchomić test przeglądarkowy, potem zatwierdzić mały zakres live, prowadzić jedną rozmowę bez gotowego skryptu, wprowadzić korektę, sprawdzić odwołanie do wcześniejszej propozycji, odświeżyć stronę i skopiować diagnostykę.

Oceniać osobno: użyteczność pytań, konkretność kierunków, nieprzedłużanie rozmowy, zachowanie niepewności oraz wierność pamięci. Nie uznawać zwykłego `completed`, płynnego języka lub zera odrzuceń za dowód poprawnego rozumienia.

## Pozostające ograniczenia i ryzyka

- Pamięć zachowuje znane ograniczenia Phase 1D/1E: możliwe pominięcia, duplikaty i błędna kategoria mimo poprawnego admission. Nie dodano heurystycznej naprawy ani semantycznego veta.
- Facylitator otrzymuje historię, ale może błędnie ją zinterpretować lub zadać powtórzone pytanie. Weryfikacja jakości pozostaje zadaniem live. Nie wdrożono generatora planu ani bramki readiness.
- Cała historia jest wysyłana, bez automatycznego streszczania. Po przekroczeniu limitu powstaje jawny błąd; nie ma ukrytego ucinania kontekstu. Długość naturalnej sesji wymaga pomiaru.
- Timeout nie dowodzi, że dostawca nie naliczył kosztu. Nierozliczona rezerwa zatrzymuje dalszy eksperyment; jej rozstrzygnięcie jest ręczne poza automatyczną rozmową.
- Storage i blokady są lokalne. Nie jest to wieloużytkownikowy serwis, nie ma logowania ani ekspozycji w LAN. Wymuszone zabicie procesu może pozostawić blokadę katalogu; instrukcja wymaga sprawdzenia, czy proces nie działa, przed jej ręcznym usunięciem.
- E2E, rzeczywisty schowek i wizualna responsywność nie zostały potwierdzone z powodu EPERM. Test został dodany, ale nie otrzymał PASS.
- Limity i dostęp do rzeczywistego API, jakość promptu facylitatora i latencja dwóch kolejnych generacji pozostają niezweryfikowane dla nowego przepływu. Nie wykonywano płatnych testów ani wdrożenia produkcyjnego.
