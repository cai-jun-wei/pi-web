@echo off
setlocal
rem Pi Web production start for Windows.
rem Address: http://127.0.0.1:30141
rem Run start-pi-web.bat --rebuild after updating source code or dependencies.

cd /d "%~dp0" || exit /b 1

where node >nul 2>&1
if errorlevel 1 (
  echo [pi-web] Node.js not found. Install Node.js 22.19.0 or newer and reopen this script.
  pause
  exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
  echo [pi-web] npm not found. Check your Node.js installation and PATH.
  pause
  exit /b 1
)

powershell.exe -NoProfile -Command "if (Get-NetTCPConnection -LocalPort 30141 -State Listen -ErrorAction SilentlyContinue) { exit 0 }; exit 1" >nul 2>&1
if not errorlevel 1 (
  echo [pi-web] Port 30141 is already in use.
  echo [pi-web] Close the existing Pi Web server window, then run this script again.
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo [pi-web] node_modules missing, running npm install...
  call npm install --include=dev
  if errorlevel 1 (
    echo [pi-web] npm install failed.
    pause
    exit /b 1
  )
)

if /i "%~1"=="--rebuild" goto build
if exist ".next\BUILD_ID" goto start

:build
echo [pi-web] Building production files. The first build may take several minutes...
call npm run build
if errorlevel 1 (
  echo [pi-web] Production build failed. Fix the errors above and run this script again.
  pause
  exit /b 1
)

:start
set "NODE_ENV=production"
echo [pi-web] Starting production server at http://127.0.0.1:30141
echo [pi-web] Keep this window open while using Pi Web. Press Ctrl+C to stop.
echo [pi-web] The browser will open after the page is ready.
node bin\pi-web.js --port 30141 --hostname 127.0.0.1
set "exitCode=%ERRORLEVEL%"
if not "%exitCode%"=="0" (
  echo [pi-web] startup failed with exit code %exitCode%.
  pause
)
exit /b %exitCode%
