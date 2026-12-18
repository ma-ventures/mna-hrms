import type { User } from '../auth/types';

/**
 * A new joiner is held on the induction until the Grand Final Quiz is passed:
 * signing in opens it, and every other page leads back to it. The server sets
 * inductionPending (from the first sign-in on, never for Super Admin);
 * offboarded people on grace access may only see their letters.
 */
export function startsInInduction(
  user: Pick<User, 'role' | 'inductionPending' | 'isOffboardedGraceAccess'>,
  employeeMode: boolean,
): boolean {
  return inIndividualScope(user.role, employeeMode) && Boolean(user.inductionPending) && !user.isOffboardedGraceAccess;
}

/**
 * The induction belongs to the individual scope: an employee always, and HR or a team lead
 * only while in their Employee View. Their admin view (organisation scope) never shows it,
 * and Super Admin never takes it.
 */
export function inIndividualScope(role: User['role'] | undefined, employeeMode: boolean): boolean {
  if (role === 'EMPLOYEE') return true;
  return employeeMode && (role === 'TEAM_LEADER' || role === 'HR_ADMIN' || role === 'HR_COORDINATOR');
}

/**
 * Router state for the trip to the dashboard after the Grand Final Quiz is
 * passed: the dashboard then opens its welcome tour by itself, once.
 */
export const HOME_TOUR_STATE = { homeTour: true } as const;

export function wantsHomeTour(state: unknown): boolean {
  return Boolean(state && typeof state === 'object' && (state as { homeTour?: unknown }).homeTour === true);
}
