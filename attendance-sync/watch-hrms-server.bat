@echo off
rem Live view of the HRMS server (the server itself runs hidden as the
rem "HRMS-Server" SYSTEM task, so closing this window does NOT stop it).
title HRMS Server - live log (closing this does not stop the server)
mode con: cols=160 lines=45 >nul 2>&1
powershell -NoProfile -ExecutionPolicy Bypass -Command "$log='C:\attendance-sync\logs\hrms-server.log'; Write-Host 'HRMS server live log. Closing this window does NOT stop the server.' -ForegroundColor Cyan; while ($true) { if (Test-Path $log) { Get-Content $log -Tail 40 -Wait } else { Start-Sleep 5 } }"
