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
});
