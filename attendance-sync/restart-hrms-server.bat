@echo off
title Restart HRMS backend
rem Stops the HRMS API; its "HRMS-Server" task loop starts it again on the
rem current build within ~10 s. The attendance agent is not touched.
net session >nul 2>&1 || (echo Needs admin: right-click ^> Run as administrator. & pause & exit /b 1)
echo Stopping HRMS backend...
powershell -NoProfile -Command "$p = Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ? { $_.CommandLine -match 'dist/main.js' }; if ($p) { $p | %% { Stop-Process -Id $_.ProcessId -Force } } else { 'It was not running.' }"
echo Waiting for it to start again...
powershell -NoProfile -Command "for ($i=0; $i -lt 40; $i++) { Start-Sleep 3; if ((Test-NetConnection 127.0.0.1 -Port 3000 -WarningAction SilentlyContinue).TcpTestSucceeded) { Write-Host 'HRMS backend is running again.' -ForegroundColor Green; exit 0 } }; Write-Host 'Not up after 2 minutes - check the HRMS Server live log window.' -ForegroundColor Red; exit 1"
echo.
echo If the attendance agent window looks stuck, click it and press Esc.
pause
