@echo off
REM LEGACY: reads CP TAMs SQL Server on the HR laptop. Replaced by run-agent.bat.
cd /d "%~dp0.."
if not exist "node_modules" call npm install
echo Running legacy CPTAMS -> HRMS sync...
node --env-file=.env legacy\sync.mjs --once
pause
