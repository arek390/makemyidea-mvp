# Engine 2 Light — auto-second: blokada przed LIVE

2026-10-13. Status: **BLOCKED_BEFORE_LIVE**. Nie rozpoczęto eksperymentu i nie wykonano żadnego wywołania modelu. Nie wykonano retry ani zmian kodu, modeli lub promptów.

## Autoryzacja i preflight

Użytkownik jawnie zatwierdził jeden przebieg: maksymalnie 12 tur / 24 wywołania, 1,08 USD, scopeHash:

7fe7517a89adc571705e0e6b8154e7f58f0e1f5db46256cfc8273c8ecf2842a8

Bieżący preflight i źródła są zgodne z tym hashem. Modele pozostają gpt-6-luna i gpt-5.4-mini, medium. Limity ról pozostają 0,14 USD i 0,94 USD; limit sesji oraz całości 1,08 USD. Konserwatywna rezerwa maksymalnego zakresu wynosi 1,075008 USD — nie jest to poniesiony koszt ani zapisana rezerwacja.

Zgodnie z autoryzacją utworzono wyłącznym zapisem:

- experiments/engine2-light-autonomous-runner/prepared/auto-second/approval.APPROVED.json

Plik ma approved: true i dotyczy wyłącznie zatwierdzonego scopeHash oraz katalogu auto-second. Szablon NOT-APPROVED, poprzednie zgody i wyniki pozostają niezmienione. Klucz OPENAI_API_KEY jest dostępny przez .env.local; jego wartości nie wypisano ani nie zapisano.

## Blokada środowiska

Jeden diagnostyczny GET bez klucza do https://api.openai.com/v1/models, wykonany przez lokalny Node, zakończył się:

- error: TypeError
- cause.code: ENOTFOUND
- brak odpowiedzi HTTP; bez Authorization i bez żądania generowania.

To nieudane rozwiązywanie nazwy hosta. Sam kod nie dowodzi, czy przyczyną jest konkretny filtr sandboxa, resolver DNS czy inne ograniczenie sieci. W bieżącej sesji sieć jest ograniczona, a polityka approval_policy=never zabrania eskalacji narzędziowej. Zgoda kosztowa nie przyznaje dostępu sieciowego.

Nie uruchomiono komendy auto-test --mode live przy potwierdzonej niedostępności połączenia. Chroni to jedyny autoryzowany przebieg przed niepotrzebnym rozpoczęciem i nierozliczoną próbą transportu. Nie tworzono katalogu data/auto-second, sesji ani ledgera.

## Wyniki wymagane w raporcie

| Pozycja | Stan |
|---|---|
| Status | BLOCKED_BEFORE_LIVE — eksperyment nie został uruchomiony |
| Tury | 0 / maks. 12 |
| Wywołania modeli | 0 / maks. 24 |
| Tokeny modeli | 0 — brak requestu generowania i usage |
| Koszt modeli | 0 USD |
| Rezerwacje kosztów | 0; brak ledgera nowego przebiegu |
| Latencja modeli | Nie dotyczy — brak wywołań |
| Pytania wykryte w reply Mini | 0 — brak odpowiedzi Mini, nie wynik oceny modelu |
| Kontynuacje QUEUED_GUIDE_FACT | 0 — tester nie uruchomił rozmowy |
| Sprzeczności i potwierdzone kierunki | Brak danych do oceny |
| Gotowość do Action Planu | Nie oceniono; nie powstała sesja |
| Postęp dzięki Mini / dzięki testerowi | Nie oceniono; brak rozmowy |
| Replay nowego przebiegu | Nie dotyczy — brak sesji i wyników do odtworzenia |
| Błędy admission | Admission nie uruchomiono |
| Błąd diagnostycznego połączenia | ENOTFOUND przed HTTP |

Nie oznaczono replay jako PASS ani eksperymentu jako nieudanego jakościowo. Nie użyto wyników auto-first lub mocków w miejsce nowych pomiarów LIVE.

## Rekomendacja następnego kroku

Zapewnić procesowi Node w środowisku Codexa rozwiązywanie DNS i wyjściowy HTTPS/TCP 443 do api.openai.com, zgodnie z zarządzaną polityką uprawnień. Pełny dostęp do systemu nie jest potrzebny. W tej sesji nie można eskalować tych uprawnień.

Po zapewnieniu łączności i ponownej weryfikacji niezmienionego scopeHash wykonać nadal nieuruchomiony, zatwierdzony pojedynczy przebieg. Autoryzacja kosztowa dla tego dokładnego zakresu pozostaje ważna; nie jest potrzebna ponowna zgoda tylko z powodu tej diagnostyki. Nie zmieniać katalogu, kodu, modeli ani limitów. Jeśli zakres się zmieni, wymagana jest nowa autoryzacja.

Komenda przewidziana do przyszłego wykonania, **nieuruchomiona**:

~~~sh
node --env-file=.env.local experiments/engine2-light-autonomous-runner/cli.mjs auto-test --mode live --prepared experiments/engine2-light-autonomous-runner/prepared/auto-second --approval experiments/engine2-light-autonomous-runner/prepared/auto-second/approval.APPROVED.json
~~~

Po rzeczywistym zakończeniu trzeba wykonać replay i ocenę wszystkich tur. Na tym etapie brak podstaw do rekomendacji zmiany Mini/Luny, użycia Sol lub oceny skuteczności kolejki.
