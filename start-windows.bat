@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo Tunga AI — BİLSEM ^& Teknofest Yerel Başlatıcı (Windows)
echo -------------------------------------------------------

where node >nul 2>nul
if errorlevel 1 (
  echo Hata: Node.js bulunamadı. Lütfen Node.js 20+ kurun: https://nodejs.org
  pause
  exit /b 1
)

set "AUTO_APPLY=1"
set "AUTO_CHECK=1"
if exist ".update-config.json" (
  findstr /c:"\"autoApplyOnLaunch\": false" ".update-config.json" >nul 2>nul && set "AUTO_APPLY=0"
  findstr /c:"\"autoApplyOnLaunch\":false" ".update-config.json" >nul 2>nul && set "AUTO_APPLY=0"
  findstr /c:"\"autoCheckOnLaunch\": false" ".update-config.json" >nul 2>nul && set "AUTO_CHECK=0"
  findstr /c:"\"autoCheckOnLaunch\":false" ".update-config.json" >nul 2>nul && set "AUTO_CHECK=0"
)

if "%AUTO_CHECK%"=="1" if exist ".git" (
  where git >nul 2>nul
  if not errorlevel 1 (
    for /f "tokens=*" %%b in ('git rev-parse --abbrev-ref HEAD 2^>nul') do set "BRANCH=%%b"
    if not defined BRANCH set "BRANCH=main"
    git remote get-url origin >nul 2>nul
    if not errorlevel 1 (
      echo 0/3 Güncellemeler kontrol ediliyor...
      git fetch --quiet origin %BRANCH% >nul 2>nul
      if not errorlevel 1 (
        for /f "tokens=*" %%c in ('git rev-list --count HEAD..origin/%BRANCH% 2^>nul') do set "BEHIND=%%c"
        if not defined BEHIND set "BEHIND=0"
        if not "%BEHIND%"=="0" if "%AUTO_APPLY%"=="1" (
          echo     %BEHIND% yeni güncelleme bulundu, otomatik indiriliyor...
          git pull --ff-only origin %BRANCH% || echo     Uyarı: Hızlı güncelleme uygulanamadı, mevcut sürümle devam ediliyor.
        )
      )
    )
  )
)

set "CURRENT_HASH=nohash"
for /f "usebackq tokens=*" %%h in (`powershell -NoProfile -Command "$s=''; if(Test-Path 'package.json'){$s+=Get-Content 'package.json' -Raw}; if(Test-Path 'package-lock.json'){$s+=Get-Content 'package-lock.json' -Raw}; $b=[Text.Encoding]::UTF8.GetBytes($s); ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($b))).Replace('-','').ToLower()"`) do set "CURRENT_HASH=%%h"

set "SAVED_HASH="
if exist ".deps-hash" set /p SAVED_HASH=<".deps-hash"

if not exist "node_modules" (
  echo 1/3 Paketler kuruluyor (npm install)...
  call npm install --no-audit --no-fund
  if errorlevel 1 pause & exit /b 1
  echo %CURRENT_HASH%>".deps-hash"
) else if not "%CURRENT_HASH%"=="%SAVED_HASH%" (
  echo 1/3 Paketler güncelleniyor (npm install)...
  call npm install --no-audit --no-fund
  if errorlevel 1 pause & exit /b 1
  echo %CURRENT_HASH%>".deps-hash"
) else (
  echo 1/3 Paketler güncel (npm install atlandı).
)

echo 2/3 Uygulama derleniyor (npm run build)...
call npm run build
if errorlevel 1 pause & exit /b 1

echo 3/3 Yerel sunucu başlatılıyor: http://localhost:3000
start "" cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:3000"

:run_loop
set "NODE_ENV=production"
call npm start
set "EXIT_CODE=%ERRORLEVEL%"
if "%EXIT_CODE%"=="75" (
  echo -------------------------------------------------------
  echo Güncelleme uygulandı, Tunga AI yeniden başlatılıyor...
  for /f "usebackq tokens=*" %%h in (`powershell -NoProfile -Command "$s=''; if(Test-Path 'package.json'){$s+=Get-Content 'package.json' -Raw}; if(Test-Path 'package-lock.json'){$s+=Get-Content 'package-lock.json' -Raw}; $b=[Text.Encoding]::UTF8.GetBytes($s); ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($b))).Replace('-','').ToLower()"`) do echo %%h>".deps-hash"
  goto run_loop
)
exit /b %EXIT_CODE%
