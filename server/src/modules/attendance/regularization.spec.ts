import { describe, expect, it } from 'vitest';
import { combineApproved, FULL_DAY_CREDIT_HOURS, mergeTimes, regularizedRemark } from './regularization.js';

const t = (hm: string) => new Date(`2026-12-08T${hm}:00+05:30`);
const recorded = (inT: string | null, outT: string | null, isLate = false) => ({
  firstPunchIn: inT ? t(inT) : null,
  lastPunchOut: outT ? t(outT) : null,
  isLate,
});

describe('regularization merge rules', () => {
  it('keeps HR\'s in time and takes the out time from the device', () => {
    const m = mergeTimes({ requestedIn: t('09:30'), requestedOut: null, reason: 'x' }, recorded('10:05', '18:30', true));
    expect(m.firstPunchIn).toEqual(t('09:30'));
    expect(m.lastPunchOut).toEqual(t('18:30'));
    expect(m.totalWorkHours).toBe(9);
    expect(m.isLate).toBe(false);
    expect(m.fullDayCredit).toBe(false);
  });

  it('correcting only the out time keeps the late flag and the recorded in time', () => {
    const m = mergeTimes({ requestedIn: null, requestedOut: t('19:00'), reason: 'x' }, recorded('10:05', '17:00', true));
    expect(m.firstPunchIn).toEqual(t('10:05'));
    expect(m.lastPunchOut).toEqual(t('19:00'));
    expect(m.isLate).toBe(true);
  });

  it('an in time with nothing recorded gives 0 hours, not a made-up 8.5', () => {
    const m = mergeTimes({ requestedIn: t('09:30'), requestedOut: null, reason: 'x' }, recorded(null, null));
    expect(m.totalWorkHours).toBe(0);
    expect(m.lastPunchOut).toBeNull();
    expect(m.fullDayCredit).toBe(false);
  });

  it('drops a recorded "out" that is before HR\'s in time', () => {
    const m = mergeTimes({ requestedIn: t('09:30'), requestedOut: null, reason: 'x' }, recorded('09:10', '09:20'));
    expect(m.lastPunchOut).toBeNull();
    expect(m.totalWorkHours).toBe(0);
  });

  it('no times at all is a full-day credit, whatever was punched', () => {
    const m = mergeTimes({ requestedIn: null, requestedOut: null, reason: 'x' }, recorded('11:00', null, true));
    expect(m.fullDayCredit).toBe(true);
    expect(m.totalWorkHours).toBe(FULL_DAY_CREDIT_HOURS);
    expect(m.isLate).toBe(false);
    expect(m.firstPunchIn).toEqual(t('11:00'));
  });

  it('combines several approvals oldest first, each overriding only what it sets', () => {
    const c = combineApproved([
      { requestedIn: t('09:30'), requestedOut: null, reason: 'first' },
      { requestedIn: null, requestedOut: t('18:00'), reason: 'second' },
    ]);
    expect(c).toEqual({ requestedIn: t('09:30'), requestedOut: t('18:00'), reason: 'second', fullDay: false });
    expect(combineApproved([])).toBeNull();
  });

  it('a full day marked after a time correction stays a full day and keeps the corrected time', () => {
    const time = { requestedIn: t('09:30'), requestedOut: null, reason: 'time' };
    const full = { requestedIn: null, requestedOut: null, reason: 'Office closed early' };
    const m = mergeTimes(combineApproved([time, full])!, recorded('10:05', '16:24', true));
    expect(m).toMatchObject({ fullDayCredit: true, totalWorkHours: FULL_DAY_CREDIT_HOURS, isLate: false });
    expect(m.firstPunchIn).toEqual(t('09:30'));
    expect(m.lastPunchOut).toEqual(t('16:24'));
    // The other way round, the later times count again.
    expect(mergeTimes(combineApproved([full, time])!, recorded('10:05', '16:30')).totalWorkHours).toBe(7);
  });

  it('fits the remark in the 191-character column', () => {
    expect(regularizedRemark('a'.repeat(400))).toHaveLength(191);
    expect(regularizedRemark('Forgot to punch')).toBe('Regularized: Forgot to punch');
  });
});
