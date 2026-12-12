# READ-ONLY. Prints the device's admin log ("super log": who enrolled/deleted users,
# changed settings, cleared logs, and when), its current settings, its clock, and
# the user list with admin/blocked flags. Nothing is written to the device and the
# log is read with readMark = 0, so it is not marked as downloaded.
# Run in 32-bit PowerShell:
#   C:\Windows\SysWOW64\WindowsPowerShell\v1.0\powershell.exe -ExecutionPolicy Bypass -File tools\device\admin-log.ps1
$ErrorActionPreference = 'Stop'
if ([Environment]::Is64BitProcess) { 'Run this in 32-bit PowerShell (SysWOW64).'; exit 2 }
$sdkDir = 'C:\Program Files (x86)\CP Plus\CPTAMs Pro'
$sdk = Join-Path $sdkDir 'FK623Attend.dll'
$envs = @{}; Get-Content C:\attendance-sync\.env | Where-Object { $_ -match '^\s*([A-Z_]+)\s*=\s*(.*)$' } | ForEach-Object { $envs[$Matches[1]] = $Matches[2].Trim().Trim('"') }
function EnvOr($k, $d) { if ($envs[$k]) { $envs[$k] } else { $d } }
$ip = EnvOr 'DEVICE_IP' '192.168.0.224'; $port = [int](EnvOr 'DEVICE_PORT' 5005)
$mno = [int](EnvOr 'DEVICE_MACHINE_NO' 1); $lic = [int](EnvOr 'DEVICE_LICENSE' 1263); $pw = [int](EnvOr 'DEVICE_PASSWORD' 0)
Set-Location $sdkDir

Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public static class FKA {
  [DllImport(@"$sdk", CharSet = CharSet.Ansi)] public static extern int FK_ConnectNet(int m, string ip, int port, int timeout, int proto, int pw, int lic);
  [DllImport(@"$sdk")] public static extern void FK_DisConnect(int h);
  [DllImport(@"$sdk")] public static extern int FK_LoadSuperLogData(int h, int readMark);
  [DllImport(@"$sdk")] public static extern int FK_GetSuperLogData(int h, ref int sEnroll, ref int gEnroll, ref int manipulation, ref int backup, ref DateTime dt);
  [DllImport(@"$sdk")] public static extern int FK_GetDeviceInfo(int h, int idx, ref int v);
  [DllImport(@"$sdk")] public static extern int FK_GetDeviceTime(int h, ref DateTime dt);
  [DllImport(@"$sdk")] public static extern int FK_GetDeviceStatus(int h, int idx, ref int v);
  [DllImport(@"$sdk")] public static extern int FK_ReadAllUserID(int h);
  [DllImport(@"$sdk")] public static extern int FK_GetAllUserID(int h, ref int enroll, ref int backup, ref int privilege, ref int enable);
  [DllImport(@"$sdk")] public static extern int FK_GetUserName(int h, int enroll, [MarshalAs(UnmanagedType.LPStr)] ref string name);
}
"@

# Codes from CP TAMs' AdityaInFlow.Device.dll (enumSuperLogInfo / enumGetDeviceInfo).
$actions = @{ 3 = 'enrolled user'; 4 = 'enrolled admin'; 5 = 'deleted fingerprint'; 6 = 'deleted password'; 7 = 'deleted card'
  8 = 'DELETED ALL LOGS'; 9 = 'changed system settings'; 10 = 'changed date/time'; 11 = 'changed log settings'
  12 = 'changed communication settings'; 13 = 'changed pass-time (access schedule)'; 14 = 'changed door settings' }
$infos = @{ 1 = 'admins (max)'; 2 = 'machine number'; 3 = 'language'; 4 = 'auto power-off time'; 5 = 'lock control (relay)'
  6 = 'punch-log full warning'; 7 = 'admin-log full warning'; 8 = 'repeat-punch interval'; 9 = 'RS232 baud'; 10 = 'date separator'
  14 = 'network enabled'; 24 = 'verify kind'; 25 = 'verify function'; 66 = 'alarm delay'; 67 = 'door sensor delay'; 77 = 'multi-user verify' }
$backups = @{ 10 = 'password'; 11 = 'card'; 12 = 'face' }

$h = -1
foreach ($try in 1..6) {
  $h = [FKA]::FK_ConnectNet($mno, $ip, $port, 5000, 0, $pw, $lic)
  if ($h -gt 0) { break }
  "device busy (h=$h), retrying in 20 s..."; Start-Sleep 20
}
if ($h -le 0) { "connect failed h=$h"; exit 3 }
try {
  $dt = [DateTime]::MinValue
  if ([FKA]::FK_GetDeviceTime($h, [ref]$dt) -eq 1) { "Device clock: $($dt.ToString('yyyy-MM-dd HH:mm:ss'))   PC clock: $((Get-Date).ToString('yyyy-MM-dd HH:mm:ss'))" }

  "`n=== Current settings ==="
  foreach ($k in ($infos.Keys | Sort-Object)) { $v = 0; $r = [FKA]::FK_GetDeviceInfo($h, $k, [ref]$v); if ($r -eq 1) { '{0,-30} [{1,2}] = {2}' -f $infos[$k], $k, $v } else { '{0,-30} [{1,2}] = (n/a, ret {2})' -f $infos[$k], $k, $r } }
  # Negative values in the 30s-50s are IPv4 addresses packed into an int (e.g. device IP, gateway, server target).
  $unk = foreach ($k in (@(11, 12, 13) + @(15..23) + @(26..41) + @(43..65) + @(68..76))) { $v = 0; if ([FKA]::FK_GetDeviceInfo($h, $k, [ref]$v) -eq 1) {
      if ($v -lt -1000) { $u = [int64]$v + 4294967296; "[$k]=$v ($(($u -shr 24) -band 255).$(($u -shr 16) -band 255).$(($u -shr 8) -band 255).$($u -band 255))" } else { "[$k]=$v" } } }
  "other indexes (meaning unknown): $($unk -join ' ')"
  $s = ''
  foreach ($k in 1..10) { $v = 0; if ([FKA]::FK_GetDeviceStatus($h, $k, [ref]$v) -eq 1) { $s += "[$k]=$v " } }
  "device status: $s  (likely 1=admins 2=users 3=fingerprints 4=passwords 5=admin-log entries 6=new punches 8=all punches)"

  "`n=== Users (admins and blocked only; enroll, name, credential, flags) ==="
  $names = @{}
  $total = 0; $r = [FKA]::FK_ReadAllUserID($h)
  if ($r -eq 1) {
    while ($true) {
      $e = 0; $b = 0; $p = 0; $en = 0
      if ([FKA]::FK_GetAllUserID($h, [ref]$e, [ref]$b, [ref]$p, [ref]$en) -ne 1) { break }
      $total++
      if (-not $names.ContainsKey($e)) { $n = ' ' * 64; [void][FKA]::FK_GetUserName($h, $e, [ref]$n); $names[$e] = $n.Trim([char]0, ' ') }
      if ($p -ne 0 -or $en -eq 0) {
        $cred = if ($backups[$b]) { $backups[$b] } else { "finger $b" }
        '{0,5}  {1,-24} {2,-9} privilege={3}{4}' -f $e, $names[$e], $cred, $p, $(if ($en -eq 0) { '  BLOCKED' } else { '' })
      }
    }
    "($total credential records for $($names.Count) users; privilege 0 = normal user, others = device admin)"
  } else { "user list ret=$r" }

  "`n=== Admin log (oldest first) ==="
  $r = [FKA]::FK_LoadSuperLogData($h, 0)
  if ($r -ne 1) { "FK_LoadSuperLogData ret=$r (0 = RUNERR_NOSUPPORT: this device does not support reading the admin log; -8 would mean supported but empty)" }
  else {
    $count = 0
    while ($true) {
      $se = 0; $ge = 0; $m = 0; $b = 0; $t = [DateTime]::MinValue
      if ([FKA]::FK_GetSuperLogData($h, [ref]$se, [ref]$ge, [ref]$m, [ref]$b, [ref]$t) -ne 1) { break }
      $count++
      $act = if ($actions[$m]) { $actions[$m] } else { "action $m" }
      $who = if ($se -eq 0) { 'device/PC' } else { "$se $($names[$se])" }
      $target = if ($ge) { "-> $ge $($names[$ge])" } else { '' }
      $cred = if ($m -in 3, 4, 5, 6, 7 -and $b -ne 0) { if ($backups[$b]) { "($($backups[$b]))" } else { "(finger $b)" } } else { '' }
      '{0}  by {1,-24} {2} {3} {4}' -f $t.ToString('yyyy-MM-dd HH:mm:ss'), $who, $act, $target, $cred
    }
    "($count admin log entries)"
  }
} finally { [FKA]::FK_DisConnect($h) }
