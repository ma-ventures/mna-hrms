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

  it('marks arrived, stamps arrivedAt and moves a REGISTERED candidate into HR_ROUND', async () => {
    prisma.interview.findUnique.mockResolvedValue({
      id: 'iv-1',
      status: InterviewStatus.SCHEDULED,
      scheduledAt: new Date('2026-12-20T05:00:00.000Z'),
      candidate: { id: 'cand-1', status: CandidateRecruitmentStatus.REGISTERED },
    });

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

  it('does not override a candidate already past REGISTERED when marking arrived', async () => {
    prisma.interview.findUnique.mockResolvedValue({
      id: 'iv-2',
      status: InterviewStatus.SCHEDULED,
      scheduledAt: new Date('2026-12-20T05:00:00.000Z'),
      candidate: { id: 'cand-2', status: CandidateRecruitmentStatus.MR_ROUND },
    });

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
});
