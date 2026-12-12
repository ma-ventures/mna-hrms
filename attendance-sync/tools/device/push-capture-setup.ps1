schtasks /Create /F /TN "HRMS-PushCapture" /TR "C:\attendance-sync\tools\device\run-capture.bat" /SC ONCE /ST 23:59 /RU SYSTEM | Out-Null
schtasks /Run /TN "HRMS-PushCapture" | Out-Null
Start-Sleep 4
Get-Content C:\attendance-sync\logs\push-capture.log -Tail 3 -ErrorAction SilentlyContinue
(Get-NetTCPConnection -LocalPort 5006 -State Listen -ErrorAction SilentlyContinue | Select -First 1 | % { "listening pid $($_.OwningProcess)" })
Get-NetFirewallRule -DisplayName "HRMS push capture 5006 (device only)" | % { "firewall: $($_.DisplayName) enabled=$($_.Enabled)" }
