@echo off
rem Starts the game's dev server on port 5173 and opens it in your browser.
rem Saves live with the address, so this always uses http://localhost:5173.
title Wexley Space Corporation
cd /d "%~dp0"

where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed, or npm is not on the PATH.
  echo Install it from https://nodejs.org and try again.
  pause
  exit /b 1
)

if not exist node_modules (
  echo First run: installing packages...
  call npm ci
  if errorlevel 1 (
    echo Installing packages failed.
    pause
    exit /b 1
  )
)

rem Already running? Just open it, rather than starting a second copy on another port.
curl -s -o nul http://localhost:5173/ >nul 2>nul
if not errorlevel 1 (
  echo The game is already running. Opening it in your browser.
  start "" http://localhost:5173/
  timeout /t 3 >nul
  exit /b 0
)

echo Starting Wexley Space Corporation. Close this window to stop the game.
echo.
call npm run dev -- --port 5173 --strictPort --open
pause
