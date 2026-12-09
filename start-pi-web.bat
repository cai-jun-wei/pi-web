@echo off
setlocal
rem Pi Web development start for Windows.
rem Address: http://127.0.0.1:30141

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
  echo [pi-web] port 30141 is already in use. Waiting for http://127.0.0.1:30141
  node -e "const {waitForFirstPage,openInBrowser}=require('./bin/browser-opener'); waitForFirstPage('http://127.0.0.1:30141/',{timeoutMs:15000}).then(ready=>{if(!ready){console.error('[pi-web] Port 30141 is occupied but the page is not responding.');process.exit(1);}openInBrowser('http://127.0.0.1:30141/');});"
  if errorlevel 1 (
    pause
    exit /b 1
  )
  exit /b 0
)

if not exist "node_modules\" (
  echo [pi-web] node_modules missing, running npm install...
  call npm install
  if errorlevel 1 (
    echo [pi-web] npm install failed.
    pause
    exit /b 1
  )
)

echo [pi-web] starting http://127.0.0.1:30141
echo [pi-web] Keep this window open while using Pi Web. Press Ctrl+C to stop.
echo [pi-web] The browser will open after the page is ready.
start "" /b node -e "const {waitForFirstPage,openInBrowser}=require('./bin/browser-opener'); waitForFirstPage('http://127.0.0.1:30141/',{timeoutMs:120000}).then(ready=>{if(ready)openInBrowser('http://127.0.0.1:30141/');else console.error('[pi-web] The page did not respond within 120 seconds. Check the server output.');});"
call npm run dev
set "exitCode=%ERRORLEVEL%"
if not "%exitCode%"=="0" (
  echo [pi-web] startup failed with exit code %exitCode%.
  pause
)
exit /b %exitCode%
