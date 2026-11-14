@echo off
cd /d "%~dp0"
python -m pip install --user uv
for /f "delims=" %%i in ('python -c "import sysconfig,os;print(os.path.join(sysconfig.get_path('scripts','nt_user'),'uv.exe'))"') do set UV=%%i
set UV_PYTHON_INSTALL_DIR=%~dp0.python
"%UV%" venv --python 3.12 .venv
"%UV%" pip install --python .venv\Scripts\python.exe piper-tts fastapi "uvicorn[standard]"
.venv\Scripts\python.exe -m piper.download_voices pl_PL-darkman-medium --data-dir voices
echo Gotowe. Uruchom start.bat
pause
