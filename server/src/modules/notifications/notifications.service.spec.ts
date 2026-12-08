import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_INSTALL_TYPE, NotificationsService } from './notifications.service.js';

describe('NotificationsService.remindAppInstall', () => {
  let prisma: { portalNotification: { findFirst: any; deleteMany: any; create: any } };
  let service: NotificationsService;
  const saved = process.env.APP_INSTALL_REMINDER_DAYS;

  beforeEach(() => {
    prisma = {
      portalNotification: {
        findFirst: vi.fn().mockResolvedValue(null),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        create: vi.fn().mockResolvedValue({}),
      },
    };
    service = new NotificationsService(prisma as any, {} as any, { sendToUsers: vi.fn() } as any);
    delete process.env.APP_INSTALL_REMINDER_DAYS;
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.APP_INSTALL_REMINDER_DAYS;
    else process.env.APP_INSTALL_REMINDER_DAYS = saved;
  });

  it('sends one when none is recent, replacing the old reminder', async () => {
    expect(await service.remindAppInstall('u1')).toEqual({ sent: true });
    expect(prisma.portalNotification.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1', type: APP_INSTALL_TYPE } });
    const data = prisma.portalNotification.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ userId: 'u1', type: APP_INSTALL_TYPE, link: '/dashboard?install=app' });
  });

  it('looks back APP_INSTALL_REMINDER_DAYS (default 3) and skips if one was sent', async () => {
    prisma.portalNotification.findFirst.mockResolvedValue({ id: 'n1' });
    const before = Date.now();
    expect(await service.remindAppInstall('u1')).toEqual({ sent: false });
    const since: Date = prisma.portalNotification.findFirst.mock.calls[0][0].where.createdAt.gte;
    expect(Math.round((before - since.getTime()) / 86_400_000)).toBe(3);
    expect(prisma.portalNotification.create).not.toHaveBeenCalled();
  });

  it('APP_INSTALL_REMINDER_DAYS=0 turns reminders off', async () => {
    process.env.APP_INSTALL_REMINDER_DAYS = '0';
    expect(await service.remindAppInstall('u1')).toEqual({ sent: false });
    expect(prisma.portalNotification.findFirst).not.toHaveBeenCalled();
  });
});
