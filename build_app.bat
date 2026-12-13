@echo off
REM Build DocFiller.exe with PyInstaller.
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  echo Create the virtual environment first: python -m venv .venv
  exit /b 1
)
.venv\Scripts\python.exe -m pip install -q pyinstaller pywebview
.venv\Scripts\python.exe build_assets.py
.venv\Scripts\pyinstaller.exe --onefile --windowed --noconfirm --name DocFiller main.py
echo.
echo Built dist\DocFiller.exe
