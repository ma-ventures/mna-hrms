import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import webpush from 'web-push';
import { PrismaService } from '../../prisma/prisma.service.js';

export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushMessage {
  title: string;
  body: string;
  /** In-app path to open when the notification is tapped (e.g. /leave). */
  link?: string | null;
  /** Notification type (LEAVE_APPROVED, ...). */
  type?: string;
  /** The in-app notification's id: each one shows separately in the phone's notification bar. */
  id?: string;
}

/**
 * How long the push service keeps a message for a phone that's off or offline
 * (PUSH_TTL_HOURS, default 72). After that it's dropped; the in-app list still has it.
 */
const pushTtlSeconds = () => {
  const hours = Number(process.env.PUSH_TTL_HOURS);
  return Math.round((Number.isFinite(hours) && hours > 0 ? Math.min(hours, 672) : 72) * 3600);
};

/**
 * Web Push (browser + installed PWA notifications) via VAPID.
 *
 * Off by default. Needs PUSH_ENABLED=true plus VAPID_PUBLIC_KEY,
 * VAPID_PRIVATE_KEY and VAPID_SUBJECT in .env
 * (generate a pair with `npx web-push generate-vapid-keys`). Without them,
 * push is simply off and in-app notifications keep working.
 *
 * Sending never throws: a push failure must not break the action that
 * created the notification. Subscriptions the push service reports as gone
 * (404/410) are deleted.
 */
@Injectable()
export class PushService implements OnModuleInit {
  private readonly logger = new Logger(PushService.name);
  private enabled = false;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    // Off unless PUSH_ENABLED=true: the open app's 30 s polling delivers
    // notifications; push (alerts while HRMS is closed) is switched on later.
    if (process.env.PUSH_ENABLED?.trim().toLowerCase() !== 'true') {
      this.logger.log('Web Push: OFF (PUSH_ENABLED is not true)');
      return;
    }
    const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
    const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
    const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:hr@markanthony.in';
    if (!publicKey || !privateKey) {
      this.logger.log('Web Push: OFF (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY not set)');
      return;
    }
    try {
      webpush.setVapidDetails(subject, publicKey, privateKey);
      this.enabled = true;
      this.logger.log('Web Push: ON');
    } catch (err) {
      this.logger.error(`Web Push: invalid VAPID keys: ${(err as Error).message}`);
    }
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  get publicKey(): string | null {
    return this.enabled ? process.env.VAPID_PUBLIC_KEY!.trim() : null;
  }

  async subscribe(userId: string, sub: PushSubscriptionInput, userAgent?: string) {
    // An endpoint belongs to one browser install; if someone else signs in on
    // that device, the subscription moves to them.
    await this.prisma.pushSubscription.upsert({
      where: { endpoint: sub.endpoint },
      create: {
        userId,
        endpoint: sub.endpoint,
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
        userAgent: userAgent?.slice(0, 255),
      },
      update: {
        userId,
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
        userAgent: userAgent?.slice(0, 255),
      },
    });
    return { success: true };
  }

  /** How many devices this user has push turned on for (0 if the table isn't there). */
  async deviceCount(userId: string): Promise<number> {
    return this.prisma.pushSubscription.count({ where: { userId } }).catch(() => 0);
  }

  async unsubscribe(userId: string, endpoint: string) {
    await this.prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
    return { success: true };
  }

  /** Fire-and-forget: send to every device of these users. */
  sendToUsers(userIds: string[], message: PushMessage): void {
    if (!this.enabled || userIds.length === 0) return;
    void this.deliver(userIds, message).catch((err) =>
      this.logger.warn(`Web Push delivery failed: ${(err as Error).message}`),
    );
  }

  private async deliver(userIds: string[], message: PushMessage) {
    let subs: { id: string; endpoint: string; p256dh: string; auth: string }[];
    try {
      subs = await this.prisma.pushSubscription.findMany({
        where: { userId: { in: userIds } },
        select: { id: true, endpoint: true, p256dh: true, auth: true },
      });
    } catch (err) {
      // e.g. the push_subscriptions table hasn't been created yet.
      this.logger.warn(`Web Push: could not load subscriptions: ${(err as Error).message}`);
      return;
    }
    if (subs.length === 0) return;

    const payload = JSON.stringify({
      title: message.title,
      body: message.body,
      url: message.link || '/',
      // A tag per notification: a new one never replaces an earlier one still in the tray.
      tag: message.id ? `hrms-${message.id}` : undefined,
    });

    const gone: string[] = [];
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            payload,
            // urgency high = delivered right away even when the phone is idle/asleep
            // (Android Doze otherwise batches normal pushes for hours).
            { TTL: pushTtlSeconds(), urgency: 'high' },
          );
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) gone.push(s.id);
          else this.logger.warn(`Web Push to one device failed (${status ?? 'no status'}): ${(err as Error).message}`);
        }
      }),
    );
    if (gone.length) {
      await this.prisma.pushSubscription.deleteMany({ where: { id: { in: gone } } }).catch(() => {});
    }
  }
}
