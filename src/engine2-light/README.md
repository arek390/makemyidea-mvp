# Engine 2 Light — Phase 1C

Niezależny fundament pamięci: trwała rozmowa, przyrostowe rekordy trzech kolumn, osobny klasyfikator. Brak importów logiki Engine 1, Engine 2, LPM lub eksperymentu; brak routingu i domyślnego połączenia sieciowego.

Uruchomienie testów z katalogu repozytorium:

```sh
node --test tests/engine2-light/*.test.mjs
```

Testy używają kontrolowanych providerów, oryginalnych syntetycznych scenariuszy oraz własnych katalogów tymczasowych. Nie wczytują `.env` i nie wywołują API.

## Publiczne interfejsy

```js
import { FileSessionStore } from './store.mjs';
import { LightMemoryService } from './service.mjs';

const service = new LightMemoryService({
  store: new FileSessionStore('/osobny/katalog/danych/light'),
  provider, // jawnie wstrzyknięty, bez automatycznego wyboru modelu
});
const session = await service.createSession({ ownerId: trustedOwnerId, key: sessionRequestKey });
const auth = { sessionId: session.id, ownerId: trustedOwnerId };
const message = await service.appendMessage({
  ...auth, key: messageRequestKey, role: 'user', text: originalText,
});
// Osobny etap. Błąd nie cofa zapisu wiadomości.
const classification = await service.analyzeMessage({ ...auth, messageId: message.id });
const state = await service.getSession(auth);
```

`ownerId` pochodzi z zaufanej warstwy wywołującej, nie z niezaufanego body publicznego requestu. Moduł sprawdza własność, ale nie implementuje uwierzytelniania. `appendMessage` obsługuje także rolę `assistant` w celu utrwalania przyszłych odpowiedzi; nie generuje ich i nie traktuje jako samodzielnego materiału do klasyfikacji.

Provider implementuje `generate(request, { signal })` i zwraca `{ content, usage?, model?, requestId? }`. `content` to dokładny tekst JSON odpowiedzi modelu. Request zawiera wersję kontraktu, wiadomości system/user i strict `response_format`, lecz nie zawiera wyboru modelu, klucza, endpointu ani retry. Przyszły adapter transportu musi obsłużyć `AbortSignal`, limity kosztu i odmowy API; w tej fazie nie dostarczono adaptera sieciowego ani nie podłączono istniejącego klienta innego silnika.

## Zapisy i ponowienia

Sesja ma osobny plik JSON. Każda krótka transakcja stosuje blokadę katalogową, zapis do pliku tymczasowego, `fsync`, rename i `fsync` katalogu. Wiadomości i rekordy mają backendowe ID. Key zapisu jest trwale powiązany z dokładnym tekstem i rolą; inna treść pod tym samym key daje `IDEMPOTENCY_CONFLICT`.

Klasyfikacja: `processing` → `response_saved` → `completed | partial | failed`. Trwałe `processing` powstaje przed wywołaniem providera. Ponowne żądanie tej samej wiadomości zwraca zapisany wynik lub stan wykonania; nie uruchamia modelu drugi raz. Jedna sesja może mieć tylko jedną analizę w toku; nowe wiadomości nadal można zapisywać. Nowe wiadomości użytkownika analizuje się w kolejności.

`response_saved` można bezpiecznie zastosować ponownie po restarcie: commit zapisuje rekordy i terminalny stan klasyfikacji razem. Osierocone `processing` lub blokada po awarii nie są automatycznie przejmowane. Nie ma ukrytego retry. Po restarcie przed utrwaleniem odpowiedzi wymagany jest przegląd operatora; nie dostarczono jeszcze procedury ponownego płatnego wykonania. Wynik `failed`/`partial` również nie uruchamia modelu ponownie pod tym samym messageId.

## Interpretacje

Kontrakt: `engine2-light-classifier-2`; prompt: `engine2-light-classifier-prompt-2`; strict schema name: `engine2_light_classifier_v2`. Matryca przechowuje aktualne ustalenia rozmowy, nie zweryfikowane obiektywnie fakty. `active` nie jest poziomem pewności. Sformułowania „chyba” i „podejrzewam” pozostają w naturalnej treści; `needs_clarification` dotyczy konkretnej istotnej niezgodności. Nie dodano nowych statusów.

- `add`: nowy aktywny rekord.
- `correct`: jeden istniejący `targetId`, pełny tekst, kategoria, kontekst i powód; stary rekord staje się `superseded`, nowy otrzymuje ID i źródło bieżącej wiadomości.
- `uncertain`: nowy `needs_clarification`; nie zmienia oryginalnego faktu. `targetId` może być `null`.
- `duplicate`: jawna deklaracja modelu, że nowa wypowiedź powtarza istniejący rekord.
- `resolve`: potwierdzenie lub wycofanie istniejącego `needs_clarification`; bez zmiany jego tekstu. Zmianę tekstu obsługuje `correct`.
- `withdraw`: jeden istniejący **active**, `targetId` i niepusty `reason`; przejście do `superseded` bez nowego rekordu. Tekst, kontekst i źródło pozostają; dziennik zapisuje zmianę oraz źródło wycofania. Błędny/nieaktywny cel daje `TARGET_NOT_ACTIVE`. Backend nie ocenia prawdziwości uzasadnienia.
- `unclassified`: fragment niewprowadzony do matrycy z jawnym powodem.

`correct` obejmuje także istotne doprecyzowanie i wyjaśnienie zmieniające treść. `resolve confirmed` potwierdza dokładnie istniejący tekst, nie treść nowego reason. Wyjaśnienie A=3/B=4 wymaga poprawnego zapisu B i zakończenia starej niepewności, a nie potwierdzenia „nie wiadomo”. `withdraw` umożliwia usunięcie z projekcji wcześniejszej błędnie aktywowanej kopii lub nieaktualnej instrukcji. Sprzeczne wymagania pozostają aktywne, dopóki rozmowa nie uzasadnia zmiany.

Puste `items` jest legalnym przyrostem, np. dla samych powtórzeń; nie ma obowiązku generowania `duplicate` dla każdego potwierdzenia. Polecenie „podsumuj” powinno zostać rozliczone przez `unclassified`, bez zmiany matrycy. Materiał organizacyjny nie wymaga `add`; nowe ograniczenie w tej samej wypowiedzi nadal wymaga zapisu. `unclassified` zachowuje dotychczasowy status `partial`, nawet jeśli pominięcie jest zamierzone; `current=false` nie oznacza wówczas automatycznie błędnej pamięci.

Brak lub niejednoznaczność celu poprawnie sformatowanej korekty zachowuje jej treść jako `needs_clarification`, diagnostykuje błąd i pozostawia stare fakty. Wiele zapisów `correct`/`resolve`/`withdraw` tego samego celu w jednym wyniku jest blokowane przez `MULTIPLE_TARGET_WRITES`; niezależne poprawne items nadal przechodzą. Ponowne wycofanie superseded jest błędem statusu; ponowienie całej analizy tego samego messageId zwraca już zapisany wynik bez powtórnego zastosowania. Nie można wskazywać rekordów tworzonych w tym samym wyniku. Nie ma grafu, lokalnych symboli ani offsetów.

## Zgodność wersji

Układ danych rekordów nie wymaga migracji. Odczyt historii i zwrot terminalnego wyniku starej klasyfikacji pozostają możliwe; nowe analizy otrzymują wersję 2. Pole `session.version` zachowuje wersję utworzenia, a `classification.version` wskazuje wersję danej analizy. Wznowienie `response_saved` z inną lub brakującą wersją jest jawnie zatrzymywane przez `CLASSIFIER_VERSION_MISMATCH`, bez zapisu ani ponownego API. Taką odpowiedź należy obsłużyć kodem jej oryginalnej wersji; nie zmieniać znacznika wersji, aby wymusić commit. Nie wdrożono automatycznej migracji ani ponownych analiz historycznych sesji.

Harness Phase 1B importuje nowy kontrakt bez adaptera pośredniego. Stare hashe preflight/zgody i replay nie pasują do nowego runtime. Szczegóły: [README eksperymentu](../../experiments/engine2-light-phase1b/README.md) i [raport Phase 1C](../../docs/engine2-light-phase1c.md).

Nowe `tensions` są prostymi opisowymi obserwacjami konfliktów wymagań ze źródłem. Nie wiążą encji ani nie wycofują żadnego wymagania. W tej fazie pozostają historią obserwacji; nie są listą dowiedzionych, aktualnych konfliktów z mechanizmem zamykania.

## Gwarancje i ograniczenia

Niepoprawny envelope/JSON pozostawia wcześniejszą pamięć. W prawidłowym envelope walidacja odbywa się osobno dla items: niezależny poprawny zapis przechodzi mimo innego błędu. Surowa odpowiedź i odrzucone fragmenty pozostają w diagnostyce.

Backend odrzuca nieistniejące ID. Rozpoznaje jedynie dokładną równość tekstu, kategorii, kontekstu i statusu przy zapisie identycznego rekordu. Nie normalizuje tekstu, nie ocenia podobieństwa ani istotności różnic liczbowych. Deklaracja modelu o równoważności lub potwierdzeniu nie jest semantycznie weryfikowana przez backend.

`memoryDiagnostics.current` oznacza, że wszystkie dotychczasowe wiadomości użytkownika uzyskały `completed`. Luki, `partial` i błędy pozostają widoczne nawet po późniejszych analizach; nie są cicho uznawane za naprawione. `lastProcessedUserSeq` obejmuje także częściowe zastosowanie. Liczba oczekujących wyjaśnień jest osobna. `completenessVerified: false` zawsze przypomina, że poprawne wykonanie nie dowodzi wydobycia wszystkich faktów.

Kontekst obejmuje całą rozmowę do analizowanej wiadomości, bieżące rekordy i opisowe napięcia. Domyślne limity: 300 000 bajtów requestu, 200 000 bajtów odpowiedzi, 60 s na provider. Przekroczenie kontekstu daje jawny błąd, bez ucinania historii. To adapter lokalny, nie wieloserwerowy storage produkcyjny. Raport: [docs/engine2-light-phase1.md](../../docs/engine2-light-phase1.md).
