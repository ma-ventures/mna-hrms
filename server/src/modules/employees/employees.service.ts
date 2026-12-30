import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  EmploymentStatus,
  LeaveType,
  Prisma,
  Role,
} from '@prisma/client';
import { randomInt } from 'crypto';
import { Cron } from '@nestjs/schedule';
import { APP_TIMEZONE } from '../../core/config/app.config.js';
import { normalizePhone } from '../../shared/validators/phone.validator.js';
import bcrypt from 'bcryptjs';
import { AppRole } from '../../core/decorators/roles.decorator.js';
import { assertCanAssignRole, isPrivilegedRole } from '../../core/utils/role-assignment.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { BiometricPhotosService } from '../../shared/storage/biometric-photos.service.js';
import { S3StorageService } from '../../shared/storage/s3-storage.service.js';
import { MailService } from '../../shared/mail/mail.service.js';
import { OPEN_EXIT_WHERE } from '../../shared/utils/open-exit.where.js';
import { isPlaceholderEmail, placeholderEmail } from '../../shared/utils/placeholder-email.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import type { CreateEmployeeDto } from './dto/create-employee.dto.js';
import type { EmployeeSort, QueryEmployeesDto } from './dto/query-employees.dto.js';
import type { UpdateEmployeeDto } from './dto/update-employee.dto.js';
import type { UploadDocumentDto } from './dto/upload-document.dto.js';

/**
 * Orders employee IDs by their number, so MNA9 comes before MNA10 whatever the
 * zero-padding; IDs without a number fall back to a natural text order.
 */
export function compareEmployeeIds(a: string, b: string): number {
  const numA = parseInt(a.replace(/\D/g, ''), 10);
  const numB = parseInt(b.replace(/\D/g, ''), 10);
  if (!Number.isNaN(numA) && !Number.isNaN(numB) && numA !== numB) return numA - numB;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

const DEFAULT_LEAVE_ALLOCATIONS: Array<{ leaveType: LeaveType; days: number }> = [
  { leaveType: LeaveType.CASUAL, days: 0 },
  { leaveType: LeaveType.SICK, days: 0 },
  { leaveType: LeaveType.EARNED, days: 0 },
  { leaveType: LeaveType.LOP, days: 0 },
];

const EMPLOYEE_INCLUDE = {
  department: { select: { id: true, name: true } },
  documents: { orderBy: { createdAt: 'desc' } },
  user: {
    select: {
      id: true,
      employeeId: true,
      email: true,
      name: true,
      phone: true,
      role: true,
      employmentStatus: true,
      dateOfJoining: true,
      isArchived: true,
      teamId: true,
      team: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.EmployeeInclude;

type EmployeeWithRelations = Prisma.EmployeeGetPayload<{
  include: typeof EMPLOYEE_INCLUDE;
}>;

@Injectable()
export class EmployeesService {
  private readonly logger = new Logger(EmployeesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly mailService: MailService,
    private readonly notificationsService: NotificationsService,
    private readonly s3Storage: S3StorageService,
    private readonly biometricPhotos: BiometricPhotosService,
  ) {}

  async getDirectoryMeta() {
    const [departments, teams] = await Promise.all([
      this.prisma.department.findMany({ orderBy: { name: 'asc' } }),
      this.prisma.team.findMany({ orderBy: { name: 'asc' } }),
    ]);
    return { departments, teams };
  }

  /**
   * Role-scoped directory listing:
   * - SUPER_ADMIN, HR_ADMIN, HR_COORDINATOR: all active employees
   * - TEAM_LEADER: team members + self
   * - EMPLOYEE: public directory cards
   * Salary & KYE numbers are strictly masked unless SUPER_ADMIN, HR_ADMIN, or self.
   */
  async findAll(currentUser: AuthenticatedUser, query: QueryEmployeesDto) {
    await this.biometricPhotos.ensureFresh();
    const scopeWhere = await this.buildDirectoryWhere(currentUser);
    const search = query.search?.trim();

    const statusFilter = query.employmentStatus?.toUpperCase();
    const statusWhere: Prisma.UserWhereInput =
      statusFilter === 'ALL'
        ? {}
        : statusFilter === 'INACTIVE'
          ? {
              OR: [
                { employmentStatus: EmploymentStatus.INACTIVE },
                { offboardingRequests: { some: OPEN_EXIT_WHERE } },
              ],
            }
          : statusFilter === 'ON_NOTICE'
            ? {
                employmentStatus: EmploymentStatus.ON_NOTICE,
                offboardingRequests: { none: OPEN_EXIT_WHERE },
              }
            : {
                employmentStatus: { in: [EmploymentStatus.ACTIVE, EmploymentStatus.ON_NOTICE] },
                offboardingRequests: { none: OPEN_EXIT_WHERE },
              };

    const where: Prisma.EmployeeWhereInput = {
      ...scopeWhere,
      user: {
        isArchived: false,
        role: { not: Role.SUPER_ADMIN },
        ...statusWhere,
        ...(scopeWhere.user as Prisma.UserWhereInput | undefined),
        ...(query.teamId ? { teamId: query.teamId } : {}),
        // The live directory lists real employees only (MNA IDs); development shows test accounts too.
        ...(query.realOnly === '1' ? { employeeId: { startsWith: 'MNA' } } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search } },
                { email: { contains: search } },
                { employeeId: { contains: search } },
              ],
            }
          : {}),
      },
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
    };

    if (query.page !== undefined || query.limit !== undefined) {
      const page = Math.max(1, query.page ?? 1);
      const limit = Math.min(100, Math.max(1, query.limit ?? 25));
      const [rows, total, everyone] = await Promise.all([
        this.findDirectoryPage(where, query.sortBy ?? 'default', (page - 1) * limit, limit),
        this.prisma.employee.count({ where }),
        // Everyone matching the filters (not just this page), for the directory's number cards.
        this.prisma.employee.findMany({
          where,
          select: {
            departmentId: true,
            kycVerified: true,
            user: { select: { teamId: true } },
            documents: { where: { isVerified: false }, select: { id: true }, take: 1 },
          },
        }),
      ]);
      return {
        data: rows.map((emp) => this.sanitizeEmployee(emp, currentUser)),
        total,
        summary: {
          departments: new Set(everyone.map((e) => e.departmentId).filter(Boolean)).size,
          teams: new Set(everyone.map((e) => e.user.teamId).filter(Boolean)).size,
          // Same rule as the dashboard's "KYE" count: people whose KYE is not verified yet.
          kycPending: everyone.filter((e) => !e.kycVerified).length,
          // People with an uploaded document HR has not checked yet (even if their KYE was
          // already marked verified, a newer file still needs a look).
          kycAwaitingReview: everyone.filter((e) => e.documents.length > 0).length,
        },
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      };
    }

    const rows = await this.prisma.employee.findMany({
      where,
      include: EMPLOYEE_INCLUDE,
      orderBy: { user: { employeeId: 'asc' } },
    });

    return rows.map((emp) => this.sanitizeEmployee(emp, currentUser));
  }

  /**
   * One page of the directory, sorted across everyone who matches before it is cut.
   * The database sorts by name itself. Employee IDs must sort by their number
   * (MNA9 before MNA10), which it cannot do, so for those only the matching IDs are
   * read, sorted here, and the full rows fetched for this page alone.
   */
  private async findDirectoryPage(
    where: Prisma.EmployeeWhereInput,
    sortBy: EmployeeSort,
    skip: number,
    take: number,
  ) {
    if (sortBy === 'empId_asc' || sortBy === 'empId_desc') {
      const keys = await this.prisma.employee.findMany({
        where,
        select: { id: true, user: { select: { employeeId: true } } },
      });
      const direction = sortBy === 'empId_asc' ? 1 : -1;
      keys.sort(
        (a, b) =>
          direction * compareEmployeeIds(a.user.employeeId, b.user.employeeId) ||
          a.id.localeCompare(b.id),
      );
      const pageIds = keys.slice(skip, skip + take).map((k) => k.id);
      if (pageIds.length === 0) return [];
      const rows = await this.prisma.employee.findMany({
        where: { id: { in: pageIds } },
        include: EMPLOYEE_INCLUDE,
      });
      const position = new Map(pageIds.map((id, i) => [id, i]));
      return rows.sort((a, b) => position.get(a.id)! - position.get(b.id)!);
    }

    const orderBy: Prisma.EmployeeOrderByWithRelationInput[] =
      sortBy === 'name_asc' || sortBy === 'name_desc'
        ? [{ user: { name: sortBy === 'name_asc' ? 'asc' : 'desc' } }]
        : [{ user: { employeeId: 'asc' } }];
    // id breaks ties so nobody shows on two pages or none.
    orderBy.push({ id: 'asc' });
    return this.prisma.employee.findMany({ where, include: EMPLOYEE_INCLUDE, orderBy, skip, take });
  }

  async getMyProfile(userId: string, currentUser: AuthenticatedUser) {
    const employee = await this.prisma.employee.findUnique({
      where: { userId },
      include: EMPLOYEE_INCLUDE,
    });
    if (!employee) {
      throw new NotFoundException('Employee profile not found');
    }
    await this.biometricPhotos.ensureFresh();
    return this.sanitizeEmployee(employee, currentUser);
  }

  async findOne(id: string, currentUser: AuthenticatedUser) {
    const employee = await this.prisma.employee.findFirst({
      where: { OR: [{ id }, { userId: id }] },
      include: EMPLOYEE_INCLUDE,
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    await this.assertCanViewEmployee(employee, currentUser);
    await this.biometricPhotos.ensureFresh();
    return this.sanitizeEmployee(employee, currentUser);
  }

  async generateUniquePassword(): Promise<{ password: string }> {
    return { password: String(randomInt(100000, 1000000)) };
  }

  /** Who already holds this employee ID, archived people included. MySQL already ignores letter case here. */
  async checkEmployeeId(employeeId?: string) {
    const id = (employeeId ?? '').trim();
    if (!id) return { exists: false, archived: false, message: null };
    const holder = await this.prisma.user.findFirst({
      where: { employeeId: id },
      select: { employeeId: true, name: true, isArchived: true, employmentStatus: true },
    });
    if (!holder) return { exists: false, archived: false, message: null };
    return {
      exists: true,
      archived: this.isArchivedUser(holder),
      name: holder.name,
      message: this.employeeIdTakenMessage(holder),
    };
  }

  private isArchivedUser(user: { isArchived: boolean; employmentStatus: EmploymentStatus }) {
    return user.isArchived || user.employmentStatus === EmploymentStatus.ARCHIVED;
  }

  private employeeIdTakenMessage(user: {
    employeeId: string;
    name: string;
    isArchived: boolean;
    employmentStatus: EmploymentStatus;
  }) {
    return this.isArchivedUser(user)
      ? `Employee ID ${user.employeeId} already exists in the archive (${user.name}). Please use a different ID.`
      : `Employee ID ${user.employeeId} already exists (${user.name}). Please use a different ID.`;
  }

  async createEmployee(
    dto: CreateEmployeeDto,
    actorUserId: string,
    meta: RequestMeta,
    actorRole: AppRole,
  ) {
    assertCanAssignRole(actorRole, dto.role ?? AppRole.EMPLOYEE);

    const normalizedEmail = dto.email.trim().toLowerCase();
    const employeeId = dto.employeeId.trim();
    const trimmedPhone = dto.phone?.trim();
    const phoneDigits = trimmedPhone ? trimmedPhone.replace(/\D/g, '') : '';
    const last10Digits = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : phoneDigits;

    const existing = await this.prisma.user.findFirst({
      where: {
        OR: [
          { email: normalizedEmail },
          { employeeId },
          ...(trimmedPhone ? [{ phone: trimmedPhone }] : []),
          ...(last10Digits.length === 10 ? [{ phone: { endsWith: last10Digits } }] : []),
        ],
      },
      select: {
        id: true,
        email: true,
        employeeId: true,
        phone: true,
        name: true,
        isArchived: true,
        employmentStatus: true,
      },
    });

    if (existing) {
      if (existing.employeeId.toLowerCase() === employeeId.toLowerCase()) {
        throw new ConflictException(this.employeeIdTakenMessage(existing));
      }
      if (existing.email.toLowerCase() === normalizedEmail) {
        throw new ConflictException('Employee with this email already exists');
      }
      throw new ConflictException('Employee with this mobile number already exists');
    }

    const jobTitle = await this.requireDesignation(dto.jobTitle);

    const targetRole = (dto.role ?? AppRole.EMPLOYEE) as unknown as Role;
    const roleDef = await this.prisma.roleDefinition.findUnique({
      where: { name: targetRole },
      select: { id: true },
    });

    const plainPassword =
      dto.password?.trim() || (await this.generateUniquePassword()).password;
    const passwordHash = await bcrypt.hash(plainPassword, 10);
    const currentYear = new Date().getUTCFullYear();

    const created = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          employeeId,
          email: normalizedEmail,
          name: dto.name,
          phone: dto.phone,
          passwordHash,
          role: targetRole,
          roleId: roleDef?.id,
          teamId: dto.teamId,
          dateOfJoining: dto.hireDate ? new Date(dto.hireDate) : new Date(),
          employmentStatus: EmploymentStatus.ACTIVE,
        },
      });

      const employee = await tx.employee.create({
        data: {
          userId: user.id,
          departmentId: dto.departmentId,
          jobTitle,
          employmentType: dto.employmentType || 'FULL_TIME',
          hireDate: dto.hireDate ? new Date(dto.hireDate) : new Date(),
          salary: dto.salary,
          gender: dto.gender,
          dateOfBirth: dto.dateOfBirth ? new Date(dto.dateOfBirth) : undefined,
          bloodGroup: dto.bloodGroup,
          address: dto.address,
          emergencyContactName: dto.emergencyContactName,
          emergencyContactPhone: dto.emergencyContactPhone,
          bankAccountNumber: dto.bankAccountNumber,
          bankIfsc: dto.bankIfsc,
          bankName: dto.bankName,
          panNumber: dto.panNumber,
          aadhaarNumber: dto.aadhaarNumber,
          uanNumber: dto.uanNumber,
        },
        include: EMPLOYEE_INCLUDE,
      });

      // Automatically initialize annual leave balances so Leave section is synced immediately
      await tx.leaveBalance.createMany({
        data: DEFAULT_LEAVE_ALLOCATIONS.map((item) => ({
          userId: user.id,
          leaveType: item.leaveType,
          year: currentYear,
          allocatedDays: item.days,
          usedDays: 0,
          remainingDays: item.days,
        })),
        skipDuplicates: true,
      });

      // Link any matching accepted Offer Letter(s) to this newly created employee
      await tx.officialLetter.updateMany({
        where: {
          recipientEmail: normalizedEmail,
          letterType: 'OFFER_LETTER',
          employeeId: null,
        },
        data: {
          employeeId: employee.id,
        },
      });

      return employee;
    });

    await this.auditService.log({
      actorUserId,
      targetUserId: created.userId,
      actionType: 'EMPLOYEE_CREATED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: {
        employeeId: created.user.employeeId,
        email: created.user.email,
        role: created.user.role,
      },
    });

    // Dispatch HRMS login credentials email in the background so UI responds immediately
    if (this.mailService.isConfigured()) {
      const subject = 'Your Mark Anthony Ventures HRMS Login Credentials';
      // CLIENT_URL is the web app address: localhost in development, the live
      // site once deployed, so the link is right without changing code.
      const loginUrl = `${(process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/+$/, '')}/login`;
      const text = `Dear ${created.user.name},

Welcome to Mark Anthony Ventures! Your employee account has been created.

Here are your login credentials for the HRMS portal:
- Employee ID: ${created.user.employeeId}
- Email: ${created.user.email}
- Password: ${plainPassword}

Sign in here: ${loginUrl}

You can change your password anytime after logging in once (via Forgot Password) to maintain your personal privacy. If you choose not to change it, you can continue using these credentials without any problem.

Best regards,
Shilpa Kumari.P
Head of Human Resource /Finance
Mark Anthony Ventures`;

      // HTML version: the same words, with the three sign-in details in a
      // bordered card instead of a dashed list. Tables and inline styles are
      // used because mail apps ignore most other CSS.
      const esc = (value: string) =>
        value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const para = 'margin: 0 0 16px 0; font-size: 14px; line-height: 1.6; color: #1e293b;';
      const labelCell =
        'padding: 12px 16px; width: 130px; font-size: 12px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.5px; border-bottom: 1px solid #e2e8f0;';
      const valueCell =
        'padding: 12px 16px; font-size: 15px; font-weight: 700; color: #072b53; border-bottom: 1px solid #e2e8f0;';
      const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: Arial, Helvetica, sans-serif; font-size: 14px; line-height: 1.6; color: #1e293b; margin: 0; padding: 12px 0;">
  <p style="${para}">Dear ${esc(created.user.name)},</p>
  <p style="${para}">Welcome to Mark Anthony Ventures! Your employee account has been created.</p>
  <p style="${para}">Here are your login credentials for the HRMS portal:</p>
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 20px 0; width: 100%; max-width: 460px; border: 1px solid #cbd5e1; border-radius: 10px; border-collapse: separate; background: #f8fafc;">
    <tr>
      <td colspan="2" style="padding: 10px 16px; background: #072b53; color: #fbbf24; font-size: 12px; font-weight: 700; letter-spacing: 1px; text-transform: uppercase; border-radius: 9px 9px 0 0;">HRMS Login Details</td>
    </tr>
    <tr>
      <td style="${labelCell}">Employee ID</td>
      <td style="${valueCell}">${esc(created.user.employeeId)}</td>
    </tr>
    <tr>
      <td style="${labelCell}">Email</td>
      <td style="${valueCell}">${esc(created.user.email)}</td>
    </tr>
    <tr>
      <td style="${labelCell} border-bottom: 0;">Password</td>
      <td style="${valueCell} border-bottom: 0;"><span style="display: inline-block; padding: 4px 12px; border: 1px dashed #072b53; border-radius: 6px; background: #ffffff; font-family: 'Courier New', Courier, monospace; font-size: 18px; letter-spacing: 3px;">${esc(plainPassword)}</span></td>
    </tr>
  </table>
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 8px 0;">
    <tr>
      <td style="border-radius: 8px; background: #072b53;">
        <a href="${esc(loginUrl)}" target="_blank" style="display: inline-block; padding: 12px 28px; font-size: 14px; font-weight: 700; color: #ffffff; text-decoration: none; border-radius: 8px;">Login to HRMS</a>
      </td>
    </tr>
  </table>
  <p style="margin: 0 0 20px 0; font-size: 12px; line-height: 1.6; color: #64748b;">Or open this link: <a href="${esc(loginUrl)}" target="_blank" style="color: #072b53;">${esc(loginUrl)}</a></p>
  <p style="${para}">You can change your password anytime after logging in once (via Forgot Password) to maintain your personal privacy. If you choose not to change it, you can continue using these credentials without any problem.</p>
  <p style="${para}">Best regards,<br>Shilpa Kumari.P<br>Head of Human Resource /Finance<br>Mark Anthony Ventures</p>
</body>
</html>`.trim();

      void this.mailService
        .sendMail({
          to: created.user.email,
          subject,
          text,
          html,
        })
        .then((mailRes) =>
          this.auditService.log({
            actorUserId,
            targetUserId: created.userId,
            actionType: 'EMPLOYEE_CREDENTIALS_EMAILED',
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            newValuePayload: {
              employeeId: created.user.employeeId,
              recipientEmail: created.user.email,
              subject,
              messageId: mailRes.messageId,
              sentAt: new Date().toISOString(),
            },
          }),
        )
        .catch((err) => {
          this.logger.error(
            `Failed to email credentials to ${created.user.email}: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
    }

    return created;
  }

  /**
   * A job title must be an active designation in Master Settings → Designations, so the
   * Designations page always lists every title people hold. Returns the list's spelling,
   * or null for no title.
   */
  private async requireDesignation(title: string | null | undefined): Promise<string | null> {
    const t = title?.trim().replace(/\s+/g, ' ');
    if (!t) return null;
    const found = await this.prisma.designation.findFirst({
      where: { title: t, isActive: true },
      select: { title: true },
    });
    if (!found) {
      throw new BadRequestException(
        `"${t}" is not a designation in Master Settings → Designations. Add it there (or pick one from the list), then save again.`,
      );
    }
    return found.title;
  }

  /** Excel import: a title not in Master Settings yet is added there (linked to the row's department). */
  private async ensureDesignation(title: string | null | undefined, departmentId?: string | null) {
    const t = title?.trim().replace(/\s+/g, ' ');
    if (!t) return null;
    const found = await this.prisma.designation.findFirst({ where: { title: t }, select: { title: true, isActive: true } });
    if (found) {
      if (!found.isActive) await this.prisma.designation.update({ where: { title: found.title }, data: { isActive: true } });
      return found.title;
    }
    await this.prisma.designation.create({ data: { title: t, departmentId: departmentId || null } });
    return t;
  }

  async updateEmployee(
    id: string,
    dto: UpdateEmployeeDto,
    currentUser: AuthenticatedUser,
    meta: RequestMeta,
  ) {
    const employee = await this.prisma.employee.findFirst({
      where: { OR: [{ id }, { userId: id }] },
      include: EMPLOYEE_INCLUDE,
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    const isHrOrAdmin =
      currentUser.role === AppRole.SUPER_ADMIN ||
      currentUser.role === AppRole.HR_ADMIN;
    const isSelf = employee.userId === currentUser.id;

    if (!isHrOrAdmin && !isSelf) {
      throw new ForbiddenException('You do not have permission to update this employee');
    }

    if (
      !isHrOrAdmin &&
      (dto.salary !== undefined ||
        dto.role !== undefined ||
        dto.departmentId !== undefined ||
        dto.teamId !== undefined ||
        dto.jobTitle !== undefined ||
        dto.employmentType !== undefined ||
        dto.photoUrl !== undefined)
    ) {
      throw new ForbiddenException(
        'Only HR Admin, HR Coordinator, or SuperAdmin can modify role, department, team, job title, employment type, salary, or ID photo',
      );
    }

    // A new title must come from Master Settings → Designations; an unchanged one is kept as is.
    const newJobTitle =
      dto.jobTitle === undefined
        ? undefined
        : (dto.jobTitle ?? '').trim().toLowerCase() === (employee.jobTitle ?? '').trim().toLowerCase()
          ? employee.jobTitle
          : await this.requireDesignation(dto.jobTitle);

    if (dto.role !== undefined && dto.role !== (employee.user.role as unknown as AppRole)) {
      assertCanAssignRole(currentUser.role, dto.role, employee.user.role);
    }

    // The email is the sign-in ID and where password-reset codes are sent, so
    // changing it hands over the account. Only HR Admin / Super Admin may do it,
    // and only a Super Admin may do it to another admin's account.
    const oldEmail = employee.user.email;
    const newEmail = dto.email?.trim().toLowerCase();
    const emailChanged = newEmail !== undefined && newEmail !== oldEmail.toLowerCase();
    if (emailChanged) {
      if (!isHrOrAdmin) {
        throw new ForbiddenException('Only HR Admin or SuperAdmin can change an email address');
      }
      if (currentUser.role !== AppRole.SUPER_ADMIN && isPrivilegedRole(employee.user.role)) {
        throw new ForbiddenException(
          'Only a SuperAdmin can change the email of an HR Admin or SuperAdmin account',
        );
      }
      const taken = await this.prisma.user.findFirst({
        where: { email: newEmail, NOT: { id: employee.userId } },
        select: { id: true },
      });
      if (taken) {
        throw new ConflictException('Another employee already uses this email address');
      }
    }

    let roleIdUpdate: string | undefined;
    if (dto.role) {
      const roleDef = await this.prisma.roleDefinition.findUnique({
        where: { name: dto.role },
        select: { id: true },
      });
      roleIdUpdate = roleDef?.id;
    }

    let resolvedPhotoUrl = dto.photoUrl;
    if (
      resolvedPhotoUrl &&
      resolvedPhotoUrl.startsWith('data:image/') &&
      this.s3Storage.isConfigured()
    ) {
      resolvedPhotoUrl = await this.s3Storage.uploadDataUrl(
        `employees/photos/${employee.user.employeeId || employee.id}`,
        resolvedPhotoUrl,
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (
        dto.name !== undefined ||
        emailChanged ||
        dto.phone !== undefined ||
        dto.role !== undefined ||
        dto.teamId !== undefined
      ) {
        await tx.user.update({
          where: { id: employee.userId },
          data: {
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(emailChanged ? { email: newEmail } : {}),
            ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
            ...(dto.role !== undefined ? { role: dto.role as unknown as Role } : {}),
            ...(roleIdUpdate ? { roleId: roleIdUpdate } : {}),
            ...(dto.teamId !== undefined ? { teamId: dto.teamId } : {}),
          },
        });
      }

      return tx.employee.update({
        where: { id: employee.id },
        data: {
          ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
          ...(dto.jobTitle !== undefined ? { jobTitle: newJobTitle } : {}),
          ...(dto.employmentType !== undefined ? { employmentType: dto.employmentType } : {}),
          ...(dto.salary !== undefined ? { salary: dto.salary } : {}),
          ...(dto.gender !== undefined ? { gender: dto.gender } : {}),
          ...(dto.dateOfBirth !== undefined ? { dateOfBirth: new Date(dto.dateOfBirth) } : {}),
          ...(dto.bloodGroup !== undefined ? { bloodGroup: dto.bloodGroup } : {}),
          ...(dto.address !== undefined ? { address: dto.address } : {}),
          ...(dto.emergencyContactName !== undefined
            ? { emergencyContactName: dto.emergencyContactName }
            : {}),
          ...(dto.emergencyContactPhone !== undefined
            ? { emergencyContactPhone: dto.emergencyContactPhone }
            : {}),
          ...(dto.bankAccountNumber !== undefined
            ? { bankAccountNumber: dto.bankAccountNumber }
            : {}),
          ...(dto.bankIfsc !== undefined ? { bankIfsc: dto.bankIfsc } : {}),
          ...(dto.bankName !== undefined ? { bankName: dto.bankName } : {}),
          ...(dto.panNumber !== undefined ? { panNumber: dto.panNumber } : {}),
          ...(dto.aadhaarNumber !== undefined ? { aadhaarNumber: dto.aadhaarNumber } : {}),
          ...(dto.uanNumber !== undefined ? { uanNumber: dto.uanNumber } : {}),
          ...(resolvedPhotoUrl !== undefined ? { photoUrl: resolvedPhotoUrl } : {}),
        },
        include: EMPLOYEE_INCLUDE,
      });
    });

    await this.auditService.log({
      actorUserId: currentUser.id,
      targetUserId: employee.userId,
      actionType: 'EMPLOYEE_UPDATED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: {
        updatedFields: Object.keys(dto),
      },
    });

    if (emailChanged) {
      // Its own entry, with both addresses, because it changes how the person signs in.
      await this.auditService.log({
        actorUserId: currentUser.id,
        targetUserId: employee.userId,
        actionType: 'EMPLOYEE_EMAIL_CHANGED',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        oldValuePayload: { email: oldEmail },
        newValuePayload: { email: newEmail },
      });
    }

    return this.sanitizeEmployee(updated, currentUser);
  }

  async archiveEmployee(id: string, actorUserId: string, meta: RequestMeta, actorRole?: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { OR: [{ id }, { userId: id }] },
      include: { user: true },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    if (employee.userId === actorUserId) {
      throw new ForbiddenException('You cannot archive your own account');
    }

    if (actorRole !== AppRole.SUPER_ADMIN && isPrivilegedRole(employee.user.role)) {
      throw new ForbiddenException('Only a Super Admin can archive a Super Admin or HR Admin');
    }

    await this.prisma.user.update({
      where: { id: employee.userId },
      data: {
        isArchived: true,
        employmentStatus: EmploymentStatus.ARCHIVED,
        refreshTokenHash: null,
      },
    });

    await this.auditService.log({
      actorUserId,
      targetUserId: employee.userId,
      actionType: 'EMPLOYEE_ARCHIVED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { message: `Employee ${employee.user.employeeId} archived successfully` };
  }

  async addDocument(
    id: string,
    dto: UploadDocumentDto,
    currentUser: AuthenticatedUser,
    meta: RequestMeta,
  ) {
    const employee = await this.prisma.employee.findFirst({
      where: { OR: [{ id }, { userId: id }] },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    const isHrOrAdmin =
      currentUser.role === AppRole.SUPER_ADMIN ||
      currentUser.role === AppRole.HR_ADMIN;
    if (!isHrOrAdmin && employee.userId !== currentUser.id) {
      throw new ForbiddenException('You can only upload KYE documents to your own vault');
    }

    const doc = await this.prisma.employeeDocument.create({
      data: {
        employeeId: employee.id,
        docType: dto.docType,
        fileName: dto.fileName,
        fileUrl: dto.fileUrl,
        isVerified: false,
      },
    });

    await this.auditService.log({
      actorUserId: currentUser.id,
      targetUserId: employee.userId,
      actionType: 'DOCUMENT_UPLOADED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: { docId: doc.id, docType: doc.docType, fileName: doc.fileName },
    });

    return doc;
  }

  async verifyDocument(
    docId: string,
    currentUser: AuthenticatedUser,
    meta: RequestMeta,
  ) {
    const doc = await this.prisma.employeeDocument.findUnique({
      where: { id: docId },
      include: { employee: { select: { userId: true } } },
    });

    if (!doc) {
      throw new NotFoundException('Document not found');
    }

    const updated = await this.prisma.employeeDocument.update({
      where: { id: docId },
      data: {
        isVerified: true,
        verifiedById: currentUser.id,
        verifiedAt: new Date(),
      },
    });

    await this.auditService.log({
      actorUserId: currentUser.id,
      targetUserId: doc.employee.userId,
      actionType: 'DOCUMENT_VERIFIED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: { docId: doc.id, docType: doc.docType },
    });

    return updated;
  }

  async getQrBadge(id: string, currentUser: AuthenticatedUser) {
    const employee = await this.prisma.employee.findFirst({
      where: { OR: [{ id }, { userId: id }] },
      include: EMPLOYEE_INCLUDE,
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    await this.assertCanViewEmployee(employee, currentUser);

    return {
      employeeId: employee.user.employeeId,
      name: employee.user.name,
      email: employee.user.email,
      phone: employee.user.phone,
      department: employee.department?.name ?? null,
      team: employee.user.team?.name ?? null,
      jobTitle: employee.jobTitle,
      bloodGroup: employee.bloodGroup,
      emergencyContactName: employee.emergencyContactName,
      emergencyContactPhone: employee.emergencyContactPhone,
      photoUrl: employee.photoUrl ?? null,
      vCard: [
        'BEGIN:VCARD',
        'VERSION:3.0',
        `FN:${employee.user.name}`,
        `ORG:Mark Anthony Ventures;${employee.department?.name ?? ''}`,
        `TITLE:${employee.jobTitle ?? ''}`,
        `TEL:${employee.user.phone ?? ''}`,
        `EMAIL:${employee.user.email}`,
        'END:VCARD',
      ].join('\n'),
    };
  }

  async logIdCardAction(
    id: string,
    body: { mode?: 'DIGITAL' | 'PHYSICAL'; action?: 'VIEWED' | 'DOWNLOADED' | 'PRINTED' },
    currentUser: AuthenticatedUser,
    meta: RequestMeta,
  ) {
    const employee = await this.prisma.employee.findFirst({
      where: { OR: [{ id }, { userId: id }] },
      include: EMPLOYEE_INCLUDE,
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    await this.assertCanViewEmployee(employee, currentUser);

    const mode = body.mode === 'PHYSICAL' ? 'PHYSICAL' : 'DIGITAL';
    const action =
      body.action === 'DOWNLOADED' || body.action === 'PRINTED' ? body.action : 'VIEWED';
    const actionType = `${mode}_ID_CARD_${action}`;

    await this.auditService.log({
      actorUserId: currentUser.id,
      targetUserId: employee.userId,
      actionType,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: {
        employeeRecordId: employee.id,
        employeeId: employee.user.employeeId,
        employeeName: employee.user.name,
        mode,
        action,
      },
    });

    return { logged: true, actionType };
  }

  private async buildDirectoryWhere(
    currentUser: AuthenticatedUser,
  ): Promise<Prisma.EmployeeWhereInput> {
    if (
      currentUser.role === AppRole.SUPER_ADMIN ||
      currentUser.role === AppRole.HR_ADMIN ||
      currentUser.role === AppRole.HR_COORDINATOR
    ) {
      return {};
    }

    if (currentUser.role === AppRole.TEAM_LEADER) {
      const actor = await this.prisma.user.findUnique({
        where: { id: currentUser.id },
        select: { teamId: true },
      });

      if (actor?.teamId) {
        return {
          user: {
            OR: [{ id: currentUser.id }, { teamId: actor.teamId }],
          },
        };
      }
      return { userId: currentUser.id };
    }

    // Standard EMPLOYEE only sees their own profile unless granted employees:manage_all
    if (currentUser.permissions?.includes('employees:manage_all')) {
      return {};
    }
    return { userId: currentUser.id };
  }

  async verifyManualKyc(
    id: string,
    currentUser: AuthenticatedUser,
    meta: RequestMeta,
  ) {
    const existing = await this.prisma.employee.findUnique({
      where: { id },
      include: EMPLOYEE_INCLUDE,
    });
    if (!existing) {
      throw new NotFoundException('Employee record not found');
    }

    const updated = await this.prisma.employee.update({
      where: { id },
      data: {
        kycVerified: true,
        kycVerifiedById: currentUser.id,
        kycVerifiedAt: new Date(),
      },
      include: EMPLOYEE_INCLUDE,
    });

    await this.auditService.log({
      actorUserId: currentUser.id,
      targetUserId: updated.userId,
      actionType: 'EMPLOYEE_KYC_VERIFIED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: {
        employeeRecordId: updated.id,
        employeeId: updated.user.employeeId,
        kycVerifiedBy: currentUser.name,
      },
    });

    await this.notificationsService.notifyUser(updated.userId, {
      title: 'KYE Verified',
      message: `Your manual KYE verification has been completed by ${currentUser.name || 'HR'}.`,
      type: 'EMPLOYEE_KYC_VERIFIED',
      link: '/dashboard',
    });

    return this.sanitizeEmployee(updated, currentUser);
  }

  private async assertCanViewEmployee(
    employee: EmployeeWithRelations,
    currentUser: AuthenticatedUser,
  ) {
    if (
      currentUser.role === AppRole.SUPER_ADMIN ||
      currentUser.role === AppRole.HR_ADMIN ||
      currentUser.role === AppRole.HR_COORDINATOR ||
      currentUser.permissions?.includes('employees:manage_all') ||
      employee.userId === currentUser.id
    ) {
      return;
    }

    if (currentUser.role === AppRole.TEAM_LEADER) {
      const actor = await this.prisma.user.findUnique({
        where: { id: currentUser.id },
        select: { teamId: true },
      });
      if (actor?.teamId && actor.teamId === employee.user.teamId) {
        return;
      }
    }

    throw new ForbiddenException('You do not have permission to view this employee dossier');
  }

  /**
   * Security Guardrail: Compensation & KYE data restricted to SUPER_ADMIN, HR_ADMIN, or self.
   */
  private sanitizeEmployee(
    emp: EmployeeWithRelations,
    currentUser: AuthenticatedUser,
  ) {
    const canViewSensitive =
      currentUser.role === AppRole.SUPER_ADMIN ||
      currentUser.role === AppRole.HR_ADMIN ||
      emp.userId === currentUser.id;
    // Signed S3 link to the biometric device photo (null when there is none).
    const user = {
      ...emp.user,
      email: isPlaceholderEmail(emp.user.email) ? '' : emp.user.email,
      biometricPhotoUrl: this.biometricPhotos.urlFor(emp.user.employeeId),
    };

    if (canViewSensitive) {
      return {
        ...emp,
        user,
        aadhaarNumber: emp.aadhaarNumber
          ? this.maskValue(emp.aadhaarNumber)
          : null,
      };
    }

    return {
      ...emp,
      user,
      salary: null,
      bankAccountNumber: null,
      bankIfsc: null,
      bankName: null,
      panNumber: null,
      aadhaarNumber: null,
      uanNumber: null,
      documents: [],
    };
  }

  async verifyIdCard(employeeCode: string, meta?: RequestMeta) {
    const code = employeeCode.trim();
    const emp = await this.prisma.employee.findFirst({
      where: {
        user: {
          employeeId: { equals: code },
        },
      },
      include: {
        user: {
          select: {
            id: true,
            employeeId: true,
            name: true,
            employmentStatus: true,
            isArchived: true,
          },
        },
        department: {
          select: { name: true },
        },
      },
    });

    if (!emp) {
      throw new NotFoundException('Employee ID card not found.');
    }

    const isActive = Boolean(
      !emp.user.isArchived &&
        (emp.user.employmentStatus === EmploymentStatus.ACTIVE ||
          emp.user.employmentStatus === EmploymentStatus.ON_NOTICE),
    );

    await this.auditService.log({
      actorUserId: emp.userId,
      targetUserId: emp.userId,
      actionType: 'ID_CARD_QR_SCAN',
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      newValuePayload: {
        employeeCode: emp.user.employeeId,
        isActive,
        status: emp.user.employmentStatus,
        scannedAt: new Date().toISOString(),
      },
    });

    return {
      employeeCode: emp.user.employeeId,
      name: emp.user.name || '',
      designation: emp.jobTitle || '',
      department: emp.department?.name || null,
      // Anyone can open this page by guessing an employee code, so it shows
      // only what is printed on the card front: no email or phone number.
      profileImage: emp.photoUrl || null,
      joiningDate: emp.hireDate,
      isActive,
      status: emp.user.employmentStatus,
    };
  }

  @Cron(process.env.CRON_INTERNSHIP_LAST_DAY || '0 9 * * *', { timeZone: APP_TIMEZONE })
  async checkCompletedInternships() {
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - 3);

    const interns = await this.prisma.employee.findMany({
      where: {
        employmentType: 'INTERN',
        hireDate: { lte: cutoff },
        user: {
          isArchived: false,
          employmentStatus: { in: [EmploymentStatus.ACTIVE, EmploymentStatus.ON_NOTICE] },
        },
      },
      include: {
        user: { select: { id: true, name: true, employeeId: true, teamId: true } },
      },
    });

    for (const intern of interns) {
      const alreadyNotified = await this.prisma.systemAuditLog.findFirst({
        where: {
          targetUserId: intern.userId,
          actionType: 'INTERNSHIP_COMPLETED_NOTIFIED',
        },
      });
      if (alreadyNotified) continue;
      await this.notifyInternCompleted(intern.id, intern.userId).catch((err) => {
        this.logger.warn(`Failed to notify internship completion for ${intern.id}: ${(err as Error).message}`);
      });
    }
  }

  async notifyInternCompleted(id: string, actorUserId: string, meta?: RequestMeta) {
    const emp = await this.prisma.employee.findUnique({
      where: { id },
      include: { user: { select: { id: true, name: true, employeeId: true, teamId: true } } },
    });
    if (!emp) throw new NotFoundException('Employee not found');

    const recipients = await this.prisma.user.findMany({
      where: {
        isArchived: false,
        OR: [
          { role: { in: [Role.HR_ADMIN, Role.HR_COORDINATOR] } },
          ...(emp.user.teamId
            ? [{ role: Role.TEAM_LEADER, teamId: emp.user.teamId }]
            : []),
        ],
      },
      select: { id: true },
    });

    await Promise.all(
      recipients.map((r) =>
        this.notificationsService.notifyUser(r.id, {
          title: 'Internship Completed',
          message: `${emp.user.name} (${emp.user.employeeId}) has completed their internship. Review for PPO conversion or completion certificate.`,
          type: 'INTERNSHIP_COMPLETED',
          link: `/employees/${emp.id}`,
        }),
      ),
    );

    await this.auditService.log({
      actorUserId,
      targetUserId: emp.userId,
      actionType: 'INTERNSHIP_COMPLETED_NOTIFIED',
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      newValuePayload: {
        employeeId: emp.id,
        employeeCode: emp.user.employeeId,
        notifiedCount: recipients.length,
      },
    });

    return { success: true, notifiedCount: recipients.length };
  }

  async convertInternToFullTime(
    id: string,
    dto: { jobTitle: string; salary: number },
    actorUserId: string,
    meta?: RequestMeta,
  ) {
    const emp = await this.prisma.employee.findUnique({
      where: { id },
      include: { user: { select: { id: true, name: true, employeeId: true, employmentStatus: true } } },
    });
    if (!emp) throw new NotFoundException('Employee not found');

    const updated = await this.prisma.employee.update({
      where: { id },
      data: {
        jobTitle: (await this.requireDesignation(dto.jobTitle)) ?? emp.jobTitle,
        salary: Number(dto.salary),
        employmentType: 'FULL_TIME',
      },
      include: EMPLOYEE_INCLUDE,
    });

    await this.auditService.log({
      actorUserId,
      targetUserId: emp.userId,
      actionType: 'INTERN_CONVERTED_TO_FULL_TIME',
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      oldValuePayload: { jobTitle: emp.jobTitle, salary: emp.salary },
      newValuePayload: { jobTitle: updated.jobTitle, salary: updated.salary },
    });

    return updated;
  }

  async rejectInternPpo(
    id: string,
    reason: string | undefined,
    actorUserId: string,
    meta?: RequestMeta,
  ) {
    const emp = await this.prisma.employee.findUnique({
      where: { id },
      include: { user: { select: { id: true, name: true, employeeId: true, employmentStatus: true } } },
    });
    if (!emp) throw new NotFoundException('Employee not found');

    const now = new Date();
    const existingOffboarding = await this.prisma.offboardingRequest.findFirst({
      where: { userId: emp.userId, status: { in: ['PENDING_APPROVAL', 'IN_NOTICE'] } },
    });
    if (!existingOffboarding) {
      await this.prisma.offboardingRequest.create({
        data: {
          userId: emp.userId,
          employeeId: emp.id,
          resignationDate: now,
          lastWorkingDay: now,
          reason: reason || 'Internship completed — PPO not offered',
          status: 'IN_NOTICE',
        },
      });
    }

    await this.prisma.user.update({
      where: { id: emp.userId },
      data: { employmentStatus: EmploymentStatus.ON_NOTICE },
    });

    await this.auditService.log({
      actorUserId,
      targetUserId: emp.userId,
      actionType: 'INTERN_PPO_REJECTED',
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      oldValuePayload: { employmentStatus: emp.user.employmentStatus },
      newValuePayload: { employmentStatus: EmploymentStatus.INACTIVE, reason: reason || null },
    });

    return { success: true };
  }

  async getNextEmployeeId(): Promise<{ employeeId: string }> {
    const users = await this.prisma.user.findMany({
      where: { employeeId: { startsWith: 'MNA' } },
      select: { employeeId: true },
    });
    let maxNum = 0;
    for (const u of users) {
      const m = /^MNA(\d+)$/i.exec(u.employeeId.trim());
      if (m) {
        const n = Number(m[1]);
        if (n > maxNum) maxNum = n;
      }
    }
    return { employeeId: `MNA${String(maxNum + 1).padStart(4, '0')}` };
  }

  async bulkImport(
    rows: Array<{
      employeeId?: string;
      fullName: string;
      email?: string;
      phone?: string;
      role?: string;
      department?: string;
      team?: string;
      jobTitle?: string;
      employmentType?: string;
      salary?: number;
      hireDate?: string;
      bankName?: string;
      bankAccountNumber?: string;
      bankIfsc?: string;
    }>,
    actorUserId: string,
    actorRole: AppRole,
    meta?: RequestMeta,
  ) {
    const departments = await this.prisma.department.findMany({ select: { id: true, name: true } });
    const teams = await this.prisma.team.findMany({ select: { id: true, name: true } });
    const deptByName = new Map(departments.map((d) => [d.name.toLowerCase(), d.id]));
    const teamByName = new Map(teams.map((t) => [t.name.toLowerCase(), t.id]));
    const roleDefs = await this.prisma.roleDefinition.findMany({ select: { id: true, name: true } });
    const roleIdByName = new Map(roleDefs.map((r) => [String(r.name), r.id]));

    let nextSeq = Number((await this.getNextEmployeeId()).employeeId.slice(3)) || 1;
    let created = 0;
    let skipped = 0;
    const errors: string[] = [];

    for (const row of rows) {
      const givenEmail = (row.email || '').trim().toLowerCase();
      const givenId = (row.employeeId || '').trim();
      const fullName = (row.fullName || '').trim();
      // With neither an ID nor an email, importing the sheet again would add the person twice.
      if (!fullName || (!givenEmail && !givenId)) {
        skipped++;
        continue;
      }

      const empId = givenId || `MNA${String(nextSeq++).padStart(4, '0')}`;
      const email = givenEmail || placeholderEmail(empId);
      const existing = await this.prisma.user.findFirst({
        where: { OR: [{ email }, { employeeId: empId }] },
        select: { id: true },
      });
      if (existing) {
        skipped++;
        continue;
      }

      const rawPassword = String(randomInt(100000, 999999));
      const passwordHash = await bcrypt.hash(rawPassword, 10);
      const roleVal = (row.role || 'EMPLOYEE').toUpperCase();
      const role = Object.values(Role).includes(roleVal as Role) ? (roleVal as Role) : Role.EMPLOYEE;
      if (actorRole !== AppRole.SUPER_ADMIN && isPrivilegedRole(role)) {
        skipped++;
        errors.push(`${empId} (${email}): only a Super Admin can import a user as ${role}`);
        continue;
      }
      const departmentId = row.department ? deptByName.get(row.department.trim().toLowerCase()) : undefined;
      const teamId = row.team ? teamByName.get(row.team.trim().toLowerCase()) : undefined;
      const hireDate = row.hireDate ? new Date(row.hireDate) : new Date();
      if (Number.isNaN(hireDate.getTime())) {
        skipped++;
        errors.push(`${empId} (${email}): hire date "${row.hireDate}" is not a valid date (use YYYY-MM-DD)`);
        continue;
      }
      // Phone numbers are 10 digits everywhere (same rule as the create-employee form).
      const phone = normalizePhone(String(row.phone ?? '').trim()) as string;
      if (phone && !/^\d{10}$/.test(phone)) {
        skipped++;
        errors.push(`${empId} (${email}): phone "${row.phone}" must be a 10-digit number`);
        continue;
      }

      const importTitle = await this.ensureDesignation(row.jobTitle, departmentId);

      try {
        await this.prisma.$transaction(async (tx) => {
          const user = await tx.user.create({
            data: {
              employeeId: empId,
              email,
              name: fullName,
              phone: phone || null,
              role,
              roleId: roleIdByName.get(role) ?? null,
              passwordHash,
              teamId: teamId || null,
              dateOfJoining: hireDate,
              employmentStatus: EmploymentStatus.ACTIVE,
            },
          });
          await tx.employee.create({
            data: {
              userId: user.id,
              departmentId: departmentId || null,
              jobTitle: importTitle,
              employmentType: (row.employmentType || 'FULL_TIME').toUpperCase() === 'INTERN' ? 'INTERN' : 'FULL_TIME',
              salary: row.salary ? Number(row.salary) : null,
              hireDate,
              bankName: row.bankName?.trim() || null,
              bankAccountNumber: row.bankAccountNumber?.trim() || null,
              bankIfsc: row.bankIfsc?.trim() || null,
            },
          });
          await tx.leaveBalance.createMany({
            data: DEFAULT_LEAVE_ALLOCATIONS.map((a) => ({
              userId: user.id,
              leaveType: a.leaveType,
              year: new Date().getFullYear(),
              allocatedDays: a.days,
              usedDays: 0,
              remainingDays: a.days,
            })),
          });
        });
        created++;
      } catch (err) {
        errors.push(`${empId} (${email}): ${(err as Error).message}`);
      }
    }

    await this.auditService.log({
      actorUserId,
      actionType: 'EMPLOYEES_BULK_IMPORTED',
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      newValuePayload: { total: rows.length, created, skipped, errorCount: errors.length },
    });

    return { created, skipped, errors };
  }

  private maskValue(value: string) {
    if (value.length <= 4) return 'XXXX';
    return `${'X'.repeat(value.length - 4)}${value.slice(-4)}`;
  }
}
