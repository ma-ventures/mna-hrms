import type { LiveRow } from './live.api';

/** Any punch this day, from the app or the machine. */
export const hasPunched = (r: LiveRow) => !!(r.firstIn || r.lastOut || r.openSession);

/** Left the company but still punching on this day. */
export const exitedButPunching = (r: LiveRow) => !!r.afterExit && !!(r.firstIn || r.lastOut || r.openSession);

/** The Live board's "Needs a look" tab. */
export const hasIssue = (r: LiveRow) =>
  exitedButPunching(r) || r.flags.open > 0 || r.outsideFence || r.autoClosed || r.breaksOverCap > 0;
