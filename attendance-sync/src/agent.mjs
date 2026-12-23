// Attendance agent for the Windows node (runs in a visible cmd window via ..\run-agent.bat).
//
//  - Syncs biometric punches to HRMS at fixed clock times: every SYNC_EVERY_MINUTES
//    (default 15) aligned to the hour -> 08:00, 08:15, 08:30, 08:45, 09:00 ...
//  - Never touches the database. It fingerprints each employee-day and uploads
//    only the days whose punches are new/changed to the HRMS API over the
//    WebSocket; the server validates them and writes attendance. When nothing
//    changed, nothing is sent.
//  - The same WebSocket lets HR's "Sync from biometric" button trigger a sync
//    here and get the result back.
//  - Logs everything to this window and to logs\agent-YYYY-MM-DD.log.
//  - Keys in the window: [S] sync now, [F] full resync, [Q] quit.
//
// Security (see SECURITY section in BIOMETRIC_INTEGRATION_LOG.md):
//  - Authenticates with ATTENDANCE_AGENT_KEY in the x-agent-key header; never logs it.
//  - Refuses ws:// (unencrypted) to anything except localhost / private LAN
//    addresses; there is no override. Production must be wss://.
//  - Accepts exactly two message types from the server ("sync" and
//    "punch-batch-result"), validates every field, caps frame size; the sync
//    routine is fixed - the server cannot make this machine run anything else.
//  - Holds no database credentials. A day is marked uploaded only after the
//    server confirms that batch, so nothing is lost if the link drops.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import crypto from 'node:crypto';
import { createUsageMonitor } from './usage-monitor.mjs';
import { ROOT, fullResyncSince, groupIntoDays, localDateDaysAgo, verifyLabel, LOOKBACK_DAYS, readDeviceLogCount, readDeviceNames, readPunchesFromDevice } from './sync-core.mjs';

const VERSION = '2.0.0';
const AGENT_WS_PATH = '/ws/attendance-agent';
// Which HRMS to talk to: the deployed server if HRMS_SERVER_URL is set,
// otherwise the local dev API (HRMS_LOCAL_URL). HRMS_AGENT_WS_URL is the
// pre-v2 name and still works as the server URL.
const SERVER_URL = (process.env.HRMS_SERVER_URL || process.env.HRMS_AGENT_WS_URL || '').trim();
const LOCAL_URL = (process.env.HRMS_LOCAL_URL || '').trim();
const URL_SOURCE = SERVER_URL ? 'HRMS_SERVER_URL' : LOCAL_URL ? 'HRMS_LOCAL_URL' : null;
let WS_URL = '';
const AGENT_KEY = (process.env.ATTENDANCE_AGENT_KEY || '').trim();
const AGENT_ID = (process.env.AGENT_ID || 'windows-node').trim();
const EVERY_MIN = Math.max(1, Number(process.env.SYNC_EVERY_MINUTES || 15));
/**
 * A sync first asks the device how many punches it stores (under a second).
 * Same count as the last full read = nothing new, so the ~30 s download is
 * skipped. A full read still happens at least this often, and after midnight,
 * in case the device's memory is full and old punches are being overwritten
 * (then the count stops changing).
 */
const FULL_READ_EVERY_MS = Math.max(5, Number(process.env.FULL_READ_EVERY_MINUTES || 60)) * 60_000;
const MANUAL_MIN_GAP_MS = Number(process.env.MANUAL_SYNC_MIN_GAP_SECONDS || 30) * 1000;
/**
 * Sync hours. Scheduled syncs only run from SYNC_ACTIVE_FROM to SYNC_ACTIVE_UNTIL
 * (local HH:MM, both inclusive, so a sync exactly at the end time still runs).
 * Outside them the agent pauses until the next start time. A window may cross
 * midnight (e.g. 22:00 -> 06:00). Leave either empty to sync around the clock.
 */
const BAD_HOURS = [];
function parseHHMM(name) {
  const raw = (process.env[name] || '').trim();
  if (!raw) return null;
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(raw);
  if (!m) {
    BAD_HOURS.push(`${name}="${raw}"`);
    return null;
  }
  return Number(m[1]) * 60 + Number(m[2]);
}
const ACTIVE_FROM = parseHHMM('SYNC_ACTIVE_FROM');
const ACTIVE_UNTIL = parseHHMM('SYNC_ACTIVE_UNTIL');
const HAS_WINDOW = ACTIVE_FROM !== null && ACTIVE_UNTIL !== null && ACTIVE_FROM !== ACTIVE_UNTIL;
/**
 * Days with no scheduled syncs (SYNC_OFF_DAYS, comma separated, e.g. "SUN" or
 * "SAT,SUN"; default SUN, empty = every day). The dashboard button and [S]/[F]
 * still work on these days, and the first sync afterwards reads back to the
 * last full read, so punches made on an off day (or late the night before) are
 * not lost.
 */
const DAY_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const DAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const BAD_OFF_DAYS = [];
const OFF_DAYS = new Set(
  (process.env.SYNC_OFF_DAYS ?? 'SUN')
    .split(',')
    .map((s) => s.trim().slice(0, 3).toUpperCase())
    .filter(Boolean)
    .map((s) => {
      const i = DAY_NAMES.indexOf(s);
      if (i < 0) BAD_OFF_DAYS.push(s);
      return i;
    })
    .filter((i) => i >= 0),
);
if (OFF_DAYS.size === 7) OFF_DAYS.clear(); // never switch syncing off completely by mistake
/** Longest catch-up read after off days or downtime; older punches need a Full resync. */
const MAX_CATCHUP_DAYS = 7;
const MAX_FRAME = 64 * 1024; // largest frame accepted FROM the server (batch results carry names)
const DAYS_PER_BATCH = 50; // employee-days per upload frame (server caps at 500; each batch is one DB transaction with a 20 s limit, ~100 ms per row to the remote DB)
const BATCH_ACK_TIMEOUT_MS = 60_000;
const STATE_FILE = path.join(ROOT, '.agent-state.json');
const LOG_DIR = path.join(ROOT, 'logs');
const LOCK_FILE = path.join(ROOT, '.agent.lock');
// Touched every 30 s by a timer. If the event loop is frozen (e.g. the console
// window is paused and every write blocks), it goes stale and
// scripts/agent-watchdog.ps1 restarts the agent.
const HEARTBEAT_FILE = path.join(ROOT, '.agent-heartbeat');
const LOG_KEEP_DAYS = 30;

// ---------------------------------------------------------------- logging
fs.mkdirSync(LOG_DIR, { recursive: true });
const COLORS = { INFO: '\x1b[36m', OK: '\x1b[32m', WARN: '\x1b[33m', ERROR: '\x1b[31m', SYNC: '\x1b[35m', PUNCH: '\x1b[97m' };
const pad = (n) => String(n).padStart(2, '0');
function stamp(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
// Screen copy of recent log lines, so the usage-box view can scroll back (the
// console's own scrollback doesn't keep lines that scroll inside the box's region).
const SCREEN_KEEP_LINES = 3000;
const logBuffer = [];
let viewOffset = 0; // rows scrolled back from the newest line; 0 = live
let unseen = 0; // lines logged while scrolled back
function emitLine(shown) {
  logBuffer.push(shown);
  if (logBuffer.length > SCREEN_KEEP_LINES) logBuffer.splice(0, logBuffer.length - SCREEN_KEEP_LINES);
  if (panelOn && viewOffset > 0) {
    // Keep the view where the user scrolled it; the box shows how many lines are new.
    unseen++;
    viewOffset += wrapRows(shown, logWidth()).length;
    drawPanel();
  } else {
    clearStatus(); // log lines scroll above the live status line
    console.log(shown);
    renderStatus();
  }
}

/**
 * Prints a punching user's small face thumbnail to the console. The images come from the device
 * (photos/enroll-<id>.ans, rendered by scripts/render-photo-thumbs.ps1) and are screen-only -
 * never written to the daily log file. AGENT_PHOTO_THUMBS=off turns it off.
 */
const PHOTO_DIR = path.join(ROOT, 'photos');
const thumbCache = new Map();
/** The pre-rendered face thumbnail rows for a user (photos/enroll-<id>.ans), or null. Cached per run. */
function photoThumb(enroll) {
  let rows = thumbCache.get(enroll);
  if (rows === undefined) {
    try {
      rows = fs.readFileSync(path.join(PHOTO_DIR, `enroll-${enroll}.ans`), 'utf8').split('\n').filter(Boolean);
    } catch {
      rows = null;
    }
    thumbCache.set(enroll, rows);
  }
  return rows;
}
/**
 * Real-pixel face photos (Sixel, photos/enroll-<id>.six) when the agent runs inside Windows
 * Terminal, which draws Sixel; the classic console can't, so it keeps the block thumbnails.
 * AGENT_SIXEL=off forces the blocks, AGENT_SIXEL=on forces Sixel in another Sixel terminal.
 */
const SIXEL = process.env.AGENT_SIXEL === 'on' || (process.env.AGENT_SIXEL !== 'off' && !!process.env.WT_SESSION);
const sixelCache = new Map();
/** The pre-rendered Sixel image for a user, or null. Cached per run. */
function photoSixel(enroll) {
  let six = sixelCache.get(enroll);
  if (six === undefined) {
    try {
      six = fs.readFileSync(path.join(PHOTO_DIR, `enroll-${enroll}.six`), 'latin1');
      if (!six.startsWith('\x1bP') || !six.endsWith('\x1b\\')) six = null;
    } catch {
      six = null;
    }
    sixelCache.set(enroll, six);
  }
  return six;
}

function log(level, msg) {
  const line = `[${stamp()}] [${level}] ${msg}`;
  emitLine(`${COLORS[level] || ''}${line}\x1b[0m`);
  const d = new Date();
  const file = path.join(LOG_DIR, `agent-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.log`);
  try {
    fs.appendFileSync(file, line + '\n');
  } catch {}
}
function pruneOldLogs() {
  const cutoff = Date.now() - LOG_KEEP_DAYS * 86_400_000;
  for (const f of fs.readdirSync(LOG_DIR)) {
    const p = path.join(LOG_DIR, f);
    try {
      if (fs.statSync(p).mtimeMs < cutoff) fs.rmSync(p);
    } catch {}
  }
}

// ---------------------------------------------------------------- live status line
// One line at the bottom of the window, redrawn every second: a countdown bar
// to the next sync, a spinner while syncing, the HRMS link and the last result.
// Screen only; never written to the log file. AGENT_STATUS_LINE=off disables it.
const STATUS_ENABLED = !!process.stdout.isTTY && process.env.AGENT_STATUS_LINE !== 'off';
const SPINNER = ['|', '/', '-', '\\'];
const BAR_WIDTH = 24;
let statusShown = false;
let spinIndex = 0;
let nextSyncAt = 0; // ms timestamp of the next scheduled sync
let syncPhase = ''; // what the running sync is doing
let syncStartedAtMs = 0;

const stripAnsi = (t) => t.replace(/\x1b\[[0-9;]*m/g, '');
const hhmm = (ms) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
function clock(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}
function progressBar(fraction) {
  const filled = Math.round(Math.min(1, Math.max(0, fraction)) * BAR_WIDTH);
  return '\u2588'.repeat(filled) + '\u2591'.repeat(BAR_WIDTH - filled); // full / light blocks
}

function statusParts() {
  let main;
  if (running) {
    spinIndex = (spinIndex + 1) % SPINNER.length;
    main = `\x1b[35m${SPINNER[spinIndex]} Syncing: ${syncPhase || 'working'}  ${clock(Date.now() - syncStartedAtMs)}\x1b[0m`;
  } else if (nextSyncAt && pausedForNight) {
    const resumes = new Date(nextSyncAt).toDateString() === new Date().toDateString()
      ? hhmm(nextSyncAt)
      : `${DAY_LABELS[new Date(nextSyncAt).getDay()]} ${hhmm(nextSyncAt)}`;
    main = `\x1b[33mPaused (${pausedReason || 'outside sync hours'})\x1b[0m - resumes ${resumes}  \x1b[1m${clock(nextSyncAt - Date.now())}\x1b[0m left`;
  } else if (nextSyncAt) {
    const left = nextSyncAt - Date.now();
    const done = 1 - left / (EVERY_MIN * 60_000);
    main = `Next sync ${hhmm(nextSyncAt)}  \x1b[36m[${progressBar(done)}]\x1b[0m  \x1b[1m${clock(left)}\x1b[0m left`;
  } else {
    main = 'Starting...';
  }
  const online = !!ws && ws.readyState === WebSocket.OPEN;
  const link = online ? '\x1b[32m\u25CF HRMS connected\x1b[0m' : '\x1b[31m\u25CF HRMS offline\x1b[0m';
  let last = 'no sync yet';
  if (lastSummary?.finishedAt) {
    const at = hhmm(new Date(lastSummary.finishedAt).getTime());
    last = !lastSummary.ok
      ? `\x1b[31mlast ${at} FAILED\x1b[0m`
      : `last ${at} OK, ${lastSummary.skippedNoChanges ? 'no new punches' : `${lastSummary.upserted ?? 0} saved`}`;
  }
  const parts = [main, link, last];
  if (panelOn && viewOffset > 0) {
    parts.unshift(`\x1b[30;43m SCROLLED BACK \x1b[0m ${unseen ? `${unseen} new line(s) below - ` : ''}[End] back to live`);
  }
  return parts;
}
function renderStatus() {
  if (!STATUS_ENABLED) return;
  if (panelOn) return drawPanel();
  // Drop trailing parts that don't fit, so the line never wraps.
  const width = (process.stdout.columns || 100) - 1;
  const parts = statusParts();
  while (parts.length > 1 && stripAnsi(parts.join('  |  ')).length > width) parts.pop();
  process.stdout.write('\r\x1b[2K' + parts.join('  |  '));
  statusShown = true;
}

// ---------------------------------------------------------------- usage box
// A box pinned to the bottom of the window: the status line above plus CPU/RAM
// of every attendance process (now, peak and when), 60-minute graphs and the
// whole PC. Log lines scroll above it (terminal scroll region). Falls back to
// the single status line when the window is too short. AGENT_USAGE_PANEL=off disables it.
const PANEL_ENABLED = STATUS_ENABLED && process.env.AGENT_USAGE_PANEL !== 'off';
const usage = PANEL_ENABLED
  ? createUsageMonitor({
      apiPort: Number(new URL(SERVER_URL || LOCAL_URL || 'http://127.0.0.1:3000').port) || 3000,
      onWarn: (m) => log('WARN', m),
    })
  : null;
const PANEL_H = usage ? usage.rows + 3 : 0; // + top border, status line, bottom border
// Punch-card stack (face photo + name + details) under the usage box. A tall window shows several,
// newest on top; the scrolling log is unchanged. AGENT_PUNCH_CARDS=off hides it.
const PUNCH_CARDS = PANEL_ENABLED && process.env.AGENT_PUNCH_CARDS !== 'off';
const PHOTO_W = Number(process.env.AGENT_CARD_WIDTH) || 10; // must match render-photo-thumbs.ps1 -Width
const CARD_PHOTO_ROWS = Math.round((PHOTO_W * 320) / (2 * 240)); // half-block rows for a 240x320 photo
const CARD_H = CARD_PHOTO_ROWS + 1; // one blank row between cards
const CARD_MIN_W = PHOTO_W + 34; // photo + gap + room for a name and "Punch Out 18:40 [Face]"
// Most cards on screen at once (the rest are reached by scrolling the card area).
const CARDS_CAP = Math.max(1, Number(process.env.AGENT_CARDS_MAX) || 60);
const MIN_LOG_ROWS = 12; // the log keeps at least this many rows; cards take only what is left
// Share of the window kept for the logs (banner included) so a tall window doesn't give it all to
// the cards; the cards scroll instead. AGENT_LOG_SHARE=0.5 gives the logs half, etc.
const LOG_SHARE = Math.min(0.8, Math.max(0, Number(process.env.AGENT_LOG_SHARE) || 0.35));
let maxCards = 0; // cards on screen at once = cardCols x card rows
let cardCols = 1; // cards side by side (wide windows show 2-3)
let cardOffset = 0; // index of the first card shown; scrolled with the wheel over the cards or [ ]
let cardScrolledAt = 0; // when the cards were last scrolled; they go back to the newest a minute later
const CARD_SCROLL_RESET_MS = 60_000;
let cardsH = 0;
let cardsShown = ''; // what the card area currently shows; '' = must redraw
const recentPunches = [];
let panelOn = false;
let regionBottom = 0;

// ---------------------------------------------------------------- title banner
// "ATTENDANCE SYNC" in block letters, pinned above the scrolling logs: big
// shadowed letters on wide windows (144+ columns), half-height letters on
// normal ones, one plain line on narrow ones. Only shown with the usage box.
const GLYPHS = {
  A: ['.##.', '#..#', '####', '#..#', '#..#'],
  C: ['.###', '#...', '#...', '#...', '.###'],
  D: ['###.', '#..#', '#..#', '#..#', '###.'],
  E: ['####', '#...', '###.', '#...', '####'],
  N: ['#..#', '##.#', '#.##', '#..#', '#..#'],
  S: ['.###', '#...', '.##.', '...#', '###.'],
  T: ['###', '.#.', '.#.', '.#.', '.#.'],
  Y: ['#.#', '#.#', '.#.', '.#.', '.#.'],
  ' ': ['..', '..', '..', '..', '..'],
};
/** 5 rows of '#'/'.' pixels for the text, one blank pixel between letters. */
function pixelRows(text) {
  const rows = ['', '', '', '', ''];
  [...text].forEach((ch, i) => {
    const g = GLYPHS[ch] || GLYPHS[' '];
    for (let r = 0; r < 5; r++) rows[r] += (i ? '.' : '') + g[r];
  });
  return rows;
}
const BANNER_TEXT = 'ATTENDANCE SYNC';
const BANNER_PIXELS = pixelRows(BANNER_TEXT);
const BANNER_PX_W = BANNER_PIXELS[0].length;
const fg = (n) => `\x1b[38;5;${n}m`;

/** Banner lines for a window `cols` wide (blue at the top fading to pale, like a retro CLI logo). */
function bannerLines(cols) {
  const R = '\x1b[0m';
  const on = (r, c) => BANNER_PIXELS[r]?.[c] === '#';
  let art;
  if (cols >= BANNER_PX_W * 2 + 4) {
    // Wide window: every pixel is two full blocks, with a dark shadow one step down-right.
    const shades = [33, 39, 75, 111, 153];
    art = [];
    for (let r = 0; r < 6; r++) {
      let line = '  ';
      for (let x = 0; x < BANNER_PX_W * 2 + 1; x++) {
        if (x < BANNER_PX_W * 2 && on(r, Math.floor(x / 2))) line += `${fg(shades[r])}█`;
        else if (x >= 1 && on(r - 1, Math.floor((x - 1) / 2))) line += `${fg(24)}▒`;
        else line += ' ';
      }
      art.push(line + R);
    }
  } else if (cols >= BANNER_PX_W + 4) {
    // Normal window: half blocks, two pixel rows per line.
    const shades = [39, 111, 189];
    art = [0, 2, 4].map((r, i) => {
      let line = `  ${fg(shades[i])}`;
      for (let c = 0; c < BANNER_PX_W; c++) {
        const top = on(r, c);
        const bottom = on(r + 1, c);
        line += top && bottom ? '█' : top ? '▀' : bottom ? '▄' : ' ';
      }
      return line + R;
    });
  } else {
    art = [` \x1b[1m${fg(75)}${BANNER_TEXT}${R}`];
  }
  const sub = ` v${VERSION} · ${AGENT_ID} · ${os.hostname()} · biometric → HRMS`;
  return [...art, `\x1b[90m${sub.slice(0, Math.max(0, cols - 1))}${R}`, `\x1b[90m${'─'.repeat(Math.max(0, cols - 1))}${R}`];
}
let bannerH = 0;
function drawBanner() {
  if (!bannerH) return;
  const lines = bannerLines((process.stdout.columns || 100));
  let seq = '\x1b7';
  lines.forEach((l, i) => {
    seq += `\x1b[${i + 1};1H\x1b[2K${l}`;
  });
  process.stdout.write(seq + '\x1b8');
}

/** Cuts a string with colour codes to `n` visible characters and pads it to exactly `n`. */
function fitAnsi(text, n) {
  let out = '';
  let seen = 0;
  for (let i = 0; i < text.length && seen < n; ) {
    if (text[i] === '\x1b') {
      const m = /^\x1b\[[0-9;]*[A-Za-z]/.exec(text.slice(i));
      if (m) {
        out += m[0];
        i += m[0].length;
        continue;
      }
    }
    out += text[i++];
    seen++;
  }
  return out + '\x1b[0m' + ' '.repeat(Math.max(0, n - seen));
}

function setupPanel() {
  const rows = process.stdout.rows || 0;
  const wasOn = panelOn;
  panelOn = PANEL_ENABLED && rows >= PANEL_H + 8;
  if (!panelOn) {
    bannerH = 0;
    if (wasOn) process.stdout.write(`\x1b[r\x1b[${rows};1H`);
    return;
  }
  // Reserve space for the punch cards too, but never at the cost of the log (keep >= 8 rows).
  maxCards = 0;
  cardsH = 0;
  if (PUNCH_CARDS) {
    const logRows = Math.max(MIN_LOG_ROWS, Math.round(rows * LOG_SHARE));
    const spare = rows - PANEL_H - logRows - 1; // keep logRows for the log, 1 for the header
    cardCols = Math.max(1, Math.min(3, Math.floor((process.stdout.columns || 100) / CARD_MIN_W)));
    const cardRows = Math.max(0, Math.min(Math.ceil(CARDS_CAP / cardCols), Math.floor(spare / CARD_H)));
    maxCards = cardRows * cardCols;
    if (cardRows > 0) cardsH = 1 + cardRows * CARD_H;
    clampCardOffset();
  }
  regionBottom = rows - PANEL_H - cardsH;
  // Banner on top only if the logs still get at least 8 rows.
  const wanted = bannerLines(process.stdout.columns || 100).length;
  bannerH = regionBottom - wanted >= 8 ? wanted : 0;
  cardsShown = ''; // the rows below are cleared next, so the cards must be drawn again
  let seq = '';
  for (let r = regionBottom + 1; r <= rows; r++) seq += `\x1b[${r};1H\x1b[2K`;
  seq += `\x1b[${bannerH + 1};${regionBottom}r`; // logs scroll between the banner and the box
  process.stdout.write(seq);
  statusShown = false;
  drawBanner();
  renderLogView();
}

const logWidth = () => Math.max(20, (process.stdout.columns || 100) - 1);

/** Splits a coloured line into screen rows of at most `width` characters, keeping the colour on every row. */
function wrapRows(text, width) {
  const rows = [];
  for (const part of text.split(/\r?\n/)) {
    let row = '';
    let seen = 0;
    let colour = '';
    for (let i = 0; i < part.length; ) {
      if (part[i] === '\x1b') {
        const m = /^\x1b\[[0-9;]*[A-Za-z]/.exec(part.slice(i));
        if (m) {
          row += m[0];
          if (m[0].endsWith('m')) colour = m[0];
          i += m[0].length;
          continue;
        }
      }
      if (seen === width) {
        rows.push(row + '\x1b[0m');
        row = colour;
        seen = 0;
      }
      row += part[i++];
      seen++;
    }
    rows.push(row + '\x1b[0m');
  }
  return rows;
}

/** Redraws the log area from logBuffer at the current scroll position. */
function renderLogView() {
  if (!panelOn) return;
  const all = [];
  for (const l of logBuffer) for (const r of wrapRows(l, logWidth())) all.push(r);
  const live = viewOffset === 0;
  const logRows = regionBottom - bannerH;
  const height = live ? logRows - 1 : logRows; // live: keep the bottom row free for the next line
  viewOffset = Math.min(viewOffset, Math.max(0, all.length - height));
  if (viewOffset === 0) unseen = 0;
  const end = all.length - viewOffset;
  const visible = all.slice(Math.max(0, end - height), end);
  let seq = '';
  for (let i = 0; i < logRows; i++) seq += `\x1b[${bannerH + i + 1};1H\x1b[2K${visible[i] ?? ''}`;
  seq += `\x1b[${viewOffset === 0 ? bannerH + visible.length + 1 : regionBottom};1H`;
  process.stdout.write(seq);
  drawPanel();
}

function scrollBy(rows) {
  viewOffset = Math.max(0, viewOffset + rows);
  renderLogView();
}

/** Arrow keys, PgUp/PgDn, Home/End and the mouse wheel scroll the log area. Returns true if handled. */
function handleScrollInput(raw) {
  let wheel = false;
  const cardsTop = regionBottom + PANEL_H + 1;
  for (const m of raw.matchAll(/\x1b\[<(\d+);\d+;(\d+)[Mm]/g)) {
    wheel = true;
    const overCards = cardsH > 0 && Number(m[2]) >= cardsTop; // the wheel over the cards scrolls the cards
    if (m[1] === '64') overCards ? scrollCards(-1) : scrollBy(3);
    else if (m[1] === '65') overCards ? scrollCards(1) : scrollBy(-3);
  }
  if (wheel) return true;
  if (raw === '[' || raw === ']') {
    scrollCards(raw === '[' ? -1 : 1); // one row of cards up / down
    return true;
  }
  const page = Math.max(1, regionBottom - bannerH - 2);
  const keys = {
    '\x1b[A': 1, // up
    '\x1b[B': -1, // down
    '\x1b[5~': page, // PgUp
    '\x1b[6~': -page, // PgDn
  };
  if (raw in keys) {
    scrollBy(keys[raw]);
    return true;
  }
  if (['\x1b[H', '\x1b[1~', '\x1bOH'].includes(raw)) {
    scrollBy(Infinity); // Home: oldest line
    return true;
  }
  if (['\x1b[F', '\x1b[4~', '\x1bOF', '\x1b'].includes(raw)) {
    viewOffset = 0; // End / Esc: back to live
    renderLogView();
    return true;
  }
  return false;
}

function drawPanel() {
  const w = Math.max(40, (process.stdout.columns || 100) - 1);
  const inner = w - 4;
  const title = ' Attendance usage ';
  const hint = ' scroll: \u2191\u2193 PgUp PgDn wheel  live: End ';
  const D = '\x1b[90m';
  const R = '\x1b[0m';
  const body = [statusParts().join('  |  '), ...usage.lines(inner)];
  const gap = w - 4 - title.length - hint.length;
  const rows = [
    gap > 2
      ? `${D}\u250c\u2500${R}\x1b[1m${title}${R}${D}${'\u2500'.repeat(gap)}${hint}\u2500\u2510${R}`
      : `${D}\u250c\u2500${R}\x1b[1m${title}${R}${D}${'\u2500'.repeat(Math.max(0, w - 3 - title.length))}\u2510${R}`,
    ...body.map((l) => `${D}\u2502${R} ${fitAnsi(l, inner)} ${D}\u2502${R}`),
    `${D}\u2514${'\u2500'.repeat(w - 2)}\u2518${R}`,
  ];
  let seq = '\x1b7'; // save the log cursor
  rows.forEach((l, i) => {
    seq += `\x1b[${regionBottom + 1 + i};1H\x1b[2K${l}`;
  });
  process.stdout.write(seq + '\x1b8'); // back to where the logs continue
  drawCards();
}

/** Minutes between two HH:mm(:ss) times, as "Hh MMm". */
function cardSpan(a, b) {
  const m = Math.max(0, (Number(b.slice(0, 2)) * 60 + Number(b.slice(3, 5))) - (Number(a.slice(0, 2)) * 60 + Number(a.slice(3, 5))));
  return `${Math.floor(m / 60)}h ${pad(m % 60)}m`;
}
/**
 * Rebuilds the card stack from every person who punched today (newest punch on top), so the stack
 * reflects the whole day, not only the punch that just changed. Persisted to state so a restart
 * shows it straight away. People's names/depts come from state.todayPeople (filled on upload).
 */
function rebuildTodayCards(records, state) {
  if (!PUNCH_CARDS) return;
  const today = localDateDaysAgo(0);
  const ppl = state.todayPeople || {};
  const cards = records
    .filter((d) => d.date === today && d.times.length)
    .map((d) => {
      const t = d.times[d.times.length - 1];
      const dir = d.times.length > 1 ? 'OUT' : 'IN';
      const person = ppl[d.enroll] || {};
      return {
        enroll: d.enroll,
        dir,
        time: t.slice(0, 5),
        method: verifyLabel(d.verifyByTime?.[t]),
        name: person.name || state.deviceNames?.[d.enroll] || `Enroll ${d.enroll}`,
        id: person.id || '',
        dept: person.dept || '',
        note: dir === 'OUT' ? `${cardSpan(d.times[0], t)} in office` : person.late ? 'LATE' : '',
        sortKey: t,
      };
    })
    .sort((a, b) => b.sortKey.localeCompare(a.sortKey));
  recentPunches.length = 0;
  for (const c of cards) recentPunches.push(c);
  state.recentDate = today;
  state.recentCards = cards.map(({ sortKey, ...c }) => c);
}
/** The text column of one card (name, id/dept, direction + time + method, note), by row index, centred beside the photo. */
function cardTextLines(c, width) {
  const R = '\x1b[0m';
  const lines = [fitAnsi(`\x1b[1m${c.name}${R}`, width)];
  const sub = [c.id, c.dept].filter(Boolean).join('   ');
  lines.push(sub ? fitAnsi(`\x1b[90m${sub}${R}`, width) : '');
  const dirC = c.dir === 'IN' ? '\x1b[32m' : '\x1b[36m';
  const method = c.method ? `  \x1b[90m[${c.method}]${R}` : '';
  lines.push(fitAnsi(`${dirC}\u25cf ${c.dir === 'IN' ? 'Punch In ' : 'Punch Out'}  \x1b[1m${c.time}${R}${method}`, width));
  if (c.note) lines.push(fitAnsi(`${c.note === 'LATE' ? '\x1b[31m' : '\x1b[90m'}${c.note}${R}`, width));
  const top = Math.max(0, Math.floor((CARD_PHOTO_ROWS - lines.length) / 2));
  const out = [];
  lines.forEach((l, i) => {
    if (top + i < CARD_PHOTO_ROWS) out[top + i] = l;
  });
  return out;
}

/** Keeps the card scroll on a whole row and inside the list (the last row of cards at the bottom at most). */
function clampCardOffset() {
  const rowsTotal = Math.ceil(recentPunches.length / cardCols);
  const rowsShown = maxCards / cardCols || 0;
  const maxRow = Math.max(0, rowsTotal - rowsShown);
  cardOffset = Math.min(Math.max(0, Math.floor(cardOffset / cardCols)), maxRow) * cardCols;
}

/** Scrolls the card area by whole rows of cards (negative = towards the newest). */
function scrollCards(rows) {
  if (!cardsH) return;
  const before = cardOffset;
  cardScrolledAt = Date.now();
  cardOffset += rows * cardCols;
  clampCardOffset();
  if (cardOffset !== before) drawCards();
}

/**
 * Draws the card stack in the reserved rows under the usage box. Screen-only. Called every second
 * with the usage box, but only redraws when the cards or the window changed (a Sixel photo is
 * ~60 KB, and clearing its rows erases it), plus a periodic refresh in case anything overwrote them.
 */
function drawCards() {
  if (!panelOn || !cardsH || !PUNCH_CARDS) return;
  const cols = process.stdout.columns || 100;
  const colW = Math.floor(cols / cardCols);
  const textW = Math.max(10, colW - PHOTO_W - 4);
  const headRow = regionBottom + PANEL_H + 1;
  // An unattended screen should show the latest punches: back to the top a minute after scrolling.
  if (cardOffset > 0 && Date.now() - cardScrolledAt > CARD_SCROLL_RESET_MS) cardOffset = 0;
  clampCardOffset();
  const shown = recentPunches.slice(cardOffset, cardOffset + maxCards);
  const refresh = Math.floor(Date.now() / (SIXEL ? 300_000 : 30_000));
  const key = JSON.stringify([cols, process.stdout.rows, headRow, maxCards, cardCols, cardOffset, refresh, shown]);
  if (key === cardsShown) return;
  cardsShown = key;
  const total = recentPunches.length;
  const range = total > maxCards ? ` \u00b7 ${cardOffset + 1}-${cardOffset + shown.length} \u00b7 wheel here or [ ] to scroll` : '';
  let seq = '\x1b7' + `\x1b[${headRow};1H\x1b[2K\x1b[90m\u2500\u2500 Recent punches (${total})${range} \u2500\u2500\x1b[0m`;
  const cardRows = maxCards / cardCols;
  for (let r = 0; r < cardRows; r++) {
    const base = headRow + 1 + r * CARD_H;
    for (let i = 0; i < CARD_H; i++) seq += `\x1b[${base + i};1H\x1b[2K`;
  }
  shown.forEach((c, k) => {
    const base = headRow + 1 + Math.floor(k / cardCols) * CARD_H;
    const x0 = 1 + (k % cardCols) * colW;
    const textX = x0 + PHOTO_W + 2;
    const six = SIXEL ? photoSixel(c.enroll) : null;
    // The Sixel image fills the same PHOTO_W x CARD_PHOTO_ROWS cells as the block thumbnail.
    // Windows Terminal draws nothing while a scroll region is set (tested 1.25), so lift the log's
    // region for the image and put it back straight after; images stay as the log scrolls.
    if (six) seq += `\x1b[r\x1b[${base};${x0}H${six}\x1b[${bannerH + 1};${regionBottom}r`;
    const photo = six ? [] : photoThumb(c.enroll) || [];
    const tl = cardTextLines(c, textW);
    for (let i = 0; i < CARD_PHOTO_ROWS; i++) {
      if (photo[i]) seq += `\x1b[${base + i};${x0}H${photo[i]}`;
      if (tl[i]) seq += `\x1b[${base + i};${textX}H${tl[i]}`;
    }
  });
  process.stdout.write(seq + '\x1b8');
}

/**
 * Puts the last log lines into the scroll history, so a restart doesn't wipe what you can scroll
 * back to. Reads today's file and, when that is short (just after midnight, or after the clock
 * was corrected), the previous days' files too, up to PRELOAD_LINES lines in total.
 */
const PRELOAD_LINES = 1000;
const PRELOAD_DAYS = 3;
function preloadHistory() {
  const days = [];
  let total = 0;
  for (let back = 0; back < PRELOAD_DAYS && total < PRELOAD_LINES; back++) {
    const d = new Date();
    d.setDate(d.getDate() - back);
    const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    let lines;
    try {
      lines = fs.readFileSync(path.join(LOG_DIR, `agent-${stamp}.log`), 'utf8').split(/\r?\n/).filter(Boolean);
    } catch {
      continue;
    }
    lines = lines.slice(-(PRELOAD_LINES - total));
    total += lines.length;
    days.unshift({ stamp, lines, today: back === 0 });
  }
  for (const { stamp, lines, today } of days) {
    logBuffer.push(`\x1b[90m---------------- ${today ? 'earlier today' : stamp} (from the log file) ----------------\x1b[0m`);
    for (const l of lines) {
      const level = /^\[[^\]]+\] \[(\w+)\]/.exec(l)?.[1];
      logBuffer.push(`${COLORS[level] || ''}${l}\x1b[0m`);
    }
  }
  if (total) logBuffer.push('\x1b[90m---------------- this run v ----------------\x1b[0m');
}

function initPanel() {
  if (!PANEL_ENABLED) return;
  preloadHistory();
  process.stdout.write('\x1b]0;Attendance Sync\x07'); // window title
  process.stdout.write('\x1b[?1000h\x1b[?1006h'); // report the mouse wheel to us instead of scrolling the window
  setupPanel();
  usage.start();
  process.stdout.on('resize', () => {
    setupPanel();
    renderStatus();
  });
  process.on('exit', () => {
    process.stdout.write('\x1b[?1000l\x1b[?1006l');
    if (panelOn) process.stdout.write(`\x1b[r\x1b[${process.stdout.rows || 1};1H\n`);
  });
}
function clearStatus() {
  if (!statusShown) return;
  process.stdout.write('\r\x1b[2K');
  statusShown = false;
}
if (STATUS_ENABLED) {
  setInterval(renderStatus, 1000).unref();
  process.on('exit', clearStatus);
}

// ---------------------------------------------------------------- single instance
function acquireInstanceLock() {
  try {
    const pid = Number(fs.readFileSync(LOCK_FILE, 'utf8'));
    if (pid && pid !== process.pid) {
      try {
        process.kill(pid, 0);
        log('ERROR', `Another attendance agent is already running (PID ${pid}). Close that window first.`);
        process.exit(3);
      } catch {}
    }
  } catch {}
  fs.writeFileSync(LOCK_FILE, String(process.pid));
  const release = () => {
    try {
      if (Number(fs.readFileSync(LOCK_FILE, 'utf8')) === process.pid) fs.rmSync(LOCK_FILE);
    } catch {}
  };
  process.on('exit', release);
}

// ---------------------------------------------------------------- state
async function loadState() {
  try {
    return JSON.parse(await fsp.readFile(STATE_FILE, 'utf8'));
  } catch {
    return { dayFingerprints: {}, lastSummary: null };
  }
}
async function saveState(state) {
  const tmp = `${STATE_FILE}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(state, null, 2));
  await fsp.rename(tmp, STATE_FILE);
}

// ---------------------------------------------------------------- sync
let running = null; // Promise of the sync in progress
let lastManualAt = 0;
let lastSummary = null;
let retryOnReconnect = false; // last upload failed because the HRMS link was down

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** '2026-12-10T09:58:12' -> '10 Dec 2026 09:58' */
function fmtDeviceTime(t) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(t || '');
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]} ${m[4]}:${m[5]}` : t || '?';
}
/** "478 yesu revanth - first punch 10 Dec 2026 09:58, last 18 Dec 2026 09:21 - 23 punches on 9 days" */
function describeUnmatched(enroll, state) {
  const name = state.deviceNames?.[enroll];
  const st = state.enrollStats?.[enroll];
  let s = name ? `${enroll} ${name}` : `${enroll} (no name on device)`;
  if (st) {
    s += ` - first punch ${fmtDeviceTime(st.first)}, last ${fmtDeviceTime(st.last)}`;
    s += ` - ${st.punches} punch${st.punches === 1 ? '' : 'es'} on ${st.days} day${st.days === 1 ? '' : 's'}`;
  }
  return s;
}

function runSync(trigger, { force = false, requestedBy = null } = {}) {
  if (running) {
    log('INFO', `Sync already running; ${trigger} request will get its result.`);
    return running;
  }
  running = doSync(trigger, force, requestedBy).finally(() => {
    running = null;
  });
  return running;
}

async function doSync(trigger, force, requestedBy) {
  const started = new Date();
  const who = requestedBy ? ` requested by ${requestedBy}` : '';
  log('SYNC', `=== ${trigger.toUpperCase()} sync started${who}${force ? ' (FULL RESYNC)' : ''} ===`);
  const summary = { trigger, ok: false, startedAt: started.toISOString(), finishedAt: '', durationMs: 0 };
  syncStartedAtMs = started.getTime();
  syncPhase = 'reading device';

  try {
    const state = await loadState();
    // Marker so a crash or restart mid-sync is noticed and caught up at the next start.
    state.syncInProgress = { trigger, startedAt: started.toISOString() };
    await saveState(state);
    // Normally yesterday + today. After an off day or downtime, read back to the
    // last full read (at most MAX_CATCHUP_DAYS) so nothing in between is skipped.
    let since = force ? fullResyncSince() : localDateDaysAgo(LOOKBACK_DAYS);
    if (!force && state.lastFullReadDay && state.lastFullReadDay < since) {
      const floor = localDateDaysAgo(MAX_CATCHUP_DAYS);
      since = state.lastFullReadDay < floor ? floor : state.lastFullReadDay;
      log('INFO', `Catching up: last full read was ${state.lastFullReadDay}, reading from ${since}.`);
    }
    const today = localDateDaysAgo(0);
    syncPhase = 'checking device';
    const deviceCount = force ? null : await readDeviceLogCount((m) => log('INFO', m));
    const fullReadDue =
      !state.lastFullReadAt ||
      state.lastFullReadDay !== today ||
      Date.now() - Date.parse(state.lastFullReadAt) >= FULL_READ_EVERY_MS;

    if (!force && deviceCount !== null && deviceCount === state.lastLogCount && !fullReadDue) {
      summary.skippedNoChanges = true;
      summary.punchesRead = 0;
      summary.changedDays = 0;
      summary.upserted = 0;
      summary.latestPunchAt = state.lastSummary?.latestPunchAt ?? null;
      log('OK', `No new punches (device still holds ${deviceCount}) - skipped the download.`);
    } else {
      syncPhase = 'reading device';
      log('INFO', `Reading punches from device (since ${since})...`);
      const punches = await readPunchesFromDevice(since, (m) => log('INFO', m));
      if (punches.enrollStats && Object.keys(punches.enrollStats).length) state.enrollStats = punches.enrollStats;
      const records = groupIntoDays(punches);
      summary.punchesRead = punches.length;
      summary.latestPunchAt = punches.length ? punches.map((p) => p.time).sort().at(-1) : null;

      // Forget fingerprints of days that left the lookback window.
      const windowKeys = new Set(records.map((r) => r.key));
      for (const k of Object.keys(state.dayFingerprints)) {
        if (!windowKeys.has(k) && k.split('|')[1] < since) delete state.dayFingerprints[k];
      }
      state.dayTimes ??= {};
      for (const k of Object.keys(state.dayTimes)) {
        if (k.split('|')[1] < since) delete state.dayTimes[k];
      }

      const changed = force ? records : records.filter((r) => state.dayFingerprints[r.key] !== r.fingerprint);
      summary.changedDays = changed.length;
      log('INFO', `${punches.length} punches -> ${records.length} employee-days; ${changed.length} new/changed.`);

      if (changed.length === 0) {
        summary.skippedNoChanges = true;
        summary.upserted = 0;
        log('OK', 'No new punches - nothing sent to HRMS.');
      } else {
        syncPhase = 'reading names';
        await refreshDeviceNames(state, changed, force);
        syncPhase = `uploading ${changed.length} day(s)`;
        const res = await uploadDays(changed, state, records);
        summary.upserted = res.upserted;
        summary.unmatchedEnrollNos = res.unmatchedEnrollNos;
        log('OK', `HRMS saved ${res.upserted} attendance row(s).`);
        if (res.unmatchedEnrollNos.length) {
          log('WARN', `No HRMS employee for ${res.unmatchedEnrollNos.length} device number(s) - add them in HRMS, then Full resync:`);
          for (const e of res.unmatchedEnrollNos) log('WARN', `  ${describeUnmatched(e, state)}`);
        }
      }
      // Refresh the card stack to show everyone who punched today, newest first.
      rebuildTodayCards(records, state);
      // Everything up to this count is now in HRMS; later syncs skip the download until it changes.
      if (deviceCount !== null) state.lastLogCount = deviceCount;
      else delete state.lastLogCount;
      state.lastFullReadAt = new Date().toISOString();
      state.lastFullReadDay = today;
    }
    summary.ok = true;
    // Stamp the finish time before saving, so the summary resent after a restart is complete.
    summary.finishedAt = new Date().toISOString();
    summary.durationMs = Date.now() - started.getTime();
    state.lastSummary = summary;
    delete state.syncInProgress;
    await saveState(state);
  } catch (err) {
    summary.error = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    log('ERROR', `Sync failed: ${summary.error}`);
    if (err?.linkDown) {
      retryOnReconnect = true;
      log('INFO', 'Will retry the upload as soon as HRMS is reachable again.');
    }
    // Remember the failure too, so a restart knows to catch up.
    try {
      const st = await loadState();
      summary.latestPunchAt ??= st.lastSummary?.latestPunchAt ?? null;
      st.lastSummary = { ...summary, finishedAt: new Date().toISOString() };
      delete st.syncInProgress;
      await saveState(st);
    } catch {}
  }

  const finished = new Date();
  summary.finishedAt = finished.toISOString();
  summary.durationMs = finished - started;
  lastSummary = summary;
  log('SYNC', `=== ${trigger.toUpperCase()} sync ${summary.ok ? 'finished' : 'FAILED'} in ${(summary.durationMs / 1000).toFixed(1)}s ===`);
  return summary;
}

/**
 * Keeps state.deviceNames ({ enroll: name } from the device) fresh: re-read
 * once a day, on a Full resync, or (at most hourly) when a punch comes from a
 * number we have no name for. Names of users later removed from the device
 * are kept. Never fails the sync.
 */
async function refreshDeviceNames(state, days, force) {
  const today = localDateDaysAgo(0);
  const cache = state.deviceNames || {};
  const missing = days.some((d) => !cache[d.enroll]);
  const triedRecently = state.deviceNamesTriedAt && Date.now() - Date.parse(state.deviceNamesTriedAt) < 60 * 60 * 1000;
  if (!force && state.deviceNamesDay === today && !(missing && !triedRecently)) return;
  state.deviceNamesTriedAt = new Date().toISOString();
  const names = await readDeviceNames((m) => log('WARN', m));
  if (!names) return;
  state.deviceNames = { ...cache, ...names };
  state.deviceNamesDay = today;
  log('INFO', `Read ${Object.keys(names).length} name(s) from the device.`);
}

/**
 * Sends the changed days to HRMS in batches and waits for each to be
 * confirmed. Every confirmed batch is saved to the state file straight away
 * (matched or not, so unchanged days are not re-sent every 15 min; unmatched
 * ones go again on a full resync). If the link drops, unconfirmed days stay
 * "changed" and are sent at the next sync.
 */
async function uploadDays(days, state, allDays = days) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    throw Object.assign(new Error('Not connected to HRMS - punches kept on the device and sent once reconnected.'), { linkDown: true });
  }
  let upserted = 0;
  const unmatched = new Set();
  for (let i = 0; i < days.length; i += DAYS_PER_BATCH) {
    const chunk = days.slice(i, i + DAYS_PER_BATCH);
    const names = state.deviceNames || {};
    const res = await sendBatch(chunk.map(({ enroll, date, times, verify }) => ({ enroll, date, times, ...(verify ? { verify } : {}), ...(names[enroll] ? { name: names[enroll] } : {}) })));
    upserted += res.upserted;
    for (const e of res.unmatchedEnrollNos) unmatched.add(e);
    if (res.rejected.length) log('WARN', `HRMS rejected ${res.rejected.length} entr(ies): ${res.rejected.slice(0, 3).join('; ')}`);
    logPunches(chunk, res, state, allDays);
    const today0 = localDateDaysAgo(0);
    if (state.todayPeopleDate !== today0) { state.todayPeople = {}; state.todayPeopleDate = today0; }
    state.todayPeople ??= {};
    for (const pp of res.people || []) state.todayPeople[pp.enroll] = { name: pp.name, id: pp.employeeId, dept: pp.department, late: pp.late };
    state.dayTimes ??= {};
    for (const d of chunk) {
      state.dayFingerprints[d.key] = d.fingerprint;
      state.dayTimes[d.key] = d.times;
    }
    await saveState(state);
    log('INFO', `Batch ${i / DAYS_PER_BATCH + 1}: ${chunk.length} day(s) sent, ${res.upserted} saved by HRMS.`);
  }
  return { upserted, unmatchedEnrollNos: [...unmatched].sort((a, b) => Number(a) - Number(b)) };
}

/**
 * One console line per new punch today: who (name from HRMS), IN or OUT, and
 * context - for an IN their last visit and whether they punched out then, for
 * a later punch when they came in and whether they punched out earlier today.
 * HRMS counts the first punch of the day as IN and the last as OUT.
 * Past days (resyncs) are not listed, so a full resync doesn't flood the window.
 */
function logPunches(chunk, res, state, allDays) {
  const today = localDateDaysAgo(0);
  const byEnroll = new Map((res.people || []).map((p) => [p.enroll, p]));
  const unmatched = new Set(res.unmatchedEnrollNos || []);
  const hm = (t) => t.slice(0, 5);
  const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const span = (a, b) => {
    const m = Math.max(0, mins(b) - mins(a));
    return `${Math.floor(m / 60)}h ${pad(m % 60)}m`;
  };
  const dayName = (date) =>
    new Date(`${date}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });

  for (const d of chunk) {
    if (d.date !== today) continue;
    const p = byEnroll.get(d.enroll);
    const who = p
      ? `${p.name || 'Unnamed'} (${p.employeeId || 'enroll ' + d.enroll}${p.department ? ', ' + p.department : ''})`
      : `Enroll ${d.enroll}${state.deviceNames?.[d.enroll] ? ' - ' + state.deviceNames[d.enroll] : ''}${unmatched.has(d.enroll) ? ' (not in HRMS)' : ''}`;
    const before = new Set(state.dayTimes?.[d.key] || []);
    d.times.forEach((t, i) => {
      if (before.has(t)) return;
      const via = verifyLabel(d.verifyByTime?.[t]);
      const how = via ? ` [${via}]` : '';
      if (i === 0) {
        const last = allDays
          .filter((x) => x.enroll === d.enroll && x.date < today)
          .sort((a, b) => b.date.localeCompare(a.date))[0];
        const lastVisit = !last
          ? 'no visit in the last few days'
          : last.times.length > 1
            ? `last visit ${dayName(last.date)}: in ${hm(last.times[0])}, out ${hm(last.times.at(-1))}`
            : `last visit ${dayName(last.date)}: in ${hm(last.times[0])}, NO punch-out`;
        const hr = p?.regularized ? '; day corrected by HR, HR\'s times kept' : '';
        log('PUNCH', `IN  ${hm(t)}${how}  ${who}${p?.late ? '  LATE' : ''} - first punch today; ${lastVisit}${hr}`);
      } else {
        const earlierOut = i >= 2 ? `earlier punch-out ${hm(d.times[i - 1])}` : 'no earlier punch-out today';
        const hr = p?.regularized ? '; day corrected by HR, HR\'s times kept' : '';
        log('PUNCH', `OUT ${hm(t)}${how}  ${who} - punch #${i + 1}; in since ${hm(d.times[0])} (${span(d.times[0], t)}); ${earlierOut}${hr}`);
      }
    });
  }
}

const pendingBatches = new Map(); // batchId -> { resolve, reject, timer }

function sendBatch(days) {
  return new Promise((resolve, reject) => {
    const batchId = crypto.randomUUID();
    const timer = setTimeout(() => {
      pendingBatches.delete(batchId);
      reject(new Error('HRMS did not confirm the upload in time.'));
    }, BATCH_ACK_TIMEOUT_MS);
    pendingBatches.set(batchId, { resolve, reject, timer });
    if (!sendFrame('punch-batch', { batchId, days })) {
      clearTimeout(timer);
      pendingBatches.delete(batchId);
      reject(Object.assign(new Error('Lost the HRMS connection before the upload.'), { linkDown: true }));
    }
  });
}

function onBatchResult(d) {
  const p = typeof d.batchId === 'string' ? pendingBatches.get(d.batchId) : null;
  if (!p) return; // unknown / late answer
  clearTimeout(p.timer);
  pendingBatches.delete(d.batchId);
  if (d.ok !== true) {
    p.reject(new Error(`HRMS refused the upload: ${String(d.error ?? 'unknown error').slice(0, 200)}`));
    return;
  }
  const strings = (v, n) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, n).map((x) => x.slice(0, 120)) : []);
  const text = (v, n) => (typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, n) : '');
  const people = Array.isArray(d.people)
    ? d.people
        .slice(0, 300)
        .filter((x) => x && typeof x.enroll === 'string')
        .map((x) => ({ enroll: text(x.enroll, 20), employeeId: text(x.employeeId, 20), name: text(x.name, 60), department: text(x.department, 40), late: x.late === true, regularized: x.regularized === true }))
    : [];
  p.resolve({
    upserted: Number.isInteger(d.upserted) && d.upserted >= 0 ? d.upserted : 0,
    unmatchedEnrollNos: strings(d.unmatchedEnrollNos, 200),
    rejected: strings(d.rejected, 20),
    people,
  });
}

function failPendingBatches(reason) {
  for (const [id, p] of pendingBatches) {
    clearTimeout(p.timer);
    p.reject(Object.assign(new Error(reason), { linkDown: true }));
    pendingBatches.delete(id);
  }
}

// ---------------------------------------------------------------- clock-aligned schedule
function msUntilNextSlot(now = new Date()) {
  const slotMs = EVERY_MIN * 60_000;
  // Align to local wall clock (the node runs in IST).
  const localMs = now.getTime() - now.getTimezoneOffset() * 60_000;
  const next = Math.floor(localMs / slotMs) * slotMs + slotMs;
  return next - localMs;
}
const fmtMinutes = (mins) => `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
function inActiveHours(d = new Date()) {
  if (!HAS_WINDOW) return true;
  const mins = d.getHours() * 60 + d.getMinutes();
  return ACTIVE_FROM < ACTIVE_UNTIL
    ? mins >= ACTIVE_FROM && mins <= ACTIVE_UNTIL
    : mins >= ACTIVE_FROM || mins <= ACTIVE_UNTIL; // window crosses midnight
}
const isOffDay = (d = new Date()) => OFF_DAYS.has(d.getDay());
const canSyncAt = (d = new Date()) => !isOffDay(d) && inActiveHours(d);
/**
 * First moment after `after` when a scheduled sync may run: the next window
 * start (or midnight when syncing around the clock), skipping off days.
 */
function nextAllowedStart(after) {
  const start = new Date(after);
  if (HAS_WINDOW) {
    start.setHours(Math.floor(ACTIVE_FROM / 60), ACTIVE_FROM % 60, 0, 0);
    if (start <= after) start.setDate(start.getDate() + 1);
  } else {
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() + 1);
  }
  for (let i = 0; i < 7 && isOffDay(start); i++) start.setDate(start.getDate() + 1);
  return start;
}
function dayWord(at, now) {
  if (at.toDateString() === now.toDateString()) return 'today';
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  return at.toDateString() === tomorrow.toDateString() ? 'tomorrow' : DAY_LABELS[at.getDay()];
}

let pausedForNight = false; // true while waiting outside sync hours or on an off day (status line)
let pausedReason = '';

function scheduleNext() {
  const now = new Date();
  let at = new Date(now.getTime() + msUntilNextSlot(now));
  pausedForNight = !canSyncAt(at);
  if (pausedForNight) {
    const offDay = isOffDay(at) ? DAY_LABELS[at.getDay()] : '';
    pausedReason = offDay ? `${offDay}, day off` : 'outside sync hours';
    at = nextAllowedStart(at);
    const why = offDay
      ? `${offDay} is a day off - no scheduled syncs`
      : `Outside sync hours (${fmtMinutes(ACTIVE_FROM)}-${fmtMinutes(ACTIVE_UNTIL)})`;
    log('INFO', `${why} - paused. Next scheduled sync ${dayWord(at, now)} at ${hhmm(at.getTime())}.`);
  } else {
    log('INFO', `Next scheduled sync at ${hhmm(at.getTime())}.`);
  }
  nextSyncAt = at.getTime();
  setTimeout(async () => {
    pausedForNight = false;
    // The PC may have slept past the window; only sync if we're still allowed to.
    if (canSyncAt()) {
      const summary = await runSync('scheduled');
      sendFrame('sync-report', { summary });
    }
    scheduleNext();
  }, Math.max(0, at.getTime() - Date.now()) + 500); // +0.5s so we never fire a hair early
}

// ---------------------------------------------------------------- websocket
let ws = null;
let reconnectDelay = 5000;
let reconnectTimer = null;

// Single entry point for retries, so a refused handshake, an error and a close
// on the same socket can't stack up several parallel reconnects.
function scheduleReconnect(reason) {
  if (reconnectTimer) return;
  log('WARN', `${reason ? reason + ' ' : ''}Reconnecting in ${reconnectDelay / 1000}s...`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, reconnectDelay);
  reconnectDelay = Math.min(reconnectDelay * 2, 60_000);
}

function isPrivateHost(host) {
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  );
}

/**
 * Turns a backend address into the agent WebSocket URL:
 * https://api.x.com -> wss://api.x.com/ws/attendance-agent,
 * http://192.168.0.245:3000 -> ws://192.168.0.245:3000/ws/attendance-agent.
 * A full ws(s):// URL with a path is used as is.
 */
function toAgentWsUrl(raw) {
  const url = new URL(raw);
  if (url.protocol === 'https:') url.protocol = 'wss:';
  else if (url.protocol === 'http:') url.protocol = 'ws:';
  if (url.pathname === '/' || url.pathname === '') url.pathname = AGENT_WS_PATH;
  url.search = '';
  url.hash = '';
  return url;
}

function validateWsConfig() {
  if (!URL_SOURCE) {
    log('WARN', 'Neither HRMS_SERVER_URL nor HRMS_LOCAL_URL is set - not connecting to HRMS.');
    return false;
  }
  let url;
  try {
    url = toAgentWsUrl(SERVER_URL || LOCAL_URL);
  } catch {
    log('ERROR', `${URL_SOURCE} is not a valid URL (example: https://api.example.com or http://192.168.0.245:3000).`);
    return false;
  }
  if (url.protocol !== 'wss:' && url.protocol !== 'ws:') {
    log('ERROR', `${URL_SOURCE} must start with https:// / wss:// (or http:// / ws:// on the office LAN).`);
    return false;
  }
  if (url.protocol === 'ws:' && !isPrivateHost(url.hostname)) {
    log('ERROR', `Refusing unencrypted connection to ${url.hostname}. Use https:// (wss) for anything outside the LAN.`);
    return false;
  }
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(AGENT_ID)) {
    log('ERROR', 'AGENT_ID may only contain letters, digits, ".", "_" and "-" (max 64) - not connecting to HRMS.');
    return false;
  }
  if (!AGENT_KEY || AGENT_KEY.length < 32) {
    log('ERROR', 'ATTENDANCE_AGENT_KEY missing or shorter than 32 chars - not connecting to HRMS.');
    return false;
  }
  WS_URL = url.toString();
  log('INFO', `Using ${URL_SOURCE === 'HRMS_SERVER_URL' ? 'the deployed server' : 'the LOCAL dev server'} (${URL_SOURCE}).`);
  return true;
}

function sendFrame(event, data) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify({ event, data }));
  return true;
}

function connect() {
  const url = new URL(WS_URL);
  log('INFO', `Connecting to HRMS at ${url.protocol}//${url.host}${url.pathname} ...`);
  const sock = new WebSocket(WS_URL, {
    headers: { 'x-agent-key': AGENT_KEY, 'x-agent-id': AGENT_ID },
    maxPayload: MAX_FRAME,
    perMessageDeflate: false,
    handshakeTimeout: 15_000,
  });
  ws = sock;

  sock.on('open', () => {
    reconnectDelay = 5000;
    log('OK', 'Connected to HRMS - dashboard sync button is live.');
    sendFrame('hello', { agentId: AGENT_ID, hostname: os.hostname(), version: VERSION, scheduleMinutes: EVERY_MIN });
    if (lastSummary) sendFrame('sync-report', { summary: lastSummary });
    if (retryOnReconnect && canSyncAt()) { // outside sync hours or on a day off, the next scheduled sync picks it up
      retryOnReconnect = false;
      // Short pause so a flapping link settles before we read the device again.
      setTimeout(() => {
        if (ws === sock && sock.readyState === WebSocket.OPEN) {
          runSync('retry').then((s) => sendFrame('sync-report', { summary: s }));
        } else {
          retryOnReconnect = true;
        }
      }, 5000);
    }
  });

  sock.on('message', async (raw) => {
    let frame;
    try {
      frame = JSON.parse(raw.toString('utf8'));
    } catch { 
      log('WARN', 'Ignored non-JSON message from server.');
      return;
    }
    // Allowlist: the server may only ask for a sync or confirm an upload.
    if (frame?.event === 'punch-batch-result') {
      onBatchResult(frame.data || {});
      return;
    }
    if (frame?.event !== 'sync') {
      log('WARN', `Ignored unknown command "${String(frame?.event).slice(0, 40)}" from server.`);
      return;
    }
    const d = frame.data || {};
    const requestId = typeof d.requestId === 'string' && d.requestId.length <= 64 ? d.requestId : null;
    if (!requestId) {
      log('WARN', 'Ignored sync command without a valid requestId.');
      return;
    }
    const requestedBy = typeof d.requestedBy === 'string' ? d.requestedBy.slice(0, 120) : 'dashboard';
    const force = d.force === true;

    let summary;
    if (!running && Date.now() - lastManualAt < MANUAL_MIN_GAP_MS && lastSummary) {
      log('INFO', `Dashboard sync from ${requestedBy} within ${MANUAL_MIN_GAP_MS / 1000}s of the last one - returning that result.`);
      summary = lastSummary;
    } else {
      lastManualAt = Date.now();
      log('INFO', `Dashboard requested sync (${requestedBy}).`);
      summary = await runSync('manual', { force, requestedBy });
    }
    sendFrame('sync-result', { requestId, summary });
  });

  // A rejected handshake (401 wrong key, 403, 404 wrong URL...). ws emits no
  // 'close' when this handler exists, so drop the socket and retry ourselves.
  sock.on('unexpected-response', (req, res) => {
    const hint = res.statusCode === 401 ? ' Check ATTENDANCE_AGENT_KEY matches the server (restart the server after changing it).' : '';
    log('ERROR', `HRMS refused the connection (HTTP ${res.statusCode}).${hint}`);
    res.resume();
    req.destroy();
    if (ws === sock) ws = null;
    failPendingBatches('HRMS refused the connection during the upload.');
    scheduleReconnect('');
  });
  sock.on('error', (err) => log('WARN', `WebSocket error: ${err.message}`));
  sock.on('close', (code) => {
    if (ws !== sock) return; // stale socket (already replaced / refused)
    ws = null;
    failPendingBatches('Lost the HRMS connection during the upload.');
    scheduleReconnect(`Disconnected from HRMS (code ${code}).`);
  });
}

// ---------------------------------------------------------------- keyboard
function setupKeys() {
  if (!process.stdin.isTTY) return;
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on('data', (buf) => {
    const raw = buf.toString();
    if (panelOn && handleScrollInput(raw)) return;
    const k = raw.toLowerCase();
    if (k === 's') runSync('manual', { requestedBy: 'console' }).then((s) => sendFrame('sync-report', { summary: s }));
    else if (k === 'f') runSync('manual', { force: true, requestedBy: 'console' }).then((s) => sendFrame('sync-report', { summary: s }));
    else if (k === 'q' || k === '\u0003') {
      log('INFO', 'Quit requested from console.');
      process.exit(0);
    }
  });
}

// ---------------------------------------------------------------- main
acquireInstanceLock();
initPanel();
pruneOldLogs();
log('INFO', `Attendance agent v${VERSION} on ${os.hostname()} | every ${EVERY_MIN} min on the clock | checks ${LOOKBACK_DAYS ? 'yesterday + today' : 'today'} | full resync from ${fullResyncSince()}`);
log('INFO', 'Keys: [S] sync now   [F] full resync   [Q] quit   [ ] scroll punch cards');
if (BAD_HOURS.length) log('ERROR', `Ignoring invalid ${BAD_HOURS.join(', ')} - use HH:MM (24 h), e.g. 08:00. Syncing around the clock.`);
log('INFO', HAS_WINDOW
  ? `Sync hours ${fmtMinutes(ACTIVE_FROM)}-${fmtMinutes(ACTIVE_UNTIL)}; paused outside them (dashboard and [S]/[F] still work).`
  : 'Sync hours: around the clock (set SYNC_ACTIVE_FROM / SYNC_ACTIVE_UNTIL to pause at night).');
if (BAD_OFF_DAYS.length) log('ERROR', `Ignoring unknown SYNC_OFF_DAYS value(s) ${BAD_OFF_DAYS.join(', ')} - use SUN, MON, TUE, WED, THU, FRI or SAT.`);
log('INFO', OFF_DAYS.size
  ? `Days off (no scheduled syncs): ${[...OFF_DAYS].sort().map((i) => DAY_LABELS[i]).join(', ')}; dashboard and [S]/[F] still work.`
  : 'Days off: none (syncs every day).');
// ---------------------------------------------------------------- resume after a crash or restart
{
  let prev = '';
  try {
    prev = fs.readFileSync(HEARTBEAT_FILE, 'utf8').trim();
  } catch {}
  const [prevPid, prevAt] = prev.split(' ');
  if (prevPid && prevAt && Number(prevPid) !== process.pid) {
    log('INFO', `Previous run (PID ${prevPid}) was last alive at ${stamp(new Date(prevAt))}.`);
  }
  const saved = await loadState();
  lastSummary = saved.lastSummary;
  // Show today's punch cards straight away, before the first sync.
  if (PUNCH_CARDS && saved.recentDate === localDateDaysAgo(0) && Array.isArray(saved.recentCards)) {
    for (const c of saved.recentCards) recentPunches.push(c);
  }
  const at = (iso) => (iso ? hhmm(Date.parse(iso)) : '?');
  let why = null;
  if (saved.syncInProgress) {
    why = `the ${saved.syncInProgress.trigger} sync started at ${at(saved.syncInProgress.startedAt)} was cut off (crash or restart)`;
  } else if (saved.lastSummary && !saved.lastSummary.ok) {
    why = `the last sync (${at(saved.lastSummary.finishedAt)}) failed`;
  } else if (!saved.lastSummary?.finishedAt || Date.now() - Date.parse(saved.lastSummary.finishedAt) > EVERY_MIN * 60_000) {
    why = saved.lastSummary?.finishedAt ? `the last sync was at ${at(saved.lastSummary.finishedAt)}, a scheduled one was missed` : 'no sync has run yet';
  }
  if (why) {
    retryOnReconnect = true; // runs once HRMS is connected (inside sync hours; otherwise the morning sync covers it)
    log('INFO', `Resuming: ${why}. Catching up as soon as HRMS is connected.`);
  } else {
    log('INFO', `Last sync ${at(saved.lastSummary.finishedAt)} OK - carrying on with the schedule.`);
  }
}
if (validateWsConfig()) connect();
scheduleNext();
setupKeys();
setInterval(pruneOldLogs, 86_400_000).unref();
const beat = () => { try { fs.writeFileSync(HEARTBEAT_FILE, `${process.pid} ${new Date().toISOString()}`); } catch {} };
beat();
setInterval(beat, 30_000).unref();
