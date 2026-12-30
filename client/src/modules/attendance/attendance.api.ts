import { httpClient } from '../../services/httpClient';
import type {
  AttendanceMasterRecord,
  AttendanceRawLog,
  AttendanceRegularization,
  ShortDayPerson,
  AttendanceStatus,
  BiometricAgentStatus,
  BiometricSyncSummary,
  DayMissing,
  UnmappedBiometric,
  SiteVisitRecord,
} from './types';

export interface LateRule {
  group: 'sales' | 'default';
  startLabel: string;
  graceMinutes: number;
  /** Last on-time minute, e.g. "9:35 AM". */
  cutoffLabel: string;
}

export const attendanceApi = {
  /** When a first punch counts as late: the signed-in user's rule and both groups'. */
  getLatePolicy: () =>
    httpClient.get<{ mine: LateRule; sales: LateRule; default: LateRule }>('/attendance/late-policy'),


  /** Windows node (biometric agent) connection + last sync. HR roles only. */
  getBiometricStatus: () =>
    httpClient.get<BiometricAgentStatus>('/attendance/biometric/status', { noCache: true }),

  /** Ask the Windows node to pull new punches from the biometric device now. */
  syncBiometric: (force = false) =>
    httpClient.post<{ summary: BiometricSyncSummary; status: BiometricAgentStatus }>(
      '/attendance/biometric/sync',
      force ? { force: true } : {},
    ),

  /** Device numbers not linked to any employee (HR roles). Applies any that now match. */
  getUnmappedBiometric: () =>
    httpClient.get<UnmappedBiometric[]>('/attendance/biometric/unmapped', { noCache: true }),

  /** Link a device number to an employee; their HRMS ID becomes the device's. */
  mapBiometric: (enroll: string, userId: string) =>
    httpClient.post<{ name: string; oldEmployeeId: string; employeeId: string; appliedDays: number }>(
      `/attendance/biometric/unmapped/${encodeURIComponent(enroll)}/map`,
      { userId },
    ),

  /** People with no record for a day (on leave, WFH, week off, not in yet, absent): live, read-only. */
  getMissing: (params: { startDate: string; team?: boolean }) =>
    httpClient.get<DayMissing>('/attendance/missing', { params, noCache: true, optional: true }),
  getMaster: (params?: {
    startDate?: string;
    endDate?: string;
    status?: AttendanceStatus;
    /** Only my own records, even if my role can see everyone's. */
    mine?: boolean;
    /** Leave out my own records (a Team Lead's team view). */
    team?: boolean;
    /** Only this person (within what I may see). */
    userId?: string;
  }) =>
    httpClient.get<AttendanceMasterRecord[]>('/attendance/master', { params }),

  /** One row per day: counts for the dashboard's year heatmap (same scope as getMaster). */
  /** Live punches for the pop-ups (see PunchToasts): those after `after` the caller may see. */
  getPunchFeed: (after?: number) =>
    httpClient.get<PunchFeed>('/attendance/punch-feed', after === undefined ? undefined : { params: { after } }),

  getDailySummary: (params: { startDate: string; endDate: string; team?: boolean; mine?: boolean; employeeIdPrefix?: string }) =>
    httpClient.get<DailySummary[]>('/attendance/daily-summary', { params }),

  getMasterPage: (params: {
    startDate?: string;
    endDate?: string;
    status?: AttendanceStatus;
    /** Only my own records, even if my role can see everyone's. */
    mine?: boolean;
    team?: boolean;
    page: number;
    limit: number;
  }) =>
    httpClient.get<{
      data: AttendanceMasterRecord[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
    }>('/attendance/master', { params }),

  /** `mine`: only my own rows, even if my role can see everyone's (also below). */
  getRawLogs: (params?: { startDate?: string; endDate?: string; mine?: boolean }) =>
    httpClient.get<AttendanceRawLog[]>('/attendance/raw-logs', { params }),

  getSiteVisits: (params?: { startDate?: string; endDate?: string; mine?: boolean }) =>
    httpClient.get<SiteVisitRecord[]>('/attendance/site-visits', { params }),

  getRegularizations: (params?: { mine?: boolean }) =>
    httpClient.get<AttendanceRegularization[]>('/attendance/regularizations', { params }),

  requestRegularization: (payload: {
    attendanceDate: string;
    requestedIn?: string;
    requestedOut?: string;
    reason: string;
  }) => httpClient.post<AttendanceRegularization>('/attendance/regularize', payload),

  decideRegularization: (
    id: string,
    decision: 'APPROVED' | 'REJECTED',
    remarks?: string,
  ) =>
    httpClient.patch<AttendanceRegularization>(`/attendance/regularize/${id}/decision`, {
      decision,
      remarks,
    }),

  /** HR corrects one person's in/out time for a day, or counts it as a full day (saved as an approved regularization). */
  hrEditAttendance: (payload: {
    userId: string;
    attendanceDate: string;
    inTime?: string;
    outTime?: string;
    /** Full day whatever the hours; sent without times. */
    fullDay?: boolean;
    reason: string;
  }) => httpClient.post<AttendanceRegularization>('/attendance/hr-edit', payload),

  /** People who came in on a day but are short of a full day. */
  getShortDays: (date: string) =>
    httpClient.get<ShortDayPerson[]>('/attendance/hr-full-day', { params: { date }, noCache: true }),

  /** HR counts a day as a full day for several people (e.g. the office closed early). */
  markFullDay: (payload: { attendanceDate: string; userIds: string[]; reason: string }) =>
    httpClient.post<{ marked: number }>('/attendance/hr-full-day', payload),

  reconcile: (date?: string) =>
    httpClient.post<{ date: string; reconciledCount: number; finalizedCount: number; absentCount?: number }>('/attendance/reconcile', undefined, {
      params: date ? { date } : undefined,
    }),

  runLatecomerScan: () =>
    httpClient.post<{ flaggedCount: number }>('/attendance/latecomer-scan'),
};

/** A day's counts from /attendance/daily-summary. */
export interface FeedPunch {
  seq: number;
  userId: string;
  name: string;
  employeeId: string;
  kind: 'in' | 'out';
  at: string;
  source: string;
  /** ID-card photo, else the biometric machine's photo. */
  photoUrl?: string | null;
}
/** Sent on `window` when new punches arrive, so an open live view can refresh right away. */
export const NEW_PUNCHES_EVENT = 'hrms:new-punches';

export interface PunchFeed {
  seq: number;
  punches: FeedPunch[];
}

export interface DailySummary {
  date: string;
  present: number;
  late: number;
  absent: number;
  onLeave: number;
  hours: number;
}
