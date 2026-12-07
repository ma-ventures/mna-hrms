@echo off
cd /d "%~dp0"
if not exist "node_modules" (
  echo Installing dependencies...
  call npm install
)
echo Running CPTAMS -> HRMS sync...
node --env-file=.env sync.mjs --once
pause
