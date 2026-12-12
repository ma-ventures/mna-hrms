$dll = 'C:\Program Files (x86)\CP Plus\CPTAMs Pro\AdityaInFlow.Device.dll'
$bytes = [IO.File]::ReadAllBytes($dll)
$asm = [Reflection.Assembly]::Load($bytes)
try { $types = $asm.GetTypes() } catch [Reflection.ReflectionTypeLoadException] { $types = $_.Exception.Types | ? { $_ } }
$t = $types | ? { $_.Name -eq 'enumDoorStatus' }
foreach ($f in $t.GetFields('Public,Static')) { "{0} = {1}" -f $f.Name, [int]$f.GetRawConstantValue() }
"time " + (Get-Date -Format 'HH:mm:ss')
