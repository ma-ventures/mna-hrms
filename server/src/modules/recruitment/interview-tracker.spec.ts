import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CandidateRecruitmentStatus, InterviewStatus } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { MailService } from '../../shared/mail/mail.service.js';
import type { WhatsAppService } from '../notifications/whatsapp.service.js';
import { RecruitmentService, clampToOfficeHours, isIstSunday } from './recruitment.service.js';

describe('RecruitmentService — interview tracker', () => {
  let service: RecruitmentService;
  let prisma: {
    interview: {
      findUnique: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      deleteMany: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
    candidate: {
      findUnique: ReturnType<typeof vi.fn>;
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    user: { findFirst: ReturnType<typeof vi.fn>; findMany: ReturnType<typeof vi.fn> };
  };
  let auditService: { log: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T06:00:00.000Z'));
    prisma = {
      interview: {
        findUnique: vi.fn(),
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        create: vi.fn((args) =>
          Promise.resolve({ id: 'iv-1', scheduledAt: new Date(args.data.scheduledAt), ...args.data }),
        ),
        update: vi.fn((args) =>
          Promise.resolve({
            id: args.where.id,
            scheduledAt: new Date('2026-12-22T05:00:00.000Z'),
            status: InterviewStatus.SCHEDULED,
            ...args.data,
          }),
        ),
      },
      candidate: {
        findUnique: vi.fn(),
        findUniqueOrThrow: vi.fn((args) => Promise.resolve({ id: args.where.id })),
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn((args) => Promise.resolve({ id: 'cand-new', createdAt: new Date(), ...args.data })),
        update: vi.fn().mockResolvedValue({}),
      },
      user: {
        findFirst: vi.fn().mockResolvedValue({ id: 'hr-1' }),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    auditService = { log: vi.fn().mockResolvedValue({}) };

    service = new RecruitmentService(
      prisma as unknown as PrismaService,
      auditService as unknown as AuditService,
      {} as unknown as NotificationsService,
      {} as unknown as MailService,
      {} as unknown as WhatsAppService,
    );
  });

  it("counts only a Team Lead's assigned candidates in today's interviews", async () => {
    await service.getTodayInterviews({ id: 'tl-1', name: 'Sneha', role: 'TEAM_LEADER' });
    const where = prisma.interview.findMany.mock.calls[0][0].where;
    const [allotted] = where.candidate.AND;
    expect(allotted.OR).toContainEqual({ teamLeaderId: 'tl-1' });
    expect(allotted.OR).toContainEqual({ teamLeaderName: { contains: 'Sneha' } });
  });

  it("keeps every team's interviews in today's count for HR", async () => {
    await service.getTodayInterviews({ id: 'hr-1', name: 'HR', role: 'HR_ADMIN' });
    const where = prisma.interview.findMany.mock.calls[0][0].where;
    expect(where.candidate.OR).toBeUndefined();
    expect(where.candidate.AND).toBeUndefined();
  });

  it("leaves held interviews and decided candidates out of today's count", async () => {
    for (const actor of [
      { id: 'hr-1', name: 'HR', role: 'HR_ADMIN' },
      { id: 'tl-1', name: 'Sneha', role: 'TEAM_LEADER' },
    ]) {
      prisma.interview.findMany.mockClear();
      await service.getTodayInterviews(actor);
      const where = prisma.interview.findMany.mock.calls[0][0].where;
      expect(where.status).toEqual({ in: [InterviewStatus.SCHEDULED, InterviewStatus.ARRIVED] });
      const undecided = where.candidate.AND ? where.candidate.AND[1] : where.candidate;
      expect(undecided.status.notIn).toEqual([
        CandidateRecruitmentStatus.SELECTED,
        CandidateRecruitmentStatus.REJECTED_HR,
        CandidateRecruitmentStatus.REJECTED_MR,
      ]);
    }
  });

  it('schedules an interview for an existing candidate', async () => {
    prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', fullName: 'Test', interviews: [] });

    const result = await service.scheduleInterview(
      { candidateId: 'cand-1', scheduledAt: '2026-12-22T05:00:00.000Z' },
      'hr-1',
    );

    expect(prisma.interview.create).toHaveBeenCalledOnce();
    expect(result.candidateId).toBe('cand-1');
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'CANDIDATE_INTERVIEW_SCHEDULED' }),
    );
  });

  it('advances an active candidate forward to the round when advanceStage is set', async () => {
    prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', fullName: 'Test', interviews: [], status: CandidateRecruitmentStatus.HR_ROUND });

    await service.scheduleInterview(
      { candidateId: 'cand-1', scheduledAt: '2026-12-22T05:00:00.000Z', round: 'MR_ROUND', advanceStage: true },
      'hr-1',
    );

    expect(prisma.candidate.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'cand-1' },
        data: { status: CandidateRecruitmentStatus.MR_ROUND },
      }),
    );
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'CANDIDATE_STAGE_ADVANCED' }),
    );
  });

  it('never moves a candidate backward or out of a terminal stage when advancing', async () => {
    // Already SELECTED (terminal): booking is refused, so they are never demoted.
    prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', fullName: 'Test', interviews: [], status: CandidateRecruitmentStatus.SELECTED });

    await expect(
      service.scheduleInterview(
        { candidateId: 'cand-1', scheduledAt: '2026-12-22T05:00:00.000Z', round: 'HR_ROUND', advanceStage: true },
        'hr-1',
      ),
    ).rejects.toThrow(/already selected/);

    const stageChanged = prisma.candidate.update.mock.calls.some((c: any[]) => c[0]?.data?.status !== undefined);
    expect(stageChanged).toBe(false);
  });

  it('does not touch the stage when advanceStage is not set', async () => {
    prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', fullName: 'Test', interviews: [], status: CandidateRecruitmentStatus.REGISTERED });

    await service.scheduleInterview(
      { candidateId: 'cand-1', scheduledAt: '2026-12-22T05:00:00.000Z', round: 'MR_ROUND' },
      'hr-1',
    );

    const stageChanged = prisma.candidate.update.mock.calls.some((c: any[]) => c[0]?.data?.status !== undefined);
    expect(stageChanged).toBe(false);
  });

  it('rejects scheduling with neither a candidate id nor enough details to create one', async () => {
    await expect(
      service.scheduleInterview({ scheduledAt: '2026-12-22T05:00:00.000Z' }, 'hr-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('throws when scheduling against a missing candidate', async () => {
    prisma.candidate.findUnique.mockResolvedValue(null);
    await expect(
      service.scheduleInterview(
        { candidateId: 'nope', scheduledAt: '2026-12-22T05:00:00.000Z' },
        'hr-1',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('marks arrived, stamps arrivedAt and keeps the candidate in Walk-In Registered', async () => {
    prisma.interview.findUnique.mockResolvedValue({
      id: 'iv-1',
      round: 'HR_ROUND',
      status: InterviewStatus.SCHEDULED,
      scheduledAt: new Date('2026-12-22T05:00:00.000Z'),
      candidate: { id: 'cand-1', status: CandidateRecruitmentStatus.REGISTERED },
    });

    await service.markArrivedAndStartHr('iv-1', 'hr-1');

    // updateInterview was called with ARRIVED and set arrivedAt
    const updateArg = prisma.interview.update.mock.calls[0][0];
    expect(updateArg.data.status).toBe(InterviewStatus.ARRIVED);
    expect(updateArg.data.arrivedAt).toBeInstanceOf(Date);

    // Arrival must NOT move anyone to HR/MR round — that only happens when a TL
    // is allotted via the verify flow. The only candidate update is visit date.
    const changedStatus = prisma.candidate.update.mock.calls.some(
      (c: any[]) => c[0]?.data?.status !== undefined,
    );
    expect(changedStatus).toBe(false);
  });

  it('pulls a future interview onto today and moves the candidate visit date too, without touching the stage', async () => {
    prisma.interview.findUnique.mockResolvedValue({
      id: 'iv-2',
      round: 'HR_ROUND',
      status: InterviewStatus.SCHEDULED,
      scheduledAt: new Date('2026-12-22T05:00:00.000Z'),
      candidate: { id: 'cand-2', status: CandidateRecruitmentStatus.REGISTERED },
    });

    await service.markArrivedAndStartHr('iv-2', 'hr-1');

    const ivUpdate = prisma.interview.update.mock.calls[0][0];
    expect(ivUpdate.data.scheduledAt).toBeInstanceOf(Date);
    const vdCall = prisma.candidate.update.mock.calls.find((c: any[]) => c[0]?.data?.visitDate);
    expect(vdCall?.[0].data.visitDate).toBeInstanceOf(Date);

    const changedStatus = prisma.candidate.update.mock.calls.some(
      (c: any[]) => c[0]?.data?.status !== undefined,
    );
    expect(changedStatus).toBe(false);
  });

  it('does not stamp arrivedAt for a no-show update', async () => {
    prisma.interview.findUnique.mockResolvedValue({
      id: 'iv-3',
      status: InterviewStatus.SCHEDULED,
      scheduledAt: new Date('2026-12-22T05:00:00.000Z'),
    });

    await service.updateInterview('iv-3', { status: InterviewStatus.NO_SHOW }, 'hr-1');
    const updateArg = prisma.interview.update.mock.calls[0][0];
    expect(updateArg.data.status).toBe(InterviewStatus.NO_SHOW);
    expect(updateArg.data.arrivedAt).toBeUndefined();
  });

  it('gives a Team Lead only the interviews of candidates allotted to them', async () => {
    prisma.interview.findMany.mockResolvedValue([]);
    await service.getInterviews({ from: '2026-12-01', to: '2026-12-31' }, { id: 'tl-1', name: 'Karthik', role: 'TEAM_LEADER' });
    const where = prisma.interview.findMany.mock.calls[0][0].where;
    expect(where.candidate.OR).toEqual(
      expect.arrayContaining([{ teamLeaderId: 'tl-1' }, { teamLeaderName: { contains: 'Karthik' } }]),
    );

    // HR sees everyone.
    prisma.interview.findMany.mockClear();
    await service.getInterviews({ from: '2026-12-01', to: '2026-12-31' }, { id: 'hr-1', name: 'Asha', role: 'HR_ADMIN' });
    expect(prisma.interview.findMany.mock.calls[0][0].where.candidate).toBeUndefined();
  });

  it('lets an arrived candidate be rescheduled when their round was never held', async () => {
    const arrived = {
      id: 'iv-a',
      candidateId: 'cand-1',
      status: InterviewStatus.ARRIVED,
      scheduledAt: new Date('2026-12-15T04:30:00.000Z'),
      round: 'HR_ROUND',
    };
    prisma.interview.findUnique.mockResolvedValue(arrived);
    prisma.candidate.findUnique.mockResolvedValue({ status: 'REGISTERED', hrEvaluatedAt: null, mrEvaluatedAt: null });
    await service.updateInterview('iv-a', { scheduledAt: '2026-12-21T05:00:00.000Z' }, 'hr-1');
    const data = prisma.interview.update.mock.calls[0][0].data;
    expect(data.status).toBe(InterviewStatus.SCHEDULED);
    expect(data.arrivedAt).toBeNull();

    // Once the round has a result, the slot is history.
    prisma.interview.update.mockClear();
    prisma.candidate.findUnique.mockResolvedValue({ status: 'MR_ROUND', hrEvaluatedAt: new Date(), mrEvaluatedAt: null });
    await expect(service.updateInterview('iv-a', { scheduledAt: '2026-12-21T05:00:00.000Z' }, 'hr-1')).rejects.toThrow(
      /already happened/,
    );
    expect(prisma.interview.update).not.toHaveBeenCalled();
  });

  it('only marks an interview done once the candidate is selected or rejected', async () => {
    prisma.interview.findUnique.mockResolvedValue({
      id: 'iv-d',
      candidateId: 'cand-1',
      status: InterviewStatus.ARRIVED,
      scheduledAt: new Date('2026-12-15T04:30:00.000Z'),
      round: 'HR_ROUND',
    });
    // Walk-in who only arrived, and one who passed HR but is waiting for MR.
    for (const [status, msg] of [
      ['REGISTERED', /Kavya Iyer hasn't had their HR round yet/],
      ['MR_ROUND', /Kavya Iyer is still in the MR round/],
    ] as const) {
      prisma.candidate.findUnique.mockResolvedValue({ fullName: 'Kavya Iyer', status });
      await expect(service.updateInterview('iv-d', { status: InterviewStatus.DONE }, 'hr-1')).rejects.toThrow(msg);
    }
    expect(prisma.interview.update).not.toHaveBeenCalled();

    prisma.candidate.findUnique.mockResolvedValue({ fullName: 'Kavya Iyer', status: 'SELECTED' });
    await service.updateInterview('iv-d', { status: InterviewStatus.DONE }, 'hr-1');
    expect(prisma.interview.update.mock.calls[0][0].data.status).toBe(InterviewStatus.DONE);
  });

  it('logs a distinct audit action per kind of change (status / reschedule / relink)', async () => {
    const base = {
      id: 'iv-4',
      candidateId: 'cand-1',
      status: InterviewStatus.SCHEDULED,
      scheduledAt: new Date('2026-12-22T05:00:00.000Z'),
      round: 'HR_ROUND',
      mode: 'WALK_IN',
      interviewer: null,
    };

    // A status change -> CANDIDATE_INTERVIEW_<STATUS>
    prisma.interview.findUnique.mockResolvedValue(base);
    await service.updateInterview('iv-4', { status: InterviewStatus.NO_SHOW }, 'hr-1');
    expect(auditService.log).toHaveBeenLastCalledWith(
      expect.objectContaining({ actionType: 'CANDIDATE_INTERVIEW_NO_SHOW' }),
    );

    // A pure reschedule -> CANDIDATE_INTERVIEW_RESCHEDULED
    prisma.interview.findUnique.mockResolvedValue(base);
    await service.updateInterview('iv-4', { scheduledAt: '2026-12-21T05:00:00.000Z' }, 'hr-1');
    expect(auditService.log).toHaveBeenLastCalledWith(
      expect.objectContaining({ actionType: 'CANDIDATE_INTERVIEW_RESCHEDULED' }),
    );

    // Re-linking to another candidate -> CANDIDATE_INTERVIEW_RELINKED
    prisma.interview.findUnique.mockResolvedValue(base);
    prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-9', fullName: 'Test', interviews: [] });
    await service.updateInterview('iv-4', { candidateId: 'cand-9' }, 'hr-1');
    expect(auditService.log).toHaveBeenLastCalledWith(
      expect.objectContaining({ actionType: 'CANDIDATE_INTERVIEW_RELINKED' }),
    );
  });

  it('does not advance the candidate stage on arrival — nobody jumps into HR/MR until a TL is allotted', async () => {
    prisma.interview.findUnique.mockResolvedValue({
      id: 'iv-5',
      round: 'HR_ROUND',
      status: InterviewStatus.SCHEDULED,
      scheduledAt: new Date('2026-12-22T05:00:00.000Z'),
      candidate: { id: 'cand-1', status: CandidateRecruitmentStatus.REGISTERED },
    });

    await service.markArrivedAndStartHr('iv-5', 'hr-1');

    const advanced = auditService.log.mock.calls.some(
      (c: any[]) => c[0]?.actionType === 'CANDIDATE_STAGE_ADVANCED',
    );
    expect(advanced).toBe(false);
  });

  it('moves the candidate visit date (and nothing else) when an interview is rescheduled', async () => {
    prisma.interview.findUnique.mockResolvedValue({
      id: 'iv-r',
      candidateId: 'cand-r',
      round: 'HR_ROUND',
      status: InterviewStatus.SCHEDULED,
      scheduledAt: new Date('2026-12-14T05:00:00.000Z'),
    });
    prisma.interview.update.mockImplementation((args: any) =>
      Promise.resolve({ id: 'iv-r', candidateId: 'cand-r', status: InterviewStatus.SCHEDULED, ...args.data }),
    );

    await service.updateInterview('iv-r', { scheduledAt: '2026-12-15T05:00:00.000Z' }, 'hr-1');

    expect(prisma.candidate.update).toHaveBeenCalledWith({
      where: { id: 'cand-r' },
      data: { visitDate: new Date('2026-12-15T05:00:00.000Z') },
    });
  });

  it.each([InterviewStatus.ARRIVED, InterviewStatus.DONE, InterviewStatus.CANCELLED])(
    'refuses to reschedule an interview that is %s (once its round was held)',
    async (status) => {
      // An ARRIVED slot is only locked once the round has a result.
      prisma.candidate.findUnique.mockResolvedValue({ status: 'MR_ROUND', hrEvaluatedAt: new Date(), mrEvaluatedAt: null });
      prisma.interview.findUnique.mockResolvedValue({
        id: 'iv-l',
        candidateId: 'cand-l',
        status,
        scheduledAt: new Date('2026-12-14T05:00:00.000Z'),
      });

      await expect(
        service.updateInterview('iv-l', { scheduledAt: '2026-12-16T05:00:00.000Z' }, 'hr-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.interview.update).not.toHaveBeenCalled();
    },
  );

  it('rebooks a no-show: moving it sets the interview back to SCHEDULED', async () => {
    prisma.interview.findUnique.mockResolvedValue({
      id: 'iv-n',
      candidateId: 'cand-n',
      status: InterviewStatus.NO_SHOW,
      scheduledAt: new Date('2026-12-14T05:00:00.000Z'),
    });
    prisma.interview.update.mockImplementation((args: any) =>
      Promise.resolve({ id: 'iv-n', candidateId: 'cand-n', status: InterviewStatus.NO_SHOW, ...args.data }),
    );

    await service.updateInterview('iv-n', { scheduledAt: '2026-12-16T05:00:00.000Z' }, 'hr-1');

    expect(prisma.interview.update.mock.calls[0][0].data.status).toBe(InterviewStatus.SCHEDULED);
  });

  it('refuses a walk-in booked for a later Sunday, but registers someone at the desk on a Sunday', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      // Today is Thu 17 Dec 2026; Sun 20 Dec is a holiday.
      vi.setSystemTime(new Date('2026-12-17T06:00:00.000Z'));
      await expect(
        service.createCandidate({ fullName: 'Sun Day', email: 'sun@example.com', phone: '+91 9000000009', department: 'SALES' as any, visitDate: '2026-12-20' } as any),
      ).rejects.toThrow(/Sunday is a holiday/);
      expect(prisma.candidate.create).not.toHaveBeenCalled();

      // Today is Sun 20 Dec: whoever is standing at the desk is still registered.
      vi.setSystemTime(new Date('2026-12-20T06:00:00.000Z'));
      await service.createCandidate({ fullName: 'Sun Day', email: 'sun@example.com', phone: '+91 9000000009', department: 'SALES' as any, visitDate: '2026-12-20' } as any);
      expect(prisma.candidate.create).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('creates a same-day WALK_IN calendar slot for a manually-registered walk-in', async () => {
    await service.createCandidate({
      fullName: 'Rohan Shi',
      email: 'rohan@example.com',
      phone: '+91 9000000001',
      department: 'SALES' as any,
      visitDate: '2026-12-14T00:00:00.000Z',
    } as any);

    expect(prisma.interview.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          candidateId: 'cand-new',
          mode: 'WALK_IN',
          status: InterviewStatus.SCHEDULED,
        }),
      }),
    );
  });

  describe('early walk-in (booked for a later day, here today)', () => {
    const future = new Date(Date.now() + 3 * 86_400_000);
    const booked = {
      id: 'cand-b',
      email: 'booked@example.com',
      phone: '+91 9876543210',
      status: CandidateRecruitmentStatus.REGISTERED,
    };
    const dto = {
      fullName: 'Booked Person',
      email: 'other-email@example.com',
      phone: '9876543210',
      department: 'SALES' as any,
    } as any;

    beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T06:00:00.000Z'));
      prisma.candidate.findMany.mockResolvedValue([booked]);
      prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-b', visitDate: future });
      prisma.interview.findFirst.mockResolvedValue({ id: 'iv-b' });
      prisma.interview.findUnique.mockResolvedValue({
        id: 'iv-b',
        round: 'HR_ROUND',
        status: InterviewStatus.SCHEDULED,
        scheduledAt: future,
        candidate: { id: 'cand-b', status: CandidateRecruitmentStatus.REGISTERED },
      });
    });

    it('marks them arrived today from the walk-in QR form instead of refusing them as a duplicate', async () => {
      const result = await service.createCandidate(dto, undefined, undefined, 'QR_WALKIN');

      expect(result).toEqual({ id: 'cand-b' });
      expect(prisma.candidate.create).not.toHaveBeenCalled();
      expect(prisma.interview.update.mock.calls[0][0].data.status).toBe(InterviewStatus.ARRIVED);
      const moved = prisma.candidate.update.mock.calls.some(
        (c: any[]) => c[0]?.where?.id === 'cand-b' && c[0]?.data?.visitDate instanceof Date,
      );
      expect(moved).toBe(true);
      // The interview note records the original, later booking.
      const tagged = prisma.interview.update.mock.calls.find((c: any[]) => /^Arrived early/.test(c[0]?.data?.notes ?? ''));
      expect(tagged).toBeDefined();
    });

    it('still refuses a duplicate registered by HR at the desk', async () => {
      await expect(service.createCandidate(dto)).rejects.toThrow('already registered');
      expect(prisma.interview.update).not.toHaveBeenCalled();
    });

    it('leaves a candidate already past Walk-In Registered alone', async () => {
      prisma.candidate.findMany.mockResolvedValue([{ ...booked, status: CandidateRecruitmentStatus.HR_ROUND }]);
      await expect(service.createCandidate(dto, undefined, undefined, 'QR_WALKIN')).rejects.toThrow('already registered');
    });
  });

  it('does not double-create interviews when scheduleInterview registers a new candidate', async () => {
    await service.scheduleInterview(
      {
        fullName: 'New Person',
        phone: '+91 9000000002',
        department: 'SALES' as any,
        scheduledAt: '2026-12-22T05:00:00.000Z',
      },
      'hr-1',
    );

    // Only the scheduled slot — the auto walk-in slot is suppressed.
    expect(prisma.interview.create).toHaveBeenCalledOnce();
  });

  describe('one slot per candidate', () => {
    it('moves the existing open slot instead of creating a second one', async () => {
      prisma.candidate.findUnique.mockResolvedValue({
        id: 'cand-1',
        fullName: 'Test',
        interviews: [{ id: 'iv-old', status: InterviewStatus.CANCELLED, scheduledAt: new Date('2026-12-14T05:00:00.000Z') }],
      });
      prisma.interview.update.mockImplementation((args: any) =>
        Promise.resolve({ id: args.where.id, candidateId: 'cand-1', ...args.data }),
      );

      await service.scheduleInterview({ candidateId: 'cand-1', scheduledAt: '2026-12-22T05:00:00.000Z' }, 'hr-1');

      expect(prisma.interview.create).not.toHaveBeenCalled();
      const upd = prisma.interview.update.mock.calls[0][0];
      expect(upd.where).toEqual({ id: 'iv-old' });
      expect(upd.data.status).toBe(InterviewStatus.SCHEDULED);
    });

    it('refuses to book a candidate who already came in for their interview', async () => {
      prisma.candidate.findUnique.mockResolvedValue({
        id: 'cand-1',
        fullName: 'Test',
        interviews: [{ id: 'iv-done', status: InterviewStatus.DONE, scheduledAt: new Date('2026-12-14T05:00:00.000Z') }],
      });

      await expect(
        service.scheduleInterview({ candidateId: 'cand-1', scheduledAt: '2026-12-22T05:00:00.000Z' }, 'hr-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("removes the walk-in's own slot when a booked slot is linked to them", async () => {
      prisma.interview.findUnique.mockResolvedValue({
        id: 'iv-booked',
        candidateId: 'cand-phone',
        status: InterviewStatus.SCHEDULED,
        scheduledAt: new Date('2026-12-15T05:00:00.000Z'),
      });
      prisma.candidate.findUnique.mockResolvedValue({
        id: 'cand-walkin',
        fullName: 'Walk In',
        interviews: [{ id: 'iv-walkin', status: InterviewStatus.SCHEDULED }],
      });

      await service.updateInterview('iv-booked', { candidateId: 'cand-walkin' }, 'hr-1');

      expect(prisma.interview.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['iv-walkin'] } } });
    });
  });

  describe('office hours (9 am - 7 pm IST)', () => {
    it('rejects scheduling at 8 pm', async () => {
      prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', fullName: 'Test', interviews: [] });
      await expect(
        // 14:30 UTC = 8:00 pm IST
        service.scheduleInterview({ candidateId: 'cand-1', scheduledAt: '2026-12-22T14:30:00.000Z' }, 'hr-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects rescheduling to 8 am', async () => {
      prisma.interview.findUnique.mockResolvedValue({
        id: 'iv-1',
        candidateId: 'cand-1',
        status: InterviewStatus.SCHEDULED,
        scheduledAt: new Date('2026-12-15T05:00:00.000Z'),
      });
      await expect(
        // 02:30 UTC = 8:00 am IST
        service.updateInterview('iv-1', { scheduledAt: '2026-12-16T02:30:00.000Z' }, 'hr-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses to book or move an interview onto a Sunday (India time)', async () => {
      prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', fullName: 'Test', interviews: [] });
      // Sun 20 Dec 2026, 10:30 am IST
      await expect(
        service.scheduleInterview({ candidateId: 'cand-1', scheduledAt: '2026-12-20T05:00:00.000Z' }, 'hr-1'),
      ).rejects.toThrow(/Sunday is a holiday/);
      prisma.interview.findUnique.mockResolvedValue({
        id: 'iv-1',
        candidateId: 'cand-1',
        status: InterviewStatus.SCHEDULED,
        scheduledAt: new Date('2026-12-15T05:00:00.000Z'),
      });
      await expect(
        service.updateInterview('iv-1', { scheduledAt: '2026-12-20T05:00:00.000Z' }, 'hr-1'),
      ).rejects.toThrow(/Sunday is a holiday/);
    });

    it('treats Sunday by India time, not UTC', () => {
      // Sat 19 Dec, 23:00 UTC is already Sun 20 Dec, 4:30 am in India
      expect(isIstSunday(new Date('2026-12-19T23:00:00.000Z'))).toBe(true);
      // Sun 20 Dec, 20:00 UTC is Mon 21 Dec, 1:30 am in India
      expect(isIstSunday(new Date('2026-12-20T20:00:00.000Z'))).toBe(false);
    });

    it('pulls times outside office hours back to 9 am / 6:30 pm the same day', () => {
      // 01:00 UTC = 6:30 am IST → 9:00 am IST (03:30 UTC)
      expect(clampToOfficeHours(new Date('2026-12-15T01:00:00.000Z')).toISOString()).toBe('2026-12-15T03:30:00.000Z');
      // 15:00 UTC = 8:30 pm IST → 6:30 pm IST (13:00 UTC)
      expect(clampToOfficeHours(new Date('2026-12-15T15:00:00.000Z')).toISOString()).toBe('2026-12-15T13:00:00.000Z');
      // 10:30 am IST stays
      expect(clampToOfficeHours(new Date('2026-12-15T05:00:00.000Z')).toISOString()).toBe('2026-12-15T05:00:00.000Z');
    });
  });

  describe('no overlapping interviews', () => {
    const taken = { scheduledAt: new Date('2026-12-16T04:30:00.000Z'), candidate: { fullName: 'Asha' } };

    it('refuses to schedule into a slot someone else already has', async () => {
      prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', fullName: 'Test', interviews: [] });
      prisma.interview.findFirst.mockResolvedValue(taken);
      await expect(
        service.scheduleInterview({ candidateId: 'cand-1', scheduledAt: '2026-12-16T04:30:00.000Z' }, 'hr-1'),
      ).rejects.toThrow(/Asha already has the 10:00 am slot/);
      expect(prisma.interview.create).not.toHaveBeenCalled();
    });

    it('refuses to reschedule onto a taken slot and checks a 30-minute window', async () => {
      prisma.interview.findUnique.mockResolvedValue({
        id: 'iv-1',
        candidateId: 'cand-1',
        status: InterviewStatus.SCHEDULED,
        scheduledAt: new Date('2026-12-15T04:30:00.000Z'),
      });
      prisma.interview.findFirst.mockResolvedValue(taken);

      await expect(
        service.updateInterview('iv-1', { scheduledAt: '2026-12-16T04:45:00.000Z' }, 'hr-1'),
      ).rejects.toBeInstanceOf(BadRequestException);

      const where = prisma.interview.findFirst.mock.calls[0][0].where;
      expect(where.candidateId).toEqual({ not: 'cand-1' });
      expect(where.status.in).not.toContain(InterviewStatus.CANCELLED);
      expect(where.scheduledAt.gt.toISOString()).toBe('2026-12-16T04:15:00.000Z');
      expect(where.scheduledAt.lt.toISOString()).toBe('2026-12-16T05:15:00.000Z');
      expect(prisma.interview.update).not.toHaveBeenCalled();
    });
  });

  it('leaves walk-ins with a cancelled interview off the board when asked', async () => {
    await service.getCandidates({ hideCancelled: true } as any);
    const where = prisma.candidate.findMany.mock.calls[0][0].where;
    expect(where.AND).toContainEqual({
      NOT: {
        status: CandidateRecruitmentStatus.REGISTERED,
        interviews: { some: {}, every: { status: InterviewStatus.CANCELLED } },
      },
    });

    prisma.candidate.findMany.mockClear();
    await service.getCandidates({} as any);
    expect(prisma.candidate.findMany.mock.calls[0][0].where.AND).toBeUndefined();
  });

  describe('a decided candidate has no open interview', () => {
    it('marks the interview they came to as Done and cancels one still ahead when rejected', async () => {
      prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', fullName: 'Ashish', status: CandidateRecruitmentStatus.HR_ROUND });
      prisma.interview.findMany.mockResolvedValue([{ id: 'iv-9', notes: 'Self-registered via walk-in QR form.' }]);

      await service.updateStatus('cand-1', { status: CandidateRecruitmentStatus.REJECTED_HR } as any, 'hr-1');

      const done = prisma.interview.updateMany.mock.calls[0][0];
      expect(done.data).toEqual({ status: InterviewStatus.DONE });
      expect(done.where.OR).toContainEqual({ status: InterviewStatus.ARRIVED });
      expect(prisma.interview.update).toHaveBeenCalledWith({
        where: { id: 'iv-9' },
        data: {
          status: InterviewStatus.CANCELLED,
          notes: 'Self-registered via walk-in QR form.\nCancelled: candidate was rejected in the HR round before this interview.',
        },
      });
    });

    it('counts a later slot as the interview they already had when they were evaluated early', async () => {
      prisma.candidate.findUnique.mockResolvedValue({
        id: 'cand-1',
        fullName: 'Pooja',
        status: CandidateRecruitmentStatus.MR_ROUND,
        hrEvaluatedAt: new Date(),
      });
      prisma.interview.findMany.mockResolvedValue([
        { id: 'iv-7', notes: null, scheduledAt: new Date(Date.now() + 2 * 3600_000) },
      ]);

      await service.updateStatus('cand-1', { status: CandidateRecruitmentStatus.SELECTED } as any, 'hr-1');

      const call = prisma.interview.update.mock.calls.find((c: any[]) => c[0].where.id === 'iv-7');
      expect(call?.[0].data.status).toBe(InterviewStatus.DONE);
      expect(call?.[0].data.notes).toMatch(/^Interviewed early \(booked for /);
      expect(call?.[0].data.status).not.toBe(InterviewStatus.CANCELLED);
    });

    it('leaves interviews alone when the candidate only moves forward a round', async () => {
      prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', fullName: 'Asha', status: CandidateRecruitmentStatus.HR_ROUND });

      await service.updateStatus('cand-1', { status: CandidateRecruitmentStatus.MR_ROUND } as any, 'hr-1');

      expect(prisma.interview.updateMany).not.toHaveBeenCalled();
      expect(prisma.interview.update).not.toHaveBeenCalled();
    });

    it.each([
      [CandidateRecruitmentStatus.REJECTED_HR, /Ashish was already rejected in the HR round/],
      [CandidateRecruitmentStatus.REJECTED_MR, /Ashish was already rejected in the MR round/],
      [CandidateRecruitmentStatus.SELECTED, /Ashish was already selected/],
    ])('refuses to book an interview for a candidate who is %s', async (status, message) => {
      prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', fullName: 'Ashish', status, interviews: [] });

      await expect(
        service.scheduleInterview({ candidateId: 'cand-1', scheduledAt: '2026-12-22T05:00:00.000Z' }, 'hr-1'),
      ).rejects.toThrow(message);
      expect(prisma.interview.create).not.toHaveBeenCalled();
    });
  });
});
