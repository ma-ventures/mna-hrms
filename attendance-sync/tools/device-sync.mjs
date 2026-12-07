// Read-only device check (debug tool). Reads the lookback window from the
// biometric device and prints what the agent would upload. It does not send
// anything: uploads go only through the agent (agent.mjs), which holds the
// authenticated HRMS connection. Use [F] in the agent window for a full resync.
//
// Run from the attendance-sync folder:
//   node --env-file=.env tools/device-sync.mjs          # yesterday + today
//   node --env-file=.env tools/device-sync.mjs --full   # same window as Full resync
import { fullResyncSince, groupIntoDays, localDateDaysAgo, LOOKBACK_DAYS, readPunchesFromDevice } from '../src/sync-core.mjs';

const log = (...args) => console.log(`[${new Date().toISOString()}]`, ...args);

try {
  const since = process.argv.includes('--full') ? fullResyncSince() : localDateDaysAgo(LOOKBACK_DAYS);
  log(`Reading punches from device since ${since}...`);
  const punches = await readPunchesFromDevice(since, log);
  const days = groupIntoDays(punches);
  log(`${punches.length} punches -> ${days.length} employee-days.`);
  for (const d of days.slice(-10)) log('sample', JSON.stringify({ enroll: d.enroll, date: d.date, times: d.times }));
} catch (err) {
  log('Device read failed:', err instanceof Error ? err.message : err);
  process.exit(1);
}
