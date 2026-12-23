# Engine 2 Light — uzupełnienie audytu Supabase o eksport metadanych

Data analizy: 2026-11-01. Status: propozycja architektury do zatwierdzenia, bez implementacji.

Punkt odniesienia: [wcześniejszy audyt kodu](engine2-supabase-code-audit.md). Nie powtarzano audytu od początku. Sprawdzono przekazane CSV i istniejący skrypt; kod sprawdzono punktowo dla kontraktu RPC obciążania salda oraz granicy persistence Discovery v7.

**Źródło dowodów:** eksporty dostarczone przez użytkownika, nie nowe połączenie ze zdalną bazą. Nazwa środowiska, czas wykonania zapytań i przypisanie eksportów do Production/Preview nie są podane. Wnioski dotyczą eksportowanego stanu; nie potwierdzają obecnego stanu wszystkich wdrożeń. Nie ponawiano połączenia zablokowanego wcześniej przez `ENOTFOUND`.

Nie odczytywano rekordów użytkowników, sald, płatności, tokenów ani sekretów. Z definicji SQL analizowano strukturę i przepływ sterowania; literały tekstowe zostały zamaskowane przed prezentacją w narzędziu. Nie otwierano `.env`, logów ani panelu użytkowników. Utworzono wyłącznie ten dokument; nie wykonano SQL, RPC, migracji, deploymentu ani wywołania modelu.

## 1. Krótka instrukcja SQL Editor — ponowne użycie skryptu

Istnieje [supabase_readonly_audit.sql](</Users/arkadiuszlupierz/Downloads/supabase_readonly_audit.sql>). Nie tworzę jego nowej wersji ani kopii. Zawiera osiem ponumerowanych zapytań `SELECT`: kolumny i RLS, relacje, polityki, uprawnienia tabel/widoków, funkcje i EXECUTE, opcjonalne definicje funkcji, widoki, uprawnienia schematów. Nie zawiera odczytu rekordów użytkowników ani operacji zapisujących.

1. W Dashboard wybierz właściwy projekt/branch, następnie SQL Editor. Zanotuj tylko umowną nazwę środowiska, np. „wspólna produkcja”, oraz czas eksportu. Nie przesyłaj kluczy ani connection stringów.
2. Ustaw limit wyników tak, aby eksport obejmował **wszystkie** wiersze: `No limit` lub dostępny odpowiednik. Eksport kolumn został ucięty do 100 wierszy; trzeba powtórzyć zapytanie **01**. Przy braku opcji pełnego eksportu podziel je po nazwach tabel, zachowując jego zakres.
3. Ponownie wykorzystaj **01–05 i 08**. Wyniki 02–05 i 08 już dostarczono; powtórz je tylko dla spójnego snapshotu, jeśli od eksportu zmieniano bazę. Zapytanie **07** już dostarczyło definicje dwóch widoków.
4. **Nie potrzeba ponownie wykonywać 06**: definicje funkcji już otrzymano. Opcjonalne źródła funkcji, widoków, polityk i wartości domyślnych mogą zawierać wpisane ręcznie wrażliwe literały. Przed udostępnieniem lokalnie sprawdź/redaguj takie wyniki. Nie eksportuj zawartości tabel.
5. Uzupełnij tylko brakujące metadane zapytaniami z sekcji 7. Są to `SELECT` z katalogów PostgreSQL oraz jawna projekcja cen; nie wywołują biznesowych RPC.
6. Przekaż CSV oraz odpowiedzi z checklisty Dashboard w sekcji 8. Nie eksportuj `auth.users`, profili, sald, transakcji, payloadów płatności, raw diagnostyki ani ustawień zawierających sekrety.

Skrypt dobrze pokrywa podstawowy audyt, ale **nie pokrywa w całości** cen, właścicieli funkcji, źródła grantów PUBLIC, opcji widoków, triggerów, indeksów, domyślnych ACL i historii wdrożonych migracji. Konfiguracja Auth wymaga Dashboard.

## 2. Otrzymane wyniki i ich kompletność

Pliki znajdują się w katalogu `Downloads`, pod nazwami `Supabase Snippet Untitled query-N.csv`. Ich nagłówki odpowiadają zapytaniom istniejącego skryptu:

| CSV N | Zapytanie skryptu | Wiersze | Zakres / ograniczenie |
|---|---|---:|---|
| 15 | 01 | 100 | Kolumny, typy, RLS; **niepełny**, kończy się na trzeciej kolumnie `profiles` |
| 14 | 02 | 35 | PK, FK, UNIQUE, CHECK; nie obejmuje samodzielnych indeksów UNIQUE |
| 13 | 03 | 29 | Definicje polityk; sama obecność polityki nie potwierdza aktywnego RLS |
| 12 | 04 | 51 | 17 relacji × 3 role: `anon`, `authenticated`, `service_role` |
| 11 | 05 | 14 | Sygnatury, wyniki, SECURITY DEFINER, ustawienia i efektywny EXECUTE |
| 10 | 06 | 14 | Definicje tych funkcji; źródło oceny wewnętrznej autoryzacji |
| 9 | 07 | 2 | `admin_session_report`, `pricing_rules_public` |
| 8 | 08 | 3 | USAGE/CREATE w `public` dla trzech ról |

W otrzymanym zakresie występuje schemat `public`. Nie jest to dowód braku innych schematów: skrypt wyklucza schematy zarządzane, a eksport 01 jest niepełny. Pozostałe eksporty nie osiągają limitu 100; nadal nie znamy czasu ani dokładnego kontekstu ich wykonania.

## 3. Porównanie z audytem kodu — potwierdzenia i różnice

| Obszar | Fakt z CSV | Znaczenie względem audytu kodu |
|---|---|---|
| Wspólne konta i billing | Istnieją `profiles`, `admin_users`, `billing_accounts`, `pricing_rules`, `billing_transactions`, `payments` | Potwierdza istnienie obiektów przewidzianych do współdzielenia. Nie potwierdza samoistnie mapowania domen i Vercel do tego projektu |
| Administratorzy | `admin_users(user_id uuid PK, created_at, note)`, RLS włączone; brak CRUD dla ról klienta | Zamknięto lukę dotyczącą istnienia i podstawowego zabezpieczenia tabeli ról |
| Portfel | PK `billing_accounts.user_id`; saldo legacy, PLN w groszach i USD w centach | Brak pola produktu w pełnym eksporcie tej tabeli; nie tworzyć drugiego portfela dla MakeMyProblem |
| Korekty salda | `billing_balance_adjustments` nie występuje w przekazanym katalogu 17 relacji ani constraintów | Obiekt opisany w migracjach nie jest potwierdzony w tym wdrożeniu; nie zakładać działającego audytu korekt administracyjnych |
| Profil | Widoczne `id uuid`, `balance_tokens bigint`, `created_at`; constraint i widok odnoszą się także do `billing_currency` | Pierwsze trzy kolumny nie są pełną strukturą. Nie wolno uznać `billing_currency` za brakujące; potrzebny pełny eksport |
| Macierz | `board_items`: m.in. `session_id text`, `user_id uuid`, tekst, kolumny macierzy, pytania, kolejność | Potwierdza starszy model; nie zawiera pełnego kontraktu historii pamięci Discovery |
| Sesje | `user_sessions` ma PK `(user_id, session_id)` | W repo wskazywano dodatkowy UUID i UNIQUE. Wdrożona definicja klucza jest inna, chociaż wskazane pola konfliktu upsertu nadal mają klucz |
| Relacje | FK: `profiles.id` i `payments.user_id` do `auth.users`; `session_state.session_id` do `sessions`; snapshot ceny do zdarzenia kosztowego | W katalogu constraintów nie ma FK m.in. `board_items.session_id`, `reports.session_id`, `user_sessions.session_id` i `session_ai_cost_events.session_id`. Nie zakładać kaskad ani wymuszonej spójności tych powiązań |
| Typy sesji | `board_items.session_id` i `admin_session_report.session_id` to `text` | Różni się od części późniejszych założeń UUID w migracjach. Dokładne typy pozostałych tabel wymagają pełnego 01 |
| Agregaty kosztów | `session_ai_cost_summary` ma PRIMARY KEY i jest celem INSERT/UPDATE funkcji triggerowej | To tabela agregatów, a nie widok opisany w repozytoryjnym katalogu kosztów |
| Ceny publiczne | Istnieje `pricing_rules_public`: aktywne reguły, wybór po `action_key`, cztery kolumny cenowe | Definicja już znana; wartości cen i opcje bezpieczeństwa widoku nadal niepotwierdzone |
| Diagnostyka Admin | `admin_session_report` łączy m.in. dane sesji, pola billingowe i kolumnę e-mail z Auth | Musi pozostać zasobem administracyjnym. Żadnych rzeczywistych wartości tych kolumn nie odczytano |
| Historia migracji | Eksporty opisują stan, nie rejestr zastosowania SQL | Nie wyjaśniają dwóch plików 015, dodatkowych skryptów ani pochodzenia różnic. Nie odtwarzać produkcji przez ślepe wykonanie dotychczasowych migracji |

Wśród 17 relacji z eksportu uprawnień nie ma dedykowanej persistence Discovery. Nie wyklucza to istnienia dowolnego payloadu w starszej tabeli; jego treści nie czytano.

## 4. Uprawnienia i najważniejsze ryzyka

### 4.1. RLS i uprawnienia relacji

- **Potwierdzone RLS=true** dla pełnych tabel widocznych w CSV 15: `admin_users`, `billing_accounts`, `billing_transactions`, `board_items`, `openai_model_price_snapshots`, `openai_model_price_sync_log`, `payments`, `pricing_rules`; także dla początku `profiles`. Dla nich FORCE RLS=false. Brak FORCE sam w sobie nie oznacza błędu, ale trzeba znać właścicieli i role omijające RLS.
- **Brakuje flag RLS** dla `reports`, `session_ai_cost_events`, `session_ai_cost_summary`, `session_state`, `sessions`, `user_sessions`. Widoczne polityki nie wystarczają do uznania izolacji tych relacji za skuteczną.
- `admin_users`, `billing_accounts`, `billing_transactions`, `session_state` i `admin_session_report` nie przyznają żadnego z czterech badanych CRUD rolom klienta. To zgodne z korzystaniem z backendu, ale nie zamyka odrębnej ścieżki RPC.
- `board_items`, `user_sessions`, `sessions` i `profiles` mają szerokie granty tabelowe; pokazane polityki ograniczają odpowiednie operacje do właściciela. `board_items` i `profiles` mają aktywne RLS; dla pozostałych trzeba uzupełnić flagi.
- Polityki właściciela w `user_sessions` pozwalają także na zapis. **Nie jest to właściwe miejsce na autorytatywny stan admission, receipts, rezerwacje lub historię techniczną, którą klient mógłby nadpisać.**
- `profiles` ma polityki INSERT/UPDATE własnego wiersza. Przy pełnym tabelowym UPDATE nie traktować widocznego `balance_tokens` jako bezpiecznego salda kredytów. Brak w tych politykach ochrony tej kolumny przed zmianą przez właściciela. Sprawdzić triggery; zachować `billing_accounts` jako istniejące źródło salda.
- `payments` ma politykę INSERT własnego wiersza ze stanem oczekującym i SELECT właściciela. Dane rekordu płatności nie mogą same stanowić dowodu zapłaty; musi to być zweryfikowany backendowy przepływ operatora.
- `openai_model_price_snapshots` i `openai_model_price_sync_log` mają szerokie granty, ale aktywne RLS i polityki `ALL false` dla PUBLIC. Same granty nie dowodzą dostępu do danych.
- `session_ai_cost_events` i `session_ai_cost_summary` mają SELECT dla `anon` i `authenticated`, a polityki przewidują **właściciela lub administratora**, nie wyłącznie Admin UI. Przy aktywnym RLS `anon` nie spełnia pokazanych polityk; przy wyłączonym RLS szeroki SELECT byłby istotnym zagrożeniem. Stan trzeba potwierdzić. Nawet prawidłowa izolacja właściciela nie ukrywa przed nim kolumn wewnętrznego kosztu.
- W `public` wszystkie trzy role mają USAGE i nie mają CREATE. Nie badano uprawnień innych schematów ani domyślnych ACL.

### 4.2. RPC — priorytet przed integracją

**Fakt:** wszystkie 14 funkcji w CSV 11 ma efektywny EXECUTE dla `anon`, `authenticated` i `service_role`. Nie oznacza to, że każdy trigger można wywołać jak zwykłe RPC: funkcje zwracające `trigger` mają odrębny kontekst wykonania. Nie znamy jeszcze ACL źródłowych, właścicieli, konfiguracji exposed schemas ani ewentualnego globalnego filtra Data API.

| Funkcja i rzeczywista sygnatura | Tryb | Kontrola widoczna w definicji / ryzyko |
|---|---|---|
| `admin_increment_balance(admin_user uuid, target_user uuid, delta_pln numeric, request_id text)` | DEFINER, `search_path=public` | Sprawdza dodatnią kwotę, lecz nie sprawdza `auth.uid()` ani roli administratora. `admin_user` i `request_id` nie służą do autoryzacji ani deduplikacji. Zmienia legacy `balance_pln`, nie bieżące saldo w groszach |
| `apply_payment(order_id_in text)` | DEFINER, brak przypiętego search_path | Uznaje płatność i zwiększa saldo na podstawie rekordu. Ma blokadę wiersza i ochronę przed ponownym uznaniem opłaconego rekordu, ale nie sprawdza wykonawcy ani potwierdzenia operatora wewnątrz RPC |
| `charge_user_balance(p_action_key text, p_currency text, p_reference_id uuid, p_user_id uuid)` | DEFINER, `search_path=public` | Atomowe obciążenie z warunkiem wystarczającego salda, zapis transakcji. Przyjmuje wskazanego użytkownika bez kontroli tożsamości wywołującego |
| `charge_user_balance(p_user_id uuid, p_action_key text, p_reference_id text)` | DEFINER, `search_path=public` | Starszy wariant zmienia `balance_pln` oraz `total_paid_pln`; pokazana definicja nie dopisuje transakcji. Nadal istnieje i jest wykonywalny przez role klienta |
| `grant_welcome_balance(p_user_id uuid)` | DEFINER, `search_path=public, pg_temp` | Blokada wiersza i flaga jednokrotnego bonusu, lecz brak autoryzacji względem przekazanego użytkownika |
| `handle_new_user()` | DEFINER, brak przypiętego search_path | Zwraca trigger; tworzy profil. Samo istnienie funkcji nie dowodzi jej podpięcia do `auth.users` |
| `is_current_user_admin()` | DEFINER, `search_path=public` | Sprawdza `admin_users` dla `auth.uid()`; kandydat do istniejących polityk Admin |
| `is_admin(p_user_id uuid)` | INVOKER, brak przypiętego search_path | Odczytuje `admin_users`; przy braku SELECT tej tabeli dla klienta nie jest zamiennikiem backendowej autoryzacji |

Pozostałe sześć to `increment_session_tokens` (INVOKER, aktualizacja sesji) oraz pięć funkcji triggerowych: `fn_update_session_cost_summary`, `reject_fallback_session_names`, `set_updated_at`, `sync_session_ai_cost_event_type`, `update_pricing_rules_updated_at` (INVOKER). Dla nich również eksport pokazuje brak przypiętego search_path i EXECUTE trzech ról.

**Ocena:** konfiguracja wykonania funkcji finansowych jest potencjalnie krytyczna i sprzeczna z ograniczeniem do service-role opisanym w repozytoryjnych migracjach. Jeśli właściciel DEFINER ma odpowiednie uprawnienia, a funkcje są dostępne przez Data API, kontrola w endpointzie aplikacji nie zabezpiecza ich bezpośredniego wywołania. Nie wykonywano próby i nie stwierdza się, że doszło do nadużycia. Weryfikacja ownerów/ACL i Data API jest konieczna; przed integracją należy zatwierdzić ograniczenie wykonania finansowych RPC do zaufanej ścieżki backendowej. [Zasady Supabase dotyczące funkcji i EXECUTE](https://supabase.com/docs/guides/database/functions).

### 4.3. Kontrakt billing i ceny

Backend [billing.js](../src/lib/server/billing.js) wywołuje cztery nazwane parametry `p_user_id`, `p_action_key`, `p_reference_id`, `p_currency`. Wdrożona funkcja o tych nazwach przyjmuje `p_reference_id uuid`, podczas gdy kod przekazuje `String(referenceId)` bez wymuszenia UUID. Kolejność nazwanych argumentów nie jest problemem. **Dowolny tekstowy identyfikator, w tym `light_…`, nie spełnia typu UUID.** Nie należy zmieniać historycznych ID sesji; przyszła płatna operacja potrzebuje zgodnej referencji operacji lub jawnego mapowania. Nie ustalono, jakie wartości miały rzeczywiste dotychczasowe wywołania.

Reguły cen mają unikalne `action_key`, cenę w groszach, opcjonalne centy, aktywność i legacy kwotę bonusu. **Żaden przekazany CSV nie zawiera rzeczywistych cen.** Wartości seedów z wcześniejszego audytu nie stają się przez to potwierdzonym cennikiem.

W katalogu constraintów nie widać gwarancji unikalnej referencji transakcji. Funkcje obciążające nie deduplikują po referencji. Trzeba sprawdzić samodzielne indeksy; idempotencja zdarzeń silnika nie zastępuje finansowej ochrony przed ponownym obciążeniem. Bonus i uznanie płatności mają osobne blokady opisane wyżej. Nie ustalono synchronizacji pól legacy i groszy ani podpięcia triggerów.

## 5. Proponowana architektura — minimalny zakres do zatwierdzenia

**Decyzja bazowa:** jeden istniejący produkcyjny Supabase dla obu produktów, wspólne Auth, profil, role administratora i portfel. Nie zakładamy nowego produkcyjnego projektu, migracji kont ani osobnego systemu kredytów.

| Granica | Propozycja | Konieczna zmiana / warunek |
|---|---|---|
| Tożsamość | Istniejący klient Auth, PKCE, callback i backendowa weryfikacja użytkownika | Owner pochodzi z uwierzytelnionego requestu, nigdy z pola klienta ani stałej `phase2b-local` |
| Uprawnienia | Wspólne `admin_users`; w API istniejące sprawdzanie administratora | Nie używać frontendowego porównania e-mail ani samego ukrycia UI. Zachować sprawdzenie właściciela przy dostępie service-role |
| Silnik | Luna prompt-5, Mini Discovery-7, schemat v3, pamięć `perspective-discovery-1` | Zachować semantykę admission, cykli, rephrase i liczbę wywołań; nie przywracać readiness |
| Persistence | Adapter trwałego magazynu zamiast plikowego `FileSessionStore` | Minimalny backendowy, wersjonowany rekord stanu per sesja plus oddzielna chroniona diagnostyka. To nowy kontrakt zapisu, nie nowy pipeline LLM |
| Zapis współbieżny | Wersja stanu, atomowe przyjęcie zmiany, trwałe receipts i klucze idempotencji | Odtworzyć semantykę `transact`; zwykły bezwarunkowy upsert JSON nie zastępuje blokady plikowej. Nie trzymać transakcji DB podczas odpowiedzi LLM |
| User UI | Bezpieczna projekcja: rozmowa, aktualna macierz, perspektywy, cykle, pytania/wersje/odpowiedzi, stan sesji | Udostępniać tylko dane potrzebne użytkownikowi. UI nie zapisuje autorytatywnej pamięci ani statusów admission bezpośrednio |
| Admin UI | Projekcja z tego samego źródłowego stanu + autoryzowana diagnostyka i eksport | Oddzielny endpoint/projekcja; brak potrzeby drugiej kopii silnika. Dane techniczne nie mogą trafiać do zwykłego payloadu właściciela |
| Koszt API | Istniejący zapis usage i ceny modeli, po potwierdzeniu zgodności pól i identyfikatorów | Raw prompty/response, rezerwacje i dokładne koszty wewnętrzne w strefie backend/Admin. Obecne owner-readable tabele kosztowe nie spełniają automatycznie tej granicy |
| Kredyty użytkownika | Istniejący portfel i taryfy, oddzielone od rzeczywistego kosztu API | Nie naliczać opłat od fikcyjnego `board_item` tylko po to, by uruchomić stary billing. Jednostka taryfy Discovery wymaga decyzji produktowej, nie została tu wybrana |

**Najmniejszy uzasadniony nowy zapis:** prywatny rekord pełnego stanu Discovery z właścicielem, wersją i trwałą idempotencją oraz oddzielony zapis diagnostyki. Zachować format pamięci i oryginalne ID. Można powiązać listę sesji z istniejącymi `sessions`/`user_sessions`, po sprawdzeniu typów, lecz nie umieszczać całego zaufanego stanu w obecnym payloadzie zapisywalnym przez właściciela. Nazwy nowych tabel, kolumn i migracja nie są teraz projektowane ani zatwierdzone. Nie ma wykazanej potrzeby normalizowania każdej perspektywy i wersji pytania do osobnych tabel. Zakres najbliższej integracji kontowej zakłada użytkownika zalogowanego; trwałość rozmowy gościa i jej przejęcie przez konto wymagają odrębnej decyzji, bez samoczynnego włączania Anonymous Auth.

**Koszty i diagnostyka:** backendowy zapis diagnostyczny powinien być niedostępny rolom klienta; Admin API sprawdza rolę przy każdym odczycie i eksporcie. Nie wystarcza niewyświetlanie pól w React. Raw request/response może zawierać treść rozmowy, dlatego potrzebna jest ograniczona retencja i redakcja nagłówków autoryzacji, tokenów, kodów OAuth i sekretów. UI użytkownika może pokazywać własne naliczone opłaty, bez otrzymywania pełnego wewnętrznego rejestru kosztów API. Nie zmieniać globalnie istniejącego owner-access kosztów bez oceny zależności MakeMyIdea.

**Finanse:** przed udostępnieniem płatnej funkcji konieczne są zatwierdzone zasady ceny, atomowe rezerwacje wobec wspólnego salda, rozliczenie/zwolnienie rezerwacji i idempotencja operacji. To wymagania następnego projektu, nie implementacja billing w tym zadaniu. Limity Lab/Human LIVE (12 wiadomości, 26 wywołań, 1,24 USD) pozostają ograniczeniami eksperymentu, nie zasadami docelowego produktu.

## 6. Bezpieczny Vercel Preview i opcja Supabase Branch

**Rekomendacja:** Preview integracji z zapisami, nowymi politykami i finansami kierować na izolowane środowisko wspólnej platformy, nie na produkcyjne dane/portfele. Osobny host Vercel i prefiks sesji nie dają izolacji bazy. Brak branch/staging nie uzasadnia automatycznego użycia produkcyjnego service-role w Preview.

Supabase Branch jest właściwą opcją do rozważenia: izoluje środowisko i nie kopiuje produkcyjnych rekordów. Ma własne endpointy, credentials i Auth; testowe konta/role/ceny trzeba przygotować jawnie. Nie należy oczekiwać automatycznej obecności produkcyjnych kont i sald. Dostępność zależy od planu/konfiguracji organizacji, których nie sprawdzono. [Dokumentacja branchy](https://supabase.com/docs/guides/deployment/branching/working-with-branches), [warunki dostępności](https://supabase.com/docs/guides/deployment).

Minimalne warunki Preview:

1. Zgodne wskazanie tego samego środowiska testowego przez frontend i backend; izolowane od Production klucze serwerowe. Brak cichego fallbacku do produkcji.
2. Zaufane, ograniczone domeny Preview w Redirect URLs; powrót PKCE do właściwego originu. Google OAuth i magic link sprawdzane dla testowego środowiska, nie przez zmianę produkcyjnego SITE_URL. [Konfiguracja redirectów Supabase](https://supabase.com/docs/guides/auth/redirect-urls).
3. Jawne rozpoznawanie produktu na hoście Preview; poprzedni audyt wykazał fallback nieznanych hostów do MakeMyIdea. Sam Branch tego nie naprawia.
4. Płatności tylko testowe/wyłączone, brak produkcyjnych webhooków/doładowań i brak niekontrolowanego `test_topup`. Wcześniejszy audyt kodu endpointów pozostaje aktualnym ostrzeżeniem, nie dowodem zachowania wdrożenia.
5. Ochrona dostępu do Preview, oddzielne limity API i bezpieczne dane testowe; żadnego kopiowania produkcyjnych danych użytkowników do seedów.
6. Powiązanie branch Git ↔ Vercel Preview ↔ Supabase Branch musi być jawne. Integracja Supabase z Vercel to umożliwia, ale nie potwierdzono jej konfiguracji tutaj. [Dokumentacja integracji](https://supabase.com/docs/guides/deployment/branching/integrations).

Przed automatycznym provisioningiem branchy trzeba uzgodnić bazowy schemat z wdrożoną bazą. Nie zakładać, że niekompletna historia repo odtworzy wszystkie obecne obiekty i ACL. Ewentualny merge brancha do produkcji byłby osobną zmianą do zatwierdzenia; teraz nie tworzymy brancha ani nie włączamy synchronizacji/deploymentów.

## 7. Tylko brakujące odczyty SQL

Poniższe fragmenty uzupełniają istniejący skrypt; **nie są migracją**. Uruchamiać osobno, z pełnym eksportem wyników. Nie wykonują biznesowych funkcji ani odczytu danych osobowych. Zapytanie C czyta tylko konfigurację cennika; pozostałe katalogi techniczne. Nie używać `SELECT *` na tabelach aplikacji.

### A. Komplet relacji, flag RLS, właścicieli i opcji widoków

Odpowiada także na pytanie o typ `session_ai_cost_summary`. Nie zastępuje pełnych kolumn z zapytania 01.

```sql
SELECT n.nspname AS schema_name, c.relname AS object_name,
       c.relkind, c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced,
       pg_catalog.pg_get_userbyid(c.relowner) AS owner_role,
       c.reloptions,
       (SELECT count(*) FROM pg_catalog.pg_attribute a
        WHERE a.attrelid = c.oid AND a.attnum > 0
          AND NOT a.attisdropped) AS column_count
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f')
ORDER BY c.relname;
```

### B. Właściciele, tryb funkcji i źródłowe ACL EXECUTE, w tym PUBLIC

Uwzględnia domyślne ACL, gdy `proacl` jest NULL. To źródło grantów; efektywny dostęp ról już pokazuje zapytanie 05. Domyślny brak `proconfig` nie dowodzi konkretnej efektywnej wartości search_path.

```sql
SELECT p.proname AS function_name,
       pg_catalog.pg_get_function_identity_arguments(p.oid) AS arguments,
       pg_catalog.pg_get_userbyid(p.proowner) AS owner_role,
       o.rolsuper AS owner_superuser, o.rolbypassrls AS owner_bypassrls,
       p.prosecdef AS security_definer, p.proconfig AS function_settings,
       CASE WHEN x.grantee = 0 THEN 'PUBLIC'
            ELSE pg_catalog.pg_get_userbyid(x.grantee) END AS grantee,
       x.privilege_type, x.is_grantable
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
JOIN pg_catalog.pg_roles o ON o.oid = p.proowner
CROSS JOIN LATERAL pg_catalog.aclexplode(
  coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) x
WHERE n.nspname = 'public' AND p.prokind IN ('f','p')
ORDER BY p.proname, arguments, grantee;
```

### C. Cennik bez danych użytkowników

Wyłącznie pola konfiguracji globalnych reguł; bez opisów, identyfikatorów kont, sald i transakcji.

```sql
SELECT action_key, is_active, price_grosze, price_cents,
       welcome_balance_pln
FROM public.pricing_rules
ORDER BY action_key;
```

### D. Podpięcie triggerów — bez argumentów mogących zawierać sekrety

Nie eksportuje `tgargs` ani definicji źródłowych. Uwzględnia metadane triggera rejestracji w `auth`, bez czytania `auth.users`.

```sql
SELECT n.nspname AS schema_name, c.relname AS table_name,
       t.tgname AS trigger_name, t.tgenabled AS enabled_mode,
       pn.nspname AS function_schema, p.proname AS function_name,
       (t.tgtype::integer & 1) <> 0 AS for_each_row,
       (t.tgtype::integer & 2) <> 0 AS before_event,
       (t.tgtype::integer & 4) <> 0 AS on_insert,
       (t.tgtype::integer & 8) <> 0 AS on_delete,
       (t.tgtype::integer & 16) <> 0 AS on_update
FROM pg_catalog.pg_trigger t
JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
WHERE NOT t.tgisinternal AND n.nspname IN ('public','auth')
ORDER BY n.nspname, c.relname, t.tgname;
```

### E. Unikalne indeksy istotne dla powtórzeń operacji

Nie pobiera wyrażeń ani wartości predykatów. `has_predicate=true` lub `has_expressions=true` wymaga osobnego sprawdzenia definicji indeksu po redakcji.

```sql
SELECT c.relname AS table_name, ic.relname AS index_name,
       i.indisprimary, i.indisunique, i.indisvalid,
       i.indpred IS NOT NULL AS has_predicate,
       i.indexprs IS NOT NULL AS has_expressions,
       array_agg(a.attname ORDER BY k.ordinality)
         FILTER (WHERE k.ordinality <= i.indnkeyatts) AS key_columns
FROM pg_catalog.pg_index i
JOIN pg_catalog.pg_class c ON c.oid = i.indrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
CROSS JOIN LATERAL unnest(i.indkey::smallint[])
  WITH ORDINALITY AS k(attnum, ordinality)
LEFT JOIN pg_catalog.pg_attribute a
  ON a.attrelid = c.oid AND a.attnum = k.attnum
WHERE n.nspname = 'public' AND i.indisunique
GROUP BY c.relname, ic.relname, i.indisprimary, i.indisunique,
         i.indisvalid, i.indpred IS NOT NULL, i.indexprs IS NOT NULL
ORDER BY c.relname, ic.relname;
```

### F. Domyślne ACL nowych obiektów

Globalne i przypisane do `public`; potrzebne, aby późniejsze tworzenie funkcji nie odtworzyło niezamierzonych grantów. Brak rekordu nie oznacza braku wbudowanych uprawnień domyślnych PostgreSQL.

```sql
SELECT pg_catalog.pg_get_userbyid(d.defaclrole) AS creator_role,
       CASE WHEN d.defaclnamespace = 0 THEN '(global)'
            ELSE n.nspname END AS schema_scope,
       d.defaclobjtype AS object_type,
       CASE WHEN x.grantee = 0 THEN 'PUBLIC'
            ELSE pg_catalog.pg_get_userbyid(x.grantee) END AS grantee,
       x.privilege_type, x.is_grantable
FROM pg_catalog.pg_default_acl d
LEFT JOIN pg_catalog.pg_namespace n ON n.oid = d.defaclnamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(d.defaclacl) x
WHERE d.defaclnamespace = 0 OR n.nspname = 'public'
ORDER BY creator_role, schema_scope, object_type, grantee;
```

### G. Historia migracji — tylko wersje

Najpierw sprawdzić istnienie rejestru:

```sql
SELECT pg_catalog.to_regclass('supabase_migrations.schema_migrations')
       IS NOT NULL AS migration_registry_exists;
```

Tylko jeśli wynik to `true`:

```sql
SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;
```

Nie eksportować kolumn z treścią migracji ani logów SQL. Pusty/brakujący rejestr nie dowodzi braku zmian wykonanych ręcznie; wtedy potrzebne jest porównanie schematu z repo przed planowaniem migracji.

## 8. Ręczna checklista Dashboard — wyłącznie status i dopasowanie

| Obszar | Co sprawdzić i przekazać bez sekretów |
|---|---|
| Projekt i środowiska | Czy eksport pochodzi ze wspólnej produkcji; czas wykonania; czy Local, Preview i Production wskazują ten sam czy inny projekt/branch. Bez URL i kluczy |
| Data API | Czy jest włączone; czy `public` jest exposed; czy istnieje filtr/prerequest ograniczający RPC. Bez wywoływania funkcji finansowych |
| Google | Włączony/wyłączony, credentials skonfigurowane: tak/nie; zgodność redirectu dostawcy z właściwym środowiskiem. Nie przesyłać client secret |
| E-mail / magic link | Włączony/wyłączony, status konfiguracji SMTP, linki używają oczekiwanego redirectu, limity wysyłki i ważność linku. Bez adresów odbiorców, haseł i logów wiadomości |
| URL Configuration | SITE_URL wskazuje właściwy produkt/origin; callbacki obu domen i testowego Preview są dopuszczone. Nie zmieniać produkcyjnego defaultu na Preview ani nie dodawać globalnego wildcardu wszystkich domen |
| Sesje i PKCE | Polityka czasu życia/bezczynności, odświeżania i sesji równoległych; zgodność callbacku z originem startu. Dwie domeny nadal mają oddzielny stan przeglądarki |
| Konta bez rejestracji | Status Anonymous Auth oraz oczekiwane zachowanie gościa; nie zakładać, że lokalny tryb gościa jest kontem Auth |
| Role i bezpieczeństwo | Ownerzy RPC, BYPASSRLS, raport Security Advisor dla funkcji i widoków; bez listy rzeczywistych administratorów/użytkowników |
| Branch | Dostępność w planie, istniejące branche i automatyczne powiązania Git/Vercel; wystarczą nazwy umowne i status. Nie tworzyć ani nie scalać |
| Billing i płatności | Którzy dostawcy są aktywni w Production/Preview; tryb test/live; status walidacji webhooków; czy testowe doładowanie jest ograniczone. Bez payloadów i danych klientów |
| Vercel env | Dla `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `OPENAI_API_KEY`: tylko nazwa, Local/Preview/Production, skonfigurowana tak/nie oraz zgodność środowiska potwierdzona przez właściciela. Bez odczytu/eksportu wartości |

## 9. Konieczne następne kroki i kolejność

1. **Domknąć dowody:** pełne 01, brakujące SELECT z sekcji 7 i checklista Dashboard. Ustalić aktywny RLS kosztów/sesji, ownerów/ACL funkcji, rzeczywisty cennik i tożsamość środowiska. Bez danych użytkowników.
2. **Zatwierdzić naprawy istniejących granic finansowych:** dostęp do DEFINER RPC, rozbieżne legacy operacje i referencje UUID, idempotencja oraz skuteczna izolacja wewnętrznych kosztów. Zakres ograniczyć do wykazanych problemów; nie wykonywać globalnego REVOKE ani zmiany polityk w ciemno.
3. **Zatwierdzić izolację Preview:** preferowany branch/staging wspólnej platformy, uzgodniona baza migracji, testowe konta i ceny, callbacki i bezpieczne zmienne środowiskowe. Brak konieczności drugiego produkcyjnego Supabase.
4. **Zatwierdzić integrację persistence i projekcji Discovery v7:** adapter magazynu, zaufany owner, wersjonowanie, idempotencja, oddzielenie User/Admin i diagnostyki. Dopiero wtedy przygotować minimalną migrację oraz testy offline uprawnień i zapisu.
5. **Osobno zdecydować o taryfie i rezerwacjach produktu:** wykorzystać wspólny portfel, nie przenosić budżetu Lab do produkcji. Ten dokument nie zatwierdza nowych opłat, modeli ani wydatków.

Nie wdrożono żadnego z tych kroków. Rekomendacja nie oznacza zgody na migrację, zmianę RLS/Auth/billing, utworzenie brancha, deployment ani uruchomienie modeli.
