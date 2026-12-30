import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { punchDay, punchedAfterExit, tagAfterExit } from './exit-flags.js';

describe('exit flags', () => {
  const exit = { type: 'TERMINATION', lastWorkingDay: '2026-12-07' };

  it('flags only days after the last working day', () => {
    expect(punchedAfterExit(exit, '2026-12-07')).toBeNull();
    expect(punchedAfterExit(exit, '2026-12-08')).toEqual(exit);
    expect(punchedAfterExit(undefined, '2026-12-08')).toBeNull();
  });

  it('reads a punch on the office clock (11:30 pm UTC is the next day in India)', () => {
    expect(punchDay(new Date('2026-12-07T19:00:00Z'))).toBe('2026-12-08');
  });

  it('tags rows from completed exits, using the latest exit', async () => {
    const findMany = vi.fn().mockResolvedValue([
      { userId: 'u1', offboardingType: 'RESIGNATION', lastWorkingDay: new Date('2026-11-01T00:00:00Z') },
      { userId: 'u1', offboardingType: 'TERMINATION', lastWorkingDay: new Date('2026-12-06T18:30:00Z') },
    ]);
    const prisma = { offboardingRequest: { findMany } } as unknown as PrismaService;
    const rows = await tagAfterExit(prisma, [
      { userId: 'u1', day: '2026-12-24' },
      { userId: 'u1', day: '2026-12-05' },
      { userId: 'u2', day: '2026-12-24' },
    ], (r) => r.day);
    // Only exits of people still gone: someone made active again is not tagged.
    expect(findMany.mock.calls[0][0].where).toMatchObject({ status: 'COMPLETED', withdrawnAt: null });
    expect(rows.map((r) => r.afterExit?.type ?? null)).toEqual(['TERMINATION', null, null]);
  });
});
