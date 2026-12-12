param([string]$ServerIp = '192.168.0.246', [int]$ServerPort = 5006, [int]$Request = 1)
$sdk = 'C:\Program Files (x86)\CP Plus\CPTAMs Pro\FK623Attend.dll'
$envs = @{}; Get-Content C:\attendance-sync\.env | ? { $_ -match '^\s*([A-Z_]+)\s*=\s*(.*)$' } | % { $envs[$Matches[1]] = $Matches[2].Trim().Trim('"') }
$ip = if ($envs.DEVICE_IP) { $envs.DEVICE_IP } else { '192.168.0.224' }; $port = [int]$(if ($envs.DEVICE_PORT) { $envs.DEVICE_PORT } else { 5005 })
$mno = [int]$(if ($envs.DEVICE_MACHINE_NO) { $envs.DEVICE_MACHINE_NO } else { 1 }); $lic = [int]$(if ($envs.DEVICE_LICENSE) { $envs.DEVICE_LICENSE } else { 1263 }); $pw = [int]$(if ($envs.DEVICE_PASSWORD) { $envs.DEVICE_PASSWORD } else { 0 })
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public static class FKS {
  [DllImport(@"$sdk", CharSet = CharSet.Ansi)] public static extern int FK_ConnectNet(int m, string ip, int port, int timeout, int proto, int pw, int lic);
  [DllImport(@"$sdk")] public static extern void FK_DisConnect(int h);
  [DllImport(@"$sdk")] public static extern int FK_GetServerNetInfo(int h, [MarshalAs(UnmanagedType.LPStr)] ref string ip, ref int port, ref int req);
  [DllImport(@"$sdk", CharSet = CharSet.Ansi)] public static extern int FK_SetServerNetInfo(int h, string ip, int port, int req);
}
"@
$h = [FKS]::FK_ConnectNet($mno, $ip, $port, 5000, 0, $pw, $lic)
if ($h -lt 0) { "connect failed h=$h"; exit 1 }
try {
  $a = ' ' * 64; $p = 0; $r = 0; [void][FKS]::FK_GetServerNetInfo($h, [ref]$a, [ref]$p, [ref]$r); "before: ip=$($a.Trim()) port=$p request=$r"
  $ret = [FKS]::FK_SetServerNetInfo($h, $ServerIp, $ServerPort, $Request); "set ret=$ret"
  $a = ' ' * 64; $p = 0; $r = 0; [void][FKS]::FK_GetServerNetInfo($h, [ref]$a, [ref]$p, [ref]$r); "after:  ip=$($a.Trim()) port=$p request=$r"
} finally { [FKS]::FK_DisConnect($h) }
