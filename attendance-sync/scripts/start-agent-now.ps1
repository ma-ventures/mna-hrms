# Opens the agent window in the logged-in user's desktop session (from SSH/session 0).
$a = New-ScheduledTaskAction -Execute "cmd.exe" -Argument '/c start "Attendance Agent" "C:\attendance-sync\run-agent.bat"' -WorkingDirectory "C:\attendance-sync"
$p = New-ScheduledTaskPrincipal -UserId "admin" -LogonType Interactive
Register-ScheduledTask -TaskName "Attendance-Agent-Start" -Action $a -Principal $p -Force | Out-Null
Start-ScheduledTask -TaskName "Attendance-Agent-Start"
Start-Sleep 15
Unregister-ScheduledTask -TaskName "Attendance-Agent-Start" -Confirm:$false
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'src\\agent' } | ForEach-Object { "agent running: PID {0} session {1}" -f $_.ProcessId, $_.SessionId }
$log = Get-ChildItem C:\attendance-sync\logs\agent-*.log -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1
if ($log) { "--- $($log.Name)"; Get-Content $log.FullName -Tail 12 } else { "no log yet" }
