// CPU / RAM tracker for everything attendance runs on the node, shown in a
// box at the bottom of the agent window (see agent.mjs) and saved once a
// minute to logs/usage-YYYY-MM-DD.csv.
//
// Tracked: the agent itself, the HRMS API, the device reader (read-device.ps1,
// only while a sync runs) and this monitor's own sampler. Samples come from
// src/usage-sample.ps1, one long-running PowerShell (Windows only), so the cost
// is one process, not one per sample. AGENT_USAGE_PANEL=off disables it.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DIR, ROOT, deviceReaderHooks } from './sync-core.mjs';

const ROLES = [
  { key: 'agent', label: 'Attendance agent' },
  { key: 'api', label: 'HRMS API' },
  { key: 'reader', label: 'Device reader' },
  { key: 'monitor', label: 'Usage monitor' },
];
const CORES = os.cpus().length || 1;
const BUCKET_MS = 30_000; // one graph column = 30 s (the peak inside it)
const HISTORY = 120; // columns kept = 60 min
const WATCH_FILE = path.join(ROOT, '.usage-watch');
// Peaks and graph history, saved every minute so a restart carries on (same day only).
const STATE_FILE = path.join(ROOT, '.usage-state.json');
const LOG_DIR = path.join(ROOT, 'logs');
// Shades that the Windows console font (Consolas) has; the ▁▂▃ blocks show as boxes there.
const SPARK = ['·', '░', '▒', '▓', '█'];

const pad = (n) => String(n).padStart(2, '0');
const hhmm = (ms) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const mb = (bytes) => `${Math.round(bytes / 1048576)} MB`;
const pct = (p) => `${p < 10 ? p.toFixed(1) : Math.round(p)}%`;

export function createUsageMonitor({ apiPort = 3000, onWarn = () => {} } = {}) {
  let startedAt = Date.now();
  const stats = Object.fromEntries(
    ROLES.map((r) => [r.key, { cpu: null, ram: null, peakCpu: 0, peakCpuAt: 0, peakRam: 0, peakRamAt: 0, lastSeen: 0 }]),
  );
  const cpuHist = []; // total attendance CPU % (of the whole PC), one value per bucket
  const ramHist = []; // total attendance RAM bytes
  let bucket = { start: 0, cpu: 0, ram: 0 };
  let total = { cpu: 0, ram: 0 };
  let peakTotal = { cpu: 0, cpuAt: 0, ram: 0, ramAt: 0 };
  let pc = { cpu: null, usedRam: os.totalmem() - os.freemem(), totalRam: os.totalmem() };
  let lastCpuTimes = cpuTimes();
  let minute = { key: '', cpuMax: 0, ramMax: 0, n: 0, cpuSum: 0 };
  let child = null;
  let stopped = false;
  let restarts = 0;

  // Device reader PIDs are handed to the sampler through a tiny file.
  const writeWatch = (pid) => {
    try {
      fs.writeFileSync(WATCH_FILE, pid ? `reader=${pid}\n` : '');
    } catch {}
  };
  writeWatch(0);
  deviceReaderHooks.onSpawn = (pid) => writeWatch(pid);
  deviceReaderHooks.onExit = () => writeWatch(0);

  function restore() {
    try {
      const saved = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      if (new Date(saved.startedAt).toDateString() !== new Date().toDateString()) return; // peaks are per day
      startedAt = saved.startedAt;
      peakTotal = saved.peakTotal;
      for (const r of ROLES) {
        const p = saved.peaks?.[r.key];
        if (p) Object.assign(stats[r.key], p);
      }
      // Graph: the saved columns, then empty ones for the time the agent was down.
      const missed = Math.min(HISTORY, Math.max(0, Math.floor((Date.now() - saved.histEnd) / BUCKET_MS)));
      cpuHist.push(...saved.cpuHist, ...Array(missed).fill(0));
      ramHist.push(...saved.ramHist, ...Array(missed).fill(0));
      cpuHist.splice(0, Math.max(0, cpuHist.length - HISTORY));
      ramHist.splice(0, Math.max(0, ramHist.length - HISTORY));
    } catch {}
  }
  function save() {
    const peaks = Object.fromEntries(
      ROLES.map((r) => {
        const { peakCpu, peakCpuAt, peakRam, peakRamAt } = stats[r.key];
        return [r.key, { peakCpu, peakCpuAt, peakRam, peakRamAt }];
      }),
    );
    const state = { startedAt, peakTotal, peaks, cpuHist, ramHist, histEnd: bucket.start || Date.now() };
    try {
      fs.writeFileSync(`${STATE_FILE}.tmp`, JSON.stringify(state));
      fs.renameSync(`${STATE_FILE}.tmp`, STATE_FILE);
    } catch {}
  }
  restore();

  function resetPeaks(now) {
    startedAt = now;
    for (const s of Object.values(stats)) Object.assign(s, { peakCpu: 0, peakCpuAt: 0, peakRam: 0, peakRamAt: 0 });
    peakTotal = { cpu: 0, cpuAt: 0, ram: 0, ramAt: 0 };
  }

  function cpuTimes() {
    let idle = 0;
    let all = 0;
    for (const c of os.cpus()) {
      for (const [k, v] of Object.entries(c.times)) {
        all += v;
        if (k === 'idle') idle += v;
      }
    }
    return { idle, all };
  }

  function onSample(line) {
    if (!line.startsWith('S|')) return;
    const now = Date.now();
    if (new Date(now).getDate() !== new Date(startedAt).getDate()) resetPeaks(now); // peaks are per day
    const seen = new Set();
    let cpuSum = 0;
    let ramSum = 0;
    for (const part of line.slice(2).split(';')) {
      const [role, , cpuRaw, wsRaw] = part.split(',');
      const s = stats[role];
      if (!s) continue;
      const cpu = Math.max(0, Number(cpuRaw) / CORES); // % of the whole PC, like Task Manager
      const ram = Number(wsRaw);
      if (!Number.isFinite(cpu) || !Number.isFinite(ram)) continue;
      // A role can have two processes for a moment (e.g. the reader restarting); add them up.
      s.cpu = seen.has(role) ? s.cpu + cpu : cpu;
      s.ram = seen.has(role) ? s.ram + ram : ram;
      seen.add(role);
      s.lastSeen = now;
      if (s.cpu > s.peakCpu) Object.assign(s, { peakCpu: s.cpu, peakCpuAt: now });
      if (s.ram > s.peakRam) Object.assign(s, { peakRam: s.ram, peakRamAt: now });
      cpuSum += cpu;
      ramSum += ram;
    }
    for (const r of ROLES) if (!seen.has(r.key)) Object.assign(stats[r.key], { cpu: null, ram: null });
    total = { cpu: cpuSum, ram: ramSum };
    if (cpuSum > peakTotal.cpu) Object.assign(peakTotal, { cpu: cpuSum, cpuAt: now });
    if (ramSum > peakTotal.ram) Object.assign(peakTotal, { ram: ramSum, ramAt: now });

    const t = cpuTimes();
    const dAll = t.all - lastCpuTimes.all;
    if (dAll > 0) pc.cpu = 100 * (1 - (t.idle - lastCpuTimes.idle) / dAll);
    lastCpuTimes = t;
    pc.usedRam = os.totalmem() - os.freemem();

    const b = Math.floor(now / BUCKET_MS) * BUCKET_MS;
    if (b !== bucket.start) {
      if (bucket.start) {
        cpuHist.push(bucket.cpu);
        ramHist.push(bucket.ram);
        if (cpuHist.length > HISTORY) cpuHist.shift();
        if (ramHist.length > HISTORY) ramHist.shift();
      }
      bucket = { start: b, cpu: 0, ram: 0 };
    }
    bucket.cpu = Math.max(bucket.cpu, cpuSum);
    bucket.ram = Math.max(bucket.ram, ramSum);
    recordMinute(now, cpuSum, ramSum);
  }

  // logs/usage-YYYY-MM-DD.csv: one row per minute (average and peak), for later graphs.
  function recordMinute(now, cpu, ram) {
    const d = new Date(now);
    const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    if (minute.key && key !== minute.key && minute.n) {
      const file = path.join(LOG_DIR, `usage-${minute.key.slice(0, 10)}.csv`);
      const row = [
        minute.key,
        (minute.cpuSum / minute.n).toFixed(2),
        minute.cpuMax.toFixed(2),
        Math.round(minute.ramMax / 1048576),
        ...ROLES.map((r) => (stats[r.key].ram == null ? '' : Math.round(stats[r.key].ram / 1048576))),
        pc.cpu == null ? '' : pc.cpu.toFixed(1),
        Math.round(pc.usedRam / 1048576),
      ].join(',');
      try {
        if (!fs.existsSync(file)) {
          fs.writeFileSync(file, `time,cpu_avg_pct,cpu_peak_pct,ram_peak_mb,${ROLES.map((r) => `${r.key}_mb`).join(',')},pc_cpu_pct,pc_ram_mb\n`);
        }
        fs.appendFileSync(file, row + '\n');
      } catch {}
    }
    if (key !== minute.key) {
      if (minute.key) save();
      minute = { key, cpuMax: 0, ramMax: 0, n: 0, cpuSum: 0 };
    }
    minute.n++;
    minute.cpuSum += cpu;
    minute.cpuMax = Math.max(minute.cpuMax, cpu);
    minute.ramMax = Math.max(minute.ramMax, ram);
  }

  function start() {
    if (process.platform !== 'win32' || stopped) return;
    child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(DIR, 'usage-sample.ps1'),
        '-AgentPid', String(process.pid), '-WatchFile', WATCH_FILE, '-ApiPort', String(apiPort)],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        onSample(buf.slice(0, i).trim());
        buf = buf.slice(i + 1);
      }
      if (buf.length > 65536) buf = '';
    });
    child.on('exit', () => {
      child = null;
      if (stopped) return;
      if (++restarts <= 5) setTimeout(start, 10_000).unref();
      else onWarn('Usage monitor stopped after repeated failures; the usage box will show no data.');
    });
  }

  function stop() {
    if (!stopped) save();
    stopped = true;
    try {
      child?.kill();
    } catch {}
  }
  process.on('exit', stop);

  function spark(values, max, width) {
    const v = values.slice(-width);
    const top = Math.max(max, 1e-9);
    const s = v.map((x) => SPARK[Math.min(SPARK.length - 1, Math.floor((x / top) * (SPARK.length - 1) + 0.5))]).join('');
    return ' '.repeat(Math.max(0, width - v.length)) + s; // blank = no data yet
  }

  /** Lines of the box body (without the frame), each at most `width` visible characters. */
  function lines(width) {
    const C = '\x1b[36m';
    const D = '\x1b[90m';
    const B = '\x1b[1m';
    const R = '\x1b[0m';
    const out = [];
    const col = (s, n) => (s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length));
    out.push(`${D}${col('Task', 18)}${col('CPU now', 9)}${col('CPU peak', 15)}${col('RAM now', 9)}RAM peak${R}`);
    for (const r of ROLES) {
      const s = stats[r.key];
      const idle = s.cpu == null;
      const peakC = s.peakCpuAt ? `${pct(s.peakCpu)} ${hhmm(s.peakCpuAt)}` : '-';
      const peakR = s.peakRamAt ? `${mb(s.peakRam)} ${hhmm(s.peakRamAt)}` : '-';
      const nowC = idle ? (r.key === 'reader' ? 'idle' : 'off') : pct(s.cpu);
      const nowR = idle ? '-' : mb(s.ram);
      const hot = !idle && s.cpu >= 25 ? '\x1b[33m' : '';
      out.push(`${col(r.label, 18)}${hot}${col(nowC, 9)}${R}${col(peakC, 15)}${col(nowR, 9)}${peakR}`);
    }
    const label = 'CPU ';
    const tail = `  now ${pct(total.cpu)} peak ${pct(peakTotal.cpu)}${peakTotal.cpuAt ? ' ' + hhmm(peakTotal.cpuAt) : ''}`;
    const gw = Math.max(10, Math.min(HISTORY, width - label.length - tail.length - 9));
    const cpuMax = Math.max(5, ...cpuHist, bucket.cpu); // scale: at least 0-5 %
    out.push(`${B}${label}${R}${C}${spark([...cpuHist, bucket.cpu], cpuMax, gw)}${R}${D} 0-${Math.round(cpuMax)}%${R}${tail}`);
    const ramMax = Math.max(...ramHist, bucket.ram, 1);
    const tailR = `  now ${mb(total.ram)} peak ${mb(peakTotal.ram)}${peakTotal.ramAt ? ' ' + hhmm(peakTotal.ramAt) : ''}`;
    out.push(`${B}RAM ${R}\x1b[35m${spark([...ramHist, bucket.ram], ramMax, gw)}${R}${D} last ${Math.round(gw / 2)} min${R}${tailR}`);
    const pcLine = `Whole PC: CPU ${pc.cpu == null ? '-' : pct(pc.cpu)}  RAM ${(pc.usedRam / 1073741824).toFixed(1)}/${(pc.totalRam / 1073741824).toFixed(1)} GB  |  graph: 1 bar = 30 s  |  peaks since ${hhmm(startedAt)}  |  saved to logs\\usage-*.csv`;
    out.push(`${D}${pcLine}${R}`);
    return out;
  }

  return { start, stop, lines, rows: ROLES.length + 4 };
}
