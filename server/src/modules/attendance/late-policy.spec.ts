import { describe, expect, it } from 'vitest';
import { isSalesStaff, latePolicies, latePolicyFor } from './late-policy.js';

describe('late policy', () => {
  it('defaults: 9:30 + 5 min grace for most, 10:00 sharp for Sales', () => {
    const p = latePolicies({});
    expect(p.default.cutoffMinutes).toBe(9 * 60 + 35);
    expect(p.default.cutoffLabel).toBe('9:35 AM');
    expect(p.sales.cutoffMinutes).toBe(10 * 60);
    expect(p.sales.cutoffLabel).toBe('10:00 AM');
  });

  it('reads times and grace from env', () => {
    const p = latePolicies({
      ATTENDANCE_START_TIME: '09:00',
      ATTENDANCE_GRACE_MINUTES: '10',
      ATTENDANCE_SALES_START_TIME: '10:30',
      ATTENDANCE_SALES_GRACE_MINUTES: '5',
    });
    expect(p.default.cutoffLabel).toBe('9:10 AM');
    expect(p.sales.cutoffLabel).toBe('10:35 AM');
  });

  it('falls back on bad env values instead of breaking', () => {
    const p = latePolicies({ ATTENDANCE_START_TIME: '25:99', ATTENDANCE_GRACE_MINUTES: '-3' });
    expect(p.default.startLabel).toBe('9:30 AM');
    expect(p.default.graceMinutes).toBe(5);
  });

  it('treats a 0 grace as 0, not as "missing"', () => {
    expect(latePolicies({ ATTENDANCE_GRACE_MINUTES: '0' }).default.cutoffLabel).toBe('9:30 AM');
  });

  it('matches Sales by department or team name, case-insensitively', () => {
    expect(isSalesStaff('Sales', null, {})).toBe(true);
    expect(isSalesStaff('Admin', 'Field Sales North', {})).toBe(true);
    expect(isSalesStaff('Digital', null, {})).toBe(false);
    expect(isSalesStaff('Business Development', null, { ATTENDANCE_SALES_MATCH: 'sales, business development' })).toBe(true);
    expect(latePolicyFor('SALES', null, {}).group).toBe('sales');
    expect(latePolicyFor(null, null, {}).group).toBe('default');
  });
});
