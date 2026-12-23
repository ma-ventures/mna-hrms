import { UnauthorizedException } from '@nestjs/common';
import { EmploymentStatus, Role } from '@prisma/client';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AppRole } from '../../../core/decorators/roles.decorator.js';
import { JwtStrategy } from './jwt.strategy.js';

describe('JwtStrategy session check', () => {
  beforeAll(() => {
    process.env.JWT_SECRET ||= 'test-secret';
  });

  const make = (active: boolean) => {
    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'u1', email: 'a@b.c', employeeId: 'E1', name: 'A', role: Role.EMPLOYEE, roleId: 'r1',
          isArchived: false, employmentStatus: EmploymentStatus.ACTIVE, roleDefinition: { permissions: [] },
        }),
      },
      offboardingRequest: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const sessions = { isActive: vi.fn().mockResolvedValue(active) };
    return { strategy: new JwtStrategy(prisma as never, sessions as never), sessions };
  };
  const payload = (sid?: string) => ({ sub: 'u1', email: 'a@b.c', employeeId: 'E1', role: AppRole.EMPLOYEE, ...(sid ? { sid } : {}) });

  it('refuses a token whose session was ended (signed in on another device)', async () => {
    const { strategy } = make(false);
    await expect(strategy.validate(payload('old-phone'))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('accepts a live session and caches the check briefly', async () => {
    const { strategy, sessions } = make(true);
    await strategy.validate(payload('pc'));
    await strategy.validate(payload('pc'));
    expect(sessions.isActive).toHaveBeenCalledTimes(1);
  });

  it('tokens from before session ids existed still work', async () => {
    const { strategy, sessions } = make(false);
    await expect(strategy.validate(payload())).resolves.toMatchObject({ id: 'u1' });
    expect(sessions.isActive).not.toHaveBeenCalled();
  });
});
