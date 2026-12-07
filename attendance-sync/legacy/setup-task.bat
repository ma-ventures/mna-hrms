@echo off
REM LEGACY: schedules the CP TAMs SQL Server sync on the HR laptop. Do not use on the
REM Windows node; the attendance agent (run-agent.bat) replaces it.
cd /d "%~dp0.."
if not exist "node_modules" call npm install
schtasks /Create /F /TN "CPTAMS-HRMS-Sync" /TR "\"%~dp0run-sync-silent.bat\"" /SC MINUTE /MO 15 /RL HIGHEST
echo Done! Task "CPTAMS-HRMS-Sync" will run every 15 minutes.
pause
