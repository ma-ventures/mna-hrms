import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { EmploymentStatus, Role } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRole } from '../../core/decorators/roles.decorator.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { MailService } from '../../shared/mail/mail.service.js';
import { AuthService } from './auth.service.js';
import type { AuthSessionService } from './auth-session.service.js';

describe('AuthService', () => {
  let service: AuthService;
  let prisma: {
    user: {
      findFirst: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    offboardingRequest: {
      findFirst: ReturnType<typeof vi.fn>;
    };
    inductionLearningState: {
      findUnique: ReturnType<typeof vi.fn>;
      upsert: ReturnType<typeof vi.fn>;
    };
  };
  let jwtService: {
    signAsync: ReturnType<typeof vi.fn>;
    verifyAsync: ReturnType<typeof vi.fn>;
  };
  let auditService: {
    log: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    process.env.JWT_SECRET = 'test-jwt-secret';
    process.env.JWT_REFRESH_SECRET = 'test-jwt-refresh-secret';
    process.env.JWT_EXPIRES_IN = '15m';
    process.env.JWT_REFRESH_EXPIRES_IN = '7d';

    prisma = {
      user: {
        findFirst: vi.fn(),
        findUnique: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
      },
      offboardingRequest: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      inductionLearningState: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({}),
      },
    };
    jwtService = {
      signAsync: vi.fn().mockResolvedValue('signed-jwt-token'),
      verifyAsync: vi.fn(),
    };
    auditService = {
      log: vi.fn().mockResolvedValue({}),
    };

    service = new AuthService(
      prisma as unknown as PrismaService,
      jwtService as unknown as JwtService,
      auditService as unknown as AuditService,
      {
        isConfigured: vi.fn().mockReturnValue(false),
        sendMail: vi.fn(),
      } as unknown as MailService,
      // Behaves as if the auth_sessions table doesn't exist: legacy single-session path.
      {
        create: vi.fn().mockResolvedValue(false),
        rotate: vi.fn().mockResolvedValue(false),
        end: vi.fn().mockResolvedValue(false),
        endAll: vi.fn().mockResolvedValue(false),
      } as unknown as AuthSessionService,
    );
  });

  it('should authenticate active user, issue tokens, and record LOGIN audit log', async () => {
    const passwordHash = await bcrypt.hash('Secret@123', 4);
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      employeeId: 'EMP-001',
      email: 'admin@markanthony.in',
      name: 'Super Admin',
      passwordHash,
      role: Role.SUPER_ADMIN,
      employmentStatus: EmploymentStatus.ACTIVE,
      isArchived: false,
    });
    prisma.user.update.mockResolvedValue({});

    const result = await service.login(
      { email: 'admin@markanthony.in', password: 'Secret@123' },
      { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    );

    expect(result.accessToken).toBe('signed-jwt-token');
    expect(result.refreshToken).toBe('signed-jwt-token');
    expect(result.user.role).toBe(AppRole.SUPER_ADMIN);
    expect(prisma.user.update).toHaveBeenCalledTimes(1);
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: 'user-1',
        actionType: 'LOGIN',
      }),
    );
  });

  describe('first sign-in flag (welcome tour)', () => {
    const userWith = async (lastLoginAt: Date | null) => ({
      id: 'user-1',
      employeeId: 'EMP-001',
      email: 'new@markanthony.in',
      name: 'New Joiner',
      passwordHash: await bcrypt.hash('Secret@123', 4),
      role: Role.EMPLOYEE,
      employmentStatus: EmploymentStatus.ACTIVE,
      isArchived: false,
      lastLoginAt,
    });

    it('marks the login of someone who never signed in before', async () => {
      prisma.user.findUnique.mockResolvedValue(await userWith(null));
      prisma.user.update.mockResolvedValue({});
      const result = await service.login({ email: 'new@markanthony.in', password: 'Secret@123' }, {});
      expect(result.user.firstLogin).toBe(true);
    });

    it('leaves it off once they have signed in before', async () => {
      prisma.user.findUnique.mockResolvedValue(await userWith(new Date('2026-12-01T09:00:00Z')));
      prisma.user.update.mockResolvedValue({});
      const result = await service.login({ email: 'new@markanthony.in', password: 'Secret@123' }, {});
      expect(result.user.firstLogin).toBeUndefined();
    });

    it('starts the induction on the first sign-in and holds the user on it', async () => {
      prisma.user.findUnique.mockResolvedValue(await userWith(null));
      prisma.user.update.mockResolvedValue({});
      prisma.inductionLearningState.findUnique.mockResolvedValue({ state: { welcomeVideoCompleted: false } });
      const result = await service.login({ email: 'new@markanthony.in', password: 'Secret@123' }, {});
      expect(prisma.inductionLearningState.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ where: { userId: 'user-1' }, update: {} }),
      );
      expect(result.user.inductionPending).toBe(true);
    });

    it('starts it for team leads and HR too (for their Employee View), but never for Super Admin', async () => {
      prisma.user.update.mockResolvedValue({});
      prisma.inductionLearningState.findUnique.mockResolvedValue({ state: { welcomeVideoCompleted: false } });
      for (const role of [Role.TEAM_LEADER, Role.HR_ADMIN, Role.HR_COORDINATOR]) {
        prisma.inductionLearningState.upsert.mockClear();
        prisma.user.findUnique.mockResolvedValue({ ...(await userWith(null)), role });
        const result = await service.login({ email: 'new@markanthony.in', password: 'Secret@123' }, {});
        expect(prisma.inductionLearningState.upsert).toHaveBeenCalled();
        expect(result.user.inductionPending).toBe(true);
      }
      prisma.inductionLearningState.upsert.mockClear();
      prisma.user.findUnique.mockResolvedValue({ ...(await userWith(null)), role: Role.SUPER_ADMIN });
      const admin = await service.login({ email: 'new@markanthony.in', password: 'Secret@123' }, {});
      expect(prisma.inductionLearningState.upsert).not.toHaveBeenCalled();
      expect(admin.user.inductionPending).toBeUndefined();
    });

    it('does not start an induction for someone who signed in before', async () => {
      prisma.user.findUnique.mockResolvedValue(await userWith(new Date('2026-12-01T09:00:00Z')));
      prisma.user.update.mockResolvedValue({});
      const result = await service.login({ email: 'new@markanthony.in', password: 'Secret@123' }, {});
      expect(prisma.inductionLearningState.upsert).not.toHaveBeenCalled();
      expect(result.user.inductionPending).toBeUndefined();
    });
  });

  describe('inductionPending on the profile', () => {
    const profileUser = {
      id: 'user-1',
      email: 'new@markanthony.in',
      employeeId: 'EMP-001',
      name: 'New Joiner',
      role: AppRole.EMPLOYEE,
      permissions: [],
    };
    const complete = {
      welcomeVideoCompleted: true,
      chapters: Object.fromEntries(
        [...Array.from({ length: 18 }, (_, i) => i + 1), 21].map((n) => [String(n), { completed: true }]),
      ),
    };

    it('is set while the induction is not finished', async () => {
      prisma.inductionLearningState.findUnique.mockResolvedValue({ state: { ...complete, chapters: {} } });
      expect((await service.getProfile(profileUser)).inductionPending).toBe(true);
    });

    it('is cleared once the Grand Final Quiz is passed', async () => {
      prisma.inductionLearningState.findUnique.mockResolvedValue({ state: complete });
      const profile = await service.getProfile(profileUser);
      expect(profile.inductionPending).toBeUndefined();
      expect(profile.inductionCompletionUnseen).toBeUndefined();
    });

    it('flags a Super Admin completion until its completion screen has been seen', async () => {
      prisma.inductionLearningState.findUnique.mockResolvedValue({
        state: { ...complete, manualCompletion: { byUserId: 'admin-1', at: '2026-12-19T10:00:00.000Z' } },
      });
      const unseen = await service.getProfile(profileUser);
      expect(unseen.inductionPending).toBeUndefined();
      expect(unseen.inductionCompletionUnseen).toBe(true);

      prisma.inductionLearningState.findUnique.mockResolvedValue({
        state: {
          ...complete,
          manualCompletion: { byUserId: 'admin-1', at: '2026-12-19T10:00:00.000Z', seenAt: '2026-12-19T11:00:00.000Z' },
        },
      });
      expect((await service.getProfile(profileUser)).inductionCompletionUnseen).toBeUndefined();
    });

    it('is set for HR with an unfinished induction (shown in their Employee View), never for Super Admin', async () => {
      prisma.inductionLearningState.findUnique.mockResolvedValue({ state: { ...complete, chapters: {} } });
      expect((await service.getProfile({ ...profileUser, role: AppRole.HR_ADMIN })).inductionPending).toBe(true);
      expect((await service.getProfile({ ...profileUser, role: AppRole.SUPER_ADMIN })).inductionPending).toBeUndefined();
    });

    it('is never set for employees who never started an induction', async () => {
      expect((await service.getProfile(profileUser)).inductionPending).toBeUndefined();
    });
  });

  describe('single-device sign-in', () => {
    const activeUser = async () => ({
      id: 'user-1',
      employeeId: 'EMP-001',
      email: 'admin@markanthony.in',
      name: 'Super Admin',
      passwordHash: await bcrypt.hash('Secret@123', 4),
      role: Role.SUPER_ADMIN,
      employmentStatus: EmploymentStatus.ACTIVE,
      isArchived: false,
    });
    const withSessions = () => {
      const sessions = {
        create: vi.fn().mockResolvedValue(true),
        endOthers: vi.fn().mockResolvedValue(undefined),
        devicesInUse: vi.fn().mockResolvedValue([]),
      };
      const svc = new AuthService(
        prisma as unknown as PrismaService,
        jwtService as unknown as JwtService,
        auditService as unknown as AuditService,
        { isConfigured: vi.fn().mockReturnValue(false), sendMail: vi.fn() } as unknown as MailService,
        sessions as unknown as AuthSessionService,
      );
      return { svc, sessions };
    };
    const saved = process.env.SINGLE_DEVICE_LOGIN;
    afterEach(() => {
      if (saved === undefined) delete process.env.SINGLE_DEVICE_LOGIN;
      else process.env.SINGLE_DEVICE_LOGIN = saved;
    });

    it('signing in ends the other devices and ties both tokens to the new session', async () => {
      delete process.env.SINGLE_DEVICE_LOGIN;
      prisma.user.findUnique.mockResolvedValue(await activeUser());
      prisma.user.update.mockResolvedValue({});
      const { svc, sessions } = withSessions();
      await svc.login({ email: 'admin@markanthony.in', password: 'Secret@123' }, {});
      const sessionId = sessions.create.mock.calls[0][3];
      expect(sessionId).toEqual(expect.any(String));
      expect(sessions.endOthers).toHaveBeenCalledWith('user-1', sessionId);
      const payloads = jwtService.signAsync.mock.calls.slice(-2).map((c) => c[0] as { sid?: string });
      expect(payloads.every((pl) => pl.sid === sessionId)).toBe(true);
    });

    describe('asking before another device is signed out', () => {
      const inUse = [{ device: 'Chrome on Windows', signedInAt: new Date() }];
      const good = { email: 'admin@markanthony.in', password: 'Secret@123' };
      const setup = async (devices = inUse) => {
        delete process.env.SINGLE_DEVICE_LOGIN;
        prisma.user.findUnique.mockResolvedValue(await activeUser());
        prisma.user.update.mockResolvedValue({});
        const made = withSessions();
        made.sessions.devicesInUse.mockResolvedValue(devices);
        return made;
      };

      it('stops, signs nobody in or out, and leaves a trace', async () => {
        const { svc, sessions } = await setup();
        await expect(svc.login(good, {}, { ownToken: 'cookie' })).resolves.toEqual({ inUseOn: inUse });
        expect(sessions.devicesInUse).toHaveBeenCalledWith('user-1', 'cookie');
        expect(sessions.create).not.toHaveBeenCalled();
        expect(sessions.endOthers).not.toHaveBeenCalled();
        expect(auditService.log).toHaveBeenCalledWith(expect.objectContaining({ actionType: 'LOGIN_IN_USE_ELSEWHERE' }));
      });

      it('says nothing about devices when the password is wrong', async () => {
        const { svc, sessions } = await setup();
        await expect(svc.login({ ...good, password: 'nope' }, {}, {})).rejects.toThrow('Invalid credentials');
        expect(sessions.devicesInUse).not.toHaveBeenCalled();
      });

      it('signs in straight away when no other device is in use, or once confirmed', async () => {
        const free = await setup([]);
        await expect(free.svc.login(good, {}, {})).resolves.toHaveProperty('accessToken');
        const confirmed = await setup();
        await expect(confirmed.svc.login(good, {})).resolves.toHaveProperty('accessToken');
        expect(confirmed.sessions.endOthers).toHaveBeenCalled();
      });
    });

    it('SINGLE_DEVICE_LOGIN=false keeps the other devices signed in', async () => {
      process.env.SINGLE_DEVICE_LOGIN = 'false';
      prisma.user.findUnique.mockResolvedValue(await activeUser());
      prisma.user.update.mockResolvedValue({});
      const { svc, sessions } = withSessions();
      await svc.login({ email: 'admin@markanthony.in', password: 'Secret@123' }, {});
      expect(sessions.endOthers).not.toHaveBeenCalled();
    });
  });

  it('should reject invalid password with UnauthorizedException', async () => {
    const passwordHash = await bcrypt.hash('Secret@123', 4);
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      employeeId: 'EMP-001',
      email: 'admin@markanthony.in',
      name: 'Super Admin',
      passwordHash,
      role: Role.SUPER_ADMIN,
      employmentStatus: EmploymentStatus.ACTIVE,
      isArchived: false,
    });

    await expect(
      service.login({ email: 'admin@markanthony.in', password: 'WrongPassword' }, {}),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('should record a LOGIN_FAILED audit log for a wrong password', async () => {
    const passwordHash = await bcrypt.hash('Secret@123', 4);
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      employeeId: 'EMP-001',
      email: 'admin@markanthony.in',
      name: 'Super Admin',
      passwordHash,
      role: Role.SUPER_ADMIN,
      employmentStatus: EmploymentStatus.ACTIVE,
      isArchived: false,
    });

    await expect(
      service.login(
        { email: 'admin@markanthony.in', password: 'WrongPassword' },
        { ipAddress: '10.0.0.9', userAgent: 'test-agent' },
      ),
    ).rejects.toThrow(UnauthorizedException);

    expect(auditService.log).toHaveBeenCalledWith({
      actorUserId: 'user-1',
      targetUserId: 'user-1',
      actionType: 'LOGIN_FAILED',
      ipAddress: '10.0.0.9',
      userAgent: 'test-agent',
      newValuePayload: { reason: 'INVALID_PASSWORD' },
    });
  });

  it('should still answer "Invalid credentials" when the failed sign-in cannot be recorded', async () => {
    const passwordHash = await bcrypt.hash('Secret@123', 4);
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      employeeId: 'EMP-001',
      email: 'admin@markanthony.in',
      name: 'Super Admin',
      passwordHash,
      role: Role.SUPER_ADMIN,
      employmentStatus: EmploymentStatus.ACTIVE,
      isArchived: false,
    });
    auditService.log.mockRejectedValue(new Error('database unavailable'));

    await expect(
      service.login({ email: 'admin@markanthony.in', password: 'WrongPassword' }, {}),
    ).rejects.toThrow(UnauthorizedException);
  });

  describe('password reset code', () => {
    const email = 'admin@markanthony.in';
    const account = {
      id: 'user-1',
      email,
      name: 'Super Admin',
      isArchived: false,
      employmentStatus: EmploymentStatus.ACTIVE,
    };
    const issuedCode = () =>
      (service as unknown as { resetCodes: Map<string, { code: string }> }).resetCodes.get(email)!
        .code;

    beforeEach(() => {
      prisma.user.findUnique.mockResolvedValue(account);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('issues a 6-digit code that works once verified', async () => {
      await service.forgotPassword(email, {});
      const code = issuedCode();
      expect(code).toMatch(/^\d{6}$/);

      await service.verifyResetOtp(email, code, {});
      await expect(service.resetPassword(email, code, 'NewPass1', {})).resolves.toMatchObject({
        success: true,
      });
      // The code is single use.
      await expect(service.resetPassword(email, code, 'NewPass2', {})).rejects.toThrow(
        BadRequestException,
      );
    });

    it('expires a verified code after ten minutes', async () => {
      vi.useFakeTimers();
      await service.forgotPassword(email, {});
      const code = issuedCode();
      await service.verifyResetOtp(email, code, {});

      vi.advanceTimersByTime(10 * 60 * 1000 + 1);

      await expect(service.resetPassword(email, code, 'NewPass1', {})).rejects.toThrow(
        BadRequestException,
      );
    });

    it('throws the code away after five wrong guesses', async () => {
      await service.forgotPassword(email, {});
      const code = issuedCode();
      const wrong = code === '000000' ? '111111' : '000000';

      for (let i = 0; i < 5; i += 1) {
        await expect(service.verifyResetOtp(email, wrong, {})).rejects.toThrow(BadRequestException);
      }

      // Even the right code is now refused.
      await expect(service.verifyResetOtp(email, code, {})).rejects.toThrow(BadRequestException);
    });
  });

  it('should not record anything when the email matches no account', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(
      service.login({ email: 'nobody@example.invalid', password: 'x' }, {}),
    ).rejects.toThrow(UnauthorizedException);

    expect(auditService.log).not.toHaveBeenCalled();
  });

  it('should reject archived user with ForbiddenException', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-2',
      employeeId: 'EMP-002',
      email: 'ex@markanthony.in',
      name: 'Former Employee',
      passwordHash: 'hash',
      role: Role.EMPLOYEE,
      employmentStatus: EmploymentStatus.ARCHIVED,
      isArchived: true,
    });

    await expect(
      service.login({ email: 'ex@markanthony.in', password: 'Secret@123' }, {}),
    ).rejects.toThrow(ForbiddenException);
  });
});
