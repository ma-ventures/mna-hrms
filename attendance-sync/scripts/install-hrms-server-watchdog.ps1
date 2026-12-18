# Registers the "HRMS-Server-Watchdog" task (SYSTEM, every 2 min, no window).
# Run once as administrator:  powershell -ExecutionPolicy Bypass -File scripts\install-hrms-server-watchdog.ps1
$root = Split-Path -Parent $PSScriptRoot
$wd = Join-Path $PSScriptRoot 'hrms-server-watchdog.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$wd`"" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 2)
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 2)
Register-ScheduledTask -TaskName 'HRMS-Server-Watchdog' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Write-Host '[OK] Watchdog task HRMS-Server-Watchdog (every 2 min; log: logs\hrms-server-watchdog.log).' -ForegroundColor Green
