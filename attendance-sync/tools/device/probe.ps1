$sdk = 'C:\Program Files (x86)\CP Plus\CPTAMs Pro\FK623Attend.dll'
$envs = @{}; Get-Content C:\attendance-sync\.env | ? { $_ -match '^\s*([A-Z_]+)\s*=\s*(.*)$' } | % { $envs[$Matches[1]] = $Matches[2].Trim().Trim('"') }
$ip = if ($envs.DEVICE_IP) { $envs.DEVICE_IP } else { '192.168.0.224' }; $port = [int]$(if ($envs.DEVICE_PORT) { $envs.DEVICE_PORT } else { 5005 })
$mno = [int]$(if ($envs.DEVICE_MACHINE_NO) { $envs.DEVICE_MACHINE_NO } else { 1 }); $lic = [int]$(if ($envs.DEVICE_LICENSE) { $envs.DEVICE_LICENSE } else { 1263 }); $pw = [int]$(if ($envs.DEVICE_PASSWORD) { $envs.DEVICE_PASSWORD } else { 0 })
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public static class FKP {
  [DllImport(@"$sdk", CharSet = CharSet.Ansi)] public static extern int FK_ConnectNet(int m, string ip, int port, int timeout, int proto, int pw, int lic);
  [DllImport(@"$sdk")] public static extern void FK_DisConnect(int h);
  [DllImport(@"$sdk")] public static extern int FK_GetProductData(int h, int idx, [MarshalAs(UnmanagedType.LPStr)] ref string val);
  [DllImport(@"$sdk")] public static extern int FK_GetServerNetInfo(int h, [MarshalAs(UnmanagedType.LPStr)] ref string ip, ref int port, ref int req);
  [DllImport(@"$sdk")] public static extern int FK_GetDoorStatus(int h, ref int st);
  [DllImport(@"$sdk")] public static extern int FK_GetDeviceStatus(int h, int idx, ref int v);
  [DllImport(@"$sdk")] public static extern int FK_GetDeviceVersion(int h, ref int v);
}
"@
$h = [FKP]::FK_ConnectNet($mno, $ip, $port, 5000, 0, $pw, $lic)
if ($h -lt 0) { "connect failed h=$h"; exit }
try {
  for ($i = 0; $i -le 4; $i++) { $s = ' ' * 256; $r = [FKP]::FK_GetProductData($h, $i, [ref]$s); "product[$i] ret=$r '$($s.Trim())'" }
  $v = 0; $r = [FKP]::FK_GetDeviceVersion($h, [ref]$v); "version ret=$r value=$v"
  $sip = ' ' * 64; $sp = 0; $sr = 0; $r = [FKP]::FK_GetServerNetInfo($h, [ref]$sip, [ref]$sp, [ref]$sr); "serverNetInfo ret=$r ip='$($sip.Trim())' port=$sp request=$sr"
  $d = 0; $r = [FKP]::FK_GetDoorStatus($h, [ref]$d); "doorStatus ret=$r value=$d"
  foreach ($k in 1..6) { $n = 0; $r = [FKP]::FK_GetDeviceStatus($h, $k, [ref]$n); "deviceStatus[$k] ret=$r value=$n" }
} finally { [FKP]::FK_DisConnect($h) }
