import { describe, expect, it } from 'vitest';
import { devicePunchAudits, punchAuditKey } from './biometric-ingest.js';

describe('devicePunchAudits', () => {
  const day = { enroll: '335', date: '2026-12-22', times: ['09:12:05', '13:30:00', '18:45:10'], verify: [20, 20, 1] };

  it('logs the first scan as punch in and later scans as punch out, at the punch time', () => {
    const out = devicePunchAudits([{ userId: 'u1', day }], new Set(), '2026-12-21');
    expect(out.map((e) => e.actionType)).toEqual(['PUNCH_IN', 'PUNCH_OUT', 'PUNCH_OUT']);
    expect(out[0]!.at.toISOString()).toBe('2026-12-22T03:42:05.000Z'); // 09:12:05 IST
    expect(out[0]!.details).toMatchObject({ date: '2026-12-22', time: '09:12:05', method: 'FACE', scanOfTheDay: 1 });
  });

  it('skips punches already logged when the node re-sends the day', () => {
    const first = new Date('2026-12-22T09:12:05+05:30');
    const second = new Date('2026-12-22T13:30:00+05:30');
    const out = devicePunchAudits(
      [{ userId: 'u1', day }],
      new Set([punchAuditKey('u1', first), punchAuditKey('u1', second)]),
      '2026-12-21',
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ actionType: 'PUNCH_OUT', details: { time: '18:45:10', scanOfTheDay: 3 } });
  });

  it('leaves out days before the cut-off (no history replay on the first sync)', () => {
    expect(devicePunchAudits([{ userId: 'u1', day: { ...day, date: '2026-12-10' } }], new Set(), '2026-12-21')).toEqual([]);
  });
});
