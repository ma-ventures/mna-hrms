# Runs Docker Desktop + the Infisical stack only during office hours, to save power at night.
#   -Mode start : start Docker Desktop and the Infisical containers
#   -Mode stop  : stop the Infisical containers and Docker Desktop (its VM frees ~1 GB RAM and the CPU)
#   -Mode auto  : start or stop depending on the time (used at logon, so a reboot at night stays off)
# Hours come from SYNC_ACTIVE_FROM / SYNC_ACTIVE_UNTIL in C:\attendance-sync\.env (same as the agent).
# Must run as the logged-in admin user: Docker Desktop is per-user.
# Pause it: create C:\attendance-sync\.infisical-hours-off
param([ValidateSet('start', 'stop', 'auto')][string]$Mode = 'auto')

$ErrorActionPreference = 'Continue'
$Root = 'C:\attendance-sync'
$Compose = 'C:\Users\admin\Desktop\MarkAnthony\infisical\docker-compose.yml'
$Log = Join-Path $Root 'logs\infisical-hours.log'
function Log([string]$m) { "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $m" | Add-Content -Path $Log }

if (Test-Path (Join-Path $Root '.infisical-hours-off')) { Log "paused (.infisical-hours-off), mode=$Mode"; exit 0 }

function Read-Hour([string]$key, [string]$fallback) {
  $line = Get-Content (Join-Path $Root '.env') -ErrorAction SilentlyContinue | Where-Object { $_ -match "^\s*$key\s*=\s*(\d{1,2}:\d{2})" } | Select-Object -First 1
  if ($line -and $line -match '(\d{1,2}):(\d{2})') { return [int]$Matches[1] * 60 + [int]$Matches[2] }
  $p = $fallback.Split(':'); return [int]$p[0] * 60 + [int]$p[1]
}

if ($Mode -eq 'auto') {
  $from = Read-Hour 'SYNC_ACTIVE_FROM' '08:00'
  $until = Read-Hour 'SYNC_ACTIVE_UNTIL' '21:00'
  $now = (Get-Date).Hour * 60 + (Get-Date).Minute
  $Mode = if ($now -ge $from -and $now -lt $until) { 'start' } else { 'stop' }
}

if ($Mode -eq 'start') {
  Log 'start: Docker Desktop'
  docker desktop start --timeout 300 2>&1 | ForEach-Object { Log "  $_" }
  docker compose -f $Compose up -d --no-recreate 2>&1 | ForEach-Object { Log "  $_" }
  Log "start: done (exit $LASTEXITCODE)"
} else {
  Log 'stop: Infisical containers'
  $engineUp = (docker info --format '{{.ServerVersion}}' 2>$null)
  if ($engineUp) { docker compose -f $Compose stop 2>&1 | ForEach-Object { Log "  $_" } }
  docker desktop stop --timeout 120 2>&1 | ForEach-Object { Log "  $_" }
  if ($LASTEXITCODE -ne 0) {
    # A graceful stop can time out (seen 2026-12-10); the containers are already stopped, so force it.
    Log 'stop: graceful stop failed, forcing'
    docker desktop stop --force 2>&1 | ForEach-Object { Log "  $_" }
    Start-Sleep -Seconds 10
    Get-Process 'Docker Desktop', 'com.docker.backend', 'com.docker.build' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    wsl.exe --terminate docker-desktop 2>&1 | ForEach-Object { Log "  $_" }
  }
  Start-Sleep -Seconds 5
  $left = @(Get-Process 'Docker Desktop', 'com.docker.backend', 'vmmem', 'vmmemWSL' -ErrorAction SilentlyContinue).Count
  Log "stop: done ($left Docker/VM processes left)"
}
