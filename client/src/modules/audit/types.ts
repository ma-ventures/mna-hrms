import type { UserRole } from '../auth';

export type AuditModule =
  | 'AUTH'
  | 'ACCESS'
  | 'EMPLOYEES'
  | 'PUNCHES'
  | 'ATTENDANCE'
  | 'LEAVE'
  | 'PAYROLL'
  | 'RECRUITMENT'
  | 'LETTERS'
  | 'OFFBOARDING'
  | 'ASSETS'
  | 'SETTINGS'
  | 'SYSTEM'
  | 'OTHER';

/** USER: a signed-in person. PUBLIC: someone not signed in. SYSTEM: a scheduled job. */
export type AuditActorKind = 'USER' | 'SYSTEM' | 'PUBLIC';

export interface AuditPerson {
  id: string;
  name: string;
  email: string;
  employeeId: string;
  role: UserRole;
}

/**
 * Who an entry is about. When the entry did not save it, the server works it out from the
 * details (employee id, code or email); id is null when there is no account (e.g. a candidate).
 */
export interface AuditTarget {
  id: string | null;
  name: string;
  email: string | null;
  employeeId: string | null;
  role: UserRole | null;
}

export interface AuditLogItem {
  id: string;
  createdAt: string;
  actionType: string;
  module: AuditModule;
  isRoutine: boolean;
  actorKind: AuditActorKind;
  actor: AuditPerson | null;
  target: AuditTarget | null;
  ipAddress: string | null;
}

export interface AuditLogDetail extends AuditLogItem {
  userAgent: string | null;
  oldValue: unknown;
  newValue: unknown;
}

export interface AuditLogPage {
  items: AuditLogItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AuditLogQuery {
  page: number;
  pageSize: number;
  module?: AuditModule;
  /** One action, e.g. PUNCH_IN. */
  action?: string;
  search?: string;
  /** ISO 8601 timestamps. */
  from?: string;
  to?: string;
  includeRoutine: boolean;
}
