@echo off
REM Read-only device check (debug). Prints the punches the agent would upload;
REM sends nothing. Waits if the agent is talking to the device at the same moment.
title Biometric device check (read-only)
cd /d "%~dp0.."
if not exist "node_modules\ws" (
  echo Installing dependencies...
  call npm install --omit=dev --no-audit --no-fund
)
node --env-file=.env tools\device-sync.mjs %*
echo.
if errorlevel 1 (echo DEVICE READ FAILED - is this PC on Markanthony_Digital and the device on?) else (echo Device read OK.)
pause
