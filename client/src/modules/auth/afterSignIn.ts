import { RETURN_TO_KEY } from '../../components/auth/SessionEndedScreen';
import { INDUCTION_COMPLETED_PATH, showsInductionCompletion, startsInInduction } from '../onboarding/firstLogin';
import type { User } from './types';

/**
 * Where a person lands right after signing in. Both the login form and the
 * guard around /login redirect here; they race each other once the user is
 * set, so they must agree on the destination.
 *
 * - A new joiner's very first sign-in opens the induction (the dashboard and its
 *   welcome tour follow once the Grand Final Quiz is passed). A saved return
 *   page is ignored then: it belongs to whoever's session ended before.
 * - After a "session ended" screen: the page they were on.
 * - Otherwise: the dashboard.
 *
 * The saved return page is only read here; ProtectedRoute clears it once a
 * signed-in page has opened.
 */
export function afterSignInPath(user: User): string {
  // Signing in always opens the person's own view (Employee View is switched off),
  // so only an employee starts in the induction; team leads and HR see it in Employee View.
  if (startsInInduction(user, false)) return '/induction';
  if (showsInductionCompletion(user, false)) return INDUCTION_COMPLETED_PATH;
  const returnTo = sessionStorage.getItem(RETURN_TO_KEY);
  return returnTo && returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/dashboard';
}
