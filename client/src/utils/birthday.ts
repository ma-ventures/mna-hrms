/** Leap year check for a calendar year. */
const isLeap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/** yyyy-MM-dd plus `days`, as yyyy-MM-dd. */
function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** True when someone born on `dob` has a birthday on `day` (both yyyy-MM-dd…). 29 Feb is kept on 28 Feb in other years. */
export function isBirthdayOn(dob: string | null | undefined, day: string): boolean {
  if (!dob) return false;
  const born = dob.slice(5, 10);
  const md = day.slice(5, 10);
  return born === md || (born === '02-29' && !isLeap(Number(day.slice(0, 4))) && md === '02-28');
}

/** 'today' or 'tomorrow' when the birthday is that close, else null. `today` is yyyy-MM-dd (India time). */
export function birthdaySoon(dob: string | null | undefined, today: string): 'today' | 'tomorrow' | null {
  if (isBirthdayOn(dob, today)) return 'today';
  if (isBirthdayOn(dob, addDays(today, 1))) return 'tomorrow';
  return null;
}

/**
 * A work anniversary today or tomorrow: when, and the years it completes (a year or more).
 * `joined` is the joining day as yyyy-MM-dd (India time); `today` likewise.
 */
export function anniversarySoon(joined: string | null | undefined, today: string): { when: 'today' | 'tomorrow'; years: number } | null {
  if (!joined) return null;
  for (const [when, day] of [['today', today], ['tomorrow', addDays(today, 1)]] as const) {
    const years = Number(day.slice(0, 4)) - Number(joined.slice(0, 4));
    if (years >= 1 && isBirthdayOn(joined, day)) return { when, years };
  }
  return null;
}
