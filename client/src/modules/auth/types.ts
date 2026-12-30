export type UserRole =
  | 'SUPER_ADMIN'
  | 'HR_ADMIN'
  | 'HR_COORDINATOR'
  | 'TEAM_LEADER'
  | 'EMPLOYEE';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  permissions?: string[];
  employeeId?: string;
  department?: string;
  designation?: string;
  avatar?: string;
  /** Profile photo (https URL or small data URL); null when not set. */
  photoUrl?: string | null;
  biometricId?: string;
  isOffboardedGraceAccess?: boolean;
  /** Set only by the login of the user's very first sign-in. */
  firstLogin?: boolean;
  /** A new joiner's induction is under way and not finished: the portal opens only /induction until it is. */
  inductionPending?: boolean;
  /** A Super Admin completed the induction for them: show the "induction completed" screen once. */
  inductionCompletionUnseen?: boolean;
}

export interface RoleConfig {
  title: string;
  scope: 'Org' | 'Team' | 'Self';
  color: string;
  bg: string;
  description: string;
}

export interface LoginPayload {
  email: string;
  password: string;
}

/** Another device using the account, as told to someone who entered the right password. */
export interface ActiveDevice {
  /** e.g. "Chrome on Windows" */
  device: string;
  signedInAt: string;
}

export interface AuthResponse {
  /** Nobody was signed in: the account is in use on these devices and the person must confirm. */
  inUseOn?: ActiveDevice[];
  access_token?: string;
  accessToken?: string;
  refresh_token?: string;
  refreshToken?: string;
  user?: User;
  data?: {
    access_token?: string;
    accessToken?: string;
    refresh_token?: string;
    refreshToken?: string;
    user?: User;
  };
}

export interface ForgotPasswordPayload {
  email: string;
}

export interface ResetPasswordPayload {
  email: string;
  otp: string;
  newPassword: string;
}

export const ROLES: Record<UserRole, RoleConfig> = {
  SUPER_ADMIN: {
    title: 'Super Admin',
    scope: 'Org',
    color: 'text-rose-700',
    bg: 'bg-rose-50 border-rose-200',
    description: 'Full portal control, RBAC, Master Settings & Payroll Lock',
  },
  HR_ADMIN: {
    title: 'HR Admin',
    scope: 'Org',
    color: 'text-indigo-700',
    bg: 'bg-indigo-50 border-indigo-200',
    description: 'Operational control across all HRMS modules',
  },
  HR_COORDINATOR: {
    title: 'HR Coordinator',
    scope: 'Org',
    color: 'text-amber-700',
    bg: 'bg-amber-50 border-amber-200',
    description: 'HR coordination, leave review, recruitment & onboarding support',
  },
  TEAM_LEADER: {
    title: 'Team Lead',
    scope: 'Team',
    color: 'text-emerald-700',
    bg: 'bg-emerald-50 border-emerald-200',
    description: 'Team attendance, leave approvals & site visit verification',
  },
  EMPLOYEE: {
    title: 'Employee',
    scope: 'Self',
    color: 'text-slate-700',
    bg: 'bg-slate-100 border-slate-200',
    description: 'Self-service: Profile, QR, Attendance, Leave & Payslips',
  },
};
