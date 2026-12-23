# LPM: UNEXPECTED_PLAN_ASSESSMENT po pierwszej odpowiedzi live

Diagnoza 2026-10-11 dla `lpm_0fe7a5a6-ec3a-4604-89a2-df65536d1e79`, run `8ce38405-5f6d-4f20-8967-1b391cb81819`. Odczyt `data/problem-lpm-timeout-trial.sqlite` przez SQLite readonly z uwzględnieniem WAL. Nie wykonano API ani restartu serwera. Revision pozostała 5, eventów 6. Nie publikujemy sekretów, request body ani pełnych promptów.

**Rzeczywista odpowiedź:** model wybrał `decision.strategy="PROPOSE"`, response `directions`, zero pytań. API odpowiedziało po 8 811 ms, result.error=null. `decision.assessment` nie był null; miał dokładnie następującą wartość:

```json
{
  "route": "simple",
  "sufficient": true,
  "reason": "Sytuacja jest jasno opisana, problem wymaga praktycznych rozwiązań i propozycji działań.",
  "distinctnessReason": "Temat i potrzeba są zdefiniowane jednoznacznie i nie zachodzi duplikacja.",
  "dispositions": [
    {
      "target": {
        "kind": "thread",
        "id": "new_uwiarygodnienie pomiaru siły osiowej na V-Clampie"
      },
      "disposition": "included",
      "reason": "Thread dotyczy aktualnego problemu pomiarowego."
    }
  ],
  "selected": [
    {
      "kind": "planItem",
      "new": "propozycje działań uwiarygodniających pomiar siły osiowej na V-Clampie"
    }
  ],
  "complexity": {
    "simple": true,
    "reason": "Problem wymaga rozwiązań inżynieryjnych dostępnych standardowo."
  }
}
```

Model potraktował assessment jako ogólną ocenę prostoty/gotowości proponowania. To wniosek z wartości pól, nie dowód wewnętrznego rozumowania modelu. W obowiązującym kontrakcie assessment oznacza ocenę gotowości **PLAN/handoff**.

**Przyczyna odrzucenia i luka instrukcji.** [semanticDecision.ts](../src/lib/server/problem-lpm/semanticDecision.ts), `SEMANTIC_DECISION_SCHEMA`: `decision` jest zamkniętym obiektem, wszystkie jego pola są required, więc assessment musi wystąpić dla każdej strategii. Pole jest `nullable($ref assessment)`; strategia stanowi niezależny enum ASK/DEEPEN/PROPOSE/CONFIRM/PLAN. Schemat nie wiąże strategii z wariantem assessment. W szczególności strict schema dopuszcza syntaktycznie PROPOSE z pełnym assessment oraz PLAN z null. Strict JSON Schema nie zastępuje reguł między polami parsera.

`parseSemanticDecision` po kontroli schematu sprawdza: PLAN ma assessment nie-null i response await_user.prepare_plan; poza PLAN assessment jest dokładnie null. Zapisana odpowiedź naruszyła tę regułę i została prawidłowo odrzucona: `UNEXPECTED_PLAN_ASSESSMENT`, `/decision/assessment`, klasa response. Nie był to TIMEOUT, błąd API ani odmowa admission poprawnie skompilowanej grupy. proposed=0, accepted=0: błąd parsera poprzedził utworzenie operacji.

[semanticPrompt.ts](../src/lib/server/problem-lpm/semanticPrompt.ts), historyczny `lpm-semantic-strategy-1`: opisuje pełny assessment przy PLAN i zakazuje PLAN z null, ale **nie wymaga jednoznacznie null poza PLAN**. To luka promptu przy schemacie dopuszczającym szerszy zbiór kombinacji. LLM wypełnił wymagane pole niedozwolonym dla PROPOSE obiektem. Walidator poprawnie zachował znaczenie PLAN; nie ma podstaw do usunięcia tej kontroli ani przełączenia strategii na PLAN.

Run zakończył się `CALL_BUDGET_EXHAUSTED`, klasa budget: po pierwszym odrzuceniu Controller przygotował ścieżkę correction, lecz rezerwacja drugiego API została zablokowana przez `LPM_MAX_CALLS=1`. Szczegółowy pierwszy błąd nie zginął: pozostaje w `attempts[0].semantic.errors`. Nie wykonano drugiego wywołania modelu. Budżet sesji i błąd jej pierwszej odpowiedzi są odrębnymi informacjami.

**Minimalna poprawka.** Nowy prompt `lpm-semantic-strategy-2` explicite wymaga `"assessment": null` dla ASK, DEEPEN, PROPOSE, CONFIRM, również gdy problem wydaje się prosty. Wyjaśnia, że assessment służy wyłącznie gotowości PLAN, a nie uzasadnieniu dowolnej strategii. Dla UNEXPECTED_PLAN_ASSESSMENT nakazuje poprawić to pole w pełnej decyzji, zachowując strategię i treść merytoryczną; nie wybierać PLAN tylko dla legalizacji obiektu. Inne błędy nadal wymagają jawnej korekty.

Parser zachowuje wszystkie reguły; rozszerzony jest jedynie detail błędu:

```text
Only PLAN supplies assessment. For PROPOSE, set /decision/assessment to null and return the complete corrected decision; preserve the selected strategy and substantive content. Do not switch to PLAN to make this object legal.
```

[semanticControllerCorrection.ts](../src/lib/server/problem-lpm/semanticControllerCorrection.ts), `buildSemanticCorrection`, już przenosi code/path/detail i pełną rejectedResponse. Nie wymaga zmiany: nowy komunikat trafia istniejącą ścieżką do następnej próby. Nie dodano automatycznej normalizacji assessment ani żadnego semantycznego filtra.

Strict schema i jego wersja `lpm-semantic-decision-1` pozostają bez zmian. Przenoszenie zależności strategy/assessment do wariantów JSON Schema wymagałoby zmiany wersjonowanego kontraktu; nie jest potrzebne do tej ograniczonej poprawki promptu. Sprzeczna kombinacja nadal może zostać wygenerowana i zostanie odrzucona. Nie twierdzimy, że poprawka eliminuje możliwość błędu LLM.

Nowa treść ma nową wersję promptu. [controllerVersions.ts](../src/lib/server/problem-lpm/controllerVersions.ts) zachowuje dokładny prompt v1 i rejestruje v2 dla nowych runów. Przy odtwarzaniu runów bez metadanych wymagane są identyczne pełne zestawy wersji, także wersja promptu; mieszanka v1/v2 nie jest zgadywana na podstawie wspólnej wersji schematu. Zapisany request tej sesji nadal przechodzi `assertRequestContract` z historycznymi wersjami. Resume starego runu pozostaje przypięte do v1; jego correction otrzyma jednak konkretniejszy komunikat błędu parsera. Nie migrowano ledgeru ani bazy.

**Odtworzenie offline.** Fixture `tests/fixtures/problemLpmLiveAssessment.json` zawiera dokładny zapis response i oryginalne źródło potrzebne do sprawdzenia cytatów, bez promptów, nagłówków, klucza i danych właściciela. SHA-256 tekstu response: `3be0988923bb4ac4a007210fe89e3c6e139910e0d9dc2c872c7c1e1683277799`.

| Przypadek | Wynik |
| --- | --- |
| Dokładna historyczna odpowiedź | UNEXPECTED_PLAN_ASSESSMENT w parserze. |
| Wyłącznie assessment=null, cała pozostała odpowiedź identyczna | Parser PASS, strategia nadal PROPOSE. Compiler wykrywa QUOTE_NOT_FOUND w `/understanding/claims/1/content/evidence/0`. To nie jest commit PASS. |
| Dokładna odpowiedź w prywatnym Gateway/SQLite, maxCalls=1 | Jeden HTTP stub; szczegóły assessment zachowane, run needs_recovery/CALL_BUDGET_EXHAUSTED. |
| Dokładna odpowiedź + jawna correction wyłącznie assessment, maxCalls=2 | Dwa HTTP stuby; pierwszy błąd assessment, drugi błąd cytatu. Zero przyjętych operacji, bez trzeciej generacji. |
| Izolowany, kompletny PROPOSE z candidate, lecz błędnym assessment; correction zmienia tylko assessment na null | Dwie próby; rzeczywisty commit PROPOSE i rezultatu directions przez obecny Compiler/Integrity/Gateway. Treść poza assessment identyczna, bez pytania. |
| Ponowienie tych samych commandId | Odczyt zapisanych runów, bez dodatkowego API lub duplikowania operacji. |

Historyczna odpowiedź zawiera niezależne problemy, których pierwsze odrzucenie nie pokazało. Drugi cytat w claims nie występuje dosłownie w oryginalnym źródle (pierwszy i trzeci występują po jednym razie). `decision.focus` używa `id` z prefiksem `new_` i spacjami dla wątku deklarowanego w tej samej decyzji przez `subject.new`; ten obiekt nie istnieje w LPM, a prefiks nie rozwiązuje referencji. `response.planItems` wskazuje `new`, ale `understanding.planItems=[]`: wskazany planItem nie jest zadeklarowany. Istniejący prompt już opisuje dokładne new/id i tworzenie rzeczywistych kierunków. Nie wdrożono zgadywania ID, poprawiania cytatów ani tworzenia kandydatów za model. Kolejna correction musi naprawić także te pola; samo null nie wystarcza do admission tej odpowiedzi.

**Zmienione pliki i testy.**

- `src/lib/server/problem-lpm/semanticPrompt.ts` — jawne null poza PLAN, prompt v2, zachowany v1.
- `src/lib/server/problem-lpm/semanticDecision.ts` — wyłącznie konkretniejszy detail UNEXPECTED_PLAN_ASSESSMENT; bez zmiany warunków walidacji.
- `src/lib/server/problem-lpm/controllerVersions.ts` — jawny rejestr v1/v2 i jednoznaczne odtwarzanie wersji historycznych.
- `tests/fixtures/problemLpmLiveAssessment.json` — zapis historycznej odpowiedzi i źródła.
- `tests/unit/problemLpmLiveAssessment.test.ts` — dokładny replay oraz granica parser/Compiler po poprawieniu pola.
- `tests/unit/problemLpmSemanticSchema.test.ts` — cztery strategie poza PLAN: required assessment, konkretny błąd non-null, null bez zmiany strategii; dotychczasowe regresje PLAN standard/simple pozostają.
- `tests/unit/problemLpmSemanticControllerVersions.test.ts` — nowy prompt, dokładne historyczne requesty i brak zgadywania mieszanych wersji.
- `tests/integration/problem-lpm/semanticController.test.ts` — assessment-only correction z commitem izolowanej poprawnej propozycji oraz dokładny replay historyczny przy limitach 1/2.
- Ten raport.

PASS: 37 unit (SemanticSchema, SemanticControllerVersions, LiveAssessment) oraz 63 integration (semanticController, controller), łącznie 100 testów. PASS: kompilacja backendu `tsc -p tsconfig.lpm-runner.json`, `npm run check:lpm:ui` i strict TypeScript dla zmienionych testów. Testy używają kontrolowanego HTTP provider i prywatnego SQLite. Nie wykonano płatnego API, przeglądarki ani zapisu do realnej sesji. Nie zmieniono Compilera, Integrity, readiness PLAN, aktywnego wyboru strategii, produkcyjnego UI ani legacy Engine 2. Wynik izolowanego commitu nie jest dowodem poprawy jakości facylitacji modelu.

**Następny test live:** zatrzymać obecny dev:all, uruchomić ponownie ten sam zestaw serwerów i utworzyć nową sesję w osobnej bazie prób, żeby użyć promptu v2. Rekomendowane ustawienia:

```sh
LPM_MODEL=gpt-4.1-mini LPM_ATTEMPT_MS=60000 LPM_CYCLE_MS=85000 LPM_CORRECTION_MS=15000 LPM_MAX_CALLS=2 LPM_MAX_COST_USD=0.10 LPM_DEV_DB=data/problem-lpm-timeout-trial.sqlite npm run dev:all
```

Ta komenda została przygotowana, ale nie uruchomiona. Nie startować równoległego nowego Vite. Konfigurację limitów sprawdzić w bootstrap/DEV UI; w diagnostyce nowego runu wersja promptu powinna być `lpm-semantic-strategy-2`. Wykonać jedną operację „Wyślij i analizuj” dopiero po zgodzie na płatną próbę. Dwa wywołania są maksimum **na sesję**, nie obowiązkiem; druga próba to najwyżej jedna automatyczna correction po błędzie response/integrity, w istniejącym wspólnym budżecie. Po sukcesie pierwszej nie ma drugiej; po TIMEOUT nie ma automatycznej correction. Nie uruchamiać kolejnych prób w pętli. 85 s nie gwarantuje correction przy długim przygotowaniu, wyczerpanym koszcie lub braku czasu; istniejący mechanizm pilnuje pozostałego budżetu.
