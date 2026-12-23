# Engine 2 Light — Autonomous LIVE Test Runner

2026-10-12. Przygotowanie zakończone offline. **Nie uruchomiono LIVE, nie wykonano płatnego wywołania i nie utworzono `approved: true`.** Wykonano jeden diagnostyczny GET bez klucza do `/v1/models`; zakończył się przed odpowiedzią HTTP. Runner jest gotowy do wykonania po odrębnej autoryzacji kosztowej i zapewnieniu dostępu sieciowego. Bieżąca sesja Codexa tego dostępu nie potwierdziła.

## 1. Audyt i decyzja implementacyjna

Przeczytano przygotowanie Natural E2E, jego README, `cli.mjs`, `pilot.mjs`, `config.mjs`, `replay.mjs`, przewodnik testera i pierwszy wpis. Zweryfikowano zależności w Phase 2B `engine.mjs`, `problems.mjs`, `transport.mjs`, konfiguracji oraz adapterze i helperach admission/replay A/B, a także zapis wiadomości przez `LightMemoryService`.

| Istniejący element | Potwierdzone zachowanie / wykorzystanie |
|---|---|
| `ChatEngine.submit/process` | trwały zapis wiadomości i tury, Luna przed Mini, odrębne admission; klucz tury zapewnia idempotencję |
| `LightMemoryService` | niezmienione budowanie kontekstu klasyfikatora i operacje pamięci |
| `admitProblems` | walidacja UUID i źródeł użytkownika; reply może przetrwać odrzucenie aktualizacji problemu |
| `PilotEngine.patchTurn/reliability/submit` | odrzucenie pamięci zatrzymuje przed Mini; każda nieudana aktualizacja lub błąd zatrzymuje dalszą rozmowę |
| `CallLedger.reserve/paidCall` | trwała rezerwacja przed POST, limity ról/sesji/całości/liczby calli, brak retry i fallbacku, nieznany koszt blokuje kolejne wywołania |
| `liveAdapter/adapterFor/ResponsesAdapter` | ten sam Responses API transport, strict schema, medium, zachowanie wire i normalizacja Mini z poprzedniego eksperymentu |
| Natural E2E `replay` | odtworzenie raw przez rzeczywiste admission, kontrola historii, requestów, wire i kosztów; tylko odczyt |

Interaktywny `cli.mjs live` wymaga TTY i oczekuje na `/send`. Automatyzacja nie obchodzi tego warunku przez udawanie terminala. Dodano osobny CLI w **`experiments/engine2-light-autonomous-runner/`**, który wywołuje ten sam `PilotEngine.submit()` programowo. Inicjalizuje nowy katalog i sesję, ale nie tworzy alternatywnej pamięci ani transportu. Interaktywny CLI i jego wcześniejsze scopeHash pozostają niezmienione.

Przepływ:

```text
preflight + odrębna zgoda + sprawdzenie aktualnego scopeHash
  → wyłączne utworzenie nowego katalogu
  → pierwszy dosłowny wpis / wybór odpowiedzi z przewodnika
  → PilotEngine → Luna → admission pamięci → Mini → admission problemów
  → zapis stanu/raw/usage → replay ciągłości → decyzja STOP lub kolejna odpowiedź
  → replay końcowy → report.json + report.md
```

## 2. Dodane pliki

W nowym katalogu eksperymentu:

| Plik | Zakres |
|---|---|
| `cli.mjs` | `preflight`, `verify`, nieinteraktywne `auto-test`, `replay`; domyślnie mock |
| `config.mjs` | odrębny hash obejmujący bazowy preflight, sześć modułów runnera i materiały/politykę testera; szablon tylko false |
| `tester.mjs` | jawne reguły doboru dokładnych fragmentów przewodnika, uzasadnienia i warunki zakończenia |
| `runner.mjs` | sekwencyjne submit/idle, zatrzymanie po błędzie, kontrola ciągłości, brak resume |
| `replay.mjs` | istniejący replay + odtworzenie decyzji testera i zgodności z zapisanymi wiadomościami |
| `report.mjs` | raport techniczny, historia i stany po turach; rozdzielenie pomiarów i ocen jakościowych |
| `runner.test.mjs` | 15 nowych regresji offline |
| `README.md`, `.gitignore` | procedury uruchomienia, autoryzacja, ograniczenia; dane i zgody poza repozytorium |

Dodano niniejszy raport, `prepared/auto-first/` z preflightem i fałszywą zgodą oraz kontrolowane `data/offline-validation/`. **Nie zmieniono żadnego wcześniej istniejącego pliku.** Porównanie hashy 3758 plików w istniejących eksperymentach, dokumentacji i `src/engine2-light` potwierdziło ich niezmienność. `Natural E2E/data/live-first/`, historyczny ledger i wcześniejsze zgody zachowano. Nie modyfikowano Engine 1, produkcyjnego Engine 2, LPM, routingu, SEO, Supabase ani billingu.

## 3. Tester rozmowy

Pierwszy wpis zachowuje wszystkie bajty tekstu `first-message.txt`, w tym historyczne „do środka”. Nie jest poprawiany na podstawie przyszłej wypowiedzi. Siedem grup dalszych faktów pochodzi wyłącznie z `TESTER-GUIDE.md`; loader wymaga dokładnego i jednoznacznego wystąpienia każdego fragmentu w źródle.

Tester rozpoznaje jawne pytania i prośby „podaj/opisz/wyjaśnij” w rzeczywistym reply Mini. Wybiera do dwóch fragmentów odpowiadających rozpoznanym tematom. Nie analizuje całego wywodu jako listy pytań, nie wczytuje referencyjnych odpowiedzi Astry i nie wysyła modelom materiałów testera. Modele widzą jedynie wiadomości już wybrane i zapisane w tej sesji oraz własną aktualną pamięć.

`tester/NNN.json` zapisuje oryginalne reply, wyodrębnione pytania, dopasowane reguły, ID faktów, źródło i wiersz przewodnika, wybrane wypowiedzi, fragmenty odłożone i ponowione oraz hash stanu sprzed tury. Wybór jest deterministyczny i odtwarzalny. Nie jest to mechanizm semantycznej naprawy backendu.

Brak odpowiedzi w rozpoznanej bazie prowadzi do wypowiedzi o braku dodatkowych danych. Tester nie generuje wymiarów, parametrów ani wyników. Kończy po `conversationReady`, braku jawnego pytania, dwóch kolejnych odpowiedziach bez danych, kolejnej prośbie o to samo po dwóch odpowiedziach na identyczny zestaw pytań albo po 12 turach. Odrzucenie admission i błędy techniczne mają pierwszeństwo przed `ready`.

**Ograniczenie badania:** reguły leksykalne nie rozumieją każdej parafrazy, pytania złożonego ani fałszywej przesłanki. Mogą zwrócić „brak dodatkowych danych” mimo faktu dostępnego w materiałach, jeśli nie rozpoznają pytania. Wpis `NO_KNOWN_ANSWER` jest diagnozą testera, nie dowodem braku danych człowieka. Przyszła ocena musi odróżniać ograniczenia tego testera od wad Mini/Luny. Nie jest to pełny substytut spontanicznej rozmowy człowieka.

## 4. Autoryzacja i budżet

Przygotowany zakres:

| Parametr | Wartość |
|---|---|
| Klasyfikator | `gpt-6-luna`, medium |
| Facylitator | `gpt-5.4-mini`, medium |
| Sesje / maksymalne tury / wywołania | 1 / 12 / 24 |
| Wspólny limit i limit sesji | 1,08 USD |
| Limity ról | Luna 0,14 USD; Mini 0,94 USD |
| Maksymalna rezerwa Luny | 12 × 0,011512 = 0,138144 USD |
| Maksymalna rezerwa Mini | 12 × 0,078072 = 0,936864 USD |
| Suma konserwatywnych rezerw | **1,075008 USD** |
| Output / request / timeout | 6000 tokenów / 64000 bajtów / 180000 ms na call |
| Docelowe dane | `experiments/engine2-light-autonomous-runner/data/auto-first/` — jeszcze nie istnieje |

Stawki i sposób rezerwacji pochodzą z istniejącego, hashowanego transportu; to kosztorys, a nie pomiar LIVE ani potwierdzenie faktury dostawcy. Każda tura może skończyć po Lunie, jeśli admission odmówi; 24 jest górną granicą, nie planem wykonania mimo błędów. Nie ma dodatkowego płatnego testera ani sędziego.

**ScopeHash:**

```text
49c92dae638b150fd383710555f9b5ca2ab3879b76504747007564cdd75f9fb5
```

Pliki:

- `experiments/engine2-light-autonomous-runner/prepared/auto-first/preflight.json`
- `experiments/engine2-light-autonomous-runner/prepared/auto-first/approval.NOT-APPROVED.json` — **approved: false**

Nie istnieje nowy `approval.APPROVED.json`. Runner nie ma komendy approve. Dopiero po jawnej zgodzie na powyższy hash, katalog, 12 tur / 24 wywołania i 1,08 USD Codex może zapisać APPROVED za pomocą wyłącznego `freshJson`; gotowa procedura jest w README. Walidator wymaga dokładnej zgodności wszystkich pól i bieżącego preflightu. Zatwierdzenie wcześniejszego pilotażu nie obowiązuje.

To lokalny kontrakt operatora, nie podpis kryptograficzny człowieka: kod sam nie potrafi zweryfikować wiadomości z czatu. Codex musi sprawdzić faktyczną zgodę przed utworzeniem pliku. Zmiana katalogu, modeli, promptów, limitów lub źródeł objętych hashem wymaga nowej zgody. Wyłączne utworzenie katalogu uniemożliwia ponowny start do tych samych danych; usuwanie/zmienianie nazw katalogów w celu wznowienia jest niedozwolone.

## 5. Zatrzymanie, replay i raport

Runner korzysta z trwałego ledgera i blokad istniejącego pipeline. Nie kasuje niezastosowanych operacji, nie zgaduje UUID, nie odtwarza odpowiedzi modelu ani nie uruchamia korekty. `unknown`, `reserved` lub `interrupted` powoduje STOP. Niezastosowana aktualizacja problemu zatrzymuje nawet wtedy, gdy reply brzmi jak sukces. Nie ma przejścia na Sol ani inny model.

Między turami sprawdzane są aktualny scopeHash i replay: historia, zapisany stan, requests/raw/admission oraz deterministyczne wybory testera. Do hashowania używany jest stan na dysku; wyliczane `memoryDiagnostics` z widoku serwisu nie jest mylone z trwałą zawartością sesji. Końcowy replay działa bez API i nie zmienia plików.

Raport zawiera historię, surowe decyzje, applied/rejected, aktywną matrycę, pending i pełne rekordy, problemy/readiness z uzasadnieniami, koszty według usage, rezerwy nierozliczone, tokeny, czas każdego calla i tury, korekty oraz dosłowne powtórzenia pytań po normalizacji zapisu. Nieznany koszt nie jest przedstawiany jako zero ani ostateczna suma. Dane mock są jawnie oznaczone.

Pierwsza tura `ready` jest mierzoną **deklaracją modelu**. Pierwsza tura, w której fakty naprawdę wystarczają do użytecznego planowania, pozostaje `requires_review` do analizy treści. To samo dotyczy semantycznych powtórzeń, jakości pytań i potrzeby Sol. Oceny człowieka pozostają puste. Po przyszłym LIVE Codex powinien sam przeczytać wszystkie tury i dodać osobny `quality-review.md` oznaczony jako **ocena asystenta**, z konkretnymi dowodami. Nie wymaga to kolejnego API wywoływanego przez harness. Nie wolno zapisać tej oceny jako oceny człowieka ani zmieniać historycznych raw.

SIGINT/SIGTERM kończy kolejne iteracje i pozwala rozpoczętej turze dojść do wyniku/timeoutu przed raportem. Nagłe zabicie procesu, awaria zasilania lub niedostępny dysk mogą uniemożliwić raport; wtedy źródłem prawdy pozostają zapisane snapshoty i rezerwy. Nie obiecuje się automatycznego płatnego resume.

## 6. Wyniki offline

```sh
node --test experiments/engine2-light-autonomous-runner/runner.test.mjs experiments/engine2-light-natural-e2e/*.test.mjs experiments/engine2-light-phase2b/*.test.mjs
```

**56/56 PASS**, 55,595 s: 15 nowych regresji runnera, 13 Natural E2E (w tym rzeczywisty proces PTY) i 28 Phase 2B. Testy używały mock providerów; brak płatnego API. Nowe testy obejmują:

- czteroturową rozmowę zależną od pytań Mini i stop po ready;
- różne pytania → różne fakty, brak dopasowania, pytania mieszane, brak wycieku przyszłych danych;
- odróżnienie momentu obrotowego od obrotu obejmy; dokładne fragmenty przewodnika i ograniczenie liczby ujawnianych faktów;
- stop testera po nieznanych odpowiedziach/powtórzeniach/braku pytania i limit 12 tur;
- niepoprawny UUID pamięci oraz `INVALID_USER_SOURCE` przy nieprzyjętej aktualizacji problemu;
- transport, timeout, brak usage i limit budżetu; brak kolejnej roli/tury;
- rzeczywisty `CallLedger` z mock transportem: granice ról/sesji/całości/calli przed POST i zatrzymanie po nierozliczonej rezerwie;
- brak/stara/niezgodna zgoda, zmieniony scope, zakaz podmiany adaptera LIVE, brak katalogu przed autoryzacją;
- odtworzenie testera i historii, wykrywanie celowo uszkodzonego prywatnego fixture, niezmienność plików podczas replay;
- nieinteraktywny proces CLI, odmowa drugiego uruchomienia oraz przerwanie między turami z raportem.

Zapisane DEMO: `experiments/engine2-light-autonomous-runner/data/offline-validation/`. **3 tury / 6 wywołań mock, koszt symulowany 0**, stop `TESTER_UNKNOWN_LIMIT`; replay **3/3**, `complete: true`, bez braków i nierozliczonych pozycji, trzy decyzje testera zweryfikowane. DEMO celowo używa istniejącego ogólnego `DemoAdapter`; nie jest pomiarem jakości naturalnej rozmowy. Wieloturowe wybieranie różnych faktów potwierdzają osobne kontrolowane regresje, a jakość Luna/Mini pozostaje niezweryfikowana LIVE.

`verify` potwierdził zgodność zapisanego preflightu z aktualnymi źródłami i `approvalValid: false`. Nie utworzono katalogu LIVE ani zatwierdzonej zgody.

## 7. Uprawnienia i faktyczny stan sieci

Bieżące środowisko: lokalny workspace macOS, możliwość zapisu w repozytorium, ograniczona sieć, **`approval_policy=never`**. Test procesu Node bez Authorization do `https://api.openai.com/v1/models` zwrócił:

```json
{"error":"TypeError","code":"ENOTFOUND","authenticated":false}
```

Nie było HTTP response, requestu generowania, usage ani kosztu modeli. `ENOTFOUND` wskazuje nieudane rozwiązywanie nazwy; sam ten wynik nie rozstrzyga, czy przyczyną jest filtr sandboxa, DNS czy inne ograniczenie środowiska. Nie dowodzi braku dostępu danego klucza do modelu. W tym trybie Codex nie ma narzędziowego uprawnienia do eskalacji i nie może uzyskać go przez samą zgodę USD.

Sandbox obejmuje również uruchamiane polecenia, a autoryzacja i dostęp techniczny są odrębnymi kontrolami. [Oficjalna dokumentacja sandboxa](https://learn.chatgpt.com/docs/sandboxing), [Agent approvals & security](https://learn.chatgpt.com/docs/agent-approvals-security).

Minimalnie potrzebne są: rozwiązywanie DNS oraz wyjściowe połączenia HTTPS/TCP 443 procesu Node do **`api.openai.com`**, odczyt lokalnego `.env.local` oraz zapis w katalogu eksperymentu. Dostęp do całego systemu, zmiany Supabase, inbound porty ani serwer Vite nie są potrzebne. Sposób włączenia ograniczonego dostępu sieciowego musi być zgodny z zarządzanym profilem środowiska; nie zmieniono konfiguracji Codexa ani nie próbowano obejść jej ograniczeń.

Jeżeli środowisko nadal nie pozwala na połączenie, Codex zatrzymuje się **przed LIVE**, zgłasza blokadę i zachowuje przygotowane pliki. Administrator/użytkownik zapewnia odpowiedni profil lub zatwierdzone środowisko wykonania. Nie stosujemy pętli połączeń, pełnego dostępu do systemu jako domyślnego rozwiązania ani ukrytego zewnętrznego wykonawcy. Po zmianie środowiska pojedyncze sprawdzenie HTTPS bez klucza powinno poprzedzić rozpoczęcie eksperymentu; 401 potwierdzi jedynie osiągalność API. Zmiana źródeł lub absolutnego katalogu danych wymaga ponownego preflightu i autoryzacji.

## 8. Dokładna kolejność kolejnego eksperymentu

1. Zapewnić wymagany dostęp sieciowy; sprawdzić pojedynczym GET bez klucza zgodnie z README. Przy niepowodzeniu nie uruchamiać LIVE.
2. Wykonać offline `verify`; przedstawić użytkownikowi bieżący hash, maksymalnie 24 wywołania / 12 tur, limit 1,08 USD i katalog `auto-first`.
3. Po jawnej zgodzie na dokładnie ten zakres utworzyć nowy APPROVED wyłącznym zapisem z procedury w README. Nie używać żadnej wcześniejszej zgody.
4. Codex uruchamia **jeden** poniższy proces bez TTY i bez ręcznego wprowadzania wiadomości, obserwuje postęp i czeka na koniec:

```sh
node --env-file=.env.local experiments/engine2-light-autonomous-runner/cli.mjs auto-test --mode live --prepared experiments/engine2-light-autonomous-runner/prepared/auto-first --approval experiments/engine2-light-autonomous-runner/prepared/auto-first/approval.APPROVED.json
```

5. Codex wykonuje replay, czyta raport techniczny i wszystkie tury, zapisuje ocenę jakości asystenta z dowodami i informuje użytkownika o rzeczywistym koszcie lub nierozliczonej rezerwie:

```sh
node experiments/engine2-light-autonomous-runner/cli.mjs replay --run experiments/engine2-light-autonomous-runner/data/auto-first
```

6. Po końcu, błędzie lub nieznanym koszcie zatrzymać pracę płatną. Nowa próba wymaga nowego katalogu, hash i zgody; nie usuwać historycznych danych ani rezerw.

Pełne komendy autoryzacji i offline: [README runnera](../experiments/engine2-light-autonomous-runner/README.md). Powyższe polecenie LIVE jest instrukcją przyszłego wykonania; **nie zostało uruchomione**.
