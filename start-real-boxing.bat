@echo off
setlocal
title REAL BOXING Launcher
set "PROJECT_DIR=%~dp0"
if "%PROJECT_DIR:~-1%"=="\" set "PROJECT_DIR=%PROJECT_DIR:~0,-1%"
set "PORT=5173"
set "URL=http://localhost:%PORT%"

if not exist "%PROJECT_DIR%\package.json" (
  echo [REAL BOXING] Project folder not found: %PROJECT_DIR%
  echo Please make sure the project folder has not been moved or renamed.
  pause
  exit /b 1
)

cd /d "%PROJECT_DIR%"

call :isup
if not errorlevel 1 (
  echo [REAL BOXING] Server is already running. Opening browser...
  start "" "%URL%"
  exit /b 0
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [REAL BOXING] Node.js not found. Please install Node.js and try again.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [REAL BOXING] First run: installing dependencies, please wait...
  call npm install
  if errorlevel 1 (
    echo [REAL BOXING] npm install failed. Check your network and try again.
    pause
    exit /b 1
  )
)

echo [REAL BOXING] Starting local server at %URL% ...
start "REAL BOXING Server" /min /d "%PROJECT_DIR%" cmd /k "npm run dev -- --port %PORT% --strictPort"

set /a TRIES=0
:wait
set /a TRIES+=1
call :isup
if not errorlevel 1 goto open
if %TRIES% GEQ 30 (
  echo [REAL BOXING] Server did not start in time. Check the minimized "REAL BOXING Server" window for errors.
  pause
  exit /b 1
)
ping -n 2 127.0.0.1 >nul
goto wait

:open
start "" "%URL%"
echo [REAL BOXING] Game page opened: %URL%
echo Keep the minimized "REAL BOXING Server" window open while playing. Close it to stop the server.
ping -n 3 127.0.0.1 >nul
exit /b 0

:isup
netstat -ano | findstr /R /C:":%PORT% .*LISTENING" >nul 2>nul
exit /b %errorlevel%
