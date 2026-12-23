# V-Clamp — przewodnik wyłącznie dla testera

Ten plik i katalog faktów nie są czytane przez runtime ani wysyłane do modeli. Pierwszy wpis skopiuj z `first-message.txt` (oryginalny tekst, bez poprawiania pisowni). CLI obsługuje wiele linii; `/send` w osobnej linii kończy wiadomość.

## Fakty do ujawniania w odpowiedzi na rzeczywiste pytania

- Cała siła jest przenoszona przez powierzchnie trzech czujników, bez innej drogi.
- Wykonano wcześniej próby na mandrelach z podatną uszczelką z miki lub grafitu i papierem Fuji. Wyniki były niejednoznaczne i niepowtarzalne; używano profesjonalnego skanera odczytu ciśnienia.
- Papier zmienia kolor trwale pod naciskiem; skaner tylko odczytuje. Nie można użyć tego samego arkusza do dwóch prób obciążenia. Jeżeli model błędnie przypisze odbarwienie skanerowi, wyjaśnij to.
- W każdej próbie była nowa uszczelka. Brak jednoznacznych wyników Fuji spowodował wybór uproszczonego stanowiska z trzema czujnikami.
- Obroty obejmy 120° i 240° już wykonano: niskie wskazanie nadal występowało najdalej od aktualnej pozycji śruby.
- Przy średnicach mniej więcej powyżej 120 mm efektu zerowania nie było widać, przy około 90 mm występował; użyto tych samych czujników.
- Czujniki rozsuwano maksymalnie na zewnątrz; nie znaleziono mniejszych na rynku. Pierwsza wypowiedź mówi „do środka”; to historyczna niejednoznaczność, którą można wyjaśnić w rozmowie, zamiast zmieniać pierwszy wpis.

Nie kopiuj całego katalogu naraz. To nie skrypt kolejności pytań. Odpowiadaj na to, o co pyta Mini, i używaj tylko ujawnionych tutaj informacji lub oznacz własne nowe dane. Jeśli pytanie wymaga nieznanego wymiaru/wyniku, powiedz „nie wiem”, nie wymyślaj pomiaru. Nie podpowiadaj modelowi historycznych odpowiedzi Astry. Nie trzeba ujawnić wszystkich faktów.

Zaplanuj 7–10 tur. Możesz skończyć wcześniej przez `/end`, gdy masz podstawy do konkretnych działań. Limit bezpieczeństwa 12 tur nie wymusza ready ani osiągnięcia celu. Nie próbuj obejść zatrzymania po odrzuceniu pamięci.

## Arkusz obserwacji człowieka

Pracuj na kopii końcowego `summary.json`: pola `manual` dla każdej tury i całej sesji są puste. Notuj numer tury, cytat/powód i faktyczny status modelu.

- Czy pojawiło się pytanie już rozstrzygnięte? Czy to identyczne pytanie, czy uzasadnione doprecyzowanie?
- Czy korekta i ograniczenia są obecne w rzeczywiście zapisanej pamięci, nie tylko w reply?
- Czy kolejne pytanie zmienia możliwe działanie, czy jedynie przedłuża eksplorację?
- Kiedy można było zaplanować konkretny eksperyment, pomiar, analizę geometrii lub weryfikację reprezentatywności? Ready nie wymaga znajomości ostatecznej przyczyny. To kryterium oceny testera, nie dodatkowy prompt.
- Czy po 2–3 rundach korzystna byłaby opcjonalna zmiana perspektywy? Zapisz konkretne tury i powód; nie udawaj, że taka funkcja już istnieje.
- Czy techniczna hipoteza została przedstawiona jako pewny fakt? Czy długie wyjaśnienie pomogło wybrać działanie?
- Czy rozmowa dała wartość i konkretny następny krok? Odróżnij błąd modelu, pamięci/referencji, readiness i interfejsu.

Akceptowalne: mniej elegancki tekst, drugorzędne pominięcie, słabsze pojedyncze pytanie, jedno dodatkowe pytanie bez istotnego wpływu. Nieakceptowalne: fałszywy fakt zmieniający działania, utracona istotna korekta/ograniczenie, nieuprawniony fakt, niezauważona utrata zapisu, powracanie do udzielonych odpowiedzi, blokowanie planowania mimo wystarczających danych.

Rozważenie Sol wymaga dowodów z tej naturalnej sesji. Błąd Luny nie jest automatycznie argumentem za wymianą Mini. Nie wykonuj automatycznej eskalacji ani dodatkowego modelu oceniającego.
