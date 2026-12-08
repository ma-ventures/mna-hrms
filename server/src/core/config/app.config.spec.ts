import { todayInAppTimezone } from './app.config.js';

describe('todayInAppTimezone', () => {
  it('uses the India date just after midnight IST, when UTC is still on the previous day', () => {
    // 00:05 IST on 5 Dec 2026 is 18:35 UTC on 4 Dec 2026.
    const justAfterMidnightIst = new Date('2026-12-04T18:35:00.000Z');
    expect(todayInAppTimezone(justAfterMidnightIst).toISOString()).toBe('2026-12-05T00:00:00.000Z');
  });

  it('agrees with the UTC date during office hours', () => {
    const morningIst = new Date('2026-12-05T04:15:00.000Z'); // 09:45 IST
    expect(todayInAppTimezone(morningIst).toISOString()).toBe('2026-12-05T00:00:00.000Z');
  });
});
