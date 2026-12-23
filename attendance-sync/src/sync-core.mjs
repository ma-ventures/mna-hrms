// Device access shared by agent.mjs (long-running) and tools/device-sync.mjs
// (read-only check). Nothing here talks to the database: punches are uploaded
// to the HRMS API by the agent, and the server writes them.
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
/** Lets usage-monitor.mjs see the device reader's PID while it runs. */
export const deviceReaderHooks = { onSpawn: null, onExit: null };
function runReader(args, opts) {
  const p = execFileAsync(PS32, args, opts);
  try {
    deviceReaderHooks.onSpawn?.(p.child?.pid);
  } catch {}
  return p.finally(() => {
    try {
      deviceReaderHooks.onExit?.();
    } catch {}
  });
}
/** src/ (code) and the attendance-sync root (.env, state, locks, logs). */
export const DIR = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(DIR, '..');

/**
 * Regular syncs (every 15 min, dashboard button, [S]) only look at yesterday
 * and today: older punches don't change, and yesterday covers late-night
 * punches and a node that was off overnight. 1 = since yesterday.
 */
export const LOOKBACK_DAYS = Math.max(0, Number(process.env.DEVICE_LOOKBACK_DAYS ?? 1));

/** Full resync re-sends everything from the 1st of the previous month (e.g. all of November + December). */
export function fullResyncSince(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`;
}
const PS32 = 'C:\\Windows\\SysWOW64\\WindowsPowerShell\\v1.0\\powershell.exe';
const DEVICE_LOCK = path.join(ROOT, '.device.lock');

const pad = (n) => String(n).padStart(2, '0');

/** Local (IST) calendar date `days` ago, as yyyy-MM-dd. */
export function localDateDaysAgo(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Only one process may talk to the device at a time (the FK SDK refuses a
 * second connection). The lock is a file holding the owner's PID; a lock
 * older than 5 minutes or whose process is gone is taken over.
 */
async function withDeviceLock(fn) {
  const deadline = Date.now() + 120_000;
  for (;;) {
    try {
      const fh = await fs.open(DEVICE_LOCK, 'wx');
      await fh.writeFile(String(process.pid));
      await fh.close();
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      let stale = false;
      try {
        const [stat, pid] = await Promise.all([fs.stat(DEVICE_LOCK), fs.readFile(DEVICE_LOCK, 'utf8')]);
        stale = Date.now() - stat.mtimeMs > 5 * 60_000 || !isAlive(Number(pid));
      } catch {
        stale = true;
      }
      if (stale) {
        await fs.rm(DEVICE_LOCK, { force: true });
        continue;
      }
      if (Date.now() > deadline) throw new Error('Device is busy (another sync holds the lock).');
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  try {
    return await fn();
  } finally {
    await fs.rm(DEVICE_LOCK, { force: true });
  }
}

function isAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

/** read-device.ps1 exit codes worth retrying: connect failed (busy/offline), download broke off (ret=-4 etc.). */
const EXIT_CONNECT_FAILED = 3;
const EXIT_LOAD_FAILED = 4;
const RETRYABLE = new Set([EXIT_CONNECT_FAILED, EXIT_LOAD_FAILED]);
const BUSY_RETRIES = Number(process.env.DEVICE_BUSY_RETRIES || 3);
const BUSY_RETRY_DELAY_MS = Number(process.env.DEVICE_BUSY_RETRY_SECONDS || 20) * 1000;

/**
 * Reads punches on/after `since` (yyyy-MM-dd) straight from the biometric device.
 *
 * The device serves one TCP session on port 5005 at a time, so we hold it as
 * briefly as possible: read-device.ps1 connects, downloads, and disconnects in
 * a `finally`, and its process exits after every read (the OS closes the
 * socket even if it crashes). Between syncs nothing is connected, leaving the
 * device free for CP TAMs. If CP TAMs (or anyone) has the session when we try,
 * we back off and retry instead of fighting for it.
 */
export async function readPunchesFromDevice(since, log = () => {}) {
  return withDeviceLock(async () => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await readOnce(since, log);
      } catch (err) {
        if (!RETRYABLE.has(err?.code) || attempt > BUSY_RETRIES) throw err;
        const why =
          err.code === EXIT_LOAD_FAILED
            ? 'Download from the device broke off (network hiccup)'
            : 'Device busy or unreachable (another program such as CP TAMs may be using it)';
        log(`${why}. Retry ${attempt}/${BUSY_RETRIES} in ${BUSY_RETRY_DELAY_MS / 1000}s...`);
        await new Promise((r) => setTimeout(r, BUSY_RETRY_DELAY_MS));
      }
    }
  });
}

/**
 * How many punches the device stores (under a second, no download). Returns
 * null if the device can't say, so the caller falls back to a full read.
 */
export async function readDeviceLogCount(log = () => {}) {
  try {
    return await withDeviceLock(async () => {
      for (let attempt = 1; ; attempt++) {
        try {
          const { stdout } = await runReader(
            ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(DIR, 'read-device.ps1'), '-CountOnly'],
            { timeout: 30_000, windowsHide: true },
          );
          const m = /COUNT,(\d+)/.exec(stdout);
          return m ? Number(m[1]) : null;
        } catch (err) {
          if (err?.code !== EXIT_CONNECT_FAILED || attempt > BUSY_RETRIES) throw err;
          await new Promise((r) => setTimeout(r, BUSY_RETRY_DELAY_MS));
        }
      }
    });
  } catch (err) {
    log(`Could not read the device's punch count (${String(err?.message || err).split('\n')[0]}); doing a full read.`);
    return null;
  }
}

/**
 * Names stored on the device, as { enroll: name } (read-names.ps1, ~3 s for
 * ~70 users). Only used to label punches; failures return null so a sync
 * never fails because of names.
 */
export async function readDeviceNames(log = () => {}) {
  try {
    return await withDeviceLock(async () => {
      for (let attempt = 1; ; attempt++) {
        try {
          const { stdout } = await runReader(
            ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(DIR, 'read-names.ps1')],
            { maxBuffer: 4 * 1024 * 1024, timeout: 60_000, windowsHide: true },
          );
          const names = {};
          for (const line of stdout.split(/\r?\n/)) {
            const tab = line.indexOf('\t');
            if (tab <= 0) continue;
            const enroll = line.slice(0, tab).trim();
            const name = line.slice(tab + 1).trim();
            if (/^\d{1,9}$/.test(enroll) && name) names[enroll] = name.slice(0, 60);
          }
          return names;
        } catch (err) {
          if (err?.code !== EXIT_CONNECT_FAILED || attempt > BUSY_RETRIES) throw err;
          await new Promise((r) => setTimeout(r, BUSY_RETRY_DELAY_MS));
        }
      }
    });
  } catch (err) {
    log(`Could not read names from the device (${String(err?.message || err).split('\n')[0]}); sending punches without names.`);
    return null;
  }
}

async function readOnce(since, log) {
  const { stdout, stderr } = await runReader(
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(DIR, 'read-device.ps1'), '-Since', since],
    { maxBuffer: 64 * 1024 * 1024, timeout: 180_000, windowsHide: true },
  );
  if (stderr.trim()) log(stderr.trim());
  const punches = [];
  /** Whole-history summary per enroll number, from the STAT lines: { first, last, punches, days }. */
  const enrollStats = {};
  for (const line of stdout.split(/\r?\n/)) {
    const parts = line.trim().split(',');
    if (parts[0] === 'STAT') {
      const [, enroll, first, last, n, days] = parts;
      if (enroll) enrollStats[enroll] = { first, last, punches: Number(n) || 0, days: Number(days) || 0 };
      continue;
    }
    const [enroll, time, verify] = parts;
    if (enroll && time) {
      const p = { enroll: enroll.trim(), time: time.trim() }; // local IST, no offset
      if (verify) p.verify = Number(verify);
      punches.push(p);
    }
  }
  // Kept off the array's items so every existing `punches` user is unaffected.
  punches.enrollStats = enrollStats;
  return punches;
}

/**
 * Groups punches into one entry per enroll number per day:
 * `{ key, enroll, date, times: ['HH:mm:ss', ...] }`. The node does no
 * attendance maths any more; the HRMS server turns these into rows.
 * `fingerprint` changes whenever that day's punches change.
 */
/**
 * Verify-mode codes from FK_GetGeneralLogData (docs/manuals/FKAttend-SDK-Users-Manual-v2.5x.pdf,
 * 2.3.7). 20 = face is not in that 2009 manual; it is what this CP Plus face terminal records
 * (checked 2026-12-18: only 1 and 20 occur).
 */
export const VERIFY_MODES = {
  1: 'Fingerprint', 2: 'Password', 3: 'Card', 4: 'Fingerprint+Password', 5: 'Fingerprint+Card',
  6: 'Password+Fingerprint', 7: 'Card+Fingerprint', 20: 'Face',
};
export function verifyLabel(code) {
  if (code === undefined || code === null) return '';
  return VERIFY_MODES[code] || `verify ${code}`;
}

export function groupIntoDays(punches) {
  const groups = new Map();
  for (const p of punches) {
    const date = p.time.slice(0, 10);
    const key = `${p.enroll}|${date}`;
    const g = groups.get(key) || { key, enroll: p.enroll, date, times: [], verifyByTime: {} };
    const t = p.time.slice(11, 19);
    g.times.push(t);
    // How each punch was verified (face/fingerprint...).
    if (p.verify !== undefined) g.verifyByTime[t] = p.verify;
    groups.set(key, g);
  }
  const days = [...groups.values()];
  for (const d of days) {
    d.times.sort();
    // Verify code per time (same order), sent to HRMS so it can show face/fingerprint.
    const codes = d.times.map((t) => d.verifyByTime[t]);
    if (codes.every((c) => c !== undefined)) d.verify = codes;
    // Includes the codes, so days uploaded before HRMS stored methods are sent once more.
    const basis = d.verify ? `${d.times.join(',')}|v:${d.verify.join(',')}` : d.times.join(',');
    d.fingerprint = crypto.createHash('sha1').update(basis).digest('hex').slice(0, 16);
  }
  return days;
}
