# Ruchomy portret

Obraz w stylu „Harry'ego Pottera”: portret oddycha, mruga, rusza głową i mówi tekstem, który Mistrz Gry wpisuje na telefonie.
Wszystko działa lokalnie i za darmo.

## Uruchomienie

1. Pierwszy raz: `instaluj.bat` (Python 3.12 w folderze projektu, Piper TTS, polski głos `darkman`).
2. `start.bat`, a serwer wypisze adresy.
3. Na komputerze z monitorem/TV otwórz `http://localhost:8765/portret`, kliknij ekran (odblokowuje dźwięk), klawisz **F** to pełny ekran.
4. Na telefonie (ta sama sieć Wi-Fi) otwórz adres panelu wypisany przez serwer, `http://<IP-komputera>:8765/panel`.
   Przy pierwszym starcie Windows zapyta o zaporę: zezwól na sieć prywatną.

## Tryb Improwizacja (lokalne AI)

Jednorazowo: `instaluj_ai.bat`. Pobiera przenośną Ollamę i model Bielik 11B v3.1 (6,7 GB) do folderu projektu,
bez instalacji w systemie. Potem `start.bat` sam uruchamia model w tle.

W panelu przełącz na **Improwizacja**:
- **🎭 Reżyseria**: polecenie, którego gracze nie słyszą, np. „Gracz w czerwonej bluzie skłamał, wyśmiej go”.
- **🗣 Gracz mówi**: wpisujesz, co gracz powiedział do obrazu, a postać odpowiada.
- **Najpierw pokaż mi tekst**: odpowiedź trafia do pola tekstowego. Poprawiasz ją i dopiero wtedy obraz ją mówi.
- Postać pamięta ostatnie wymiany, a przycisk „wyczyść” kasuje pamięć. Kim jest postać, ustawiasz w sekcji „Postać”.
- **Wiedza postaci** (sekcja „Postać”, plik `postac.json`) to biografia w krótkich punktach. Model trzyma się tych faktów.
  Ważne: punkty, nie proza. Każde dodatkowe zdanie spowalnia odpowiedzi. Około 3–4 tys. znaków to rozsądny limit dla GTX 1070.

Obraz zaczyna mówić, gdy tylko gotowe jest pierwsze zdanie, a kolejne dogrywa po kolei. Na GTX 1070 pierwsze słowa
padają po około 2–3 s, a w tym czasie obraz robi minę zamyślenia. Odpowiedź ma najwyżej 3 zdania.
Przy pierwszym uruchomieniu model wczytuje się do karty graficznej około 30 s.

Model można zmienić w sekcji „Postać”. Bielik 4.5B jest około 3 razy szybszy, ale gorzej trzyma się roli
(dopisuje didaskalia i gwiazdki), więc domyślny jest 11B.

## Nowy portret

Podmień `web/assets/portret.webp` (najlepiej twarz na wprost, usta zamknięte, ~2048 px szerokości, proporcje 16:9),
a potem otwórz `http://localhost:8765/portret?kalibracja=1`, przeciągnij kropki na oczy, kąciki ust, nos, brodę i czubek głowy,
dobierz rozmiar oka suwakami (przycisk „Mrugnij” pomaga) i kliknij **Zapisz**.

## Stream (OBS)

Źródło „Przeglądarka” z adresem `http://localhost:8765/portret?autostart=1`, 1920×1080, 30 kl./s,
zaznacz „Steruj dźwiękiem przez OBS”. Kodowanie: NVENC H.264, ~6000 kbps.

Parametry adresu: `?fps=30` (domyślnie), `?h=1080` (wysokość renderu), `?autostart=1` (bez kliknięcia).

## Pliki

- `server.py`: serwer (WebSocket, synteza mowy Piper, zapis ustawień)
- `web/portret.*`: ekran obrazu (WebGL, cała animacja w jednym shaderze)
- `web/panel.*`: panel MG
- `kwestie.json`: gotowe kwestie, `ustawienia.json`: ustawienia głosu, `cache/`: wygenerowane nagrania
