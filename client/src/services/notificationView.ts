/**
 * Which view a notification belongs to, for people who can switch between their
 * own view (Team Lead, HR Admin, HR Coordinator) and Employee View:
 *
 * - 'EMPLOYEE': about the person themself (their leave, attendance, assets,
 *   letters, payslips, resignation, induction): opened in Employee View.
 * - 'OWN_ROLE': work for them to handle (a leave to approve, a regularization
 *   request, recruitment, a resignation to accept): opened in their own view.
 * - null: for everyone alike (holidays, general notices): the view stays as it is.
 *
 * Types are set by the server's notifyUser / notifyRoles calls.
 */
export type NotificationView = 'EMPLOYEE' | 'OWN_ROLE' | null;

const PERSONAL_TYPES = new Set([
  'LEAVE_APPROVED',
  'LEAVE_REJECTED',
  'LEAVE_PROGRESS',
  'LEAVE_UPDATED',
  'ATTENDANCE_APPROVED',
  'ATTENDANCE_REJECTED',
  'ATTENDANCE_EDITED',
  'ASSET_ASSIGNED',
  'EMPLOYEE_KYC_VERIFIED',
  'OFFICIAL_LETTER_ISSUED',
  'PAYROLL_PAID',
  'PAYSLIP_RELEASED',
  'INDUCTION_PROGRESS',
  'OFFBOARDING_STARTED',
  'OFFBOARDING_SUBMITTED',
  'OFFBOARDING_TERMINATED',
  'OFFBOARDING_APPROVED',
  'OFFBOARDING_NOC',
  'OFFBOARDING_COMPLETED',
  'OFFBOARDING_WITHDRAWN',
]);

const WORK_TYPES = new Set([
  'LEAVE_PENDING',
  'LEAVE_CANCELLED',
  'ATTENDANCE_REGULARIZATION',
  'BIOMETRIC_UNMAPPED',
  'INTERNSHIP_COMPLETED',
  'OFFBOARDING_RESIGNATION',
]);

export function notificationView(type: string | undefined | null): NotificationView {
  if (!type) return null;
  if (PERSONAL_TYPES.has(type)) return 'EMPLOYEE';
  if (WORK_TYPES.has(type) || type.startsWith('RECRUITMENT_')) return 'OWN_ROLE';
  return null;
}
