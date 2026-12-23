# Engine 2 Light Model A/B — drugi niezależny przebieg LIVE

2026-10-12. Przygotowanie wyłącznie offline. Nie wykonano żadnego requestu sieciowego, płatnego wywołania, retry ani zapisu zgody `approved: true`.

## Zakres i pliki

Nowy scopeHash: `ec9790c554f1f131745cb9c1582e70755905c46adf68db66576b97aedc089294`.

- Preflight: `experiments/engine2-light-model-ab/prepared-second-live/preflight.json`.
- Nowy szablon zgody: `experiments/engine2-light-model-ab/prepared-second-live/approval.NOT-APPROVED.json` — **approved: false**.
- Kontrole offline: `experiments/engine2-light-model-ab/prepared-second-live/offline-checks.json`.
- Docelowy katalog wyników: `/Users/arkadiuszlupierz/dev/makemyideawork/experiments/engine2-light-model-ab/runs/paired-second-live`.
- Przyszła zgoda, której jeszcze nie utworzono: `experiments/engine2-light-model-ab/prepared-second-live/approval.APPROVED.json`.

Katalog docelowy jest przypisany w nowym preflight, ale **nie został fizycznie utworzony**. Istniejący `run()` wymaga nieistniejącego katalogu i tworzy go wyłącznie po sprawdzeniu zgody i klucza. Wcześniejsze `mkdir` uniemożliwiłoby poprawny start. Zachowano tę ochronę zamiast zmieniać mechanizm nadpisywania.

Nie zmieniono kodu. Wykorzystano istniejące `prepareSpec(runDirectory)`, `verifyApproval()`, `freshJson()` i `run({outDirectory,...})`. CLI `preflight` ma na sztywno katalog `prepared`, a CLI `live` ma na sztywno `paired-first-live`; nie obsługują nowej ścieżki. Dlatego poniższe polecenia importują istniejący harness bezpośrednio. Przechodzą przez te same kontrole i transport, nie tworzą alternatywnej implementacji. Zmiana CLI nie jest konieczna; zmieniłaby hashowane źródło i utrudniła replay poprzedniego zakresu.

## Pełny plan 33 wywołań

Preflight `manifest.rows` zawiera dokładną kolejność wszystkich 33 ID, requestHash, bodyHash, rezerwację i katalog każdej próby. Technicznie to 19 różnych wejść (14 głównych + 5 supplements), z których 7 facylitacyjnych jest ocenianych przez trzy modele.

W tabeli L = `gpt-6-luna`, S = `gpt-6.1-sol`, M = `gpt-5.4-mini`. Każda komórka oznacza jedno wywołanie. Pełne ID próby to `checkpointId--model`.

| Tura | Klasyfikator L | Facylitator S | Facylitator M | Facylitator L |
|---|---|---|---|---|
| 1 | 1: `vclamp-classifier-1` | 2: `vclamp-facilitator-1` | 3: `vclamp-facilitator-1` | 4: `vclamp-facilitator-1` |
| 2 | 5: `vclamp-classifier-2` | 6: `vclamp-facilitator-2` | 7: `vclamp-facilitator-2` | 8: `vclamp-facilitator-2` |
| 3 | 9: `vclamp-classifier-3` | 10: `vclamp-facilitator-3` | 11: `vclamp-facilitator-3` | 12: `vclamp-facilitator-3` |
| 4 | 13: `vclamp-classifier-4` | 14: `vclamp-facilitator-4` | 15: `vclamp-facilitator-4` | 16: `vclamp-facilitator-4` |
| 5 | 17: `vclamp-classifier-5` | 18: `vclamp-facilitator-5` | 19: `vclamp-facilitator-5` | 20: `vclamp-facilitator-5` |
| 6 | 21: `vclamp-classifier-6` | 22: `vclamp-facilitator-6` | 23: `vclamp-facilitator-6` | 24: `vclamp-facilitator-6` |
| 7 | 25: `vclamp-classifier-7` | 26: `vclamp-facilitator-7` | 27: `vclamp-facilitator-7` | 28: `vclamp-facilitator-7` |

Następnie pięć klasyfikacji Luny:

| Nr | Checkpoint |
|---|---|
| 29 | `supplement-sensor-7` |
| 30 | `supplement-multi-3` |
| 31 | `supplement-v-clamp-1` |
| 32 | `supplement-budget-4` |
| 33 | `supplement-light-stable-2` |

B = Luna/Sol, C = ta sama Luna/Mini, D = ta sama Luna/Luna. Siedem głównych klasyfikacji jest wspólnych i liczonych tylko raz. Astra: wyłącznie 14 historycznych odpowiedzi, zero nowych wywołań. Po jednej próbie, bez retry i fallbacku; pierwsza awaria transportu zatrzymuje cały nowy przebieg.

Wszystkie prompty, UUID, stany, Structured Outputs, kryteria, stawki i parametry zachowano. Reasoning `medium`, output maksymalnie 6000 tokenów wraz z reasoning, request 64 000 B, response 250 000 B, timeout 180 000 ms. Nie przenosi się wyników kandydatów do kolejnych checkpointów.

## Budżet i wcześniejszy koszt nieznany

| Pozycja | USD |
|---|---:|
| Rezerwy 28 głównych prób | 1,309191875 |
| Rezerwy 5 supplements | 0,026448125 |
| Suma rezerw nowego zakresu | **1,335640000** |
| Wymagany limit nowej, osobnej zgody | **1,34** |
| Zachowana rezerwa starej nierozliczonej próby | **0,005056875** |
| Suma rezerw obu przebiegów | **1,340696875** |
| Nowy limit 1,34 + stara rezerwa | **1,345056875** |

Przy budżetowaniu obu przebiegów w pełnych centach ostatnia kwota zaokrągla się w górę do **1,35 USD**. Nie jest to pole `maxUsd` nowej zgody: kontrakt wymaga w nim dokładnie **1,34 USD**. Nowa autoryzacja powinna jawnie uwzględniać pozostawienie starej rezerwy poza nowym limitem. Nie wolno deklarować, że oba przebiegi mieszczą się łącznie w dawnym limicie 1,34 USD.

Stary koszt rzeczywisty pozostaje **nieznany**, nie zero. Rezerwa jest zachowawczym obciążeniem według istniejącego mechanizmu, nie fakturą. Stary call ma `status: unknown`, `billed: null`; nie zmieniono go ani nie oznaczono jako rozliczony. Nie zwiększono limitu nowego harnessu o stary koszt i nie doliczono go jako nowego usage.

`run()` tworzy `FileSessionStore(out/control)`; `CallLedger` sprawdza budget/idempotencję/unknown w tym konkretnym store. Nie ma globalnego ledgera wszystkich eksperymentów. **Nowy, osobno zatwierdzony przebieg jest technicznie dopuszczalny** bez ingerencji w stary ledger. Stary nadal blokuje kontynuowanie w swoim store. Niezależne zakresy nie zapewniają automatycznej kontroli łącznego budżetu między katalogami — powyższa ekspozycja musi zostać uwzględniona w decyzji kosztowej. To przygotowanie jawnie zamówionego nowego zakresu, nie wznowienie starego call ID.

## Kontrole offline

- **11/11 testów PASS**, 15,181 s; istniejący zestaw bez zmian.
- Odtworzenie zamrożonych źródeł/requestów przez `prepareSpec()` i zgodność całego starego preflightu.
- Porównanie całego nowego manifestu ze starym po normalizacji wyłącznie `runDirectory` i `rows[*].outDirectory`: identyczne. Nowy hash wynika z nowego miejsca wyników, nie z modyfikacji kontraktu.
- Szablon `approved: false` i stara zatwierdzona zgoda odrzucone przez `verifyApproval()` oraz wejście `run()`, zanim mogły utworzyć katalog albo uruchomić transport. Nie utworzono nowej zgody true nawet na potrzeby sprawdzania.
- Na **tymczasowej kopii** starego ledgera próba nowej rezerwacji nadal zwracała `UNSETTLED_PREVIOUS_CALL`. Oryginał tylko odczytano.
- Niezależny tymczasowy ledger dopuszczał pierwszą rezerwację według niezmienionych limitów; nie wywoływano adaptera ani API. Dane tymczasowe usunięto.
- Replay offline kontrolowanego zakresu: **33/33**, complete true.
- Replay historycznego pierwszego LIVE: **1 zapis**, 32 niewykonane próby, 1 unsettled, complete false. Nie interpretowano tego jako sukcesu LIVE.
- Kontrola SHA-256 istniejących plików obejmuje 3797 plików `src/`, `server/`, `tests/`, `experiments/`, `docs/`; stare artefakty i źródła pozostają bez zmian.

Wyników HTTP 401 z Terminala nie powtarzano. Zgodnie z informacją użytkownika potwierdzają możliwość połączenia HTTPS do endpointu z lokalnego Node.js, ale nie dostęp klucza do konkretnych modeli, poprawność płatnego requestu ani przyczynę starej awarii w sandboxie.

## Polecenia macOS — dopiero po osobnej autoryzacji kosztowej

Uruchamiać w zwykłym Terminalu macOS. Poniższe polecenie tworzy zgodę true **dopiero po zatwierdzeniu przez użytkownika nowego zakresu 33 prób, limitu 1,34 USD i osobnego pozostawienia starej rezerwy**. Nie zostało wykonane podczas przygotowania. Zapis `freshJson` jest wyłączny: istniejący plik APPROVED nie zostanie nadpisany.

```sh
cd /Users/arkadiuszlupierz/dev/makemyideawork
node --input-type=module <<'NODE'
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { readJson, freshJson } from './experiments/engine2-light-model-ab/config.mjs';
import { prepareSpec, verifyApproval } from './experiments/engine2-light-model-ab/harness.mjs';
const dir = 'experiments/engine2-light-model-ab/prepared-second-live';
const prepared = await readJson(`${dir}/preflight.json`);
assert.equal(prepared.scopeHash, 'ec9790c554f1f131745cb9c1582e70755905c46adf68db66576b97aedc089294');
const current = await prepareSpec(prepared.manifest.runDirectory);
assert.deepEqual(current, prepared);
const exists = await fs.lstat(current.manifest.runDirectory).then(() => true, e => {
  if (e.code === 'ENOENT') return false;
  throw e;
});
assert.equal(exists, false, 'Katalog LIVE musi jeszcze nie istnieć');
const template = await readJson(`${dir}/approval.NOT-APPROVED.json`);
assert.equal(template.approved, false);
const approval = { ...template, approved: true };
verifyApproval(approval, current);
await freshJson(`${dir}/approval.APPROVED.json`, approval);
console.log('Utworzono odrębną zgodę dla paired-second-live, limit 1.34 USD.');
NODE
```

Następnie jednorazowy LIVE z `.env.local`:

```sh
cd /Users/arkadiuszlupierz/dev/makemyideawork
node --env-file=.env.local --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import { readJson } from './experiments/engine2-light-model-ab/config.mjs';
import { prepareSpec, verifyApproval, run } from './experiments/engine2-light-model-ab/harness.mjs';
const dir = 'experiments/engine2-light-model-ab/prepared-second-live';
const prepared = await readJson(`${dir}/preflight.json`);
assert.equal(prepared.scopeHash, 'ec9790c554f1f131745cb9c1582e70755905c46adf68db66576b97aedc089294');
assert.deepEqual(await prepareSpec(prepared.manifest.runDirectory), prepared);
const approval = await readJson(`${dir}/approval.APPROVED.json`);
verifyApproval(approval, prepared);
const result = await run({ mode: 'live', outDirectory: prepared.manifest.runDirectory,
  approval, apiKey: process.env.OPENAI_API_KEY });
console.log(JSON.stringify(result, null, 2));
if (result.status !== 'completed') process.exitCode = 1;
NODE
```

Nie używać starego `cli.mjs live` ani dopisywać mu `--out`: ta gałąź CLI ignoruje `--out`. Nie wykonywać `mkdir runs/paired-second-live`. Komenda powyżej nie ma retry ani override providera i odmawia użycia istniejącego katalogu; nie należy jej powtarzać po awarii. Stara zgoda nie pasuje do nowego scopeHash.

Po przyszłym wykonaniu można użyć istniejącego CLI do replay bez API:

```sh
node experiments/engine2-light-model-ab/cli.mjs replay --run experiments/engine2-light-model-ab/runs/paired-second-live
```

Przygotowanie zakończono. Nie uruchomiono LIVE, nie utworzono nowego ledgera wyników i nie przyznano zgody na nowy wydatek.
