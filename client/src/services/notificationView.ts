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
  'MY_PUNCH_IN',
  'MY_PUNCH_OUT',
]);

const WORK_TYPES = new Set([
  'LEAVE_PENDING',
  'LEAVE_CANCELLED',
  'ATTENDANCE_REGULARIZATION',
  'BIOMETRIC_UNMAPPED',
  'INTERNSHIP_COMPLETED',
  'OFFBOARDING_RESIGNATION',
  'PUNCH_IN',
  'PUNCH_OUT',
]);

export function notificationView(type: string | undefined | null): NotificationView {
  if (!type) return null;
  if (PERSONAL_TYPES.has(type)) return 'EMPLOYEE';
  if (WORK_TYPES.has(type) || type.startsWith('RECRUITMENT_')) return 'OWN_ROLE';
  return null;
}

/**
 * Where a notification opens. Notifications saved before their links named a tab
 * still carry a bare page link; send those to the tab they are about.
 */
export function notificationLink(type: string | undefined | null, link: string): string {
  if (!type) return link;
  if (link === '/recruitment' && type.startsWith('RECRUITMENT_')) return '/recruitment?tab=candidates';
  if (link === '/leave' && type.startsWith('HOLIDAY_')) return '/leave?tab=calendar';
  if (link === '/leave' && type.startsWith('LEAVE_')) return '/leave?tab=requests';
  if (link === '/offboarding' && type === 'OFFBOARDING_RESIGNATION') return '/offboarding?status=PENDING_APPROVAL';
  return link;
}
