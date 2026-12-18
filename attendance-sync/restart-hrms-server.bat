@echo off
title Restart HRMS backend
rem Stops the HRMS API; its "HRMS-Server" task loop starts it again on the
rem current build within ~10 s. The attendance agent is not touched.
net session >nul 2>&1 || (echo Needs admin: right-click ^> Run as administrator. & pause & exit /b 1)
echo Stopping HRMS backend...
powershell -NoProfile -Command "$p = Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ? { $_.CommandLine -match 'dist/main.js' }; if ($p) { $p | %% { Stop-Process -Id $_.ProcessId -Force } } else { 'It was not running.' }"
echo Waiting for it to start again...
powershell -NoProfile -Command "for ($i=0; $i -lt 60; $i++) { Start-Sleep 2; $c = New-Object Net.Sockets.TcpClient; try { if ($c.ConnectAsync('127.0.0.1', 3000).Wait(1000) -and $c.Connected) { Write-Host ('HRMS backend is running again (' + (($i+1)*2) + ' s).') -ForegroundColor Green; exit 0 } } catch {} finally { $c.Close() }; if ($i %% 5 -eq 4) { Write-Host ('  still starting... ' + (($i+1)*2) + ' s') } }; Write-Host 'Not up after 2 minutes - check the HRMS Server live log window. The HRMS-Server-Watchdog task restarts a frozen server within ~5 minutes.' -ForegroundColor Red; exit 1"
echo.
echo If the attendance agent window looks stuck, click it and press Esc.
pause
