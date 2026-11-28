# Ruchomy portret

Obraz w stylu „Harry'ego Pottera”: portret oddycha, mruga, rusza głową i mówi tekstem, który Mistrz Gry wpisuje na telefonie.
Wszystko działa lokalnie i za darmo.

## Uruchomienie

1. Pierwszy raz: `instaluj.bat` (Python 3.12 w folderze projektu, Piper TTS, polski głos `darkman`).
2. `start.bat`, a serwer wypisze adresy.
3. Na komputerze z monitorem/TV otwórz `http://localhost:8765/portret`, kliknij ekran (odblokowuje dźwięk), klawisz **F** to pełny ekran.
4. Na telefonie (ta sama sieć Wi-Fi) otwórz adres panelu wypisany przez serwer, `http://<IP-komputera>:8765/panel`.
   Przy pierwszym starcie Windows zapyta o zaporę: zezwól na sieć prywatną.
4. Aby przeładować serwer bez zamykania okna konsoli, wpisz w nim `reset` i naciśnij Enter. Po ponownym starcie
   użyj Ctrl+F5 na panelu i ekranie portretu, jeśli przeglądarka trzyma stare pliki.

## Tryb Improwizacja (lokalne AI)

Jednorazowo: `instaluj_ai.bat`. Pobiera przenośną Ollamę i szybki model Bielik 4.5B Q8 (około 5 GB) do folderu projektu,
bez instalacji w systemie. Potem `start.bat` sam uruchamia model w tle.

W panelu przełącz na **Improwizacja**:
- **🎭 Reżyseria**: polecenie, którego gracze nie słyszą, np. „Gracz w czerwonej bluzie skłamał, wyśmiej go”.
- **🗣 Gracz mówi**: wpisujesz, co gracz powiedział do obrazu, a postać odpowiada.
- **Najpierw pokaż mi tekst**: odpowiedź trafia do pola tekstowego. Poprawiasz ją i dopiero wtedy obraz ją mówi.
- Postać pamięta dwie ostatnie wymiany, a przycisk „wyczyść” kasuje pamięć. Kim jest postać i jak się zachowuje, ustawiasz w sekcji „Postać”.
- **Wiedza postaci** (sekcja „Postać”, plik `postac.json`) jest dołączana tylko wtedy, gdy pytanie dotyczy jej przeszłości; do kontekstu trafia maksymalnie 900 znaków.
- Sekcja **Gawędziarz · baza wiedzy w 12 kategoriach** pozwala rozwijać osobne działy biografii, magii, radia, relacji i świata. Do pytania automatycznie dobierane są najwyżej dwie pasujące kategorie.
- Odpowiedź powstaje w jednym przebiegu modelu i może składać się z maksymalnie 12 kolejnych części głosowych. Zwykle używa tylko tych beatów, których wymaga rozmowa; pierwsza część jest krótka, a dalsze dopowiadają sedno, wyjaśnienie, przykład lub anegdotę.

Obraz zaczyna mówić, gdy tylko gotowe jest pierwsze zdanie, a kolejne dogrywa po kolei. Na GTX 1070 pierwsze słowa
padają po około 2–3 s, a w tym czasie obraz robi minę zamyślenia. Odpowiedź ma najwyżej 3 zdania.
Przy pierwszym uruchomieniu model wczytuje się do karty graficznej około 30 s.

Domyślny Bielik 4.5B Q8 odpowiada szybciej na komputerach z ograniczoną pamięcią GPU. Jeśli masz zainstalowany
Bielik 11B Q4, możesz przełączyć się na niego w sekcji „Postać”; zwykle pisze subtelniej, ale generuje wolniej.

## Kominek i sen

W tle obrazu trzaska kominek, a przy nastroju **Sen** portret oddycha głębiej, czasem się wierci, przysypia i podrywa
głowę, mlaska i chrapie seriami przy wdechu. Głośność ustawiasz suwakami **Kominek** i **Chrapanie** w panelu (0 = wyłączone).
Własne nagrania wrzuć do `web/assets/dzwieki/kominek` (jedno zapętlone) i `web/assets/dzwieki/chrapanie`
(kilka krótkich, losowane bez powtórzeń pod rząd). Bez plików oba dźwięki są generowane w przeglądarce.
Po dodaniu plików odśwież ekran portretu.

## Przerywniki nagrane Twoim głosem

Teksty są w `przerywniki.md` (12 kategorii), nagrywasz je na stronie `/nagrania` (link w panelu). AI może zacząć
odpowiedź znacznikiem kategorii, np. `{namysl}` – portret od razu odtwarza losowe nagranie z tej kategorii
(bez obniżania tonu), a resztę mówi Piper. Serwer pilnuje, by to samo nagranie nie powtórzyło się pod rząd
i by przerywnik nie padał w każdej odpowiedzi. Kategorie bez nagrań są dla AI niewidoczne. W Suflerze możesz
pisać `{namysl} reszta tekstu`, a w panelu są szybkie przyciski z losowym nagraniem z kategorii.

## Gemini Flash (chmura, domyślnie)

Improwizację domyślnie układa Google Gemini Flash: duży model w chmurze, odpowiada w ułamku sekundy
i nie obciąża karty graficznej, więc nie walczy z OBS-em. Darmowy klucz utworzysz na
[aistudio.google.com/apikey](https://aistudio.google.com/apikey), a potem wklej go w panelu (sekcja „Postać” →
„Klucz Gemini” → „Zapisz i sprawdź klucz”). Klucz trafia do lokalnego pliku `gemini.json`, wykluczonego z gita.
Bez klucza, bez internetu albo po wyczerpaniu darmowego limitu portret sam przełącza się na lokalnego Bielika,
a panel pokazuje komunikat. Uwaga: przy Gemini treść rozmów i komentarzy z czatu trafia do Google.

Serwer i lokalna Ollama działają z wysokim priorytetem procesora, żeby głos nie czekał za OBS-em.
Na karcie graficznej Windows nie pozwala nadać priorytetu modelowi AI – stąd przejście na chmurę.

## Twitch: odpowiedzi portretu na czat

Portret może czytać wiadomości Twitcha i odpowiadać na nie głosem na streamie. Komputer musi być włączony,
serwer `start.bat` uruchomiony, a ekran portretu podłączony. W panelu rozwiń **Twitch · głosowe odpowiedzi na czat**,
wpisz nazwę kanału, login konta powiązanego z tokenem i OAuth token z uprawnieniem `chat:read`, a następnie
wybierz **Zapisz i połącz**. Nie trzeba otwierać portu w routerze ani wystawiać serwera do internetu.

Token IRC wymaga konta OAuth Twitcha oraz scope `chat:read`; oficjalne wymagania i połączenie są opisane w
[dokumentacji Twitch IRC](https://dev.twitch.tv/docs/chat/irc/) i [dokumentacji autoryzacji Twitcha](https://dev.twitch.tv/docs/chat/authenticating/).
Nazwa użytkownika musi odpowiadać kontu, które wydało token. Token jest zapisywany w lokalnym pliku `twitch.json`,
wykluczonym z gita. Wiadomości są wypowiadane przez portret, nie są publikowane jako tekst w czacie.

Portret pomija komendy zaczynające się od `!` oraz własne wiadomości. Czyta jedną odpowiedź naraz; kolejka ma limit
5 wiadomości, a przy pełnej kolejce najstarszy komentarz zostaje pominięty. Status połączenia i liczba oczekujących
wiadomości są widoczne w panelu. Polecenia Mistrza Gry mają pierwszeństwo: komentarze czekają do końca wypowiedzi
portretu i nie nadpisują tekstu ani komunikatów w panelu MG. Komentarze wysłane w krótkiej serii są łączone w jedną
wypowiedź: postać prosi widzów o kolejność, wybiera pytanie, streszcza je i odpowiada. **Rozłącz** zatrzymuje nasłuch
i odrzuca oczekujące komentarze.

## Nowy portret

Podmień `web/assets/portret.webp` (najlepiej twarz na wprost, usta zamknięte, ~2048 px szerokości, proporcje 16:9),
a potem otwórz `http://localhost:8765/portret?kalibracja=1`, przeciągnij kropki na oczy, kąciki ust, nos, brodę i czubek głowy,
dobierz rozmiar oka suwakami (przycisk „Mrugnij” pomaga) i kliknij **Zapisz**.

## Stream (OBS)

Źródło „Przeglądarka” z adresem `http://localhost:8765/portret?autostart=1`, 1920×1080, 30 kl./s,
zaznacz „Steruj dźwiękiem przez OBS”. Po każdym przeładowaniu otwórz **Interakcję** źródła w OBS i kliknij
portret, aby odblokować audio wymagające gestu użytkownika. W zwykłym oknie Chrome kliknij widoczny komunikat
„Kliknij, aby włączyć dźwięk”. Kodowanie: NVENC H.264, ~6000 kbps.

Parametry adresu: `?fps=30` (domyślnie), `?h=1080` (wysokość renderu), `?autostart=1` (bez kliknięcia).

## Pliki

- `server.py`: serwer (WebSocket, synteza mowy Piper, zapis ustawień)
- `web/portret.*`: ekran obrazu (WebGL, cała animacja w jednym shaderze)
- `web/panel.*`: panel MG
- `kwestie.json`: gotowe kwestie, `ustawienia.json`: ustawienia głosu, `cache/`: wygenerowane nagrania
