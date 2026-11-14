@echo off
rem Instaluje przenosna Ollame i polski model Bielik w folderze projektu (bez instalacji w systemie).
cd /d "%~dp0"
if not exist ollama\ollama.exe (
  echo Pobieram Ollame...
  powershell -NoProfile -Command "$ProgressPreference='SilentlyContinue'; Invoke-WebRequest https://github.com/ollama/ollama/releases/latest/download/ollama-windows-amd64.zip -OutFile ollama.zip; Expand-Archive ollama.zip -DestinationPath ollama -Force; Remove-Item ollama.zip"
)
set OLLAMA_HOST=127.0.0.1:11435
set OLLAMA_MODELS=%~dp0models
start "" /b ollama\ollama.exe serve
timeout /t 3 >nul
ollama\ollama.exe pull SpeakLeash/bielik-11b-v3.1-instruct:Q4_K_M
echo Gotowe. Zamknij to okno i uruchom start.bat
pause
