import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { AppRole, ROLES_KEY } from '../../core/decorators/roles.decorator.js';
import { RolesGuard } from '../../core/guards/roles.guard.js';
import { OnboardingController } from './onboarding.controller.js';

/** The induction override is Super Admin only: no other role, and no permission, opens it. */
describe('OnboardingController induction override access', () => {
  const reflector = new Reflector();
  const guard = new RolesGuard(reflector);
  const handlers = [
    OnboardingController.prototype.getInductionStatus,
    OnboardingController.prototype.forceCompleteInduction,
  ];

  const contextFor = (handler: unknown, role: string) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ user: { role, permissions: ['employees:manage_all'] } }) }),
      getHandler: () => handler,
      getClass: () => OnboardingController,
    }) as never;

  it('is marked for Super Admin only', () => {
    for (const handler of handlers) {
      expect(reflector.get(ROLES_KEY, handler)).toEqual([AppRole.SUPER_ADMIN]);
    }
  });

  it('lets Super Admin in and turns every other role away', () => {
    for (const handler of handlers) {
      expect(guard.canActivate(contextFor(handler, AppRole.SUPER_ADMIN))).toBe(true);
      for (const role of [AppRole.HR_ADMIN, AppRole.HR_COORDINATOR, AppRole.TEAM_LEADER, AppRole.EMPLOYEE]) {
        expect(guard.canActivate(contextFor(handler, role))).toBe(false);
      }
    }
  });
});
