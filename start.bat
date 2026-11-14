@echo off
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  echo Brak srodowiska. Uruchom najpierw instaluj.bat
  pause & exit /b 1
)
.venv\Scripts\python.exe server.py
pause
