# Engine 2 Light — audyt kodu infrastruktury Supabase

Data: 2026-11-01, Europe/Warsaw. Zakres: bieżące drzewo robocze głównego repozytorium, branch `makemyproblem-v2`, HEAD `17d7ca0`.

Audyt obejmuje kod aplikacji, konfigurację deklarowaną w repozytorium i historię SQL. Nie jest potwierdzeniem stanu wdrożonej bazy ani konfiguracji środowisk w panelach Supabase i Vercel. W drzewie roboczym istnieją wcześniejsze niezacommitowane zmiany; nie utożsamiam go z kodem aktualnie wdrożonym na produkcji.

Jedynym plikiem utworzonym w ramach tego zadania jest ten raport. Nie wykonano migracji, zmian RLS, zmian Auth lub billing, deploymentów, logowania, doładowań, wywołań RPC ani płatnych wywołań modeli. Nie uruchamiano aplikacji, builda ani testów. Nie odczytywano wartości sekretów ani nie importowano modułów inicjalizujących połączenia. Z pliku środowiskowego wyodrębniono wyłącznie nazwy deklarowanych zmiennych, bez prawej strony przypisań.

## 1. Status dowodów i wniosek

- **Fakt z kodu:** oba produkty korzystają z tej samej implementacji klienta Supabase, uwierzytelniania, API kont i billing. Nie znaleziono wyboru projektu Supabase zależnego od produktu lub domeny.
- **Informacja od użytkownika:** osobny projekt Supabase dla MakeMyProblem.work nie istnieje; oba produkty korzystają z istniejącej wspólnej infrastruktury.
- **Niezweryfikowane w tym audycie:** identyfikatory projektów przypisane do rzeczywistych wdrożeń Local, Preview i Production. Tożsamości projektów nie wywnioskowano z samych nazw zmiennych. Wartości URL i kluczy nie były odczytywane ani porównywane.
- **Wniosek architektoniczny:** nie ma podstaw do projektowania drugiego systemu kont, profili, ról ani kredytów dla Engine 2 Light. Osobny projekt Supabase nie jest warunkiem technicznym Vercel Preview. Izolacja zapisów testowych od produkcji pozostaje osobną decyzją.

Wcześniejsze robocze szkice integracji w osobnym checkoutcie nie są źródłem informacji o obecnej infrastrukturze i nie stanowią zatwierdzonej architektury.

## 2. Projekty i konfiguracja środowisk

### 2.1. Jak kod wybiera projekt

| Konsument | Zmienne wybierające połączenie | Źródło |
|---|---|---|
| Klient przeglądarkowy obu produktów | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | [client.ts](../src/lib/supabase/client.ts) |
| Serwerowy klient Auth, cookies i Bearer | `SUPABASE_URL`, `SUPABASE_ANON_KEY`; fallback do odpowiednich `VITE_…` | [supabaseServer.js](../src/lib/server/supabaseServer.js) |
| Klient administracyjny backendu | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`; bez fallbacku klucza | [supabaseAdmin.js](../src/lib/server/supabaseAdmin.js) |
| Dodatkowy helper SSR TypeScript | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | [server.ts](../src/lib/supabase/server.ts) |

Żaden z tych helperów nie przyjmuje identyfikatora produktu jako parametru wyboru projektu. Obie domeny mogą jednak zostać podłączone do różnych projektów przez różne ustawienia środowisk wdrożenia — tego sam wspólny kod nie wyklucza.

### 2.2. Status zmiennych — bez wartości

„Deklaracja obecna” oznacza wyłącznie obecność nazwy przypisania w lokalnym pliku. **Nie potwierdza niepustej wartości, ważności klucza, zgodności frontendu z backendem ani dostępności projektu.** Przy zakazie odczytu wartości nie oznaczam takich zmiennych jako skutecznie skonfigurowanych.

| Nazwa | Local: `.env.local` | Vercel Preview | Vercel Production |
|---|---|---|---|
| `VITE_SUPABASE_URL` | Deklaracja obecna; skuteczna konfiguracja niezweryfikowana | Niezweryfikowana | Niezweryfikowana |
| `VITE_SUPABASE_ANON_KEY` | Deklaracja obecna; skuteczna konfiguracja niezweryfikowana | Niezweryfikowana | Niezweryfikowana |
| `SUPABASE_URL` | Deklaracja obecna; skuteczna konfiguracja niezweryfikowana | Niezweryfikowana | Niezweryfikowana |
| `SUPABASE_ANON_KEY` | Deklaracja obecna; skuteczna konfiguracja niezweryfikowana | Niezweryfikowana | Niezweryfikowana |
| `SUPABASE_SERVICE_ROLE_KEY` | Deklaracja obecna; skuteczna konfiguracja niezweryfikowana | Niezweryfikowana | Niezweryfikowana |
| `VERCEL_ENV` | Deklaracja obecna; wartość niebadana | Niezweryfikowana | Niezweryfikowana |
| `VERCEL_TARGET_ENV` | Deklaracja obecna; wartość niebadana | Niezweryfikowana | Niezweryfikowana |
| `VERCEL_URL` | Deklaracja obecna; wartość niebadana | Niezweryfikowana | Niezweryfikowana |

Lokalnie znaleziono `.env.local`. Nie znaleziono `.env.preview`, `.env.staging` ani `supabase/config.toml` w głównym repozytorium. Brak tych plików nie dowodzi braku konfiguracji w zewnętrznych panelach. W lokalnej deklaracji nie znaleziono osobnej rodziny zmiennych Supabase przypisanej do MakeMyProblem, Discovery lub staging.

Powiązanie w `.vercel/project.json` dotyczy jednego projektu Vercel o nazwie `makemyidea-mvp`. To metadane projektu hostingu, nie dowód wyboru konkretnego projektu Supabase. `.env*` i `.vercel` są ignorowane przez Git; ich stan lokalny nie jest wersjonowaną dokumentacją konfiguracji Production/Preview.

[vercel.json](../vercel.json) opisuje rewrites i czas działania funkcji, ale nie przypisuje projektów Supabase do środowisk. [check-env.mjs](../scripts/check-env.mjs) kontroluje zmienne klienta przy buildzie; nie potwierdza poprawności klucza administracyjnego, RLS ani zgodności środowisk.

## 3. Auth, konta, profile i administratorzy

### 3.1. Wspólna identyfikacja

Wspólny klient znajduje się w [src/lib/supabase/client.ts](../src/lib/supabase/client.ts). Stan logowania jest udostępniany przez [authState.ts](../src/lib/authState.ts): `getSession()`, `onAuthStateChange()`, `useAuthState()` i sygnał `authReady`.

[apiFetch.ts](../src/lib/apiFetch.ts) pobiera aktualną sesję i dołącza jej Bearer token. Mechanizm oczekiwania na `authReady` ma także awaryjną ścieżkę żądania bez tokenu, więc endpointy wymagające konta muszą niezależnie weryfikować autoryzację na backendzie.

Profile są opisane w migracji [013](../supabase/migrations/013_billing_currency.sql): `profiles.id` wskazuje użytkownika Auth, a tabela zawiera walutę billingową i locale. W kodzie nie ma drugiej tabeli profili przypisanej do MakeMyProblem.

### 3.2. Google OAuth, magic link i callback

Implementacja jest w [App.tsx](../src/App.tsx), przede wszystkim w `handleGoogleLogin`, `handleMagicLink` i obsłudze `/auth/callback`.

1. Google używa `signInWithOAuth({ provider: 'google', … })`.
2. Magic link używa `signInWithOtp({ email, options: { emailRedirectTo } })`.
3. Adres callbacku jest budowany z **bieżącego originu** oraz `/auth/callback`.
4. Klient korzysta z PKCE; `detectSessionInUrl` jest wyłączone, ponieważ aplikacja sama wywołuje `exchangeCodeForSession`.
5. Kod blokuje równoległą/powtórzoną wymianę tego samego kodu w obrębie modułu.
6. Docelowa ścieżka jest zachowywana w stanie przeglądarki. `returnTo`/`next` przechodzą normalizację: zewnętrzne originy i ścieżki zaczynające się od `//` są odrzucane.
7. Domyślna ścieżka pochodzi z konfiguracji produktu: `/engine` albo `/engine_2`.

Wspólny projekt Auth oznacza wspólną tożsamość konta, ale **nie automatyczne współdzielenie sesji przeglądarkowej między dwiema domenami**. Klient przechowuje stan w `localStorage`, które jest odrębne dla każdego originu. Kod nie implementuje centralnego transferu sesji między produktami. Logowanie i callback powinny wracać do originu, na którym rozpoczęto przepływ PKCE.

Aktywność Google, konfiguracja e-mail/SMTP, `SITE_URL`, lista Redirect URLs, ustawienia dostawcy Google i ustawienia sesji są do sprawdzenia w Dashboard; sam kod ich nie potwierdza.

### 3.3. Administratorzy — dwa różne zastosowania

- **Autoryzacja backendowa:** [handlers/admin.js](../src/lib/server/handlers/admin.js), `requireAuthUser` i `requireAdmin`. Backend weryfikuje token przez Supabase Auth i następnie sprawdza wpis użytkownika w `public.admin_users`.
- **Istniejący panel:** [AdminPage.tsx](../src/admin/AdminPage.tsx), m.in. `/api/admin?action=admin.check`, `admin.whoami`, listy kont i raportów.
- **Starszy helper UI:** [diagnostics.ts](../src/lib/diagnostics.ts), `isAdminUser`, porównuje e-mail z ustaloną stałą. Nie jest to równoważne backendowemu sprawdzeniu `admin_users` i nie może być źródłem uprawnień API Engine 2 Light. W raporcie nie przytaczam adresu e-mail.
- Starszy Engine 2 ma dodatkową ścieżkę diagnostyki lokalnej w [engine2Diagnostics.js](../src/lib/server/engine2Diagnostics.js). Nie należy utożsamiać jej z produkcyjnym sprawdzeniem administratora.

Nie znaleziono kompletnej definicji DDL tabeli `admin_users` w repozytoryjnych plikach SQL. Kod jej używa; istnienie, strukturę i granty należy potwierdzić w działającej bazie.

### 3.4. Dostęp gościa

[guest.ts](../src/lib/guest.ts) implementuje lokalną flagę gościa i lokalne zapisane sesje. W badanym głównym kodzie `src`/`api` nie znaleziono wywołania `signInAnonymously`. Nie należy zakładać, że obecny dostęp bez rejestracji jest już skonfigurowanym Supabase Anonymous Auth.

`App.tsx` zawiera obsługę propozycji przeniesienia lokalnych sesji gościa po logowaniu. Nie dowodzi to istnienia chmurowego kontraktu anonimowych sesji Discovery ani ich przejmowania przez konto.

## 4. Tabele i widoki używane lub opisane w repozytorium

Poniższy katalog jest katalogiem **odwołań w kodzie i definicji SQL**, nie wynikiem odczytu katalogu wdrożonej bazy.

| Obiekt | Przeznaczenie i źródło |
|---|---|
| `auth.users` | Tożsamość użytkownika; relacje profili, płatności i zapisanych sesji |
| `profiles` | Waluta billingowa i locale; migracja 013 |
| `admin_users` | Źródło uprawnień backendowego administratora; odwołania w handlerach, brak kompletnego DDL |
| `billing_accounts` | Saldo, wpłaty i flaga przyznania bonusu; migracje 004, 011, 013, 017–019 |
| `pricing_rules` | Taryfy według `action_key`, aktywność i reguła bonusu; migracje 008, 011, 013, 019, 020 |
| `pricing_rules_public` | Frontend odczytuje ceny; nie znaleziono definicji tego obiektu w badanym SQL |
| `billing_transactions` | Historia pobranych opłat; migracje 008 i 013 |
| `billing_balance_adjustments` | Korekty salda i ślad administracyjny; migracje 006 i 013 |
| `payments` | Płatności, statusy i payload operatora; migracje 012–013, endpointy Autopay/Stripe |
| `sessions` | Metadane sesji i sumy tokenów; migracja 001, `/api/session` |
| `session_state` | Stan starszego silnika, m.in. grupy, kategorie i liczniki; migracja 001 |
| `user_sessions` | Właściciel, identyfikator sesji i `payload jsonb`; [supabase.sql](../supabase.sql), `cloudSessions.ts` |
| `board_items` | Wpisy macierzy, pytania, etykiety i kolejność; kod, typy klienta i migracje rozszerzające |
| `reports` | Zapis raportów w JSON, hash i metadane aktualizacji; [db/supabase_reports.sql](../db/supabase_reports.sql), kod raportów |
| `session_ai_cost_events` | Usage, koszt API i zdarzenia rozliczeniowe; migracje 015/016 |
| `openai_model_price_snapshots` | Wersjonowane ceny modeli; migracja 016 |
| `openai_model_price_sync_log` | Historia synchronizacji cen; migracja 016 |
| `admin_session_report`, `session_ai_cost_summary` | Widoki agregujące sesje, konta i koszty; migracje 004, 014, 015 |

Plik [types.ts](../src/lib/supabase/types.ts) pomaga ustalić kontrakty klienta, ale nie jest odczytem aktualnego schematu. [db/schema.sql](../db/schema.sql) zawiera składnię SQLite, w tym `PRAGMA`; nie jest kompletną migracją Supabase/Postgres i nie może zastąpić eksportu schematu z Dashboard.

### 4.1. Co zapisuje obecna aplikacja

- [cloudSessions.ts](../src/lib/cloudSessions.ts) zapisuje do `user_sessions` payload z podsumowaniem sesji, wpisami, identyfikatorami pytań, językiem i raportem. Klucz upsertu to `(user_id, session_id)`.
- [api/session.js](../api/session.js) tworzy rekord `sessions` oraz odpowiadający mu rekord `user_sessions`; w aktualnej ścieżce tworzenia zwraca informację o braku pobranej opłaty.
- [cloudBoardItems.ts](../src/lib/cloudBoardItems.ts) czyta wpisy, a zapis przekazuje do backendu `/api/board-items`.
- [cloudReports.ts](../src/lib/cloudReports.ts) i endpointy raportowe obsługują istniejące raporty.
- MakeMyProblem `/engine_2` w aktualnym [App.tsx](../src/App.tsx) otwiera `ProblemV2Route`. [ProblemV2Page.tsx](../src/makemyproblem-v2/ProblemV2Page.tsx) zachowuje rozmowę w `sessionStorage` i wysyła stan do `/api/problem_v2`. To nie jest jeszcze persistence Perspective Discovery v7 przez Supabase.
- Engine 2 Light Lab używa plików pod własnym katalogiem danych; [lab.mjs](../experiments/engine2-light-lab/lab.mjs) i [store.mjs](../src/engine2-light/store.mjs) wykorzystują `FileSessionStore`.

Istnienie wspólnego Supabase nie oznacza więc, że wszystkie obecne ścieżki rozmów już zapisują tam ten sam typ stanu.

## 5. Historia migracji i kompletność schematu

| Plik / grupa | Zmiana opisana w repozytorium |
|---|---|
| 001 | Starsze `sessions` i `session_state` |
| 002–003 | RLS aktualizacji etykiet/macierzowych pól `board_items` |
| 004 | `billing_accounts` i widok raportowy administratora |
| 005 | RPC sumowania tokenów sesji |
| 006–007 | Korekty administracyjne i zmiana sygnatury RPC |
| 008–009 | Taryfy, transakcje, pobieranie salda i poprawka starszego rozliczania |
| 010 | Domyślny czas utworzenia wpisów |
| 011 | Starszy bonus powitalny i flaga jego przyznania |
| 012 | Płatności i `apply_payment` |
| 013–014 | Kolumny PLN/USD, profile, nowsze rozliczanie i raportowanie waluty |
| `015_board_items_sort_order.sql` | Kolejność wpisów |
| `015_session_ai_cost_events.sql` | Zdarzenia kosztowe i agregaty |
| 016 | Snapshoty cen i rozszerzenie zdarzeń kosztowych |
| 017–018 | Bonus w groszach, naprawy danych i kompatybilności RPC |
| 019 | Ponowne zdefiniowanie bonusu, naprawa niejednoznacznych nazw i reguła `welcome_bonus` |
| 020 | Nowy domyślny koszt `session_create`; warunkowa korekta starszej wartości |

Poza numerowanymi migracjami znajdują się `supabase.sql`, `supabase_migration_20260125_fix_advisor.sql` i `db/supabase_reports.sql`. Nie ustalono, w jakiej kolejności zostały wykonane na serwerze.

Historia Git potwierdza wersjonowanie plików, ale nie ich wykonanie w Supabase. W historii zmian 019/020 występują m.in. commity `241a5c3` z 2026-05-11 i `4c8c9e9` z 2026-05-12; żaden z nich nie stanowi dowodu wdrożenia SQL.

Zidentyfikowane luki do sprawdzenia:

- Dwa pliki mają numer `015`; przed automatyzacją migracji trzeba porównać je z rzeczywistą historią narzędzia migracyjnego. Nie zmieniono ich nazw.
- Brakuje kompletnego DDL niektórych obiektów używanych przez aplikację, w tym `admin_users`, Supabase `board_items` i `pricing_rules_public`.
- Migracja 001 opisuje starsze identyfikatory `sessions.id` jako tekst, a późniejsza migracja kosztów zakłada UUID w relacji do sesji. Aktualne typy trzeba odczytać z bazy; nie zakładam, że prosty replay SQL odtworzy stan produkcyjny.
- Wersje RPC zmieniały sygnatury i kształty wyników. Funkcje o różnych sygnaturach mogą współistnieć; sam późniejszy `CREATE OR REPLACE` nie dowodzi usunięcia starszego przeciążenia.

## 6. RLS, granty i RPC

### 6.1. Co wynika z plików SQL

| Obiekt | Zapisana zasada | Granica potwierdzenia |
|---|---|---|
| `user_sessions` | RLS; SELECT/INSERT/UPDATE/DELETE właściciela przez `auth.uid() = user_id` | Definicje w `supabase.sql`; aktywność na serwerze niezweryfikowana |
| `billing_accounts` | RLS i odczyt własnego konta | Migracja 004; komplet aktualnych grantów niezweryfikowany |
| `board_items` | RLS i polityki UPDATE przez właściciela lub powiązaną sesję | Migracje 002/003 nie są pełnym katalogiem polityk SELECT/INSERT/DELETE |
| `profiles` | Włączenie RLS | Migracja 013 nie daje pełnego obrazu obecnych polityk |
| `payments` | RLS i odczyt własnych płatności | Migracja 012 |
| `billing_balance_adjustments`, `session_ai_cost_events` | Włączenie RLS | Włączenie nie potwierdza kompletnego zestawu uprawnień dla ról |
| `sessions`, `session_state` | Instrukcje RLS w migracji 001 są zakomentowane | Nie dowodzi to, że RLS jest wyłączone na działającej bazie |
| `reports` | Przykłady RLS są zakomentowane | Nie dowodzi to stanu wdrożonej tabeli |
| Widoki i tabele cen | Część definicji lub polityk nie jest kompletna w repo | Trzeba sprawdzić granty oraz sposób wykonania widoków |

Backend administracyjny używa klienta service-role. Jego bezpieczne użycie wymaga sprawdzenia użytkownika/administratora oraz właściciela zasobu w endpointach; nie wolno zakładać, że sama polityka użytkownika zabezpiecza każde zapytanie tego klienta.

### 6.2. Funkcje

| Funkcja | Kontrakt opisany w SQL / kodzie | Uprawnienia i stan do potwierdzenia |
|---|---|---|
| `charge_user_balance(uuid,text,text)` | Starsze rozliczanie; migracje 008/009 | Odwołanie PUBLIC cofnięte w SQL; nie zakładać usunięcia funkcji |
| `charge_user_balance(uuid,text,text,text)` | Waluta i saldo w jednostkach mniejszych; używana przez bieżący backend | Migracja 013 cofa PUBLIC; właściwy GRANT i aktywna definicja wymagają sprawdzenia |
| `grant_welcome_balance(uuid)` | Bonus jednokrotny; najnowszy kontrakt zwraca flagę i kwoty w groszach | Migracje 017–019: PUBLIC cofnięte, wykonanie dla service-role |
| `apply_payment(text)` | Uznanie płatności, kontrola wcześniejszego statusu i zwiększenie salda | Migracje 012/013: wykonanie dla service-role, PUBLIC cofnięte |
| `admin_increment_balance(…)` | Dwie historyczne sygnatury; korekty administracyjne | Sprawdzić przeciążenia, granty i zgodność z obecnym panelem |
| `increment_session_tokens(text,int,int)` | Aktualizacja sum tokenów starszych sesji | Migracja 005 nie dokumentuje pełnej kontroli uprawnień wykonania |
| `set_row_updated_at()`, `set_updated_at()` | Pomocnicze funkcje/odwołania triggerów | Sprawdzić obecność, `search_path` i powiązania triggerów |

Nie wywoływano żadnej z tych funkcji. W Dashboard należy sprawdzić `SECURITY DEFINER`, `search_path`, właścicieli, argumenty i rzeczywiste uprawnienia EXECUTE dla PUBLIC, anon, authenticated oraz service-role.

## 7. Kredyty, ceny i moment naliczenia opłat

### 7.1. Wspólny portfel i waluta

`billing_accounts` ma konto identyfikowane przez `user_id`. W badanym kontrakcie nie ma rozdzielenia salda przez `site_id` lub `product_id`. [billing.js](../src/lib/server/billing.js) normalizuje aktywną walutę do PLN i korzysta z `balance_pln_grosze`. Kolumny `balance_usd_cents` oraz starsze `balance_pln` pozostają w historii/kompatybilności. Starsza funkcja SQL z migracji 013 nadal opisuje gałąź USD; nie jest to dowód używania USD przez bieżący runtime.

Przy tym samym projekcie i tym samym użytkowniku oba produkty odwołują się do tego samego konta. Rzeczywistych sald ani transakcji użytkowników nie odczytywano. Nie stwierdzono odrębnego produktu „credits” z niezależnym kursem; kwoty w bieżącym kodzie są kwotami pieniężnymi w groszach.

### 7.2. Ceny udokumentowane w repozytorium

**To wartości seedów/migracji, nie potwierdzony aktualny cennik wdrożenia.** Runtime odczytuje aktywne rekordy `pricing_rules`; wpisy mogły zostać zmienione poza repozytorium.

| Reguła | Wartość zapisana w SQL | Znaczenie / zastrzeżenie |
|---|---|---|
| `session_create` | 200 gr w 008; 50 gr w 020 | 020 zmienia dotychczasowe 200 gr na 50 gr i tworzy brakującą regułę. Nie nadpisuje każdej możliwej niestandardowej ceny |
| `session_item_add_or_edit` | 50 gr w 008 | Dodanie/edycja wpisu w starszym przepływie |
| `report_generate` | 500 gr w 008 | Generowanie istniejącego raportu |
| `report_update` | 500 gr w 008 | Aktualizacja istniejącego raportu |
| `welcome_bonus` | 800 gr w 019 | Domyślny bonus; istniejąca niepusta cena może zostać zachowana |
| `welcome` | Historycznie konfigurowane `welcome_balance_pln` | Starsza reguła/fallback; 017 wiąże domyślne uzupełnienie z ceną raportu |
| `image_generate`, `image_regenerate` | Używane przez kod; brak potwierdzonego seeda cen w badanych migracjach | Aktualne wartości do sprawdzenia w `pricing_rules` |

Frontend starszej aplikacji odczytuje wybrane ceny przez `pricing_rules_public`. Definicja i aktualne uprawnienia tego obiektu nie są potwierdzone.

Osobno landing MakeMyProblem zawiera stałą cenę marketingową **$0.50** dla kolejnych rozmów z planem i obietnicę pierwszej rozmowy bez rejestracji. To nie jest zdefiniowana taryfa Discovery w PLN ani potwierdzenie jej pobierania przez backend. Źródło: [landing.ts](../src/sites/makemyproblem/landing.ts), `landingTrialPrice` i `trialPricing`. Nie należy automatycznie przeliczać tej stałej na nową regułę pobierania środków.

### 7.3. Obecna kolejność naliczania

- `/api/session?action=create` tworzy sesję bez naliczenia opłaty w aktualnym kodzie.
- `/api/board-items?action=upsert` wywołuje `chargeUserBalance` dla dodania/edycji wpisu. Dodatkowa opłata `session_create` zależy od flagi żądania `chargeSessionCreate` i braku wcześniejszych wpisów.
- Zapis wpisu i opłaty nie stanowią jednej wspólnej transakcji bazowej. Błąd zapisu po obciążeniu wymaga osobnej oceny; nie zakładam automatycznego rollbacku.
- RPC `charge_user_balance` sprawdza cenę i saldo, blokuje konto `FOR UPDATE`, zmniejsza saldo i dodaje transakcję. To nie jest automatyczna rezerwacja kosztu OpenAI.
- `reference_id` w opisanej tabeli/implementacji nie daje sam w sobie gwarancji idempotencji: nie znaleziono dla niego odpowiedniego unikalnego klucza ani ogólnej deduplikacji w tej funkcji. Nie oznacza to braku dodatkowych zabezpieczeń w każdym konkretnym endpointzie.
- `apply_payment` sprawdza status płatności pod blokadą; płatność już oznaczona jako opłacona nie jest ponownie uznawana w opisanej funkcji.
- Bonus ma flagę `welcome_granted`; bieżący kod zawiera kompatybilność ze starszymi wynikami RPC i naprawami salda.

### 7.4. Endpointy billing i efekty uboczne

| Endpoint / action | Działanie |
|---|---|
| `/api/auth?action=me` | GET tożsamości; kod może przyznać bonus powitalny |
| `/api/billing?action=balance` | GET salda; kod może znormalizować profil, przyznać bonus i utworzyć konto billingowe |
| `/api/billing?action=create_payment` | Utworzenie płatności Autopay |
| `/api/billing?action=create_stripe_checkout` | Utworzenie Stripe Checkout |
| `/api/billing?action=payment_status` | Odczyt statusu płatności |
| `/api/billing?action=itn` | Callback Autopay z kontrolą podpisu/zgodności danych w kodzie |
| `/api/billing?action=stripe_webhook` | Webhook Stripe, weryfikacja podpisu |
| `/api/billing?action=return`, `stripe_return`, `stripe_cancel_return` | Obsługa powrotów; część ścieżek może finalizować status/uznanie płatności, więc nie traktować ich jako neutralnego odczytu |
| `/api/billing?action=test_topup` | Tymczasowe testowe zwiększenie salda; w badanym handlerze wymaga zalogowania, ale nie znaleziono sprawdzenia administratora ani warunku środowiska ograniczającego samą tę akcję |
| `/api/admin?action=admin.billing.list/topup/reset/delete_user` | Administracja saldem/kontami za backendową kontrolą administratora |
| `/api/admin?action=admin.pricing.sync` | Synchronizacja kosztów modeli; operacja zapisująca, nie neutralny odczyt taryfy użytkownika |
| `/api/report` i `/api/board-items` | Istniejące punkty pobierania opłat za operacje aplikacji |

`test_topup` i operacje GET z efektami ubocznymi wymagają szczególnej oceny przed używaniem produkcyjnego backendu do testów Preview. Nie wykonywano tych endpointów ani nie sprawdzano ich na prawdziwym koncie.

### 7.5. Koszt API to nie opłata użytkownika

[openaiPricing.js](../src/lib/server/openaiPricing.js) i [aiCostEvents.js](../src/lib/server/aiCostEvents.js) korzystają z usage, snapshotów cen i kursu przeliczeniowego. Cena akcji w `pricing_rules` jest odrębną regułą od kosztu operatora API. Zapis zdarzenia kosztowego nie stanowi automatycznie obciążenia konta.

Lab posiada własny rejestr rzeczywistych kosztów i rezerwacji, niezależny od salda użytkownika. Jego zgód ani limitów eksperymentu nie należy traktować jako taryfy produktu lub autoryzacji produkcyjnych wywołań Discovery.

## 8. Dwie domeny i Vercel Preview

[siteConfig.ts](../src/sites/siteConfig.ts) rozpoznaje domeny obu produktów i wskazuje ich domyślne ścieżki. [api/billing.js](../api/billing.js) ma własne mapowanie domen dla adresów płatności/powrotu. Nie ma w nim wyboru innego konta billingowego na podstawie domeny.

W bieżącej konfiguracji rozpoznawania hostów nie ma jawnego wpisu `staging.makemyproblem.work`. Nieznany host, w tym nieskonfigurowany adres Vercel Preview, domyślnie wybiera MakeMyIdea. Middleware i wygenerowane landing pages mają także własne reguły canonical, rewrites i noindex. To wymaga osobnego sprawdzenia przed testem Preview; utworzenie innego projektu Supabase nie rozwiązuje tych kwestii.

Mapowanie billingu ma także fallback do domyślnego MakeMyIdea. Dla nieznanego hosta część adresów powrotu może pochodzić z konfiguracji środowiska lub z produkcyjnego adresu domyślnego; nie należy zakładać, że Preview pozostanie we własnym originie w całym przepływie płatności.

Wspólny Supabase może technicznie obsługiwać oba originy i Preview, jeżeli konfiguracja Auth dopuszcza właściwe callbacki. Aktualnej listy Redirect URLs nie ma w repozytorium. Nie ustalono również rozdzielenia wartości zmiennych Vercel między Production, Preview i branch overrides.

Nie rekomenduję zmiany produkcyjnego `SITE_URL` na adres Preview. Ewentualne dodanie callbacku Preview jest zmianą konfiguracji do osobnej oceny, nie czynnością wykonaną w tym audycie.

## 9. Elementy do wykorzystania w Engine 2 Light

| Element | Ocena ponownego wykorzystania |
|---|---|
| Wspólny klient Auth, PKCE, callback, `authState`, `apiFetch` | Wykorzystać; zachować kontrakt logowania i rozdzielenie sesji originów |
| `profiles`, konto Auth, `admin_users` | Wykorzystać jako istniejące źródła tożsamości i uprawnień; bez drugiego systemu ról |
| `useBillingAccount`, endpoint salda i istniejący portfel | Wykorzystać po uwzględnieniu efektów ubocznych; nie tworzyć nowego portfela |
| `pricing_rules`, `chargeUserBalance`, transakcje | Istniejący mechanizm przyszłego billingu; nie przypisywać mu nowej taryfy Discovery bez zatwierdzonej reguły |
| `session_ai_cost_events`, snapshoty i kalkulacja kosztów | Kandydat do współdzielenia; sprawdzić typy identyfikatorów sesji i brakujące pola, np. dokładną diagnostykę reasoning/latencji |
| `user_sessions.payload`, `sessions`, ACL właściciela | Kandydaci do wykorzystania metadanych/publicznych snapshotów; nie zakładać zgodności z autorytatywną pamięcią Discovery |
| Panele i backend administracyjny | Wykorzystać istniejącą strefę i źródło uprawnień; nie opierać API na helperze e-mail, viewport ani localStorage |
| Luna i runtime Discovery | Zachować logikę współdzieloną; adapter persistence jest oddzielny od promptów i semantyki cykli |

Aktualny kod ma Lunę `engine2-light-classifier-prompt-5`, Mini `engine2-light-facilitator-prompt-discovery-7`, schemat Discovery v3 i pamięć `perspective-discovery-1`. Źródła: [contract.mjs](../src/engine2-light/contract.mjs), [discovery-facilitator.mjs](../experiments/engine2-light-phase2b/discovery-facilitator.mjs), [discovery.mjs](../experiments/engine2-light-phase2b/discovery.mjs).

Pamięć Discovery obejmuje dane niewystępujące w starszym płaskim `session_state`: historię rekordów, perspektywy, cykle, wersje pytań, odpowiedzi, admission i receipts. Identyfikatory `light_…` także wymagają oceny zgodności z istniejącymi kolumnami UUID.

`user_sessions.payload` jest według zapisanego kontraktu dostępny właścicielowi do odczytu i zapisu. Nie należy bezpośrednio umieszczać w takim samym publicznym kontrakcie wewnętrznych promptów, raw odpowiedzi, prywatnej diagnostyki i autorytatywnego rejestru rezerwacji. Ostateczny podział danych musi wynikać z rzeczywistych polityk i przeglądu istniejących tabel; ten audyt nie wybiera ani nie tworzy nowego schematu.

## 10. Rekomendacja architektury — do oceny przed implementacją

1. **Wspólna infrastruktura produktów:** zachować istniejący projekt Auth/kont/profili/administracji/kredytów zgodnie z potwierdzoną organizacją aplikacji. Nie tworzyć osobnego Supabase dlatego, że produkt nazywa się MakeMyProblem.
2. **Wspólny runtime, kontrolowane dane:** wykorzystać istniejący runtime Luna + Mini; zaprojektować adapter zapisu dopiero po sprawdzeniu aktualnych tabel, ich typów, RLS i grantów. Dane User i Admin powinny pochodzić z tego samego stanu, z różnymi uprawnieniami/projekcjami.
3. **Preview nie jest izolacją bazy:** Vercel Preview może korzystać ze wspólnego Supabase, ale zapisy, bonusy, płatności i zmiany uprawnień mogą wtedy dotyczyć rzeczywistych danych. Sam host Preview, prefiks identyfikatora lub osobny branch Git nie izolują wspólnego portfela.
4. **Izolacja środowiska to osobna decyzja:** do testów zmieniających schemat/RLS/billing rozważyć izolowany branch/staging całej wspólnej infrastruktury, jeśli jest dostępny. Nie zakładać, że izolowane środowisko będzie automatycznie miało te same konta, role, dane i credentials. Osobny projekt jest jedną z opcji środowiskowych, nie zatwierdzonym wymogiem tej integracji.
5. **Brak nowych opłat i wywołań bez decyzji:** audyt nie zatwierdza taryfy Discovery ani finansowania API. Najpierw ustalić regułę i kontrolę rezerwacji, bez zmiany rozliczeń MakeMyIdea.

Nie rekomenduję na tym etapie rozdzielania wspólnego Auth i danych do dwóch projektów ani kopiowania kont/portfeli. Takie rozwiązanie wymagałoby wykazanej potrzeby i dodatkowego kontraktu identyfikacji, uprawnień i rozliczeń.

## 11. Niezweryfikowane założenia i lista odczytów w Dashboard

Do zamknięcia audytu infrastruktury wdrożenia potrzebne są informacje administracyjne bez sekretów i bez danych osobowych:

1. **Macierz środowisk:** dla Local, Vercel Preview i Production potwierdzić, czy korzystają ze wspólnego projektu; wystarczy odpowiedź „ten sam/inny” i status konfiguracji nazw zmiennych. W Vercel sprawdzić target i branch overrides, bez eksportowania wartości kluczy.
2. **Schema bazy:** lista tabel/widoków, kolumn, typów, PK/FK/unique/indexów; w szczególności `sessions`, `user_sessions`, `board_items`, `reports`, obiekty billing i admin.
3. **Historia wykonanych migracji:** zestawić rejestr Supabase z numerowanymi plikami oraz trzema dodatkowymi plikami SQL. Ustalić pochodzenie brakujących definicji i dwóch wersji 015.
4. **RLS:** aktywność RLS i FORCE RLS, wszystkie polityki i przypisane role dla wymienionych tabel. Nie utożsamiać pustej listy wyników SELECT z dowodem poprawnej polityki.
5. **Granty:** uprawnienia tabel, widoków i funkcji dla PUBLIC, anon, authenticated i service-role; sprawdzić również domyślne uprawnienia nowych obiektów i sposób wykonania widoków.
6. **RPC/triggery:** aktywne definicje, przeciążenia, `SECURITY DEFINER`, `search_path`, wykonawca i granty. Priorytet: obciążanie salda, bonus, uznanie płatności i korekty administracyjne.
7. **Auth:** status Google i e-mail/magic link, `SITE_URL`, Redirect URLs dla obu domen i planowanego Preview, konfiguracja callbacku Google, PKCE, czas życia sesji i odświeżanie. Nie eksportować provider secrets ani rzeczywistych tokenów.
8. **Gość:** ustalić obecny model pierwszej rozmowy bez rejestracji, zasady trwałości i łączenia z kontem. Status Anonymous Auth należy sprawdzić, nie włączać automatycznie.
9. **Taryfy:** bieżące `action_key`, aktywność i ceny w `pricing_rules`, reguła bonusu oraz definicja `pricing_rules_public`. Bez odczytywania sald konkretnych użytkowników.
10. **Płatności:** aktywność dostawców i status ich konfiguracji w poszczególnych środowiskach, poprawność webhooków/powrotów, dostępność `test_topup` i ograniczenia operacji testowych. Bez uruchamiania płatności lub doładowań.
11. **Koszty i uprawnienia Admin:** świeżość snapshotów cen, komplet pól usage, źródło kursu i zakres dostępu do diagnostyki. Dostęp należy potwierdzić na podstawie konfiguracji, a testy operacji zaplanować osobno.
12. **Logowanie danych wrażliwych:** w kodzie callbacku i diagnostyki istnieją logi zmiennych związanych z kodem OAuth/URL. Nie czytano rzeczywistych logów. Przed podłączeniem nowej diagnostyki trzeba ustalić redakcję i retencję takich danych.

**Granica wyniku:** potwierdzono architekturę i kontrakty zapisane w kodzie. Nie potwierdzono bieżącej zawartości bazy, listy wdrożonych migracji, skuteczności RLS, aktywnych cen ani konfiguracji środowisk w Dashboard. Raport nie jest zgodą na migrację, deployment ani płatny test.
