# Autonomous Natural E2E — przygotowanie, bez zgody LIVE

Osobny nieinteraktywny CLI. Używa niezmienionego `PilotEngine` Natural E2E, `ChatEngine`, admission i transportu Phase 2B oraz adaptera Luna/Mini z A/B. Nie uruchamia serwera. Nie importuje historycznych sesji. Pierwotne Natural E2E `data/live-first/`, `live-second` i wszystkie wcześniejsze zgody pozostają odrębnymi zakresami.

Wymagany Node 20 z `--env-file`. Wszystkie polecenia z katalogu repozytorium.

## Offline

```sh
node --test experiments/engine2-light-autonomous-runner/runner.test.mjs experiments/engine2-light-natural-e2e/*.test.mjs experiments/engine2-light-phase2b/*.test.mjs
```

Kontrolowany przebieg DEMO, bez TTY i API (katalog musi być nowy):

```sh
node experiments/engine2-light-autonomous-runner/cli.mjs auto-test --mode mock --run experiments/engine2-light-autonomous-runner/data/my-new-demo
node experiments/engine2-light-autonomous-runner/cli.mjs replay --run experiments/engine2-light-autonomous-runner/data/my-new-demo
```

Domyślny DEMO używa istniejącego `DemoAdapter`, nie jest symulacją jakości modeli. Regresje korzystają też z kontrolowanych wieloturowych providerów i rzeczywistego admission. Klucz środowiskowy nie włącza LIVE: potrzebne jest jawne `--mode live` i poprawna odrębna zgoda. Nie ma automatycznego approve ani resume.

## Preflight i autoryzacja

```sh
node experiments/engine2-light-autonomous-runner/cli.mjs preflight --run experiments/engine2-light-autonomous-runner/data/auto-second --out experiments/engine2-light-autonomous-runner/prepared/auto-second
node experiments/engine2-light-autonomous-runner/cli.mjs verify --prepared experiments/engine2-light-autonomous-runner/prepared/auto-second
```

Nowe przygotowanie (jawnie wskazane argumentami; domyślne ścieżki CLI nadal należą do poprzedniego zakresu): `prepared/auto-second/`; wyniki: `data/auto-second/`. Preflight zapisuje szablon `approval.NOT-APPROVED.json` z `approved: false`, nigdy APPROVED. Ponowne przygotowanie odmawia nadpisania katalogu. Podczas bieżącego zadania preflight został przygotowany; wystarczy powyższe `verify --prepared .../auto-second`.

Proponowany limit: **1,08 USD**, maksymalnie **12 tur / 24 wywołania**. Role: Luna **0,14 USD**, Mini **0,94 USD**, medium, 6000 output tokens na request. Konserwatywna rezerwa 24 maksymalnych requestów: **1,075008 USD** według zamrożonych stawek istniejącego transportu. Tester nie ma osobnego modelu ani kosztu. Może skończyć dużo wcześniej.

Użytkownik musi jawnie zatwierdzić **scopeHash z nowego preflightu, 24 wywołania, 12 tur, 1,08 USD i katalog auto-second**. Zgody starszych eksperymentów nie pasują. Każda zmiana modeli, limitów, promptów, schematów, źródeł objętych hashem, reguł testera, materiałów lub katalogu wymaga nowego zakresu i autoryzacji.

Po otrzymaniu tej konkretnej zgody Codex może wykonać poniższy zapis. `ZATWIERDZONY_SCOPE_HASH` należy zastąpić dokładnym hashem z zatwierdzenia; nie wyliczać go jako domyślnie zatwierdzonego. To procedura przyszła, nie została wykonana:

```sh
node --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import { readJson, verify, checkApproval, freshJson } from './experiments/engine2-light-autonomous-runner/config.mjs';
const prepared = 'experiments/engine2-light-autonomous-runner/prepared/auto-second';
const spec = await verify(await readJson(`${prepared}/preflight.json`));
assert.equal(spec.scopeHash, 'ZATWIERDZONY_SCOPE_HASH');
const template = await readJson(`${prepared}/approval.NOT-APPROVED.json`);
assert.equal(template.approved, false);
const approval = { ...template, approved: true };
checkApproval(approval, spec);
await freshJson(`${prepared}/approval.APPROVED.json`, approval);
NODE
```

Plik jest zapisywany wyłącznie jako nowy. Runner weryfikuje jego dokładne pola i aktualne źródła przed inicjalizacją, a katalog wyników tworzy wyłącznie. Nie usuwać katalogów, nie przenosić zgody do nowego miejsca jako sposobu wznowienia. Plik zgody jest lokalnym oświadczeniem operatora; kod nie potrafi uwierzytelnić wypowiedzi człowieka z czatu. Obowiązek sprawdzenia jawnej autoryzacji pozostaje po stronie Codexa/operatora. Runner nigdy nie tworzy zatwierdzenia.

## Uruchomienie przez Codexa — dopiero po zgodzie i przy działającej sieci

```sh
node experiments/engine2-light-autonomous-runner/cli.mjs verify --prepared experiments/engine2-light-autonomous-runner/prepared/auto-second --approval experiments/engine2-light-autonomous-runner/prepared/auto-second/approval.APPROVED.json
node --env-file=.env.local experiments/engine2-light-autonomous-runner/cli.mjs auto-test --mode live --prepared experiments/engine2-light-autonomous-runner/prepared/auto-second --approval experiments/engine2-light-autonomous-runner/prepared/auto-second/approval.APPROVED.json
```

Nie wymaga TTY, `readline`, `/send` ani Terminala obsługiwanego przez użytkownika. Codex uruchamia jeden proces narzędziem shell, odbiera postęp procesu i czeka na jego zakończenie. Nie uruchamia drugiego procesu LIVE. Następnie:

```sh
node experiments/engine2-light-autonomous-runner/cli.mjs replay --run experiments/engine2-light-autonomous-runner/data/auto-second
```

Cała decyzja o odpowiedziach testera zachodzi w jednym procesie. Codex nie edytuje odpowiedzi ani reguł w trakcie. SIGINT/SIGTERM zatrzymuje nowe tury; rozpoczęta tura dochodzi do wyniku lub istniejącego timeoutu i zapisuje diagnostykę. Nie jest to natychmiastowe anulowanie już rozpoczętej tury ani gwarancja eksportu po SIGKILL/awarii dysku. Po końcu lub awarii nie ma automatycznej następnej płatnej próby.

## Tester i zakres reprezentatywności

Pierwsza wiadomość jest dosłownie odczytywana z Natural E2E `first-message.txt`. Dalsze odpowiedzi są fragmentami `TESTER-GUIDE.md` z weryfikacją dokładnego, pojedynczego wystąpienia tekstu w źródle. Siedem jawnych grup reguł w `tester.mjs` dotyczy drogi siły, prób Fuji, odczytu papieru, wymiany uszczelki, obrotów obejmy, średnic i rozmieszczenia czujników.

Tester dopasowuje wyłącznie zdania pytające lub jawne „podaj/opisz/wyjaśnij”, nie cały wywód Mini ani ukryte `question.purpose`. Wysyła maksymalnie dwa dopasowane fragmenty na wiadomość. Zapisuje pytanie, regułę, ID faktu, źródło i numer wiersza, fakty odłożone i powtórzone. Brak dopasowania oznacza ograniczenie testera, a nie dowód braku wiedzy człowieka. Wtedy pada „Nie mam dodatkowych danych pozwalających odpowiedzieć na pozostałe pytania”. Nie generuje wymiarów ani wyników pomiarów.

Brak jawnego pytania uruchamia `QUEUED_GUIDE_FACT`: tester podaje jeden nieujawniony wcześniej fragment według zamrożonej kolejności `load-path → fuji-trials → fuji-reading → new-seal → rotation → diameter → placement`. Pomija fakty już ujawnione zarówno z kolejki, jak i w odpowiedziach na pytania. Nie zgaduje intencji Mini. Zapisuje kolejkę przed/po, wybrany fakt, pozycję i źródło. Po jej wyczerpaniu bez nowego pytania kończy przez `TESTER_FACT_QUEUE_EXHAUSTED`.

Pozostałe zatrzymania: aktualne `conversationReady`, dwa kolejne wpisy bez znanej odpowiedzi na jawne pytania, ponowne powtórzenie tego samego pytania po dwóch odpowiedziach na nie, 12 tur, błąd techniczny/admission lub sygnał operatora. Nie wymusza ready ani ujawnienia wszystkich faktów. Reguły są jawnym przybliżeniem zachowania testera; mogą nie rozpoznać parafrazy, złożonego pytania, błędnego założenia lub prośby w innym języku. Kolejka zapewnia kontynuację, ale może samodzielnie dostarczyć modelowi ważny kontekst. Dlatego jej użycie nie dowodzi jakości pytań Mini. To ograniczony adaptacyjny test inżynierski, nie równoważnik spontanicznej rozmowy człowieka.

## Dane, replay, ocena

- Istniejące artefakty Natural E2E: `manifest.json`, `configuration.json`, `sessions/`, `control/`, `wire/`, `turns/`, `summary.json`, `export.json`.
- `auto-manifest.json`: odrębny scopeHash automatycznego runnera, obejmuje też bazowy preflight.
- `initial.json`: początkowa pusta sesja.
- `tester/NNN.json`: decyzja testera i hash zapisanego stanu przed turą; zapis przed submit.
- `stop.json`: przyczyna zakończenia.
- `report.json`, `report.md`: historia, matryca/problemy/readiness, raw/applied/rejected po turze, usage i rezerwy, czasy, korekty, dosłowne powtórzenia oraz puste pola jakościowe. Osobne `facilitatorObservation` opisuje wykrycie pytania, a `testerContinuation` rzeczywistą następną decyzję testera. Liczniki tur bez pytania i kontynuacji z kolejki nie są ocenami jakości.

Replay istniejącego pipeline pozostaje niezmieniony. Nowy replay dodatkowo odtwarza wybory testera i sprawdza zgodność wiadomości, kluczy tur i snapshotów. Runner wykonuje go między turami przed kolejnym wywołaniem oraz na końcu. Niezgodność oznacza STOP. Replay jest tylko do odczytu; zachowuje odrzucone operacje i nierozliczone koszty.

Po LIVE Codex analizuje `report.json` i wszystkie tury oraz zapisuje **osobny `quality-review.md`**, oznaczony jako ocena asystenta. Nie edytuje historycznych raw ani pustych ocen człowieka. Ocena powinna podać pierwszą możliwą turę planowania z argumentami (lub brak podstaw), pominięcia/nieuprawnione fakty, parafrazowane powtórzenia pytań, wpływ ograniczeń testera i rozdzielenie błędów Luny/Mini. Sam `ready` nie dowodzi wystarczalności danych. Sol można rekomendować dopiero na podstawie konkretnych wad facylitacji; runner nigdy nie przełącza modelu sam.

## Sieć

Zgoda kosztowa nie zmienia sandboxa. Bieżący test bez klucza do `https://api.openai.com/v1/models` zakończył się `ENOTFOUND`, bez HTTP. Bieżąca sesja ma ograniczoną sieć i `approval_policy=never`; Codex nie może w niej eskalować uprawnień.

Potrzebny jest dostęp procesu Node do DNS i wyjściowego HTTPS/TCP 443 na `api.openai.com` oraz odczyt klucza z lokalnego `.env.local`. Zapis do katalogu eksperymentu już jest dozwolony. Administrator/użytkownik powinien zapewnić wąski profil sieciowy dla tego procesu/hosta zgodnie z polityką środowiska. Nie używać pełnego dostępu do systemu jako obejścia. Po zmianie środowiska najpierw jedna diagnostyka bez klucza (HTTP 401 potwierdza osiągalność, nie dostęp modelu):

```sh
node --input-type=module -e 'try { const r=await fetch("https://api.openai.com/v1/models",{signal:AbortSignal.timeout(10000)}); console.log({status:r.status}); await r.body?.cancel(); } catch(e) { console.log({error:e.name,code:e.cause?.code}); process.exitCode=1; }'
```

Jeśli nadal brak łączności, nie uruchamiać LIVE, nie rezerwować kosztu i nie wykonywać prób w pętli. Zgłosić blokadę środowiska. Operator może przenieść wykonanie do zatwierdzonego środowiska Codexa z wymaganym dostępem; przy zmianie ścieżki danych/źródeł trzeba przygotować nowy hash i uzyskać nową zgodę. Ręczne uruchomienie przez użytkownika pozostaje opcją, nie założeniem automatycznego workflow.

Diagnoza zatrzymania po 2 turach i poprawka kolejki: [tester-queue-recovery.md](../../docs/engine2-light-tester-queue-recovery.md). Poprzedni `data/auto-first/` oraz jego zgoda pozostają niezmienione. Stary pełny replay wymaga zgodnych źródeł; po zmianie testera strict weryfikacja scopeHash ma odmówić, nie należy jej obchodzić.

Raport pierwotnego przygotowania: [engine2-light-autonomous-runner.md](../../docs/engine2-light-autonomous-runner.md).
