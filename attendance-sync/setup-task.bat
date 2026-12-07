@echo off
cd /d "%~dp0"
if not exist "node_modules" (
  echo Installing dependencies...
  call npm install
)
echo Creating Windows Task Scheduler job (runs every 15 minutes)...
schtasks /Create /F /TN "CPTAMS-HRMS-Sync" /TR "\"%~dp0run-sync-silent.bat\"" /SC MINUTE /MO 15 /RL HIGHEST
echo Done! Task "CPTAMS-HRMS-Sync" will run every 15 minutes.
pause
