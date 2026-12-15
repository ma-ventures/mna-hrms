import { EmploymentStatus, OffboardingStatus, Prisma } from '@prisma/client';

/**
 * A current member of a team: active or serving notice, and not someone whose
 * exit is complete. After an exit completes the user stays ACTIVE for 7 days so
 * they can download their letters (see OffboardingService), but they are no
 * longer part of the team, so Team Lead views must not list them.
 */
export function currentTeamMemberWhere(teamId: string): Prisma.UserWhereInput {
  return {
    teamId,
    isArchived: false,
    employmentStatus: { in: [EmploymentStatus.ACTIVE, EmploymentStatus.ON_NOTICE] },
    offboardingRequests: { none: { status: OffboardingStatus.COMPLETED } },
  };
}
