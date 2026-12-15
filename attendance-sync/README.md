# Biometric → HRMS Attendance Agent

Reads punches **directly from the CP Plus biometric device** (192.168.0.224:5005) and uploads them to the HRMS API, which validates them and writes attendance. This PC holds **no database credentials**. CP TAMs and the HR laptop are not needed.

- Syncs every 15 min **on the clock** (:00/:15/:30/:45) and sends only employee-days with new punches.
- Pauses outside sync hours (`SYNC_ACTIVE_FROM`–`SYNC_ACTIVE_UNTIL` in `.env`, e.g. 08:00–21:00) and resumes in the morning; overnight punches go up with the first morning sync.
- No scheduled syncs on days off (`SYNC_OFF_DAYS`, default `SUN`). The dashboard button still works; Monday's first sync reads back to the last full read, so Saturday-night and Sunday punches are kept.
- HR can trigger a sync from the dashboard (**Attendance → Sync from Biometric**). The command and the uploads use one key-protected WebSocket (`wss://` required outside the office LAN).
- Runs in a visible cmd window. Logs are in `logs\agent-YYYY-MM-DD.log` and kept 30 days.

Full docs (architecture, security model, config, troubleshooting, history): [docs/BIOMETRIC_INTEGRATION_LOG.md](docs/BIOMETRIC_INTEGRATION_LOG.md)

## Setup (Windows node, on Markanthony_Digital Wi-Fi)
1. Install Node.js LTS (v20+) and CP TAMs Pro. Only its SDK DLLs are used.
2. Copy this folder to `C:\attendance-sync`. Create `.env` from `.env.example` and set `HRMS_SERVER_URL` (deployed backend; leave empty to use `HRMS_LOCAL_URL`) and `ATTENDANCE_AGENT_KEY` (same value as `server/.env`).
3. Right-click `setup.bat` → **Run as administrator**. It creates the **Attendance Agent** shortcut in Startup and on the desktop.
4. Open **Attendance Agent**. You should see `Connected to HRMS` and `Next scheduled sync at hh:mm`.

Keys in the window: `S` sync now · `F` full resync · `Q` quit.

## Layout
`run-agent.bat` launcher · `src/` agent code · `scripts/` install/start/restart helpers · `tools/` read-only device check · `legacy/` old CP TAMs SQL sync (unused) · `docs/`
