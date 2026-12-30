import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService, SessionRefusedError } from './auth-session.service.js';

const h = (t: string) => createHash('sha256').update(t).digest('hex');
const future = () => new Date(Date.now() + 86_400_000);

function makePrisma(session: Record<string, unknown> | null) {
  return {
    authSession: {
      create: vi.fn().mockResolvedValue({}),
      findFirst: vi.fn().mockResolvedValue(session),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue({}),
      delete: vi.fn().mockResolvedValue({}),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      count: vi.fn().mockResolvedValue(1),
    },
  };
}

describe('AuthSessionService', () => {
  it('rotates a live session to the new token and keeps the old one as previous', async () => {
    const prisma = makePrisma({ id: 's1', tokenHash: h('old'), prevTokenHash: null, rotatedAt: null, expiresAt: future() });
    const svc = new AuthSessionService(prisma as never);
    await expect(svc.rotate('u1', 'old', 'new')).resolves.toBe(true);
    expect(prisma.authSession.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 's1' }, data: expect.objectContaining({ tokenHash: h('new'), prevTokenHash: h('old') }) }),
    );
  });

  it('accepts the previous token within the grace window (two tabs refreshing at once)', async () => {
    const prisma = makePrisma({ id: 's1', tokenHash: h('tabA'), prevTokenHash: h('old'), rotatedAt: new Date(), expiresAt: future() });
    const svc = new AuthSessionService(prisma as never);
    await expect(svc.rotate('u1', 'old', 'tabB')).resolves.toBe(true);
    // Tab A's token stays valid as "previous".
    expect(prisma.authSession.update.mock.calls[0][0].data).toMatchObject({ tokenHash: h('tabB'), prevTokenHash: h('tabA') });
  });

  it('refuses an old token reused long after rotation and ends that session', async () => {
    const prisma = makePrisma({ id: 's1', tokenHash: h('cur'), prevTokenHash: h('old'), rotatedAt: new Date(Date.now() - 10 * 60_000), expiresAt: future() });
    const svc = new AuthSessionService(prisma as never);
    await expect(svc.rotate('u1', 'old', 'x')).rejects.toMatchObject({ reason: 'replaced' });
    expect(prisma.authSession.delete).toHaveBeenCalledWith({ where: { id: 's1' } });
  });

  it('reports expired and unknown sessions with a reason', async () => {
    const expired = new AuthSessionService(makePrisma({ id: 's', tokenHash: h('t'), expiresAt: new Date(Date.now() - 1000) }) as never);
    await expect(expired.rotate('u1', 't', 'n')).rejects.toBeInstanceOf(SessionRefusedError);
    await expect(expired.rotate('u1', 't', 'n')).rejects.toMatchObject({ reason: 'expired' });
    const unknown = new AuthSessionService(makePrisma(null) as never);
    await expect(unknown.rotate('u1', 't', 'n')).rejects.toMatchObject({ reason: 'signed-out' });
  });

  it('falls back (returns false) when the auth_sessions table does not exist yet', async () => {
    const prisma = makePrisma(null);
    const missing = Object.assign(new Error("The table `auth_sessions` does not exist"), { code: 'P2021' });
    prisma.authSession.create.mockRejectedValue(missing);
    prisma.authSession.findFirst.mockRejectedValue(missing);
    const svc = new AuthSessionService(prisma as never);
    await expect(svc.create('u1', 't', {})).resolves.toBe(false);
    await expect(svc.rotate('u1', 't', 'n')).resolves.toBe(false);
  });

  it('still throws unrelated database errors', async () => {
    const prisma = makePrisma(null);
    prisma.authSession.create.mockRejectedValue(new Error('connection lost'));
    await expect(new AuthSessionService(prisma as never).create('u1', 't', {})).rejects.toThrow('connection lost');
  });

  describe('devicesInUse', () => {
    const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
    const row = (token: string, prev: string | null = null) => ({
      tokenHash: h(token),
      prevTokenHash: prev && h(prev),
      userAgent: chrome,
      createdAt: new Date('2026-12-30T04:35:00Z'),
    });

    it('names the other devices without their IP or raw user agent', async () => {
      const prisma = makePrisma(null);
      prisma.authSession.findMany.mockResolvedValue([row('a')]);
      const devices = await new AuthSessionService(prisma as never).devicesInUse('u1');
      expect(devices).toEqual([{ device: 'Chrome on Windows', signedInAt: new Date('2026-12-30T04:35:00Z') }]);
      const { where } = prisma.authSession.findMany.mock.calls[0][0];
      expect(where.userId).toBe('u1');
      expect(Date.now() - where.lastUsedAt.gte.getTime()).toBeGreaterThanOrEqual(20 * 60_000);
    });

    it("leaves out the asking browser's own session, by its current or previous token", async () => {
      const prisma = makePrisma(null);
      prisma.authSession.findMany.mockResolvedValue([row('mine'), row('newer', 'mine'), row('other')]);
      await expect(new AuthSessionService(prisma as never).devicesInUse('u1', 'mine')).resolves.toHaveLength(1);
    });

    it('reports none while the auth_sessions table does not exist', async () => {
      const prisma = makePrisma(null);
      prisma.authSession.findMany.mockRejectedValue(Object.assign(new Error('missing'), { code: 'P2021' }));
      await expect(new AuthSessionService(prisma as never).devicesInUse('u1')).resolves.toEqual([]);
    });
  });

  describe('single-device sign-in', () => {
    it('a new sign-in ends the other sessions', async () => {
      const prisma = makePrisma(null);
      prisma.authSession.deleteMany.mockResolvedValue({ count: 1 });
      const svc = new AuthSessionService(prisma as never);
      await svc.endOthers('u1', 'new-session');
      expect(prisma.authSession.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1', id: { not: 'new-session' } } });
    });

    it('the replaced device is told it signed in elsewhere; a password reset clears that note', async () => {
      const prisma = makePrisma(null);
      prisma.authSession.deleteMany.mockResolvedValue({ count: 1 });
      const svc = new AuthSessionService(prisma as never);
      await svc.endOthers('u1', 'pc');
      await expect(svc.rotate('u1', 'phone-token', 'x')).rejects.toMatchObject({ reason: 'other-device' });
      await svc.endAll('u1');
      await expect(svc.rotate('u1', 'phone-token', 'x')).rejects.toMatchObject({ reason: 'signed-out' });
    });

    it('after a server restart, a newer sign-in still explains the sign-out', async () => {
      const prisma = makePrisma(null);
      prisma.authSession.count.mockResolvedValue(1); // a session created after this token
      const svc = new AuthSessionService(prisma as never);
      await expect(svc.rotate('u1', 'phone-token', 'x', new Date(Date.now() - 60_000))).rejects.toMatchObject({
        reason: 'other-device',
      });
      prisma.authSession.count.mockResolvedValue(0);
      await expect(svc.rotate('u1', 'phone-token', 'x', new Date())).rejects.toMatchObject({ reason: 'signed-out' });
    });

    it('a sign-in with no other sessions does not mark anyone as replaced', async () => {
      const prisma = makePrisma(null);
      const svc = new AuthSessionService(prisma as never);
      await svc.endOthers('u1', 'only');
      await expect(svc.rotate('u1', 'stale', 'x')).rejects.toMatchObject({ reason: 'signed-out' });
    });

    it('isActive follows the session row, and stays permissive without the table', async () => {
      const prisma = makePrisma(null);
      const svc = new AuthSessionService(prisma as never);
      await expect(svc.isActive('s1')).resolves.toBe(true);
      prisma.authSession.count.mockResolvedValue(0);
      await expect(svc.isActive('s1')).resolves.toBe(false);
      prisma.authSession.count.mockRejectedValue(Object.assign(new Error('missing'), { code: 'P2021' }));
      await expect(svc.isActive('s1')).resolves.toBe(true);
    });
  });
});
