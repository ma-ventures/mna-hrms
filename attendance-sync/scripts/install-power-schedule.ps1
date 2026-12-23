# One-time setup (run as Administrator) that keeps the node quiet outside office hours.
# - SQL Server (not used by attendance) set to Manual and stopped. Undo: Set-Service MSSQLSERVER -StartupType Automatic; Start-Service MSSQLSERVER
# - Infisical/Docker only 08:00-21:00 (scripts\infisical-hours.ps1): tasks Infisical-Day-Start, Infisical-Night-Stop, Infisical-Hours-Logon
# - Screen never turns off (the PC never sleeps either: agent, API and RustDesk stay reachable)
# - Windows Update active hours 08:00-21:00, so update restarts happen at night
$ErrorActionPreference = 'Stop'
$Script = 'C:\attendance-sync\scripts\infisical-hours.ps1'
$User = "$env:COMPUTERNAME\admin"

foreach ($s in 'SQLSERVERAGENT', 'MSSQLSERVER', 'SQLTELEMETRY', 'SQLWriter') {
  $svc = Get-Service $s -ErrorAction SilentlyContinue
  if (-not $svc) { continue }
  if ($svc.Status -ne 'Stopped') { Stop-Service $s -Force }
  Set-Service $s -StartupType Manual
  "SQL: $s -> $((Get-Service $s).Status), Manual"
}

function Add-Task([string]$name, $trigger, [string]$mode) {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Script`" -Mode $mode"
  $principal = New-ScheduledTaskPrincipal -UserId $User -LogonType Interactive -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
  "Task: $name ($mode)"
}
Add-Task 'Infisical-Day-Start' (New-ScheduledTaskTrigger -Daily -At '08:00') 'start'
Add-Task 'Infisical-Night-Stop' (New-ScheduledTaskTrigger -Daily -At '21:00') 'stop'
$logon = New-ScheduledTaskTrigger -AtLogOn -User $User
$logon.Delay = 'PT3M'
Add-Task 'Infisical-Hours-Logon' $logon 'auto'

powercfg /change monitor-timeout-ac 0
"Screen never turns off (the monitor is switched off by hand)"

$wu = 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings'
Set-ItemProperty $wu -Name ActiveHoursStart -Value 8 -Type DWord
Set-ItemProperty $wu -Name ActiveHoursEnd -Value 21 -Type DWord
Set-ItemProperty $wu -Name SmartActiveHoursState -Value 0 -Type DWord -ErrorAction SilentlyContinue
"Windows Update active hours 08-21"
