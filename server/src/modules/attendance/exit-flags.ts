import type { PrismaService } from '../../prisma/prisma.service.js';
import { APP_TIMEZONE } from '../../core/config/app.config.js';
import { OPEN_EXIT_WHERE } from '../../shared/utils/open-exit.where.js';

/**
 * People whose exit is complete (terminated or resigned) but who still have punches
 * after their last working day. HRMS keeps the punches (nothing is dropped) and tags
 * each such day so every attendance view can show an alert for HR.
 */
export interface ExitInfo {
  /** TERMINATION | RESIGNATION */
  type: string;
  /** Last working day, YYYY-MM-DD. */
  lastWorkingDay: string;
}

const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIMEZONE }).format(d);

/**
 * Completed exits of these people, by user id (the latest one if there are several).
 * Someone HR made active again has none: their punches count like anyone else's.
 */
export async function exitsFor(prisma: PrismaService, userIds: string[]): Promise<Map<string, ExitInfo>> {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return new Map();
  const rows = await prisma.offboardingRequest.findMany({
    where: { userId: { in: ids }, ...OPEN_EXIT_WHERE },
    select: { userId: true, offboardingType: true, lastWorkingDay: true },
    orderBy: { lastWorkingDay: 'asc' },
  });
  // Ascending, so a later exit overwrites an earlier one.
  return new Map(rows.map((r) => [r.userId, { type: r.offboardingType, lastWorkingDay: ymd(r.lastWorkingDay) }]));
}

/** The exit when `day` (YYYY-MM-DD) is after the last working day, else null. */
export function punchedAfterExit(exit: ExitInfo | undefined, day: string): ExitInfo | null {
  return exit && day > exit.lastWorkingDay ? exit : null;
}

/** Calendar day of a DATE column value (stored as midnight UTC). */
export const dateColumnDay = (d: Date) => d.toISOString().slice(0, 10);

/** Calendar day of a punch moment, on the office clock. */
export const punchDay = (d: Date) => ymd(d);

/** Adds `afterExit` to attendance rows (null when the day is not after an exit). */
export async function tagAfterExit<T extends { userId: string }>(
  prisma: PrismaService,
  rows: T[],
  dayOf: (row: T) => string,
): Promise<Array<T & { afterExit: ExitInfo | null }>> {
  const exits = await exitsFor(prisma, rows.map((r) => r.userId));
  return rows.map((r) => ({ ...r, afterExit: punchedAfterExit(exits.get(r.userId), dayOf(r)) }));
}
