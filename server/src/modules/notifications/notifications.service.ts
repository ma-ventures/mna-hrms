import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { APP_TIMEZONE } from '../../core/config/app.config.js';
import { Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { PushService } from './push.service.js';

export const APP_INSTALL_TYPE = 'APP_INSTALL';

export interface NotificationPayload {
  title: string;
  message: string;
  type?: string;
  link?: string;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  /**
   * One delivery route per notification. The open app asks for notifications
   * every 30 s; if this user's app asked within PUSH_SKIP_IF_POLLED_SECONDS
   * (default 45, longer than the poll gap), it will show the new one itself on its next check, so no
   * push is sent. Push only goes out when the app is closed or asleep.
   */
  private readonly lastPollAt = new Map<string, number>();

  private appIsPolling(userId: string): boolean {
    const raw = Number(process.env.PUSH_SKIP_IF_POLLED_SECONDS);
    const windowMs = (Number.isFinite(raw) && raw >= 0 ? raw : 45) * 1000;
    const last = this.lastPollAt.get(userId);
    return last !== undefined && Date.now() - last < windowMs;
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly pushService: PushService,
  ) {}

  async getMyNotifications(userId: string) {
    this.lastPollAt.set(userId, Date.now());
    try {
      const [items, unreadCount] = await Promise.all([
        this.prisma.portalNotification.findMany({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          take: 30,
        }),
        this.prisma.portalNotification.count({
          where: { userId, isRead: false },
        }),
      ]);

      return { items, unreadCount };
    } catch (err) {
      this.logger.warn(
        `Transient notification fetch failure for user ${userId}: ${(err as Error).message}`,
      );
      return { items: [], unreadCount: 0 };
    }
  }

  async markRead(userId: string, id: string) {
    await this.prisma.portalNotification.updateMany({
      where: { id, userId },
      data: { isRead: true },
    });
    return { success: true };
  }

  async markUnread(userId: string, id: string) {
    await this.prisma.portalNotification.updateMany({
      where: { id, userId },
      data: { isRead: false },
    });
    return { success: true };
  }

  /** Removes one of the user's own notifications (dismiss). */
  async remove(userId: string, id: string) {
    await this.prisma.portalNotification.deleteMany({ where: { id, userId } });
    return { success: true };
  }

  /** Removes all of the user's already-read notifications. */
  async clearRead(userId: string) {
    const res = await this.prisma.portalNotification.deleteMany({ where: { userId, isRead: true } });
    return { success: true, deleted: res.count };
  }

  async markAllRead(userId: string) {
    await this.prisma.portalNotification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true },
    });
    return { success: true };
  }

  async notifyUser(userId: string, payload: NotificationPayload) {
    try {
      const created = await this.prisma.portalNotification.create({
        data: {
          userId,
          title: payload.title,
          message: payload.message,
          type: payload.type || 'GENERAL',
          link: payload.link,
        },
      });
      if (!this.appIsPolling(userId)) {
        this.pushService.sendToUsers([userId], {
          title: payload.title,
          body: payload.message,
          link: payload.link,
          type: payload.type,
          id: created.id,
        });
      }
      return created;
    } catch (err: any) {
      this.logger.warn(`Failed to create notification for user ${userId}: ${err?.message}`);
      return null;
    }
  }

  /**
   * "Install the app" reminder for someone using HRMS in a phone browser. The
   * client asks at most once a day; this sends one only if the last one is
   * older than APP_INSTALL_REMINDER_DAYS (default 3; 0 turns reminders off).
   * In-app only: push goes to devices that already have the app.
   */
  async remindAppInstall(userId: string) {
    const raw = process.env.APP_INSTALL_REMINDER_DAYS?.trim();
    const days = raw !== undefined && raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : 3;
    if (days <= 0) return { sent: false };
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const recent = await this.prisma.portalNotification.findFirst({
      where: { userId, type: APP_INSTALL_TYPE, createdAt: { gte: since } },
      select: { id: true },
    });
    if (recent) return { sent: false };
    // Keep only the latest reminder in the list.
    await this.prisma.portalNotification.deleteMany({ where: { userId, type: APP_INSTALL_TYPE } });
    await this.prisma.portalNotification.create({
      data: {
        userId,
        type: APP_INSTALL_TYPE,
        title: 'Install the MA HRMS app',
        message: 'Add HRMS to your home screen: it opens in one tap, full screen, and can notify you about approvals and attendance.',
        link: '/dashboard?install=app',
      },
    });
    return { sent: true };
  }

  /** "Send a test" from the bell panel: in-app plus every device this user turned push on for. */
  async sendTest(userId: string) {
    const time = new Intl.DateTimeFormat('en-IN', { timeZone: APP_TIMEZONE, hour: 'numeric', minute: '2-digit' }).format(new Date());
    await this.notifyUser(userId, {
      title: 'Test notification',
      message: `Sent at ${time}. If this also appeared in your phone's or computer's notification bar, device alerts are working.`,
      type: 'GENERAL',
      link: '/dashboard',
    });
    return { sent: true, pushEnabled: this.pushService.isEnabled, devices: await this.pushService.deviceCount(userId) };
  }

  async notifyRoles(roles: Role[], payload: NotificationPayload) {
    try {
      const users = await this.prisma.user.findMany({
        where: {
          role: { in: roles },
          isArchived: false,
          employmentStatus: { in: ['ACTIVE', 'ON_NOTICE'] },
        },
        select: { id: true, email: true, name: true, role: true },
      });

      if (users.length === 0) return [];

      await this.prisma.portalNotification.createMany({
        data: users.map((u) => ({
          userId: u.id,
          title: payload.title,
          message: payload.message,
          type: payload.type || 'GENERAL',
          link: payload.link,
        })),
      });
      this.pushService.sendToUsers(
        users.map((u) => u.id),
        { title: payload.title, body: payload.message, link: payload.link, type: payload.type },
      );

      return users;
    } catch (err: any) {
      this.logger.warn(`Failed to notify roles ${roles.join(',')}: ${err?.message}`);
      return [];
    }
  }

  /**
   * Automatically delete old notifications older than NOTIFICATION_RETENTION_DAYS (default 14 days).
   */
  @Cron(process.env.CRON_NOTIFICATIONS_CLEANUP || '0 3 * * *', { timeZone: APP_TIMEZONE })
  async cleanupOldNotifications() {
    const retentionDays = Math.max(1, Number(process.env.NOTIFICATION_RETENTION_DAYS) || 14);
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);

    const deleted = await this.prisma.portalNotification.deleteMany({
      where: {
        createdAt: { lte: cutoff },
      },
    });

    if (deleted.count > 0) {
      this.logger.log(`Auto-deleted ${deleted.count} old notification(s) older than ${retentionDays} days.`);
      const admin = await this.prisma.user.findFirst({
        where: { role: { in: [Role.SUPER_ADMIN, Role.HR_ADMIN] }, isArchived: false },
        select: { id: true },
      });
      if (admin) {
        await this.auditService.log({
          actorUserId: admin.id,
          actionType: 'NOTIFICATIONS_AUTO_CLEANED',
          newValuePayload: {
            deletedCount: deleted.count,
            retentionDays,
            cutoff: cutoff.toISOString(),
          },
        });
      }
    }

    return { deletedCount: deleted.count };
  }
}
