import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CandidateRecruitmentStatus, InterviewStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { MailService } from '../../shared/mail/mail.service.js';
import type { WhatsAppService } from '../notifications/whatsapp.service.js';
import { RecruitmentService } from './recruitment.service.js';

describe('RecruitmentService — interview tracker', () => {
  let service: RecruitmentService;
  let prisma: {
    interview: {
      findUnique: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    candidate: {
      findUnique: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    user: { findFirst: ReturnType<typeof vi.fn> };
  };
  let auditService: { log: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    prisma = {
      interview: {
        findUnique: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn((args) =>
          Promise.resolve({ id: 'iv-1', scheduledAt: new Date(args.data.scheduledAt), ...args.data }),
        ),
        update: vi.fn((args) =>
          Promise.resolve({
            id: args.where.id,
            scheduledAt: new Date('2026-12-20T05:00:00.000Z'),
            status: InterviewStatus.SCHEDULED,
            ...args.data,
          }),
        ),
      },
      candidate: {
        findUnique: vi.fn(),
        update: vi.fn().mockResolvedValue({}),
      },
      user: { findFirst: vi.fn().mockResolvedValue({ id: 'hr-1' }) },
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

  it('schedules an interview for an existing candidate', async () => {
    prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1' });

    const result = await service.scheduleInterview(
      { candidateId: 'cand-1', scheduledAt: '2026-12-20T05:00:00.000Z' },
      'hr-1',
    );

    expect(prisma.interview.create).toHaveBeenCalledOnce();
    expect(result.candidateId).toBe('cand-1');
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'CANDIDATE_INTERVIEW_SCHEDULED' }),
    );
  });

  it('advances an active candidate forward to the round when advanceStage is set', async () => {
    prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', status: CandidateRecruitmentStatus.HR_ROUND });

    await service.scheduleInterview(
      { candidateId: 'cand-1', scheduledAt: '2026-12-20T05:00:00.000Z', round: 'MR_ROUND', advanceStage: true },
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
    // Already SELECTED (terminal): an HR-round interview must not demote them.
    prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', status: CandidateRecruitmentStatus.SELECTED });

    await service.scheduleInterview(
      { candidateId: 'cand-1', scheduledAt: '2026-12-20T05:00:00.000Z', round: 'HR_ROUND', advanceStage: true },
      'hr-1',
    );

    expect(prisma.candidate.update).not.toHaveBeenCalled();
  });

  it('does not touch the stage when advanceStage is not set', async () => {
    prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', status: CandidateRecruitmentStatus.REGISTERED });

    await service.scheduleInterview(
      { candidateId: 'cand-1', scheduledAt: '2026-12-20T05:00:00.000Z', round: 'MR_ROUND' },
      'hr-1',
    );

    expect(prisma.candidate.update).not.toHaveBeenCalled();
  });

  it('rejects scheduling with neither a candidate id nor enough details to create one', async () => {
    await expect(
      service.scheduleInterview({ scheduledAt: '2026-12-20T05:00:00.000Z' }, 'hr-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('throws when scheduling against a missing candidate', async () => {
    prisma.candidate.findUnique.mockResolvedValue(null);
    await expect(
      service.scheduleInterview(
        { candidateId: 'nope', scheduledAt: '2026-12-20T05:00:00.000Z' },
        'hr-1',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('marks arrived, stamps arrivedAt and moves a REGISTERED candidate into the HR round', async () => {
    prisma.interview.findUnique.mockResolvedValue({
      id: 'iv-1',
      round: 'HR_ROUND',
      status: InterviewStatus.SCHEDULED,
      scheduledAt: new Date('2026-12-20T05:00:00.000Z'),
      candidate: { id: 'cand-1', status: CandidateRecruitmentStatus.REGISTERED },
    });
    prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', status: CandidateRecruitmentStatus.REGISTERED });

    await service.markArrivedAndStartHr('iv-1', 'hr-1');

    // updateInterview was called with ARRIVED and set arrivedAt
    const updateArg = prisma.interview.update.mock.calls[0][0];
    expect(updateArg.data.status).toBe(InterviewStatus.ARRIVED);
    expect(updateArg.data.arrivedAt).toBeInstanceOf(Date);

    expect(prisma.candidate.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'cand-1' },
        data: { status: CandidateRecruitmentStatus.HR_ROUND },
      }),
    );
  });

  it('moves a REGISTERED candidate straight to MR_ROUND when arriving for an MR-round interview', async () => {
    prisma.interview.findUnique.mockResolvedValue({
      id: 'iv-1b',
      round: 'MR_ROUND',
      status: InterviewStatus.SCHEDULED,
      scheduledAt: new Date('2026-12-20T05:00:00.000Z'),
      candidate: { id: 'cand-1', status: CandidateRecruitmentStatus.REGISTERED },
    });
    prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', status: CandidateRecruitmentStatus.REGISTERED });

    await service.markArrivedAndStartHr('iv-1b', 'hr-1');

    expect(prisma.candidate.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'cand-1' },
        data: { status: CandidateRecruitmentStatus.MR_ROUND },
      }),
    );
  });

  it('does not override a candidate already past the arrived round', async () => {
    prisma.interview.findUnique.mockResolvedValue({
      id: 'iv-2',
      round: 'HR_ROUND',
      status: InterviewStatus.SCHEDULED,
      scheduledAt: new Date('2026-12-20T05:00:00.000Z'),
      candidate: { id: 'cand-2', status: CandidateRecruitmentStatus.MR_ROUND },
    });
    prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-2', status: CandidateRecruitmentStatus.MR_ROUND });

    await service.markArrivedAndStartHr('iv-2', 'hr-1');
    expect(prisma.candidate.update).not.toHaveBeenCalled();
  });

  it('does not stamp arrivedAt for a no-show update', async () => {
    prisma.interview.findUnique.mockResolvedValue({
      id: 'iv-3',
      status: InterviewStatus.SCHEDULED,
      scheduledAt: new Date('2026-12-20T05:00:00.000Z'),
    });

    await service.updateInterview('iv-3', { status: InterviewStatus.NO_SHOW }, 'hr-1');
    const updateArg = prisma.interview.update.mock.calls[0][0];
    expect(updateArg.data.status).toBe(InterviewStatus.NO_SHOW);
    expect(updateArg.data.arrivedAt).toBeUndefined();
  });

  it('logs a distinct audit action per kind of change (status / reschedule / relink)', async () => {
    const base = {
      id: 'iv-4',
      candidateId: 'cand-1',
      status: InterviewStatus.SCHEDULED,
      scheduledAt: new Date('2026-12-20T05:00:00.000Z'),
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
    prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-9' });
    await service.updateInterview('iv-4', { candidateId: 'cand-9' }, 'hr-1');
    expect(auditService.log).toHaveBeenLastCalledWith(
      expect.objectContaining({ actionType: 'CANDIDATE_INTERVIEW_RELINKED' }),
    );
  });

  it('logs CANDIDATE_STAGE_ADVANCED with an arrival reason when arrival moves a candidate forward', async () => {
    prisma.interview.findUnique.mockResolvedValue({
      id: 'iv-5',
      round: 'HR_ROUND',
      status: InterviewStatus.SCHEDULED,
      scheduledAt: new Date('2026-12-20T05:00:00.000Z'),
      candidate: { id: 'cand-1', status: CandidateRecruitmentStatus.REGISTERED },
    });
    prisma.candidate.findUnique.mockResolvedValue({ id: 'cand-1', status: CandidateRecruitmentStatus.REGISTERED });

    await service.markArrivedAndStartHr('iv-5', 'hr-1');

    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        actionType: 'CANDIDATE_STAGE_ADVANCED',
        newValuePayload: expect.objectContaining({ reason: 'CANDIDATE_ARRIVED' }),
      }),
    );
  });
});
