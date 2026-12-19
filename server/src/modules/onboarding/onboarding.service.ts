import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import { MailService } from '../../shared/mail/mail.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { RequestMeta } from '../auth/auth.service.js';
import {
  hasUnseenManualCompletion,
  isInductionComplete,
  withInductionForcedComplete,
} from './induction-completion.js';

/** Where someone is with the induction, as a Super Admin sees it on their profile. */
export type InductionStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETE';

const LEARNING_CHAPTER_NUMBERS = Array.from(
  { length: 18 },
  (_, index) => index + 1,
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function latestTimestamp(first: unknown, second: unknown): string | undefined {
  const firstValue = typeof first === 'string' ? first : undefined;
  const secondValue = typeof second === 'string' ? second : undefined;
  if (!firstValue) return secondValue;
  if (!secondValue) return firstValue;
  return firstValue > secondValue ? firstValue : secondValue;
}

function earliestTimestamp(
  first: unknown,
  second: unknown,
): string | undefined {
  const firstValue = typeof first === 'string' ? first : undefined;
  const secondValue = typeof second === 'string' ? second : undefined;
  if (!firstValue) return secondValue;
  if (!secondValue) return firstValue;
  return firstValue < secondValue ? firstValue : secondValue;
}

function mergeChapterRecord(
  existing: unknown,
  incoming: unknown,
): Record<string, unknown> {
  const previous = isRecord(existing) ? existing : {};
  const next = isRecord(incoming) ? incoming : {};
  const readingRank: Record<string, number> = {
    not_started: 0,
    reading: 1,
    read: 2,
  };
  const oldReadingStatus =
    typeof previous.readingStatus === 'string'
      ? previous.readingStatus
      : 'not_started';
  const newReadingStatus =
    typeof next.readingStatus === 'string' ? next.readingStatus : 'not_started';

  return {
    ...previous,
    ...next,
    readingStatus:
      (readingRank[oldReadingStatus] ?? 0) >
      (readingRank[newReadingStatus] ?? 0)
        ? oldReadingStatus
        : newReadingStatus,
    readingCompletedAt:
      earliestTimestamp(previous.readingCompletedAt, next.readingCompletedAt) ??
      null,
    completed: previous.completed === true || next.completed === true,
    completedAt:
      earliestTimestamp(previous.completedAt, next.completedAt) ?? null,
    lastAccessedAt:
      latestTimestamp(previous.lastAccessedAt, next.lastAccessedAt) ?? null,
    lastScore:
      typeof next.lastAccessedAt === 'string' &&
      (typeof previous.lastAccessedAt !== 'string' ||
        next.lastAccessedAt >= previous.lastAccessedAt)
        ? typeof next.lastScore === 'number'
          ? next.lastScore
          : 0
        : typeof previous.lastScore === 'number'
          ? previous.lastScore
          : 0,
    bestScore: Math.max(
      typeof previous.bestScore === 'number' ? previous.bestScore : 0,
      typeof next.bestScore === 'number' ? next.bestScore : 0,
    ),
  };
}

function mergeLearningState(
  existing: unknown,
  incoming: unknown,
): Prisma.InputJsonValue {
  const previous: Record<string, unknown> = isRecord(existing) ? existing : {};
  const next: Record<string, unknown> = isRecord(incoming) ? incoming : {};
  const oldChapters = isRecord(previous.chapters) ? previous.chapters : {};
  const newChapters = isRecord(next.chapters) ? next.chapters : {};
  const chapters: Record<string, unknown> = {};

  for (const chapterNumber of new Set([
    ...Object.keys(oldChapters),
    ...Object.keys(newChapters),
  ])) {
    chapters[chapterNumber] = mergeChapterRecord(
      oldChapters[chapterNumber],
      newChapters[chapterNumber],
    );
  }

  const oldAttempts = Array.isArray(previous.attempts) ? previous.attempts : [];
  const newAttempts = Array.isArray(next.attempts) ? next.attempts : [];
  const attempts = new Map<string, unknown>();
  for (const attempt of [...oldAttempts, ...newAttempts]) {
    if (isRecord(attempt) && typeof attempt.id === 'string') {
      attempts.set(attempt.id, attempt);
    }
  }

  const notificationsRead = Array.from(
    new Set([
      ...(Array.isArray(previous.notificationsRead)
        ? previous.notificationsRead.filter(
            (id): id is string => typeof id === 'string',
          )
        : []),
      ...(Array.isArray(next.notificationsRead)
        ? next.notificationsRead.filter(
            (id): id is string => typeof id === 'string',
          )
        : []),
    ]),
  );
  const oldWatched =
    typeof previous.welcomeVideoWatchedSeconds === 'number'
      ? previous.welcomeVideoWatchedSeconds
      : 0;
  const newWatched =
    typeof next.welcomeVideoWatchedSeconds === 'number'
      ? next.welcomeVideoWatchedSeconds
      : 0;

  return {
    ...previous,
    ...next,
    version: 1,
    chapters,
    attempts: Array.from(attempts.values())
      .sort((first, second) => {
        const firstAt =
          isRecord(first) && typeof first.attemptedAt === 'string'
            ? first.attemptedAt
            : '';
        const secondAt =
          isRecord(second) && typeof second.attemptedAt === 'string'
            ? second.attemptedAt
            : '';
        return secondAt.localeCompare(firstAt);
      })
      .slice(0, 500),
    notificationsRead,
    welcomeVideoCompleted:
      previous.welcomeVideoCompleted === true ||
      next.welcomeVideoCompleted === true,
    welcomeVideoCompletedAt:
      earliestTimestamp(
        previous.welcomeVideoCompletedAt,
        next.welcomeVideoCompletedAt,
      ) ?? null,
    welcomeVideoWatchedSeconds: Math.max(oldWatched, newWatched),
  } as Prisma.InputJsonValue;
}

function isWelcomeVideoComplete(state: unknown): boolean {
  return isRecord(state) && state.welcomeVideoCompleted === true;
}

@Injectable()
export class OnboardingService {
  private readonly logger = new Logger(OnboardingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    private readonly mailService: MailService,
    private readonly auditService: AuditService,
  ) {}

  /** The induction status of any user, for the Super Admin's profile view. */
  async getInductionStatus(userId: string): Promise<{ status: InductionStatus }> {
    const saved = await this.prisma.inductionLearningState.findUnique({
      where: { userId },
      select: { state: true },
    });
    if (!saved) return { status: 'NOT_STARTED' };
    return { status: isInductionComplete(saved.state) ? 'COMPLETE' : 'IN_PROGRESS' };
  }

  /**
   * Emergency override, Super Admin only: marks a person's whole induction as passed,
   * so they are no longer held on it. Keeps their own progress, records who did it in
   * the state and in the audit log, and sends no "induction completed" message.
   */
  async forceCompleteInduction(
    targetUserId: string,
    actorUserId: string,
    meta: RequestMeta,
  ): Promise<{ status: InductionStatus }> {
    const target = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, role: true },
    });
    if (!target) throw new NotFoundException('User not found');
    if (target.role === 'SUPER_ADMIN') {
      throw new BadRequestException('Super Admin does not take the induction.');
    }

    const existing = await this.prisma.inductionLearningState.findUnique({
      where: { userId: targetUserId },
      select: { state: true },
    });
    if (existing && isInductionComplete(existing.state)) return { status: 'COMPLETE' };

    const now = new Date();
    const state = withInductionForcedComplete(existing?.state ?? null, targetUserId, actorUserId, now) as Prisma.InputJsonValue;
    await this.prisma.inductionLearningState.upsert({
      where: { userId: targetUserId },
      update: { state, completionNotifiedAt: now },
      create: { userId: targetUserId, state, completionNotifiedAt: now },
    });

    await this.auditService.log({
      actorUserId,
      targetUserId,
      actionType: 'EMPLOYEE_INDUCTION_FORCE_COMPLETED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      oldValuePayload: { status: existing ? 'IN_PROGRESS' : 'NOT_STARTED' },
      newValuePayload: { status: 'COMPLETE' },
    });

    return { status: 'COMPLETE' };
  }

  /**
   * The signed-in person has seen the "induction completed" screen that follows a
   * Super Admin's override, so it is not shown again. Does nothing otherwise.
   */
  async markManualCompletionSeen(userId: string): Promise<{ seen: boolean }> {
    const saved = await this.prisma.inductionLearningState.findUnique({
      where: { userId },
      select: { state: true },
    });
    if (!saved || !hasUnseenManualCompletion(saved.state) || !isRecord(saved.state)) {
      return { seen: false };
    }
    const manualCompletion = saved.state.manualCompletion as Record<string, unknown>;
    const state = {
      ...saved.state,
      manualCompletion: { ...manualCompletion, seenAt: new Date().toISOString() },
    } as Prisma.InputJsonValue;
    await this.prisma.inductionLearningState.update({ where: { userId }, data: { state } });
    return { seen: true };
  }

  async getLearningState(userId: string) {
    const saved = await this.prisma.inductionLearningState.findUnique({
      where: { userId },
      select: { state: true, updatedAt: true },
    });

    return {
      state: saved?.state ?? null,
      updatedAt: saved?.updatedAt ?? null,
    };
  }

  async saveLearningState(
    user: AuthenticatedUser,
    state: Record<string, unknown>,
  ) {
    const serialized = JSON.stringify(state);
    if (
      state.version !== 1 ||
      !isRecord(state.chapters) ||
      !Array.isArray(state.attempts) ||
      typeof state.welcomeVideoCompleted !== 'boolean' ||
      typeof state.welcomeVideoWatchedSeconds !== 'number' ||
      !Number.isFinite(state.welcomeVideoWatchedSeconds) ||
      state.welcomeVideoWatchedSeconds < 0 ||
      state.welcomeVideoWatchedSeconds > 60 * 60 ||
      !state.attempts.every(
        (attempt) => isRecord(attempt) && attempt.employeeId === user.id,
      ) ||
      !serialized ||
      serialized.length > 1_000_000
    ) {
      throw new BadRequestException(
        'The induction progress payload is invalid.',
      );
    }

    const inputState = JSON.parse(serialized) as Prisma.InputJsonValue;
    const existing = await this.prisma.inductionLearningState.findUnique({
      where: { userId: user.id },
      select: { state: true },
    });
    const mergedState = mergeLearningState(existing?.state ?? null, inputState);
    const saved = await this.prisma.inductionLearningState.upsert({
      where: { userId: user.id },
      update: { state: mergedState },
      create: { userId: user.id, state: mergedState },
    });

    if (isWelcomeVideoComplete(saved.state)) {
      const claim = await this.prisma.inductionLearningState.updateMany({
        where: { userId: user.id, welcomeSessionNotifiedAt: null },
        data: { welcomeSessionNotifiedAt: new Date() },
      });
      if (claim.count > 0) {
        await this.sendMilestoneNotification(
          user,
          'Welcome session complete',
          'You completed the MA Ventures welcome session. Your induction handbook is ready.',
        );
      }
    }

    if (isInductionComplete(saved.state)) {
      const claim = await this.prisma.inductionLearningState.updateMany({
        where: { userId: user.id, completionNotifiedAt: null },
        data: { completionNotifiedAt: new Date() },
      });
      if (claim.count > 0) {
        await this.sendMilestoneNotification(
          user,
          'Induction completed',
          'Congratulations! You completed all induction chapters and the final assessment.',
        );
      }
    }

    return { state: saved.state, updatedAt: saved.updatedAt };
  }

  private async sendMilestoneNotification(
    user: AuthenticatedUser,
    title: string,
    message: string,
  ) {
    await this.notificationsService.notifyUser(user.id, {
      title,
      message,
      type: 'INDUCTION_PROGRESS',
      link: '/induction',
    });

    if (!user.email) {
      this.logger.warn(
        `Skipped induction milestone email for user ${user.id}: email is missing.`,
      );
      return;
    }
    if (!this.mailService.isConfigured()) {
      this.logger.warn(
        `Skipped induction milestone email for user ${user.id}: SMTP is not configured.`,
      );
      return;
    }

    void this.mailService
      .sendMail({
        to: user.email,
        subject: `MA Ventures Induction: ${title}`,
        text: `${user.name},\n\n${message}\n\nYou can view your induction progress from the HRMS dashboard.\n\nMA Ventures HR`,
      })
      .catch((error: unknown) => {
        this.logger.error(
          `Failed to send induction milestone email for user ${user.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
  }

  /**
   * Retrieves employee induction details
   */
  async getEmployeeInduction(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        employee: {
          include: {
            department: true,
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('Employee profile not found');
    }

    return {
      id: user.id,
      employeeCode: user.employeeId || 'MA-2026-089',
      fullName: user.name,
      department:
        user.employee?.department?.name || 'Real Estate Advisory & Investments',
      designation: user.employee?.jobTitle || 'Senior Investment Advisor',
      joiningDate: user.dateOfJoining
        ? user.dateOfJoining.toLocaleDateString('en-GB', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
          })
        : '10 Feb 2026',
      email: user.email,
      profileImage:
        'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=250',
    };
  }

  /**
   * Retrieves all 7 core sessions with chapter IDs and calculated completion status
   */
  async getInductionSessions(userId: string) {
    const employee = await this.getEmployeeInduction(userId);
    const sessions = await this.prisma.inductionSession.findMany({
      orderBy: { orderIndex: 'asc' },
      include: {
        chapters: {
          orderBy: { orderIndex: 'asc' },
          include: {
            progress: {
              where: { userId: employee.id },
            },
          },
        },
      },
    });

    return sessions.map((s) => {
      const chapterIds = s.chapters.map((c) => c.id);
      const totalChaps = s.chapters.length;
      let completedChaps = 0;
      let inProgressChaps = 0;

      s.chapters.forEach((c) => {
        const prog = c.progress[0];
        if (prog?.status === 'COMPLETED') completedChaps++;
        else if (prog?.status === 'IN_PROGRESS') inProgressChaps++;
      });

      let status = 'not_started';
      let progressPercentage = 0;

      if (totalChaps > 0) {
        progressPercentage = Math.round((completedChaps / totalChaps) * 100);
        if (completedChaps === totalChaps) {
          status = 'completed';
        } else if (completedChaps > 0 || inProgressChaps > 0) {
          status = 'in_progress';
        }
      }

      if (s.sessionNumber === 7 && completedChaps === 0) {
        status = 'locked';
      }

      return {
        id: s.id,
        sessionNumber: s.sessionNumber,
        title: s.title,
        subtitle: s.subtitle,
        description: s.description,
        chapterStart: s.chapterStart,
        chapterEnd: s.chapterEnd,
        estimatedDuration: s.estimatedDuration,
        status,
        progressPercentage,
        chapterIds,
      };
    });
  }

  /**
   * Retrieves all 22 chapters with individual user progress
   */
  async getInductionChapters(userId: string) {
    const employee = await this.getEmployeeInduction(userId);
    const chapters = await this.prisma.inductionChapter.findMany({
      orderBy: { orderIndex: 'asc' },
      include: {
        progress: {
          where: { userId: employee.id },
        },
      },
    });

    return chapters.map((c) => {
      const prog = c.progress[0];
      const rawStatus =
        prog?.status?.toLowerCase() ||
        (c.isResource ? 'locked' : 'not_started');
      const progressPercentage =
        prog?.progressPercentage ?? (rawStatus === 'completed' ? 100 : 0);

      return {
        id: c.id,
        chapterNumber: c.chapterNumber,
        title: c.title,
        description: c.description,
        sessionId: c.sessionId,
        estimatedDuration: c.estimatedDuration,
        status: rawStatus,
        progressPercentage,
        isAssessment: c.isAssessment,
        isResource: c.isResource,
      };
    });
  }

  /**
   * Dynamically calculates induction metrics from live progress records
   */
  async getInductionProgress(userId: string) {
    const employee = await this.getEmployeeInduction(userId);
    const chapters = await this.getInductionChapters(employee.id);
    const sessions = await this.getInductionSessions(employee.id);

    const totalChapters = chapters.length;
    const completedChapters = chapters.filter(
      (c) => c.status === 'completed',
    ).length;
    const completedSessions = sessions.filter(
      (s) => s.status === 'completed',
    ).length;
    const totalSessions = sessions.length;

    const overallPercentage = Math.round(
      (completedChapters / totalChapters) * 100,
    );

    const nextChapter =
      chapters.find((c) => c.status !== 'completed' && !c.isResource) ||
      chapters[0];
    const currentSessionId = nextChapter
      ? nextChapter.sessionId
      : sessions[0].id;

    let status = 'Not Started';
    if (completedChapters === totalChapters) status = 'Completed';
    else if (completedChapters > 0) status = 'In Progress';

    return {
      employeeId: employee.id,
      totalChapters,
      completedChapters,
      overallPercentage,
      currentSessionId,
      currentChapterId: nextChapter.id,
      lastAccessedAt: 'Today, 11:20 AM',
      completedSessions,
      totalSessions,
      remainingDuration: '1 hour 57 minutes',
      status,
    };
  }

  /**
   * Retrieves active announcements / reminders
   */
  async getNotifications(userId: string) {
    const notifications = await this.prisma.inductionNotification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });

    return notifications.map((n) => ({
      id: n.id,
      title: n.title,
      message: n.message,
      type: n.type,
      timestamp: '15 mins ago',
      read: n.read,
      actionLabel: n.actionLabel || undefined,
      actionRoute: n.actionRoute || undefined,
    }));
  }

  /**
   * Marks a notification as read
   */
  async markNotificationRead(id: string, userId: string) {
    await this.prisma.inductionNotification.updateMany({
      where: { id, userId },
      data: { read: true },
    });
    return { success: true };
  }

  /**
   * Updates chapter progress dynamically (e.g. marking complete)
   */
  async updateChapterProgress(
    chapterId: string,
    status: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'LOCKED',
    userId: string,
    progressPercentage = 100,
  ) {
    const employee = await this.getEmployeeInduction(userId);
    const chapter = await this.prisma.inductionChapter.findUnique({
      where: { id: chapterId },
    });

    if (!chapter) {
      throw new NotFoundException(`Chapter ${chapterId} not found`);
    }

    const updated = await this.prisma.inductionProgress.upsert({
      where: {
        userId_chapterId: {
          userId: employee.id,
          chapterId,
        },
      },
      update: {
        status,
        progressPercentage,
        lastAccessedAt: new Date(),
        completedAt: status === 'COMPLETED' ? new Date() : null,
      },
      create: {
        userId: employee.id,
        chapterId,
        status,
        progressPercentage,
        completedAt: status === 'COMPLETED' ? new Date() : null,
      },
    });

    return updated;
  }
}
