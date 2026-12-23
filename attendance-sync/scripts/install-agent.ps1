# Installs the attendance agent on the Windows node (run as Administrator; setup.bat does this).
#
#  - "Attendance Agent" shortcut in the All Users Startup folder -> open-agent-window.bat opens run-agent.bat in a
#    visible window at every login (auto-login is enabled on the node), so every log line is
#    on screen. The window restarts the agent if it ever crashes.
#  - "Attendance Agent" shortcut on the Public desktop (reopens the window if closed).
#  - Removes what the agent replaces: the hidden SYSTEM task "Biometric-HRMS-Sync" and the
#    old "Sync Attendance Now" desktop shortcut.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$bat = Join-Path $root "open-agent-window.bat"  # opens run-agent.bat in Windows Terminal if present
if (-not (Test-Path $bat)) { throw "open-agent-window.bat not found in $root" }

# 1. Remove the superseded hidden scheduled task (it would double-sync).
if (Get-ScheduledTask -TaskName "Biometric-HRMS-Sync" -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName "Biometric-HRMS-Sync" -Confirm:$false
    Write-Host "[OK] Removed old hidden task Biometric-HRMS-Sync (replaced by the agent)." -ForegroundColor Green
}

# 2. Shortcuts.
$ws = New-Object -ComObject WScript.Shell
function New-AgentShortcut([string]$folder) {
    $lnk = $ws.CreateShortcut((Join-Path $folder "Attendance Agent.lnk"))
    $lnk.TargetPath = $bat
    $lnk.WorkingDirectory = $root
    $lnk.WindowStyle = 1   # normal, visible window
    $lnk.IconLocation = "C:\Windows\System32\shell32.dll,238"
    $lnk.Description = "Biometric -> HRMS attendance agent (S = sync now, F = full resync, Q = quit)"
    $lnk.Save()
    return $lnk.FullName
}
$startup = [Environment]::GetFolderPath("CommonStartup")
$desktop = [Environment]::GetFolderPath("CommonDesktopDirectory")
Write-Host "[OK] Startup shortcut: $(New-AgentShortcut $startup)" -ForegroundColor Green
Write-Host "[OK] Desktop shortcut: $(New-AgentShortcut $desktop)" -ForegroundColor Green

$old = Join-Path $desktop "Sync Attendance Now.lnk"
if (Test-Path $old) { Remove-Item $old -Force; Write-Host "[OK] Removed old 'Sync Attendance Now' shortcut." -ForegroundColor Green }

# 3. Watchdog: restarts the agent if it freezes (paused console) or isn't running. SYSTEM, no window.
$wd = Join-Path $PSScriptRoot "agent-watchdog.ps1"
$wdAction = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$wd`"" -WorkingDirectory $root
$wdTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 2)
$wdPrincipal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$wdSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 2)
Register-ScheduledTask -TaskName "Attendance-Agent-Watchdog" -Action $wdAction -Trigger $wdTrigger -Principal $wdPrincipal -Settings $wdSettings -Force | Out-Null
Write-Host "[OK] Watchdog task Attendance-Agent-Watchdog (every 2 min; log: logs\watchdog.log)." -ForegroundColor Green

Write-Host ""
Write-Host "The agent window opens at the next login. To start it now, double-click 'Attendance Agent' on the desktop." -ForegroundColor Cyan
