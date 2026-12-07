@echo off
REM Attendance agent (biometric -> HRMS). Visible window: every log line shows here
REM and in logs\agent-YYYY-MM-DD.log. Keys: S = sync now, F = full resync, Q = quit.
title Attendance Agent - Biometric to HRMS
cd /d "%~dp0"
REM A click inside a console with QuickEdit on freezes the agent until Enter/Esc,
REM so turn QuickEdit off for this window.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\disable-quickedit.ps1"
if not exist "node_modules\ws" (
  echo Installing dependencies...
  call npm install --omit=dev --no-audit --no-fund
)
:loop
node --env-file=.env src\agent.mjs
set "CODE=%errorlevel%"
if "%CODE%"=="0" exit /b 0
if "%CODE%"=="3" (
  echo Another agent window is already running. This window will close.
  ping -n 9 127.0.0.1 >nul
  exit /b 0
)
echo.
echo Agent stopped unexpectedly (exit code %CODE%). Restarting in 10 seconds... close this window to stop.
REM ping instead of "timeout": timeout needs keyboard input and can stall.
ping -n 11 127.0.0.1 >nul
goto loop
