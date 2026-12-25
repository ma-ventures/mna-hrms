import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EmploymentStatus, Role } from '@prisma/client';
import { APP_TIMEZONE } from '../../core/config/app.config.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BiometricPhotosService } from '../../shared/storage/biometric-photos.service.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from './notifications.service.js';

/** What is being celebrated today. */
export type CelebrationKind = 'BIRTHDAY' | 'ANNIVERSARY';
export const CELEBRATION_KINDS: CelebrationKind[] = ['BIRTHDAY', 'ANNIVERSARY'];

/** Per kind: the notification types, the audit actions and the words used. */
const KIND = {
  BIRTHDAY: {
    wishType: 'BIRTHDAY_WISH',
    thanksType: 'BIRTHDAY_THANKS',
    announced: 'EMPLOYEE_BIRTHDAY_ANNOUNCED',
    undone: 'EMPLOYEE_BIRTHDAY_ANNOUNCEMENT_UNDONE',
    titleTail: ' wished you a happy birthday',
    thing: 'birthday',
  },
  ANNIVERSARY: {
    wishType: 'ANNIVERSARY_WISH',
    thanksType: 'ANNIVERSARY_THANKS',
    announced: 'EMPLOYEE_WORK_ANNIVERSARY_ANNOUNCED',
    undone: 'EMPLOYEE_WORK_ANNIVERSARY_ANNOUNCEMENT_UNDONE',
    titleTail: ' wished you a happy work anniversary',
    thing: 'work anniversary',
  },
} as const;

const WISH_TYPES: string[] = CELEBRATION_KINDS.map((k) => KIND[k].wishType);
const kindOfWishType = (type: string): CelebrationKind | null =>
  CELEBRATION_KINDS.find((k) => KIND[k].wishType === type) ?? null;

/** Who sees every celebration and can announce one. */
const ANNOUNCER_ROLES: string[] = [Role.SUPER_ADMIN, Role.HR_ADMIN, Role.HR_COORDINATOR];

/** The replies the person celebrating can send back to a wish. */
export const THANKS_REPLIES = ['Thanks', 'Thanks a lot', 'Thank you so much'] as const;
export type ThanksReply = (typeof THANKS_REPLIES)[number];

export interface CelebrationPerson {
  kind: CelebrationKind;
  userId: string;
  name: string;
  employeeId: string;
  department: string | null;
  photoUrl: string | null;
  /** Work anniversaries: completed years. */
  years: number | null;
  /** The viewer has already wished them for this today. */
  wishedByMe: boolean;
  /** Wishes they have had for this today, from everyone. */
  wishes: number;
  /** HR has announced it today, so everyone can see it and wish them. */
  announced: boolean;
  /** Only on the viewer's own entries: today's wishes to read on the dashboard. */
  messages?: Array<{ id: string; from: string; message: string; at: string; thanked: ThanksReply | null }>;
}

type Viewer = { id: string; role: string; name?: string };
type Meta = { ipAddress?: string; userAgent?: string };
type Celebrant = Omit<CelebrationPerson, 'wishedByMe' | 'wishes' | 'announced' | 'messages'>;

/** Today in the app's time zone as yyyy-MM-dd. */
function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIMEZONE }).format(new Date());
}

/** A date as yyyy-MM-dd in the app's time zone (a date-only column is already midnight UTC). */
function localDay(value: Date, dateOnly: boolean): string {
  return dateOnly ? value.toISOString().slice(0, 10) : new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIMEZONE }).format(value);
}

const isLeap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/** True when a yearly date that started on `from` (yyyy-MM-dd) falls on `day`. 29 Feb is kept on 28 Feb in other years. */
export function recursOn(from: string, day: string): boolean {
  const md = from.slice(5, 10);
  const target = day.slice(5, 10);
  return md === target || (md === '02-29' && !isLeap(Number(day.slice(0, 4))) && target === '02-28');
}

/** Completed years on `day` for a work anniversary that started on `joined`, or null when it isn't one (or under a year). */
export function anniversaryYears(joined: string, day: string): number | null {
  if (!recursOn(joined, day)) return null;
  const years = Number(day.slice(0, 4)) - Number(joined.slice(0, 4));
  return years >= 1 ? years : null;
}

/** Of today's audit entries (oldest first), the people whose celebration is announced now: the latest entry wins. */
export function announcedFrom(rows: Array<{ targetUserId: string | null; actionType: string }>, kind: CelebrationKind): Set<string> {
  const on = new Set<string>();
  for (const r of rows) {
    if (!r.targetUserId) continue;
    if (r.actionType === KIND[kind].announced) on.add(r.targetUserId);
    else if (r.actionType === KIND[kind].undone) on.delete(r.targetUserId);
  }
  return on;
}

const firstNameOf = (name: string) => {
  const w = name.replace(/\(.*?\)/g, '').trim().split(/\s+/)[0] || name;
  return `${w[0].toUpperCase()}${w.slice(1).toLowerCase()}`;
};

/** The wish sent when the colleague doesn't write their own. */
export function standardWish(kind: CelebrationKind, name: string, years?: number | null): string {
  if (kind === 'ANNIVERSARY') {
    const span = years ? `${years} ${years === 1 ? 'year' : 'years'}` : 'another year';
    return `Happy work anniversary, ${firstNameOf(name)}! Congratulations on ${span} with Mark Anthony Ventures.`;
  }
  return `Happy birthday, ${firstNameOf(name)}! Wishing you a wonderful year ahead.`;
}

/** A personal message as plain text: control characters dropped, spaces collapsed, at most 200 characters. */
export function cleanNote(note?: string | null): string {
  return (note ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** The wish's link opens the dashboard; it also records who sent it, so each colleague wishes once a day. */
function wishLink(senderId: string): string {
  return `/dashboard?wishFrom=${senderId}`;
}

/** A thanks records which wish it answers, so each wish is thanked once. */
function thanksLink(wishId: string): string {
  return `/dashboard?thanksFor=${wishId}`;
}

/**
 * Birthdays and work anniversaries on the dashboard. HR sees today's and decides whether
 * to announce each (not everyone wants theirs made public); once announced, colleagues see
 * it and can wish them, as an in-app notification. The person celebrating always sees
 * their own. Only names, codes, departments, photos and years go out, never the dates.
 */
@Injectable()
export class CelebrationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly biometricPhotos: BiometricPhotosService,
    private readonly audit: AuditService,
  ) {}

  /** Start of today in the app's time zone, as a UTC instant. */
  private dayStart(): Date {
    const day = today();
    const noon = new Date(`${day}T12:00:00Z`);
    const local = new Date(noon.toLocaleString('en-US', { timeZone: APP_TIMEZONE }));
    return new Date(new Date(`${day}T00:00:00Z`).getTime() - (local.getTime() - noon.getTime()));
  }

  /** People announced right now, by kind (announced today and not undone since). */
  private async announcedToday(): Promise<Record<CelebrationKind, Set<string>>> {
    const rows = await this.prisma.systemAuditLog.findMany({
      where: {
        actionType: { in: CELEBRATION_KINDS.flatMap((k) => [KIND[k].announced, KIND[k].undone]) },
        createdAt: { gte: this.dayStart() },
        targetUserId: { not: null },
      },
      select: { targetUserId: true, actionType: true },
      orderBy: { createdAt: 'asc' },
    });
    return { BIRTHDAY: announcedFrom(rows, 'BIRTHDAY'), ANNIVERSARY: announcedFrom(rows, 'ANNIVERSARY') };
  }

  /** Current staff with a birthday or a work anniversary (a year or more) today. */
  private async celebrants(): Promise<Celebrant[]> {
    const day = today();
    await this.biometricPhotos.ensureFresh();
    const rows = await this.prisma.employee.findMany({
      where: {
        user: { employmentStatus: { in: [EmploymentStatus.ACTIVE, EmploymentStatus.ON_NOTICE] }, role: { not: Role.SUPER_ADMIN } },
        OR: [{ dateOfBirth: { not: null } }, { hireDate: { not: null } }, { user: { dateOfJoining: { not: null } } }],
      },
      select: {
        userId: true,
        dateOfBirth: true,
        hireDate: true,
        photoUrl: true,
        department: { select: { name: true } },
        user: { select: { name: true, employeeId: true, dateOfJoining: true } },
      },
    });
    const out: Celebrant[] = [];
    for (const r of rows) {
      const base = {
        userId: r.userId,
        name: r.user.name,
        employeeId: r.user.employeeId,
        department: r.department?.name ?? null,
        // The ID-card photo when set, else the biometric machine's photo.
        photoUrl: r.photoUrl || this.biometricPhotos.urlFor(r.user.employeeId),
      };
      if (r.dateOfBirth && recursOn(localDay(r.dateOfBirth, true), day)) out.push({ ...base, kind: 'BIRTHDAY', years: null });
      // Joining date: the employee record's hire date, else the account's date of joining (as on the dashboard).
      const joined = r.hireDate ?? r.user.dateOfJoining;
      const years = joined ? anniversaryYears(localDay(joined, false), day) : null;
      if (years) out.push({ ...base, kind: 'ANNIVERSARY', years });
    }
    return out.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
  }

  private async findCelebrant(kind: CelebrationKind, userId: string): Promise<Celebrant> {
    const person = (await this.celebrants()).find((p) => p.kind === kind && p.userId === userId);
    if (!person) throw new NotFoundException(`It is not their ${KIND[kind].thing} today`);
    return person;
  }

  /**
   * Today's celebrations. HR sees all of them (to decide whether to announce); colleagues
   * see one only once HR has announced it. The person celebrating always sees their own.
   */
  async today(viewer: Viewer): Promise<CelebrationPerson[]> {
    const announced = await this.announcedToday();
    const isHr = ANNOUNCER_ROLES.includes(viewer.role);
    const people = (await this.celebrants()).filter((p) => p.userId === viewer.id || isHr || announced[p.kind].has(p.userId));
    if (!people.length) return [];
    const wishes = await this.prisma.portalNotification.findMany({
      where: { type: { in: WISH_TYPES }, userId: { in: people.map((p) => p.userId) }, createdAt: { gte: this.dayStart() } },
      select: { id: true, type: true, userId: true, link: true, title: true, message: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    const mineIds = wishes.filter((w) => w.userId === viewer.id).map((w) => thanksLink(w.id));
    const thanks = mineIds.length
      ? await this.prisma.portalNotification.findMany({ where: { link: { in: mineIds } }, select: { link: true, message: true } })
      : [];
    return people.map((p): CelebrationPerson => {
      const theirs = wishes.filter((w) => w.userId === p.userId && w.type === KIND[p.kind].wishType);
      const entry: CelebrationPerson = {
        ...p,
        announced: announced[p.kind].has(p.userId),
        wishes: theirs.length,
        wishedByMe: theirs.some((w) => w.link === wishLink(viewer.id)),
      };
      // The person celebrating also reads who wished them, what they wrote, and their own thanks.
      if (p.userId === viewer.id) {
        entry.messages = theirs.map((w) => {
          const reply = thanks.find((t) => t.link === thanksLink(w.id));
          return {
            id: w.id,
            from: w.title.slice(0, Math.max(0, w.title.indexOf(' wished you'))) || w.title,
            message: w.message,
            at: w.createdAt.toISOString(),
            thanked: reply ? (THANKS_REPLIES.find((r) => reply.message.startsWith(r)) ?? 'Thanks') : null,
          };
        });
      }
      return entry;
    });
  }

  /** HR announces a celebration today: from then on everyone sees it on the dashboard and can wish them. */
  async announce(viewer: Viewer, kind: CelebrationKind, userId: string, meta?: Meta) {
    if (!ANNOUNCER_ROLES.includes(viewer.role)) throw new ForbiddenException(`Only HR can announce a ${KIND[kind].thing}`);
    const person = await this.findCelebrant(kind, userId);
    if ((await this.announcedToday())[kind].has(userId)) return { announced: true };
    await this.audit.log({
      actorUserId: viewer.id,
      targetUserId: userId,
      actionType: KIND[kind].announced,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      newValuePayload: { date: today(), name: person.name, employeeId: person.employeeId, ...(person.years ? { years: person.years } : {}) },
    });
    return { announced: true };
  }

  /** HR takes an announcement back: hidden again from everyone but HR. Wishes already sent stay. */
  async unannounce(viewer: Viewer, kind: CelebrationKind, userId: string, meta?: Meta) {
    if (!ANNOUNCER_ROLES.includes(viewer.role)) throw new ForbiddenException(`Only HR can undo a ${KIND[kind].thing} announcement`);
    if (!(await this.announcedToday())[kind].has(userId)) return { announced: false };
    await this.audit.log({
      actorUserId: viewer.id,
      targetUserId: userId,
      actionType: KIND[kind].undone,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      newValuePayload: { date: today() },
    });
    return { announced: false };
  }

  /** A colleague wishes them (an in-app notification; once a day for each celebration). */
  async wish(sender: { id: string; name: string }, kind: CelebrationKind, userId: string, note?: string) {
    if (userId === sender.id) throw new BadRequestException('You cannot wish yourself');
    const person = await this.findCelebrant(kind, userId);
    if (!(await this.announcedToday())[kind].has(userId)) throw new BadRequestException(`Their ${KIND[kind].thing} has not been announced`);
    const already = await this.prisma.portalNotification.findFirst({
      where: { type: KIND[kind].wishType, userId, link: wishLink(sender.id), createdAt: { gte: this.dayStart() } },
      select: { id: true },
    });
    if (already) return { sent: false };
    const from = sender.name.replace(/\(.*?\)/g, '').trim() || 'A colleague';
    await this.notifications.notifyUser(userId, {
      type: KIND[kind].wishType,
      title: `${from}${KIND[kind].titleTail}`,
      // Their own words when they wrote some (plain text, one paragraph), else the standard wish.
      message: cleanNote(note) || standardWish(kind, person.name, person.years),
      link: wishLink(sender.id),
    });
    return { sent: true };
  }

  /** The person celebrating thanks a colleague for their wish (a notification to the colleague; once per wish). */
  async thank(viewer: { id: string; name: string }, wishId: string, reply: ThanksReply) {
    const wish = await this.prisma.portalNotification.findFirst({
      where: { id: wishId, userId: viewer.id, type: { in: WISH_TYPES } },
      select: { id: true, type: true, link: true },
    });
    const kind = wish ? kindOfWishType(wish.type) : null;
    const senderId = wish?.link?.match(/[?&]wishFrom=([^&]+)/)?.[1];
    if (!wish || !kind || !senderId) throw new NotFoundException('Wish not found');
    const already = await this.prisma.portalNotification.findFirst({
      where: { type: KIND[kind].thanksType, link: thanksLink(wish.id) },
      select: { id: true },
    });
    if (already) return { sent: false };
    const from = viewer.name.replace(/\(.*?\)/g, '').trim() || 'A colleague';
    await this.notifications.notifyUser(senderId, {
      type: KIND[kind].thanksType,
      title: `${from} thanked you for your ${KIND[kind].thing} wish`,
      message: `${reply}!`,
      link: thanksLink(wish.id),
    });
    return { sent: true };
  }
}
