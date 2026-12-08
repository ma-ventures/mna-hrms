$find = { Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'src\\agent' } }
& $find | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; "stopped $($_.ProcessId)" }
Start-Sleep 25
& $find | ForEach-Object { "running PID $($_.ProcessId) session $($_.SessionId)" }
Get-Content (Get-ChildItem C:\attendance-sync\logs\agent-*.log | Sort-Object LastWriteTime | Select-Object -Last 1).FullName -Tail 10
