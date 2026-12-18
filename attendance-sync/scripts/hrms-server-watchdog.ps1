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
param([int]$StartupGraceSeconds = 180, [int]$Port = 3000)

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

if (Test-Path (Join-Path $root '.hrms-watchdog-off')) { exit 0 }
if ((Get-Item $wlog -ErrorAction SilentlyContinue).Length -gt 1MB) { Move-Item $wlog "$wlog.1" -Force }

$servers = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'dist[\\/]main\.js'})
if ($servers.Count -eq 0) { exit 0 }
if (Test-Port $Port) { exit 0 }

foreach ($s in $servers) {
  $age = ((Get-Date) - $s.CreationDate).TotalSeconds
  if ($age -lt $StartupGraceSeconds) { continue }
  $cpu = (Get-Process -Id $s.ProcessId -ErrorAction SilentlyContinue).CPU
  Write-Log ("Server pid {0} has run {1:N0} s (cpu {2:N1} s) but port {3} is closed. Stopping it so run-hrms-server.bat starts a fresh one." -f $s.ProcessId, $age, $cpu, $Port)
  Stop-Process -Id $s.ProcessId -Force -ErrorAction SilentlyContinue
}
