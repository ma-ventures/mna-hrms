import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRole } from '../../core/decorators/roles.decorator.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import type { MailService } from '../../shared/mail/mail.service.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { AuditService } from '../audit/audit.service.js';
import { isInductionComplete } from './induction-completion.js';
import { OnboardingService } from './onboarding.service.js';

describe('OnboardingService learning progress', () => {
  let service: OnboardingService;
  let prisma: {
    inductionLearningState: {
      findUnique: ReturnType<typeof vi.fn>;
      upsert: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
    user: { findUnique: ReturnType<typeof vi.fn> };
  };
  let notificationsService: { notifyUser: ReturnType<typeof vi.fn> };
  let auditService: { log: ReturnType<typeof vi.fn> };
  let mailService: {
    isConfigured: ReturnType<typeof vi.fn>;
    sendMail: ReturnType<typeof vi.fn>;
  };
  const user: AuthenticatedUser = {
    id: 'employee-1',
    email: 'employee@example.com',
    employeeId: 'EMP-001',
    name: 'Test Employee',
    role: AppRole.EMPLOYEE,
    permissions: [],
  };

  beforeEach(() => {
    prisma = {
      inductionLearningState: {
        findUnique: vi.fn(),
        upsert: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      user: { findUnique: vi.fn() },
    };
    notificationsService = { notifyUser: vi.fn().mockResolvedValue({}) };
    auditService = { log: vi.fn().mockResolvedValue({}) };
    mailService = {
      isConfigured: vi.fn().mockReturnValue(true),
      sendMail: vi.fn().mockResolvedValue({}),
    };
    service = new OnboardingService(
      prisma as unknown as PrismaService,
      notificationsService as unknown as NotificationsService,
      mailService as unknown as MailService,
      auditService as unknown as AuditService,
    );
  });

  it('loads progress only for the requested signed-in user', async () => {
    const saved = { state: { version: 1 }, updatedAt: new Date() };
    prisma.inductionLearningState.findUnique.mockResolvedValue(saved);

    await expect(service.getLearningState(user.id)).resolves.toEqual(saved);
    expect(prisma.inductionLearningState.findUnique).toHaveBeenCalledWith({
      where: { userId: user.id },
      select: { state: true, updatedAt: true },
    });
  });

  it('rejects malformed or oversized progress payloads', async () => {
    await expect(
      service.saveLearningState(user, {
        version: 3,
        chapters: {},
        attempts: [],
        welcomeVideoCompleted: false,
        welcomeVideoWatchedSeconds: 0,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.inductionLearningState.upsert).not.toHaveBeenCalled();
  });

  it('keeps progress monotonic and does not send notifications on ordinary saves', async () => {
    prisma.inductionLearningState.findUnique.mockResolvedValue({
      state: {
        version: 1,
        chapters: {
          '1': { readingStatus: 'read', completed: true, bestScore: 90 },
        },
        attempts: [],
        notificationsRead: [],
        welcomeVideoCompleted: false,
        welcomeVideoWatchedSeconds: 32,
      },
    });
    prisma.inductionLearningState.upsert.mockImplementation(async (args) => ({
      userId: user.id,
      state: args.update.state,
      updatedAt: new Date(),
    }));

    await service.saveLearningState(user, {
      version: 1,
      chapters: {
        '1': { readingStatus: 'not_started', completed: false, bestScore: 0 },
      },
      attempts: [],
      notificationsRead: [],
      welcomeVideoCompleted: false,
      welcomeVideoWatchedSeconds: 10,
    });

    const saved =
      prisma.inductionLearningState.upsert.mock.calls[0][0].update.state;
    expect(saved.chapters['1']).toMatchObject({
      readingStatus: 'read',
      completed: true,
      bestScore: 90,
    });
    expect(saved.welcomeVideoWatchedSeconds).toBe(32);
    expect(notificationsService.notifyUser).not.toHaveBeenCalled();
    expect(mailService.sendMail).not.toHaveBeenCalled();
  });

  it('notifies the employee by email and dashboard once when induction milestones complete', async () => {
    const completeChapters: Record<string, { completed: boolean }> = {};
    for (let chapterNumber = 1; chapterNumber <= 18; chapterNumber++) {
      completeChapters[String(chapterNumber)] = { completed: true };
    }
    completeChapters['21'] = { completed: true };
    const completeState = {
      version: 1,
      chapters: completeChapters,
      attempts: [],
      notificationsRead: [],
      welcomeVideoCompleted: true,
      welcomeVideoWatchedSeconds: 79,
    };
    prisma.inductionLearningState.findUnique.mockResolvedValue(null);
    prisma.inductionLearningState.upsert.mockResolvedValue({
      userId: user.id,
      state: completeState,
      updatedAt: new Date(),
    });
    prisma.inductionLearningState.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 0 });

    await service.saveLearningState(user, completeState);
    await service.saveLearningState(user, completeState);

    expect(notificationsService.notifyUser).toHaveBeenCalledTimes(2);
    expect(notificationsService.notifyUser).toHaveBeenNthCalledWith(
      1,
      user.id,
      expect.objectContaining({ type: 'INDUCTION_PROGRESS' }),
    );
    expect(mailService.sendMail).toHaveBeenCalledTimes(2);
    expect(mailService.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ to: user.email }),
    );
  });
});

describe('OnboardingService Super Admin induction override', () => {
  let service: OnboardingService;
  let prisma: {
    inductionLearningState: {
      findUnique: ReturnType<typeof vi.fn>;
      upsert: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    user: { findUnique: ReturnType<typeof vi.fn> };
  };
  let auditService: { log: ReturnType<typeof vi.fn> };
  const meta = { ipAddress: '10.0.0.1', userAgent: 'test' };

  beforeEach(() => {
    prisma = {
      inductionLearningState: {
        findUnique: vi.fn(),
        upsert: vi.fn().mockResolvedValue({}),
        update: vi.fn().mockResolvedValue({}),
      },
      user: { findUnique: vi.fn().mockResolvedValue({ id: 'lead-1', role: 'TEAM_LEADER' }) },
    };
    auditService = { log: vi.fn().mockResolvedValue({}) };
    service = new OnboardingService(
      prisma as unknown as PrismaService,
      { notifyUser: vi.fn() } as unknown as NotificationsService,
      { isConfigured: vi.fn(), sendMail: vi.fn() } as unknown as MailService,
      auditService as unknown as AuditService,
    );
  });

  it('reports the status from the saved state', async () => {
    prisma.inductionLearningState.findUnique.mockResolvedValueOnce(null);
    await expect(service.getInductionStatus('lead-1')).resolves.toEqual({ status: 'NOT_STARTED' });
    prisma.inductionLearningState.findUnique.mockResolvedValueOnce({ state: { welcomeVideoCompleted: false } });
    await expect(service.getInductionStatus('lead-1')).resolves.toEqual({ status: 'IN_PROGRESS' });
  });

  it('marks an unfinished induction complete, keeps existing progress and audits it', async () => {
    prisma.inductionLearningState.findUnique.mockResolvedValue({
      state: {
        version: 1,
        welcomeVideoCompleted: false,
        welcomeVideoWatchedSeconds: 40,
        attempts: [{ employeeId: 'lead-1', passed: true }],
        notificationsRead: [],
        chapters: { '1': { completed: true, completedAt: '2026-12-01T10:00:00.000Z', lastScore: 90 } },
      },
    });

    await expect(service.forceCompleteInduction('lead-1', 'admin-1', meta)).resolves.toEqual({ status: 'COMPLETE' });

    const written = prisma.inductionLearningState.upsert.mock.calls[0][0].update.state;
    expect(isInductionComplete(written)).toBe(true);
    expect(written.chapters['1']).toMatchObject({ completedAt: '2026-12-01T10:00:00.000Z', lastScore: 90 });
    // A passed Grand Final Quiz attempt comes first (the latest), so the result page shows it.
    expect(written.attempts).toHaveLength(2);
    expect(written.attempts[0]).toMatchObject({
      employeeId: 'lead-1',
      chapterNumber: 21,
      attemptNumber: 1,
      passed: true,
      score: 100,
      correctCount: 20,
      total: 20,
      passingMark: 16,
      manual: true,
    });
    expect(written.attempts[1]).toEqual({ employeeId: 'lead-1', passed: true });
    expect(written.welcomeVideoWatchedSeconds).toBe(40);
    expect(written.manualCompletion).toMatchObject({ byUserId: 'admin-1' });
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: 'admin-1',
        targetUserId: 'lead-1',
        actionType: 'EMPLOYEE_INDUCTION_FORCE_COMPLETED',
      }),
    );
  });

  it('creates a completed record for someone who never started', async () => {
    prisma.inductionLearningState.findUnique.mockResolvedValue(null);
    await service.forceCompleteInduction('lead-1', 'admin-1', meta);
    const created = prisma.inductionLearningState.upsert.mock.calls[0][0].create.state;
    expect(isInductionComplete(created)).toBe(true);
  });

  it('changes nothing when the induction is already complete', async () => {
    const done = {
      welcomeVideoCompleted: true,
      chapters: Object.fromEntries(
        [...Array.from({ length: 18 }, (_, i) => i + 1), 21].map((n) => [String(n), { completed: true }]),
      ),
    };
    prisma.inductionLearningState.findUnique.mockResolvedValue({ state: done });
    await expect(service.forceCompleteInduction('lead-1', 'admin-1', meta)).resolves.toEqual({ status: 'COMPLETE' });
    expect(prisma.inductionLearningState.upsert).not.toHaveBeenCalled();
    expect(auditService.log).not.toHaveBeenCalled();
  });

  it('refuses Super Admin and unknown users', async () => {
    prisma.user.findUnique.mockResolvedValueOnce({ id: 'sa', role: 'SUPER_ADMIN' });
    await expect(service.forceCompleteInduction('sa', 'admin-1', meta)).rejects.toBeInstanceOf(BadRequestException);
    prisma.user.findUnique.mockResolvedValueOnce(null);
    await expect(service.forceCompleteInduction('nobody', 'admin-1', meta)).rejects.toThrow('User not found');
    expect(prisma.inductionLearningState.upsert).not.toHaveBeenCalled();
  });

  it('marks the completion screen as seen once, keeping the rest of the state', async () => {
    const manual = { byUserId: 'admin-1', at: '2026-12-19T10:00:00.000Z' };
    prisma.inductionLearningState.findUnique.mockResolvedValueOnce({
      state: { version: 1, welcomeVideoCompleted: true, chapters: { '1': { completed: true } }, manualCompletion: manual },
    });
    await expect(service.markManualCompletionSeen('lead-1')).resolves.toEqual({ seen: true });
    const written = prisma.inductionLearningState.update.mock.calls[0][0];
    expect(written.where).toEqual({ userId: 'lead-1' });
    expect(written.data.state.chapters).toEqual({ '1': { completed: true } });
    expect(written.data.state.manualCompletion).toMatchObject({ ...manual, seenAt: expect.any(String) });

    prisma.inductionLearningState.findUnique.mockResolvedValueOnce({
      state: { manualCompletion: { ...manual, seenAt: '2026-12-19T11:00:00.000Z' } },
    });
    await expect(service.markManualCompletionSeen('lead-1')).resolves.toEqual({ seen: false });
    prisma.inductionLearningState.findUnique.mockResolvedValueOnce({ state: { welcomeVideoCompleted: true } });
    await expect(service.markManualCompletionSeen('lead-1')).resolves.toEqual({ seen: false });
    expect(prisma.inductionLearningState.update).toHaveBeenCalledTimes(1);
  });
});

describe('withInductionForcedComplete', () => {
  it('does not add another final quiz attempt when one was already passed', async () => {
    const { withInductionForcedComplete } = await import('./induction-completion.js');
    const passed = { id: 'a1', chapterNumber: 21, passed: true };
    const state = withInductionForcedComplete({ attempts: [passed] }, 'u1', 'admin-1', new Date());
    expect(state.attempts).toEqual([passed]);
  });
});
