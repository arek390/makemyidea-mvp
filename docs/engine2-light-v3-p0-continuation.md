# Engine 2 Light v3 — P0: swobodna kontynuacja po poradzie i niekrytycznym partial

Data: 2026-10-22. Naprawiono potwierdzoną blokadę backendu kontrolowanego czatu. Wszystkie generacje w walidacji były mockami; zakończony LIVE, ledger i zgody pozostały niezmienione. Weryfikacja rzeczywistego DOM/Safari po poprawce pozostaje niewykonana z powodu `EPERM` przy starcie serwera Playwright.

## Diagnoza i granice dowodów

Przeczytano `browser.mjs`, `pilot.mjs`, `server.mjs`, `public/app.js`, ścieżkę classifier → admission → facilitator → turn w `engine.mjs`, semantykę `partial` w `src/engine2-light/memory.mjs`, oraz rzeczywiste pliki `sessions/`, `turns/`, `browser/` i `browser-finish/` w `experiments/engine2-light-natural-e2e/data/live-perspectives-browser/`.

Rzeczywista pierwsza tura `e9e6bb36-616b-483d-8503-ede6ae34b1c9`:

- classifier=`partial`, facilitator=`completed`, turn=`partial`, turn.error=null.
- Diagnostyka klasyfikatora: 4 nowe rekordy, errors=[], rejected=[]; jeden `unclassified`: „Jak mam uwiarygodnić ten pomiar?” jako prośba o poradę poza matrycą.
- `memory.mjs` nadaje `partial`, jeśli istnieją errors **lub** unclassified. W tym przypadku zadziałało wyłącznie drugie kryterium; nie jest to krytyczny błąd pamięci.
- Zapis diagnostyki po turze, przed zakończeniem przez człowieka: busy=false, pending=[], reliableForE2E=true, reasons=[], ready=false. Oferta perspektywy null; metadane question są obiektem, ale tekst asystenta nie zawiera pytajnika.
- Dwa udane wywołania; koszt 0,0086528 USD. `USER_ENDED` zapisano później, więc nie jest przyczyną pierwotnej trudności z kontynuacją.

**Potwierdzona blokada to kontrakt adaptera backendowego `BrowserPilot.operate()`.** Poprzednio dla każdej wiadomości wykonywał:

```js
const expected = this.scenario.messages[ordinal];
if (typeof body.text !== 'string' || body.text.trim() !== expected.text.trim()) {
  throw fail('SCENARIO_MESSAGE_MISMATCH');
}
```

Po pierwszym opisie backend dopuszczał wyłącznie historyczny tekst „Cała siła jest przenoszona przez powierzchnie trzech czujników, bez innej drogi.”. Podana przez użytkownika swobodna odpowiedź o trwale zamontowanych czujnikach byłaby odrzucona przed zapisem i LLM.

Odtworzenie **przed poprawką**, z kontrolowanym adapterem zwracającym skopiowane pierwsze raw odpowiedzi LIVE i remapującym wyłącznie ID bieżącej wiadomości:

```json
{
  "classifierStatus": "partial",
  "facilitatorStatus": "completed",
  "turnStatus": "partial",
  "busy": false,
  "run": "active",
  "reliability": { "reliableForE2E": true, "reasons": [] },
  "offer": null,
  "ready": false,
  "nextMessage": "SCENARIO_MESSAGE_MISMATCH",
  "calls": 2
}
```

Zapis tej próby: `/tmp/light-p0-before.json`. Jest to dowód odmowy backendu dla swobodnej kontynuacji, nie dowód rzeczywistego atrybutu `disabled` w Safari użytkownika. Nie dostarczono trace/DOM z chwili pierwotnej blokady. Frontend nie zawierał warunku wymagającego pytania, `awaitingQuestion`, `awaitingAnswer`, readiness lub obecności oferty. Pole blokowały posting, busy, niepotwierdzony lokalny request albo nieaktywny cykl życia. Backend `PilotEngine` akceptuje niekrytyczne partial; błędy admission nadal zatrzymują eksperyment.

## Poprawka

- Kontrola dokładnego tekstu pozostała wyłącznie dla opisu otwierającego eksperyment. Od drugiej tury użytkownik wpisuje swobodne wiadomości. Limit dziewięciu wiadomości oraz 12 tur / 24 wywołań / 1,08 USD pozostał.
- Backend zwraca jawne `continuation.canSend`, `reason`, `requiredChoice`. Warunki nie odwołują się do znaku zapytania, question, readiness ani samego statusu partial.
- UI i backend respektują ten sam stan kontynuacji. Prawidłowe blokady to aktywny request, krytyczny błąd, limit, nieuruchomiona/zakończona sesja oraz rzeczywista pierwsza/druga oferta oczekująca na wybór continue/explore wymagany w kontrolowanym eksperymencie. Brak oferty umożliwia tekst. Po wykorzystaniu obu wyborów nowe opcjonalne oferty nie stają się obowiązkową decyzją. Nie zmieniono rozpoznawania, admission ani przełączania perspektyw.
- UI pokazuje powód blokady. Po poprawnym partial wskazuje możliwość kontynuacji. Nie przepisano partial na completed.
- Fixture `partial-advice` jest dostępna wyłącznie w DEMO; launcher odrzuca ją dla LIVE. Nie importuje przyszłych informacji do rozmowy.

Nie zmieniono modeli, reasoning, stawek, limitów, timeoutów, promptów, klasyfikacji, pamięci, readiness ani algorytmu perspektyw. Zgodność tych źródeł sprawdzono hashami z manifestu rzeczywistego LIVE, a konfigurację modeli i limitów porównano dokładnie z jego `configuration.json`.

## Testy i wyniki

| Zestaw | Wynik |
| --- | --- |
| Browser adapter — 10 testów integracyjnych/kontraktowych offline | **10/10 PASS** |
| Istniejące regresje perspektyw | **18/18 PASS** |
| Istniejące regresje pipeline/HTTP/ledgera | **17/17 PASS** |
| Łącznie, jeden przebieg Node po poprawce runtime | **45/45 PASS**, 69639,348039 ms |
| TypeScript testów i konfiguracji Playwright | **PASS**, exit 0 |
| JS syntax i whitespace | **PASS** |
| Playwright discovery | Dwa przypadki w dwóch projektach |
| Playwright E2E | **0/2 wykonanych**, start serwera zakończony `EPERM`; exit 1 |

Regresja P0 przez rzeczywisty lokalny handler HTTP, PilotEngine, admission, pamięć i pliki:

1. Oryginalny opis V-Clamp → skopiowane odpowiedzi z pierwszego LIVE.
2. Potwierdzenie partial/completed/partial, braku pytajnika, obecności question metadata, braku oferty, ready=false i braku krytycznych błędów.
3. Odczyt po odtworzeniu adaptera zachowuje tę samą sesję i canSend=true, bez generacji.
4. Swobodna druga wiadomość: „Nie mogę zamieniać czujników miejscami, ponieważ są trwale zamontowane. Mogę natomiast wykonać dodatkowe pomiary.” → HTTP 202.
5. Cztery wiadomości historii, dwie odpowiedzi asystenta, cztery wywołania mock, nowy tekst w pamięci, pierwotny partial niezmieniony, offline replay complete=true.
6. Oddzielny przypadek potwierdza kontynuowanie również z question=null.

Negatywne przypadki potwierdzają brak nowego wywołania przy requestcie w toku, wymaganej decyzji perspektywy, wyczerpanym koszcie/liczbie wywołań, limicie tur i zakończeniu. Krytyczne błędy runtime/admission nadal kończą sesję. Żadne generacje w tych testach nie używały sieci API; testy konfiguracji LIVE i ledgera odrzucają transport przed stubem.

Przygotowany browser E2E sprawdza faktyczny disabled/enabled textarea i przycisku, następny POST /turns, zapis pamięci, render dwóch odpowiedzi i historię po reload. Oba przypadki mają osobne procesy DEMO i katalogi danych na portach 5191 i 5192. Nie resetują singletonu między testami i nie otwierają LIVE. Ich wykonanie w bieżącym środowisku jest blokowane przed nawigacją, więc nie przedstawiono ich jako PASS.

Wykonane komendy:

```sh
node --test experiments/engine2-light-natural-e2e/browser.test.mjs experiments/engine2-light-phase2b/prototype.test.mjs experiments/engine2-light-phase2b/perspectives.test.mjs
npx tsc --noEmit --target ES2022 --module ESNext --moduleResolution Bundler --strict --skipLibCheck --types node experiments/engine2-light-phase2b/browser/chat.spec.ts experiments/engine2-light-phase2b/playwright.config.ts experiments/engine2-light-natural-e2e/browser/playwright.spec.ts experiments/engine2-light-natural-e2e/browser/partial-advice.spec.ts experiments/engine2-light-natural-e2e/playwright.browser.config.ts
npx playwright test --config experiments/engine2-light-natural-e2e/playwright.browser.config.ts --output /tmp/light-p0-browser-results-final
npx playwright test --config experiments/engine2-light-natural-e2e/playwright.browser.config.ts --list
```

Logi: `/tmp/light-p0-regressions.log`, `/tmp/light-p0-typescript-final.log`, `/tmp/light-p0-playwright-final.log`, `/tmp/light-p0-playwright-discovery.log`. Nie powstał nowy trace ani screenshot: serwer nie otworzył portu. Bieżąca polityka narzędzi nie pozwala na eskalację poza sandbox.

## Zmienione pliki

- `experiments/engine2-light-natural-e2e/browser.mjs`: swobodne odpowiedzi po otwarciu, kontrakt kontynuacji, wyłącznie mockowa fixture.
- `experiments/engine2-light-phase2b/public/app.js`: wykorzystanie kontraktu kontynuacji i komunikaty.
- `experiments/engine2-light-phase2b/server.mjs`: jawne kody prawidłowych blokad.
- `experiments/engine2-light-natural-e2e/browser.test.mjs`: regresje i odczytowa kontrola zakończonego katalogu LIVE.
- `experiments/engine2-light-natural-e2e/fixtures/partial-advice.json`, `partial-advice.mjs`: wycięte odpowiedzi pierwszej tury i adapter mock.
- `experiments/engine2-light-natural-e2e/browser/playwright.spec.ts`, `browser/partial-advice.spec.ts`, `playwright.browser.config.ts`: browser regresja i niezależne serwery DEMO.
- `experiments/engine2-light-natural-e2e/BROWSER.md` oraz niniejszy raport.

## Zakończony LIVE i dalszy krok

Porównanie SHA-256 wszystkich 20 plików istniejącego LIVE i zapisanych zgód przed/po pracy potwierdziło brak zmian. Nie wznowiono sesji, nie zmieniono USER_ENDED, nie resetowano ledgera, nie odnowiono zgody i nie uruchomiono żadnego płatnego wywołania.

**Nowego LIVE jeszcze nie należy rozpoczynać.** Najpierw należy wykonać oba mockowe testy Playwright poza sandboxem. Następny LIVE wymaga osobnego, jawnie przygotowanego zakresu i autoryzacji uwzględniającej swobodne odpowiedzi oraz już poniesiony koszt poprzedniego eksperymentu. Dotychczasowy katalog i zatwierdzony budżet pozostają zachowane; aktualny launcher odrzuca starą zgodę po zmianie hasha kodu.
