<#
  Registers the "HRMS-Auto-Update" scheduled task: runs hrms-auto-update.ps1
  as SYSTEM every 30 minutes, so the node's HRMS server follows `main`.
  Run once, as admin:  powershell -ExecutionPolicy Bypass -File install-hrms-auto-update.ps1
  Remove:              Unregister-ScheduledTask -TaskName HRMS-Auto-Update -Confirm:$false
#>
$script = 'C:\attendance-sync\scripts\hrms-auto-update.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).Date.AddMinutes(5) `
  -RepetitionInterval (New-TimeSpan -Minutes 30)
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Hours 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName 'HRMS-Auto-Update' -Action $action -Trigger $trigger `
  -Principal $principal -Settings $settings `
  -Description 'Keeps the HRMS server on the latest main: pull, build, restart (with rollback).' -Force | Out-Null
"HRMS-Auto-Update registered (every 30 min, SYSTEM)."
