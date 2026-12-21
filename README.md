# Szybkie Liczenie 1v1

Projekt inżynierski — aplikacja do treningu liczenia i pojedynków 1v1.

## Struktura

- `backend/` — serwer NestJS i TypeScript.
- Frontend zostanie dodany w kolejnych etapach.

## Wymagania

- Node.js 24.16.0 — wersja używana podczas przygotowania projektu.
- npm instalowany razem z Node.js.
- Git.

## Lokalna baza PostgreSQL

Wymagany Docker Desktop z uruchomionym silnikiem kontenerów Linux.

Polecenia wykonuj z głównego folderu repozytorium.

Przy pierwszej konfiguracji skopiuj wzór:

```powershell
Copy-Item .env.example .env
```

W `.env` ustaw własne hasło `POSTGRES_PASSWORD`.
Jeśli `.env` już istnieje, nie nadpisuj go.

Uruchomienie bazy:

```powershell
docker compose up -d --wait
docker compose ps
```

Oczekiwany status: `healthy`.

Połączenie przez klienta psql wewnątrz kontenera:

```powershell
docker compose exec postgres psql -h 127.0.0.1 -U 123 -d math_duel -W
```

Podaj hasło z głównego `.env`.
Jeżeli zmieniono użytkownika lub nazwę bazy, dostosuj parametry `-U` i `-d`.

Wyjście z psql: `\q`.

Zatrzymanie i usunięcie kontenera z zachowaniem danych:

```powershell
docker compose down
```

Dane są przechowywane w nazwanym wolumenie `postgres_data`.
Polecenie `docker compose down -v` usuwa również ten wolumen i dane.

Baza jest dostępna z Windowsa pod adresem `127.0.0.1:5432`.
Backend łączy się z bazą przez Prisma, korzystając z DATABASE_URL
ustawionego w backend/.env.

### Pliki konfiguracji

- Główny `.env` — konfiguracja Docker Compose.
- `backend/.env` — konfiguracja aplikacji NestJS.
- Pliki `.env.example` — wzory bez rzeczywistych haseł.

Zmienne POSTGRES_DB, POSTGRES_USER i POSTGRES_PASSWORD inicjalizują
bazę przy pierwszym uruchomieniu z pustym katalogiem danych.
Późniejsza edycja `.env` nie zmienia automatycznie istniejącego
użytkownika, hasła ani nazwy bazy w zachowanym wolumenie.

## Pierwsze uruchomienie backendu

Najpierw skonfiguruj i uruchom PostgreSQL zgodnie z sekcją
„Lokalna baza PostgreSQL”. Kontener powinien mieć status healthy.

Z głównego folderu repozytorium:

```powershell
cd backend
npm ci
Copy-Item .env.example .env
```

Kopiowanie wykonuj tylko wtedy, gdy backend/.env jeszcze nie istnieje.
Nie nadpisuj istniejącej konfiguracji.

Uzupełnij backend/.env:

- PORT — port backendu, domyślnie 3000.
- DATABASE_URL — adres bazy; użytkownik, hasło i nazwa bazy muszą
  odpowiadać konfiguracji PostgreSQL z głównego .env.
- SEED_USER_PASSWORD — własne hasło konta testowego, 8–128 znaków.
- FRONTEND_ORIGIN — dozwolony origin klienta, lokalnie
  http://localhost:5173.
- ENABLE_DIAGNOSTICS — domyślnie false.

Główny .env jest używany przez Docker Compose.
backend/.env jest używany przez backend i narzędzia Prisma.
Są to dwa osobne pliki.

Jeśli dane logowania zawierają znaki specjalne, ich zapis
w DATABASE_URL musi być zakodowany zgodnie z formatem URL.

Przygotuj klienta Prisma oraz strukturę bazy:

```powershell
npx prisma generate
npx prisma migrate deploy
npx prisma migrate status
```

Oczekiwany wynik ostatniego polecenia: Database schema is up to date!

Opcjonalnie utwórz konto testowe:

```powershell
npx prisma db seed
```

Seed przygotowuje konto tester@example.com z nickiem Tester.
Ponowne wykonanie nie tworzy duplikatu ani nie zmienia hasła
istniejącego konta.

Uruchom backend z folderu backend:

```powershell
npm run start:dev
```

Zostaw terminal uruchomiony. W drugim terminalu sprawdź:

```powershell
Invoke-RestMethod -Uri "http://localhost:3000/health"
```

Oczekiwana odpowiedź: status równy ok.
Ten endpoint sprawdza HTTP, a nie połączenie z bazą.

Połączenie z bazą i podstawowe scenariusze sprawdzisz,
uruchamiając z folderu backend:

```powershell
npm run test:e2e -- --runInBand
```

Zatrzymanie backendu: Ctrl+C.

## Kolejne uruchomienia

Uruchom Docker Desktop. Z głównego folderu repozytorium:

```powershell
docker compose up -d --wait
cd backend
npm run start:dev
```

Po pobraniu zmian w zależnościach, schemacie lub migracjach,
przed uruchomieniem backendu wykonaj:

```powershell
npm ci
npx prisma generate
npx prisma migrate deploy
```

Nie trzeba ponownie kopiować plików .env ani uruchamiać seeda
przy każdym starcie.

## Kontrole backendu

Z folderu `backend`:

```powershell
npm run lint
npm run format:check
npm run typecheck
npm test -- --runInBand
npm run test:e2e -- --runInBand
npm run build
```

### Zmiany modelu danych podczas developmentu

Po edycji `prisma/schema.prisma` utwórz migrację:

```powershell
npx prisma migrate dev --name opis_zmiany
npx prisma generate
```

Schemat i migracje zapisujemy w Git.
Wygenerowanego klienta z `src/generated/prisma` nie zapisujemy.

## Backend — podstawy REST API

Backend korzysta z globalnej walidacji DTO:
- odrzuca dane niespełniające reguł walidacji;
- odrzuca dodatkowe pola niezdefiniowane w DTO;
- przekształca dane wejściowe w instancje klas DTO.

### Konfiguracja CORS

W `backend/.env` ustaw adres frontendu:

```dotenv
FRONTEND_ORIGIN=http://localhost:5173
```

Origin obejmuje protokół, host i port. Podczas integracji należy
dopasować go do rzeczywistego adresu frontendu.

### Health check

`GET /health` zwraca:

```json
{
  "status": "ok"
}
```

Endpoint potwierdza działanie aplikacji HTTP.
Nie sprawdza dostępności bazy danych.

### Format błędów

Odpowiedzi błędów HTTP mają wspólną strukturę:

```json
{
  "statusCode": 404,
  "message": ["Cannot GET /nie-istnieje"],
  "path": "/nie-istnieje",
  "timestamp": "2026-10-22T20:00:00.000Z"
}
```

Pole `message` jest zawsze tablicą tekstów.
Błędy serwera są logowane, a klient otrzymuje ogólny komunikat.

### Testy

Z folderu `backend`:

```powershell
npm test -- --runInBand
npm run test:e2e -- --runInBand
```

Testy e2e wymagają uruchomionej bazy i poprawnego `DATABASE_URL`.
Obejmują połączenie z bazą, health, walidację, format błędów,
ukrywanie szczegółów awarii oraz nagłówek CORS.

Kontroler testowy istnieje wyłącznie w aplikacji testowej.

## Tożsamość gracza

Backend obsługuje konta oraz tymczasowych gości.

### Endpointy

| Metoda | Endpoint | Działanie |
|---|---|---|
| POST | /auth/register | Utworzenie konta |
| POST | /auth/login | Logowanie i utworzenie sesji konta |
| POST | /auth/guest | Utworzenie sesji gościa z automatycznym nickiem |
| GET | /auth/me | Odczyt aktualnego gracza |
| POST | /auth/logout | Unieważnienie przesłanych sesji konta i gościa |
| GET | /training/history | Ostatnie 20 treningów zalogowanego użytkownika |
| GET | `/matches/history` | Ostatnie 20 pojedynków zalogowanego użytkownika |

Rejestracja nie loguje automatycznie.

### Dane konta

- E-mail jest normalizowany do małych liter.
- Nick ma 3–20 znaków: litery polskie i łacińskie, cyfry oraz `_`.
- Nick jest unikalny bez rozróżniania wielkości liter.
- Hasło ma 8–128 znaków i jest hashowane przez Argon2id.

### Sesje

Sesje są ważne maksymalnie 24 godziny, bez automatycznego
przedłużania. Baza przechowuje hashe tokenów.

Tokeny są przekazywane przez ciasteczka HttpOnly:
- math_duel_session — konto;
- math_duel_guest — gość.

Przy obecności obu ważnych sesji konto ma pierwszeństwo.
Wylogowanie unieważnia obie sesje przesłane przez klienta.

Odpowiedź /auth/me zawiera obiekt player:
- type: user — konto, pola id, email, nickname;
- type: guest — gość, pola id, nickname.

### Żądania z frontendu

Frontend powinien używać credentials: 'include'.
Żądania zmieniające dane wymagają Origin zgodnego z FRONTEND_ORIGIN.
Brak lub niezgodny Origin powoduje odpowiedź 403.

Logowanie, rejestracja i tworzenie gościa mają osobne limity:
10 żądań na minutę z jednego IP; przekroczenie powoduje 429.
Liczniki są przechowywane w pamięci procesu.

### Wdrożenie i utrzymanie

Przy wdrożeniu wymagane są HTTPS, NODE_ENV=production
oraz dopasowanie konfiguracji origin i zaufanego proxy.

Wygasłe sesje są odrzucane przez backend, ale ich rekordy
nie są jeszcze automatycznie usuwane z bazy.

## Diagnostyka Socket.IO — etap 02.08

Backend obsługuje namespace `/realtime`. Tożsamość gracza jest
rozpoznawana na podstawie cookie sesji użytkownika lub gościa.

Podczas nawiązywania połączenia backend sprawdza origin i sesję.
Sesja jest ponownie sprawdzana podczas obsługi zdarzeń.

### Zdarzenia diagnostyczne

- `connection:check` — zwraca dane połączenia i rozpoznanego gracza.
- `diagnostic:join` — dołącza połączenie do wspólnego pokoju testowego.
- `diagnostic:ping` — wysyła powiadomienie do uczestników pokoju.
- `diagnostic:message` — powiadomienie odbierane przez klientów.

Zdarzenia wysyłane przez klienta zwracają potwierdzenie:
`{ ok: true, ... }` albo `{ ok: false, error: { code, message } }`.

Pokój diagnostyczny nie jest pokojem pojedynku i nie ma limitu
dwóch uczestników.

### Strony diagnostyczne

Pliki znajdują się w `backend/tools/socket-check`.

Aby udostępnić je przez Nest, ustaw w `backend/.env`:

ENABLE_DIAGNOSTICS=true

Uruchamiaj backend z folderu `backend`.
Strona pokoju jest dostępna pod `/diagnostics/room.html`.
Korzysta z tego samego originu co serwer, który ją udostępnia.

FRONTEND_ORIGIN musi odpowiadać originowi otwartej strony.

Ustawienie ENABLE_DIAGNOSTICS=false wyłącza udostępnianie stron,
ale nie wyłącza zdarzeń diagnostycznych w gatewayu.

### Wykonane próby ręczne

- Połączenie z ważną sesją gościa.
- Odrzucenie połączenia bez ważnej sesji oraz z niedozwolonym originem.
- Odrzucenie wiadomości po wylogowaniu na nadal otwartym połączeniu.
- Odrzucenie wysyłania do pokoju przed dołączeniem: NOT_IN_ROOM.
- Przekazywanie wiadomości między dwiema sesjami przeglądarki.
- Komunikacja przez WebSocket między komputerem i telefonem
  korzystającym z internetu komórkowego, przez tymczasowy tunel HTTPS.

Próba między urządzeniami zakończyła się powodzeniem 23.10.2026.

### Ograniczenia

To rozwiązanie diagnostyczne. Nie obejmuje jeszcze zasad dostępu
do prywatnych pojedynków ani automatycznego usuwania odbiorcy
z pokoju po unieważnieniu jego sesji.

## Trening na czas — API

Trening jest dostępny dla zalogowanego użytkownika oraz gościa.
Wymaga ważnego ciasteczka sesji gracza.

### Endpointy

| Metoda | Ścieżka | Działanie |
|---|---|---|
| POST | /training | Rozpoczęcie treningu |
| GET | /training/:sessionId/question | Pobranie aktualnego pytania |
| POST | /training/:sessionId/answers | Przesłanie odpowiedzi |
| GET | /training/:sessionId/summary | Pobranie podsumowania |

### Rozpoczęcie treningu

Przykładowa treść POST /training:

{
  "operations": ["addition", "subtraction"],
  "difficulty": "easy",
  "durationSeconds": 30
}

Dostępne operacje: addition, subtraction, multiplication, division.
Poziomy trudności: easy, medium, hard.
Czas treningu: 30, 60 lub 120 sekund.

### Przesłanie odpowiedzi

Przykładowa treść POST /training/:sessionId/answers:

{
  "questionId": "UUID aktualnego pytania",
  "answer": 12
}

Błędna odpowiedź zwiększa attempts i pozostawia aktualne pytanie.
Poprawna odpowiedź zwiększa attempts oraz score i zwraca kolejne pytanie.
Ponowiona odpowiedź na poprzednie pytanie jest odrzucana.

Backend kontroluje czas, właściciela treningu i punktację.
Poprawne odpowiedzi oraz kolejka zadań nie są wysyłane klientowi.

### Statystyki i stan podsumowania
- wrongAnswers — liczbę błędnych prób, obliczaną jako attempts - score;
- accuracyPercent — procent poprawnych prób, zaokrąglony do liczby całkowitej;
  przy braku prób wynosi 0;
- finished — informację, czy upłynął czas treningu według serwera.

Podsumowanie z finished: false przedstawia bieżący stan, a nie wynik końcowy.

### Generowanie zadań

Zakresy liczb znajdują się w backend/src/math/math.config.ts.
Backend utrzymuje jedno aktualne zadanie i dziewięć oczekujących.
Po poprawnej odpowiedzi uzupełnia kolejkę jednym zadaniem.

Zadania nie powtarzają się w obrębie puli. Po jej wyczerpaniu
rozpoczyna się nowa pula, nadal chroniąca aktualne zadanie i kolejkę.
Zamienione argumenty dodawania i mnożenia są traktowane jako powtórzenie.

### Błędy HTTP

- 400 — nieprawidłowe dane.
- 401 — brak ważnej sesji gracza.
- 403 — niedozwolone źródło żądania lub próba dostępu do historii treningów jako gość.
- 404 — trening nie istnieje lub należy do innego gracza.
- 409 — odpowiedź dotyczy nieaktualnego pytania.
- 410 — czas treningu minął; podsumowanie nadal może być dostępne.

Żądania POST wymagają nagłówka Origin zgodnego z FRONTEND_ORIGIN.
Klient przeglądarkowy musi przesyłać ciasteczka, np. przez
fetch z credentials: 'include'.

### Historia treningów

GET /training/history wymaga sesji zalogowanego użytkownika.
Zwraca tablicę maksymalnie 20 najnowszych wyników tego użytkownika.
Przy braku wyników zwraca []. Właściciel jest ustalany z sesji,
nie z identyfikatora przekazanego przez klienta.

Wyniki są sortowane po finishedAt malejąco, a przy jednakowym czasie
po id malejąco. Limit 20 dotyczy odpowiedzi API; starsze wyniki
pozostają w bazie. Odpowiedź ma nagłówek Cache-Control: no-store.

Każdy wynik zawiera id, userId, difficulty, operations,
durationSeconds, score, attempts, startedAt i finishedAt.
Daty w historii są napisami ISO 8601 w UTC.
W odpowiedziach rozpoczęcia treningu i podsumowania daty pozostają
liczbami milisekund od epoki Unix.
finishedAt oznacza zaplanowany koniec treningu, a nie moment zapisu w bazie.

Brak ważnej sesji oznacza HTTP 401. Sesja gościa oznacza HTTP 403.
Klient przeglądarkowy wysyła ciasteczka przez credentials: 'include'.

Zastąp dotychczasową sekcję „Przechowywanie” poniższą treścią:

### Przechowywanie

Bieżące treningi, pytania i kolejki są przechowywane w pamięci
pojedynczego procesu backendu. Restart usuwa ten stan.

Zakończone treningi zarejestrowanych użytkowników są zapisywane
w PostgreSQL w tabeli TrainingResult. Wynik otrzymuje identyfikator
sesji treningowej. Ponowne przetworzenie tej samej sesji nie tworzy
duplikatu. Wyniki gości nie są zapisywane w historii.

Pobranie końcowego podsumowania zapisuje wynik użytkownika przed zwróceniem
odpowiedzi, dzięki czemu jest od razu dostępny w historii. Cykliczne
przetwarzanie co minutę zapisuje także zakończone sesje, dla których klient
nie pobrał podsumowania. Sesja kwalifikuje się do usunięcia z pamięci
10 minut po zakończeniu. Dla użytkownika usunięcie następuje dopiero
po udanym zapisie; po błędzie sesja pozostaje do kolejnej próby.
Sesje gości są usuwane bez zapisywania wyniku.

Wyniki zapisane w bazie przetrwają restart backendu. Restart lub awaria
przed zapisem może utracić jeszcze niezapisany wynik.

### Testy

Test E2E rozpoczyna trening zalogowanego użytkownika, pobiera pytanie
i wysyła poprawną odpowiedź. Po symulacji upływu czasu dwukrotnie
pobiera podsumowanie i sprawdza, czy wynik jest taki sam w obu
odpowiedziach oraz czy w historii pojawił się tylko jeden wpis.

Osobny test sprawdza, czy pusta odpowiedź (`answer: ""`) zwraca HTTP 400
i pozostawia liczbę prób oraz punktów bez zmian.

Testy treningu i historii wymagają działającej bazy PostgreSQL.
Uruchom je z katalogu `backend`.

```powershell
npm run test:e2e -- --runInBand training.e2e-spec.ts training-history.e2e-spec.ts
```

## Model i cykl życia pokoju

Model pokoju i reguły jego cyklu życia znajdują się w
`backend/src/rooms/`.

### Uczestnicy

Pokój może zawierać maksymalnie dwóch graczy.

Dostępne role:

- HOST — gospodarz pokoju;
- GUEST — drugi uczestnik pokoju.

Rola w pokoju jest niezależna od typu sesji gracza.
Gotowość uczestnika i stan jego połączenia są oddzielnymi
właściwościami.

### Stany pokoju

| Stan | Znaczenie | Dozwolone przejścia |
|---|---|---|
| WAITING | Oczekiwanie na uczestnika lub gotowość | READY, CLOSED |
| READY | Obaj uczestnicy są gotowi i połączeni | WAITING, PLAYING, CLOSED |
| PLAYING | Pojedynek w trakcie | FINISHED |
| FINISHED | Pojedynek zakończony | WAITING, CLOSED |
| CLOSED | Pokój zamknięty | Brak |

### Reguły pokoju

Nowy uczestnik może dołączyć wyłącznie do pokoju w stanie WAITING,
w którym znajduje się wolne miejsce.

Gotowość pokoju wymaga obecności dwóch połączonych uczestników,
którzy potwierdzili gotowość do gry.

Rozłączenie uczestnika nie zwalnia jego miejsca ani nie zmienia roli.
Do trwającego pojedynku uczestnik wraca przez `game:resume`.

Rewanż wymaga stanu FINISHED oraz obecności dwóch połączonych
uczestników.

### Wygasanie pokoju

Limit nieaktywności wynosi 30 minut.
Pokój w stanie PLAYING nie podlega wygasaniu.
Pokój w stanie CLOSED kwalifikuje się do natychmiastowego usunięcia.

Czas utworzenia i ostatniej aktywności pokoju jest przechowywany
w milisekundach od epoki Unix.

Limity znajdują się w `backend/src/rooms/room.constants.ts`.
Reguły cyklu życia są testowane niezależnie od komunikacji
Socket.IO i warstwy bazy danych.

## Generator kodów i przechowywanie pokojów

### Kody pokojów

Backend generuje losowe kody składające się z 6 znaków.
Dozwolone są wielkie litery i cyfry, z wyłączeniem znaków
0, O, 1 oraz I, które mogą być mylone podczas przepisywania.

Losowanie wykorzystuje funkcję randomInt z modułu node:crypto.
Generator sprawdza zajęte kody i wykonuje maksymalnie 10 prób.
Po wyczerpaniu prób zgłasza błąd.

### Przechowywanie pokojów

Pokoje są przechowywane w pamięci procesu backendu przez
RoomStoreService, wykorzystujący strukturę Map.
Kluczem jest kod pokoju, a wartością obiekt Room.

Serwis umożliwia generowanie kodów, dodawanie, pobieranie
i usuwanie pokojów oraz sprawdzanie dostępności kodów.
Dodanie pokoju z zajętym kodem jest odrzucane.

RoomsModule udostępnia serwis innym modułom aplikacji.

### Ważność kodów

Ważność kodu wynika z cyklu życia pokoju.
Wygasłe pokoje są usuwane podczas pobierania pokoju
lub zbioru zajętych kodów. Zwolniony kod może zostać
ponownie wykorzystany.

### Testy

Generator kodów i magazyn pokojów obejmują 22 testy jednostkowe,
sprawdzające między innymi format kodów, kolizje, limit prób,
przechowywanie pokojów i ich wygasanie.

### Ograniczenia

Restart backendu usuwa wszystkie pokoje z pamięci.

Wygenerowanie kodu nie oznacza jego rezerwacji.
Kod zostaje zajęty po dodaniu pokoju do magazynu.

## Tworzenie pokoju

Backend obsługuje zdarzenie `room:create` w namespace `/realtime`.

Utworzenie pokoju wymaga ważnej sesji użytkownika lub gościa.
Tożsamość gracza jest ustalana na podstawie ciasteczek sesyjnych
i ponownie weryfikowana podczas obsługi zdarzenia.

### Tworzenie i stan początkowy

RoomsService odpowiada za logikę tworzenia pokojów,
a RoomStoreService za ich przechowywanie.

Nowy pokój otrzymuje:
- unikalny identyfikator UUID;
- sześci znakowy kod zaproszenia;
- status WAITING;
- jednego uczestnika z rolą HOST;
- czas utworzenia i ostatniej aktywności.

Gospodarz ma początkowo isReady: false oraz isConnected: true.

### Komunikacja Socket.IO

Po utworzeniu pokoju połączenie gospodarza dołącza do kanału
`room:<id>`, gdzie id jest identyfikatorem UUID pokoju.

Zdarzenie nie wymaga przesyłania danych gracza przez klienta.

Poprawna odpowiedź zawiera `{ ok: true, room }`.

### Obsługa błędów

- UNAUTHORIZED — brak ważnej sesji gracza.
- INTERNAL_ERROR — nie udało się utworzyć pokoju.

Jeżeli dołączenie do kanału Socket.IO zgłosi błąd,
utworzony pokój jest usuwany z magazynu.

### Testy

Tworzenie pokojów obejmuje 14 nowych testów:
- 7 testów jednostkowych RoomsService;
- 4 testy jednostkowe RealtimeGateway;
- 3 testy E2E wykorzystujące rzeczywiste połączenie Socket.IO.

Testy sprawdzają stan początkowy, przypisanie gospodarza,
unikalność kodów i identyfikatorów, zapis pokoju, autoryzację,
unieważnienie sesji oraz cofnięcie zapisu w przypadku błędu.

### Ograniczenia

Tworzenie pokoju obejmuje zabezpieczenie przed wielokrotnym
tworzeniem pokojów przez to samo połączenie Socket.IO.
Nie obejmuje jeszcze ograniczenia liczby pokojów tworzonych przez
tego samego gracza za pomocą różnych połączeń.

## Dołączanie do pokoju

Backend obsługuje zdarzenie `room:join` w namespace `/realtime`.

Dołączenie wymaga ważnej sesji użytkownika lub gościa.
Klient przesyła obiekt zawierający pole `code`.
Tożsamość uczestnika jest ustalana na podstawie sesji.

### Reguły dołączania

- Kod jest normalizowany do wielkich liter i pozbawiany skrajnych spacji.
- Nowy uczestnik może dołączyć wyłącznie do pokoju w stanie WAITING.
- Pokój może zawierać maksymalnie dwóch graczy.
- Ten sam gracz nie może zostać dodany ponownie.
- Drugi uczestnik otrzymuje rolę GUEST oraz początkowe wartości isReady: false i isConnected: true.

Sprawdzenie dostępności miejsca i dodanie uczestnika odbywają się synchronicznie, co zabezpiecza przed równoczesnym zajęciem ostatniego miejsca w obrębie pojedynczego procesu backendu.

### Komunikacja Socket.IO

Po poprawnym dołączeniu połączenie uczestnika zostaje przypisane do kanału `room:<id>`.

Poprawna odpowiedź zawiera `{ ok: true, room }`.

Jeżeli dołączenie do kanału Socket.IO zakończy się błędem, dodany uczestnik jest usuwany z pokoju.

### Obsługa błędów

- INVALID_ROOM_CODE — nieprawidłowy kod lub payload.
- ROOM_NOT_FOUND — pokój nie istnieje, wygasł lub został zamknięty.
- ROOM_FULL — brak wolnego miejsca.
- ROOM_NOT_JOINABLE — niedozwolony stan pokoju.
- ALREADY_IN_ROOM — gracz jest już uczestnikiem pokoju.
- UNAUTHORIZED — brak ważnej sesji.
- INTERNAL_ERROR — nie udało się dołączyć do pokoju.

### Testy

Dołączanie do pokojów obejmuje 35 nowych testów:
- 18 testów jednostkowych RoomsService;
- 12 testów jednostkowych RealtimeGateway;
- 5 testów E2E wykorzystujących rzeczywiste połączenia Socket.IO.

Testy sprawdzają walidację, autoryzację, limit uczestników, duplikaty, cofnięcie dołączenia oraz równoczesne próby zajęcia ostatniego miejsca.

Testy E2E pokojów zastępują limiter żądań HTTP. Limit zdarzeń Socket.IO pozostaje aktywny.

### Ograniczenia

Zdarzenie `room:join` nie przywraca połączenia z trwającym meczem.

Cofnięcie dołączenia usuwa uczestnika, ale nie przywraca poprzedniego czasu ostatniej aktywności pokoju.


## Limit zdarzeń Socket.IO

Backend ogranicza liczbę zdarzeń wysyłanych przez klienta w namespace
`/realtime`. Każde połączenie ma osobny limit wspólny dla wszystkich
zdarzeń. Klient może wysłać do 20 zdarzeń w jednej serii. Co 50 ms
odzyskuje możliwość wysłania jednego zdarzenia, maksymalnie do 20.

Po wyczerpaniu limitu serwer pomija zdarzenie. Jeśli klient oczekuje
potwierdzenia (ACK), otrzymuje `{ ok: false, error: { code, message } }`
z kodem `RATE_LIMITED`. Odrzucona odpowiedź nie zwiększa liczby prób
ani nie zeruje czasu bezczynności. Przy ponowieniu tej samej odpowiedzi
klient zachowuje `attemptId`.

### Testy

Testy E2E sprawdzają, czy po wyczerpaniu limitu rywal i gracze w drugim
pokoju mogą nadal odpowiadać. Sprawdzają też, czy po 50 ms serwer
przyjmuje kolejną odpowiedź z tego samego połączenia.

## Synchronizacja stanu lobby

Backend rozsyła aktualny snapshot pokoju przez zdarzenie
`room:state` w namespace `/realtime`.

### Snapshot pokoju

Publiczny stan pokoju jest reprezentowany przez interfejs
RoomSnapshot i zawiera:

- id — identyfikator pokoju;
- code — kod zaproszenia;
- status — aktualny stan pokoju;
- players — listę uczestników wraz z rolami, gotowością i stanem połączenia;
- hostId — identyfikator gospodarza;
- settings — wspólny poziom trudności i czas gry w sekundach.
- canStart — informację o gotowości pokoju do rozpoczęcia gry.

Snapshot zawiera niezależną kopię tablicy uczestników i ich obiektów.
Wewnętrzne znaczniki czasu pokoju nie są udostępniane klientom.

### Komunikacja Socket.IO

Po poprawnym wykonaniu `room:create` lub `room:join` backend rozsyła
snapshot do wszystkich połączeń należących do kanału `room:<id>`.

Potwierdzenie operacji `{ ok: true, room }` zawiera ten sam snapshot,
który jest rozsyłany uczestnikom.

Nieudane operacje nie powodują rozsyłania stanu pokoju.

### Testy

Dodano 9 testów jednostkowych snapshotu oraz 1 test E2E
synchronizacji pomiędzy dwoma klientami Socket.IO.

Rozszerzono istniejące testy gatewaya o sprawdzanie kanału,
zawartości zdarzenia oraz braku emisji przy nieudanych operacjach.

## Gotowość graczy i ustawienia lobby

Backend obsługuje zdarzenia `room:ready` i `room:settings` w namespace
`/realtime`. W stanach `WAITING` i `READY` uczestnik korzysta z tego samego
połączenia, przez które utworzył pokój lub do niego dołączył. Serwer
sprawdza sesję gracza i przypisanie połączenia do kanału `room:<id>`.

### Komunikacja Socket.IO

- `room:ready` przyjmuje `{ isReady: true }` lub `{ isReady: false }`.
  Każdy gracz może zgłosić lub cofnąć tylko własną gotowość.
- `room:settings` przyjmuje oba pola, np. `{ difficulty: "medium", durationSeconds: 60 }`.
  Tylko HOST może wybrać poziom `easy`, `medium` lub `hard` i czas 30, 60 lub 90 sekund.
  Nowy pokój ma poziom `easy` i czas 30 sekund. Zmiana któregokolwiek
  ustawienia zeruje gotowość obu graczy.

Gdy dwóch różnych graczy jest połączonych i gotowych, pokój przechodzi
do `READY`, a `canStart` ma wartość `true` dla obu klientów. Gotowość
można cofnąć tylko przed rozpoczęciem odliczania.

Serwer potwierdza operację przez `{ ok: true, room }`. Po zmianie rozsyła
ten sam stan przez `room:state`. Przed odliczaniem powtórzenie deklaracji lub
ustawień zwraca potwierdzenie bez ponownej emisji i bez resetu gotowości.

### Obsługa błędów

Odrzucone żądanie zwraca `{ ok: false, error: { code, message } }`.

- `UNAUTHORIZED` — sesja wygasła lub została unieważniona.
- `NOT_IN_ROOM` — połączenie nie należy do aktywnego uczestnika pokoju.
- `NOT_HOST` — gość próbuje zmienić ustawienia.
- `INVALID_PAYLOAD` — błędny typ gotowości lub nieprawidłowe ustawienia.
- `INVALID_STATE` — stan pokoju nie pozwala na zmianę.
- `ROOM_OPERATION_PENDING` — na tym połączeniu trwa już operacja na pokoju.
- `INTERNAL_ERROR` — serwer nie zdołał obsłużyć żądania.

### Testy

Testy E2E w `backend/test/rooms.e2e-spec.ts` porównują stan obu klientów
przy obu kolejnościach zgłoszeń i przy równoczesnej deklaracji. Sprawdzają
także blokadę cofania gotowości, reset po zmianie ustawień i odrzucenie żądania
z drugiego połączenia tej samej sesji.

## Automatyczny start pojedynku

Backend rozpoczyna trzysekundowe odliczanie po drugiej deklaracji
gotowości. Serwer rezerwuje jeden `gameId` dla pokoju, ponownie sprawdza
sesję pierwszego gracza i potwierdza obecność obu uczestników w kanale
`room:<id>`. Kolejność zgłoszeń HOST i GUEST jest dowolna.

### Komunikacja Socket.IO

1. Po `room:state` ze stanem `READY` serwer wysyła obu graczom `game:start`
   z fazą `COUNTDOWN` i wersją 1. Tylko serwer wysyła to zdarzenie.
2. Po 3 s serwer sprawdza połączenia i gotowość obu graczy. Wysyła
   `game:state` z fazą `ACTIVE`, wersją 2 i wynikiem 0–0. Następnie każdy
   gracz otrzymuje `game:question` i `room:state` ze stanem `PLAYING`.

Zdarzenia `game:start` i `game:state` zawierają `gameId`, `phase`, `version`, `difficulty`,
`durationSeconds`, `overtimeCount` i listę `players` z polami `id`, `score`
i `attempts`. Czasy są podane w milisekundach od epoki Unix. `serverNow`
oznacza czas serwera, `startsAt` wspólny termin startu, a `periodEndsAt`
koniec czasu podstawowego lub bieżącej dogrywki.

Podczas odliczania ponowne `room:ready` z `{ isReady: true }` zwraca
`{ ok: true, room }` bez kolejnego startu. Próba cofnięcia gotowości
lub zmiany ustawień zwraca błąd `INVALID_STATE`.

Przy anulowaniu odliczania serwer zatrzymuje timer i wysyła
`game:cancelled` z polami `gameId` i `reason`, a następnie `room:state`.
Powodem jest rozłączenie (`DISCONNECTED`), wyjście (`PLAYER_LEFT`)
lub wygaśnięcie pokoju (`ROOM_EXPIRED`). Po rozłączeniu pokój wraca
do `WAITING` i obaj gracze muszą ponownie zgłosić gotowość.

### Testy

Testy w `backend/test/rooms.e2e-spec.ts` porównują identyfikator meczu,
ustawienia i czasy obu klientów. Sprawdzają też pojedynczy start,
blokadę zmian i anulowanie odliczania. Testy jednostkowe w
`backend/src/realtime/realtime.gateway.spec.ts` obejmują utratę sesji,
rozłączenie podczas weryfikacji i usuwanie timerów przy zamykaniu modułu.

## Pytania w pojedynku

Backend generuje wspólną sekwencję działań dla obu graczy. Na tym samym
indeksie obaj otrzymują to samo działanie i ten sam identyfikator pytania.
Każdy zaczyna od indeksu 1 i rozwiązuje zadania we własnym tempie.
Dogrywka zachowuje kolejność pytań i postęp obu graczy.

### Komunikacja Socket.IO

Po przejściu do fazy `ACTIVE` serwer wysyła każdemu graczowi prywatnie
`game:question` z polami `gameId`, `questionId`, `index`, `operation`, `left`
i `right`. Pole `operation` określa działanie (`addition`, `subtraction`,
`multiplication` lub `division`), a `left` i `right` to jego argumenty.
Zdarzenie zawiera tylko bieżące pytanie, bez rozwiązania i kolejnych zadań.

Gdy serwer odnotuje poprawną odpowiedź, wysyła następne pytanie tylko
temu graczowi. Po błędzie `questionId` i `index` pozostają bez zmian.
Serwer przechowuje każde działanie w pamięci, dopóki obaj gracze
nie przejdą do następnego pytania.

### Testy

Testy w `backend/src/games/game-lifecycle.spec.ts` sprawdzają kolejność
zadań przy różnym tempie gry i w dogrywkach. Testy E2E w
`backend/test/rooms.e2e-spec.ts` sprawdzają treść i odbiorców zdarzenia
`game:question` na dwóch połączeniach Socket.IO.

## Czas pojedynku

Backend mierzy odliczanie i czas gry zegarem monotonicznym. Zmiana
zegara systemowego lub ustawień czasu na urządzeniu gracza nie zmienia
terminów. Rozłączenie w trakcie gry nie zatrzymuje zegara.

### Reguły

O przypisaniu próby do okresu decyduje chwila jej odbioru przez serwer.
Próby obu graczy odebrane dokładnie w ostatniej milisekundzie okresu
liczą się do jego wyniku. Późniejsza próba może trafić do dogrywki
tylko wtedy, gdy serwer przedłużył mecz.

Każda dogrywka kończy się 5 s po poprzednim terminie. Jeśli timer
uruchomi się z opóźnieniem, serwer rozlicza wszystkie zakończone okresy
przed oceną kolejnej próby.

Serwer liczy wspólny czas bezczynności od startu gry po odliczaniu.
Każda nowa oceniona próba dowolnego gracza, również błędna, zeruje
licznik. Serwer sprawdza próg 30 s dopiero na końcu okresu.

### Komunikacja Socket.IO

Na początku każdej dogrywki serwer wysyła obu graczom `game:state`
z fazą `OVERTIME`. Zachowuje `gameId` i `startsAt`, zwiększa
`overtimeCount` i `version` o 1 oraz aktualizuje `serverNow` i `periodEndsAt`.
Różnica `periodEndsAt - serverNow` podaje czas pozostały w chwili
przygotowania stanu. Wartość ujemna oznacza, że termin już minął.

### Testy

Testy w `backend/src/games/game-clock.spec.ts` sprawdzają granice okresów
dla gier trwających 30, 60 i 90 s, opóźnienia timera i bezczynność.
Testy w `backend/test/rooms.e2e-spec.ts` porównują stan dogrywki
u dwóch klientów Socket.IO.

## Odpowiedzi w pojedynku

Backend obsługuje zdarzenie `game:answer` w namespace `/realtime` w fazach
`ACTIVE` i `OVERTIME`. Gracz odpowiada przez połączenie przypisane do jego
miejsca w pokoju. Serwer sprawdza sesję i ocenia próby obu graczy
w kolejności odbioru, nawet gdy później odebrana próba przejdzie
weryfikację sesji wcześniej.

### Komunikacja Socket.IO

Klient przesyła dokładnie cztery pola.

- `gameId` i `questionId` pochodzą z bieżącego `game:question` gracza.
- `attemptId` to niepusty identyfikator tekstowy nadawany przez klienta.
  Każda nowa próba wymaga nowego identyfikatora. Przy ponownej wysyłce
  tej samej wiadomości klient zachowuje jej `attemptId`.
- `answer` to liczba całkowita z bezpiecznego zakresu JavaScript lub jej
  dziesiętny zapis tekstowy. Serwer traktuje `"08"` i `8` tak samo.
  Pusty tekst i same białe znaki są niedozwolone.

Po ocenie serwer zwraca nadawcy
`{ ok: true, attemptId, correct, score, attempts }`. Pole `correct` wskazuje,
czy odpowiedź jest poprawna. Pola `score` i `attempts` podają aktualną
liczbę punktów i ocenionych prób gracza. Po błędzie gracz może ponownie
odpowiedzieć na to samo pytanie.

### Obsługa błędów

Odrzucona wiadomość zwraca `{ ok: false, error: { code, message } }`.
Nie zmienia punktów, liczby prób ani pytania i nie zeruje czasu bezczynności.

- `INVALID_PAYLOAD` — brakuje pola, podano dodatkowe pole lub błędną wartość.
- `UNAUTHORIZED` — serwer nie potwierdził sesji gracza.
- `NOT_IN_ROOM` — połączenie nie jest przypisane do gracza w pokoju.
- `INVALID_STATE` — mecz nie przyjmuje odpowiedzi, np. trwa odliczanie.
- `GAME_NOT_FOUND` — `gameId` nie odpowiada trwającemu pojedynkowi.
- `GAME_FINISHED` — mecz już się zakończył.
- `STALE_QUESTION` — pytanie nie było bieżące dla gracza przy odbiorze
  lub przestało być bieżące przed oceną.
- `DUPLICATE_ATTEMPT` — serwer już ocenił próbę tego gracza z tym
  `attemptId` w tym meczu.

### Testy

Testy w `backend/src/games/game-clock.spec.ts` sprawdzają format odpowiedzi
i równoczesne próby na granicach okresów. W `backend/test/rooms.e2e-spec.ts`
dwaj klienci wysyłają odpowiedzi przez Socket.IO. Dwie błędne próby,
powtórzenie jednej z nich i trafienie dają łącznie trzy ocenione próby,
jeden punkt i przejście do drugiego pytania.

## Synchronizacja punktacji

Po każdej ocenionej odpowiedzi backend wysyła obu graczom w pokoju
ten sam stan przez `game:state`. Pole `players` zawiera dla każdego gracza
jego `id`, liczbę punktów (`score`) i liczbę ocenionych prób (`attempts`).

Każda oceniona próba zwiększa `attempts` o 1. Za trafienie gracz otrzymuje
1 punkt i prywatne `game:question` z kolejnym pytaniem. Po błędzie zachowuje
dotychczasowe punkty i pytanie.

W ramach jednego `gameId` pole `version` rośnie o 1 po każdej ocenie,
na początku każdej dogrywki oraz po rozłączeniu lub powrocie gracza.
Odrzucona próba, w tym duplikat, nie powoduje dodatkowej aktualizacji punktacji.

### Testy

Test w `backend/src/games/game-clock.spec.ts` sprawdza przebieg pojedynku
z dwiema dogrywkami i wynikiem 3–2. Testy w `backend/test/rooms.e2e-spec.ts`
porównują kolejne stany u obu graczy i sprawdzają, czy klient w innym
pokoju nie otrzymuje zdarzeń tego meczu.

## Wynik pojedynku

Po rozstrzygnięciu meczu backend wysyła wszystkim połączonym graczom
w pokoju ten sam wynik przez `game:finish` w namespace `/realtime`.
Serwer wysyła to zdarzenie raz dla danego `gameId`. Przy przedłużeniu
meczu gracze otrzymują `game:state` z fazą `OVERTIME`.

### Komunikacja Socket.IO

Wynik zawiera pola `game:state`, w tym ustawienia meczu oraz końcowe
punkty i liczbę prób obu graczy w `players`. Pole `phase` ma wartość
`FINISHED`, a `version` rośnie o 1. Pola `reason` i `winnerId` wskazują
powód zakończenia i zwycięzcę.

| `reason` | Warunek po zakończeniu czasu podstawowego lub dogrywki | `winnerId` |
| --- | --- | --- |
| `SCORE` | Jeden z graczy ma więcej punktów, nawet jeśli się rozłączył | Identyfikator zwycięzcy |
| `BOTH_OFFLINE` | Gracze mają tyle samo punktów i obaj są rozłączeni | `null` |
| `INACTIVITY` | Przy remisie co najmniej jeden gracz jest połączony i od 30 s lub dłużej serwer nie ocenił żadnej próby | `null` |

Pole `overtimeSeconds` to 5 s pomnożone przez liczbę dogrywek
(`overtimeCount`). Pole `totalSeconds` jest sumą `durationSeconds`
i `overtimeSeconds`. Odliczanie nie wchodzi do czasu gry.

Po zakończeniu meczu serwer odrzuca kolejne odpowiedzi z kodem
`GAME_FINISHED`. Wynik pozostaje bez zmian.

## Zapis wyniku pojedynku

Backend po wysłaniu `game:finish` zapisuje wynik w PostgreSQL, jeśli
co najmniej jeden gracz ma konto. Gdy gra dwóch gości, obaj otrzymują
wynik bez zapisu. Te same zasady obowiązują przy obu rodzajach remisu.

Serwer ustala role i powiązania z kontami przed rozpoczęciem gry.
Punkty i próby pobiera z końcowego stanu gry, łącznie z dogrywkami.
Remis prowadzący do kolejnej dogrywki nie tworzy wpisu w bazie.
Rewanż ma nowe `gameId` i zachowuje wynik poprzedniego meczu.

### Dane zakończonego pojedynku

Migracja `20261221190000_add_matches` dodaje tabele `Match`
i `MatchParticipant` oraz indeksy do wyszukiwania meczów gracza
i sortowania wyników według czasu zakończenia.

Każdy mecz ma unikalne `gameId`. Rewanż może mieć ten sam kod pokoju.
Tabela `Match` przechowuje stan `FINISHED`, poziom trudności, czas
rozpoczęcia i zakończenia, czas podstawowy, liczbę i czas dogrywek,
łączny czas gry oraz powód zakończenia. Pole `winnerRole` wskazuje
miejsce zwycięzcy (`HOST` lub `GUEST`). Przy remisie ma wartość `null`.

Backend zapisuje mecz i oba rekordy `MatchParticipant` w jednej transakcji.
Przy jej zatwierdzeniu PostgreSQL sprawdza, czy oba miejsca są zajęte,
co najmniej jeden gracz ma konto, a wynik zgadza się z punktacją.
Każdy uczestnik ma własną liczbę punktów i prób. Usunięcie konta
ustawia `userId` na `null` i zachowuje wynik obu graczy.

### Obsługa błędów

Jeśli `gameId` już istnieje, backend porównuje dane meczu i obu graczy.
Identyczny wynik uznaje za zapisany. Przy różnicy zgłasza błąd w logach
i pozostawia poprzedni wpis bez zmian.

Zdarzenie `game:finish` informuje o wyniku gry. Zapis odbywa się w tle.
Po błędzie bazy serwer ponawia transakcję po 100 ms, a po kolejnej
nieudanej próbie po 500 ms. Gracze nie otrzymują ponownie `game:finish`.
Po trzeciej nieudanej próbie serwer zapisuje błąd z `gameId` w logach.
Zatwierdzone wyniki przetrwają restart backendu. Restart przerywa
oczekujące ponowienia.

### Testy

W katalogu `backend` ustaw `DATABASE_URL` na testową bazę PostgreSQL,
zastosuj migracje i uruchom testy schematu.

```powershell
npx prisma migrate deploy
npx prisma generate
npm run test:e2e -- --runInBand match-schema
```

## Historia pojedynków

Backend udostępnia zalogowanemu graczowi do 20 ostatnich zakończonych
pojedynków przez `GET /matches/history`. Mecz pojawia się po zapisaniu
wyniku w bazie. Jeśli obaj gracze mają konta, każdy widzi wynik ze swojej
perspektywy. W meczu z gościem wpis widzi tylko uczestniczące konto.

Serwer sortuje wyniki malejąco według `finishedAt`, a przy jednakowym
czasie zakończenia malejąco według `gameId`. Każdy mecz ma jeden wpis.
Rewanż ma osobny wpis. Bez wyników serwer zwraca `[]`.
Odpowiedź `200` zawiera nagłówek `Cache-Control: no-store`.

Przykładowa odpowiedź po wygranej 3–2 w dwóch dogrywkach

```json
[
  {
    "gameId": "2e4bb9fc-4442-45b1-829c-a61b2552bcda",
    "finishedAt": "2026-12-21T18:00:40.000Z",
    "difficulty": "easy",
    "durationSeconds": 30,
    "overtimeCount": 2,
    "overtimeSeconds": 10,
    "totalSeconds": 40,
    "reason": "SCORE",
    "outcome": "WIN",
    "score": 3,
    "attempts": 3,
    "opponent": { "score": 2, "attempts": 4 }
  }
]
```

Pole `outcome` oznacza wygraną (`WIN`), przegraną (`LOSS`) lub remis
(`DRAW`). Pole `reason` wskazuje rozstrzygnięcie punktowe (`SCORE`)
lub przyczynę końcowego remisu (`BOTH_OFFLINE` albo `INACTIVITY`).
Obiekt `opponent` zawiera tylko punkty i liczbę prób rywala.

### Obsługa błędów

- `401` — brak ważnej sesji.
- `403` — próba odczytu historii z sesją gościa.

### Testy

W katalogu `backend` z testową bazą PostgreSQL po migracjach uruchom
testy pełnych pojedynków i historii treningów.

```powershell
npm run test:e2e -- --runInBand rooms training-history -t "full duel|Training history"
```

## Opuszczanie i wygasanie pokojów

Backend obsługuje zdarzenie `room:leave` w namespace `/realtime`
oraz automatyczne rozłączenie uczestnika.

Opuszczenie pokoju wymaga ważnej sesji użytkownika lub gościa.
Klient przesyła obiekt zawierający pole `code`.

### Reguły opuszczania pokoju

- Opuszczenie pokoju przez GUEST usuwa uczestnika, przywraca stan WAITING i resetuje gotowość gospodarza.
- Opuszczenie pokoju przez HOST zamyka pokój i usuwa go z pamięci backendu.
- Jawne opuszczenie pokoju w stanie PLAYING nie jest dozwolone.
- Poprawna odpowiedź zawiera `{ ok: true }`.

### Obsługa rozłączenia

Rozłączenie uczestnika powoduje ustawienie isConnected i isReady
na false, bez usuwania jego miejsca w pokoju.

Pokój w stanie READY wraca do stanu WAITING.
Rozłączenie podczas trwającej rozgrywki nie zmienia stanu PLAYING.

### Automatyczne wygasanie

Wygasłe pokoje są oznaczane jako CLOSED i usuwane z pamięci.
Informacje o usuniętych pokojach są przechowywane w kolejce
do momentu wyczyszczenia powiązanych kanałów Socket.IO.

Czyszczenie odbywa się co 60 sekund oraz przed operacjami
tworzenia, dołączania i opuszczania pokoju.

Limit nieaktywności wynosi 30 minut.
Pokoje w stanie PLAYING nie podlegają wygasaniu.

Timer jest zatrzymywany podczas zamykania modułu.

### Komunikacja Socket.IO

Backend rozsyła aktualny snapshot przez zdarzenie `room:state`
po opuszczeniu pokoju, rozłączeniu uczestnika lub wygaśnięciu pokoju.

Zamknięcie pokoju powoduje również opróżnienie kanału `room:<id>`
oraz usunięcie powiązań połączeń z pokojem.

### Zabezpieczenia

- Jedno połączenie Socket.IO może należeć do jednego pokoju pojedynku.
- Równoczesne operacje na pokoju wykonywane przez to samo połączenie są blokowane.
- Rozłączenie podczas tworzenia lub dołączania powoduje cofnięcie operacji.
- Identyfikator UUID zabezpiecza przed modyfikacją niewłaściwego pokoju po ponownym wykorzystaniu kodu.
- Błąd opuszczania kanału powoduje wymuszone rozłączenie klienta i usunięcie powiązania.

### Obsługa błędów

- ROOM_LEAVE_FAILED — nie udało się opuścić pokoju.
- ROOM_OPERATION_PENDING — operacja na pokoju jest już wykonywana.
- CLIENT_DISCONNECTED — połączenie zostało przerwane.
- ALREADY_IN_ROOM — połączenie należy już do pokoju.

### Testy

Dodano 55 testów jednostkowych RoomsService i RealtimeGateway.

Testy obejmują opuszczanie pokojów, rozłączenia, wygasanie,
czyszczenie kanałów, zarządzanie timerem, równoczesne operacje
oraz zabezpieczenia operacji asynchronicznych.

Zestaw 43 testów E2E pokojów korzysta z rzeczywistych połączeń Socket.IO.
Testy sprawdzają m.in. brak lub błędny kod, próbę wejścia trzeciej osoby
i dwukrotne wysłanie `room:join` z jednego połączenia. Przy równoczesnych
próbach zajęcia ostatniego miejsca tylko jeden gracz dołącza do pokoju.
Testy porównują potwierdzenie operacji ze stanem wysłanym przez `room:state`
i sprawdzają, czy odrzucone próby nie powodują dodatkowych emisji.

Po wyjściu gościa testy sprawdzają stan `WAITING` i obecność samego
gospodarza. Po wyjściu gospodarza sprawdzają stan `CLOSED` i opróżnienie
kanału `room:<id>`. Przy rozłączeniu każdej z ról weryfikują, czy gracz
zachowuje miejsce w pokoju.

Aby uruchomić tylko testy pokojów, wykonaj w katalogu `backend`
przy uruchomionej bazie PostgreSQL i poprawnym `DATABASE_URL`:

```powershell
npm run test:e2e -- --runInBand rooms.e2e-spec.ts
```

Testy z grupy `full duel` prowadzą dwóch klientów Socket.IO
z sesjami kont lub gości od utworzenia pokoju do zakończenia meczu.
Stała kolejność pytań i symulowany zegar pozwalają sprawdzić odpowiedzi
milisekundę przed końcem okresu, dokładnie na granicy i milisekundę po niej.

Testy porównują stany obu klientów i sprawdzają, czy serwer wysyła
`game:finish` tylko raz. Obejmują wygraną w podstawowym czasie gry,
wynik 3–2 po dwóch dogrywkach, ponowienie błędnej próby, poprawkę
i odrzucenie odpowiedzi po zakończeniu meczu. Sprawdzają też remis
po 30 sekundach bezczynności oraz wynik po rozłączeniu obu graczy.

Testy zapisu sprawdzają w PostgreSQL, czy dwie równoległe próby dają
jeden mecz i dwóch uczestników. Obejmują też konflikt wyników, wycofanie
transakcji po błędzie zapisu uczestnika, ponowienia i rewanż.

Aby uruchomić tylko tę grupę, wykonaj w tym samym katalogu

```powershell
npm run test:e2e -- --runInBand rooms.e2e-spec.ts -t "full duel" --detectOpenHandles
```

## Powrót do trwającego pojedynku

Backend obsługuje zdarzenie `game:resume` w namespace `/realtime` w fazach
`ACTIVE` i `OVERTIME`. Gracz zachowuje miejsce i rolę do końca meczu.
Zegar biegnie podczas rozłączenia. Powrót nie zeruje czasu bezczynności.

### Komunikacja Socket.IO

Po odświeżeniu strony lub utracie połączenia klient otwiera nowe połączenie
z ważną sesją tego samego użytkownika lub gościa. Wysyła `game:resume`
z polami `roomId` (wartość `id` z `room:state`) i `gameId` z `game:start`.

Serwer dołącza nowe połączenie do kanału pokoju i odbiera dostęp
poprzedniemu. Rozsyła `game:state` i `room:state`. Tylko nadawca otrzymuje
potwierdzenie `{ ok: true, room, state, question }`.

- `room` zawiera aktualny stan pokoju z rolami i stanem połączeń.
- `state` zawiera punkty i próby obu graczy, fazę oraz numer dogrywki.
  W chwili wysłania do końca okresu pozostaje `periodEndsAt - serverNow` ms.
- `question` zawiera bieżące pytanie gracza wraz z jego indeksem.
  Po trafieniu kolejne `game:question` trafia na nowe połączenie.

### Obsługa błędów

W razie odmowy serwer zwraca `{ ok: false, error: { code, message } }`.

- `INVALID_PAYLOAD` — brakuje identyfikatora, ma on błędny format lub klient przesłał dodatkowe pola.
- `UNAUTHORIZED` — sesja wygasła lub została unieważniona.
- `ALREADY_IN_ROOM` — połączenie jest już przypisane do pokoju.
- `GAME_NOT_FOUND` — serwer nie znalazł aktywnego meczu dla tego gracza i podanych identyfikatorów.
- `GAME_FINISHED` — mecz zakończył się podczas obsługi powrotu.

Rozłączenie podczas odliczania anuluje je i zeruje gotowość obu graczy.
`game:resume` nie wznawia anulowanego odliczania ani zakończonego meczu.
Stan trwającej gry jest dostępny tylko w pamięci działającego procesu.
Po restarcie backendu próba powrotu do przerwanego meczu przez
`game:resume` zwraca `GAME_NOT_FOUND`. Serwer nie zapisuje wyniku
niedokończonego pojedynku.

### Testy

Testy w `backend/test/rooms.e2e-spec.ts` sprawdzają zmianę połączenia
w czasie podstawowym oraz powrót w drugiej dogrywce przy wyniku 3–2,
z trzecim pytaniem i 2 s do końca. Testy w `backend/src/games/game-clock.spec.ts`
sprawdzają powrót podczas oceny odpowiedzi odebranej na granicy okresu.

## Przebieg pojedynku i rewanż

Backend przechowuje w pamięci jeden trwający pojedynek na UUID pokoju.
`GameLifecycle` w `backend/src/games/game-lifecycle.ts` rozdziela fazę
pojedynku od stanu pokoju.

### Reguły

Lobby i mecz korzystają ze wspólnych reguł w `backend/src/games/game-rules.ts`.
Każdy z trzech poziomów trudności można połączyć z czasem 30, 60 lub 90 s.
Wariant 120 s jest dostępny wyłącznie w treningu. Na początku odliczania
serwer zapisuje wspólne ustawienia obu graczy na cały mecz z dogrywkami.

Reguły wskazują generator pojedynczych zadań z zakresami z
`backend/src/math/math.config.ts`. Każdy gracz zaczyna od pytania numer 1.
Poprawna odpowiedź daje 1 punkt i przesuwa gracza do następnego pytania.
Po błędzie gracz otrzymuje 0 punktów i pozostaje przy tym samym pytaniu.
Liczba pytań i dogrywek jest nieograniczona.

| Zdarzenie | Faza pojedynku | Stan pokoju |
| --- | --- | --- |
| Rozpoczęcie odliczania przy dwóch gotowych i połączonych graczach | `COUNTDOWN` | `READY` |
| Rozłączenie podczas odliczania | `CANCELLED` | `WAITING` |
| Wyjście podczas odliczania | `CANCELLED` | `CLOSED` po wyjściu HOST, `WAITING` po wyjściu GUEST |
| Koniec odliczania przy zachowanej gotowości | `ACTIVE` | `PLAYING` |
| Przedłużenie gry przy remisie | `OVERTIME` | `PLAYING` |
| Rozstrzygnięcie po pełnym okresie gry | `FINISHED` | `FINISHED` |

Podczas odliczania ustawienia i deklaracje gotowości są zablokowane.
Rozłączenie anuluje odliczanie i zeruje gotowość obu graczy.
Zdarzenie końca odliczania ze starym `gameId` nie uruchomi nowego meczu.

Backend uwzględnia ocenione próby tylko w fazach `ACTIVE` i `OVERTIME`.
Po zakończeniu czasu podstawowego lub dogrywki wygrywa gracz z większą
liczbą punktów, również po rozłączeniu. Przy równej punktacji mecz kończy
się remisem, jeśli obaj gracze są rozłączeni albo przez co najmniej 30 s
żaden z nich nie wykonał ocenionej próby. Próg bezczynności jest niezależny
od czasu gry i 30-minutowego okresu wygasania pokoju w lobby.

W pozostałych przypadkach remis rozpoczyna kolejną dogrywkę trwającą 5 s.
Dogrywki zachowują punkty, próby, postęp i czas bezczynności. Powtórzenie
zdarzenia końca tego samego okresu nie przedłuża gry ponownie.
Backend zwraca wynik końcowy tylko raz.

Po zakończeniu meczu `prepareRematch` wymaga dwóch połączonych graczy.
Pokój wraca do `WAITING` i zachowuje kod, role oraz ustawienia.
Przed odliczaniem HOST może zmienić ustawienia rewanżu. Obaj gracze
ponownie zgłaszają gotowość. Rewanż otrzymuje nowe `gameId` i `sequenceId`.
Każdy gracz zaczyna od pierwszego pytania z zerowym wynikiem i liczbą prób.

### Testy

W katalogu `backend` uruchom testy reguł i maszyny stanów poleceniem

```powershell
npm test -- --runInBand game-rules.spec.ts game-lifecycle.spec.ts
```

### Ograniczenia

Maszyna stanów przyjmuje zdarzenia przekazane przez kod serwera.
Sama nie mierzy czasu ani nie wysyła zdarzeń Socket.IO.