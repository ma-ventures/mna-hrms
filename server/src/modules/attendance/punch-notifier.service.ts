import { Injectable, Logger, Optional } from '@nestjs/common';
import { Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BiometricPhotosService } from '../../shared/storage/biometric-photos.service.js';
import { DEVICE_PUNCH_SOURCE, istToday, PUNCH_IN_ACTION, PUNCH_OUT_ACTION } from './agent/biometric-ingest.js';

/** One new punch, from the biometric machine or the CRM app. */
export interface PunchEvent {
  /** Identifies the punch, so it is announced once however often it is read. */
  key: string;
  userId: string;
  kind: 'in' | 'out';
  at: Date;
  /** Where it came from, for the message: "biometric device", "CRM app, site visit: Acme". */
  source: string;
}

/** A punch as the live feed hands it out. */
export interface FeedPunch {
  /** Increases by one per punch announced; the client asks for punches after the last one it saw. */
  seq: number;
  userId: string;
  name: string;
  employeeId: string;
  kind: 'in' | 'out';
  at: string;
  source: string;
  /** The ID-card photo when set, else the biometric machine's photo; null when there is none. */
  photoUrl: string | null;
}

interface Stored extends Omit<FeedPunch, 'photoUrl'> {
  idPhotoUrl: string | null;
  teamId: string | null;
  addedAt: number;
}

/**
 * Punches older than this are not announced: when the machine or the CRM comes back
 * after being offline it sends hours of punches at once, and a pile of "punched in at
 * 9:05" pop-ups in the afternoon helps nobody.
 */
export const PUNCH_NOTIFY_WINDOW_MS = 3 * 60 * 60_000;
/** How long the feed keeps a punch, and the most it keeps. */
const KEEP_MS = 3 * 60 * 60_000;
const KEEP_MAX = 3000;
/** How often, at most, a server looks for new punches, however many people are polling. */
const REFRESH_MS = 5_000;
/** The most punches one poll returns (the newest ones). */
const PAGE_MAX = 200;

const TIME = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });

/** "9:05 am" in IST. */
export function punchTime(at: Date): string {
  return TIME.format(at).replace(/\s?(AM|PM)$/i, (m) => ` ${m.trim().toLowerCase()}`);
}

/** The punches worth announcing now: today's (IST), recent, not in the future. */
export function freshPunches(events: PunchEvent[], now = new Date()): PunchEvent[] {
  const today = istToday(now);
  return events
    .filter((e) => {
      const t = e.at.getTime();
      return (
        !Number.isNaN(t) &&
        istToday(e.at) === today &&
        now.getTime() - t <= PUNCH_NOTIFY_WINDOW_MS &&
        t <= now.getTime() + 5 * 60_000
      );
    })
    .sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Roles that see every punch in the live feed. */
export const PUNCH_FEED_ALL_ROLES: string[] = [Role.SUPER_ADMIN, Role.HR_ADMIN, Role.HR_COORDINATOR];

/**
 * Live "X punched in / out" pop-ups. Punches are read from where they are already saved
 * (machine: the audit log, CRM app: crm_sessions), so it doesn't matter which server
 * received one: the biometric node and the hosted site share the database. They are not
 * saved as notifications, so they never fill the bell. The client polls `feed()` and
 * shows the punches of one poll together in a single pop-up.
 *
 * Who sees what: Super Admin, HR Admin and HR Coordinator every punch; a team lead
 * their own and their team's; everyone else their own.
 *
 * What was announced is remembered in this process only: after a restart the feed starts
 * from the punches saved by then, so nothing old pops up again.
 */
@Injectable()
export class PunchNotifierService {
  private readonly logger = new Logger(PunchNotifierService.name);
  private items: Stored[] = [];
  private seq = 0;
  /** Keys of the recent punches already read; null until the first read. */
  private seen: Set<string> | null = null;
  private loadedAt = 0;
  private loading: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly biometricPhotos?: BiometricPhotosService,
  ) {}

  /** Picks up newly saved punches; polls arriving together share one read. Never throws. */
  private refresh(): Promise<void> {
    if (this.loading) return this.loading;
    if (Date.now() - this.loadedAt < REFRESH_MS) return Promise.resolve();
    this.loadedAt = Date.now();
    this.loading = this.load()
      .catch((err) => this.logger.warn(`Could not read new punches: ${err instanceof Error ? err.message : err}`))
      .finally(() => {
        this.loading = null;
      });
    return this.loading;
  }

  private async load() {
    const now = Date.now();
    const recent = freshPunches(await this.savedPunches(new Date(now - PUNCH_NOTIFY_WINDOW_MS)), new Date(now));
    const seen = this.seen;
    const fresh = seen ? recent.filter((e) => !seen.has(e.key)) : [];
    if (fresh.length) await this.add(fresh, now);
    // Only after a successful read, so a failed one is tried again.
    this.seen = new Set(recent.map((e) => e.key));
  }

  private async savedPunches(since: Date): Promise<PunchEvent[]> {
    const [machine, crm] = await Promise.all([
      this.prisma.systemAuditLog.findMany({
        where: { actionType: { in: [PUNCH_IN_ACTION, PUNCH_OUT_ACTION] }, createdAt: { gte: since } },
        select: { id: true, targetUserId: true, actionType: true, createdAt: true, newValuePayload: true },
      }),
      this.prisma.crmSession.findMany({
        where: {
          attendanceDate: { gte: new Date(`${istToday(since)}T00:00:00Z`) },
          OR: [{ inAt: { gte: since } }, { outAt: { gte: since } }],
        },
        select: { crmId: true, userId: true, kind: true, siteName: true, inAt: true, outAt: true, autoClosed: true },
      }),
    ]);
    const out: PunchEvent[] = [];
    for (const m of machine) {
      const source = (m.newValuePayload as { source?: unknown } | null)?.source;
      if (!m.targetUserId || source !== DEVICE_PUNCH_SOURCE) continue;
      out.push({
        key: `machine|${m.id}`,
        userId: m.targetUserId,
        kind: m.actionType === PUNCH_IN_ACTION ? 'in' : 'out',
        at: m.createdAt,
        source: 'biometric device',
      });
    }
    for (const s of crm) {
      const source = s.kind === 'site' ? `CRM app, site visit${s.siteName ? `: ${s.siteName}` : ''}` : 'CRM app';
      out.push({ key: `crm|${s.crmId}|in`, userId: s.userId, kind: 'in', at: s.inAt, source });
      // Closed by the CRM itself at night: not a punch.
      if (s.outAt && !s.autoClosed) out.push({ key: `crm|${s.crmId}|out`, userId: s.userId, kind: 'out', at: s.outAt, source });
    }
    return out;
  }

  private async add(fresh: PunchEvent[], now: number) {
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(fresh.map((e) => e.userId))] }, isArchived: false },
      select: { id: true, name: true, employeeId: true, teamId: true, employee: { select: { photoUrl: true } } },
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    for (const e of fresh) {
      const u = byId.get(e.userId);
      if (!u) continue;
      this.items.push({
        seq: ++this.seq,
        userId: u.id,
        name: u.name,
        employeeId: u.employeeId,
        teamId: u.teamId,
        kind: e.kind,
        at: e.at.toISOString(),
        source: e.source,
        idPhotoUrl: u.employee?.photoUrl || null,
        addedAt: now,
      });
    }
  }

  /**
   * Punches after `after` that this person may see. Without `after` (a page just opened)
   * it returns only the current position, so old punches don't pop up on every load.
   */
  async feed(viewer: { id: string; role: string }, after?: number): Promise<{ seq: number; punches: FeedPunch[] }> {
    await this.refresh();
    this.prune(Date.now());
    if (after === undefined || !Number.isFinite(after) || after > this.seq) return { seq: this.seq, punches: [] };
    const newer = this.items.filter((p) => p.seq > after);
    if (!newer.length) return { seq: this.seq, punches: [] };

    let visible: Stored[];
    if (PUNCH_FEED_ALL_ROLES.includes(viewer.role)) {
      visible = newer;
    } else if (viewer.role === Role.TEAM_LEADER) {
      const me = await this.prisma.user.findUnique({ where: { id: viewer.id }, select: { teamId: true } });
      visible = newer.filter((p) => p.userId === viewer.id || (me?.teamId != null && p.teamId === me.teamId));
    } else {
      visible = newer.filter((p) => p.userId === viewer.id);
    }
    const seq = this.seq;
    // Photos are only a nicety: the pop-ups still come (with initials) when storage is down.
    if (visible.length) {
      await this.biometricPhotos
        ?.ensureFresh()
        .catch((err) => this.logger.warn(`Punch photos unavailable: ${err instanceof Error ? err.message : err}`));
    }
    return {
      seq,
      punches: visible.slice(-PAGE_MAX).map(({ teamId: _t, addedAt: _a, idPhotoUrl, ...p }) => ({
        ...p,
        photoUrl: idPhotoUrl || this.biometricPhotos?.urlFor(p.employeeId) || null,
      })),
    };
  }

  private prune(now: number) {
    const cutoff = now - KEEP_MS;
    if (this.items.length && (this.items[0].addedAt < cutoff || this.items.length > KEEP_MAX)) {
      this.items = this.items.filter((p) => p.addedAt >= cutoff).slice(-KEEP_MAX);
    }
  }
}
