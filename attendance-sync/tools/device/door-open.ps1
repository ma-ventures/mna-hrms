$sdk = 'C:\Program Files (x86)\CP Plus\CPTAMs Pro\FK623Attend.dll'
Set-Location 'C:\Program Files (x86)\CP Plus\CPTAMs Pro'
Add-Type -TypeDefinition @"
using System.Runtime.InteropServices;
public static class FKD {
  [DllImport(@"$sdk")] public static extern int FK_ConnectNet(int m, string ip, int port, int timeout, int proto, int pwd, int lic);
  [DllImport(@"$sdk")] public static extern void FK_DisConnect(int h);
  [DllImport(@"$sdk")] public static extern int FK_SetDoorStatus(int h, int st);
  [DllImport(@"$sdk")] public static extern int FK_GetDoorStatus(int h, ref int st);
}
"@
$h = -1
for ($i = 0; $i -lt 6 -and $h -lt 1; $i++) {
  $h = [FKD]::FK_ConnectNet(1, '192.168.0.224', 5005, 5000, 0, 0, 1263)
  if ($h -lt 1) { "connect h=$h, retry in 15 s"; Start-Sleep 15 }
}
if ($h -lt 1) { "could not connect"; exit 3 }
try {
  "$(Get-Date -Format 'HH:mm:ss') sending DOOR_COMMNAD (3 = open once)"
  $r = [FKD]::FK_SetDoorStatus($h, 3); "SetDoorStatus(3) ret=$r"
  Start-Sleep 2
  $s = 0; $r2 = [FKD]::FK_GetDoorStatus($h, [ref]$s); "GetDoorStatus ret=$r2 value=$s"
} finally { [FKD]::FK_DisConnect($h); "disconnected" }
