# Started by agent.mjs (usage-monitor.mjs). Every ~2 s prints one line:
#   S|role,pid,cpuPercentOfOneCore,workingSetBytes;...
# Roles: agent (the agent's node.exe), api (HRMS server = whoever listens on the
# API port), reader (read-device.ps1 while it runs, PID from the watch file),
# monitor (this script). Uses performance counters because the HRMS server runs
# as SYSTEM and a normal user can't read its CPU time through Get-Process.
# Exits by itself when the agent is gone.
param(
  [Parameter(Mandatory = $true)][int]$AgentPid,
  [Parameter(Mandatory = $true)][string]$WatchFile,
  [int]$ApiPort = 3000,
  [int]$IntervalSeconds = 2
)
$ErrorActionPreference = 'SilentlyContinue'
$paths = @('\Process(node*)\ID Process', '\Process(node*)\% Processor Time', '\Process(node*)\Working Set',
  '\Process(powershell*)\ID Process', '\Process(powershell*)\% Processor Time', '\Process(powershell*)\Working Set')
$apiPid = 0
$apiCheckedAt = [datetime]::MinValue

while ($true) {
  if (-not (Get-Process -Id $AgentPid)) { exit 0 }

  if ($apiPid -eq 0 -or -not (Get-Process -Id $apiPid) -or ((Get-Date) - $apiCheckedAt).TotalSeconds -ge 60) {
    $apiCheckedAt = Get-Date
    $c = Get-NetTCPConnection -LocalPort $ApiPort -State Listen | Select-Object -First 1
    $apiPid = if ($c) { [int]$c.OwningProcess } else { 0 }
  }
  $roles = @{ $AgentPid = 'agent'; $PID = 'monitor' }
  if ($apiPid) { $roles[$apiPid] = 'api' }
  foreach ($line in (Get-Content $WatchFile)) { if ($line -match '^reader=(\d+)$') { $roles[[int]$Matches[1]] = 'reader' } }

  # One sample over 1 s (needed for % Processor Time); wildcards are expanded each time so new processes show up.
  $byInstance = @{}
  foreach ($s in (Get-Counter -Counter $paths -MaxSamples 1).CounterSamples) {
    # InstanceName drops the '#1' suffix that tells same-named processes apart, so take it from the path.
    $inst = if ($s.Path -match '\(([^)]+)\)\\[^\\]+$') { $Matches[1] } else { $s.InstanceName }
    if (-not $byInstance[$inst]) { $byInstance[$inst] = @{} }
    $byInstance[$inst][($s.Path -split '\\')[-1]] = $s.CookedValue
  }
  $out = foreach ($v in $byInstance.Values) {
    $id = [int]$v['id process']
    if ($roles.ContainsKey($id)) { '{0},{1},{2:0.0},{3:0}' -f $roles[$id], $id, $v['% processor time'], $v['working set'] }
  }
  [Console]::Out.WriteLine('S|' + ($out -join ';'))
  [Console]::Out.Flush()
  Start-Sleep -Seconds ([Math]::Max(0, $IntervalSeconds - 1))
}
