# Natural E2E Pilot — Luna + Mini

Przeglądarkowy **Human Chat** i **Fixed Replay** mają odrębne adaptery i wspólny `ChatEngine` Phase 2B. Domyślne `node experiments/engine2-light-natural-e2e/browser.mjs demo` uruchamia Human Chat. Odtwarzanie wymaga `--fixed-replay`. Szczegóły i granice walidacji: [BROWSER.md](BROWSER.md). CLI poniżej pozostaje kontrolowanym pilotem eksperymentalnym; jego `reliability` nadal może zatrzymywać eksperyment.

Izolowany interaktywny CLI dla jednej naturalnej rozmowy. **Przygotowanie offline; brak zgody LIVE.** Klasyfikator `gpt-6-luna`, facylitator `gpt-5.4-mini`, medium, ten sam prompt i admission co Phase 2B. Bez Sol, eskalacji, retry i Action Planu.

Wymagany Node 20 obsługujący `--env-file`. Pracuj z katalogu repozytorium w zwykłym Terminalu macOS; nie uruchamiaj `dev:all` ani serwerów innych eksperymentów.

Poprzedni `data/live-first/` i `prepared/` pozostają zachowane. Bieżące komendy dotyczą nowego zakresu po poprawce Ctrl+C; starej zgody nie używamy. Diagnoza: [raport CLI](../../docs/engine2-light-natural-e2e-cli-recovery.md).

## Offline

```sh
cd /Users/arkadiuszlupierz/dev/makemyideawork
node --test experiments/engine2-light-natural-e2e/*.test.mjs
node experiments/engine2-light-natural-e2e/cli.mjs demo
```

DEMO używa istniejącego kontrolowanego `DemoAdapter`, nigdy API, nawet z kluczem w środowisku. Każdy DEMO ma osobny katalog tymczasowy wypisany w Terminalu. Jego odpowiedzi nie świadczą o jakości modeli. Zapisany przebieg kontrolowany znajduje się w `data/offline-cli-recovery/`:

```sh
node experiments/engine2-light-natural-e2e/cli.mjs replay --run experiments/engine2-light-natural-e2e/data/offline-cli-recovery
```

`cli.mjs preflight` już wykonano; ponowne polecenie odmówi nadpisania `prepared-second/`. Nowy preflight obejmuje źródła, modele, stawki, prompty, schema, limity, ścieżkę oraz materiały testera. Ich zmiana unieważnia zgodę. Nie edytuj zapisanej zgody ani preflightu.

## Zgoda — dopiero po odrębnej autoryzacji

Propozycja: jedna sesja, zwykle 7–10 tur, maksimum **12 tur / 24 wywołania**, limit wspólny **1,08 USD**, klasyfikator **0,14 USD**, facylitator **0,94 USD**. Rezerwa wszystkich maksymalnych requestów/output: **1,075008 USD**. Zgoda A/B nie obowiązuje.

ScopeHash: `8fabfa8fab9d5a433f5525a86de855a8a95b99124029c98771650f047e38dfbf`.

Po osobnym zatwierdzeniu przez użytkownika dokładnie tego zakresu i kosztu (nie wykonano podczas przygotowania):

```sh
cd /Users/arkadiuszlupierz/dev/makemyideawork
node --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import { ROOT, preflight, readJson, freshJson, checkApproval } from './experiments/engine2-light-natural-e2e/config.mjs';
const spec = await preflight();
assert.equal(spec.scopeHash, '8fabfa8fab9d5a433f5525a86de855a8a95b99124029c98771650f047e38dfbf');
assert.deepEqual(spec, await readJson(`${ROOT}/prepared-second/preflight.json`));
const template = await readJson(`${ROOT}/prepared-second/approval.NOT-APPROVED.json`);
assert.equal(template.approved, false);
const approval = { ...template, approved: true };
checkApproval(approval, spec);
await freshJson(`${ROOT}/prepared-second/approval.APPROVED.json`, approval);
console.log('Zapisano odrębną zgodę Natural E2E.');
NODE
```

Zapis jest wyłączny i nie nadpisuje istniejącego APPROVED. Następnie, w **zwykłym Terminalu macOS**, jednorazowo:

```sh
cd /Users/arkadiuszlupierz/dev/makemyideawork
node --env-file=.env.local experiments/engine2-light-natural-e2e/cli.mjs live --approval experiments/engine2-light-natural-e2e/prepared-second/approval.APPROVED.json
```

Klucz pochodzi wyłącznie z `OPENAI_API_KEY`; nie używaj `source .env.local`. Start nie wywołuje modelu. Płatny pipeline rozpoczyna dopiero `/send`. Dane LIVE: `experiments/engine2-light-natural-e2e/data/live-second/`. Katalog musi nie istnieć: CLI tworzy go po sprawdzeniu zgody i klucza. Nie kasuj ani nie zmieniaj nazwy danych, aby obejść odmowę ponownego użycia. Nie ma automatycznego płatnego resume.

## Rozmowa

Po starcie oczekuj komunikatu „Oczekuję na wiadomość użytkownika.” i promptu `Ty> `. To wejście aplikacji, nie zsh. LIVE wymaga interaktywnego stdin TTY; nie przekierowuj pliku ani heredoc do komendy LIVE. `/end`, EOF i Ctrl+C wypisują przyczynę zakończenia i zapisują eksport; terminalowy Ctrl+C i sygnał procesu SIGINT są obsługiwane.

1. Przeczytaj [przewodnik testera](TESTER-GUIDE.md). Modele go nie otrzymują.
2. Wklej dokładny pierwszy opis z [first-message.txt](first-message.txt). Możesz wpisać wiele linii.
3. Wpisz `/send` w osobnej linii. Poczekaj na klasyfikację, facylitację i wydruk diagnostyki.
4. Odpowiadaj na faktyczne pytanie Mini. Nie ujawniaj przyszłych faktów automatycznie i nie kopiuj odpowiedzi Astry.
5. `/status` pokazuje zapisany stan; `/cancel` usuwa tylko niewysłany bufor. `/end` lub Ctrl+C kończy sesję. Po Ctrl+C w toku wywołania CLI czeka na jego zakończenie albo istniejący timeout, bez retry, następnie zapisuje eksport.

Możesz zakończyć przed limitem, gdy masz informacje do konkretnych działań. `ready` nie wymaga znanej ostatecznej przyczyny; nie zmieniono istniejącego promptu ani reguły gotowości. CLI nie kończy automatycznie po ready i nie generuje planu. Limit tur jest granicą kosztową, nie warunkiem ready.

Każda tura pokazuje oryginalne reply, matrycę, pending, problemy, readiness, koszty ról, błędy oraz applied/rejected. Gdy walidator odrzuci zmianę pamięci lub problemu, dalsze nowe tury zostają zablokowane, sesja jest oznaczona jako niewiarygodna do oceny E2E. Sam tekst odpowiedzi nie dowodzi zapisu aktualizacji. Błąd klasyfikatora zatrzymuje pipeline przed Mini. `unclassified` bez błędów, np. prośba o podsumowanie, nie zatrzymuje sesji. Nie zgadujemy UUID, nie dopasowujemy semantycznie źródeł i nie wykonujemy dodatkowej korekty API.

## Artefakty i replay

- `manifest.json`, `configuration.json`, `approval.json` (tylko LIVE).
- `sessions/`: rzeczywista historia i pamięć jednej sesji; `control/`: trwały ledger kosztów.
- `wire/<callId>.json`: oryginalny bezpieczny payload API z modelem i usage. Dla Mini ledger korzysta z istniejącej normalizacji aliasu/cache; oryginał zachowany w wire.
- `turns/<turnId>/before.json`: po zapisie bieżącego user, przed klasyfikacją; `classified.json`: po admission klasyfikacji; `after.json`: po facylitacji lub zatrzymaniu; `diagnostics.json`: requesty/raw/operacje/usage/timingi. Poprzedni `after` opisuje stan przed kolejną wiadomością.
- `summary.json`, `export.json`: przy normalnym zakończeniu, także przez Ctrl+C. Awaria procesu może pozostawić brak podsumowania; stan i ledger zapisane wcześniej pozostają źródłem prawdy.
- `summary.json` zawiera gotowość po każdej turze, uzasadnienia w problemach, korekty, odrzucenia, średni/maksymalny czas oczekiwania oraz **puste pola oceny człowieka** dotyczące powtórzeń pytań, wystarczających danych do planu, zmiany perspektywy i wartości rozmowy.

```sh
node experiments/engine2-light-natural-e2e/cli.mjs replay --run experiments/engine2-light-natural-e2e/data/live-second
```

Replay niczego nie zapisuje i nie wykonuje API. Porównuje stan/admission oraz ciągłość między turami; dla nowych technicznych ID i timestampów problemów używa istniejącego porównania A/B. Błędy i niepełne tury pozostają widoczne. Nie jest to ocena jakości facylitacji. Oceny człowieka uzupełniaj w kopii eksportu, nie w historycznych raw.

Pełny raport przygotowania: [docs/engine2-light-natural-e2e-preparation.md](../../docs/engine2-light-natural-e2e-preparation.md).


## Perspektywy — wersja v3 (jawne włączenie)

Wspólny pipeline obsługuje semantyczne perspektywy w istniejącym wywołaniu facylitatora. Nowa wersja jest izolowana od historycznych sesji v2. Szczegóły: [audyt i wdrożenie](../../docs/engine2-light-perspectives-readiness.md).

- Lokalny czat DEMO: `LIGHT_FACILITATOR_CONTRACT=v3 LIGHT_DATA_NAME=demo-perspectives node experiments/engine2-light-phase2b/server.mjs --mock` (port 5189).
- Natural E2E DEMO: `node experiments/engine2-light-natural-e2e/cli.mjs demo --perspectives`.
- Po propozycji wybierz przycisk w czacie albo `/continue` / `/explore` w CLI. Kliknięcie wywołuje tylko facylitatora; nie dodaje faktów i nie uruchamia klasyfikatora. Zajmuje jedną turę technicznego limitu eksperymentu, ale nie zwiększa licznika odpowiedzi w perspektywie.
- Brak flagi zachowuje v2. Nie przełączaj kontraktu w istniejącym katalogu danych; kontrola konfiguracji odrzuci zmianę.
- Preflight nowego zakresu Natural E2E, bez API: `node experiments/engine2-light-natural-e2e/cli.mjs preflight --perspectives`. Wynik: `prepared-perspectives/`, `approved:false`, docelowo `data/live-perspectives/`. Odmowa nadpisania przygotowanych plików jest celowa.
- Modele, reasoning i limity pozostają takie jak wcześniej w danym launcherze. Nowy kontrakt unieważnia dawne zgody kosztowe. Powyższe komendy nie autoryzują LIVE.

Testy: `node --test experiments/engine2-light-phase2b/*.test.mjs experiments/engine2-light-natural-e2e/*.test.mjs experiments/engine2-light-autonomous-runner/*.test.mjs`. Testy przeglądarkowe: `npx playwright test --config experiments/engine2-light-phase2b/playwright.config.ts` (tymczasowy Node DEMO, bez API i Vite).
