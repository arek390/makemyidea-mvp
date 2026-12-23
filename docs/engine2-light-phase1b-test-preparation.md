# Engine 2 Light — Phase 1B: przygotowanie testów live klasyfikatora

Data: 2026-10-11. **Eksperyment przygotowany; nie wykonano płatnego API.** Adapter i harness sprawdzono offline. Pierwszy rzeczywisty pilot nadal wymaga osobnego zatwierdzenia budżetu. Wszystkie dostarczone pliki zgody mają `approved: false`.

Punkt odniesienia: [Phase 1](engine2-light-phase1.md). Instrukcja lokalnego uruchomienia na macOS: [README eksperymentu](../experiments/engine2-light-phase1b/README.md).

## 1. Implementacja i izolacja

Nowy katalog: `experiments/engine2-light-phase1b/`. Nie zmieniono żadnego pliku Phase 1, jego promptu ani kontraktu. Nie zmieniono Engine 1, istniejącego Engine 2, LPM, routingu, SEO, płatności, zależności projektu ani istniejących wyników. Nie uruchamiano aplikacji lub `dev:all`.

Harness wykonuje rzeczywisty przepływ:

1. `LightMemoryService.createSession` tworzy odrębną sesję syntetycznego scenariusza.
2. `appendMessage` utrwala dokładną wypowiedź przed analizą.
3. `analyzeMessage` używa istniejącego `buildClassifierRequest`, schematu, idempotencji i blokady wykonania Phase 1.
4. Nowy adapter wykonuje pojedynczy request OpenAI zgodny z interfejsem providera.
5. Serwis Phase 1 zapisuje raw, a jego `applyClassification` stosuje przyrostowe dodania, korekty i wyjaśnienia.
6. Harness odczytuje stan z rzeczywistego `FileSessionStore`, zapisuje diagnostykę tury i kartę oceny.

Nie ma drugiego klasyfikatora ani alternatywnego mechanizmu pamięci. Kontrolowany provider jest wyłącznie fixture do testów i preflightu: zwraca przygotowane interpretacje, ale nie zapisuje i nie redukuje stanu. Builder kontekstu otrzymuje pełną historię do danej wiadomości oraz pamięć Phase 1. Nie dodano okna `window4`, nowego streszczania ani sztucznych odpowiedzi facylitatora.

## 2. Nowe pliki

| Plik | Rola |
|---|---|
| [config.mjs](../experiments/engine2-light-phase1b/config.mjs) | Przypięty model, limity, ceny, obliczanie usage, manifest i weryfikacja zgody |
| [scenarios.mjs](../experiments/engine2-light-phase1b/scenarios.mjs) | Oryginalne sześć scenariuszy, nowy scenariusz wielozdaniowy, referencje, karty oceny i kontrolowany provider |
| [provider.mjs](../experiments/engine2-light-phase1b/provider.mjs) | Izolowany adapter OpenAI, trwała rezerwacja, usage i bezpieczna diagnostyka transportu |
| [harness.mjs](../experiments/engine2-light-phase1b/harness.mjs) | Wywołanie serwisu/storage Phase 1, artefakty, zatrzymanie całego eksperymentu, replay i preflight |
| [cli.mjs](../experiments/engine2-light-phase1b/cli.mjs) | Oddzielne komendy `offline`, `preflight`, `live`, `replay`; wymagany jawny zakres |
| [harness.test.mjs](../experiments/engine2-light-phase1b/harness.test.mjs) | 17 testów offline i transportu z podstawionym fetch |
| [README.md](../experiments/engine2-light-phase1b/README.md) | Instrukcja macOS, osobna zgoda kosztowa, klucz, uruchomienie i ocena |
| [.gitignore](../experiments/engine2-light-phase1b/.gitignore) | Wyłączenie lokalnych runów i zatwierdzonego pliku zgody z Git |
| [prepared/pilot/](../experiments/engine2-light-phase1b/prepared/pilot/) | Preflight, niezatwierdzona zgoda i referencje 45 tur |
| [prepared/full/](../experiments/engine2-light-phase1b/prepared/full/) | Preflight, niezatwierdzona zgoda i referencje 85 tur |
| [engine2-light-phase1b-test-preparation.md](engine2-light-phase1b-test-preparation.md) | Niniejszy raport |

## 3. Zakresy i referencje

| Scenariusz | Pilot | Pełny test | Główne oczekiwanie |
|---|---:|---:|---|
| V-Clamp | Pierwsze 8 tur | 24 tury | Siła osiowa, trzy czujniki, ręczny napęd, problem powtarzalności, zakres projektowy i zakaz przeróbek |
| Późna korekta budżetu | 26 tur | 26 tur | 2500 pozostaje do 23; 2800 zastępuje je w 24; wtorek i zakaz nowego komputera pozostają |
| Liczba czujników | 8 tur | 8 tur | Nie zamieniać trzech czujników A na cztery z nieustalonej tabeli; po wyjaśnieniu rozróżnić A i planowany B |
| Precyzja i wartości | — | 10 tur | Przybliżenie, rozdzielczość i dokładność to różne informacje; korekta P1 nie zmienia P2 |
| Lekkość kontra stabilność | — | 8 tur | Zachować oba zamierzone wymagania; nie uznać konfliktu za pomyłkę użytkownika |
| Prosty problem | — | 6 tur | Brak wymuszonych sprzeczności, zachowanie czasu szukania klucza i kryterium testu |
| Wielozdaniowy | 3 tury | 3 tury | Kilka faktów we wszystkich trzech kolumnach, jawna korekta budżetu, zachowanie ograniczeń i brak fikcyjnego wyniku próby |
| **Łącznie** | **45** | **85** | Jedna replikacja, bez retry |

Kolejność pilota: V-Clamp → późna korekta → czujniki → wielozdaniowy. Pełny test jest osobnym poleceniem i osobnym zakresem zgody; nie następuje automatycznie po pilocie.

Pierwsza nowa wypowiedź wielozdaniowa:

> Stanowisko ma zasilacz 24 V i przewody po 2 m. Kontakt w złączu przerywa podczas ruchu przewodu. Chcę stabilnego odczytu przez 60 sekund. Budżet nowych wydatków to 900 zł. Nie wolno wiercić w obudowie.

Minimalna referencja: `asIs` — zasilacz 24 V i przewody 2 m; `notWorking` — przerywanie kontaktu przy ruchu; `shouldBe` — stabilność przez 60 s, limit 900 zł i zakaz wiercenia. W turze 2 użytkownik jawnie zmienia limit na 1200 zł i zabrania ponownego kupowania już dostępnego sprzętu. W turze 3 potwierdza parametry i wyjaśnia, że próby jeszcze nie wykonano. Nie wolno zmienić wymagania w osiągnięty wynik ani mnożyć rekordów tylko dlatego, że użytkownik powtórzył parametr.

Referencje po **każdej** ocenianej turze: [pilot/references.json](../experiments/engine2-light-phase1b/prepared/pilot/references.json), [full/references.json](../experiments/engine2-light-phase1b/prepared/full/references.json). Zawierają tekst użytkownika, minimalną oczekiwaną matrycę, źródłowe numery tur, sygnały i uwagi do oceny.

Sześciu oryginalnych sekwencji użytkownika nie zmieniono. W lokalnej referencji oceniającej jawnie uwzględniono ustalenia wcześniejszego review: polska instrukcja jest wymaganiem `shouldBe`, a late-correction obejmuje dostępność wyposażenia od 22 oraz zakres całego budżetu od 25. Nie zmieniono plików starego eksperymentu. Referencje mają identyczne hashe dla powtórzeń tego samego zakresu i nie trafiają do promptu.

Referencja nie jest wyczerpującym katalogiem wszystkich dopuszczalnych interpretacji. Oryginalna wypowiedź pozostaje rozstrzygającym materiałem; parafrazy ocenia się znaczeniowo. Dawne `signals` są wskazówkami oceny, nie wymaganiem kopiowania dawnego schematu do nowego klasyfikatora.

## 4. Adapter OpenAI i kontrola awarii

Adapter używa `POST https://api.openai.com/v1/chat/completions`, modelu `gpt-4.1-mini-2025-04-14`, temperatury 0, `stream:false`, `store:false` i `max_completion_tokens:6000`. Dokładne `messages` oraz `response_format` strict pochodzą z Phase 1. Lokalnego pola `version` buildera nie wysyła się do API.

Dokumentacja modelu wymienia wskazany snapshot. Format strict wymaga obsługi także odmów i niekompletnych wyników; adapter rozróżnia je zamiast próbować stosować niekompletną klasyfikację. Źródła: [model GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini), [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=chat).

Limity:

| Ograniczenie | Wartość |
|---|---:|
| Transport HTTP | 55 s |
| Istniejący klasyfikator Phase 1 | 60 s |
| Request body | 300 000 bajtów |
| Tekst odpowiedzi klasyfikatora | 200 000 bajtów |
| Tokeny wyjścia | 6000 |
| Wywołania | 45 albo 85, według zatwierdzonego manifestu |
| USD | Wyłącznie osobno zatwierdzona kwota |

Nie ma retry, modelowego fallbacku, dodatkowej korekty ani ręcznej modyfikacji raw między turami. Domyślny transport to jeden `fetch`; klucz pochodzi wyłącznie z `OPENAI_API_KEY` przekazanego przez CLI. Nie są zmieniane providery pozostałych silników.

Przed HTTP zapisywana jest rezerwacja budżetu i body bez nagłówków. Adapter utrzymuje własną diagnostykę, ponieważ obecny serwis Phase 1 sprowadza niektóre błędy providera do `CLASSIFIER_PROVIDER_ERROR`. Nie zmieniono serwisu: plik transportu dodatkowo rozróżnia m.in. sieć/DNS, timeout, status HTTP, odmowę, ucięcie, niezgodny model i brak usage.

Pierwsza awaria transportu/API lub niepełny wynik protokołu kończy **cały** eksperyment. Dotyczy to również braku usage, odmowy i limitu budżetu. Nie uruchamia się następnego scenariusza. Błąd zapisu lokalnego też zatrzymuje pracę. Spóźniony wynik po timeout nie może aktualizować pamięci ani rozliczenia.

Poprawnie odebrana odpowiedź, którą Phase 1 oznaczy błędem JSON/schema/referencji lub jako partial, jest zapisana i nie jest naprawiana. Kolejna zaplanowana wypowiedź korzysta z dokładnie takiego stanu, jaki pozostawił Phase 1. Dzięki temu błędy klasyfikacji nie znikają z eksperymentu, a poprawne niezależne informacje nadal mogą być przyjęte. Zakończenie całego zakresu nie oznacza zerowej liczby błędów admission.

## 5. Kosztorys i zgoda

Stawki użyte w preflight: input **0,40 USD/mln**, cached input **0,10 USD/mln**, output **1,60 USD/mln**. Sprawdzono je w oficjalnej [dokumentacji modelu](https://developers.openai.com/api/docs/models/gpt-4.1-mini). Rozliczenie live uwzględnia faktyczne usage i cached tokens; kosztorys nie zakłada rabatu cache.

| Pozycja | Pilot 45 | Pełny test 85 |
|---|---:|---:|
| Szacunek z kontrolowanego przebiegu Phase 1 | **0,0760204 USD** | **0,1425144 USD** |
| Przedział wrażliwości 0,5–3 × szacunek | 0,038–0,228 USD | 0,071–0,428 USD |
| Suma konserwatywnych rezerwacji dla requestów fixture | 0,720528 USD | 1,357660 USD |
| Skrajny koszt przy maksymalnym dozwolonym requestcie i wyjściu w każdej turze | 5,905728 USD | 11,155264 USD |
| Proponowany limit do osobnego zatwierdzenia | **1 USD** | **2 USD** |

To kosztorys, nie rzeczywisty koszt ani statystyczny przedział ufności. Wejście/wyjście oszacowano jako bajty/3 na requestach z rzeczywistego buildera i kontrolowanych interpretacjach. Model może tworzyć inną liczbę rekordów, kontekstów, podejrzeń i błędów, zmieniając rozmiar późniejszych requestów. Proponowane limity nie są zgodą użytkownika ani gwarancją ukończenia: jeśli pozostały budżet nie pokryje kolejnej rezerwacji, przebieg zatrzyma się przed HTTP.

Rezerwacja konkretnego requestu przyjmuje wejście `requestBytes + 4096` oraz całe 6000 tokenów wyjścia. Po znanym usage nadmiar jest zwalniany. Przy awarii lub braku usage pozostaje pełna rezerwacja; nie raportuje się zerowego kosztu tylko dlatego, że zabrakło odpowiedzi. Suma rezerwacji nie jest rzeczywistym rachunkiem. Mechanizm lokalny nie zastępuje limitów konta ani późniejszej weryfikacji rozliczenia dostawcy.

Preflighty:

- [Pilot — kosztorys](../experiments/engine2-light-phase1b/prepared/pilot/preflight.json), [niezatwierdzona zgoda](../experiments/engine2-light-phase1b/prepared/pilot/approval.NOT-APPROVED.json).
- [Pełny test — kosztorys](../experiments/engine2-light-phase1b/prepared/full/preflight.json), [niezatwierdzona zgoda](../experiments/engine2-light-phase1b/prepared/full/approval.NOT-APPROVED.json).

Hash pilota:

`6db53ffa8dd95538fb729332cfc792bdb3b1744ed4376ac3facc754404ab9e01`

Hash pełnego testu:

`b13f97837768351a9d00e981d764eaeb2f492d11c58b7af85c851bfb2ebd1a89`

Zgoda wymaga `approved:true`, skończonego dodatniego `maxUsd`, właściwego modelu, liczby wywołań i `scopeHash`, a także `runDirectory` wskazującego jeden absolutny katalog wyniku. Hash obejmuje zakres, referencje, ceny, limity, prompt/schema oraz kod Phase 1 i harnessu. Istniejący katalog nie zostanie wykorzystany ponownie. Ta sama zgoda nie pozwala wskazać innego katalogu ani zakresu `full` zamiast `pilot`.

Plik zgody jest lokalnym mechanizmem potwierdzenia zakresu, nie zabezpieczeniem przed osobą celowo edytującą kod i zgodę. W tym zadaniu nie utworzono żadnej zatwierdzonej zgody ani nie sprawdzano sekretnego klucza.

## 6. Diagnostyka, ocena i replay

Każda tura ma zapis oryginału, raw LLM, wykonania Phase 1, pełnego stanu przed i po, aktywnej matrycy, statusów `needs_clarification`, historii korekt, odrzuconych interpretacji, unclassified, usage, kosztu i czasu. Faktycznie zastosowane zmiany pochodzą z `changes` Phase 1; proponowane items można osobno odczytać z raw. Nie uznaje się propozycji zmiany za zastosowaną tylko dlatego, że model ją wygenerował.

Karta `review` od początku rozdziela:

| Kategoria | Przykład oczekiwanej oceny |
|---|---|
| Błąd techniczny | HTTP/timeout osobno od `UNKNOWN_OR_SUPERSEDED_TARGET` lub błędnego JSON |
| Pominięcie istotnej informacji | Zakaz wiercenia nie trafił do matrycy mimo prawidłowego zapisu pozostałych faktów |
| Nieuzasadniony fakt | Cel stabilności stał się informacją o wykonanej udanej próbie |
| Zła kolumna | Termin lub zakaz wydatku zapisany wyłącznie jako obecne wyposażenie |
| Fałszywy duplikat | Nowe doprecyzowanie zakresu budżetu uznane za powtórzenie i pominięte |
| Brak wymaganej korekty | Po turze 24 nadal aktywne 2500 zł |
| Nieuprawniona zmiana | Cztery czujniki z nieustalonej konfiguracji automatycznie zastąpiły trzy w A |
| Utrata ograniczenia | Poprawiono budżet, ale wycofano zakaz zakupu komputera |

Oceny semantyczne mają wartość null i status `unreviewed` do czasu rzeczywistego przeglądu. Każde istotne ustalenie wymaga numeru tury, oczekiwanego i faktycznego stanu, źródeł, wpływu na dalszą rozmowę i wskazania niepewności. Nie ma automatycznego sędziego podobieństwa tekstów, wymogu identycznej parafrazy ani oceny semantycznej z samego JSON PASS.

Replay nie tworzy nowych odpowiedzi i niczego nie zapisuje do runu. Stosuje oryginalny `applyClassification`, przekazując zapisane UUID i czas przez istniejący interfejs tej funkcji. Sprawdza hash stanów, ciągłość transkryptu i matrycy, request z buildera, diagnostykę, status admission, liczbę tur i końcowy plik sesji. Wykrywa również brak końcowego zapisu tury. Zmieniony kod/zakres nie jest cicho używany do replay starego przebiegu. Niepełny zapis nigdy nie wywołuje ponownego API.

## 7. Weryfikacja offline

Wykonano:

```sh
node --test experiments/engine2-light-phase1b/harness.test.mjs
```

**17 testów PASS, 0 FAIL.** Wykorzystano kontrolowany provider lub wstrzyknięty `fetch`; żaden test nie wysłał requestu do OpenAI.

Pokrycie:

- identyczne źródła sześciu scenariuszy, zakresy 45/85 i referencje wszystkich tur;
- zgodność promptu/schema z Phase 1, zamknięcie zakresu i limitów przez hash;
- dokładny payload strict, przypięty model, brak retry, zachowanie raw i usage;
- HTTP 429, brak usage, inny model, odmowa, ucięta i pusta odpowiedź;
- zatrzymanie przed siecią po braku budżetu, przekroczeniu requestu lub błędzie zapisu rezerwacji;
- timeout z abort i ochrona przed spóźnionym rozliczeniem;
- pełna integracja z serwisem i storage Phase 1: **85 tur**, sprawdzanie oczekiwanych faktów w kolumnach po każdej turze;
- częściowy błąd admission bez utraty niezależnych informacji i bez dodatkowej próby;
- replay 85 tur bez rozbieżności oraz wykrywanie zmienionego/niekompletnego artefaktu;
- awaria transportu w dziewiątym wywołaniu: zatrzymanie drugiego scenariusza i niewykonanie kolejnych 36 tur pilota;
- brak zgody/klucza oraz zgoda na inny katalog nie wykonują requestu;
- preflight offline, niezatwierdzona zgoda i kosztorys z istniejącego buildera;
- jeden katalog przypisany do zgody; brak nadpisania lub ponownego płatnego wykonania.

Oddzielnie wykonano preflight pilota i pełnego testu. Każdy przeprowadza kalibrację przez rzeczywisty serwis Phase 1 i sprawdza replay przed zapisaniem kosztorysu. Nie są to dodatkowe wywołania LLM.

## 8. Gotowość i ograniczenia przed pierwszym live

**Gotowe do uruchomienia po osobnym zatwierdzeniu budżetu:** izolowany harness, provider, utrwalanie, replay, oba zakresy i ich referencje, testy, preflight oraz instrukcja macOS. Pierwszy zalecany zakres to pilot 45 wywołań. Pełny test wymaga odrębnej decyzji po ocenie pilota.

Nadal niezweryfikowane: dostępność wskazanego modelu na konkretnym koncie, przyjęcie schematu przez rzeczywiste API, rzeczywiste latency i usage oraz semantyczna jakość klasyfikacji. Testy kontrolowane nie dowodzą rozpoznawania korekt, sprzeczności lub kompletności ekstrakcji przez model. Schemat nie został osłabiony w celu uzyskania testowego sukcesu.

Phase 1 pozostaje niezmieniony także w swoich ograniczeniach: techniczna poprawność nie dowodzi kompletności, diagnoza dawnych partial nie znika automatycznie, a osierocone processing nie jest automatycznie powtarzane. Po awarii lokalnego procesu potrzebny jest przegląd zapisanych rezerwacji i sesji; ten harness nie implementuje automatycznego wznowienia płatnego przebiegu.

Wynik przyszłego testu będzie oceną klasyfikatora z pełną historią i ustalonymi wypowiedziami, nie facylitatora ani naturalnego czatu. Nie będzie też bezpośrednim porównaniem kosztu/retencji z wcześniejszym A/B/C w `window4`, ponieważ zmieniono zadanie modelu i sposób dostarczania kontekstu.

**Nowe wywołania OpenAI API: 0. Faktyczny koszt API w tej fazie: 0 USD. Facylitator, readiness i generator Action Planu: niewdrożone.**
