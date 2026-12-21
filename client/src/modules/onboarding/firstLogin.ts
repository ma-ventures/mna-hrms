import type { User } from '../auth/types';

/**
 * A new joiner is held on the induction until the Grand Final Quiz is passed:
 * signing in opens it, and every other page leads back to it. The server sets
 * inductionPending (from the first sign-in on, never for Super Admin);
 * offboarded people on grace access may only see their letters. Team leads and HR
 * are held on it only in their Employee View (see inductionView).
 */
export function startsInInduction(
  user: Pick<User, 'role' | 'inductionPending' | 'isOffboardedGraceAccess'>,
  employeeMode: boolean,
): boolean {
  return inductionView(user.role, employeeMode) && Boolean(user.inductionPending) && !user.isOffboardedGraceAccess;
}

/**
 * The Grand Final Quiz result page, with its "induction completed" message and
 * "Go to my dashboard" button. Also shown once after a Super Admin override.
 */
export const INDUCTION_COMPLETED_PATH = '/induction/chapters/21/result';

/**
 * A Super Admin completed this person's induction for them and they have not seen
 * the "induction completed" message yet: the final quiz result page opens once, then
 * the dashboard. Shown in the same view as the induction itself.
 */
export function showsInductionCompletion(
  user: Pick<User, 'role' | 'inductionCompletionUnseen' | 'isOffboardedGraceAccess'>,
  employeeMode: boolean,
): boolean {
  return (
    inductionView(user.role, employeeMode) &&
    Boolean(user.inductionCompletionUnseen) &&
    !user.isOffboardedGraceAccess
  );
}

/** Roles that can switch to Employee View and take the induction there. */
const TAKES_INDUCTION_IN_EMPLOYEE_VIEW: ReadonlyArray<User['role']> = [
  'TEAM_LEADER',
  'HR_ADMIN',
  'HR_COORDINATOR',
];

/**
 * Whether the current view is one where the induction shows: an employee always; a team
 * lead or HR only in their Employee View, never in their own view; Super Admin never.
 */
export function inductionView(role: User['role'] | undefined, employeeMode: boolean): boolean {
  if (role === 'EMPLOYEE') return true;
  return employeeMode && role !== undefined && TAKES_INDUCTION_IN_EMPLOYEE_VIEW.includes(role);
}

/**
 * Router state for the trip to the dashboard after the Grand Final Quiz is
 * passed: the dashboard then opens its welcome tour by itself, once.
 */
export const HOME_TOUR_STATE = { homeTour: true } as const;

export function wantsHomeTour(state: unknown): boolean {
  return Boolean(state && typeof state === 'object' && (state as { homeTour?: unknown }).homeTour === true);
}
