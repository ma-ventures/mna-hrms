# Biometric / CP TAMs manuals

Vendor documentation for the CP Plus FK-series terminal (192.168.0.224:5005) and CP TAMs, kept here
so we don't have to hunt for it again. Reference only: the agent never uses anything that writes to
or clears the device.

| File | What it is | Source |
|---|---|---|
| `FKAttend-SDK-Users-Manual-v2.5x.pdf` | FKAttend SDK manual (OCX + DLL interface, rev. up to 2.5x, 2009). Same `FK_*` API as `FK623Attend.dll` on the node. | Public copy in the nicolabelluti blog repo (git.nicolabelluti.me, post "reverse-engineering-an-attendance-reader"). SHA-256 `3819d595d1711b62c32dad43dee21416cd06cd0309fee4f287821453d8176113` |
| `CPTAMs-Pro-Admin-Reference-Guide.chm` | CP TAMs Pro admin help file (open on Windows by double-clicking). | Copied from `C:\Program Files (x86)\CP Plus\CPTAMs Pro\` on the Windows node. Vendor file, kept local only (not in git; the repo is public). |

Not saved (no downloadable copy): the newer v2.876 manual on Scribd (documents 585249433 and
635830463 "FKAttend Manual2") and its mirrors on pdfcoffee.com / kupdf.net.

## What we learned from the SDK manual (2026-12-18)

- `FK_LoadGeneralLogData(h, readMark)`: `readMark = 1` downloads only unread punches and marks them
  read; `0` downloads all (what `src/read-device.ps1` uses, ~20 s for ~35.7k punches).
- `FK_GetDeviceStatus` index 6 = unread punches, 8 = all punches. On 2026-12-18 the device had
  35,723 punches and 32 unread, so CP TAMs reads with `readMark = 1`. Using `readMark = 1` in the
  agent would take punches away from CP TAMs; not safe while HR uses CP TAMs.
- There is no partial/by-date download, and no way to add, edit or delete a single punch: only
  load/read all, or `FK_EmptyGeneralLogData` (erases everything; never call it).
- No photo or face functions in this version. Enroll data covers fingerprints (backup 0-9),
  password (10) and card (11). `FK_GetLogPhoto` exists in the DLL but is undocumented here and
  returned -6 on this device.
- Real-time push of punches exists (`FKRealSvr.ocx` / `RealSvrOcxTcp.ocx`, both in the CP TAMs
  folder) but isn't documented in this version.

## Door status (tested 2026-12-21)

Read-only probe on the node with 32-bit PowerShell, both `FK623Attend.dll` and `FKAttend.dll`:

- `FK_GetDoorStatus` returned `-6` (RUNERR_NON_CARRYOUT) on both DLLs: the device doesn't answer it.
  Documented values would be 0 = device controls the door, 1 = open, 2 = closed, 3 = opened by command.
- `FK_GetDeviceInfo` index 5 (`DI_LOCK_CTRL`, door control flag) = `0`: door/lock control is off.
- The punch log (35,859 entries) has no door events (verify modes 10-17). Modes seen: 1 = fingerprint
  (6,079) and 20 = undocumented here, most likely face (29,780).
- So the terminal has no lock or door sensor wired/enabled; door status isn't readable until one is.
  `FK_SetDoorStatus` was not called (it would open/close the door).
