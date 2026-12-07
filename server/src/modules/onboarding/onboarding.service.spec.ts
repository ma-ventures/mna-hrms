import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRole } from '../../core/decorators/roles.decorator.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import type { MailService } from '../../shared/mail/mail.service.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { OnboardingService } from './onboarding.service.js';

describe('OnboardingService learning progress', () => {
  let service: OnboardingService;
  let prisma: {
    inductionLearningState: {
      findUnique: ReturnType<typeof vi.fn>;
      upsert: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
  };
  let notificationsService: { notifyUser: ReturnType<typeof vi.fn> };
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
    };
    notificationsService = { notifyUser: vi.fn().mockResolvedValue({}) };
    mailService = {
      isConfigured: vi.fn().mockReturnValue(true),
      sendMail: vi.fn().mockResolvedValue({}),
    };
    service = new OnboardingService(
      prisma as unknown as PrismaService,
      notificationsService as unknown as NotificationsService,
      mailService as unknown as MailService,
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
