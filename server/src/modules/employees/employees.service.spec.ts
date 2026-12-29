import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRole } from '../../core/decorators/roles.decorator.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import { compareEmployeeIds, EmployeesService } from './employees.service.js';

describe('EmployeesService', () => {
  let service: EmployeesService;
  let prisma: {
    user: { findFirst: ReturnType<typeof vi.fn>; findUnique: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
    roleDefinition: { findUnique: ReturnType<typeof vi.fn> };
    employee: { findMany: ReturnType<typeof vi.fn>; findFirst: ReturnType<typeof vi.fn>; findUnique: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
    leaveBalance: { createMany: ReturnType<typeof vi.fn> };
    officialLetter: { updateMany: ReturnType<typeof vi.fn> };
    employeeDocument: { create: ReturnType<typeof vi.fn>; findUnique: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let auditService: { log: ReturnType<typeof vi.fn> };

  const hrUser: AuthenticatedUser = {
    id: 'hr-1',
    email: 'hr@markanthony.in',
    employeeId: 'EMP-002',
    name: 'Ananya Sharma',
    role: AppRole.HR_ADMIN,
    permissions: [],
  };

  const regularEmployee: AuthenticatedUser = {
    id: 'emp-5',
    email: 'priya.sales@markanthony.in',
    employeeId: 'EMP-005',
    name: 'Priya Menon',
    role: AppRole.EMPLOYEE,
    permissions: [],
  };

  beforeEach(() => {
    prisma = {
      user: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
      roleDefinition: { findUnique: vi.fn() },
      employee: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
      leaveBalance: { createMany: vi.fn() },
      officialLetter: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      employeeDocument: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
      $transaction: vi.fn(async (cb) => cb(prisma)),
    };
    auditService = { log: vi.fn().mockResolvedValue({}) };

    service = new EmployeesService(
      prisma as unknown as PrismaService,
      auditService as unknown as AuditService,
      { isConfigured: vi.fn().mockReturnValue(false), sendMail: vi.fn() } as any,
      {
        notifyUser: vi.fn().mockResolvedValue(undefined),
        notifyRoles: vi.fn().mockResolvedValue([]),
      } as any,
      {} as any,
      { ensureFresh: vi.fn().mockResolvedValue(undefined), urlFor: vi.fn().mockReturnValue(null) } as any,
    );
  });

  it('bulk import puts every column in its own field and leaves empty details blank', async () => {
    const db = prisma as unknown as Record<string, unknown>;
    db.department = { findMany: vi.fn().mockResolvedValue([{ id: 'd1', name: 'Sales' }]) };
    db.team = { findMany: vi.fn().mockResolvedValue([{ id: 't1', name: 'Bangalore East Sales' }]) };
    db.designation = { findFirst: vi.fn().mockResolvedValue({ title: 'Sales Executive', isActive: true }) };
    (prisma.roleDefinition as Record<string, unknown>).findMany = vi.fn().mockResolvedValue([{ id: 'r-tl', name: 'TEAM_LEADER' }]);
    vi.spyOn(service, 'getNextEmployeeId').mockResolvedValue({ employeeId: 'MNA0001' });
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({ id: 'u1' });

    const result = await service.bulkImport(
      [
        { employeeId: 'MNA9001', fullName: 'Test One', email: 'one@test.invalid', phone: '9876543210', role: 'TEAM_LEADER', department: 'sales', team: 'Bangalore East Sales', jobTitle: 'Sales Executive', salary: 25000, hireDate: '2024-01-15', bankName: 'Bank', bankAccountNumber: '0012345', bankIfsc: 'HDFC0001234' },
        { employeeId: 'MNA9002', fullName: 'Test Two', email: 'two@test.invalid' },
      ],
      hrUser.id,
      AppRole.HR_ADMIN,
    );

    expect(result).toEqual({ created: 2, skipped: 0, errors: [] });
    expect(prisma.user.create.mock.calls[0][0].data).toMatchObject({
      employeeId: 'MNA9001', name: 'Test One', email: 'one@test.invalid', phone: '9876543210',
      role: 'TEAM_LEADER', roleId: 'r-tl', teamId: 't1', dateOfJoining: new Date('2024-01-15'),
    });
    expect(prisma.user.create.mock.calls[1][0].data).toMatchObject({ role: 'EMPLOYEE', phone: null, teamId: null });
    const saved = prisma.employee.create.mock.calls.map((c) => c[0].data);
    expect(saved[0]).toMatchObject({ departmentId: 'd1', jobTitle: 'Sales Executive', salary: 25000, hireDate: new Date('2024-01-15'), bankName: 'Bank', bankAccountNumber: '0012345', bankIfsc: 'HDFC0001234' });
    expect(saved[1]).toMatchObject({ departmentId: null, salary: null, bankName: null, bankAccountNumber: null, bankIfsc: null });
  });

  it('bulk import accepts people without an email, but not without both email and employee ID', async () => {
    const db = prisma as unknown as Record<string, unknown>;
    db.department = { findMany: vi.fn().mockResolvedValue([]) };
    db.team = { findMany: vi.fn().mockResolvedValue([]) };
    (prisma.roleDefinition as Record<string, unknown>).findMany = vi.fn().mockResolvedValue([]);
    vi.spyOn(service, 'getNextEmployeeId').mockResolvedValue({ employeeId: 'MNA0001' });
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({ id: 'u1' });

    const result = await service.bulkImport(
      [{ employeeId: 'MNA0464', fullName: 'No Email' }, { fullName: 'Neither' }],
      hrUser.id,
      AppRole.HR_ADMIN,
    );

    expect(result).toEqual({ created: 1, skipped: 1, errors: [] });
    expect(prisma.user.create.mock.calls[0][0].data.email).toBe('mna0464@no-email.invalid');

    // The stand-in address is not shown to anyone.
    prisma.employee.findFirst.mockResolvedValue({
      id: 'e1', userId: 'u1', user: { id: 'u1', employeeId: 'MNA0464', email: 'mna0464@no-email.invalid' },
    });
    expect((await service.findOne('e1', hrUser)).user.email).toBe('');
  });

  it('should scope directory listing to self and forbid viewing another employee dossier for EMPLOYEE', async () => {
    prisma.employee.findMany.mockResolvedValue([]);

    await service.findAll(regularEmployee, {});
    expect(prisma.employee.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: regularEmployee.id,
        }),
      }),
    );

    prisma.employee.findFirst.mockResolvedValue({
      id: 'e-1',
      userId: 'other-user',
      salary: 120000,
      panNumber: 'ABCDE1234F',
      aadhaarNumber: '123456789012',
      bankAccountNumber: '9988776655',
      bankIfsc: 'HDFC0001234',
      bankName: 'HDFC',
      uanNumber: '100200300',
      documents: [{ id: 'doc-1' }],
      user: { id: 'other-user', employeeId: 'EMP-001', name: 'Other', email: 'other@markanthony.in', role: Role.SUPER_ADMIN, teamId: null, team: null },
      department: null,
    });

    await expect(service.findOne('e-1', regularEmployee)).rejects.toThrow(ForbiddenException);
  });

  it('should create employee, initialize 4 leave balances, and record EMPLOYEE_CREATED audit log', async () => {
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.roleDefinition.findUnique.mockResolvedValue({ id: 'role-emp' });
    prisma.user.create.mockResolvedValue({ id: 'new-user-1' });
    prisma.employee.create.mockResolvedValue({
      id: 'new-emp-1',
      userId: 'new-user-1',
      user: { employeeId: 'EMP-020', email: 'new@markanthony.in', role: Role.EMPLOYEE },
    });
    prisma.leaveBalance.createMany.mockResolvedValue({ count: 4 });

    const created = await service.createEmployee(
      {
        employeeId: 'EMP-020',
        email: 'new@markanthony.in',
        name: 'New Joiner',
        password: 'Password@123',
      },
      hrUser.id,
      {},
      hrUser.role,
    );

    expect(created.id).toBe('new-emp-1');
    expect(prisma.leaveBalance.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ leaveType: 'CASUAL', allocatedDays: 0 }),
          expect.objectContaining({ leaveType: 'SICK', allocatedDays: 0 }),
          expect.objectContaining({ leaveType: 'EARNED', allocatedDays: 0 }),
          expect.objectContaining({ leaveType: 'LOP', allocatedDays: 0 }),
        ]),
      }),
    );
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'EMPLOYEE_CREATED' }),
    );
  });

  it('should reject duplicate employee email or employeeId with ConflictException', async () => {
    prisma.user.findFirst.mockResolvedValue({
      id: 'existing',
      email: 'priya.sales@markanthony.in',
      employeeId: 'EMP-005',
    });

    await expect(
      service.createEmployee(
        {
          employeeId: 'EMP-005',
          email: 'priya.sales@markanthony.in',
          name: 'Duplicate',
          password: 'Password@123',
        },
        hrUser.id,
        {},
        hrUser.role,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('should find an employee ID held by an archived employee, whatever its letter case', async () => {
    const holder = { id: 'u9', employeeId: 'MNA0215', email: 'old@test.invalid', phone: null, name: 'Old Person', isArchived: true, employmentStatus: 'ARCHIVED' };
    prisma.user.findFirst.mockResolvedValue(holder);

    const check = await service.checkEmployeeId(' mna0215 ');
    expect(check).toMatchObject({ exists: true, archived: true });
    expect(check.message).toContain('already exists in the archive');
    expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual({ employeeId: 'mna0215' });

    await expect(
      service.createEmployee({ employeeId: 'mna0215', name: 'New', email: 'new@test.invalid' }, hrUser.id, {}, AppRole.HR_ADMIN),
    ).rejects.toThrow('already exists in the archive');
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('should report a free employee ID as available', async () => {
    prisma.user.findFirst.mockResolvedValue(null);
    expect(await service.checkEmployeeId('MNA9999')).toMatchObject({ exists: false, message: null });
  });

  it('should forbid a regular employee from updating salary or role', async () => {
    prisma.employee.findFirst.mockResolvedValue({
      id: 'e-5',
      userId: regularEmployee.id,
      user: { id: regularEmployee.id },
    });

    await expect(
      service.updateEmployee('e-5', { salary: 999999 }, regularEmployee, {}),
    ).rejects.toThrow(ForbiddenException);
  });

  it('should forbid an HR Admin from creating a Super Admin or HR Admin', async () => {
    for (const role of [AppRole.SUPER_ADMIN, AppRole.HR_ADMIN]) {
      await expect(
        service.createEmployee(
          {
            employeeId: 'EMP-030',
            email: 'boss@markanthony.in',
            name: 'New Boss',
            password: 'Password@123',
            role,
          },
          hrUser.id,
          {},
          hrUser.role,
        ),
      ).rejects.toThrow(ForbiddenException);
    }
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('should forbid an HR Admin from promoting to, or demoting from, a privileged role', async () => {
    prisma.employee.findFirst.mockResolvedValue({
      id: 'e-6',
      userId: 'user-6',
      user: { id: 'user-6', role: Role.EMPLOYEE },
    });
    await expect(
      service.updateEmployee('e-6', { role: AppRole.SUPER_ADMIN }, hrUser, {}),
    ).rejects.toThrow(ForbiddenException);

    prisma.employee.findFirst.mockResolvedValue({
      id: 'e-7',
      userId: 'user-7',
      user: { id: 'user-7', role: Role.SUPER_ADMIN },
    });
    await expect(
      service.updateEmployee('e-7', { role: AppRole.EMPLOYEE }, hrUser, {}),
    ).rejects.toThrow(ForbiddenException);
  });

  describe('changing an email address', () => {
    const target = (role: Role) => ({
      id: 'e-8',
      userId: 'user-8',
      user: { id: 'user-8', role, email: 'old.name@markanthony.in', employeeId: 'EMP-008' },
      documents: [],
    });

    it('should let HR Admin change an employee email and record both addresses', async () => {
      prisma.employee.findFirst.mockResolvedValue(target(Role.EMPLOYEE));
      prisma.user.findFirst.mockResolvedValue(null);
      prisma.employee.update.mockResolvedValue(target(Role.EMPLOYEE));

      await service.updateEmployee('e-8', { email: '  New.Name@MarkAnthony.in ' }, hrUser, {});

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user-8' },
        data: { email: 'new.name@markanthony.in' },
      });
      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          actionType: 'EMPLOYEE_EMAIL_CHANGED',
          oldValuePayload: { email: 'old.name@markanthony.in' },
          newValuePayload: { email: 'new.name@markanthony.in' },
        }),
      );
    });

    it('should refuse an email another employee already uses', async () => {
      prisma.employee.findFirst.mockResolvedValue(target(Role.EMPLOYEE));
      prisma.user.findFirst.mockResolvedValue({ id: 'someone-else' });

      await expect(
        service.updateEmployee('e-8', { email: 'taken@markanthony.in' }, hrUser, {}),
      ).rejects.toThrow(ConflictException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('should not let an employee change their own email', async () => {
      prisma.employee.findFirst.mockResolvedValue({
        ...target(Role.EMPLOYEE),
        userId: regularEmployee.id,
      });

      await expect(
        service.updateEmployee('e-8', { email: 'mine@markanthony.in' }, regularEmployee, {}),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('should not let an HR Admin change the email of an admin account', async () => {
      for (const role of [Role.SUPER_ADMIN, Role.HR_ADMIN]) {
        prisma.employee.findFirst.mockResolvedValue(target(role));
        await expect(
          service.updateEmployee('e-8', { email: 'takeover@markanthony.in' }, hrUser, {}),
        ).rejects.toThrow(ForbiddenException);
      }
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('should leave the email alone when the same address is sent back', async () => {
      prisma.employee.findFirst.mockResolvedValue(target(Role.EMPLOYEE));
      prisma.employee.update.mockResolvedValue(target(Role.EMPLOYEE));

      await service.updateEmployee('e-8', { email: 'OLD.name@markanthony.in' }, hrUser, {});

      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(auditService.log).not.toHaveBeenCalledWith(
        expect.objectContaining({ actionType: 'EMPLOYEE_EMAIL_CHANGED' }),
      );
    });
  });

  describe('directory sort, applied before paging', () => {
    const page = (where: object, sortBy: string, skip: number, take: number) =>
      (service as any).findDirectoryPage(where, sortBy, skip, take);

    it('orders employee IDs by their number, not as text', () => {
      const ids = ['MNA10', 'MNA0009', 'MNA2', 'TEST'];
      expect([...ids].sort(compareEmployeeIds)).toEqual(['MNA2', 'MNA0009', 'MNA10', 'TEST']);
    });

    it('sorts every matching ID, then loads full rows for the requested page only', async () => {
      prisma.employee.findMany
        .mockResolvedValueOnce([
          { id: 'e10', user: { employeeId: 'MNA10' } },
          { id: 'e2', user: { employeeId: 'MNA2' } },
          { id: 'e9', user: { employeeId: 'MNA9' } },
          { id: 'e1', user: { employeeId: 'MNA1' } },
        ])
        .mockResolvedValueOnce([{ id: 'e9' }, { id: 'e2' }]);

      const rows = await page({ departmentId: 'd1' }, 'empId_desc', 1, 2);

      expect(prisma.employee.findMany.mock.calls[1][0].where).toEqual({ id: { in: ['e9', 'e2'] } });
      expect(rows.map((r: { id: string }) => r.id)).toEqual(['e9', 'e2']);
    });

    it('lets the database sort by name and page, with id as tie-breaker', async () => {
      prisma.employee.findMany.mockResolvedValueOnce([]);

      await page({}, 'name_desc', 20, 10);

      expect(prisma.employee.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ user: { name: 'desc' } }, { id: 'asc' }],
          skip: 20,
          take: 10,
        }),
      );
    });
  });
});
