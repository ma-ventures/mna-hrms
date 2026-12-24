import { httpClient } from '../../services/httpClient';
import type { AttendanceMasterRecord, ExitInfo, PunchMethod } from './types';

export type AttendanceSource = 'CRM' | 'MACHINE';
export type AttendanceSourceSetting = 'AUTO' | 'MACHINE' | 'CRM';
export type WorkOffice = 'BENGALURU' | 'PUNE';

export type LiveState =
  | 'IN_OFFICE'
  | 'ON_SITE'
  | 'ON_BREAK'
  | 'DAY_ENDED'
  | 'PRESENT'
  | 'NOT_IN_YET'
  | 'ON_LEAVE'
  | 'WFH'
  | 'WEEK_OFF'
  | 'ABSENT';

export interface LivePerson {
  id: string;
  employeeId: string;
  name: string;
  department: string | null;
  team: string | null;
  photoUrl?: string | null;
}

export interface LiveRow {
  /** Left (terminated or resigned) before this day but still punched. */
  afterExit?: ExitInfo | null;
  user: LivePerson;
  office: WorkOffice | null;
  sourceSetting: AttendanceSourceSetting;
  hasEmployeeRecord: boolean;
  source: AttendanceSource;
  recordSource: 'MACHINE' | 'CRM' | 'HR' | null;
  /** How the machine verified the first in / last out (face, fingerprint...); null for app or HR times. */
  punchInMethod?: PunchMethod | null;
  punchOutMethod?: PunchMethod | null;
  state: LiveState;
  status: AttendanceMasterRecord['status'] | null;
  isLate: boolean;
  firstIn: string | null;
  lastOut: string | null;
  workedMinutes: number;
  sessions: number;
  openSession: { kind: string; siteName: string | null; inAt: string } | null;
  openBreak: { type: string; startAt: string; capMinutes: number | null } | null;
  breaksOverCap: number;
  outsideFence: boolean;
  autoClosed: boolean;
  flags: { open: number; total: number };
  leaveType: string | null;
  cutoffLabel: string;
}

export interface LiveBoard {
  date: string;
  isToday: boolean;
  holiday: string | null;
  rules?: { fullDayHours: number; halfDayHours: number };
  machineLastData: string | null;
  crmLastData: string | null;
  rows: LiveRow[];
}

export interface CrmSessionRow {
  id: string;
  crmId: string;
  kind: string;
  siteName: string | null;
  inAt: string;
  outAt: string | null;
  autoClosed: boolean;
  withinFenceIn: boolean | null;
  withinFenceOut: boolean | null;
  flagged: boolean;
}

export interface CrmBreakRow {
  id: string;
  type: string;
  startAt: string;
  endAt: string | null;
  capMinutes: number | null;
  overCap: boolean;
  autoClosed: boolean;
}

interface CrmPoint {
  lat: number | null;
  lng: number | null;
  accuracy?: number | null;
  distanceM?: number | null;
  withinFence?: boolean | null;
  mock?: boolean | null;
  photos?: string[];
}

/** The CRM's own view of the day, read live (locations, photos, flags, location checks). */
export interface CrmDay {
  visits: Array<{
    id: number | string;
    siteType?: string | null;
    siteName?: string | null;
    status?: string | null;
    inAt: string;
    outAt: string | null;
    minutes: number | null;
    in?: CrmPoint | null;
    out?: CrmPoint | null;
    photosDeleted?: boolean;
  }>;
  breaks: Array<{ id: number | string; type: string; startAt: string; endAt: string | null; capMinutes?: number | null; overCap?: boolean | null; autoClosed?: boolean | null; minutes?: number | null }>;
  prompts: Array<{ id: number | string; slot?: string | null; status: string; sentAt?: string | null; respondedAt?: string | null; distanceM?: number | null; expectedSiteName?: string | null }>;
  flags: Array<{ id: number | string; kind: string; label?: string; createdAt?: string; reviewedAt?: string | null; resolution?: string | null; note?: string | null }>;
}

export interface LiveDayDetail {
  afterExit?: ExitInfo | null;
  date: string;
  user: LivePerson;
  source: AttendanceSource;
  master: (Omit<AttendanceMasterRecord, 'user'> & { source?: string | null }) | null;
  sessions: CrmSessionRow[];
  breaks: CrmBreakRow[];
  flags: { open: number; total: number };
  crm: CrmDay | null;
  crmError: string | null;
}

export interface LiveMapRow {
  user: LivePerson;
  inCrm: boolean;
  state: 'on_site' | 'punched_in' | 'break' | 'not_in' | string;
  siteName: string | null;
  breakType: string | null;
  last: { latitude: number; longitude: number; accuracy?: number | null; battery?: number | null; at: string } | null;
}

export interface LiveMap {
  configured: boolean;
  now: string;
  error: string | null;
  rows: LiveMapRow[];
}

export const liveApi = {
  /** Everyone in scope with where they are now (today) or how the day went (a past date). */
  getLive: (params: { startDate: string; team?: boolean }) =>
    httpClient.get<LiveBoard>('/attendance/live', { params, noCache: true }),

  /** One person's day, with the CRM's locations and flags read live. */
  getDay: (userId: string, date: string) =>
    httpClient.get<LiveDayDetail>(`/attendance/live/${encodeURIComponent(userId)}/day`, {
      params: { startDate: date },
      noCache: true,
    }),

  /** Last known position of everyone on the CRM app (Super Admin / HR Admin). */
  getLiveMap: () => httpClient.get<LiveMap>('/attendance/live-map', { noCache: true }),

  /** HR sets where someone works and where their attendance comes from. */
  updateSettings: (userId: string, payload: { office?: WorkOffice | null; attendanceSource?: AttendanceSourceSetting }) =>
    httpClient.patch<{ office: WorkOffice | null; attendanceSource: AttendanceSourceSetting }>(
      `/attendance/live/${encodeURIComponent(userId)}/settings`,
      payload,
    ),

  /** CRM employee codes that match nobody in HRMS yet. */
  getUnmappedCrm: () =>
    httpClient.get<Array<{ code: string; events: number; lastSeen: string }>>('/attendance/crm/unmapped', {
      noCache: true,
      optional: true,
    }),
};
