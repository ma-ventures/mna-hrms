import type { User } from '../auth/types';

/**
 * A new joiner's very first sign-in opens the induction instead of the dashboard.
 * Super Admin is left out (not a new joiner), and so are offboarded people on
 * grace access, who may only see their letters.
 */
export function startsInInduction(user: Pick<User, 'role' | 'firstLogin' | 'isOffboardedGraceAccess'>): boolean {
  return Boolean(user.firstLogin) && !user.isOffboardedGraceAccess && user.role !== 'SUPER_ADMIN';
}

/**
 * Router state for the trip to the dashboard after the Grand Final Quiz is
 * passed: the dashboard then opens its welcome tour by itself, once.
 */
export const HOME_TOUR_STATE = { homeTour: true } as const;

export function wantsHomeTour(state: unknown): boolean {
  return Boolean(state && typeof state === 'object' && (state as { homeTour?: unknown }).homeTour === true);
}

/** Router state set by the quiz page, so only a fresh pass moves the person on by itself. */
export const JUST_SUBMITTED_STATE = { justSubmitted: true } as const;

export function isJustSubmitted(state: unknown): boolean {
  return Boolean(state && typeof state === 'object' && (state as { justSubmitted?: unknown }).justSubmitted === true);
}
