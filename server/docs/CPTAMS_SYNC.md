# CPTAMS Pro Biometric Attendance Sync — How It Works

## Overview
Our office biometric devices push punch logs into **CPTAMS Pro**, which stores them in a local **Microsoft SQL Server 2025** database (`cptamsDB` on the HR Windows PC `DESKTOP-DFOUP2N`, instance `SQLCPTAMS`).

Instead of HR manually exporting Excel/CSV sheets from CPTAMS Pro every day, we built an automated bridge from `cptamsDB` into our HRMS PostgreSQL database (`AttendanceMaster`).

---

## 1. How the HR Windows PC Was Configured (One-Time Setup)
1. **Read-Only SQL Login (`hrms_sync`):** Created a read-only SQL Server login (`db_datareader` on `cptamsDB`) so our sync script can safely read attendance without needing the `sa` password.
2. **Mixed Mode Authentication:** Enabled SQL Server + Windows Authentication (`LoginMode = 2`) and restarted `SQL Server (SQLCPTAMS)` so `hrms_sync` can log in over the network.
3. **TCP/IP Port `1433` & Firewall:** Enabled TCP/IP on `SQLCPTAMS` (static port `1433`) in SQL Server Configuration Manager and allowed inbound TCP `1433` in Windows Defender Firewall.
4. **Dynamic Hostname (`desktop-dfoup2n.local`):** Because the HR PC's Wi-Fi IP (`192.168.0.83`) can change via DHCP, the script resolves `desktop-dfoup2n.local` automatically via mDNS.

---

## 2. Which CPTAMS Tables Are Used
- **`logMaster`:** Stores every raw biometric punch (`UserCode`, `time`). We use this instead of `logsCalculated` because `logMaster` updates in real time (even before HR clicks *Calculate* in CPTAMS Pro).
- **`employeeMaster`:** Maps the numeric biometric `code` (`464`) to the company `employeeCode` (`MNA0464`), `name`, and `emailOfficial`.
- **`cptams-sync.mjs` groups `logMaster` by employee + date:**
  - `MIN(time)` → `firstPunchIn`
  - `MAX(time)` (if > 1 punch) → `lastPunchOut`
  - `DATEDIFF` → `totalWorkHours`
  - First punch after **09:45 AM** → `isLate = true`

---

## 3. How Data Enters the HRMS
- **API Endpoint:** `POST /attendance/cptams-sync` ([attendance.controller.ts](../src/modules/attendance/attendance.controller.ts), [attendance.service.ts](../src/modules/attendance/attendance.service.ts))
  - Matches each CPTAMS record to an HRMS `User` by `employeeId`, `email`, or `name`.
  - Upserts `(userId, attendanceDate)` into `AttendanceMaster` (so re-running never creates duplicate rows).
- **Sync Script:** [cptams-sync.mjs](../scripts/cptams-sync.mjs)
  - Pulls the last 7 days (`CPTAMS_LOOKBACK_DAYS=7`) from `cptamsDB`.
  - Calls `POST http://localhost:3000/attendance/cptams-sync` if the NestJS server is running, or falls back to writing directly to PostgreSQL (`DATABASE_URL`).
  - Run manually anytime: `node --env-file=.env scripts/cptams-sync.mjs --once`
  - Run continuously every 5 mins: `node --env-file=.env scripts/cptams-sync.mjs`

---

## 4. Daily 11:00 AM Auto-Sync (macOS `launchd`)
- Installed at `~/Library/LaunchAgents/com.maventures.cptams-sync.plist`.
- Runs `node --env-file=.env scripts/cptams-sync.mjs --once` every day at **11:00 AM** and logs output to `/tmp/cptams-sync.log`.
