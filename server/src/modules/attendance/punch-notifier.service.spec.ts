import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Role } from '@prisma/client';
import { freshPunches, punchTime, PunchNotifierService, type PunchEvent } from './punch-notifier.service.js';

// 26 Dec 2026, 11:00 IST
const NOW = new Date('2026-12-26T05:30:00Z');
const ist = (hhmm: string, day = '2026-12-26') => new Date(`${day}T${hhmm}:00+05:30`);

describe('punchTime', () => {
  it('reads like "9:05 am" in IST', () => {
    expect(punchTime(ist('09:05'))).toBe('9:05 am');
    expect(punchTime(ist('18:40'))).toBe('6:40 pm');
  });
});

describe('freshPunches', () => {
  const ev = (at: Date): PunchEvent => ({ userId: 'u', kind: 'in', at, source: 'biometric device' });

  it('keeps today’s recent punches, oldest first', () => {
    const out = freshPunches([ev(ist('10:40')), ev(ist('09:30'))], NOW);
    expect(out.map((e) => punchTime(e.at))).toEqual(['9:30 am', '10:40 am']);
  });

  it('drops punches older than 3 hours, from another day, or in the future', () => {
    const out = freshPunches([ev(ist('07:30')), ev(ist('10:30', '2026-12-25')), ev(ist('12:00'))], NOW);
    expect(out).toEqual([]);
  });
});

describe('PunchNotifierService (live punch feed)', () => {
  let prisma: { user: { findMany: ReturnType<typeof vi.fn>; findUnique: ReturnType<typeof vi.fn> } };
  let service: PunchNotifierService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    prisma = {
      user: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'ravi', name: 'Ravi K', employeeId: 'MNA0106', teamId: 'sales' },
          { id: 'asha', name: 'Asha P', employeeId: 'MNA0109', teamId: 'digital' },
        ]),
        findUnique: vi.fn().mockResolvedValue({ teamId: 'sales' }),
      },
    };
    service = new PunchNotifierService(prisma as never);
  });

  afterEach(() => vi.useRealTimers());

  const punch = (userId: string, hhmm: string, kind: 'in' | 'out' = 'in'): PunchEvent => ({
    userId,
    kind,
    at: ist(hhmm),
    source: 'biometric device',
  });

  it('a page that just opened gets only the position, not old punches', async () => {
    await service.notify([punch('ravi', '09:05')]);
    expect(await service.feed({ id: 'hr', role: Role.HR_ADMIN })).toEqual({ seq: 1, punches: [] });
  });

  it('HR and Super Admin see every new punch, in order, after the one they last saw', async () => {
    const start = (await service.feed({ id: 'sa', role: Role.SUPER_ADMIN })).seq;
    await service.notify([punch('asha', '10:20', 'out'), punch('ravi', '09:05')]);
    const { seq, punches } = await service.feed({ id: 'sa', role: Role.SUPER_ADMIN }, start);
    expect(seq).toBe(2);
    expect(punches.map((p) => `${p.name} ${p.kind} ${punchTime(new Date(p.at))}`)).toEqual([
      'Ravi K in 9:05 am',
      'Asha P out 10:20 am',
    ]);
    expect((await service.feed({ id: 'hr', role: Role.HR_COORDINATOR }, seq)).punches).toEqual([]);
  });

  it('a team lead sees their team; an employee only themself', async () => {
    await service.notify([punch('ravi', '09:05'), punch('asha', '09:10')]);
    const lead = await service.feed({ id: 'lead', role: Role.TEAM_LEADER }, 0);
    expect(lead.punches.map((p) => p.userId)).toEqual(['ravi']);
    const asha = await service.feed({ id: 'asha', role: Role.EMPLOYEE }, 0);
    expect(asha.punches.map((p) => p.userId)).toEqual(['asha']);
  });

  it('sends a photo: the ID-card one first, else the machine\'s, else none', async () => {
    prisma.user.findMany.mockResolvedValue([
      { id: 'ravi', name: 'Ravi K', employeeId: 'MNA0106', teamId: null, employee: { photoUrl: 'id-card.jpg' } },
      { id: 'asha', name: 'Asha P', employeeId: 'MNA0109', teamId: null, employee: { photoUrl: null } },
      { id: 'noor', name: 'Noor S', employeeId: 'MNA0110', teamId: null, employee: null },
    ]);
    const photos = {
      ensureFresh: vi.fn().mockRejectedValue(new Error('storage down')),
      urlFor: vi.fn((id: string) => (id === 'MNA0110' ? null : `machine-${id}.jpg`)),
    };
    service = new PunchNotifierService(prisma as never, photos as never);
    await service.notify([punch('ravi', '09:05'), punch('asha', '09:06'), punch('noor', '09:07')]);
    const { punches } = await service.feed({ id: 'sa', role: Role.SUPER_ADMIN }, 0);
    expect(punches.map((p) => p.photoUrl)).toEqual(['id-card.jpg', 'machine-MNA0109.jpg', null]);
    expect(punches[0]).not.toHaveProperty('idPhotoUrl');
  });

  it('skips stale punches, drops punches after 3 hours, and never throws', async () => {
    await service.notify([punch('ravi', '06:00')]);
    expect((await service.feed({ id: 'sa', role: Role.SUPER_ADMIN }, 0)).punches).toEqual([]);

    await service.notify([punch('ravi', '10:55')]);
    vi.setSystemTime(new Date(NOW.getTime() + 3 * 60 * 60_000 + 1));
    expect((await service.feed({ id: 'sa', role: Role.SUPER_ADMIN }, 0)).punches).toEqual([]);

    prisma.user.findMany.mockRejectedValueOnce(new Error('db down'));
    await expect(service.notify([punch('ravi', '13:59')])).resolves.toBeUndefined();
  });
});
