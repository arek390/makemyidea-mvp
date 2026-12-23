# Engine 2 Light — izolowany eksperyment pamięci

Ten katalog nie jest importowany przez aplikację. Nie korzysta z jej sesji, baz, portfela, routingu ani providerów. Nie ładuje `.env`. Node >=20, bez dodatkowych zależności. Komendy poniżej wykonuje się z katalogu głównego repozytorium.

## Offline

```sh
node --test experiments/engine2-light-memory/memory.test.mjs
node experiments/engine2-light-memory/cli.mjs offline
node experiments/engine2-light-memory/cli.mjs offline --profile omission
```

Domyślnie: sześć scenariuszy, warianty A/B/C, konteksty `full` i `window4`, jedna replikacja — 492 wywołania lokalnej fixture, zero sieci. ControlledProvider korzysta z ręcznie opracowanych adnotacji; jego trafność nie jest wynikiem jakości modelu. Profil `omission` demonstruje pominięcie starego faktu w czwartej turze, a nie częstość pomijania przez LLM.

Każde uruchomienie tworzy nowy katalog pod `runs/` (ignorowany przez Git). `--out` wymaga nieistniejącego katalogu. Wszystkie wypowiedzi, surowe wyniki, błędy, requesty, stan, rezerwacje i hashe zapisują się lokalnie. Klucz API nie trafia do requestu diagnostycznego. Są to syntetyczne rozmowy, nie dane użytkowników aplikacji.

## Scenariusze, referencje i replay

`scenarios.mjs` jest źródłem ustalonych wypowiedzi oraz ręcznych adnotacji. Czytelne eksporty pełnych wypowiedzi i stanów kontrolnych znajdują się w `references/`. Regenerowanie do nowego katalogu:

```sh
node experiments/engine2-light-memory/cli.mjs export --out /tmp/light-memory-references-new
node experiments/engine2-light-memory/cli.mjs replay --out experiments/engine2-light-memory/runs/NAZWA/sensor-count-B-full-1 --variant B
```

Replay odtwarza zapisane odpowiedzi bez providera i sprawdza hashe stanów. Przerwanego płatnego runu nie wznawia automatycznie. W `review-all-turns.json` każda tura ma osobne, początkowo puste oceny semantyki, pytania i materiału do planu. `review-N.json` wyróżnia punkty kontrolne. Parafraz live nie ocenia się porównaniem tekstów z fixture.

## Preflight i live

```sh
node experiments/engine2-light-memory/cli.mjs preflight
node experiments/engine2-light-memory/cli.mjs preflight --scenarios late-correction --contexts window4
```

Obie komendy są offline. Zapisują kosztorys i `approval.NOT-APPROVED.json` z `approved:false`, `maxUsd:null` oraz hashem zakresu. Nie udzielają zgody na koszt.

**Płatne wykonanie wymaga osobnego zatwierdzenia użytkownika.** Po takim zatwierdzeniu należy przygotować osobny plik zgody z `approved:true`, zatwierdzonym `maxUsd`, liczbą wywołań i niezmienionym `scopeHash`. Dopiero wtedy można użyć poniższego wzorca (nie był wykonany):

```sh
node experiments/engine2-light-memory/cli.mjs live --scenarios late-correction --contexts window4 --approval /sciezka/do/zatwierdzonego-zakresu.json
```

Klucz musi być wcześniej dostępny jako `OPENAI_API_KEY`; narzędzie nie wypisuje jego wartości. Jeden przypięty model `gpt-4.1-mini-2025-04-14`, jedno wywołanie na turę, bez retry, fallbacku, ręcznych zmian wyniku i napraw semantycznych. Zmiana scenariuszy, wariantów, kontekstu, liczby replikacji lub kontraktu unieważnia zgodność zgody z zakresem. Ten plik jest zabezpieczeniem lokalnym, nie systemem autoryzacji użytkowników aplikacji.

Limity: 6000 tokenów wyjściowych, 60 s na próbę, 160 000 bajtów requestu, wspólny limit wywołań i wydatków. Rezerwacja używa konserwatywnego przybliżenia liczby tokenów; rozliczenie używa `usage`, jeśli jest dostępne. Przy braku usage rezerwacja pozostaje zużyta. Brak zgody, klucza lub budżetu nie wywołuje API. Limit lokalny nie zastępuje limitów wydatków konta dostawcy.

Po przygotowaniu zatwierdzonego pilotażu obowiązuje `liveFailurePolicy: stop-entire-suite-on-first-error`, uwzględniona w `scopeHash`. Pierwszy błąd live (także admission, nieznane usage lub brak budżetu) kończy cały przebieg, przed kolejną turą i przed następnym wariantem. CLI zwraca kod 1 i status `stopped`; nieprzetworzone tury są jawnie policzone. Offline nadal może kontynuować celowe próby błędów. Wcześniej wygenerowane pliki preflight wymagają ponownego wygenerowania ze względu na zmianę manifestu. Wynik pierwszej zatwierdzonej próby: [raport pilotażu](../../docs/engine2-light-memory-live-pilot.md).

## Kontrakty i ograniczenia

- `contracts.mjs` / `results/contracts.json`: schematy, wspólne instrukcje, różnice A/B/C.
- `memory.mjs`: niezależne mechanizmy pamięci. A zastępuje snapshot, B wykonuje operacje na ID, C zapisuje propozycje i rozstrzygnięcia w journalu.
- C rozstrzyga cel tylko przez dokładne `column + text + context`. Nie ma fuzzy matching. Niejednoznaczność pozostaje błędem/pending. Sam opis korekty bez jednoznacznego celu nie zmienia matrycy.
- `signals` to pełny snapshot trzech list w każdym wariancie. Ten eksperyment zmienia mechanizm pamięci **matrycy**; mechanizm przechowywania sygnałów jest kontrolowaną wspólną zmienną.
- Wariant C w tej wersji koryguje rekord w dotychczasowej kolumnie. Zmiany kolumn nie są częścią sześciu scenariuszy; przed szerszym porównaniem należy zapewnić równoważne wsparcie takich korekt.
- `sourceTurns` zachowuje numer źródłowej wypowiedzi, a transkrypt jej dokładną treść. Backend sprawdza istnienie numeru, nie prawdziwość deklarowanego wsparcia.

## Zestawienie wyników

Po wykonaniu dwóch profili oraz obu preflightów pod nazwami `preflight-full` i `preflight-pilot`:

```sh
node experiments/engine2-light-memory/summarize.mjs experiments/engine2-light-memory/runs/offline-baseline-v2 experiments/engine2-light-memory/runs/offline-omission-v2
```

Zestawienie używa wyłącznie istniejących plików. Artefakt w `results/offline-summary.json` obejmuje również osiem jawnych prób awarii. Interpretacja, koszt i plan oceny live: [raport](../../docs/engine2-light-memory-experiment.md).
