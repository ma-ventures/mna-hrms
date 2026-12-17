import { Controller, ForbiddenException, Get } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { AppRole, Roles } from '../decorators/roles.decorator.js';
import { RolesGuard } from './roles.guard.js';

@Controller('letters')
class LettersStub {
  @Get(':id')
  getOne() {}
}

@Controller('employees')
class EmployeesStub {
  @Get('me')
  me() {}

  @Get()
  list() {}
}

@Controller('payroll')
class PayrollStub {
  @Roles(AppRole.HR_ADMIN)
  @Get('runs')
  runs() {}
}

function contextFor(cls: new () => object, handler: string, user: object): ExecutionContext {
  return {
    getClass: () => cls,
    getHandler: () => (cls.prototype as Record<string, unknown>)[handler],
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());
  const employee = { id: 'u-1', role: AppRole.EMPLOYEE };
  const offboarded = { ...employee, isOffboardedGraceAccess: true };

  it('still enforces @Roles for normal users', () => {
    expect(guard.canActivate(contextFor(PayrollStub, 'runs', employee))).toBe(false);
    expect(guard.canActivate(contextFor(EmployeesStub, 'list', employee))).toBe(true);
  });

  it('lets an offboarded user reach their letters and own profile', () => {
    expect(guard.canActivate(contextFor(LettersStub, 'getOne', offboarded))).toBe(true);
    expect(guard.canActivate(contextFor(EmployeesStub, 'me', offboarded))).toBe(true);
  });

  it('blocks an offboarded user from everything else, even with an allowed role', () => {
    expect(() => guard.canActivate(contextFor(EmployeesStub, 'list', offboarded))).toThrow(
      ForbiddenException,
    );
    const offboardedHr = { ...offboarded, role: AppRole.HR_ADMIN };
    expect(() => guard.canActivate(contextFor(PayrollStub, 'runs', offboardedHr))).toThrow(
      ForbiddenException,
    );
  });
});
