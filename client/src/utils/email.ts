/** The server's stand-in address for people HR has no email for yet (placeholder-email.ts there). */
const PLACEHOLDER_DOMAIN = '@no-email.invalid';

/** An employee's email for reading, or "No email yet". */
export function emailLabel(email: string | null | undefined): string {
  return !email || email.toLowerCase().endsWith(PLACEHOLDER_DOMAIN) ? 'No email yet' : email;
}
