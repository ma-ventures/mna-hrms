const MINUTE = 60_000;

type TrackedRequest = Record<string, any>;

/**
 * Signed-in callers get their own counter; everyone else is counted by IP.
 * An office shares one public IP, so counting signed-in users by IP would
 * make colleagues use up each other's allowance.
 */
export function trackByUserOrIp(req: TrackedRequest): string {
  return req.user?.id ? `user:${req.user.id}` : `ip:${req.ip}`;
}

/**
 * For sign-in and password-reset routes: one counter per IP + account.
 * Per IP alone would lock out a whole office after a few people sign in;
 * per account alone would let anyone lock a colleague out.
 */
export function trackByIpAndEmail(req: TrackedRequest): string {
  const raw: unknown = req.body?.email;
  const email = typeof raw === 'string' ? raw.trim().toLowerCase().slice(0, 254) : '';
  return `ip:${req.ip}|email:${email}`;
}

/** Applies to every route that does not set its own limit. Counted per route. */
export const DEFAULT_RATE_LIMIT = {
  ttl: MINUTE,
  limit: Number(process.env.THROTTLE_LIMIT) || 120,
};

/** Per-route limits, all per minute. Pass one to `@Throttle()`. */
export const RATE_LIMITS = {
  login: { default: { ttl: MINUTE, limit: 5, getTracker: trackByIpAndEmail } },
  passwordResetRequest: { default: { ttl: MINUTE, limit: 3, getTracker: trackByIpAndEmail } },
  passwordResetVerify: { default: { ttl: MINUTE, limit: 5, getTracker: trackByIpAndEmail } },
  /** Every open tab refreshes its token; a whole office shares one IP. */
  tokenRefresh: { default: { ttl: MINUTE, limit: 300 } },
  publicForm: { default: { ttl: MINUTE, limit: 10 } },
  publicLookup: { default: { ttl: MINUTE, limit: 30 } },
  /** One face terminal or sync job sends every employee's records from one IP. */
  devicePunch: { default: { ttl: MINUTE, limit: 600 } },
};

export const RATE_LIMIT_MESSAGE = 'Too many requests. Please wait a minute and try again.';
