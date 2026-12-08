import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sendNotification = vi.fn();
vi.mock('web-push', () => ({
  default: { setVapidDetails: vi.fn(), sendNotification: (...a: unknown[]) => sendNotification(...a) },
}));

const { PushService } = await import('./push.service.js');

const flush = () => new Promise((r) => setTimeout(r, 0));

function makePrisma(subs: { id: string; endpoint: string; p256dh: string; auth: string }[]) {
  return {
    pushSubscription: {
      findMany: vi.fn().mockResolvedValue(subs),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      upsert: vi.fn().mockResolvedValue({}),
    },
  };
}

describe('PushService', () => {
  const env = { ...process.env };
  beforeEach(() => {
    sendNotification.mockReset();
    process.env.VAPID_PUBLIC_KEY = 'pub';
    process.env.VAPID_PRIVATE_KEY = 'priv';
    process.env.PUSH_ENABLED = 'true';
  });
  afterEach(() => {
    process.env = { ...env };
  });

  it('stays off by default (PUSH_ENABLED not set), even with keys', async () => {
    delete process.env.PUSH_ENABLED;
    const prisma = makePrisma([{ id: '1', endpoint: 'https://p/1', p256dh: 'k', auth: 'a' }]);
    const svc = new PushService(prisma as never);
    svc.onModuleInit();
    svc.sendToUsers(['u1'], { title: 't', body: 'b' });
    await flush();
    expect(svc.isEnabled).toBe(false);
    expect(svc.publicKey).toBeNull();
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('stays off and sends nothing without VAPID keys', async () => {
    delete process.env.VAPID_PUBLIC_KEY;
    const prisma = makePrisma([{ id: '1', endpoint: 'https://p/1', p256dh: 'k', auth: 'a' }]);
    const svc = new PushService(prisma as never);
    svc.onModuleInit();
    svc.sendToUsers(['u1'], { title: 't', body: 'b' });
    await flush();
    expect(svc.isEnabled).toBe(false);
    expect(prisma.pushSubscription.findMany).not.toHaveBeenCalled();
  });

  it('sends to every device and removes subscriptions the push service says are gone', async () => {
    const prisma = makePrisma([
      { id: 'ok', endpoint: 'https://p/ok', p256dh: 'k', auth: 'a' },
      { id: 'gone', endpoint: 'https://p/gone', p256dh: 'k', auth: 'a' },
    ]);
    sendNotification.mockImplementation(async (sub: { endpoint: string }) => {
      if (sub.endpoint.endsWith('gone')) throw Object.assign(new Error('Gone'), { statusCode: 410 });
    });
    const svc = new PushService(prisma as never);
    svc.onModuleInit();
    svc.sendToUsers(['u1'], { title: 'Leave approved', body: 'Your leave was approved', link: '/leave', type: 'LEAVE_APPROVED', id: 'n-42' });
    await flush(); await flush();

    expect(sendNotification).toHaveBeenCalledTimes(2);
    const payload = JSON.parse(sendNotification.mock.calls[0][1]);
    // Own tag per notification, so two leave approvals don't replace each other in the tray.
    expect(payload).toMatchObject({ title: 'Leave approved', url: '/leave', tag: 'hrms-n-42' });
    // High urgency (no Doze batching) and a 72 h queue for phones that are off.
    expect(sendNotification.mock.calls[0][2]).toEqual({ TTL: 72 * 3600, urgency: 'high' });
    expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['gone'] } } });
  });

  it('never throws when the subscriptions table is missing', async () => {
    const prisma = makePrisma([]);
    prisma.pushSubscription.findMany.mockRejectedValue(new Error("Table 'push_subscriptions' doesn't exist"));
    const svc = new PushService(prisma as never);
    svc.onModuleInit();
    expect(() => svc.sendToUsers(['u1'], { title: 't', body: 'b' })).not.toThrow();
    await flush();
    expect(sendNotification).not.toHaveBeenCalled();
  });
});
