import { ForbiddenException } from '@nestjs/common';
import { AppRole } from '../decorators/roles.decorator.js';

/** Roles that only a Super Admin may grant or take away. */
const PRIVILEGED_ROLES: readonly string[] = [AppRole.SUPER_ADMIN, AppRole.HR_ADMIN];

export function isPrivilegedRole(role: string | null | undefined): boolean {
  return !!role && PRIVILEGED_ROLES.includes(role);
}

/**
 * Throws unless the actor may give `targetRole` to a user.
 * Pass `currentRole` when changing an existing user, so that a non-Super-Admin
 * also cannot demote a Super Admin or HR Admin.
 */
export function assertCanAssignRole(
  actorRole: string,
  targetRole: string,
  currentRole?: string | null,
): void {
  if (actorRole === AppRole.SUPER_ADMIN) return;

  if (isPrivilegedRole(targetRole)) {
    throw new ForbiddenException('Only a Super Admin can assign the Super Admin or HR Admin role');
  }
  if (isPrivilegedRole(currentRole)) {
    throw new ForbiddenException(
      'Only a Super Admin can change the role of a Super Admin or HR Admin',
    );
  }
}
