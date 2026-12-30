import { EmploymentStatus, Prisma } from '@prisma/client';
import { OPEN_EXIT_WHERE } from './open-exit.where.js';

/**
 * A current member of a team: active or serving notice, and not someone whose
 * exit is complete. After an exit completes the user stays ACTIVE for 7 days so
 * they can download their letters (see OffboardingService), but they are no
 * longer part of the team, so Team Lead views must not list them. Someone HR made
 * active again is back in the team.
 */
export function currentTeamMemberWhere(teamId: string): Prisma.UserWhereInput {
  return {
    teamId,
    isArchived: false,
    employmentStatus: { in: [EmploymentStatus.ACTIVE, EmploymentStatus.ON_NOTICE] },
    offboardingRequests: { none: OPEN_EXIT_WHERE },
  };
}
