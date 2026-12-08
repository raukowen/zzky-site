@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo ================================================
echo   ZZKY.XYZ - Tek Tikla GitHub Yayin Araci
echo ================================================
echo.

rem 1. Python bul
set "PY_CMD="
where py >nul 2>nul && set "PY_CMD=py -3"
if not defined PY_CMD (
  where python >nul 2>nul && set "PY_CMD=python"
)
if not defined PY_CMD (
  if exist "D:\Comfy-Desktop\ComfyUI-Installs\ComfyUI\standalone-env\python.exe" (
    set "PY_CMD=D:\Comfy-Desktop\ComfyUI-Installs\ComfyUI\standalone-env\python.exe"
  )
)

if defined PY_CMD (
  echo [1/3] Site hazirlaniyor ve dogrulaniyor...
  %PY_CMD% siteyi_hazirla.py
  if errorlevel 1 (
    echo.
    echo HATA: Site hazirlanamadi. Yayin iptal edildi.
    pause
    exit /b 1
  )
  %PY_CMD% siteyi_dogrula.py
  if errorlevel 1 (
    echo.
    echo HATA: Yayin kontrolu basarisiz. Yayin iptal edildi.
    pause
    exit /b 1
  )
) else (
  echo [1/3] Uyari: Yerel Python bulunamadi; dogrudan GitHub Actions derlemesine gonderiliyor...
)

rem 2. Git bul (PATH veya GitHub Desktop icinden)
set "GIT_EXE="
where git >nul 2>nul && set "GIT_EXE=git"
if not defined GIT_EXE (
  for /d %%D in ("%LOCALAPPDATA%\GitHubDesktop\app-*") do (
    if exist "%%~fD\resources\app\git\cmd\git.exe" (
      set "GIT_EXE=%%~fD\resources\app\git\cmd\git.exe"
    )
  )
)
if not defined GIT_EXE (
  echo HATA: Git bulunamadi. GitHub Desktop veya Git kurulu olmalidir.
  pause
  exit /b 1
)

echo.
echo [2/3] Degisiklikler kontrol ediliyor...
"%GIT_EXE%" add -A
"%GIT_EXE%" diff --cached --quiet
if %errorlevel%==0 (
  echo Gonderilecek yeni degisiklik yok. Site zaten guncel.
  echo.
  pause
  exit /b 0
)

"%GIT_EXE%" status -s
echo.
set "MSG="
set /p "MSG=Guncelleme notu yazin (bos birakip Enter'a basarsaniz otomatik tarih yazilir): "
if "!MSG!"=="" (
  for /f %%T in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd_HH-mm"') do set "STAMP=%%T"
  set "MSG=Site guncellemesi (!STAMP!)"
)

echo.
echo [3/3] GitHub'a gonderiliyor...
"%GIT_EXE%" commit -m "!MSG!"
if errorlevel 1 (
  echo HATA: Commit islemi basarisiz oldu.
  pause
  exit /b 1
)

"%GIT_EXE%" push origin main
if errorlevel 1 (
  echo HATA: GitHub'a gonderilemedi. Internet baglantinizi veya GitHub oturumunuzu kontrol edin.
  pause
  exit /b 1
)

echo.
echo ================================================
echo   BASARILI! Degisiklikler GitHub'a gonderildi.
echo   GitHub Actions 1-2 dakika icinde zzky.xyz
echo   adresini otomatik olarak guncelleyecektir.
echo ================================================
echo.
pause
