/**
 * Every account needs a unique email, but HR may not have one for everybody yet. Such a person
 * gets a stand-in address made from their employee ID. ".invalid" is reserved and never exists
 * (RFC 2606), so nobody can receive its mail; MailService does not send to it either.
 */
const DOMAIN = '@no-email.invalid';

export const placeholderEmail = (employeeId: string) =>
  `${employeeId.toLowerCase().replace(/[^a-z0-9._-]/g, '-')}${DOMAIN}`;

/** Also true for the "Name <address>" form. */
export const isPlaceholderEmail = (email: string | null | undefined) =>
  (email ?? '').trim().replace(/>$/, '').toLowerCase().endsWith(DOMAIN);
