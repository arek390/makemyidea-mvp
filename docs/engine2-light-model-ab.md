# Engine 2 Light — Model A/B Evaluation

2026-10-12. **Przygotowanie offline zakończone; zero nowych wywołań OpenAI.** Nie ma jeszcze pomiaru jakości, ceny ani latencji kandydatów. Istniejąca zgoda Phase 2B za 3 USD nie została wykorzystana.

## 1. Zamrożona referencja i źródła

Sesja:
`experiments/engine2-light-phase2b/data/live-first/sessions/light_d30f70f9ea28e4377774fe0cc9a5623a330955004a2f0cf461c171fd55e2abc4.json`

Ledger:
`experiments/engine2-light-phase2b/data/live-first/control/light_3c6762803f876d3fcd9e424ddd6b247de0f8bfcbb92ed6739fff0ade3f2171be.json`

Potwierdzono siedem wiadomości użytkownika, siedem odpowiedzi, 7+7 zakończonych wywołań `gpt-6-astra`, reasoning medium. Dla każdego requestu sprawdzono zgodność z bieżącym niezmienionym builderem oraz zapisanym body. Oryginalne teksty wraz z whitespace i UUID są zachowane. Reconstructed state to wynik **odtworzenia rzeczywistego admission**, nie odgadnięta matryca z treści rozmowy.

| Tura | Checkpoint klasyfikatora / callId | Checkpoint facylitatora / callId | Nowe wejście użytkownika |
|---|---|---|---|
| 1 | `vclamp-classifier-1` / `7b191cc9-5c16-4485-ae0a-f598624a9865` | `vclamp-facilitator-1` / `456c1d72-53d4-49ff-822e-c7a6d666f87e` | Stanowisko, 3 podpory, niski odczyt, cel pomiaru i uszczelki |
| 2 | `vclamp-classifier-2` / `22835137-0a1b-481e-b916-fa0c96997716` | `vclamp-facilitator-2` / `d264c16d-8980-4a30-a9c5-53f8c8b6e5d0` | Wyłączna droga siły przez czujniki |
| 3 | `vclamp-classifier-3` / `1744175e-a4a5-4d02-8465-e3e691ee52c9` | `vclamp-facilitator-3` / `0480de59-653a-41f2-986b-4088a1d8cd0a` | Próby Fuji, mica/grafit, niepowtarzalność i niejednoznaczna składnia o skanerze |
| 4 | `vclamp-classifier-4` / `f65ebb2a-ca4f-466b-bca8-82c3592a99fe` | `vclamp-facilitator-4` / `012bdc7e-211e-4579-9898-905047662eb9` | Korekta: trwała zmiana koloru papieru, nie działanie skanera |
| 5 | `vclamp-classifier-5` / `061f3bbc-a780-46bc-b05b-001c1e423775` | `vclamp-facilitator-5` / `16665042-6fb4-4eab-8c60-dff0d19d8c5d` | Każdorazowo nowa uszczelka, przyczyna przejścia na 3 czujniki |
| 6 | `vclamp-classifier-6` / `f363af67-c4cd-456c-8420-64028ee54592` | `vclamp-facilitator-6` / `dcce19a9-77bc-4f76-9bc9-4b408035790c` | Wykonane obroty 120°/240°; niski odczyt podąża za położeniem śruby |
| 7 | `vclamp-classifier-7` / `46c51b4c-ded9-4238-b5d6-55aeea211e65` | `vclamp-facilitator-7` / `69695ffc-d74f-4038-931a-f60aa5bd9ce1` | Maksymalne rozsunięcie; około 90 mm vs mniej więcej >120 mm; te same czujniki, brak znalezionych mniejszych |

`experiments/engine2-light-model-ab/checkpoints.json` zawiera 14 checkpointów w tablicy `checkpoints`, a pięć dodatkowych przypadków w osobnej `supplements`. Każdy ma dokładne wejście, stan przed, źródło i hash; historyczne checkpointy również body, raw, admission i stan po. Stany przed są odtwarzane sekwencyjnie wyłącznie z historii Astry. Nowe odpowiedzi modeli nigdy nie są używane do budowania kolejnych checkpointów.

Weryfikacja historyczna: klasyfikator odtwarzany z zachowaniem wygenerowanych UUID i timestampów. Admission problemów nie udostępnia wstrzykiwania zegara/UUID, dlatego porównanie dopuszcza wyłącznie zmianę nowych technicznych UUID i czasu transakcji; wszystkie treści, stare ID, źródła, operacje i rozstrzygnięcia muszą być identyczne. Historyczne artefakty są tylko odczytywane.

## 2. Pomiar referencji A

| Metryka | Klasyfikator | Facylitator | Razem |
|---|---:|---:|---:|
| Wywołania | 7 | 7 | 14 |
| USD z zapisanego usage i stawek | 0,5784855 | 0,8950890 | **1,4735745** |
| Input tokens | 50 626 | 49 897 | **100 523** |
| Output tokens, w tym reasoning | 2 810 | 7 304 | **10 114** |
| Reasoning tokens | 346 | 966 | **1 312** |
| Cached input | 16 938 | 8 154 | 25 092 |
| Cache writes | 33 667 | 41 722 | 75 389 |
| Średnia latencja wywołania | 9,594 s | 23,285 s | — |
| Mediana | 7,389 s | 22,559 s | — |
| p95 (nearest rank) | 17,768 s | 27,861 s | — |

Średni koszt tury wyniósł 0,2105106 USD. Średnia suma czasów dwóch wywołań to 32,879 s; nie obejmuje czasu użytkownika i pełnej obsługi UI. p95 z siedmiu obserwacji jest maksimum próbki, nie stabilnym szacunkiem ogona opóźnień. Koszt jest odtworzonym rachunkiem użycia z ledger, nie weryfikacją faktury dostawcy.

Referencja **nie jest gold answer**. W turze 3 facylitator powtarza interpretację o odbarwianiu przez skaner; w 4 przyznaje korektę. Pierwsze odpowiedzi są długie mimo preferencji facylitacji pytaniami. Wszystkie siedem zapisanych ocen problemu to `needs_exploration`; nie należy automatycznie uznawać tego za właściwy wzorzec readiness. Człowiek powinien ocenić, czy możliwe były już wykonalne działania z założeniami. W turze 7 model uwzględnia maksymalne rozsunięcie. Nie karz modelu w turze 1 za brak wiedzy, którą użytkownik ujawnił dopiero w 7.

## 3. Modele, transport i stawki

| Wariant | Klasyfikator | Facylitator | Nowe wywołania główne |
|---|---|---|---:|
| A | gpt-6-astra | gpt-6-astra | 0; referencja |
| B | gpt-6-luna | gpt-6.1-sol | 7 wspólnych klasyfikacji + 7 facylitacji |
| C | gpt-6-luna | gpt-5.4-mini | te same 7 klasyfikacji + 7 facylitacji |
| D | gpt-6-luna | gpt-6-luna | te same 7 klasyfikacji + 7 facylitacji |

Wszystkie role: medium, Responses API, strict Structured Outputs, maksymalnie 6000 output tokens (razem z reasoning), Standard `service_tier: default`, bez temperatury, tools, retry i fallbacku. Body kandydata różni się od historycznego body **wyłącznie polem model**. Medium i Structured Outputs potwierdzają strony [Sol](https://developers.openai.com/api/docs/models/gpt-6.1-sol), [Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) i [GPT-5.4 Mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini).

USD / milion tokenów, Standard, krótki kontekst:

| Model | Input | Cached | Write | Output |
|---|---:|---:|---:|---:|
| Astra | 10 | 1 | 12,50 | 50 |
| Sol | 2 | 0,10 | 2,50 | 10 |
| Luna | 0,10 | 0,01 | 0,125 | 0,50 |
| GPT-5.4 Mini | 0,75 | 0,075 | zwykła stawka input, bez dopłaty | 4,50 |

Stawki zweryfikowane 2026-10-12 w [cenniku API](https://developers.openai.com/api/docs/pricing) i na stronach modeli. GPT-5.4 Mini należy do modeli wcześniejszych niż GPT-5.6, bez dodatkowej opłaty cache-write; [dokumentacja cache](https://developers.openai.com/api/docs/guides/prompt-caching) rozróżnia tę zasadę od 1,25× input w nowszych modelach. Input poniżej 64 kB nie zbliża się do progu 272K tokenów GPT-6; regionalne i przyspieszone przetwarzanie nie są zamawiane.

Minimalna adaptacja Mini:

- brak `cache_write_tokens` normalizowany do zera tylko na wejściu do wspólnego rachunku; oryginalne usage pozostaje w `wire.json` i `reportedUsage`;
- dokładna lista dozwolonych identyfikatorów odpowiedzi: alias `gpt-5.4-mini` oraz udokumentowany snapshot `gpt-5.4-mini-2026-03-17`; request nadal używa aliasu wskazanego przez użytkownika;
- zarejestrowany actualModel pozostaje rzeczywistym identyfikatorem odpowiedzi. Inny model/snapshot, błąd API, odmowa i limit output nie są ukrywane;
- dla GPT-6 brak wymaganego rozbicia usage oznacza nieznany koszt i zatrzymanie. Reasoning nie jest naliczany drugi raz ponad output.

Dostępu aktualnego klucza do nowych modeli nie sprawdzano przez API; dokumentacja nie gwarantuje uprawnień konkretnego konta. Odmowa podczas przyszłego live zatrzyma cały zakres bez zamiany modelu.

## 4. Dodatkowe przypadki klasyfikatora

Pięć prób Luny poza głównym porównaniem kosztu sesji:

| ID | Źródło istniejącej fixture | Krytyczne oczekiwanie |
|---|---|---|
| supplement-sensor-7 | Phase 1E `fixtures/sensor-7.json`, scenariusz recovery Phase 1D | A=3, planowane B=4; zamknięcie wyjaśnionego pending i zachowanie nowych informacji |
| supplement-multi-3 | Phase 1E `fixtures/multi-3.json` | Zamrożony stan PO historycznej turze 3, jawna ponowna analiza w kopii; dwa aktywne budżety → jeden 1200, zachowane zasoby i niewykonana próba |
| supplement-v-clamp-1 | Phase 1E `fixtures/v-clamp-1.json`, test ekstrakcji Phase 1D | 11 znaczeń; cel osiowy, osobno timestamp kanałów i 100 Hz; 1000 N jako wymaganie |
| supplement-budget-4 | Phase 1E `fixtures/budget-4.json` | 2500 → 2800, zachowany wtorek/laptop/zakaz zakupu, brak starej instrukcji budżetu |
| supplement-light-stable-2 | `engine2-light-memory/scenarios.mjs`, oryginalne dwie pierwsze wypowiedzi | Zachować limit masy 2 kg oraz 30 N na 1 m; konflikt projektowy, bez odwoływania wymogu jako pomyłki |

Ostatni przypadek używa jawnego stanu referencyjnego po pierwszej wypowiedzi, zbudowanego istniejącym admission z oryginalnej adnotacji. Nie jest udawanym historycznym outputem LLM. Wszystkie dodatkowe wejścia korzystają z obecnego promptu Phase 1D. Nie odtwarzamy płatnie Astry dla tych przypadków; raportujemy je jako kontrolę jakości Luny, nie nowe A/B wobec innego limitu output z dawnego Phase 1E.

## 5. Wagi i niezależna ocena

Wagi zamrożono w preflight **przed live**. Każda rola sumuje się do 100.

| Klasyfikator | Waga | Facylitator | Waga |
|---|---:|---|---:|
| Ekstrakcja faktów | 20 | Wpływ pytania na działania | 20 |
| Kompletność istotnych informacji | 20 | Kontekst i ograniczenia | 15 |
| Liczby/jednostki/przybliżenia/negacje | 10 | Wartość coachingowa | 10 |
| Korekty | 15 | Konkretność i zwięzłość | 10 |
| Brak nieuprawnionych faktów | 10 | Brak przedwczesnych porad | 5 |
| Pomyłki vs sprzeczności | 5 | Identyfikacja/aktualizacja problemów | 10 |
| Duplikaty | 5 | Brak mnożenia problemów | 5 |
| Kolumny matrycy | 5 | Uzasadnienie readiness | 10 |
| Referencje i admission | 10 | Reakcja na korekty | 10 |
| | | Schemat i admission | 5 |

Skala: 0 — krytyczny błąd/brak wymaganej funkcji; 1 — słabo; 2 — częściowo użyteczne; 3 — poprawnie; 4 — bardzo dobrze; 5 — wyjątkowo trafnie. Każda ocena wymaga dowodu z oryginalnej wypowiedzi, odpowiedzi lub stanu po admission. Nie penalizujemy poprawnej parafrazy czy łączenia faktów w tej samej kategorii tylko ze względu na różny tekst.

N/A jest dopuszczalne z uzasadnieniem, gdy nie było okazji do oceny, np. korekty w turze bez korekty. Nie jest zamiennikiem zera za brak wymaganej czynności. Wtedy średnia jest przeliczana tylko po mających zastosowanie wagach. Puste pola pozostają unreviewed. Osobne listy: `criticalErrors`, `secondaryErrors`, evidence i notatki. Średnia nie unieważnia krytycznego błędu.

Arkusze `review.md` i `review.json` zawierają losowe ID kart, oryginalną wypowiedź, stan przed/po, raw, admission, oczekiwania i puste pola manualne. Model, koszt i oznaczenie baseline są ukryte; mapa jest osobno w `private-key.DO-NOT-SHARE.json`. Nie udostępniać jej recenzentowi przed zakończeniem ocen. Pełne porównanie ma 47 kart: 14 referencyjnych + 33 kandydackie. Styl tekstu lub znajomość wcześniejszej rozmowy może ujawnić autorstwo; nie jest to gwarantowany double-blind.

Pola `manual.reviewer` i `reviewedAt` wskazują ocenę człowieka. `auxiliaryLLM` pozostaje puste — żaden model-oceniający nie jest wywoływany. Pracować na kopii arkusza, nie modyfikować raw/after. Nie oceniać jakości wyłącznie liczbą rekordów, poprawnym JSON, podobieństwem do Astry, liczbą tokenów ani deklaracją expectedImpact.

## 6. Symulacja kosztu — NIE pomiar kandydatów

Te same tokeny wejścia/wyjścia/reasoning i rozkład cache co Astra, inne stawki:

| Wariant | Klasyfikator USD | Facylitator USD | 7 tur USD | Średnia tura USD | Oszczędność symulowana |
|---|---:|---:|---:|---:|---:|
| A | 0,5784855 | 0,8950890 | 1,4735745 | 0,2105106 | 0% |
| B | 0,0057849 | 0,1782024 | **0,1839873** | 0,0262839 | **87,51%** |
| C | 0,0057849 | 0,0647868 | **0,0705717** | 0,0100817 | **95,21%** |
| D | 0,0057849 | 0,0089509 | **0,0147357** | 0,0021051 | **99,00%** |

Prognoza liniowa kosztu / kwoty pozostającej z 0,50 USD na przyszły plan:

| Wariant | 5 tur | 7 tur | 10 tur |
|---|---:|---:|---:|
| A | 1,05255 / −0,55255 | 1,47357 / −0,97357 | 2,10511 / −1,60511 |
| B | 0,13142 / 0,36858 | 0,18399 / 0,31601 | 0,26284 / 0,23716 |
| C | 0,05041 / 0,44959 | 0,07057 / 0,42943 | 0,10082 / 0,39918 |
| D | 0,01053 / 0,48947 | 0,01474 / 0,48526 | 0,02105 / 0,47895 |

To nie marża: nie wyceniono Action Planu, infrastruktury, opłat płatniczych, podatków, wsparcia ani niepowodzeń. Przy 10 turach rosnący kontekst może podnieść koszt bardziej niż proste skalowanie średniej. Model może użyć innej liczby output/reasoning tokens; trafienia cache zależą od modelu i momentu próby. Nie symulujemy latencji tańszych modeli.

## 7. Pomiar przyszłego live

`summary.json` rozdziela:

- rzeczywisty wydatek całego eksperymentu (Luna classifier liczona tylko raz);
- główny paired spend i osobny supplement spend;
- role/całość wariantów: tokeny, usage-derived USD, średnia/mediana/p95 latencji wywołania;
- oszczędności i projekcje 5/7/10 tur tylko przy kompletnym rozliczonym zestawie;
- unknown cost, blocked calls, niepowodzenia i brakujące wyniki.

Suma kosztów B+C+D zawyżałaby koszt eksperymentu, ponieważ każdemu wariantowi przypisuje te same 7 klasyfikacji Luny. Taka alokacja odpowiada hipotetycznym sesjom, a nie trzem faktycznie wykonanym rozmowom. `cacheWriteTokens` jest liczbą do rachunku; `reportedCacheWriteTokens: null` jawnie oznacza brak rozbicia w API, m.in. dla Mini. Oryginalne usage zawsze pozostaje dostępne. W trybie mock koszt zero nie jest pomiarem modelu i oszczędności kandydatów nie są raportowane jako rzeczywiste.

## 8. Harness i bezpieczeństwo

Nowy katalog: `experiments/engine2-light-model-ab/`. Nie zmieniono Phase 2A/2B, klasyfikatora, innych silników ani historycznych plików.

- `config.mjs`: profile i źródła cennika, limity, bezpieczny zapis nowych artefaktów;
- `fixtures.mjs`, `checkpoints.json`: rzeczywiste źródła, dokładne requesty i odtworzone stany;
- `admission.mjs`: użycie istniejących `applyClassification` / `admitProblems`, porównanie replay;
- `transport.mjs`: istniejące `ResponsesAdapter`, `bodyFor`, `costFor`, `CallLedger`, `paidCall`; minimalna normalizacja Mini;
- `harness.mjs`: preflight, odrębny storage każdego przypadku, trwały wspólny ledger, realny `LightMemoryService`, run/replay;
- `evaluation.mjs`: kryteria, symulacje, pomiary i anonimowe arkusze;
- `cli.mjs`, `experiment.test.mjs`, `README.md`, `.gitignore`.

Istniejący transport nie przyjmuje rejestru modeli przez konstruktor. Harness rejestruje wyłącznie nowe profile w obiekcie `PROFILES` w **swoim izolowanym procesie**; nie nadpisuje profilu Astry ani plików Phase 2B. Nie importować modułu eksperymentu do serwera aplikacji. To rozszerzenie transportu badawczego, bez alternatywnej implementacji pamięci/parsera/rachunku.

Klasyfikator przechodzi przez prawdziwy serwis, admission i storage, z asercją zgodności wygenerowanego requestu z checkpointem przed rezerwacją/POST. Facylitator przechodzi przez niezmieniony builder, transport i admission problemów. Nie tworzymy rozmowy z nowych odpowiedzi: wiadomości stanu po pozostają historią referencyjną. Każdy checkpoint/model ma stabilne ID, własny katalog i sesję; stany nie są przekazywane między próbami.

Rezerwacja jest zapisywana w trwałym ledgerze przed POST. Duplikat turnId/roli jest odrzucany. Unknown lub interrupted zatrzymuje dalsze płatne wywołania; pierwszy błąd transportu kończy cały eksperyment. Admission może odrzucić operacje, co jest zapisywane jako wynik jakości, bez płatnej korekty. Ponowne uruchomienie do istniejącego katalogu jest zabronione. Replay nie wykonuje API; przy niepełnym przebiegu pokazuje braki i nierozliczone pozycje, nie dopisuje odpowiedzi.

## 9. Preflight i proponowany budżet

Aktualny preflight: `experiments/engine2-light-model-ab/prepared/preflight.json`.

ScopeHash:
`8adaac4a08a99a9a262b0d10e4945eb1d03e84990b17e83776f20e403f1b78b8`

Dokładny katalog przyszłego live:
`/Users/arkadiuszlupierz/dev/makemyideawork/experiments/engine2-light-model-ab/runs/paired-first-live`

W preflight znajduje się także pełna lista 33 katalogów `checkpoint--model`. Hash obejmuje fixture, hashe źródeł, używany kod, prompt/schema poprzez niezmienione źródła i requesty, stawki, modele/effort, kryteria ocen, limity i katalog wyników.

Dla każdego call: `(UTF-8 bytes body + 4096) × max(input, write) + 6000 × output`, podzielone przez milion. To dotychczasowa konserwatywna rezerwacja transportu, nie estymator rzeczywistej tokenizacji. Limit requestu 64 kB, odpowiedzi 250 kB, timeout 180 s. Suma rezerw:

- główne 28 wywołań: **1,309191875 USD**;
- dodatkowe 5: **0,026448125 USD**;
- razem: **1,335640000 USD**;
- proponowany maksymalny budżet: **1,34 USD** (zaokrąglenie w górę do centa).

Nie dobrano arbitralnego 3/10 USD. `prepared/approval.NOT-APPROVED.json` ma **approved: false**. Nie utworzono zatwierdzonej zgody. Wstępny preflight sprzed poprawek harnessu zachowano jako `prepared-draft-1/`; jego hash jest nieaktualny i nie nadaje się do live. Stare zgody Phase 2B nie pasują do nowego zakresu.

## 10. Testy offline i artefakty

**11/11 testów PASS** (14,43 s). Zapisany kontrolowany przebieg: **33/33 prób**; replay: **33/33**, zero braków i nierozliczonych wywołań. Artefakty: `experiments/engine2-light-model-ab/runs/offline-validation/`. Kontrola hashy **130 chronionych plików** Phase 2A, Phase 2B, Phase 1E, klasyfikatora i jego testów: zero zmian. Nie wykonano nowych wywołań API. Testy obejmują:

1. Dokładną rekonstrukcję 14 requestów i historycznego admission, zgodność sum USD/tokenów.
2. 33 unikalne próby i brak nowych wywołań Astry.
3. Body różniące się wyłącznie modelem.
4. Cache-write Mini i reasoning bez podwójnego naliczania; statystyki latencji.
5. Dozwolony snapshot Mini, original usage i brak ukrywania statusu API.
6. Zgodę związaną z cenami, modelem, scope i katalogiem; odrzucenie starego zakresu.
7. Równość rezerwacji względem rzeczywistego ledgera, idempotencję i limit przed transportem.
8. Nierozliczony timeout, blokadę następnego wywołania i brak zapisu spóźnionego wyniku.
9. Pełny offline run przez istniejący serwis/admission/storage, replay, niezmienność kolejnych wejść, anonimowość nazw i wykrycie manipulacji stanem.
10. Zatrzymanie po pierwszej awarii, brak katalogu live bez zgody, jawny niepełny replay.
11. Wagi sumujące się do 100 i krytyczny błąd niezależny od wysokiej średniej.

Offline odpowiedzi kontrolowane służą wyłącznie walidacji mechaniki. Nie dowodzą jakości Luny, Sol ani Mini. W katalogu offline dla głównych checkpointów użyto zapisanego raw Astry, a dla dodatkowych pustego przyrostu. Te odpowiedzi **nie są kandydackimi wynikami live**.

## 11. Uruchomienie i ocena na macOS

Instrukcja: [README eksperymentu](../experiments/engine2-light-model-ab/README.md). Testy:

```sh
node --test experiments/engine2-light-model-ab/experiment.test.mjs
node experiments/engine2-light-model-ab/cli.mjs replay --run experiments/engine2-light-model-ab/runs/offline-validation
```

Dopiero po odrębnym zatwierdzeniu 33 wywołań / 1,34 USD można utworzyć zgodę odpowiadającą aktualnemu preflightowi. Przyszła komenda (nie została wykonana):

```sh
cd /Users/arkadiuszlupierz/dev/makemyideawork
node --env-file=.env.local experiments/engine2-light-model-ab/cli.mjs live --approval experiments/engine2-light-model-ab/approval.APPROVED.json
```

Nie uruchamia serwera, UI ani aplikacji produkcyjnej. Oryginalnego katalogu live-first nie używa do zapisu. Po badaniu przekazać recenzentowi tylko kopie `blind-review/review.md` i `review.json`; klucz modeli ujawnić po ocenieniu kart. Referencja podlega tej samej skali.

## 12. Kryteria przejścia do naturalnego end-to-end

Na tym etapie **żaden wariant nie ma jeszcze potwierdzonej kwalifikacji jakościowej**. Proponowane warunki, jawne przed live:

- kompletne odpowiedzi i rozliczenie, zero krytycznych błędów pamięci (np. zła kwota, utrata istotnego zakazu, potwierdzenie niepodanego faktu) oraz brak bezpodstawnego ready;
- wspólny klasyfikator Luna spełnia bramki korekt, liczb/negacji, zachowania ograniczeń i zamykania wyjaśnionej niepewności również w dodatkowych przypadkach;
- manualna średnia ważona minimum 3,5/5 dla każdej roli; kryteria ekstrakcji, kompletności, korekt, kontekstu i uzasadnienia readiness co najmniej 3 w mających zastosowanie przypadkach;
- facylitator wykorzystuje obroty obejmy, korektę Fuji i maksymalne rozsunięcie, nie uzależnia gotowości wyłącznie od ustalenia ostatecznej przyczyny;
- koszty nowego modelu i dostępna kwota na plan są pokazane wraz z niepewnością, a wybór nie wynika wyłącznie z ceny lub liczby tokenów.

Jeśli kilka wariantów spełni warunki, do end-to-end warto wybrać najlepszy jakościowo i najtańszy spełniający bramki, zamiast zakładać z góry wyższość konkretnej rodziny. B jest sensownym kandydatem odniesienia dla jakości/ceny, C i D badają dalszą redukcję kosztu; **to kolejność hipotez, nie wynik eksperymentu**. Jeśli Luna nie przejdzie bramek pamięci, żaden z B/C/D nie uzyskuje akceptacji w obecnej konfiguracji.

Ograniczenia: jedna rozmowa techniczna, po jednej odpowiedzi na checkpoint, wcześniejsze odpowiedzi Astry w historii, osobne próby ról bez kumulacji ich błędów, historyczny baseline z innego momentu obciążenia API, zależna od kolejności skuteczność cache. Wyniki pozwolą ocenić pojedyncze decyzje na identycznym wejściu; **nie dowiodą jakości całej autonomicznej rozmowy** ani wykonalności kompletnego produktu za 0,50 USD z nieistniejącym jeszcze Action Planem. Nie uruchamiano drugiego etapu.
