export type PunchSource = 'FACIAL_DEVICE' | 'SITE_VISIT_GPS' | 'WEB';
export type PunchDirection = 'IN' | 'OUT';
export type AttendanceStatus = 'PRESENT' | 'HALF_DAY' | 'ABSENT' | 'ON_LEAVE' | 'LOP' | 'WFH';
export type ApprovalDecision = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface AttendanceUserSummary {
  id: string;
  employeeId: string;
  name: string;
  email: string;
  role: string;
  team?: { id: string; name: string } | null;
  employee?: { department?: { id: string; name: string } | null } | null;
  /**
   * Face photo from the biometric device (not the profile / ID-card photo). Not served yet
   * (no object storage); the UI shows initials until it is.
   */
  biometricPhotoUrl?: string | null;
}

/** Set when the person's exit is complete and this row is from after their last working day. */
export interface ExitInfo {
  type: 'TERMINATION' | 'RESIGNATION' | string;
  /** YYYY-MM-DD */
  lastWorkingDay: string;
}

export interface AttendanceMasterRecord {
  afterExit?: ExitInfo | null;
  id: string;
  userId: string;
  user: AttendanceUserSummary;
  attendanceDate: string;
  firstPunchIn?: string | null;
  lastPunchOut?: string | null;
  updatedAt?: string;
  officeHours: number;
  siteVisitHours: number;
  totalWorkHours: number;
  status: AttendanceStatus;
  isLate: boolean;
  remarks?: string | null;
  /** How the biometric verified the first / last punch; null when unknown or entered by HR. */
  /** Where the day's punches came from: the CRM app, the biometric machine, or HR. */
  source?: 'MACHINE' | 'CRM' | 'HR' | null;
  punchInMethod?: PunchMethod | null;
  punchOutMethod?: PunchMethod | null;
}

export type PunchMethod = 'FACE' | 'FINGERPRINT' | 'PASSWORD' | 'CARD';

/** Someone with no attendance record for a day, worked out live by the server (GET /attendance/missing). */
export type MissingState = 'ON_LEAVE' | 'WFH' | 'WEEK_OFF' | 'NOT_IN_YET' | 'ABSENT';
export interface MissingPerson {
  user: AttendanceUserSummary;
  state: MissingState;
  leaveType: string | null;
  /** e.g. "09:35 AM": when this person counts as late. */
  cutoffLabel: string;
}
/** Someone who came in on a day but is short of a full day (HR's "Mark full day for everyone"). */
export interface ShortDayPerson {
  userId: string;
  user: { id: string; employeeId: string; name: string };
  firstPunchIn: string;
  lastPunchOut?: string | null;
  totalWorkHours: number;
}

export interface DayMissing {
  date: string;
  /** Company holiday name, when the day is one (then nobody is listed). */
  holiday: string | null;
  /** The overnight job's day-status thresholds (hours): full day at or above fullDayHours, half day at or above halfDayHours. */
  rules?: { fullDayHours: number; halfDayHours: number };
  people: MissingPerson[];
}

export interface AttendanceRawLog {
  afterExit?: ExitInfo | null;
  id: string;
  userId: string;
  user: AttendanceUserSummary;
  source: PunchSource;
  direction: PunchDirection;
  rawTimestamp: string;
  latitude?: number | null;
  longitude?: number | null;
  projectId?: string | null;
  deviceIp?: string | null;
  faceConfidence?: number | null;
  status: string;
}

export interface SiteVisitRecord {
  id: string;
  userId: string;
  user: AttendanceUserSummary;
  projectId: string;
  projectName: string;
  leadId?: string | null;
  checkInTime: string;
  checkOutTime?: string | null;
  distanceMeters?: number | null;
  notes?: string | null;
  status: string;
}

export interface AttendanceRegularization {
  id: string;
  userId: string;
  user: AttendanceUserSummary;
  attendanceDate: string;
  requestedIn?: string | null;
  requestedOut?: string | null;
  reason: string;
  status: ApprovalDecision;
  reviewedBy?: { id: string; name: string; email: string } | null;
  remarks?: string | null;
  createdAt: string;
}

/** Result of one biometric sync run on the Windows node (attendance agent). */
export interface BiometricSyncSummary {
  trigger: 'manual' | 'scheduled' | 'startup' | 'retry';
  ok: boolean;
  startedAt: string;
  finishedAt: string;
  durationMs?: number;
  punchesRead?: number;
  changedDays?: number;
  upserted?: number;
  skippedNoChanges?: boolean;
  unmatchedEnrollNos?: string[];
  latestPunchAt?: string | null;
  error?: string;
}

/** A device enroll number that punched but matches no HRMS employee; its days are held. */
export interface UnmappedBiometric {
  enroll: string;
  /** HRMS ID it maps to: 475 -> MNA0475. */
  suggestedEmployeeId: string;
  /** Name stored on the biometric device for this number, if the node could read it. */
  deviceName: string | null;
  /** The device's face photo (signed link), once the node has sent it. */
  photoUrl?: string | null;
  days: number;
  firstDate: string;
  lastDate: string;
  lastTimes: string[];
  firstSeenAt: string;
}

export interface BiometricAgentStatus {
  online: boolean;
  agent: {
    agentId: string;
    hostname?: string;
    version?: string;
    scheduleMinutes?: number;
    connectedAt: string;
    lastSeenAt: string;
  } | null;
  syncInProgress: boolean;
  lastSync: BiometricSyncSummary | null;
}
