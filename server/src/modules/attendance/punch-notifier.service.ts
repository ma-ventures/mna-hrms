import { Injectable, Logger, Optional } from '@nestjs/common';
import { Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BiometricPhotosService } from '../../shared/storage/biometric-photos.service.js';
import { istToday } from './agent/biometric-ingest.js';

/** One new punch, from the biometric machine or the CRM app. */
export interface PunchEvent {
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
 * Live "X punched in / out" pop-ups. Punches are kept in memory for a few hours, not
 * saved as notifications, so they never fill the bell. The client polls `feed()` and
 * shows the punches of one poll together in a single pop-up.
 *
 * Who sees what: Super Admin, HR Admin and HR Coordinator every punch; a team lead
 * their own and their team's; everyone else their own.
 *
 * Kept in this process only: after a restart the feed starts empty, which is fine for
 * pop-ups (attendance itself is saved as before).
 */
@Injectable()
export class PunchNotifierService {
  private readonly logger = new Logger(PunchNotifierService.name);
  private items: Stored[] = [];
  private seq = 0;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly biometricPhotos?: BiometricPhotosService,
  ) {}

  /** Adds new punches to the live feed. Never throws: a failed pop-up must not fail the sync. */
  async notify(events: PunchEvent[]): Promise<void> {
    try {
      const fresh = freshPunches(events);
      if (!fresh.length) return;
      const users = await this.prisma.user.findMany({
        where: { id: { in: [...new Set(fresh.map((e) => e.userId))] }, isArchived: false },
        select: { id: true, name: true, employeeId: true, teamId: true, employee: { select: { photoUrl: true } } },
      });
      const byId = new Map(users.map((u) => [u.id, u]));
      const now = Date.now();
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
      this.prune(now);
    } catch (err) {
      this.logger.warn(`Could not add punches to the live feed: ${err instanceof Error ? err.message : err}`);
    }
  }

  /**
   * Punches after `after` that this person may see. Without `after` (a page just opened)
   * it returns only the current position, so old punches don't pop up on every load.
   */
  async feed(viewer: { id: string; role: string }, after?: number): Promise<{ seq: number; punches: FeedPunch[] }> {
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
