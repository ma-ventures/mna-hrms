<#
  Keeps the node's HRMS server on the latest `main`, or on `saksham` when that
  branch is ahead of main.

  Run by the "HRMS-Auto-Update" scheduled task (SYSTEM, every 30 min). Each run:
    1. fetches origin/main and origin/saksham (the repo is public, so no GitHub
       login is needed) and picks saksham only if it already contains all of
       main; otherwise main, so an out-of-date saksham never rolls the node back;
    2. does nothing if the server is already built from that commit;
    3. otherwise moves the local branch to that commit, reinstalls
       packages if they changed, regenerates Prisma, and rebuilds `dist`;
    4. restarts only the HRMS server (the run-hrms-server.bat loop starts it
       again within 10 s) and waits until it answers on port 3000.

  Safety:
    - The previous working build is kept in dist.prev. A failed build, or a
      server that doesn't come back within 10 minutes, restores it and
      restarts on the old build.
    - A commit that failed is not retried; the next newer commit is.
    - Skips if someone has local changes in the repo, or another run is busy.
    - Never touches the database (no migrations / db push).

  Log: C:\attendance-sync\logs\hrms-auto-update.log
  Run by hand: powershell -ExecutionPolicy Bypass -File hrms-auto-update.ps1 [-Force]
#>
param([switch]$Force)

$ErrorActionPreference = 'Continue'
$Repo      = 'C:\Users\admin\Desktop\MarkAnthony\mna-hrms'
$Server    = Join-Path $Repo 'server'
$Dist      = Join-Path $Server 'dist'
$DistPrev  = Join-Path $Server 'dist.prev'
$LogDir    = 'C:\attendance-sync\logs'
$Log       = Join-Path $LogDir 'hrms-auto-update.log'
$StateFile = 'C:\attendance-sync\.hrms-auto-update.json'
$LockFile  = 'C:\attendance-sync\.hrms-auto-update.lock'
$MainBranch = 'main'
$DevBranch  = 'saksham'   # used only when it contains everything in main
$Port      = 3000
$UpTimeoutMin = 10

if (-not (Test-Path $LogDir)) { New-Item -ItemType Directory -Path $LogDir | Out-Null }
function Log([string]$m) { "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $m" | Add-Content -Path $Log -Encoding UTF8 }

# git runs as SYSTEM on a repo owned by admin: mark it safe for this call only.
function Invoke-Git {
  $out = & git.exe -c "safe.directory=$($Repo -replace '\\','/')" -C $Repo @args 2>&1 | Out-String
  return @{ ok = ($LASTEXITCODE -eq 0); out = $out.Trim() }
}
function Invoke-Npm([string]$what) {
  Push-Location $Server
  try { $out = & cmd.exe /c "npm $what 2>&1" | Out-String; return @{ ok = ($LASTEXITCODE -eq 0); out = $out.Trim() } }
  finally { Pop-Location }
}
function Tail([string]$s, [int]$n = 15) { (($s -split "`r?`n") | Select-Object -Last $n) -join "`n" }

function Load-State {
  $s = $null
  if (Test-Path $StateFile) { try { $s = Get-Content $StateFile -Raw | ConvertFrom-Json } catch {} }
  if (-not $s) { $s = [pscustomobject]@{} }
  foreach ($k in 'deployed', 'failed') { if (-not ($s.PSObject.Properties.Name -contains $k)) { $s | Add-Member -NotePropertyName $k -NotePropertyValue $null } }
  return $s
}
function Save-State($s) { $s | ConvertTo-Json | Set-Content -Path $StateFile -Encoding UTF8 }

function Server-Up {
  try { $null = Invoke-WebRequest -UseBasicParsing -TimeoutSec 4 "http://127.0.0.1:$Port/"; return $true }
  catch { return [bool]$_.Exception.Response }  # any HTTP answer (even 404) means it's listening
}
function Restart-Server {
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -like '*dist/main.js*' -or $_.CommandLine -like '*dist\main.js*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  # run-hrms-server.bat notices and starts it again after 10 s.
  Start-Sleep -Seconds 15
  $deadline = (Get-Date).AddMinutes($UpTimeoutMin)
  while ((Get-Date) -lt $deadline) {
    if (Server-Up) { return $true }
    Start-Sleep -Seconds 5
  }
  return $false
}
function Copy-Dir($from, $to) { & robocopy $from $to /MIR /NFL /NDL /NJH /NJS /NP /R:1 /W:1 | Out-Null; return ($LASTEXITCODE -lt 8) }

# --- one run at a time -------------------------------------------------------
if (Test-Path $LockFile) {
  $age = (Get-Date) - (Get-Item $LockFile).LastWriteTime
  if ($age.TotalMinutes -lt 60) { exit 0 }
  Log "Removing a stale lock ($([int]$age.TotalMinutes) min old)."
}
Set-Content -Path $LockFile -Value $PID

try {
  $state = Load-State

  $f = Invoke-Git fetch --quiet origin $MainBranch
  if (-not $f.ok) { Log "Fetch failed, will retry next run: $(Tail $f.out 3)"; exit 0 }
  $Branch = $MainBranch
  $target = (Invoke-Git rev-parse "origin/$MainBranch").out

  # Prefer the dev branch when it is main plus extra commits (main is its ancestor).
  $fd = Invoke-Git fetch --quiet origin "+refs/heads/$($DevBranch):refs/remotes/origin/$DevBranch"
  if ($fd.ok) {
    $dev = (Invoke-Git rev-parse "origin/$DevBranch").out
    $contains = Invoke-Git merge-base --is-ancestor $target $dev
    if ($contains.ok -and $dev -ne $target) { $Branch = $DevBranch; $target = $dev }
  }
  $short  = $target.Substring(0, 7)

  if (-not $Force -and $state.deployed -eq $target) { exit 0 }           # already running this
  if (-not $Force -and $state.failed -eq $target) { exit 0 }             # this commit failed; wait for a newer one

  $dirty = (Invoke-Git status --porcelain --untracked-files=no).out
  if ($dirty) { Log "Skipped $short`: the repo has local changes:`n$dirty"; exit 0 }

  $subject = (Invoke-Git log -1 --format=%s $target).out
  Log "=== Updating to $Branch $short ($subject) ==="

  # What changed since the build that is running now? Unknown (first run) = rebuild everything.
  $base = $state.deployed
  $changed = @()
  if ($base) {
    $d = Invoke-Git diff --name-only $base $target
    if ($d.ok) { $changed = $d.out -split "`r?`n" | Where-Object { $_ } } else { $base = $null }
  }
  $full          = -not $base
  $serverChanged = $full -or ($changed | Where-Object { $_ -like 'server/*' })
  # First run: only reinstall if the installed packages don't match package.json.
  $depsChanged = if ($full) { -not (Invoke-Npm 'ls --depth=0').ok } else { [bool]($changed | Where-Object { $_ -in @('server/package.json', 'server/package-lock.json') }) }

  $c = Invoke-Git checkout --quiet -B $Branch $target
  if (-not $c.ok) { Log "Could not move $Branch to $short`: $(Tail $c.out 5)"; exit 0 }

  if (-not $serverChanged) {
    Log "No server changes in $short; nothing to rebuild."
    $state.deployed = $target; $state.failed = $null; Save-State $state; exit 0
  }

  if (Test-Path $Dist) {
    if (-not (Copy-Dir $Dist $DistPrev)) { Log 'Could not back up dist; not updating.'; exit 0 }
  }

  if ($depsChanged) {
    Log 'Packages changed: npm ci ...'
    $r = Invoke-Npm 'ci --no-audit --no-fund'
    if (-not $r.ok) {
      Log "npm ci FAILED (the running server is untouched; a reboot may need a manual fix):`n$(Tail $r.out)"
      $state.failed = $target; Save-State $state; exit 1
    }
  }
  Log 'prisma generate ...'
  $r = Invoke-Npm 'exec -- prisma generate'
  if (-not $r.ok) { Log "prisma generate FAILED:`n$(Tail $r.out)"; $state.failed = $target; Save-State $state; exit 1 }

  Log 'npm run build ...'
  $r = Invoke-Npm 'run build'
  if (-not $r.ok -or -not (Test-Path (Join-Path $Dist 'main.js'))) {
    Log "Build FAILED, keeping the previous build:`n$(Tail $r.out)"
    if (Test-Path $DistPrev) { Copy-Dir $DistPrev $Dist | Out-Null }
    $state.failed = $target; Save-State $state; exit 1
  }

  Log 'Build OK. Restarting the HRMS server ...'
  if (Restart-Server) {
    Log "HRMS server is up on $short."
    $state.deployed = $target; $state.failed = $null; Save-State $state
  } else {
    Log "Server did not come back within $UpTimeoutMin min on $short. ROLLING BACK to the previous build."
    if (Test-Path $DistPrev) { Copy-Dir $DistPrev $Dist | Out-Null }
    if (Restart-Server) { Log 'Rolled back: server is up on the previous build.' }
    else { Log 'Rolled back, but the server is still not answering. Check logs\hrms-server.log.' }
    $state.failed = $target; Save-State $state; exit 1
  }
}
catch { Log "Unexpected error: $($_.Exception.Message)" }
finally { Remove-Item $LockFile -Force -ErrorAction SilentlyContinue }
