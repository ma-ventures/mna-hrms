import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service.js';
import { deviceName } from './device-name.js';

/** Why a refresh was refused; the client turns this into a friendly message. */
export type SessionEndReason = 'expired' | 'signed-out' | 'replaced' | 'other-device';

export class SessionRefusedError extends Error {
  constructor(public readonly reason: SessionEndReason) {
    super(reason);
  }
}

/** Matches the refresh-token lifetime (JWT_REFRESH_EXPIRES_IN, 7d by default). */
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * After a refresh, the previous token is still accepted for this long, so two
 * tabs that refresh at the same moment (both sending the old cookie) don't log
 * each other out.
 */
const ROTATION_GRACE_MS = 2 * 60 * 1000;
/** Oldest sessions beyond this many per user are removed. */
const MAX_SESSIONS_PER_USER = 10;

/**
 * A session counts as in use when its token was renewed this recently. An open
 * page renews it about every 15 minutes, when the access token runs out.
 */
const IN_USE_MS = 20 * 60 * 1000;

/** Another device using the account. No IP address: the person signing in doesn't need it. */
export interface ActiveDevice {
  device: string;
  signedInAt: Date;
}

const sha256 = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * One signed-in device per person (SINGLE_DEVICE_LOGIN, default on): a new
 * sign-in ends the person's other sessions. Set SINGLE_DEVICE_LOGIN=false to
 * allow several devices at once.
 */
export const singleDeviceLogin = () => process.env.SINGLE_DEVICE_LOGIN?.trim().toLowerCase() !== 'false';

/** How long the "signed in on another device" reason is remembered (in memory only). */
const OTHER_DEVICE_NOTE_MS = 7 * 24 * 60 * 60 * 1000;

/** Prisma P2021 = table does not exist (auth_sessions not created yet). */
const isMissingTable = (err: unknown) =>
  (err as { code?: string })?.code === 'P2021' ||
  /auth_sessions.*(doesn't exist|does not exist)/i.test(String((err as Error)?.message));

/**
 * One row per signed-in device, so a user can stay signed in on their phone
 * and PC at the same time (previously a single refresh-token hash per user
 * meant every new sign-in or refresh elsewhere logged the other device out).
 *
 * Until the auth_sessions table exists (`npx prisma db push`), every method
 * reports `available: false` and AuthService keeps the old single-session
 * behaviour, so deploying this before the table is safe.
 */
@Injectable()
export class AuthSessionService {
  private readonly logger = new Logger(AuthSessionService.name);
  private warnedMissing = false;
  /**
   * userId -> when a newer sign-in ended their other sessions. Lets the old
   * device say "you signed in on another device" without a database column;
   * after a server restart it falls back to the generic "signed out" message.
   */
  private readonly endedByNewSignIn = new Map<string, number>();

  constructor(private readonly prisma: PrismaService) {}

  private onMissing(err: unknown): false {
    if (!isMissingTable(err)) throw err;
    if (!this.warnedMissing) {
      this.warnedMissing = true;
      this.logger.warn(
        'auth_sessions table not found: using single-session sign-in until `npx prisma db push` creates it.',
      );
    }
    return false;
  }

  /** Records a new device session. Returns false if the table isn't there yet. */
  async create(
    userId: string,
    refreshToken: string,
    meta: { userAgent?: string; ipAddress?: string },
    id?: string,
  ) {
    try {
      const now = new Date();
      await this.prisma.authSession.create({
        data: {
          ...(id ? { id } : {}),
          userId,
          tokenHash: sha256(refreshToken),
          userAgent: meta.userAgent?.slice(0, 255),
          ipAddress: meta.ipAddress?.slice(0, 64),
          lastUsedAt: now,
          expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
        },
      });
      await this.prune(userId);
      return true;
    } catch (err) {
      return this.onMissing(err);
    }
  }

  /**
   * Swaps the session's token for a new one.
   * Returns false if the table isn't there yet; throws SessionRefusedError when
   * the token doesn't belong to a live session.
   */
  async rotate(userId: string, oldToken: string, newToken: string, tokenIssuedAt?: Date): Promise<boolean> {
    let session;
    const oldHash = sha256(oldToken);
    try {
      session = await this.prisma.authSession.findFirst({
        where: { userId, OR: [{ tokenHash: oldHash }, { prevTokenHash: oldHash }] },
      });
    } catch (err) {
      return this.onMissing(err);
    }

    if (!session) {
      const endedAt = this.endedByNewSignIn.get(userId);
      let byNewSignIn = endedAt !== undefined && Date.now() - endedAt < OTHER_DEVICE_NOTE_MS;
      // Survives server restarts: a sign-in newer than this token means another device took over.
      if (!byNewSignIn && tokenIssuedAt && singleDeviceLogin()) {
        byNewSignIn =
          (await this.prisma.authSession
            .count({ where: { userId, createdAt: { gt: tokenIssuedAt } } })
            .catch(() => 0)) > 0;
      }
      throw new SessionRefusedError(byNewSignIn ? 'other-device' : 'signed-out');
    }
    const now = Date.now();
    if (session.expiresAt.getTime() <= now) {
      await this.prisma.authSession.delete({ where: { id: session.id } }).catch(() => {});
      throw new SessionRefusedError('expired');
    }

    const viaPrevious = session.tokenHash !== oldHash;
    if (viaPrevious && (!session.rotatedAt || now - session.rotatedAt.getTime() > ROTATION_GRACE_MS)) {
      // An old token reused long after it was replaced: treat as compromised.
      await this.prisma.authSession.delete({ where: { id: session.id } }).catch(() => {});
      throw new SessionRefusedError('replaced');
    }

    await this.prisma.authSession.update({
      where: { id: session.id },
      data: {
        // Keep the token the other tab just received valid during the grace window.
        prevTokenHash: viaPrevious ? session.tokenHash : oldHash,
        tokenHash: sha256(newToken),
        rotatedAt: new Date(now),
        lastUsedAt: new Date(now),
      },
    });
    return true;
  }

  /** Ends the session this refresh token belongs to (this device only). */
  async end(refreshToken: string) {
    const h = sha256(refreshToken);
    try {
      await this.prisma.authSession.deleteMany({ where: { OR: [{ tokenHash: h }, { prevTokenHash: h }] } });
      return true;
    } catch (err) {
      return this.onMissing(err);
    }
  }

  /** Id of the session this refresh token belongs to (null if none or no table). */
  async findId(userId: string, refreshToken: string): Promise<string | null> {
    const h = sha256(refreshToken);
    try {
      const s = await this.prisma.authSession.findFirst({
        where: { userId, OR: [{ tokenHash: h }, { prevTokenHash: h }] },
        select: { id: true },
      });
      return s?.id ?? null;
    } catch (err) {
      return this.onMissing(err) || null;
    }
  }

  /** True while the session exists (a newer sign-in or sign-out deletes it). */
  async isActive(sessionId: string): Promise<boolean> {
    try {
      return (await this.prisma.authSession.count({ where: { id: sessionId } })) > 0;
    } catch (err) {
      this.onMissing(err);
      return true; // no table: sessions aren't tracked, so don't lock anyone out
    }
  }

  /**
   * Devices using the account right now, newest sign-in first. `ownToken` is the
   * refresh cookie of the browser asking, so signing in again there isn't "another device".
   */
  async devicesInUse(userId: string, ownToken?: string): Promise<ActiveDevice[]> {
    const own = ownToken ? sha256(ownToken) : null;
    const now = Date.now();
    try {
      const sessions = await this.prisma.authSession.findMany({
        where: { userId, expiresAt: { gt: new Date(now) }, lastUsedAt: { gte: new Date(now - IN_USE_MS) } },
        orderBy: { createdAt: 'desc' },
        select: { tokenHash: true, prevTokenHash: true, userAgent: true, createdAt: true },
      });
      return sessions
        .filter((s) => !own || (s.tokenHash !== own && s.prevTokenHash !== own))
        .map((s) => ({ device: deviceName(s.userAgent), signedInAt: s.createdAt }));
    } catch (err) {
      this.onMissing(err);
      return [];
    }
  }

  /**
   * Single-device sign-in: ends the user's other sessions.
   */
  async endOthers(userId: string, keepSessionId: string) {
    try {
      const { count } = await this.prisma.authSession.deleteMany({
        where: { userId, id: { not: keepSessionId } },
      });
      if (count > 0) this.endedByNewSignIn.set(userId, Date.now());
    } catch (err) {
      this.onMissing(err);
    }
  }

  /** Ends every session of a user (password changed or reset). */
  async endAll(userId: string) {
    this.endedByNewSignIn.delete(userId);
    try {
      await this.prisma.authSession.deleteMany({ where: { userId } });
      return true;
    } catch (err) {
      return this.onMissing(err);
    }
  }

  /** Drops expired sessions and keeps only the newest MAX_SESSIONS_PER_USER. */
  private async prune(userId: string) {
    await this.prisma.authSession.deleteMany({ where: { userId, expiresAt: { lte: new Date() } } });
    const extra = await this.prisma.authSession.findMany({
      where: { userId },
      orderBy: { lastUsedAt: 'desc' },
      skip: MAX_SESSIONS_PER_USER,
      select: { id: true },
    });
    if (extra.length) {
      await this.prisma.authSession.deleteMany({ where: { id: { in: extra.map((s) => s.id) } } });
    }
  }
}
