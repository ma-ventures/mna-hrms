pktmon stop 2>&1 | Out-Null; pktmon filter remove 2>&1 | Out-Null
Remove-Item C:\attendance-sync\logs\device-traffic.etl -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 5006 -State Listen -ErrorAction SilentlyContinue | % { Stop-Process -Id $_.OwningProcess -Force }
schtasks /Delete /F /TN "HRMS-PushCapture" 2>&1 | Out-Null
Remove-NetFirewallRule -DisplayName "HRMS push capture 5006 (device only)" -ErrorAction SilentlyContinue
"capture stopped: " + (-not (Get-NetTCPConnection -LocalPort 5006 -State Listen -ErrorAction SilentlyContinue))
"task removed: " + (-not (schtasks /Query /TN "HRMS-PushCapture" 2>$null))
"firewall rule removed: " + (-not (Get-NetFirewallRule -DisplayName "HRMS push capture 5006 (device only)" -ErrorAction SilentlyContinue))
"pktmon: " + ((pktmon status 2>&1 | Select -First 1) -join '')
