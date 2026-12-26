import { Injectable, Logger } from '@nestjs/common';
import { EmploymentStatus, Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { istToday } from './agent/biometric-ingest.js';

/** One new punch, from the biometric machine or the CRM app. */
export interface PunchEvent {
  userId: string;
  kind: 'in' | 'out';
  at: Date;
  /** Where it came from, for the message: "biometric device", "CRM app, site visit: Acme". */
  source: string;
}

/**
 * Punches older than this are not announced: when the machine or the CRM comes back
 * after being offline it sends hours of punches at once, and a pile of "punched in at
 * 9:05" notices in the afternoon helps nobody.
 */
export const PUNCH_NOTIFY_WINDOW_MS = 3 * 60 * 60_000;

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

const ACTIVE = [EmploymentStatus.ACTIVE, EmploymentStatus.ON_NOTICE];

/** HR roles told about every punch (until the old CPTAMS attendance software is retired). */
export const PUNCH_HR_ROLES = [Role.HR_ADMIN, Role.HR_COORDINATOR];

/**
 * Tells people about punches as they arrive: the person gets "You punched in at
 * 9:05 am"; the team leads of their team and HR (Admin and Coordinator) get "Ravi K
 * punched in at 9:05 am". Super Admin is not told per punch. Never throws: a failed
 * notice must not fail the sync.
 */
@Injectable()
export class PunchNotifierService {
  private readonly logger = new Logger(PunchNotifierService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async notify(events: PunchEvent[]): Promise<void> {
    try {
      const fresh = freshPunches(events);
      if (!fresh.length) return;

      const users = await this.prisma.user.findMany({
        where: { id: { in: [...new Set(fresh.map((e) => e.userId))] }, isArchived: false, employmentStatus: { in: ACTIVE } },
        select: { id: true, name: true, employeeId: true, teamId: true },
      });
      const byId = new Map(users.map((u) => [u.id, u]));
      const teamIds = [...new Set(users.map((u) => u.teamId).filter((t): t is string => Boolean(t)))];
      // People with no team have no lead to tell (never fall back to every team lead).
      const leads = teamIds.length
        ? await this.prisma.user.findMany({
            where: { role: Role.TEAM_LEADER, teamId: { in: teamIds }, isArchived: false, employmentStatus: { in: ACTIVE } },
            select: { id: true, teamId: true },
          })
        : [];

      const hr = await this.prisma.user.findMany({
        where: { role: { in: PUNCH_HR_ROLES }, isArchived: false, employmentStatus: { in: ACTIVE } },
        select: { id: true },
      });

      for (const e of fresh) {
        const u = byId.get(e.userId);
        if (!u) continue;
        const verb = e.kind === 'in' ? 'punched in' : 'punched out';
        const time = punchTime(e.at);
        await this.notifications.notifyUser(u.id, {
          title: `You ${verb}`,
          message: `You ${verb} at ${time} (${e.source}).`,
          type: e.kind === 'in' ? 'MY_PUNCH_IN' : 'MY_PUNCH_OUT',
          link: '/attendance?tab=calendar',
        });
        // Team leads and HR, once each, never the person themself (they got their own notice).
        const watchers = [
          ...new Set([...leads.filter((l) => l.teamId === u.teamId).map((l) => l.id), ...hr.map((h) => h.id)]),
        ].filter((id) => id !== u.id);
        if (watchers.length) {
          await this.notifications.notifyUsers(watchers, {
            title: `${u.name} ${verb}`,
            message: `${u.name} (${u.employeeId}) ${verb} at ${time} (${e.source}).`,
            type: e.kind === 'in' ? 'PUNCH_IN' : 'PUNCH_OUT',
            link: '/live-attendance',
          });
        }
      }
    } catch (err) {
      this.logger.warn(`Could not send punch notifications: ${err instanceof Error ? err.message : err}`);
    }
  }
}
