@echo off
rem Keeps the HRMS API running on this node (restarts it if it stops).
rem Started at boot by the "HRMS-Server" scheduled task.
set "SERVER_DIR=C:\Users\admin\Desktop\MarkAnthony\mna-hrms\server"
set "LOG=C:\attendance-sync\logs\hrms-server.log"
if not exist "C:\attendance-sync\logs" mkdir "C:\attendance-sync\logs"
cd /d "%SERVER_DIR%"
:loop
for %%F in ("%LOG%") do if %%~zF GTR 20000000 move /y "%LOG%" "%LOG%.old" >nul
echo [%date% %time%] starting HRMS server >> "%LOG%"
node --env-file=.env dist/main.js >> "%LOG%" 2>&1
echo [%date% %time%] HRMS server stopped (exit %errorlevel%), restarting in 10s >> "%LOG%"
ping -n 11 127.0.0.1 >nul
goto loop
