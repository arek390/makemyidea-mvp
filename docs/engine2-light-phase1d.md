# Engine 2 Light — Phase 1D: recovery i kompletność ekstrakcji

## Zakres i wynik

Wdrożono ograniczoną zmianę buildera kontekstu i instrukcji klasyfikatora na podstawie [oceny Phase 1C](engine2-light-phase1c-live-evaluation.md). Model otrzymuje skrót wcześniejszych odrzuceń admission wraz z aktualnym statusem dokładnie wskazanego rekordu. Instrukcja daje pierwszeństwo nowym informacjom oraz rozróżnia naprawę oryginalnego aktywnego budżetu od samego potwierdzenia pending.

Kontrakt odpowiedzi pozostaje `engine2-light-classifier-2`; instrukcje mają wersję `engine2-light-classifier-prompt-3`. Nie dodano statusów, operacji, etapów analizy, retry, dodatkowego modelu ani semantycznego dopasowania ID. `memory.mjs`, `service.mjs` i `store.mjs` nie zostały zmienione. Phase 2 nie została rozpoczęta. Wywołania płatnego API: **0**.

## Przyczyna i granica poprawki

W smoke trzy operacje withdraw wskazywały ten sam needs_clarification, mimo że withdraw wymaga active. W multi-statement model złożył nieistniejący UUID, a następnie poprawił utworzone pending zamiast oryginalnego active 900 zł. Odmowy admission były prawidłowe. Model widział bieżące rekordy, ale nie otrzymywał informacji o poprzednich odrzuceniach.

Zmiana uzupełnia tę lukę; nie wybiera operacji za model. Nadal możliwa jest technicznie poprawna, lecz semantycznie błędna odpowiedź. Dotyczy to także pominięcia nowego faktu oraz pozostawienia dwóch budżetów. Backend nie otrzymał prawa do automatycznego usuwania, scalania lub zastępowania podobnych informacji.

## Zmienione pliki

| Plik | Zmiana |
|---|---|
| [`src/engine2-light/classifier.mjs`](../src/engine2-light/classifier.mjs) | `buildAdmissionRecovery` — projekcja istniejących odrzuceń; dołączenie do `buildClassifierRequest` |
| [`src/engine2-light/contract.mjs`](../src/engine2-light/contract.mjs) | Prompt v3: pierwszeństwo ekstrakcji, zasady recovery i dokładnego kopiowania ID; schemat odpowiedzi bez zmian |
| [`tests/engine2-light/phase1c.test.mjs`](../tests/engine2-light/phase1c.test.mjs) | Aktualizacja oczekiwanej wersji promptu; wszystkie dotychczasowe testy zachowane |
| [`tests/engine2-light/phase1d.test.mjs`](../tests/engine2-light/phase1d.test.mjs) | 12 nowych regresji offline |
| [`tests/engine2-light/fixtures/phase1c-recovery.json`](../tests/engine2-light/fixtures/phase1c-recovery.json) | Przenośna kopia historycznych danych regresji sensor/6–8 i multi/2–3, z niezmienionymi raw oraz SHA-256 |
| Ten raport | Zakres, weryfikacja i ograniczenia |

Fixture zachowuje oryginalne wiadomości, rekordy, zmiany, diagnostykę, raw oraz wygenerowane ID potrzebne do odtworzenia. Pomija wcześniejsze requesty i transport, aby nie kopiować całych sesji. Nie edytuje źródłowego runu. Testy nie zależą od obecności ignorowanego przez Git katalogu `runs/`.

## Kontekst recovery

`admissionRecovery` jest opcjonalnym polem kontekstu obok `messages`, `records` i `tensions`. Przy braku odrzuceń pole nie jest wysyłane. Nie dopisuje wiadomości do historii czatu.

Przykład dla sensor/7, po nieudanej turze 6:

```json
{
  "admissionRecovery": {
    "source": "backend_admission",
    "operations": [{
      "code": "TARGET_NOT_ACTIVE",
      "operation": "withdraw",
      "targetId": "a3055798-e367-42de-a15a-745685c48443",
      "targetStatus": "needs_clarification",
      "applied": false,
      "sourceMessageId": "f1dd7d16-cd7b-4898-b78b-e9e5e483de5d",
      "path": "/items/0",
      "occurrences": 1
    }],
    "omittedCount": 0
  }
}
```

Zasady projekcji:

- Źródłem są wyłącznie `diagnostics.rejected` i odpowiadające im `errors` wcześniejszych tur. Dopasowanie ścieżek obejmuje również błędy pól operacji, np. `/items/0/reason`.
- `targetStatus` jest odczytywany z bieżącego rekordu o dokładnym ID: `active`, `needs_clarification`, `superseded`, `missing` albo `not_specified` przy braku tekstowego ID. Brak rekordu różni się od superseded.
- `applied: false` dotyczy odrzuconej operacji na wskazanym celu. Nie oznacza braku wszystkich zmian w turze: nieudane correct może utworzyć pending, a niezależne add może zostać przyjęte.
- Identyczne technicznie próby są grupowane według kodu, typu, targetId, outcome i proponowanej treści/kategorii/kontekstu. Różnica samego reason nie mnoży wpisów. Zachowane są ostatnia wiadomość, ścieżka i liczba wystąpień.
- Wysyłanych jest najwyżej **8 ostatnich różnych odrzuceń**, plus `omittedCount`. To limit widoczności, nie oznaczenie wcześniejszych błędów jako naprawionych. Pełna historia pozostaje w sesji. Bez oceny semantycznej backend nie ustala, które odrzucenie jest merytorycznie najważniejsze.
- Nie ma wygaśnięcia po jednej turze ani po odpowiedzi bez błędów. Nieudany withdraw lub resolve dismissed może opuścić wyciąg dopiero, gdy dokładnie ten cel ma superseded **i** historia zawiera późniejsze przyjęte przejście do superseded. To dowód wycofania tego rekordu, nie ocena poprawności semantycznej całej naprawy.
- Dla correct z nieistniejącym ID nie da się bez zgadywania powiązać późniejszej korekty innego ID. Takie odrzucenie pozostaje nierozstrzygnięte technicznie, także gdy przegląd matrycy pokazuje już poprawny budżet. Model ma sprawdzić aktualny stan i nie ponawiać wykonanej naprawy. Historyczna klasyfikacja partial nie jest przepisywana na completed.
- Timeout lub błędny JSON bez odrzuconej operacji nie są przedstawiane jako operacje admission. Ich dotychczasowa diagnostyka pozostaje dostępna w sesji.

Nie powstała kolejka napraw ani dodatkowa pamięć. Wyciąg jest obliczany z istniejących danych, bez ich modyfikacji; nadal obowiązuje dotychczasowy limit rozmiaru całego requestu.

## Instrukcja i diagnostyka

Prompt v3 nakazuje najpierw uwzględnić wszystkie nowe istotne informacje, a potem rozważyć recovery. Wprost odróżnia cel pomiaru siły osiowej od samego momentu oraz zapis czasu dla kanałów od częstotliwości 100 Hz. Zachowuje rozdzielenie obecnego stanu, problemów, celów i ograniczeń, z liczbami, jednostkami i negacjami.

Recovery przypomina: withdraw tylko active; nieaktualne pending można zamknąć przez resolve dismissed; zmianę treści wykonuje correct. Po błędnym targetId trzeba rozważyć oryginalny aktywny rekord i osobno rozliczyć zbędne pending. Dwa aktywne budżety tego samego zakresu nie są poprawnym zakończeniem korekty. ID należy kopiować w całości z pojedynczego istniejącego rekordu. Nie ma wymogu automatycznego ponowienia ani dodatkowego potwierdzenia użytkownika.

Do sprawdzenia wykonania wystarcza istniejący zapis sesji:

| Pytanie diagnostyczne | Dowód |
|---|---|
| Czy przygotowano informację o odrzuceniu dla następnej analizy? | `classifications[messageId].request`, pole kontekstu `admissionRecovery` |
| Czy provider dostał ten kontekst w teście? | Kontrolowany provider przechwytuje faktyczny request; test porównuje go z requestem trwale zapisanym przez serwis |
| Czy wykonano następne rozstrzygnięcie? | Przyjęte `changes` dla dokładnego ID, status po zapisie oraz `resolvedClarifications`/`appliedCorrections` |
| Czy błąd pozostał? | Nadal obecne odrzucenie w wyciągu, aktualny status celu i niezmieniona historyczna diagnostyka; odpowiedź bez błędów sama nie zamyka sprawy |
| Czy nowa informacja została zapisana niezależnie? | Nowy rekord z `sourceMessageId` bieżącej wiadomości i przyjęta zmiana, także w turze partial |

Sam zapis requestu przed transportem nie dowodzi, że zewnętrzny model go odebrał. W przyszłym live należy połączyć go z wynikiem transportu i raw. Dla brakującego ID poprawność merytorycznego recovery wymaga sprawdzenia obu wersji budżetu, a nie wyłącznie licznika przyjętych korekt.

## Wpływ na długość promptu

Pomiar lokalny UTF-8, bez wysyłania requestów. Zbudowano nowe requesty na tych samych 18 zapisanych stanach `*.before.json` i porównano z builderem sprzed zmiany. Nie są to tokeny naliczone przez API.

| Pomiar | Przed | Po | Różnica |
|---|---:|---:|---:|
| Instrukcja systemowa | 6 981 B | 8 593 B | +1 612 B, +23,09% |
| Request sensor/1, bez recovery | 9 855 B | 11 469 B | +1 614 B |
| Request sensor/7 | 14 011 B | 15 992 B | +1 981 B |
| Request sensor/8 | 14 865 B | 16 846 B | +1 981 B |
| Request multi/3 | 14 319 B | 16 298 B | +1 979 B |

Sam obiekt `admissionRecovery` zajmuje 308 B dla sensor/7–8 oraz 306 B dla multi/3. W pozostałych 15 historycznych wejściach nie jest wysyłany. Różnica całego requestu obejmuje również serializację JSON, nazwę pola i escapowanie kontekstu. Wzrost rozmiaru nie dodaje osobnego wywołania; rzeczywisty koszt/tokeny wymagają nowego, odrębnie zatwierdzonego live.

## Weryfikacja offline

Polecenie pełnej regresji:

```sh
node --test tests/engine2-light/*.test.mjs experiments/engine2-light-phase1b/*.test.mjs
```

**84/84 PASS**, 0 failed, 0 skipped, czas **89,84 s**. Zachowano wcześniejsze **72 testy** i dodano **12 regresji**. Pełny zestaw obejmuje także dotychczasowy harness z 85 turami offline i jego replay. Sprawdzenie składni obu zmienionych modułów również zakończyło się poprawnie.

Nowe regresje obejmują:

1. Odtworzenie dokładnych raw sensor/6–8: trzy prawidłowe odmowy, aktualne pending, grupowanie powtórzeń i zachowanie błędu po pustej odpowiedzi.
2. Rzeczywisty `LightMemoryService` + `FileSessionStore` z kontrolowanym providerem: odrzucenie w 6, informacja w requestcie 7, legalne dismissed i nowe fakty w 7, brak duplikacji w 8 i przy ponownej analizie tej samej wiadomości. Restart serwisu nie gubi diagnostyki.
3. Dokładne raw multi/2–3: błędny UUID, zachowany 900 i pending 1200, a po historycznej „naprawie” nadal dwa active; brak fałszywego zamknięcia odrzucenia.
4. Kontrolowana właściwa korekta oryginalnego 900, odrzucenie zbędnego pending i zapis niewykonanej próby; zasoby i niezwiązane ograniczenia nie zmieniają się.
5. Nowy fakt zostaje przyjęty także obok kolejnej błędnej próby recovery; powtórzona identyczna propozycja pending nie tworzy duplikatu.
6. Limit ośmiu wpisów, jawny licznik pominiętych, brak wygaszania po pustej turze, odcięcie aktualnych/przyszłych prób i niezmienność historii.
7. Dokładne rozróżnienie missing i superseded bez zgadywania targetId.
8. Sam status superseded bez późniejszej przyjętej zmiany nie wystarcza do schowania wcześniejszego błędu.
9. Powiązanie błędów strukturalnych pól z operacją; timeout nie udaje odrzuconej operacji.
10. Kontrolowana pełna ekstrakcja V-Clamp: jawny cel siły osiowej, 1000 N jako wymaganie, zakaz ingerencji jako shouldBe.
11. Oddzielne informacje o czasie kanałów i 100 Hz oraz zachowanie wszystkich 11 pozycji referencyjnych.
12. Nowy prompt/kontekst zmienia scopeHash; stara zgoda smoke nie autoryzuje nowego przebiegu, schemat odpowiedzi pozostaje v2.

Ponadto odtworzono **sam admission wszystkich 18 historycznych tur** z oryginalnych raw, ID i czasów: **0 rozbieżności** rekordów, zmian, napięć, wiadomości, statusów i diagnostyki; te same **4 odrzucenia**. Nie nazywamy tego pełnym replay requestów: historyczny prompt różni się od nowego. Standardowy replay harnessu celowo wymaga zgodnego scopeHash; tej ochrony nie wyłączano.

Porównanie hashy plików sprzed i po pracy potwierdziło niezmienność **281 plików runs/prepared** oraz wszystkich istniejących plików harnessu. W istniejącym kodzie zmieniły się wyłącznie dwa wymienione moduły klasyfikatora i asercja wersji w teście Phase 1C. Nie zmieniano pozostałych silników, routingu, SEO ani płatności.

Testy V-Clamp i udanych napraw wykorzystują przygotowane odpowiedzi. Potwierdzają możliwość przyjęcia i zachowania prawidłowego wyniku oraz przekazanie instrukcji, **nie poprawę skuteczności ekstrakcji rzeczywistego LLM**. Historyczne raw zachowują wcześniejsze błędy — zmiana promptu ich wstecznie nie naprawia.

## Ograniczenia i kolejny krok przed Phase 2

Nie ma dodatkowego wywołania ani retry w tej samej turze. Odrzucenie z bieżącej odpowiedzi może trafić do modelu dopiero podczas kolejnej zwykłej analizy. Gdy rozmowa kończy się na błędzie, pamięć może pozostać nieaktualna. Pominięć semantycznych backend nie wykrywa automatycznie; nowa instrukcja jest wskazówką dla modelu, nie gwarancją pełności.

Limit ośmiu wpisów może ukryć starszy problem przy dużej liczbie różnych odrzuceń; `omittedCount` ujawnia ten stan, a pełna diagnostyka pozostaje w storage. Celowo nie dodano semantycznego rankingu ani automatycznego zamykania błędów nieistniejących ID. `memoryDiagnostics.current` nadal może być false po późniejszej udanej naprawie, ponieważ zachowuje wcześniejsze partial.

Proponowany mały test porównawczy: **dwa przypięte modele × pięć identycznych wejść ze stałym stanem początkowym = maksymalnie 10 wywołań, po jednej próbie**. Punkty: sensor/7, sensor/8, multi/3, V-Clamp/1 oraz budget/4. Pierwszy model to dotychczasowy `gpt-4.1-mini-2025-04-14`; drugi należy wskazać przed preflightem i zatwierdzeniem kosztu. Nie deklarujemy jego przewagi bez danych.

Oba modele powinny dostać dokładnie ten sam prompt v3, kontrakt, UUID, historię, recovery i wiadomość; każde wejście uruchomić na niezależnej kopii stanu. Zamrożone stany zapobiegają przypisywaniu różnic w wynikach różnym wcześniejszym odpowiedziom. To test pojedynczej decyzji na trudnych przypadkach, nie naturalnej ciągłości rozmowy.

Ocena musi obejmować osobno nowe fakty, poprawność ID/statusów, zamknięcie starego pending, jeden aktualny budżet, zachowanie niezwiązanych ustaleń, duplikaty oraz cel i czas kanałów. Zerowa liczba odmów nie wystarczy. Surowe wyniki, przed/po, tokeny i latencję należy zachować; bez retry, ręcznych napraw i zmiany promptu pomiędzy modelami. Semantykę powinien ocenić człowiek według tych samych referencji, najlepiej bez etykiety modelu.

Ten porównawczy zakres nie jest jeszcze zaimplementowany ani autoryzowany. Obecny harness ma przypięty jeden model; nowe porównanie wymaga oddzielnego preflightu, uwzględnienia obu modeli/stanów w zakresie i osobnej zgody kosztowej. Historyczne manifesty, zgody, scopeHash oraz wyniki nie są nadpisywane. W tym zadaniu nie uruchomiono live ani Phase 2.
