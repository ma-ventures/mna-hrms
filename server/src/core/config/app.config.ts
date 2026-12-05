export function getRequiredEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

/**
 * Timezone the scheduled jobs run in. Without it they follow the server's
 * clock, and a server on UTC would run the 9:45 AM latecomer scan at 3:15 PM IST.
 */
export const APP_TIMEZONE = process.env.APP_TIMEZONE?.trim() || 'Asia/Kolkata';

export const appConfig = () => ({
  port: Number(getRequiredEnv('PORT')),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  databaseUrl: getRequiredEnv('DATABASE_URL'),
  jwt: {
    secret: getRequiredEnv('JWT_SECRET'),
    refreshSecret: getRequiredEnv('JWT_REFRESH_SECRET'),
    expiresIn: getRequiredEnv('JWT_EXPIRES_IN'),
    refreshExpiresIn: getRequiredEnv('JWT_REFRESH_EXPIRES_IN'),
  },
  observe: {
    appKey: process.env.OBSERVE_APP_KEY ?? '',
    appSecret: process.env.OBSERVE_APP_SECRET ?? '',
  },
  smtp: {
    host: (process.env.SMTP_HOST ?? 'smtp.gmail.com').trim(),
    port: Number(process.env.SMTP_PORT ?? 465),
    secure: process.env.SMTP_SECURE
      ? process.env.SMTP_SECURE.trim().toLowerCase() === 'true'
      : Number(process.env.SMTP_PORT ?? 465) === 465,
    user: (process.env.SMTP_USER ?? '').trim(),
    pass: (process.env.SMTP_PASSWORD ?? process.env.SMTP_PASS ?? '').replace(/\s+/g, '').trim(),
    from: (
      process.env.SMTP_FROM ??
      process.env.SMTP_USER ??
      'Mark Anthony HRMS <no-reply@markanthony.in>'
    ).trim(),
  },
});

/**
 * Today's calendar date in the app timezone, as midnight UTC (the form
 * attendance dates are stored in). Using the UTC date directly is wrong
 * between midnight and 5:30 AM IST, when UTC is still on the previous day.
 */
export function todayInAppTimezone(now: Date = new Date()): Date {
  const ymd = new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return new Date(`${ymd}T00:00:00.000Z`);
}
