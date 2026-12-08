import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { APP_TIMEZONE } from '../../core/config/app.config.js';
import { Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { PushService } from './push.service.js';

export interface NotificationPayload {
  title: string;
  message: string;
  type?: string;
  link?: string;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly pushService: PushService,
  ) {}

  async getMyNotifications(userId: string) {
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
      this.pushService.sendToUsers([userId], {
        title: payload.title,
        body: payload.message,
        link: payload.link,
        type: payload.type,
      });
      return created;
    } catch (err: any) {
      this.logger.warn(`Failed to create notification for user ${userId}: ${err?.message}`);
      return null;
    }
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
