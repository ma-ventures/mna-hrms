# Reads every user's name from the CP Plus terminal and prints one line per
# user: enrollNo<TAB>name. Read-only; nothing on the device changes.
#
# Uses FKAttend.dll (the DLL CP TAMs uses for names). FK623Attend.dll, which
# read-device.ps1 uses for punches, returns blank names on this device.
#
# MUST run under 32-bit PowerShell (the FK SDK DLLs are 32-bit):
#   C:\Windows\SysWOW64\WindowsPowerShell\v1.0\powershell.exe -File read-names.ps1
#
# Exit codes match read-device.ps1: 2 setup, 3 connect failed (busy/offline), 4 read failed.
param(
  [string]$Ip = $(if ($env:DEVICE_IP) { $env:DEVICE_IP } else { '192.168.0.224' }),
  [int]$Port = $(if ($env:DEVICE_PORT) { [int]$env:DEVICE_PORT } else { 5005 }),
  [int]$MachineNo = $(if ($env:DEVICE_MACHINE_NO) { [int]$env:DEVICE_MACHINE_NO } else { 1 }),
  [int]$License = $(if ($env:DEVICE_LICENSE) { [int]$env:DEVICE_LICENSE } else { 1263 }),
  [int]$NetPassword = $(if ($env:DEVICE_PASSWORD) { [int]$env:DEVICE_PASSWORD } else { 0 }),
  [string]$SdkDir = $(if ($env:FK_SDK_DIR) { $env:FK_SDK_DIR } else { 'C:\Program Files (x86)\CP Plus\CPTAMs Pro' })
)
$ErrorActionPreference = 'Stop'
if ([Environment]::Is64BitProcess) { [Console]::Error.WriteLine('read-names.ps1 must run in 32-bit PowerShell (SysWOW64).'); exit 2 }
if (-not (Test-Path (Join-Path $SdkDir 'FKAttend.dll'))) { [Console]::Error.WriteLine("FKAttend.dll not found in $SdkDir (set FK_SDK_DIR)."); exit 2 }

Set-Location $SdkDir   # the SDK loads sibling DLLs from the working directory
$dll = Join-Path $SdkDir 'FKAttend.dll'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class FKNames {
  [DllImport(@"$dll", CharSet = CharSet.Ansi)] public static extern int FK_ConnectNet(int machineNo, string ip, int port, int timeout, int protocol, int netPassword, int license);
  [DllImport(@"$dll", CharSet = CharSet.Ansi)] public static extern void FK_DisConnect(int h);
  [DllImport(@"$dll", CharSet = CharSet.Ansi)] public static extern int FK_ReadAllUserID(int h);
  [DllImport(@"$dll", CharSet = CharSet.Ansi)] public static extern int FK_GetAllUserID(int h, ref int enrollNo, ref int backupNo, ref int privilege, ref int enabled);
  [DllImport(@"$dll", CharSet = CharSet.Ansi)] public static extern int FK_GetUserName(int h, int enrollNo, ref string name);
}
"@

$h = [FKNames]::FK_ConnectNet($MachineNo, $Ip, $Port, 5000, 0, $NetPassword, $License)
if ($h -le 0) { [Console]::Error.WriteLine("FK_ConnectNet failed (h=$h) for ${Ip}:${Port}."); exit 3 }
try {
  $r = [FKNames]::FK_ReadAllUserID($h)
  if ($r -ne 1) { [Console]::Error.WriteLine("FK_ReadAllUserID failed (ret=$r)."); exit 4 }
  $ids = New-Object 'System.Collections.Generic.SortedSet[int]'
  while ($true) {
    $e = 0; $b = 0; $p = 0; $en = 0
    if ([FKNames]::FK_GetAllUserID($h, [ref]$e, [ref]$b, [ref]$p, [ref]$en) -ne 1) { break }   # -7 = end of list
    [void]$ids.Add($e)
  }
  $sb = New-Object System.Text.StringBuilder
  foreach ($id in $ids) {
    $n = New-Object string ([char]' '), 256   # buffer the DLL writes into
    if ([FKNames]::FK_GetUserName($h, $id, [ref]$n) -eq 1 -and $n) {
      $clean = ($n -replace '[\x00-\x1F\x7F]', ' ').Trim()
      if ($clean) { [void]$sb.Append($id).Append("`t").Append($clean).Append("`n") }
    }
  }
  [Console]::Out.Write($sb.ToString())
  [Console]::Error.WriteLine("read-names: $($ids.Count) users")
} finally {
  [FKNames]::FK_DisConnect($h)
}
