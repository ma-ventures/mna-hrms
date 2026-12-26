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

describe('PunchNotifierService', () => {
  let prisma: { user: { findMany: ReturnType<typeof vi.fn> } };
  let notifications: { notifyUser: ReturnType<typeof vi.fn>; notifyUsers: ReturnType<typeof vi.fn> };
  let service: PunchNotifierService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    prisma = {
      user: {
        findMany: vi.fn(async ({ where }: { where: { id?: unknown; role?: unknown } }) => {
          if (where.id) {
            return [
              { id: 'ravi', name: 'Ravi K', employeeId: 'MNA0106', teamId: 'sales' },
              { id: 'solo', name: 'Asha P', employeeId: 'MNA0109', teamId: null },
            ];
          }
          if (where.role === Role.TEAM_LEADER) return [{ id: 'lead', teamId: 'sales' }, { id: 'ravi-lead-self', teamId: 'sales' }];
          return [{ id: 'hr1' }, { id: 'lead' }]; // HR (a lead who is also HR is told once)
        }),
      },
    };
    notifications = { notifyUser: vi.fn().mockResolvedValue(null), notifyUsers: vi.fn().mockResolvedValue([]) };
    service = new PunchNotifierService(prisma as never, notifications as never);
  });

  afterEach(() => vi.useRealTimers());

  it('tells the person, their team leads and HR, once each', async () => {
    await service.notify([{ userId: 'ravi', kind: 'in', at: ist('09:05'), source: 'biometric device' }]);

    expect(notifications.notifyUser).toHaveBeenCalledWith('ravi', {
      title: 'You punched in',
      message: 'You punched in at 9:05 am (biometric device).',
      type: 'MY_PUNCH_IN',
      link: '/attendance?tab=calendar',
    });
    const [ids, payload] = notifications.notifyUsers.mock.calls[0];
    expect([...ids].sort()).toEqual(['hr1', 'lead', 'ravi-lead-self']);
    expect(payload).toMatchObject({
      title: 'Ravi K punched in',
      message: 'Ravi K (MNA0106) punched in at 9:05 am (biometric device).',
      type: 'PUNCH_IN',
    });
  });

  it('someone with no team: only HR is told, never every team lead', async () => {
    await service.notify([{ userId: 'solo', kind: 'out', at: ist('10:50'), source: 'CRM app' }]);
    const [ids, payload] = notifications.notifyUsers.mock.calls[0];
    expect([...ids].sort()).toEqual(['hr1', 'lead']);
    expect(payload).toMatchObject({ title: 'Asha P punched out', type: 'PUNCH_OUT' });
  });

  it('sends nothing for stale punches and never throws', async () => {
    await service.notify([{ userId: 'ravi', kind: 'in', at: ist('06:00'), source: 'biometric device' }]);
    expect(notifications.notifyUser).not.toHaveBeenCalled();

    prisma.user.findMany.mockRejectedValueOnce(new Error('db down'));
    await expect(service.notify([{ userId: 'ravi', kind: 'in', at: ist('10:00'), source: 'x' }])).resolves.toBeUndefined();
  });
});
