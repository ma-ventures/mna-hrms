# Biometric â HRMS Attendance Sync

_Last updated: 2026-12-09 (device capabilities and push-mode test, Â§11; agent shows each punch by name, Â§3.3). v2 (2026-12-07): node uploads punches to the HRMS API, server writes the DB; node holds no DB credentials._

Attendance flows **from the CP Plus biometric terminal, through the HRMS API, into the HRMS database**. CP TAMs and the HR laptop are no longer involved, and the Windows node has **no database credentials**.

The **attendance agent** runs on the Windows node in a visible cmd window. It does two things:
- **Syncs on a fixed schedule** at :00, :15, :30 and :45 past every hour.
- **Syncs when HR clicks "Sync from Biometric"** in the HRMS dashboard. The click reaches the node over a secured WebSocket.

```
                                        (2) "sync" command                     outbound connection from node
 ââââââââââââââââ (1) click ââââââââââââââââââââââââ âââââââââââââââââââââââââââ¶ ââââââââââââââââââââââââ
 â HR dashboard â âââââââââ¶ â HRMS API (Nest)      â âââ (4) punch-batch âââââââ â Windows node         â
 â Attendance   â âââââââââ â /ws/attendance-agent â âââ (6) punch-batch-resultâ¶ â C:\attendance-sync   â
 ââââââââââââââââ (8) toast â validates + computes â âââ (7) sync-result âââââââ â agent.mjs (visible)  â
                            ââââââââââââ¬ââââââââââââ                             ââââââââââââ¬ââââââââââââ
                                       â (5) Prisma, one transaction                        â (3) FK SDK, TCP 5005
                                       â¼                                                    â¼
                            ââââââââââââââââââââââââ                             ââââââââââââââââââââââââ
                            â DigitalOcean MySQL   â                             â CP Plus CP-VTA-M1143 â
                            â attendance_master    â                             â 192.168.0.224:5005   â
                            ââââââââââââââââââââââââ                             ââââââââââââââââââââââââ
```

The node reads the device and uploads only the employee-days whose punches changed, as raw punch times. The server checks every entry, works out in/out/hours/late, and writes the database. Scheduled syncs (every 15 min) use the same upload path without a click.

---

## 1. Quick reference

| What | Where / how |
|---|---|
| Sync PC ("Windows node") | `DESKTOP-ATNSQQ5`, IP `192.168.0.246` (reserved in the Digital TP-Link router), Wi-Fi **Markanthony_Digital** via TP-Link USB dongle |
| Folder on the node | `C:\attendance-sync` |
| Agent window | **Attendance Agent** (cmd window). Opens at login from the Startup folder; there is also a desktop shortcut. Leave it open. |
| Console keys | `S` sync now Â· `F` full resync (re-send since the 1st of last month) Â· `Q` quit |
| Scheduled sync | Every 15 min **on the clock** (`SYNC_EVERY_MINUTES`) |
| Manual sync | HRMS â Attendance â **Sync from Biometric** (HR roles only). The pill next to it shows whether the node is online. |
| Logs | `C:\attendance-sync\logs\agent-YYYY-MM-DD.log`, one file per day, kept 30 days. Everything shown in the window is also in the log. |
| Agent watchdog | Task **`Attendance-Agent-Watchdog`** (SYSTEM, every 2 min). Restarts a frozen or closed agent, see Â§3.3. Log: `logs\watchdog.log`. Create `C:\attendance-sync\.watchdog-off` to pause it for maintenance. |
| Wi-Fi self-healing | Task **`WiFi-Watchdog`** (SYSTEM, always running), see Â§8. Log: `C:\ProgramData\WifiWatchdog\watchdog.log` |
| Biometric device | CP Plus **CP-VTA-M1143**, `192.168.0.224`, port `5005` |
| Remote access | `ssh -i ~/.ssh/cptams_laptop admin@192.168.0.246` (key-based, PowerShell shell) |
| Restart agent over SSH | `powershell -ExecutionPolicy Bypass -File C:\attendance-sync\scripts\restart-agent.ps1` |

---

## 2. Folder layout

```
attendance-sync/
âââ run-agent.bat           â what the shortcut opens: visible window, auto-restarts the agent if it crashes
âââ setup.bat               â one-time install (run as Administrator)
âââ .env                    â secrets + config (never committed); template: .env.example
âââ package.json
âââ src/
â   âââ agent.mjs           â the agent: schedule, WebSocket, logging, console keys
â   âââ sync-core.mjs       â read device â group punches into employee-days (no DB code)
â   âââ read-device.ps1     â 32-bit PowerShell + FK SDK, prints punches as CSV
âââ scripts/
â   âââ install-agent.ps1   â Startup + desktop shortcuts, removes the old scheduled task
â   âââ start-agent-now.ps1 â opens the agent window on the desktop from SSH
â   âââ restart-agent.ps1   â kills the agent; run-agent.bat relaunches it within 10 s
âââ tools/
â   âââ device-sync.mjs     â read-only device check; prints what would be uploaded, sends nothing
â   âââ run-device-sync.bat
âââ legacy/                 â old CP TAMs SQL Server sync (HR laptop). Not used.
âââ docs/BIOMETRIC_INTEGRATION_LOG.md   â this file
âââ (runtime, git-ignored) logs/  .agent-state.json  .agent.lock  .device.lock
```

---

## 3. How it works

### 3.1 `src/read-device.ps1`: talks to the device
- Runs in **32-bit PowerShell** (`C:\Windows\SysWOW64\WindowsPowerShell\v1.0\powershell.exe`) because CP Plus's SDK DLLs are 32-bit.
- Loads `FK623Attend.dll` (which uses `FKAttend.dll`) from the CP TAMs install folder (`FK_SDK_DIR`).
- Calls `FK_ConnectNet(machineNo=1, ip, port=5005, timeout=5000, protocol=0 (TCP), password=0, license=1263)`.
- Calls `FK_LoadGeneralLogData(h, readMark=0)`, which reads everything and **does not mark logs as read**. The device is left unchanged, so CP TAMs (if it still runs anywhere) keeps working.
- Iterates `FK_GetGeneralLogData` and prints punches on/after `-Since` as CSV: `enrollNo,yyyy-MM-ddTHH:mm:ss` (device-local IST time).
- Exit codes: `2` wrong PowerShell bitness or DLL missing, `3` cannot connect, `4` log load failed.
- Only one process talks to the device at a time (`.device.lock`), so a scheduled sync and a dashboard click can't collide.
- **Sharing the device with CP TAMs.** The terminal serves **one TCP session on port 5005 at a time**. The agent never keeps a connection open: each sync starts a fresh `read-device.ps1` process that connects, downloads (~25â35 s), calls `FK_DisConnect` in a `finally` block (logged as `read-device: disconnected`), and exits, so the OS closes the socket even after a crash. Between syncs nothing is connected and CP TAMs can pull data freely.
- If the device is busy when a sync starts (e.g. CP TAMs is downloading), `FK_ConnectNet` fails and the agent **backs off and retries** up to `DEVICE_BUSY_RETRIES` times (default 3), `DEVICE_BUSY_RETRY_SECONDS` apart (default 20), instead of fighting for the session.

### 3.2 `src/sync-core.mjs`: groups punches (node)
1. Keeps punches from **yesterday and today** (`DEVICE_LOOKBACK_DAYS=1`). A Full resync keeps everything from the **1st of the previous month** instead (on 7 Dec: 1 Nov â 7 Dec). The SDK always downloads the device's whole log and the filter is applied locally, so the window doesn't change how long a read takes.
2. Groups them by **enroll number + date** into `{ enroll, date, times: ['HH:mm:ss', ...] }`.
3. Gives each employee-day a **fingerprint** (hash of that day's punch times) so the agent can tell what changed.

It has no database code and no attendance rules; those live on the server (Â§3.4).

### 3.2b Server: turns punches into attendance
`server/src/modules/attendance/agent/biometric-ingest.ts` + `AttendanceService.ingestBiometricDays()`:
- `firstPunchIn` is the earliest punch. `lastPunchOut` is the latest, set only if there was more than one punch that day.
- `totalWorkHours` = last â first.
- `isLate` is true when the first punch is after **09:45** (`BIOMETRIC_LATE_AFTER_MINUTES` in `server/.env`).
- `status` = `PRESENT`, `remarks` = `Synced from biometric device`.
- Device times are IST wall-clock; the server applies `+05:30` and stores UTC (10:10 IST â `04:40Z`).
- Enroll â user: leading zeros stripped from the digits. Device enroll `335` matches `users.employeeId` `MNA0335` or a plain `335`.
- One Prisma **transaction** per batch upserting `attendance_master` (one row per user per day), so a batch is either fully saved or not at all.

These rules match the old CP TAMs SQL query (`legacy/sync.mjs`), so HRMS screens behave as before.

### 3.3 `src/agent.mjs`: schedule, incremental sync, WebSocket
- **Clock-aligned schedule.** The next run is the next multiple of `SYNC_EVERY_MINUTES` on the local wall clock. With 15 minutes that is 08:15, 08:30, 08:45, 09:00 and so on, never "15 minutes after start".
- **Only new punches are sent.** The agent compares each employee-day's fingerprint with `.agent-state.json` and uploads **only the days that changed**, in `punch-batch` frames of up to 200 days. If nothing changed, nothing is sent and the DB isn't touched (`skippedNoChanges`). It reads the device every time, because that is the only way to see new punches; the device read is local and costs nothing.
- **Confirmed uploads only.** A day's fingerprint is saved only after the server answers that batch with `ok: true` (60 s timeout). If the server is down or the link drops, the sync is reported as failed and those days are sent again at the next run, so no punch is lost.
- **Full resync** (`F` key or dashboard "Full resync") ignores the fingerprints and re-sends every day since the 1st of the previous month (e.g. all of November + December, ~1,300 employee-days in 7 batches). Use it after adding a missing employee in HRMS, or if a day was missed for longer than yesterday.
- **Dashboard sync.** The agent keeps an outbound WebSocket open to the HRMS API. HR's click arrives as a `sync` command. The agent runs the sync and replies with a summary: punches read, days changed, rows written, unmatched enroll numbers, and any error. If a second click arrives within 30 s (`MANUAL_SYNC_MIN_GAP_SECONDS`), it returns the previous result instead of hitting the device again.
- **Reconnects** with backoff 5 s â 10 s â â¦ â 60 s. This covers the server restarting, the Wi-Fi dropping and a refused key. If a sync fails because the link is down, the agent retries it 5 s after reconnecting (trigger `retry`); the punches stay on the device meanwhile.
- **One line per punch (added 2026-12-09).** After each upload the window and the log show today's new punches, with the name, employee ID, department and late flag taken from the server's `punch-batch-result`:
  ```
  [PUNCH] IN  10:05  Asha Rao (MNA0335, Sales)  LATE - first punch today; last visit Tue 08 Dec: in 09:40, NO punch-out
  [PUNCH] OUT 18:45  Asha Rao (MNA0335, Sales) - punch #2; in since 10:05 (8h 40m); no earlier punch-out today
  ```
  The first punch of the day is IN and any later punch is OUT, the same rule HRMS uses. Past days aren't listed, so a full resync doesn't flood the window. If the server doesn't send names (older API), the line shows `Enroll 335`. It only says `(not in HRMS)` when the server reports that enroll number as unmatched. The agent keeps each day's punch times in `.agent-state.json` (`dayTimes`) to tell which punches are new, and accepts server frames up to 64 KB (was 16 KB).
- **Live status line.** The bottom line of the window redraws every second: `Next sync 14:45 [ââââââââââ] 06:12 left | â HRMS connected | last 14:30 OK, 1 saved`. During a sync it shows a spinner, the phase (reading device / uploading N days) and elapsed time. It is screen-only (never in the log file); set `AGENT_STATUS_LINE=off` to hide it.
- **Usage box (2026-12-11).** When the window is tall enough, the status line sits inside a box pinned to the bottom of the window, and log lines scroll above it. The box shows CPU and RAM for each attendance process: the agent, the HRMS API, the device reader (`read-device.ps1`, only while a sync runs) and the monitor itself. For each it gives the current value and today's peak with the time. Below that are 60-minute CPU and RAM graphs (1 bar = 30 s, the peak in that half-minute) and the whole PC's CPU and RAM. One row per minute (average and peak) is saved to `logs\usage-YYYY-MM-DD.csv`.
  - **How it measures:** `src/usage-monitor.mjs` starts one long-running PowerShell, `src/usage-sample.ps1`, which reads Windows performance counters every 2 s. A normal user can't read the CPU time of the HRMS API through `Get-Process`, because it runs as SYSTEM, so the counters are used instead. The HRMS API is found as whoever listens on the API port.
  - **Cost:** the sampler costs about 0.4% CPU and about 140 MB RAM (PowerShell). The sampler exits when the agent exits.
  - **Turning it off:** set `AGENT_USAGE_PANEL=off` to go back to the single status line.
- **Picking up after a crash or restart (2026-12-11):**
  - **Sync progress.** Each confirmed upload batch is already saved to `.agent-state.json`. A sync now also leaves a `syncInProgress` marker, and failed syncs are saved there too. At start the agent reports when the previous run was last alive (from `.agent-heartbeat`). It then runs a catch-up sync as soon as HRMS is connected if the last sync was cut off, failed, or a scheduled one was missed. Outside sync hours the morning sync covers it.
  - **Screen history.** The window reloads the last 1,000 lines of today's log, so you can scroll back past the restart.
  - **Usage box.** Peaks and graph history are saved every minute to `.usage-state.json`, the same day only, and the time the agent was down shows as empty bars.
- **Freeze watchdog (added 2026-12-09).** Node writes to the Windows console synchronously, so if the window is paused (a click or text selection, scrolling, a terminal host that ignores the QuickEdit switch), every write blocks and the agent's timers stop, while the process still looks alive. `run-agent.bat` is paused in the same console, so it can't recover either. This happened on 2026-12-07 13:17â14:00 and twice on 2026-12-09 (15:27â15:54, and again 15:54â16:02). The agent now touches `.agent-heartbeat` every 30 s, and `scripts\agent-watchdog.ps1` (task `Attendance-Agent-Watchdog`, SYSTEM, every 2 min, no window) checks it. If the heartbeat is older than 3 min, it kills the agent and its window and opens a fresh window on the logged-in desktop. If the agent isn't running at all (window closed, `Q` pressed), it starts it. Each action is logged in `logs\watchdog.log` and as a `Watchdog:` line in the agent log. Worst case, about 5 minutes of syncs are lost, and the next sync catches up. Tested 2026-12-09 16:02: a frozen agent was replaced in 17 s and the 16:10 sync ran normally. Installed by `install-agent.ps1`.
- **Single instance.** `.agent.lock` stops a second copy from starting. A second copy exits with code 3, and `run-agent.bat` doesn't restart it.
- **`run-agent.bat`** restarts the agent 10 s after a crash. It stops only when you press `Q` or close the window.

### 3.4 HRMS side (server/ and client/)
| File | Purpose |
|---|---|
| `server/src/modules/attendance/agent/attendance-agent.gateway.ts` | WebSocket endpoint `/ws/attendance-agent` (same port as the API). Checks the key at the handshake, heartbeat ping every 30 s. |
| `.../agent/attendance-agent.service.ts` | Tracks the connected node, sends `sync`, waits for `sync-result` (timeout `ATTENDANCE_AGENT_SYNC_TIMEOUT_MS`, default 180 s), sanitizes summaries, handles `punch-batch` (replay check, rate limit, one batch at a time) |
| `.../agent/biometric-ingest.ts` | Validates uploaded days and builds attendance rows (pure functions, unit-tested) |
| `server/src/modules/attendance/attendance.service.ts` | `ingestBiometricDays()`: maps enroll â user and upserts in one transaction |
| `.../agent/attendance-agent.controller.ts` | `GET /attendance/biometric/status`, `POST /attendance/biometric/sync` (body `{ force?: boolean }`) |
| `server/src/main.ts` | `app.useWebSocketAdapter(new WsAdapter(app))` (`@nestjs/platform-ws`) |
| `client/.../attendance/components/BiometricSyncPanel.tsx` | Online/offline pill, last sync, **Sync from Biometric** and **Full resync** buttons (polls status every 30 s) |

If the node is offline, the API returns **503** and the button is disabled. If the node doesn't answer in time, the API returns **504**.

---

## 4. WebSocket security model

A WebSocket that can trigger work on an office PC is an attack surface, so the design keeps it small. Each protection below is enforced in code.

| # | Threat | Protection | Where |
|---|---|---|---|
| 1 | Anyone on the internet connects and pretends to be the node | **Shared secret** `ATTENDANCE_AGENT_KEY` (64 hex chars) sent in the `x-agent-key` header and checked **during the HTTP upgrade**. A wrong or missing key gets **401** before any WebSocket exists. If the server has no key configured, **every** connection is refused (fail closed). | `verifyAgentKey()` in the gateway |
| 1b | A second PC with the key takes over, or the node reports a fake name | The node also sends **`x-agent-id`** (its `AGENT_ID`) at the handshake. A malformed id is always refused; when `ATTENDANCE_AGENT_ID` is set on the server, **any other id is refused**. The id shown in HRMS comes from the handshake; a different id in `hello` is ignored and logged. The id is **not secret** (the key is what proves identity); this stops mix-ups and accidental takeovers, not an attacker who has the key. | `verifyAgentKey()` / `handshakeAgentId()` |
| 2 | Timing attacks to guess the key | **Constant-time comparison** (`crypto.timingSafeEqual` via `sameKey`) | `core/guards/device-key.guard.ts` |
| 3 | Cross-site WebSocket hijacking (a malicious web page opening the socket from an HR user's browser) | Browsers always send an `Origin` header and the node never does, so **any request with an `Origin` header is rejected**. Browser auth (cookies/JWT) is never used on this socket. | `verifyAgentKey()` |
| 4 | Key or punches sniffed in transit | Agent **refuses `ws://`** unless the host is localhost or a private LAN IP (10.x, 172.16â31.x, 192.168.x); there is no override. The **server refuses non-TLS agent connections in production** (`NODE_ENV=production`, or `ATTENDANCE_AGENT_REQUIRE_TLS=true`); behind a proxy it trusts `x-forwarded-proto: https`. | `validateWsConfig()` in agent, `verifyAgentKey()` in gateway |
| 5 | Weak key | Agent refuses to start if the key is shorter than 32 characters | `validateWsConfig()` |
| 6 | Compromised or rogue server sends commands to the node | **Allowlist on the node.** Only `sync` (with a `requestId` of at most 64 chars and an optional `force: true`) and `punch-batch-result` (matched to a batch the node actually sent) are accepted; everything else is logged and ignored. The server can't run commands or read files. | `sock.on('message')` in agent |
| 7 | Rogue client sends junk to the server | **Allowlist on the server.** Only `hello`, `punch-batch`, `sync-result` and `sync-report` are handled. Summaries are **sanitized**: only known fields, type-checked, strings and arrays length-capped. Non-JSON or unknown frames are dropped. | `handleMessage()` / `sanitizeSummary()` |
| 7b | Stolen key used to write fake attendance | The server **validates every uploaded day** and computes the rows itself: enroll must be 1â9 digits, date must be a real date between **the 1st of the previous month and today (IST)**, 1â100 punch times per day in `HH:mm[:ss]`, â¤ 500 days per batch, no duplicate days. Bad entries are dropped and logged; unknown enroll numbers are never written. The node can't set status, hours, remarks or user IDs. | `parseBatchDays()` / `buildDayRecord()` |
| 7c | Replayed or flooded uploads | Each batch has a random UUID `batchId`; a reused id is **refused for 1 h**. Max **30 batches/min**. Batches are written one at a time, each in a single DB transaction. | `handlePunchBatch()` |
| 8 | Memory/CPU exhaustion | `maxPayload` **256 KB** server-side (a 200-day batch is ~20 KB) and **16 KB** on the node, `perMessageDeflate` off (no zip bombs), only one agent connection (a new one replaces the old with code 4000), dead peers terminated after a missed heartbeat | gateway + agent |
| 9 | HR (or a stolen HR session) spams the button and hammers the device | Only **SUPER_ADMIN / HR_ADMIN / HR_COORDINATOR** can call the sync API (JWT + role guard); **6 requests/min** throttle; one sync at a time (parallel clicks share one run); 30 s reuse window on the node | controller + service + agent |
| 10 | Node PC compromised | **The node holds no database credentials.** The worst a thief can do with its `.env` is upload punch times that pass the checks in 7b, until the key is rotated. Previously a stolen node meant full write access to the HRMS database. | design |
| 11 | Secrets in git | All credentials live only in `.env` files (git-ignored). `.env.example` contains placeholders only. | `.gitignore` |

Why not reuse the dashboard JWT? JWTs expire and belong to people. A long-lived machine identity is better served by a dedicated random key that can be rotated on its own.

### Rotating the key
1. Run `openssl rand -hex 32` (or `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
2. Put the new value in `server/.env` **and** `C:\attendance-sync\.env` as `ATTENDANCE_AGENT_KEY=...`.
3. Restart the HRMS API, then the agent (close the window and open the **Attendance Agent** shortcut, or run `scripts\restart-agent.ps1`).
4. Rotate the key if it might have leaked, or when someone with access to the node leaves.

### Protocol (JSON text frames `{ "event": ..., "data": ... }`)
| Direction | Event | Data |
|---|---|---|
| node â server | `hello` | `{ agentId, hostname, version, scheduleMinutes }` |
| server â node | `sync` | `{ requestId, requestedBy, force }` |
| node â server | `punch-batch` | `{ batchId (uuid), days: [{ enroll, date: 'yyyy-MM-dd', times: ['HH:mm:ss', ...] }] }` |
| server â node | `punch-batch-result` | `{ batchId, ok, upserted, unmatchedEnrollNos[], rejected[] }` or `{ batchId, ok: false, error }` |
| node â server | `sync-result` | `{ requestId, summary }` (reply to a `sync`) |
| node â server | `sync-report` | `{ summary }` (scheduled/console runs, and the last result after reconnecting) |

`summary` = `{ trigger, ok, startedAt, finishedAt, durationMs, punchesRead, changedDays, upserted, skippedNoChanges, unmatchedEnrollNos[], latestPunchAt, error }`.

---

## 5. Configuration

### 5.1 Node: `C:\attendance-sync\.env` (template `.env.example`)

| Variable | Default | Notes |
|---|---|---|
| `HRMS_SERVER_URL` | empty | Deployed backend, e.g. `https://api.example.com`. **If set, it is used.** |
| `HRMS_LOCAL_URL` | `http://192.168.0.245:3000` | Used only when `HRMS_SERVER_URL` is empty (dev API on the Mac). |
| `ATTENDANCE_AGENT_KEY` | â | Same value as the server's. At least 32 characters. **Secret.** |
| `AGENT_ID` | `windows-node` | Sent as `x-agent-id` when connecting; must equal `ATTENDANCE_AGENT_ID` on the server. Letters, digits, `.`, `_`, `-`. |
| `SYNC_EVERY_MINUTES` | `15` | Clock-aligned interval |
| `SYNC_ACTIVE_FROM` / `SYNC_ACTIVE_UNTIL` | empty (24 h) | Sync hours, local `HH:MM`, both inclusive. Outside them scheduled syncs pause until the next start time (may cross midnight, e.g. `22:00`/`06:00`). Dashboard button and console keys still work. |
| `MANUAL_SYNC_MIN_GAP_SECONDS` | `30` | Repeat clicks within this gap get the previous result |
| `DEVICE_IP` / `DEVICE_PORT` | `192.168.0.224` / `5005` | Change if the device's IP changes |
| `DEVICE_MACHINE_NO` | `1` | Device No in the device menu |
| `DEVICE_LICENSE` | `1263` | From CP TAMs `deviceMaster.licence`. **This is the value that made the connection work.** |
| `DEVICE_PASSWORD` | `0` | Comm password in the device menu |
| `FK_SDK_DIR` | `C:\Program Files (x86)\CP Plus\CPTAMs Pro` | Folder containing `FK623Attend.dll` |
| `DEVICE_LOOKBACK_DAYS` | `1` | Regular syncs check yesterday + today. `0` = today only. Full resync ignores this. |

**URL choice:** `HRMS_SERVER_URL` wins when set; otherwise `HRMS_LOCAL_URL`. Give the backend address: the agent turns `https` â `wss` / `http` â `ws` and adds `/ws/attendance-agent`. The window logs which one it picked (`Using the deployed server` / `Using the LOCAL dev server`). `HRMS_AGENT_WS_URL` (v1 name) still works as the server URL.

There are **no database settings on the node**. Delete any `DB_*` / `DATABASE_URL` lines left over from v1.

### 5.2 Server: `server/.env`
| Variable | Notes |
|---|---|
| `ATTENDANCE_AGENT_KEY` | Same value as the node's. Empty means the WebSocket refuses everyone. **Restart the API after changing it.** |
| `ATTENDANCE_AGENT_ID` | `windows-node`. Only a node with this `AGENT_ID` may connect. Empty = any id with the right key. |
| `ATTENDANCE_AGENT_SYNC_TIMEOUT_MS` | Optional, default `180000` |
| `ATTENDANCE_AGENT_REQUIRE_TLS` | Optional. Unset = required only when `NODE_ENV=production` |
| `BIOMETRIC_LATE_AFTER_MINUTES` | Optional, default `585` (09:45 IST) |

### 5.2b Several developers running the API
The node holds **one** connection to **one** server (`HRMS_SERVER_URL`, else `HRMS_LOCAL_URL`), so other developers' servers are never contacted and don't need the node. Without it their Attendance page shows "Biometric node offline", and nothing else is affected.
- Put `ATTENDANCE_AGENT_KEY` **only** in the `.env` of the server the node should use (today: the Mac at `192.168.0.245`; later: the deployed API). Everyone else leaves it empty, so even if the node reached their server it would get 401.
- Reserve that Mac's IP in the Digital router so another laptop can't take over `192.168.0.245`.
- If the chosen server is off, the node retries (5 s â 60 s backoff) and catches up when it's back; punches stay on the device.

### 5.3 Going to production
When the API is deployed, set `HRMS_SERVER_URL=https://<api-domain>` in the node's `.env` (leave `HRMS_LOCAL_URL` as is; it is ignored while the server URL is set), restart the agent, and set `ATTENDANCE_AGENT_KEY` (a **new** key, not the dev one) and `NODE_ENV=production` in the server's deployed environment. Nothing else changes. The server will then refuse plain `ws://` agents. The node connects **outbound**, so there are no router ports to open. If a reverse proxy (nginx, Cloudflare, etc.) sits in front, it must allow WebSocket upgrades on `/ws/attendance-agent`.

Scheduled jobs (the 09:45 latecomer scan that writes ABSENT rows, the 00:05 reconcile, reminder and rejection emails) run only where `ENABLE_SCHEDULED_JOBS=true`. Set it on the **production server only**. All servers share one database, so leaving it on elsewhere writes ABSENT rows and sends emails more than once.

---

## 6. Setting up a new sync PC

1. Use an **x86/x64 Windows** PC. Windows on ARM / UTM won't work, because the SDK's 32-bit native DLLs don't run there.
2. Connect it to **Markanthony_Digital**, the same network as the device. Ideally reserve its IP in the router.
3. Install **Node.js LTS** (v20+) and **CP TAMs Pro**. Only its SDK DLLs are used; CP TAMs itself doesn't need to run.
4. Copy the `attendance-sync` folder to `C:\attendance-sync`. Create `.env` from `.env.example` and fill in `HRMS_SERVER_URL` (or keep `HRMS_LOCAL_URL` for dev) and `ATTENDANCE_AGENT_KEY`. No database credentials are needed.
5. Right-click `setup.bat` â **Run as administrator**. It installs dependencies and creates the **Attendance Agent** shortcuts (Startup and desktop).
6. Optional device check (sends nothing): `node --env-file=.env tools\device-sync.mjs`. It should list recent punches.
7. Double-click **Attendance Agent** on the desktop. The window should show `Connected to HRMS` and `Next scheduled sync at hh:mm`.
8. Enable auto-login and set the power plan to never sleep. On the node, the Wi-Fi watchdog enforces this.

The agent needs a logged-in desktop because it runs in a visible window, so auto-login must stay enabled on the node.

---

## 7. Troubleshooting

| Symptom (in the agent window / log) | Cause / fix |
|---|---|
| `HRMS refused the connection (HTTP 401)` | Key mismatch, or the API was started before the key was added to `server/.env`. Make both `.env` values identical and **restart the API**. The agent retries by itself. |
| `HTTP 404` on connect | Wrong `HRMS_SERVER_URL` / `HRMS_LOCAL_URL` (host, port or path), or the API build doesn't include the gateway yet |
| `WebSocket error: connect ECONNREFUSED` | API not running, or wrong host/port. The agent keeps retrying, up to every 60 s. |
| `Refusing unencrypted ws://` | URL points to a public host with `ws://`. Use `wss://`. |
| Log just stops (no "Next scheduled sync" runs), agent process still alive, window title starts with **"Select"** | Someone clicked inside the console: with QuickEdit on, Windows pauses the program until Enter/Esc. Press **Esc** in the window. `run-agent.bat` now turns QuickEdit off via `scripts\disable-quickedit.ps1` (added 2026-12-07 after scheduled syncs stopped from 13:17 to 14:00), so this shouldn't recur. |
| Dashboard pill says **offline** | Agent window closed, node off, or node not connected. Open **Attendance Agent** on the node, or run `scripts\start-agent-now.ps1` over SSH. |
| Dashboard: "did not answer in time" (504) | Device slow or unreachable. Check the node log for the device error. |
| `Device busy or unreachable ... Retry n/3` | Another program (usually CP TAMs) has the device's single session. Normal; the agent waits and retries. If all retries fail, the next scheduled sync picks the punches up. |
| `FK_ConnectNet failed (h=-2)` | Wrong license, machine no or password, or the device is unreachable. Confirm `DEVICE_LICENSE=1263` and that the PC is on **Markanthony_Digital**. |
| Device unreachable (port 5005 closed) | PC is on **Markanthony_Sales**, which is a separate network (both use `192.168.0.x` but can't see each other). Switch to Digital. Also check the device is powered on and its IP (Menu â Network). |
| `must run in 32-bit PowerShell` | Something invoked it with 64-bit PowerShell. The agent uses the SysWOW64 path automatically. |
| `Not connected to HRMS` / `Lost the HRMS connection during the upload` | The WebSocket was down. Nothing is lost: the agent logs `Will retry the upload as soon as HRMS is reachable again` and re-runs the sync 5 s after reconnecting. |
| `HRMS refused the upload: ...` | The server rejected the batch (see the API log line `punch-batch ...`). `rate limited` clears in a minute; `could not save` means a DB problem on the server. The days are retried next sync. |
| `HRMS rejected N entr(ies)` | Individual days failed validation (e.g. device clock wrong, date in the future). Check the device's date/time. |
| `unmatchedEnrollNos: [...]` | Those device users have no HRMS user with a matching `employeeId`. Add or fix the employee in HRMS (e.g. `MNA0xxx`), then press **Full resync**. |
| Sync takes ~25â35 s | Normal. The SDK downloads the full device log (~35k punches) every run and filters locally. |
| `Another agent is already running` (exit 3) | A copy is already open, possibly invisible if it was started from SSH. Run `scripts\restart-agent.ps1`, or end `node.exe` in Task Manager and reopen the shortcut. |
| Node offline / Wi-Fi dead | The `WiFi-Watchdog` should recover it within ~1â2 min (worst case it reboots after 30 min). Check `C:\ProgramData\WifiWatchdog\watchdog.log`. See Â§8. |

**Note on SSH:** a process started from an SSH session dies when the session closes, and it runs invisibly. To open the window on the node's screen from SSH, use `scripts\start-agent-now.ps1`. It runs a one-off interactive scheduled task as `admin`.

---

## 8. Boot startup & Wi-Fi self-healing (Windows node)

The node also runs the EDITH automation stack (`SeoAiDashboard-MarkAnthony` repo, `START_WINDOWS_NODE.bat` from the Startup folder; auto-login is enabled). Attendance and Wi-Fi recovery don't depend on that stack:

| What | How it starts | Installed by |
|---|---|---|
| **Attendance Agent** (visible window) | Startup-folder shortcut at login (auto-login) â `C:\attendance-sync\run-agent.bat` | `C:\attendance-sync\scripts\install-agent.ps1` (via `setup.bat`) |
| `WiFi-Watchdog` | SYSTEM scheduled task at boot, always running | `SeoAiDashboard-MarkAnthony\scripts\install_windows_node_tasks.ps1` |

To (re)install both, run `SeoAiDashboard-MarkAnthony\windows-node\setup_autostart.bat` and accept the UAC prompt. It calls `install_windows_node_tasks.ps1`, which also calls `install-agent.ps1`. `START_WINDOWS_NODE.bat` now only reports whether they're installed. The old SYSTEM task `Biometric-HRMS-Sync` ran invisibly, so `install-agent.ps1` removes it.

### The Wi-Fi dongle problem
The node uses a **TP-Link USB Wi-Fi dongle** (`USB\VID_2357&PID_0109`) which occasionally stops working until it is unplugged and replugged.

Why the old watchdog (`windows_wifi_watchdog.ps1` v3.2) never fixed it:
1. **It ran without admin rights.** It was started from `START_WINDOWS_NODE.bat` / the relay inside the user session, so `Disable-PnpDevice`, `Restart-NetAdapter`, `Restart-Service WlanSvc`, `powercfg` and HKLM writes were all refused â silently, because of `-ErrorAction SilentlyContinue`.
2. **Wrong powercfg GUIDs** for "USB selective suspend", so Windows kept powering down the USB port (it was still enabled, `1`). Correct: subgroup `2a737441-1930-4402-8d77-b2bebba308a3`, setting `48e6b7a6-50f5-4782-a5d4-53bb8f07e226`.
3. It could reconnect to any saved network (e.g. Office2g/aruba), where the biometric device is unreachable.

### Watchdog v4 (`scripts\windows_wifi_watchdog.ps1`)
- Runs as **SYSTEM** (task `WiFi-Watchdog`, starts at boot, relaunched every 5 min if it ever dies).
- At start: disables USB selective suspend (correct GUIDs), sets Wi-Fi to max performance, disables "allow the computer to turn off this device" for the dongle and USB hubs, disables sleep/hibernate on AC, and makes **Markanthony_Digital** the top-priority network.
- Every 20 s it checks: adapter up + associated + **router (gateway) answers ping**. Internet-only outages with a healthy router don't trigger resets.
- After 3 failed checks (~1 min) it escalates, stopping as soon as Wi-Fi is healthy:
  1. Reconnect to Markanthony_Digital
  2. Restart the Wi-Fi network adapter
  3. Restart the WLAN AutoConfig service
  4. Restart the USB dongle (`pnputil /restart-device`)
  5. Restart the dongle's USB root hub â the software equivalent of unplug/replug (only the dongle is on that hub)
  6. If still offline after **30 min**, reboot the PC (at most once every 2 h). Auto-login + boot tasks bring everything back.
- Non-admin callers (the relay's `-Once` call) just hand off to the SYSTEM task.
- Manual reset: `powershell -ExecutionPolicy Bypass -File scripts\windows_wifi_watchdog.ps1 -ResetDongle` (as Administrator).
- Log: `C:\ProgramData\WifiWatchdog\watchdog.log` (rotates at 2 MB). It only logs failures/recoveries, so a quiet log means healthy.

Tested on 2026-12-07: forced Wi-Fi disconnect â recovered by step 1 in ~46 s; dongle restart (step 4) â back in ~17 s; USB hub restart (step 5) â back in ~22 s. Originals of the replaced files are in `SeoAiDashboard-MarkAnthony\_backup_20261207\` on the node.

---

### Night mode / power (2026-12-10)
Script: `scripts\install-power-schedule.ps1` (run once as admin). The PC stays on at night, so the agent, the API and RustDesk stay reachable, but it idles:
- **SQL Server** (`MSSQLSERVER`, `SQLTELEMETRY`, `SQLWriter`, `SQLSERVERAGENT`) is set to Manual and stopped. Attendance doesn't use it. Undo: `Set-Service MSSQLSERVER -StartupType Automatic; Start-Service MSSQLSERVER`.
- **Docker + Infisical** run only during `SYNC_ACTIVE_FROM`–`SYNC_ACTIVE_UNTIL` (08:00–21:00) via `scripts\infisical-hours.ps1`, with tasks `Infisical-Day-Start` (08:00), `Infisical-Night-Stop` (21:00) and `Infisical-Hours-Logon` (logon + 3 min, so a reboot at night stays off). Data stays in the `infisical_pg_data` volume. Log: `logs\infisical-hours.log`. Pause: create `C:\attendance-sync\.infisical-hours-off`.
- **Screen** never turns off (the monitor is switched off by hand at night; a PC display timeout showed "input not found"). **Windows Update** active hours are 08–21, so update restarts happen at night (auto-login brings everything back).
- The agent already skips scheduled syncs outside sync hours, and the HRMS API is idle when there are no uploads.
- Still on at logon: the EDITH startup entry (`Startup\EDITH_Master_Windows_Node.vbs`), which opens VS Code, Docker, a Brave automation grid and the EDITH relay.

## 9. How we got here (history)

### The problem
The HRMS originally got attendance via `sync.mjs`, which read CP TAMs' `cptamsDB` SQL Server on the **HR laptop** (`192.168.0.83`). When that laptop was asleep, off, changed IP, or HR was away, attendance stopped (`ENOTFOUND desktop-dfoup2n.local` / `Failed to connect to 192.168.0.83:1433`).

### What didn't work
- **CP TAMs in UTM (Windows 11 ARM64 on Mac):** `InFlow.exe` exits with `-1` â its 32-bit native OCX/C++ components (`FKRealSvr.ocx`, `AxImage.ocx`, OpenCV 2.2) don't run under ARM emulation.
- **Talking to the device from macOS:** port 5005 accepts TCP but speaks CP Plus's proprietary FK binary protocol; no HTTP.
- **Calling `FKAttend.dll` from UTM:** `FK_ConnectNet` always returned `-2` (`RUNERR_NO_OPEN_COMM`). We had guessed licenses `0/1/1261/1262` â none correct.
- **CP TAMs on a second Windows laptop:** it froze after login (Windows logged `AppHangB1`, not a crash). Two causes:
  1. Local SQL Server 2025 failed to start after a reboot (default 30 s service timeout exceeded). Fixed with `sc config MSSQLSERVER start= delayed-auto` plus auto-restart on failure.
  2. Its local `cptamsDB` didn't exist â CP TAMs had never been configured with real data.
- **Network confusion:** the office has two Wi-Fi networks, **Markanthony_Sales** and **Markanthony_Digital**, that both hand out `192.168.0.x` addresses but are separate. The device and HR laptop are on Digital; the second laptop and the Mac were on Sales, so nothing was reachable.

### What fixed it
1. Moved the second laptop (now the **Windows node**) to **Markanthony_Digital**.
2. Enabled OpenSSH on it for remote administration from the Mac.
3. Read CP TAMs' own device settings from the HR laptop's `cptamsDB.deviceMaster` (read-only login): `ipAddress=192.168.0.224, COMMkey=5005, licence=1263, devicePassword=0, timeOut=5000`.
4. `FK_ConnectNet(..., license=1263)` succeeded (`h=1`); the device reported 63 users and ~34.8k stored punches, including live punches newer than what CP TAMs had pulled.
5. Wrote `read-device.ps1` + `device-sync.mjs`, dry-ran (514 punches â 242 employee-days, 0 unmatched), then ran for real and verified rows in `attendance_master`.
6. Added the **Sync Attendance Now** desktop shortcut and the `Biometric-HRMS-Sync` scheduled task (first version).
7. Replaced them with the **attendance agent** (2026-12-07): a visible window, clock-aligned 15-minute schedule, DB writes only for changed days, HR dashboard button over a secured WebSocket (Â§3.3, Â§4). The folder was reorganised into `src/ scripts/ tools/ legacy/ docs/`.
8. **v2 (2026-12-07):** the node stopped writing to MySQL. It now uploads changed employee-days to the HRMS API over the same authenticated WebSocket; the server validates them, computes attendance and writes the DB. The DB credentials were removed from the node.

---

## 10. Known limitations / next steps

- **New employees**: the device only stores names, not departments/designations. New joiners must be created in HRMS with an `employeeId` whose number matches their device enroll number (e.g. enroll `512` â `MNA0512`). Optional improvement: auto-create users from the device user list (`FK_GetAllUserID` / `FK_GetUserName`).
- **Read-only today; device writes possible later** (exact SDK signatures and what each call does are now in Â§11.2): the agent only reads (`FK_LoadGeneralLogData` with `readMark=0`) and never changes the device. The FK SDK can also write (e.g. set a user's name, add/delete enrolled users, set the device clock, clear logs), so HRMS could later manage device users. If built, keep the same model as the sync: a **fixed allowlist of node commands** (e.g. `set-user-name {enroll, name}`, `sync-device-time`), never a generic "call SDK function"; HR-admin role + audit log + confirmation in the dashboard; **no destructive commands** (delete user, clear logs) unless explicitly enabled in the node's `.env`, because they can wipe punches not yet in HRMS; and the same connect â act â disconnect pattern so CP TAMs can still reach the device.
- **SDK dependency on CP TAMs install**: the DLLs are loaded from the CP TAMs folder. They could be copied into `attendance-sync\sdk` so CP TAMs can be uninstalled.
- **Deployment**: the API isn't deployed yet, so the node currently connects to the dev server on the Mac (`192.168.0.245:3000`). After deploying, switch to `wss://`, use a new key and set `NODE_ENV=production` (Â§5.3).
- **Regularized days**: like the old CP TAMs sync, a biometric upload overwrites that day's `attendance_master` row, including one HR regularized. Changes only happen when that day's punches change, but HR should know.
- **Legacy sync**: disable the old `CPTAMS-HRMS-Sync` scheduled task on the HR laptop so two syncs don't write the same rows.
- **Fixed IP**: the node (`192.168.0.246`, MAC `8C-90-2D-CA-ED-E0`) is reserved in the Markanthony_Digital TP-Link router. The biometric device (`192.168.0.224`, MAC `28-18-FD-6C-64-7B`) doesn't appear in the router's client list but has kept the same IP for days; if it ever changes, update `DEVICE_IP` in `C:\attendance-sync\.env`.
- **Push mode**: the datasheet lists "push data", and the device has a server target set by `FK_SetServerNetInfo`. A first test on 2026-12-09 received nothing, and it was stopped before the device restart step. Status and next steps are in Â§11.3. Even if push works, the device most likely only sends plain HTTP, so something on the office LAN (the node) would still have to forward punches to a production `https` server.

---

## 11. Device capabilities and push-mode test (2026-12-09)

### 11.1 Device identity
Read from the device with `FK_GetProductData` (read-only, 2026-12-09 15:02 IST):

| Index | Value |
|---|---|
| 1 | `2303013075000539` (serial number) |
| 3 | `CP-VTA-M1143` (model) |
| 4 | `CP PLUS` (vendor) |
| 0, 2 | empty or not supported |

`FK_GetDeviceVersion` returned `-6` (not supported). `FK_GetDeviceStatus` indexes 1â6 returned `2, 59, 60, 1, 0, 24`. Index 2 (59) matches the user count. The meaning of the others isn't confirmed. The datasheet ([CP-VTA-M1143.pdf](https://www.cpplusworld.com/prodassets/datasheet/CP-VTA-M1143.pdf)) lists: face + fingerprint + card + password, Linux, TCP/IP and USB host, **"push data"**, and **"Access Control: Support"**. It gives no wiring or push-protocol details.

### 11.2 What the SDK can do
`FK623Attend.dll` (CP TAMs folder) exports **126 functions** and is **32-bit**. Call it from `C:\Windows\SysWOW64\WindowsPowerShell\v1.0\powershell.exe`, otherwise you get `BadImageFormatException`. The exact P/Invoke signatures were read by reflection, without running any code, from CP TAMs' own wrapper `AdityaInFlow.Device.dll`. String out-parameters are `[MarshalAs(UnmanagedType.LPStr)] ref string`; pass a pre-filled string, e.g. 256 spaces.

| Purpose | Signature (`h` = handle from `FK_ConnectNet`) |
|---|---|
| Connect / disconnect | `int FK_ConnectNet(int machineNo, string ip, int port, int timeout, int protocol, int netPassword, int license)` Â· `void FK_DisConnect(int h)` |
| Product info | `int FK_GetProductData(int h, int index, ref string value)` |
| Push server target | `int FK_GetServerNetInfo(int h, ref string ip, ref int port, ref int request)` Â· `int FK_SetServerNetInfo(int h, string ip, int port, int request)` |
| Users: list | `int FK_ReadAllUserID(int h)` then repeat `int FK_GetAllUserID(int h, ref int enrollNo, ref int backupNo, ref int privilege, ref int enable)` |
| Users: name | `int FK_GetUserName(int h, int enrollNo, ref string name)` Â· `int FK_SetUserName(int h, int enrollNo, string name)` |
| Users: block / unblock | `int FK_EnableUser(int h, int enrollNo, int backupNo, int enableFlag)` |
| Users: device admin or not | `int FK_ModifyPrivilege(int h, int enrollNo, int backupNo, int privilege)` |
| Users: remove | `int FK_DeleteEnrollData(int h, int enrollNo, int backupNo)` |
| Copy templates | `int FK_GetEnrollData(int h, int enrollNo, int backupNo, ref int privilege, byte[] data, ref int password)` Â· `int FK_PutEnrollData(int h, int enrollNo, int backupNo, int privilege, byte[] data, int password)` then `int FK_SaveEnrollData(int h)` |
| Door | `int FK_GetDoorStatus(int h, ref int status)` Â· `int FK_SetDoorStatus(int h, int status)` |
| Device settings | `int FK_GetDeviceInfo(int h, int index, ref int value)` Â· `int FK_SetDeviceInfo(int h, int index, int value)` Â· `int FK_EnableDevice(int h, byte flag)` |

Return code `1` = success. Other codes seen: `-5` (invalid parameter / no data) and `-6` (not carried out / not supported).

**Door:** CP TAMs' `enumDoorStatus` values are `0` = back to normal (`DOOR_CONROLRESET`), `1` = forced open (`DOOR_OPEND`, stays unlocked), `2` = forced closed (`DOOR_CLOSED`), `3` = open once (`DOOR_COMMNAD`). On 2026-12-09 15:51 we sent only `FK_SetDoorStatus(h, 3)` (open once). It returned `-6` (not carried out), and `FK_GetDoorStatus` also returns `-6`, so the device doesn't take door commands over the SDK. Most likely no lock is wired to the device relay, or access control is switched off in the device menu (Menu â Access Control). Codes `1`/`2` were deliberately not tried, because they leave the door forced open or closed. Scripts: `tools/device/door-open.ps1`, `tools/device/door-enum.ps1`.

**Managing employees without CP TAMs** is possible with the user functions above. If it's built, follow the rules in Â§10: an allowlist of node commands over the existing agent WebSocket, HR-admin only, audit-logged, and no deletes unless enabled in the node's `.env`. Enrolling a new face or fingerprint still has to be done at the device.

### 11.3 Push-mode test
**Why:** if the device pushed each punch as it happens, the 10-minute polling and the "device busy" retries would go away.

**How FK-family devices push**, from open-source implementations ([Node.js server](https://github.com/100xRahul/biometric-attendance-server-nodejs), [Frappe integration](https://github.com/azharul-islam/biometric_integration), [protocol write-up](https://www.onlydarshan.com/posts/first_blog)). It isn't confirmed for this model:
- The device sends `POST` (usually plain HTTP/1.0) to the configured IP and port. HTTP headers carry `request_code` (`realtime_glog` = punch, `realtime_enroll_data` = user data, `receive_cmd` = poll for queued commands about every 3 s, `send_cmd_result`), plus `dev_id`, `trans_id` and sometimes `blk_no` / `blk_len`.
- The body is JSON, sometimes with a binary length prefix, e.g. `{"user_id":"1","io_time":"20181005165917","verify_mode":3,"io_mode":1,...}`. Older firmware posts to `/hdata.aspx` with a `cmd_id` header instead.
- The server replies `200` with header `response_code: OK` and an empty body (`/hdata.aspx` variant: body `OK`).
- **Nginx drops header names with underscores** unless `underscores_in_headers on;` is set.
- **Never queue `CLEAR_ENROLL_DATA`, `CLEAR_LOG_DATA` or `CLEAR_ALL_ADMIN`** as a test. They wipe the device at once.

**What was done (2026-12-09):**
1. The device's existing target was `192.168.0.109:5005`, `request=0` (push off). `192.168.0.109` doesn't exist on the network anymore: no ping, no ARP entry, no open ports. It's a leftover from an old CP TAMs setup.
2. Started a capture server on the node: `push-capture.mjs`, a raw TCP logger on port 5006 that acks `realtime_glog` and never sends commands. Added a firewall rule allowing 5006 from `192.168.0.224` only.
3. 15:12:57: `FK_SetServerNetInfo(h, "192.168.0.246", 5006, 1)` returned `1`, and the device read back `192.168.0.246:5006 request=1`.
4. Someone punched once at the device. **Nothing arrived** at the capture server (no connection at all). A `pktmon` capture of all traffic from the device was started, but the test was **stopped before the device restart**, on purpose, to avoid any risk.
5. **Rolled back at 15:17:45:**
   - device restored to `192.168.0.109:5005 request=0` (read back to confirm),
   - capture server, scheduled task, firewall rule and `pktmon` filter removed.

   The agent's 15:20 sync worked normally.

**Result: inconclusive.** "No push" isn't proven, because these causes weren't ruled out:
1. **The setting needs a device restart** before the push connection starts. This is the most likely cause, and it's the untested step.
2. **Push has its own enable switch in the device menu.** The SDK may only set the address. Look under Menu â Comm./Network â *Server / Cloud / Push / Server mode*.
3. **"Push data" means CP Plus's cloud/app service**, not an arbitrary server.
4. **Firmware only pushes to port 80 or to a domain name.**

**Next steps (in this order, all reversible):**
1. **No risk:** photograph every screen under the device's **Menu â Communication/Network** without changing anything, and check for a server/cloud/push switch.
2. **Only if a switch or restart is needed:** after office hours, point the device at the node with the command below, switch push on in the menu, restart the device, punch once, and read the capture log. Expect about 5 minutes. Restore afterwards with the same script.

**Scripts** are in `tools/device/` (repo and node, `C:\attendance-sync\tools\device\`):
- `probe.ps1`: read-only device info.
- `push-capture.mjs` + `run-capture.bat`, `push-capture-setup.ps1`, `push-capture-undo.ps1`: the push test capture server, its one-off task and the full rollback (stops capture, removes task, firewall rule and `pktmon` filter).
- `door-enum.ps1`, `door-open.ps1`: read the door enum / send "open once" (returned `-6`).
- `admin-log.ps1` (read-only, 32-bit PowerShell): prints the device clock, settings (`FK_GetDeviceInfo`), admin/blocked users and the admin log (`FK_LoadSuperLogData` with `readMark=0`). Run on 2026-12-11:
  - **No admin log:** `FK_LoadSuperLogData` returns `0` = `RUNERR_NOSUPPORT` per the FKAttend manual §4.2 (an empty but supported log would return `-8`) and the device status "admin-log entries" is 0. There's no record on the device of who set it up or changed settings.
  - **Device admins:** enroll 108 and 278 (fingerprint + face). Everyone else is a normal user and nobody is blocked.
  - **Network:** device `192.168.0.224/24`, port 5005, gateway `192.168.1.1` (a different subnet, so the device has no working route off the LAN), push target `192.168.0.109:5005` (old CP TAMs PC, push off).
  - **Other:** device clock about 1 minute behind the node, lock-control setting `0`, repeat-punch interval `1`, auto power-off `5`.
- `setsrv.ps1 [-ServerIp ip] [-ServerPort n] [-Request 0|1]`: prints the server target before and after. **Restore with:**
  ```
  C:\Windows\SysWOW64\WindowsPowerShell\v1.0\powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\attendance-sync\tools\device\setsrv.ps1 -ServerIp 192.168.0.109 -ServerPort 5005 -Request 0
  ```

Run device scripts between the agent's syncs (not at :x8â:x2), because the device only allows one session at a time.

**If push works:** the device will most likely send plain HTTP, and only on the LAN. So the node stays as a LAN receiver that forwards punches to HRMS over the existing `wss` link. Push would replace polling, not the node.
