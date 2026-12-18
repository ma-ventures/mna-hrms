@echo off
REM Opens the attendance agent window. Uses Windows Terminal when it is in C:\Tools\terminal-*
REM (portable build; it can show the punch cards' face photos as real Sixel images), otherwise
REM the classic console. The Startup/Desktop shortcuts, the watchdog and start-agent-now.ps1
REM all open the agent through this file.
setlocal
set "WT="
for /d %%D in ("C:\Tools\terminal-*") do if exist "%%D\wt.exe" set "WT=%%D\wt.exe"
if defined WT (
  start "" "%WT%" --maximized --title "Attendance Sync" -d "%~dp0." cmd /K "%~dp0run-agent.bat"
) else (
  start "Attendance Agent" "%~dp0run-agent.bat"
)
