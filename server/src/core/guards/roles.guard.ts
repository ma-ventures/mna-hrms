import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants.js';
import { Reflector } from '@nestjs/core';
import { AppRole, ROLES_KEY } from '../decorators/roles.decorator.js';

/**
 * In the 7 days after offboarding completes, a former employee may only read their
 * official letters. These are the routes the letters page needs: controller path,
 * and optionally the only handler paths allowed inside it.
 */
const GRACE_ACCESS_ROUTES: Record<string, string[] | null> = {
  auth: null,
  letters: null,
  notifications: null,
  employees: ['me'],
};

const normalisePath = (path: unknown) =>
  (Array.isArray(path) ? path[0] : path)?.toString().replace(/^\/+|\/+$/g, '') ?? '';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const { user } = context.switchToHttp().getRequest();

    if (user?.isOffboardedGraceAccess && !this.isGraceAccessRoute(context)) {
      throw new ForbiddenException('Your portal access is limited to your official letters.');
    }

    const requiredRoles = this.reflector.getAllAndOverride<AppRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }
    if (!user?.role) {
      return false;
    }
    return requiredRoles.includes(user.role);
  }

  private isGraceAccessRoute(context: ExecutionContext): boolean {
    const controllerPath = normalisePath(this.reflector.get(PATH_METADATA, context.getClass()));
    if (!(controllerPath in GRACE_ACCESS_ROUTES)) return false;
    const handlers = GRACE_ACCESS_ROUTES[controllerPath];
    if (handlers === null) return true;
    return handlers.includes(normalisePath(this.reflector.get(PATH_METADATA, context.getHandler())));
  }
}
