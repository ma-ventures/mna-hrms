import type { Prisma } from '@prisma/client';

/**
 * The audit table stores only an action name (e.g. `PAYROLL_LOCKED`).
 * Everything the audit screen needs beyond that (which module the action
 * belongs to, whether it is routine noise, who really triggered it) is
 * worked out from the name here, so no writer has to change.
 */

interface ActionMatcher {
  exact?: string[];
  prefixes?: string[];
}

export const AUDIT_MODULES = [
  'AUTH',
  'ACCESS',
  'EMPLOYEES',
  'PUNCHES',
  'ATTENDANCE',
  'LEAVE',
  'PAYROLL',
  'RECRUITMENT',
  'LETTERS',
  'OFFBOARDING',
  'ASSETS',
  'SETTINGS',
  'SYSTEM',
  'OTHER',
] as const;

export type AuditModule = (typeof AUDIT_MODULES)[number];

/** `OTHER` has no matcher: it is whatever none of these match. */
const MODULE_MATCHERS: Record<Exclude<AuditModule, 'OTHER'>, ActionMatcher> = {
  AUTH: { exact: ['LOGIN', 'LOGOUT'], prefixes: ['LOGIN_', 'PASSWORD_'] },
  ACCESS: { prefixes: ['ROLE_', 'USER_'] },
  EMPLOYEES: {
    prefixes: [
      'EMPLOYEE_',
      'EMPLOYEES_',
      'DOCUMENT_',
      'INTERN_',
      'TERMINATION_',
      'ID_CARD_',
      'DIGITAL_ID_CARD_',
      'PHYSICAL_ID_CARD_',
    ],
  },
  // Biometric / site punches (PUNCH_IN, PUNCH_OUT, SITE_PUNCH_IN, SITE_PUNCH_OUT).
  PUNCHES: { prefixes: ['PUNCH_', 'SITE_PUNCH_'] },
  ATTENDANCE: { prefixes: ['ATTENDANCE_'] },
  LEAVE: { prefixes: ['LEAVE_', 'HOLIDAY_'] },
  PAYROLL: { prefixes: ['PAYROLL_', 'PAYSLIP_'] },
  RECRUITMENT: { prefixes: ['CANDIDATE_'] },
  LETTERS: {
    prefixes: [
      'OFFER_LETTER_',
      'OFFICIAL_LETTER_',
      'EXPERIENCE_LETTER_',
      'RELIEVING_LETTER_',
      'INTERNSHIP_LETTER_',
    ],
  },
  OFFBOARDING: { prefixes: ['OFFBOARDING_'] },
  ASSETS: { prefixes: ['ASSET_'] },
  SETTINGS: { prefixes: ['DEPARTMENT_', 'DESIGNATION_', 'TEAM_', 'SHIFT_'] },
  SYSTEM: { exact: ['INTERNSHIP_COMPLETED_NOTIFIED'], prefixes: ['NOTIFICATIONS_'] },
};

/**
 * High-volume, low-value events. Left out of the "All" view unless asked for;
 * a module's own section always shows them.
 */
const ROUTINE_ACTIONS: ActionMatcher = {
  exact: [
    'LOGIN',
    'LOGOUT',
    'NOTIFICATIONS_AUTO_CLEANED',
    'OFFBOARDING_LAST_DAY_NOTIFIED',
    'INTERNSHIP_COMPLETED_NOTIFIED',
  ],
  prefixes: ['ID_CARD_', 'DIGITAL_ID_CARD_', 'PHYSICAL_ID_CARD_', 'PUNCH_', 'SITE_PUNCH_'],
};

/**
 * Every audit row must name a user, so scheduled jobs and public pages are
 * stored under a stand-in account. These lists say which actions those are,
 * so the screen does not show the stand-in as the person responsible.
 */
const SYSTEM_ACTIONS: ActionMatcher = {
  exact: [
    'NOTIFICATIONS_AUTO_CLEANED',
    'OFFBOARDING_LAST_DAY_NOTIFIED',
    'INTERNSHIP_COMPLETED_NOTIFIED',
  ],
};

const PUBLIC_ACTIONS: ActionMatcher = {
  exact: ['CANDIDATE_WALKIN_REGISTERED', 'ID_CARD_QR_SCAN', 'LOGIN_FAILED'],
  prefixes: ['PASSWORD_RESET_'],
};

export type AuditActorKind = 'USER' | 'SYSTEM' | 'PUBLIC';

function matches(actionType: string, matcher: ActionMatcher): boolean {
  return (
    (matcher.exact?.includes(actionType) ?? false) ||
    (matcher.prefixes?.some((prefix) => actionType.startsWith(prefix)) ?? false)
  );
}

function toWhere(matcher: ActionMatcher): Prisma.SystemAuditLogWhereInput[] {
  return [
    ...(matcher.exact?.length ? [{ actionType: { in: matcher.exact } }] : []),
    ...(matcher.prefixes ?? []).map((prefix) => ({ actionType: { startsWith: prefix } })),
  ];
}

export function moduleOf(actionType: string): AuditModule {
  for (const [module, matcher] of Object.entries(MODULE_MATCHERS)) {
    if (matches(actionType, matcher)) return module as AuditModule;
  }
  return 'OTHER';
}

export function actorKindOf(actionType: string): AuditActorKind {
  if (matches(actionType, SYSTEM_ACTIONS)) return 'SYSTEM';
  if (matches(actionType, PUBLIC_ACTIONS)) return 'PUBLIC';
  return 'USER';
}

export function isRoutineAction(actionType: string): boolean {
  return matches(actionType, ROUTINE_ACTIONS);
}

/** Database filter for one module. */
export function moduleWhere(module: AuditModule): Prisma.SystemAuditLogWhereInput {
  if (module === 'OTHER') {
    return { NOT: Object.values(MODULE_MATCHERS).flatMap(toWhere) };
  }
  return { OR: toWhere(MODULE_MATCHERS[module]) };
}

/** Database filter that leaves routine events out. */
export function excludeRoutineWhere(): Prisma.SystemAuditLogWhereInput {
  return { NOT: toWhere(ROUTINE_ACTIONS) };
}
