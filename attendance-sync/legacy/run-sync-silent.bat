@echo off
REM LEGACY: reads CP TAMs SQL Server on the HR laptop. Replaced by run-agent.bat.
cd /d "%~dp0.."
node --env-file=.env legacy\sync.mjs --once >> "%~dp0..\sync.log" 2>&1
