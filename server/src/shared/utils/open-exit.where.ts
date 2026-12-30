import { OffboardingStatus, Prisma } from '@prisma/client';

/**
 * A completed exit of someone who is still gone.
 *
 * When HR makes a former employee active again (Settings > Users & Access), the exit stays
 * COMPLETED as history and its `withdrawnAt` holds the day they came back (midnight UTC of
 * the office calendar day, like attendance dates). Anything asking "has this person left?"
 * must use this instead of the COMPLETED status alone.
 */
export const OPEN_EXIT_WHERE = {
  status: OffboardingStatus.COMPLETED,
  withdrawnAt: null,
} satisfies Prisma.OffboardingRequestWhereInput;
