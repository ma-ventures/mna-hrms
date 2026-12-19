import type { User } from '../auth/types';

/**
 * A new joiner is held on the induction until the Grand Final Quiz is passed:
 * signing in opens it, and every other page leads back to it. The server sets
 * inductionPending (from the first sign-in on, never for Super Admin);
 * offboarded people on grace access may only see their letters.
 */
export function startsInInduction(user: Pick<User, 'role' | 'inductionPending' | 'isOffboardedGraceAccess'>): boolean {
  return takesInduction(user.role) && Boolean(user.inductionPending) && !user.isOffboardedGraceAccess;
}

/**
 * The Grand Final Quiz result page, with its "induction completed" message and
 * "Go to my dashboard" button. Also shown once after a Super Admin override.
 */
export const INDUCTION_COMPLETED_PATH = '/induction/chapters/21/result';

/**
 * A Super Admin completed this person's induction for them and they have not seen
 * the "induction completed" message yet: the final quiz result page opens once, then
 * the dashboard.
 */
export function showsInductionCompletion(
  user: Pick<User, 'inductionCompletionUnseen' | 'isOffboardedGraceAccess'>,
): boolean {
  return Boolean(user.inductionCompletionUnseen) && !user.isOffboardedGraceAccess;
}

/**
 * The induction is for individual scope only: employees and team leads. HR and Super Admin
 * (organisation scope) never see it; the server never marks them as pending either.
 */
export function takesInduction(role: User['role'] | undefined): boolean {
  return role === 'EMPLOYEE' || role === 'TEAM_LEADER';
}

/**
 * Router state for the trip to the dashboard after the Grand Final Quiz is
 * passed: the dashboard then opens its welcome tour by itself, once.
 */
export const HOME_TOUR_STATE = { homeTour: true } as const;

export function wantsHomeTour(state: unknown): boolean {
  return Boolean(state && typeof state === 'object' && (state as { homeTour?: unknown }).homeTour === true);
}
