# HRMS server watchdog. Runs as SYSTEM every 2 minutes (task "HRMS-Server-Watchdog",
# installed by install-hrms-server-watchdog.ps1). Never shows a window.
#
# Why: after the node rebooted on 2026-12-17 the HRMS server (started by run-hrms-server.bat)
# froze before Nest logged anything: alive, almost no CPU, port 3000 never opened. The
# run-hrms-server.bat loop only restarts the server when it exits, so it stayed frozen and the
# attendance agent kept getting "connection refused". A normal start opens the port in ~30 s.
#
# If the server process has been running longer than $StartupGraceSeconds and port 3000 still
# doesn't accept a connection, this stops it; the run-hrms-server.bat loop starts a fresh one
# 10 s later. If no server process exists, it does nothing (the loop or an update is handling it).
# Create C:\attendance-sync\.hrms-watchdog-off to pause it (maintenance).
# 2026-12-23: a healthy start takes 3.5-8 min on this PC after a reboot, so a flat 180 s limit
# killed good starts in a loop. Now: stop a server only if it is frozen (past $FrozenAfterSeconds
# with under $FrozenCpuSeconds of CPU) or still has no port after $StartupGraceSeconds.
# 2026-12-29: after a reboot the disk was so busy (queue 17) that a loading server had used only
# 1.3 s of CPU in 10 min and was stopped as frozen. Low CPU now counts as frozen only when the
# disk is not busy; with a busy disk the server gets the full $StartupGraceSeconds (15 min).
param([int]$StartupGraceSeconds = 900, [int]$FrozenAfterSeconds = 300, [double]$FrozenCpuSeconds = 2, [int]$Port = 3000, [double]$BusyDiskQueue = 2)

$root = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $root 'logs'
$wlog = Join-Path $logDir 'hrms-server-watchdog.log'

function Write-Log([string]$msg) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
  New-Item -ItemType Directory -Force -Path $logDir | Out-Null
  Add-Content -Path $wlog -Value $line
  # Also in the server log, so it shows up in the "HRMS Server - live log" window.
  Add-Content -Path (Join-Path $logDir 'hrms-server.log') -Value "$line HRMS watchdog: $msg" -ErrorAction SilentlyContinue
}

function Test-Port([int]$p) {
  $c = New-Object Net.Sockets.TcpClient
  try { $t = $c.ConnectAsync('127.0.0.1', $p); return ($t.Wait(3000) -and $c.Connected) } catch { return $false } finally { $c.Close() }
}

# Average disk queue over ~10 s; -1 if Windows can't report it (then treated as not busy).
function Get-DiskQueue {
  try {
    $s = Get-Counter '\PhysicalDisk(_Total)\Avg. Disk Queue Length' -SampleInterval 2 -MaxSamples 5 -ErrorAction Stop
    return [double]($s.CounterSamples | Measure-Object CookedValue -Average).Average
  } catch { return [double]-1 }
}

if (Test-Path (Join-Path $root '.hrms-watchdog-off')) { exit 0 }
if ((Get-Item $wlog -ErrorAction SilentlyContinue).Length -gt 1MB) { Move-Item $wlog "$wlog.1" -Force }

$batLoops = @(Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" | Where-Object { $_.CommandLine -match 'run-hrms-server\.bat' })
$servers = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'dist[\\/]main\.js' })

# Recover if neither the server nor its wrapper loop is running.
if ($servers.Count -eq 0) {
  if ($batLoops.Count -eq 0) {
    Write-Log 'No HRMS server or run-hrms-server.bat loop is running; starting HRMS-Server task.'
    Start-ScheduledTask -TaskName 'HRMS-Server' -ErrorAction SilentlyContinue
  }
  exit 0
}

# Deduplicate if multiple dist/main.js (or wrapper loops) were spawned so they don't fight over port 3000 or disk I/O.
if ($servers.Count -gt 1) {
  $keep = $servers | Sort-Object CreationDate | Select-Object -First 1
  foreach ($extra in ($servers | Where-Object { $_.ProcessId -ne $keep.ProcessId })) {
    Write-Log ("Duplicate HRMS server pid {0} found (keeping pid {1}). Stopping extra process." -f $extra.ProcessId, $keep.ProcessId)
    Stop-Process -Id $extra.ProcessId -Force -ErrorAction SilentlyContinue
  }
  $servers = @($keep)
}
if ($batLoops.Count -gt 1) {
  $keepLoop = $batLoops | Sort-Object CreationDate | Select-Object -First 1
  foreach ($extraLoop in ($batLoops | Where-Object { $_.ProcessId -ne $keepLoop.ProcessId })) {
    Write-Log ("Duplicate run-hrms-server.bat loop pid {0} found (keeping pid {1}). Stopping extra loop." -f $extraLoop.ProcessId, $keepLoop.ProcessId)
    Stop-Process -Id $extraLoop.ProcessId -Force -ErrorAction SilentlyContinue
  }
}

if (Test-Port $Port) { exit 0 }

foreach ($s in $servers) {
  $age = ((Get-Date) - $s.CreationDate).TotalSeconds
  $cpu = [double](Get-Process -Id $s.ProcessId -ErrorAction SilentlyContinue).CPU
  $frozen = ($age -ge $FrozenAfterSeconds) -and ($cpu -lt $FrozenCpuSeconds)
  if ($age -lt $StartupGraceSeconds) {
    if (-not $frozen) { continue }
    $queue = Get-DiskQueue
    if ($queue -ge $BusyDiskQueue) {
      Write-Log ("Server pid {0} is still loading after {1:N0} s (cpu {2:N1} s); the disk is busy (queue {3:N1}), so giving it up to {4:N0} s." -f $s.ProcessId, $age, $cpu, $queue, $StartupGraceSeconds)
      continue
    }
    # It may have finished loading while the disk was being measured.
    if (Test-Port $Port) { exit 0 }
  }
  Write-Log ("Server pid {0} has run {1:N0} s (cpu {2:N1} s) but port {3} is closed. Stopping it so run-hrms-server.bat starts a fresh one." -f $s.ProcessId, $age, $cpu, $Port)
  Stop-Process -Id $s.ProcessId -Force -ErrorAction SilentlyContinue
}
