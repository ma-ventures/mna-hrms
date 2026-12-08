# Reads attendance punches directly from the CP Plus biometric terminal (FK SDK)
# and prints them to stdout as CSV lines: enrollNo,yyyy-MM-ddTHH:mm:ss
#
# MUST run under 32-bit PowerShell (the FK SDK DLLs are 32-bit):
#   C:\Windows\SysWOW64\WindowsPowerShell\v1.0\powershell.exe -File read-device.ps1 -Since 2026-12-01
#
# Uses readMark = 0 ("read all"), so punches are NOT marked as downloaded on the
# device; this is safe to run alongside CP TAMs. The connection is held only
# for the download (~25-35 s) and always closed, so CP TAMs can use the device
# between syncs.
#
# -CountOnly: print only "COUNT,<n>" (how many punches the device stores) and
# exit. Takes under a second, so the agent can skip the full download when
# nothing new has been punched.
param(
  [switch]$CountOnly,
  [string]$Since = (Get-Date).AddDays(-7).ToString('yyyy-MM-dd'),
  [string]$Ip = $(if ($env:DEVICE_IP) { $env:DEVICE_IP } else { '192.168.0.224' }),
  [int]$Port = $(if ($env:DEVICE_PORT) { [int]$env:DEVICE_PORT } else { 5005 }),
  [int]$MachineNo = $(if ($env:DEVICE_MACHINE_NO) { [int]$env:DEVICE_MACHINE_NO } else { 1 }),
  [int]$License = $(if ($env:DEVICE_LICENSE) { [int]$env:DEVICE_LICENSE } else { 1263 }),
  [int]$NetPassword = $(if ($env:DEVICE_PASSWORD) { [int]$env:DEVICE_PASSWORD } else { 0 }),
  [string]$SdkDir = $(if ($env:FK_SDK_DIR) { $env:FK_SDK_DIR } else { 'C:\Program Files (x86)\CP Plus\CPTAMs Pro' })
)

$ErrorActionPreference = 'Stop'

if ([Environment]::Is64BitProcess) {
  [Console]::Error.WriteLine('read-device.ps1 must run in 32-bit PowerShell (SysWOW64).')
  exit 2
}
if (-not (Test-Path (Join-Path $SdkDir 'FK623Attend.dll'))) {
  [Console]::Error.WriteLine("FK623Attend.dll not found in $SdkDir (set FK_SDK_DIR).")
  exit 2
}

# The SDK loads sibling DLLs (FKAttend.dll etc.) from the working directory.
Set-Location $SdkDir
$dll = Join-Path $SdkDir 'FK623Attend.dll'

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class FKDevice {
  [DllImport(@"$dll", CharSet = CharSet.Ansi)]
  public static extern int FK_ConnectNet(int machineNo, string ip, int port, int timeout, int protocol, int netPassword, int license);
  [DllImport(@"$dll")] public static extern void FK_DisConnect(int h);
  [DllImport(@"$dll")] public static extern int FK_LoadGeneralLogData(int h, int readMark);
  [DllImport(@"$dll")] public static extern int FK_GetGeneralLogData(int h, ref int enrollNo, ref int verifyMode, ref int inOutMode, ref DateTime dt);
  [DllImport(@"$dll")] public static extern int FK_GetDeviceStatus(int h, int statusIndex, ref int value);
}
"@

$sinceDate = [DateTime]::ParseExact($Since, 'yyyy-MM-dd', $null)

$h = [FKDevice]::FK_ConnectNet($MachineNo, $Ip, $Port, 5000, 0, $NetPassword, $License)
if ($h -le 0) {
  [Console]::Error.WriteLine("FK_ConnectNet failed (h=$h) for ${Ip}:${Port}. The device may be busy or offline.")
  exit 3
}

# Status 8 = all general (punch) logs stored on the device, read or not.
$ALL_GLOG_COUNT = 8

try {
  if ($CountOnly) {
    $n = 0
    $r = [FKDevice]::FK_GetDeviceStatus($h, $ALL_GLOG_COUNT, [ref]$n)
    if ($r -ne 1) {
      [Console]::Error.WriteLine("FK_GetDeviceStatus failed (ret=$r).")
      exit 5
    }
    [Console]::Out.Write("COUNT,$n")
    exit 0
  }

  $r = [FKDevice]::FK_LoadGeneralLogData($h, 0)
  if ($r -ne 1) {
    [Console]::Error.WriteLine("FK_LoadGeneralLogData failed (ret=$r).")
    exit 4
  }

  $out = New-Object System.Text.StringBuilder
  $count = 0
  while ($true) {
    $enroll = 0; $verify = 0; $io = 0; $dt = [DateTime]::MinValue
    $g = [FKDevice]::FK_GetGeneralLogData($h, [ref]$enroll, [ref]$verify, [ref]$io, [ref]$dt)
    if ($g -ne 1) { break }   # -7 = no more data
    if ($dt -ge $sinceDate) {
      [void]$out.Append($enroll).Append(',').Append($dt.ToString('yyyy-MM-ddTHH:mm:ss')).Append("`n")
      $count++
    }
  }
  [Console]::Out.Write($out.ToString())
  [Console]::Error.WriteLine("read-device: $count punches since $Since")
} finally {
  # Always release the device: it serves one TCP session at a time, and CP TAMs
  # (or the next sync) must be able to connect. Runs on errors and exit too.
  [FKDevice]::FK_DisConnect($h)
  [Console]::Error.WriteLine("read-device: disconnected from ${Ip}:${Port}")
}
