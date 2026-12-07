# Biometric & CPTAMS Integration — Status, Issues & Error Log

_Last updated: 2026-12-05_

---

## 1. Current Status & What Is Working

- **HRMS Database:** Migrated to DigitalOcean Managed MySQL (`hrms-markanthony`).
- **Automated Sync Script ([cptams-sync.mjs](../server/scripts/cptams-sync.mjs) & [attendance-sync/](.)):**
  - Connects to CPTAMS SQL Server (`cptamsDB` via `127.0.0.1:1433` on the HR PC, or `desktop-dfoup2n.local` / `192.168.0.83:1433` over LAN) using read-only login `hrms_sync`.
  - Syncs **employees** from `employeeMaster` + `department` + `designation`:
    - `248` CPTAMS employees synced (`63` named employees set to `ACTIVE` with `<firstname>.markanthony@gmail.com`; `185` unnamed `NONAME` biometric slots set to `INACTIVE`).
    - `12` seed/demo accounts renamed from `EMP-001`–`EMP-012` to `EMP-99901`–`EMP-99912` to avoid ID collisions.
  - Syncs **attendance** from `logMaster` (last 7 days) into `attendance_master` using `timezone: 'Z'` in `mysql2` so IST punch times display accurately (e.g., `08:53:02 am` IST).
  - **Standalone HR PC Package (`attendance-sync/`):** Deployed on the HR Windows PC and verified live (`last_sync: 2026-12-05T11:25:28.867Z` / `04:55:28 pm IST`, `75` rows for `2026-12-05`) with 15-minute Windows Task Scheduler (`setup-task.bat`).
- **Frontend Fixes:**
  - Added `Sort` dropdown (`Name: A → Z`, `Name: Z → A`, numeric `Emp ID: Ascending` / `Descending`) in [EmployeeDirectory.tsx](../../client/src/modules/employees/EmployeeDirectory.tsx).
  - Fixed UTF-8 em-dash mojibake (`â€”` → `—`), added `No Data` to the heatmap legend, and added `Last CPTAMS Sync` timestamp in [AttendanceManagement.tsx](../../client/src/modules/attendance/AttendanceManagement.tsx) and [AttendanceHeatmap.tsx](../../client/src/modules/attendance/components/AttendanceHeatmap.tsx).

---

## 2. The Core Problem Right Now

1. **Dependency on the HR Windows PC (`192.168.0.83`):**
   - `cptams-sync.mjs` reads from `cptamsDB` on the HR laptop.
   - When the HR laptop is asleep/off, changes Wi-Fi IP, or HR is on leave, `cptams-sync.mjs` cannot connect (`ENOTFOUND desktop-dfoup2n.local` / `Failed to connect to 192.168.0.83:1433`).
2. **Goal:**
   - Pull attendance directly from the **CP Plus CP-VTA-M1143** biometric machine (`192.168.0.224:5005`) or run a backup CP TAMs Pro / `FKAttend.dll` client on Mac/UTM without needing the HR laptop.

---

## 3. What We Tried & Exact Errors Faced

### A. Running CP TAMs Pro (`InFlow.exe`) inside UTM (Windows 11 ARM64)
1. **Initial Launch:** `InFlow.exe` opened and displayed the `DATABASE CONNECTION` dialog.
2. **After Saving Connection (`192.168.0.83,1433`):** `InFlow.exe` began exiting immediately on startup (`HasExited=True`, `ExitCode=-1`) with no crash entry in Windows Event Viewer and only `INFO InFlow.App: Connecting...` in `logs\cptamslog.txt`.
3. **Installing Local SQL Server 2025 (`MSSQLSERVER` on `localhost`):**
   - Created `cptamsDB`.
   - Running `inflowScript.sql` (1.15 MB, no `GO` batches) as one batch timed out (`Execution Timeout Expired`).
   - Splitting into `541` statements created `87` tables (`304` succeeded, `236` failed due to splitting inside `BEGIN...END` blocks; `Appsettings` remained at `0` rows).
4. **Resetting Config Files & Reinstalling:**
   - Updated `InFlow.exe.config` to `data source=localhost;initial catalog=cptamsDB;Integrated Security=True;`.
   - Reset `cpsettings.txt` (`0`), `sqlupdatesetting.txt` (`0`), and cleared `cptamsdb.txt` (which holds the encrypted connection string).
   - Uninstalled, deleted `C:\Program Files (x86)\CP Plus`, reinstalled, and tested Windows 11 ARM64 x86 emulation settings.
   - **Result:** `InFlow.exe` still exits with `ExitCode=-1` on Windows 11 ARM64 (likely due to legacy 32-bit native OCX/C++ DLLs: `FKRealSvr.ocx`, `AxImage.ocx`, `RealSvrOcxTcp.ocx`, `opencv_core220.dll`).

### B. Probing the Biometric Machine Directly from macOS (`192.168.0.245`)
- Scanned `192.168.0.1–254` and found the biometric machine at **`192.168.0.224:5005`**.
- **Result:** TCP connection succeeds, but the machine does **not** broadcast unsolicited data and does **not** respond to HTTP (`GET /` timed out). It requires CP Plus's proprietary binary **FK TCP protocol** (`FKAttend.dll` / `FK623Attend.dll`).

### C. Calling `FKAttend.dll` / `AdityaInFlow.Device.dll` Directly from UTM (32-bit PowerShell)
- `Test-NetConnection 192.168.0.224 -Port 5005` → `TcpTestSucceeded: True` (UTM can reach the machine).
- Loaded 32-bit `FKAttend.dll`, `FK623Attend.dll`, and `AdityaInFlow.Device.dll` via `SysWOW64\WindowsPowerShell\v1.0\powershell.exe`.
- **Error:** `FK_ConnectNet(...)` returned **`h = -2` (`RUNERR_NO_OPEN_COMM`)** across:
  - Licenses `0`, `1261`, `1262`
  - Protocols `0` (`PROTOCOL_TCPIP`) and `1` (`PROTOCOL_UDP`)
  - Machine numbers `0..5`
- **Why `-2` (`RUNERR_NO_OPEN_COMM`) is happening:**
  1. `Net Pwd` on the biometric machine (**Menu → Network**) may not be `0` (`Device Id` was confirmed as `1`, `IP: 192.168.0.224`, `Port: 5005`, `Model: CP-VTA-M1143`).
  2. UTM is on NAT (`192.168.64.3`) instead of **Bridged** (`192.168.0.x`), which can cause `FKAttend.dll` / device firmware to reject the handshake.
  3. `InFlow.exe` may pass a different `anLicense` integer to `FK_ConnectNet` than `1261`.

### D. Parallel Database MySQL (`CP TAMs Pro` → DigitalOcean MySQL)
- Created `cptams_parallel_logs` table in DigitalOcean MySQL (`hrms-markanthony`).
- Configured `PARALLEL DATABASE SETTINGS - MYSQL` in CP TAMs Pro on the HR laptop.
- **Error:** `"error please contact admin"` — CP TAMs Pro bundles `MySql.Data.dll` v6.9.12 (~2018), which does not support MySQL 8's `caching_sha2_password` (`doadmin` uses `caching_sha2_password`) or DigitalOcean's custom port `25060` + required TLS handshake.

### E. Second Native x86-64 Windows PC Setup
- Initial launch hung for ~25s (`InFlow.DMP`: `No exception recorded`, hang report) because it was pointed at the offline/sleeping HR PC (`192.168.0.83:1433`).
- Reset `cpsettings.txt` (`0`) / `cptamsdb.txt` (empty) and updated `InFlow.exe.config` to `data source=localhost\SQLCPTAMS;initial catalog=cptamsDB;Integrated Security=True;` for standalone operation.
- Default CP TAMs Pro login credentials: **`admin` / `admin`**.

---

## 4. Next Steps / Options

1. **Check Machine Settings:** On the CP-VTA-M1143 (`192.168.0.224`), open **Menu → Network** and note `Device No`, `Net Pwd`, and `Mode`.
2. **Switch UTM to Bridged (Wi-Fi):** Put UTM directly on `192.168.0.x` and re-test `FK_ConnectNet`.
3. **Extract `anLicense` from `InFlow.exe`:** Inspect the `FK_ConnectNet` call in `InFlow.exe` to get the exact `anLicense` value.
4. **Alternative Fallbacks:**
   - **USB Export:** Under **Menu → Report** on CP-VTA-M1143, export `Summary.xls` or `agl000001.txt` to a FAT32 USB drive (< 32 GB).
   - **Push SDK (`Internet` Mode):** Contact CP Plus Support (`support@cpplusworld.com` / `8800952952`) for their Push/ADMS protocol docs so the machine pushes punches straight to `POST /attendance/hardware-punch`.
