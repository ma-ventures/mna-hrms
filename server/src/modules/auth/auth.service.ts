import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import { JwtService, type JwtSignOptions } from '@nestjs/jwt';
import { EmploymentStatus, Role } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { getRequiredEnv } from '../../core/config/app.config.js';
import { AppRole } from '../../core/decorators/roles.decorator.js';
import { assertCanAssignRole } from '../../core/utils/role-assignment.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { OPEN_EXIT_WHERE } from '../../shared/utils/open-exit.where.js';
import { AuditService } from '../audit/audit.service.js';
import { MailService, classifySmtpError } from '../../shared/mail/mail.service.js';
import type { AuthTokensResponseDto, AuthUserViewDto } from './dto/auth-response.dto.js';
import { AuthSessionService, SessionRefusedError, singleDeviceLogin, type ActiveDevice, type SessionEndReason } from './auth-session.service.js';
import type { ChangePasswordDto } from './dto/change-password.dto.js';
import type { LoginDto } from './dto/login.dto.js';
import type { RegisterUserDto } from './dto/register-user.dto.js';
import type { AuthenticatedUser, JwtPayload } from './types/jwt-payload.type.js';
import { hasUnseenManualCompletion, isInductionComplete } from '../onboarding/induction-completion.js';

export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

/**
 * Everyone but Super Admin takes the induction. Where it shows is up to the client:
 * employees always; team leads and HR only in their Employee View, never in their own view.
 */
export function takesInduction(role: string): boolean {
  return role !== AppRole.SUPER_ADMIN;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly BCRYPT_ROUNDS = 10;
  /** How long a code may be entered after it is emailed. */
  private readonly OTP_ENTRY_WINDOW_MS = 45 * 1000;
  /** How long a verified code stays usable for choosing the new password. */
  private readonly OTP_VERIFIED_WINDOW_MS = 10 * 60 * 1000;
  /** Wrong guesses allowed before the code is thrown away. */
  private readonly OTP_MAX_ATTEMPTS = 5;
  private readonly resetCodes = new Map<
    string,
    { code: string; expiresAt: number; verified: boolean; attempts: number }
  >();

  /** Counts a wrong guess and discards the code once the limit is reached. */
  private registerWrongOtp(email: string): void {
    const record = this.resetCodes.get(email);
    if (!record) return;
    record.attempts += 1;
    if (record.attempts >= this.OTP_MAX_ATTEMPTS) {
      this.resetCodes.delete(email);
    }
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly auditService: AuditService,
    private readonly mailService: MailService,
    private readonly sessions: AuthSessionService,
  ) {}

  /** 401 that tells the client why the session ended (shown on the "session ended" screen). */
  private sessionEnded(reason: SessionEndReason): UnauthorizedException {
    const message =
      reason === 'expired'
        ? 'Your session has expired. Please sign in again.'
        : reason === 'other-device'
          ? 'You signed in on another device, so this one was signed out.'
          : 'You were signed out. Please sign in again.';
    return new UnauthorizedException({ statusCode: 401, message, reason });
  }

  /**
   * Records a rejected sign-in against the account it was aimed at.
   * Attempts for emails that match no account are not stored: the audit
   * table needs a user, and the typed text may not be an email at all.
   * A failed write must never change the response the caller gets.
   */
  private async recordFailedLogin(
    userId: string,
    reason: 'INVALID_PASSWORD' | 'ACCOUNT_INACTIVE',
    meta: RequestMeta,
  ): Promise<void> {
    try {
      await this.auditService.log({
        actorUserId: userId,
        targetUserId: userId,
        actionType: 'LOGIN_FAILED',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        newValuePayload: { reason },
      });
    } catch (error) {
      this.logger.warn(`Could not record failed sign-in: ${(error as Error).message}`);
    }
  }

  /**
   * With `ask`, a sign-in that would sign another device out stops first and returns
   * the devices in use. Only after the password is right: before that, the answer
   * would tell anyone which accounts exist and who is online.
   */
  async login(dto: LoginDto, meta: RequestMeta): Promise<AuthTokensResponseDto>;
  async login(
    dto: LoginDto,
    meta: RequestMeta,
    ask: { ownToken?: string } | undefined,
  ): Promise<AuthTokensResponseDto | { inUseOn: ActiveDevice[] }>;
  async login(
    dto: LoginDto,
    meta: RequestMeta,
    ask?: { ownToken?: string },
  ): Promise<AuthTokensResponseDto | { inUseOn: ActiveDevice[] }> {
    const user = await this.prisma.user.findUnique({
      where: {
        email: dto.email.toLowerCase(),
      },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid credentials');
    }

    if (
      user.isArchived ||
      user.employmentStatus === EmploymentStatus.ARCHIVED ||
      user.employmentStatus === EmploymentStatus.INACTIVE
    ) {
      await this.recordFailedLogin(user.id, 'ACCOUNT_INACTIVE', meta);
      throw new ForbiddenException('Account is inactive or archived');
    }

    // Enforce 7-day portal access grace period after offboarding completion
    const completedOffboarding = await this.prisma.offboardingRequest.findFirst({
      where: { userId: user.id, ...OPEN_EXIT_WHERE, completedAt: { not: null } },
      orderBy: { completedAt: 'desc' },
    });
    if (completedOffboarding?.completedAt) {
      const expiry = completedOffboarding.completedAt.getTime() + 7 * 24 * 60 * 60 * 1000;
      if (Date.now() > expiry) {
        await this.prisma.user.update({
          where: { id: user.id },
          data: { employmentStatus: EmploymentStatus.INACTIVE, refreshTokenHash: null },
        });
        await this.auditService.log({
          actorUserId: user.id,
          targetUserId: user.id,
          actionType: 'OFFBOARDING_ACCOUNT_DEACTIVATED',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          newValuePayload: {
            offboardingId: completedOffboarding.id,
            reason: '7-day post-offboarding portal access window expired on login attempt',
          },
        });
        throw new ForbiddenException('Your 7-day post-offboarding portal access has expired.');
      }
    }

    const isPasswordValid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!isPasswordValid) {
      await this.recordFailedLogin(user.id, 'INVALID_PASSWORD', meta);
      throw new UnauthorizedException('Invalid credentials');
    }

    if (ask && singleDeviceLogin()) {
      const inUseOn = await this.sessions.devicesInUse(user.id, ask.ownToken);
      if (inUseOn.length > 0) {
        // Logged, so a right password that stops here still leaves a trace.
        await this.auditService.log({
          actorUserId: user.id,
          targetUserId: user.id,
          actionType: 'LOGIN_IN_USE_ELSEWHERE',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });
        return { inUseOn };
      }
    }

    const permissions = await this.loadUserPermissions(user.roleId, user.role);

    const sessionId = randomUUID();
    const tokens = await this.issueTokens(
      {
        id: user.id,
        email: user.email,
        employeeId: user.employeeId,
        role: user.role as unknown as AppRole,
      },
      sessionId,
    );

    // One session per device. Without the auth_sessions table, fall back to the
    // old single refresh-token hash on the user row.
    const multiSession = await this.sessions.create(user.id, tokens.refreshToken, meta, sessionId);
    // Only one device signed in at a time: this sign-in ends the others (and
    // their push alerts move here). SINGLE_DEVICE_LOGIN=false turns this off.
    if (multiSession && singleDeviceLogin()) await this.sessions.endOthers(user.id, sessionId);
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        ...(multiSession ? {} : { refreshTokenHash: await bcrypt.hash(tokens.refreshToken, this.BCRYPT_ROUNDS) }),
        lastLoginAt: new Date(),
      },
    });

    await this.auditService.log({
      actorUserId: user.id,
      targetUserId: user.id,
      actionType: 'LOGIN',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    const firstLogin = user.lastLoginAt === null;
    // A new joiner starts with the induction: the portal opens only that until
    // the Grand Final Quiz is passed (see inductionPending).
    if (firstLogin && takesInduction(user.role) && !completedOffboarding) {
      await this.startInduction(user.id);
    }

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: this.toUserView({
        id: user.id,
        email: user.email,
        employeeId: user.employeeId,
        name: user.name,
        role: user.role as unknown as AppRole,
        permissions,
        isOffboardedGraceAccess: Boolean(completedOffboarding),
        // Never signed in before this: the client opens the welcome tour once.
        firstLogin,
        ...(await this.loadInductionFlags(user.id, user.role as unknown as AppRole)),
        photoUrl: await this.loadPhotoUrl(user.id),
      }),
    };
  }

  async register(
    dto: RegisterUserDto,
    actorUserId: string,
    meta: RequestMeta,
    actorRole: AppRole,
  ): Promise<AuthUserViewDto> {
    assertCanAssignRole(actorRole, dto.role ?? AppRole.EMPLOYEE);

    const normalizedEmail = dto.email.toLowerCase();
    const existing = await this.prisma.user.findFirst({
      where: {
        OR: [{ email: normalizedEmail }, { employeeId: dto.employeeId }],
      },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictException('User with this email or employee ID already exists');
    }

    const passwordHash = await bcrypt.hash(dto.password, this.BCRYPT_ROUNDS);
    const created = await this.prisma.user.create({
      data: {
        employeeId: dto.employeeId,
        email: normalizedEmail,
        name: dto.name,
        passwordHash,
        phone: dto.phone,
        role: (dto.role ?? AppRole.EMPLOYEE) as unknown as Role,
        teamId: dto.teamId,
      },
    });

    await this.auditService.log({
      actorUserId,
      targetUserId: created.id,
      actionType: 'USER_PROVISIONED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: {
        employeeId: created.employeeId,
        email: created.email,
        role: created.role,
      },
    });

    return this.toUserView({
      id: created.id,
      email: created.email,
      employeeId: created.employeeId,
      name: created.name,
      role: created.role as unknown as AppRole,
      permissions: [],
    });
  }

  async refreshTokens(refreshToken: string, meta: RequestMeta = {}): Promise<AuthTokensResponseDto> {
    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(refreshToken, {
        secret: getRequiredEnv('JWT_REFRESH_SECRET'),
      });
    } catch {
      throw this.sessionEnded('expired');
    }

    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (
      !user ||
      user.isArchived ||
      user.employmentStatus === EmploymentStatus.ARCHIVED ||
      user.employmentStatus === EmploymentStatus.INACTIVE
    ) {
      throw this.sessionEnded('signed-out');
    }

    // Keep the same session id, so the new access token stays tied to this device's session.
    const sessionId = payload.sid ?? (await this.sessions.findId(user.id, refreshToken)) ?? undefined;
    const tokens = await this.issueTokens(
      {
        id: user.id,
        email: user.email,
        employeeId: user.employeeId,
        role: user.role as unknown as AppRole,
      },
      sessionId,
    );

    const legacyMatches = async () =>
      Boolean(user.refreshTokenHash) && (await bcrypt.compare(refreshToken, user.refreshTokenHash!));

    try {
      const multiSession = await this.sessions.rotate(
        user.id,
        refreshToken,
        tokens.refreshToken,
        payload.iat ? new Date(payload.iat * 1000) : undefined,
      );
      if (!multiSession) {
        // auth_sessions table not created yet: old single-session behaviour.
        if (!(await legacyMatches())) throw this.sessionEnded('signed-out');
        await this.prisma.user.update({
          where: { id: user.id },
          data: { refreshTokenHash: await bcrypt.hash(tokens.refreshToken, this.BCRYPT_ROUNDS) },
        });
      }
    } catch (err) {
      if (!(err instanceof SessionRefusedError)) throw err;
      // Signed in before sessions existed: move that sign-in into a session once.
      if (err.reason === 'signed-out' && (await legacyMatches())) {
        await this.sessions.create(user.id, tokens.refreshToken, meta);
        await this.prisma.user.update({ where: { id: user.id }, data: { refreshTokenHash: null } });
      } else {
        throw this.sessionEnded(err.reason);
      }
    }

    const permissions = await this.loadUserPermissions(user.roleId, user.role);
    const completedOffboarding = await this.prisma.offboardingRequest.findFirst({
      where: { userId: user.id, ...OPEN_EXIT_WHERE, completedAt: { not: null } },
      orderBy: { completedAt: 'desc' },
      select: { completedAt: true },
    });

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: this.toUserView({
        id: user.id,
        email: user.email,
        employeeId: user.employeeId,
        name: user.name,
        role: user.role as unknown as AppRole,
        permissions,
        isOffboardedGraceAccess: Boolean(
          completedOffboarding?.completedAt &&
            Date.now() <= completedOffboarding.completedAt.getTime() + 7 * 24 * 60 * 60 * 1000,
        ),
        ...(await this.loadInductionFlags(user.id, user.role as unknown as AppRole)),
        photoUrl: await this.loadPhotoUrl(user.id),
      }),
    };
  }

  /** Signs out this device only; other devices stay signed in. */
  async logout(userId: string, meta: RequestMeta, refreshToken?: string): Promise<{ message: string }> {
    const multiSession = refreshToken ? await this.sessions.end(refreshToken) : false;
    if (!multiSession) {
      await this.prisma.user.update({
        where: { id: userId },
        data: { refreshTokenHash: null },
      });
    }

    await this.auditService.log({
      actorUserId: userId,
      targetUserId: userId,
      actionType: 'LOGOUT',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { message: 'Logged out successfully' };
  }

  async getProfile(user: AuthenticatedUser): Promise<AuthUserViewDto> {
    return this.toUserView({
      ...user,
      ...(await this.loadInductionFlags(user.id, user.role)),
    });
  }

  /**
   * Opens a new joiner's induction record, so inductionPending holds from the
   * first sign-in on, even before any progress is saved. Never overwrites saved
   * progress, and never blocks the sign-in.
   */
  private async startInduction(userId: string): Promise<void> {
    try {
      await this.prisma.inductionLearningState.upsert({
        where: { userId },
        update: {},
        create: {
          userId,
          state: {
            version: 1,
            chapters: {},
            attempts: [],
            notificationsRead: [],
            welcomeVideoCompleted: false,
            welcomeVideoWatchedSeconds: 0,
          },
        },
      });
    } catch (error) {
      this.logger.warn(`Could not start the induction for user ${userId}: ${(error as Error).message}`);
    }
  }

  /**
   * inductionPending: true while the user has an induction record that is not complete.
   * Employees who never started one (everyone from before this rule) are not held back,
   * and neither is Super Admin.
   * inductionCompletionUnseen: true once a Super Admin completed the induction for them,
   * until they have seen the "induction completed" screen.
   */
  private async loadInductionFlags(
    userId: string,
    role: AppRole,
  ): Promise<{ inductionPending: boolean; inductionCompletionUnseen: boolean }> {
    const none = { inductionPending: false, inductionCompletionUnseen: false };
    if (!takesInduction(role)) return none;
    try {
      const record = await this.prisma.inductionLearningState.findUnique({
        where: { userId },
        select: { state: true },
      });
      if (!record) return none;
      const complete = isInductionComplete(record.state);
      return {
        inductionPending: !complete,
        inductionCompletionUnseen: complete && hasUnseenManualCompletion(record.state),
      };
    } catch (error) {
      this.logger.warn(`Could not read the induction status of user ${userId}: ${(error as Error).message}`);
      return none;
    }
  }

  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
    meta: RequestMeta,
  ): Promise<{ message: string }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const isMatch = await bcrypt.compare(dto.currentPassword, user.passwordHash);
    if (!isMatch) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    const newHash = await bcrypt.hash(dto.newPassword, this.BCRYPT_ROUNDS);
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash: newHash,
        refreshTokenHash: null,
      },
    });
    // New password: sign out every device.
    await this.sessions.endAll(userId);

    await this.auditService.log({
      actorUserId: userId,
      targetUserId: userId,
      actionType: 'PASSWORD_CHANGE',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { message: 'Password updated successfully' };
  }

  async forgotPassword(email: string, meta: RequestMeta): Promise<{ message: string }> {
    const normalizedEmail = (email || '').trim().toLowerCase();
    if (!normalizedEmail) {
      throw new BadRequestException('Email is required.');
    }

    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, name: true, email: true, isArchived: true, employmentStatus: true },
    });

    if (
      user &&
      !user.isArchived &&
      user.employmentStatus !== EmploymentStatus.ARCHIVED &&
      user.employmentStatus !== EmploymentStatus.INACTIVE
    ) {
      // randomInt is cryptographically secure; Math.random is predictable.
      const code = String(randomInt(100000, 1000000));
      this.resetCodes.set(normalizedEmail, {
        code,
        expiresAt: Date.now() + this.OTP_ENTRY_WINDOW_MS,
        verified: false,
        attempts: 0,
      });

      if (this.mailService.isConfigured()) {
        const subject = 'Mark Anthony Ventures — Password Reset OTP (Valid 45 Seconds)';
        const text = `Dear ${user.name},

We received a request to reset your password for your Mark Anthony Ventures HRMS account.

Your 6-digit password reset OTP is: ${code}

Please enter this OTP within 45 seconds to verify and set your new password. If you did not request a password reset, you can safely ignore this email.`;

        // HTML version: the same words, with each OTP digit large in its own box.
        // Tables and inline styles are used because mail apps ignore most other CSS.
        const safeName = user.name
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
        const para = 'margin: 0 0 16px 0; font-size: 14px; line-height: 1.6; color: #1e293b;';
        const digitBoxes = code
          .split('')
          .map(
            (digit) =>
              `<td style="width: 46px; height: 56px; border: 2px solid #072b53; border-radius: 8px; background: #f1f5f9; text-align: center; vertical-align: middle; font-family: 'Courier New', Courier, monospace; font-size: 30px; font-weight: 700; color: #072b53;">${digit}</td>`,
          )
          .join('<td style="width: 8px;"></td>');

        const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: Arial, Helvetica, sans-serif; font-size: 14px; line-height: 1.6; color: #1e293b; margin: 0; padding: 12px 0;">
  <p style="${para}">Dear ${safeName},</p>
  <p style="${para}">We received a request to reset your password for your Mark Anthony Ventures CRM &amp; HRMS account.</p>
  <p style="${para}">Your 6-digit password reset OTP is:</p>
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 20px 0; border-collapse: separate;">
    <tr>${digitBoxes}</tr>
  </table>
  <p style="${para}">Please enter this OTP within 45 seconds to verify and set your new password. If you did not request a password reset, you can safely ignore this email.</p>
</body>
</html>`.trim();

        try {
          await this.mailService.sendMail({
            to: user.email,
            subject,
            text,
            html,
          });
        } catch (error) {
          // The full SMTP error goes to the server log. The sign-in page (which anyone
          // can open) gets a safe one-line reason + code, plus a reference time so
          // the matching log line is easy to find. No hosts, usernames or raw replies.
          this.resetCodes.delete(normalizedEmail);
          const { code, reason } = classifySmtpError(error);
          const ref = new Date().toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
          this.logger.error(
            `[${code}] [ref ${ref}] Password reset OTP email to ${user.email} failed: ${(error as Error).message}`,
          );
          throw new ServiceUnavailableException(
            `We couldn't send the reset code. Reason: ${reason} (Code: ${code}, Ref: ${ref})`,
          );
        }
      }

      await this.auditService.log({
        actorUserId: user.id,
        targetUserId: user.id,
        actionType: 'PASSWORD_RESET_REQUESTED',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        newValuePayload: {
          email: user.email,
          requestedAt: new Date().toISOString(),
        },
      });
    }

    return {
      message: 'If your account exists, a 6-digit OTP (valid for 45 seconds) has been sent to your email.',
    };
  }

  async verifyResetOtp(
    email: string,
    otp: string,
    meta: RequestMeta,
  ): Promise<{ verified: boolean; message: string }> {
    const normalizedEmail = (email || '').trim().toLowerCase();
    const record = this.resetCodes.get(normalizedEmail);
    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, email: true },
    });

    if (!record || Date.now() > record.expiresAt) {
      this.resetCodes.delete(normalizedEmail);
      if (user) {
        await this.auditService.log({
          actorUserId: user.id,
          targetUserId: user.id,
          actionType: 'PASSWORD_RESET_OTP_EXPIRED',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          newValuePayload: { email: normalizedEmail, attemptedAt: new Date().toISOString() },
        });
      }
      throw new BadRequestException('OTP has expired (45 seconds limit). Please request a new OTP.');
    }

    if (record.code !== (otp || '').trim()) {
      this.registerWrongOtp(normalizedEmail);
      if (user) {
        await this.auditService.log({
          actorUserId: user.id,
          targetUserId: user.id,
          actionType: 'PASSWORD_RESET_OTP_INVALID',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          newValuePayload: { email: normalizedEmail, attemptedAt: new Date().toISOString() },
        });
      }
      throw new BadRequestException('Invalid OTP code. Please check your email and try again.');
    }

    record.verified = true;
    // A verified code no longer lives forever: the new password must be set soon.
    record.expiresAt = Date.now() + this.OTP_VERIFIED_WINDOW_MS;
    this.resetCodes.set(normalizedEmail, record);

    if (user) {
      await this.auditService.log({
        actorUserId: user.id,
        targetUserId: user.id,
        actionType: 'PASSWORD_RESET_OTP_VERIFIED',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        newValuePayload: { email: normalizedEmail, verifiedAt: new Date().toISOString() },
      });
    }

    return { verified: true, message: 'OTP verified. You can now set your new password.' };
  }

  async resetPassword(
    email: string,
    otp: string,
    newPassword: string,
    meta: RequestMeta,
  ): Promise<{ success: boolean; message: string }> {
    const normalizedEmail = (email || '').trim().toLowerCase();
    const record = this.resetCodes.get(normalizedEmail);

    if (!record || Date.now() > record.expiresAt) {
      this.resetCodes.delete(normalizedEmail);
      throw new BadRequestException('OTP is invalid or expired. Please request a new OTP.');
    }
    if (record.code !== (otp || '').trim()) {
      this.registerWrongOtp(normalizedEmail);
      throw new BadRequestException('OTP is invalid or expired. Please request a new OTP.');
    }

    const trimmedPwd = (newPassword || '').trim();
    if (trimmedPwd.length < 4 || trimmedPwd.length > 10) {
      throw new BadRequestException('New password must be between 4 and 10 characters.');
    }

    const user = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (!user) {
      throw new NotFoundException('User not found.');
    }

    const newHash = await bcrypt.hash(trimmedPwd, this.BCRYPT_ROUNDS);
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: newHash,
        refreshTokenHash: null,
      },
    });
    // New password: sign out every device.
    await this.sessions.endAll(user.id);

    this.resetCodes.delete(normalizedEmail);

    await this.auditService.log({
      actorUserId: user.id,
      targetUserId: user.id,
      actionType: 'PASSWORD_RESET_COMPLETED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: {
        email: user.email,
        resetAt: new Date().toISOString(),
      },
    });

    return {
      success: true,
      message: 'Password has been reset successfully. You can now log in with your new password.',
    };
  }

  private async issueTokens(
    user: {
      id: string;
      email: string;
      employeeId: string;
      role: AppRole;
    },
    sessionId?: string,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      employeeId: user.employeeId,
      role: user.role,
      ...(sessionId ? { sid: sessionId } : {}),
    };

    const accessExpiresIn = getRequiredEnv('JWT_EXPIRES_IN') as JwtSignOptions['expiresIn'];
    const refreshExpiresIn = getRequiredEnv(
      'JWT_REFRESH_EXPIRES_IN',
    ) as JwtSignOptions['expiresIn'];

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(payload, {
        secret: getRequiredEnv('JWT_SECRET'),
        expiresIn: accessExpiresIn,
      }),
      this.jwtService.signAsync(payload, {
        secret: getRequiredEnv('JWT_REFRESH_SECRET'),
        expiresIn: refreshExpiresIn,
        // Unique per token, so two sign-ins in the same second never collide.
        jwtid: randomUUID(),
      }),
    ]);

    return { accessToken, refreshToken };
  }

  private async loadUserPermissions(
    roleId: string | null | undefined,
    roleName: Role,
  ): Promise<string[]> {
    const roleDef = await this.prisma.roleDefinition?.findFirst?.({
      where: roleId ? { id: roleId } : { name: roleName },
      select: {
        permissions: {
          select: { permission: { select: { key: true } } },
        },
      },
    });
    return roleDef?.permissions.map((rp) => rp.permission.key) ?? [];
  }

  /**
   * Profile photo for the greeting/avatar. Stored on the employee record as an
   * https URL (S3) or, without S3, a data URL; very large data URLs are skipped
   * so they don't bloat every login/refresh response and localStorage.
   */
  private async loadPhotoUrl(userId: string): Promise<string | null> {
    try {
      const emp = await this.prisma.employee.findUnique({
        where: { userId },
        select: { photoUrl: true },
      });
      const url = emp?.photoUrl?.trim();
      if (!url) return null;
      if (/^https?:\/\//i.test(url)) return url;
      if (url.startsWith('data:image/') && url.length <= 200_000) return url;
      return null;
    } catch {
      return null;
    }
  }

  private toUserView(user: {
    id: string;
    employeeId: string;
    email: string;
    name: string;
    role: AppRole;
    permissions?: string[];
    isOffboardedGraceAccess?: boolean;
    firstLogin?: boolean;
    inductionPending?: boolean;
    inductionCompletionUnseen?: boolean;
    photoUrl?: string | null;
  }): AuthUserViewDto {
    return {
      id: user.id,
      employeeId: user.employeeId,
      email: user.email,
      name: user.name,
      role: user.role,
      permissions: user.permissions ?? [],
      isOffboardedGraceAccess: user.isOffboardedGraceAccess,
      ...(user.firstLogin ? { firstLogin: true } : {}),
      ...(user.inductionPending ? { inductionPending: true } : {}),
      ...(user.inductionCompletionUnseen ? { inductionCompletionUnseen: true } : {}),
      photoUrl: user.photoUrl ?? null,
    };
  }
}
