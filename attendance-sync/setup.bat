@echo off
REM One-time setup on the Windows node. Right-click -> Run as administrator.
REM Installs dependencies, adds the Attendance Agent to startup + desktop, removes old tasks.
title Attendance Agent setup
cd /d "%~dp0"
net session >nul 2>&1
if errorlevel 1 (
  echo Please right-click setup.bat and choose "Run as administrator".
  pause
  exit /b 1
)
if not exist ".env" (
  echo [ERROR] .env not found. Copy .env.example to .env and fill it in first.
  pause
  exit /b 1
)
call npm install --omit=dev --no-audit --no-fund
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install-agent.ps1"
pause
