@echo off
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel%==0 (
  py -3 siteyi_izle.py
) else (
  python siteyi_izle.py
)
pause
