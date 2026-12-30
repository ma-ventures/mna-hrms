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
  const ev = (at: Date): PunchEvent => ({ key: 'k', userId: 'u', kind: 'in', at, source: 'biometric device' });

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
  type Machine = { id: string; targetUserId: string; actionType: string; createdAt: Date; newValuePayload: { source: string } };
  type Crm = { crmId: string; userId: string; kind: string; siteName: string | null; inAt: Date; outAt: Date | null; autoClosed: boolean };
  let machine: Machine[];
  let crm: Crm[];
  let prisma: Record<'user' | 'systemAuditLog' | 'crmSession', Record<string, ReturnType<typeof vi.fn>>>;
  let service: PunchNotifierService;
  const sa = { id: 'sa', role: Role.SUPER_ADMIN };

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    machine = [];
    crm = [];
    prisma = {
      systemAuditLog: {
        findMany: vi.fn(async ({ where }) => machine.filter((m) => m.createdAt >= where.createdAt.gte)),
      },
      crmSession: { findMany: vi.fn(async () => crm) },
      user: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'ravi', name: 'Ravi K', employeeId: 'MNA0106', teamId: 'sales' },
          { id: 'asha', name: 'Asha P', employeeId: 'MNA0109', teamId: 'digital' },
        ]),
        findUnique: vi.fn().mockResolvedValue({ teamId: 'sales' }),
      },
    };
    service = new PunchNotifierService(prisma as never);
    await service.feed(sa); // someone has the site open
    nextPoll();
  });

  afterEach(() => vi.useRealTimers());

  const nextPoll = () => vi.setSystemTime(new Date(Date.now() + 20_000));
  /** Saved in the shared database, by whichever server received it. */
  const save = (userId: string, hhmm: string, kind: 'in' | 'out' = 'in', source = 'Biometric device') =>
    machine.push({
      id: `${userId}-${hhmm}`,
      targetUserId: userId,
      actionType: kind === 'in' ? 'PUNCH_IN' : 'PUNCH_OUT',
      createdAt: ist(hhmm),
      newValuePayload: { source },
    });
  const said = (punches: { name: string; kind: string; at: string }[]) =>
    punches.map((p) => `${p.name} ${p.kind} ${punchTime(new Date(p.at))}`);

  it('a page that just opened gets only the position, not old punches', async () => {
    save('ravi', '09:05');
    expect(await service.feed({ id: 'hr', role: Role.HR_ADMIN })).toEqual({ seq: 1, punches: [] });
  });

  it('HR and Super Admin see every new punch once, in order', async () => {
    save('asha', '10:20', 'out');
    save('ravi', '09:05');
    const { seq, punches } = await service.feed(sa, 0);
    expect(said(punches)).toEqual(['Ravi K in 9:05 am', 'Asha P out 10:20 am']);
    nextPoll();
    expect((await service.feed({ id: 'hr', role: Role.HR_COORDINATOR }, seq)).punches).toEqual([]);
    // An earlier punch that reaches HRMS late is still new.
    save('asha', '09:10');
    nextPoll();
    expect(said((await service.feed(sa, seq)).punches)).toEqual(['Asha P in 9:10 am']);
  });

  it('every server announces a punch, whichever one saved it; a restart replays nothing', async () => {
    const other = new PunchNotifierService(prisma as never);
    await other.feed(sa);
    save('ravi', '10:55');
    nextPoll();
    expect(said((await service.feed(sa, 0)).punches)).toEqual(['Ravi K in 10:55 am']);
    expect(said((await other.feed(sa, 0)).punches)).toEqual(['Ravi K in 10:55 am']);
    const restarted = new PunchNotifierService(prisma as never);
    expect(await restarted.feed(sa, 1)).toEqual({ seq: 0, punches: [] });
  });

  it('CRM check-ins and check-outs come from the saved sessions', async () => {
    const visit = { crmId: 'v1', userId: 'ravi', kind: 'site', siteName: 'Concorde Neo', inAt: ist('10:00'), outAt: null, autoClosed: false };
    crm = [visit, { ...visit, crmId: 'v2', userId: 'asha', kind: 'office', siteName: null, outAt: ist('10:50'), autoClosed: true }];
    const first = await service.feed(sa, 0);
    expect(first.punches.map((p) => `${p.name} ${p.kind} ${p.source}`)).toEqual([
      'Ravi K in CRM app, site visit: Concorde Neo',
      'Asha P in CRM app', // closed by the CRM itself: no punch out
    ]);
    crm = [{ ...visit, outAt: ist('10:58') }];
    nextPoll();
    expect(said((await service.feed(sa, first.seq)).punches)).toEqual(['Ravi K out 10:58 am']);
  });

  it('a team lead sees their team; an employee only themself', async () => {
    save('ravi', '09:05');
    save('asha', '09:10');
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
    await service.feed(sa);
    save('ravi', '09:05');
    save('asha', '09:06');
    save('noor', '09:07');
    nextPoll();
    const { punches } = await service.feed(sa, 0);
    expect(punches.map((p) => p.photoUrl)).toEqual(['id-card.jpg', 'machine-MNA0109.jpg', null]);
    expect(punches[0]).not.toHaveProperty('idPhotoUrl');
  });

  it('skips stale punches and other sources, and drops punches after 3 hours', async () => {
    save('ravi', '06:00');
    save('ravi', '10:30', 'in', 'Face scan device');
    expect((await service.feed(sa, 0)).punches).toEqual([]);
    save('ravi', '10:55');
    nextPoll();
    expect((await service.feed(sa, 0)).punches).toHaveLength(1);
    vi.setSystemTime(new Date(Date.now() + 3 * 60 * 60_000 + 1));
    expect((await service.feed(sa, 0)).punches).toEqual([]);
  });

  it('people polling together share one read; a failed read is tried again', async () => {
    save('ravi', '10:55');
    prisma.user.findMany.mockRejectedValueOnce(new Error('db down'));
    expect(await service.feed(sa, 0)).toEqual({ seq: 0, punches: [] });
    nextPoll();
    prisma.systemAuditLog.findMany.mockClear();
    const all = await Promise.all([service.feed(sa, 0), service.feed(sa, 0), service.feed(sa, 0)]);
    expect(all.map((f) => f.punches.length)).toEqual([1, 1, 1]);
    expect(prisma.systemAuditLog.findMany).toHaveBeenCalledTimes(1);
  });
});
