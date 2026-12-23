# Attendance agent watchdog. Runs as SYSTEM every 2 minutes (task "Attendance-Agent-Watchdog",
# installed by install-agent.ps1). Never shows a window.
#
# Why: the agent writes to a visible console. If that console is paused (a click/selection,
# scrolling, a terminal host that ignores the QuickEdit switch), every write blocks, the agent's
# timers stop and scheduled syncs silently stop too, while the process still looks alive
# (seen 2026-12-07 13:17-14:00 and 2026-12-09 15:27-15:54). run-agent.bat can't help, because
# it is paused in the same console.
#
# The agent touches .agent-heartbeat every 30 s. If the agent isn't running, or the heartbeat is
# older than $StaleSeconds, this kills the agent and its window and opens a fresh window on the
# logged-in desktop. Create C:\attendance-sync\.watchdog-off to pause the watchdog (maintenance).
param([int]$StaleSeconds = 180)

$root = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $root 'logs'
$wlog = Join-Path $logDir 'watchdog.log'
$hb = Join-Path $root '.agent-heartbeat'
$bat = Join-Path $root 'open-agent-window.bat'

function Write-Log([string]$msg) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
  New-Item -ItemType Directory -Force -Path $logDir | Out-Null
  Add-Content -Path $wlog -Value $line
  # Also in the agent's own daily log, so it shows up where people look.
  Add-Content -Path (Join-Path $logDir ("agent-{0}.log" -f (Get-Date -Format 'yyyy-MM-dd'))) -Value ("[{0}] [WARN] Watchdog: {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg)
}

if (Test-Path (Join-Path $root '.watchdog-off')) { exit 0 }
if ((Get-Item $wlog -ErrorAction SilentlyContinue).Length -gt 1MB) { Move-Item $wlog "$wlog.1" -Force }

$agents = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'src\\agent\.mjs' })
$now = Get-Date
$age = if (Test-Path $hb) { ($now - (Get-Item $hb).LastWriteTime).TotalSeconds } else { [double]::MaxValue }

if ($agents.Count -gt 0) {
  $youngest = ($agents | ForEach-Object { ($now - $_.CreationDate).TotalSeconds } | Measure-Object -Minimum).Minimum
  # Healthy, or just started and hasn't written its first heartbeat yet.
  if ($age -le $StaleSeconds -or $youngest -le $StaleSeconds) { exit 0 }
  Write-Log ("agent frozen (last heartbeat {0}s ago) - restarting it." -f [int][Math]::Min($age, 99999))
  foreach ($a in $agents) {
    # Close the run-agent.bat window too: it is paused in the same console and can't relaunch.
    $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($a.ParentProcessId)" -ErrorAction SilentlyContinue
    Stop-Process -Id $a.ProcessId -Force -ErrorAction SilentlyContinue
    if ($parent -and $parent.Name -eq 'cmd.exe' -and $parent.CommandLine -match 'run-agent\.bat') {
      Stop-Process -Id $parent.ProcessId -Force -ErrorAction SilentlyContinue
    }
  }
  Start-Sleep 3
} else {
  # Not running at all (window closed, Q pressed, crashed window). Only relaunch when someone
  # is logged in, because the agent needs the desktop.
  if (-not (Get-CimInstance Win32_ComputerSystem).UserName) { exit 0 }
  Write-Log 'agent not running - starting it.'
}

# Open the agent window (open-agent-window.bat -> Windows Terminal if installed, else the console)
# in the interactive desktop session (SYSTEM can't show windows itself).
$user = (Get-CimInstance Win32_ComputerSystem).UserName
if (-not $user) { Write-Log 'nobody logged in; agent will start at the next login.'; exit 0 }
$task = 'Attendance-Agent-Relaunch'
$act = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$bat`"" -WorkingDirectory $root
$pr = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive
Register-ScheduledTask -TaskName $task -Action $act -Principal $pr -Force | Out-Null
Start-ScheduledTask -TaskName $task
Start-Sleep 10
Unregister-ScheduledTask -TaskName $task -Confirm:$false
$started = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'src\\agent\.mjs' })
Write-Log ("relaunch {0}." -f $(if ($started.Count) { "OK, PID $($started[0].ProcessId)" } else { 'FAILED - no agent process yet' }))
