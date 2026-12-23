import { AppRole } from '../../../core/decorators/roles.decorator.js';

export interface JwtPayload {
  sub: string;
  email: string;
  employeeId: string;
  role: AppRole;
  /** auth_sessions id: lets every request check the device is still signed in. */
  sid?: string;
  /** Issued-at (seconds), set by the JWT library. */
  iat?: number;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  employeeId: string;
  name: string;
  role: AppRole;
  roleId?: string;
  permissions: string[];
  isOffboardedGraceAccess?: boolean;
}
