import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  ApprovalDecision,
  AttendanceStatus,
  LeaveStatus,
  LeaveType,
  Role,
} from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRole } from '../../core/decorators/roles.decorator.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { WhatsAppService } from '../notifications/whatsapp.service.js';
import { LeaveService } from './leave.service.js';

describe('LeaveService', () => {
  let service: LeaveService;
  let prisma: {
    user: { findUnique: ReturnType<typeof vi.fn>; findMany: ReturnType<typeof vi.fn> };
    companyHoliday: {
      findMany: ReturnType<typeof vi.fn>;
      upsert: ReturnType<typeof vi.fn>;
    };
    leaveBalance: {
      findMany: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      createMany: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
    leaveRequest: {
      findFirst: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      count: ReturnType<typeof vi.fn>;
      aggregate: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
    attendanceMaster: {
      upsert: ReturnType<typeof vi.fn>;
      deleteMany: ReturnType<typeof vi.fn>;
    };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let auditService: { log: ReturnType<typeof vi.fn> };
  let notificationsService: {
    notifyUser: ReturnType<typeof vi.fn>;
    notifyRoles: ReturnType<typeof vi.fn>;
  };
  let whatsAppService: { sendTemplate: ReturnType<typeof vi.fn> };

  /** The applicant details the service reads back to word its notifications. */
  const applicant = { name: 'Priya Menon', employeeId: 'EMP-005', phone: '9876543210' };

  const employeeUser: AuthenticatedUser = {
    id: 'emp-1',
    email: 'priya.sales@markanthony.in',
    employeeId: 'EMP-005',
    name: 'Priya Menon',
    role: AppRole.EMPLOYEE,
    permissions: [],
  };

  const teamLeadUser: AuthenticatedUser = {
    id: 'tl-1',
    email: 'tl.dhinesh@markanthony.in',
    employeeId: 'EMP-004',
    name: 'Dhinesh Kumar',
    role: AppRole.TEAM_LEADER,
    permissions: [],
  };

  const hrUser: AuthenticatedUser = {
    id: 'hr-1',
    email: 'hr@markanthony.in',
    employeeId: 'EMP-002',
    name: 'Ananya Sharma',
    role: AppRole.HR_ADMIN,
    permissions: [],
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    // The dates used below are in December 2026; "today" is fixed before them.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-02T06:00:00.000Z'));

    prisma = {
      user: { findUnique: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
      companyHoliday: {
        findMany: vi.fn().mockResolvedValue([]),
        upsert: vi.fn().mockResolvedValue({ id: 'hol-1' }),
      },
      leaveBalance: {
        findMany: vi.fn(),
        findUnique: vi.fn(),
        createMany: vi.fn(),
        update: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      leaveRequest: {
        findFirst: vi.fn(),
        findUnique: vi.fn(),
        findMany: vi.fn(),
        count: vi.fn(),
        aggregate: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      attendanceMaster: {
        upsert: vi.fn(),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      $transaction: vi.fn(async (cb) => cb(prisma)),
    };
    auditService = { log: vi.fn().mockResolvedValue({}) };
    notificationsService = {
      notifyUser: vi.fn().mockResolvedValue(undefined),
      notifyRoles: vi.fn().mockResolvedValue([]),
    };
    whatsAppService = { sendTemplate: vi.fn().mockResolvedValue(undefined) };

    service = new LeaveService(
      prisma as unknown as PrismaService,
      auditService as unknown as AuditService,
      notificationsService as unknown as NotificationsService,
      whatsAppService as unknown as WhatsAppService,
    );
  });

  it('should scope leave requests to current team EMPLOYEE members + self for Team Leader', async () => {
    prisma.user.findUnique.mockResolvedValue({ teamId: 'team-east' });
    prisma.leaveRequest.findMany.mockResolvedValue([]);

    await service.getVisibleRequests(teamLeadUser, {});

    expect(prisma.leaveRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { userId: 'tl-1' },
            {
              user: {
                teamId: 'team-east',
                isArchived: false,
                // People whose exit is complete are no longer in the team.
                employmentStatus: { in: ['ACTIVE', 'ON_NOTICE'] },
                offboardingRequests: { none: { status: 'COMPLETED', withdrawnAt: null } },
                role: Role.EMPLOYEE,
              },
            },
          ],
        },
      }),
    );
  });

  it('should route Team Lead leave applications directly to HR (teamLeadStatus = APPROVED)', async () => {
    prisma.leaveRequest.findFirst.mockResolvedValue(null);
    prisma.leaveBalance.findMany.mockResolvedValue([
      { leaveType: LeaveType.CASUAL },
      { leaveType: LeaveType.SICK },
      { leaveType: LeaveType.EARNED },
      { leaveType: LeaveType.LOP },
    ]);
    prisma.leaveBalance.findUnique.mockResolvedValue({
      id: 'bal-tl',
      remainingDays: 12,
    });
    prisma.leaveRequest.create.mockResolvedValue({
      id: 'req-tl-1',
      leaveType: LeaveType.LOP,
      user: { name: 'Dhinesh Kumar', employeeId: 'EMP-004' },
      status: LeaveStatus.PENDING,
      teamLeadStatus: ApprovalDecision.APPROVED,
      hrStatus: ApprovalDecision.PENDING,
    });

    const created = await service.applyLeave(
      teamLeadUser,
      {
        leaveType: LeaveType.CASUAL,
        startDate: '2026-12-05',
        endDate: '2026-12-05',
        reason: 'Personal work',
      },
      {},
    );

    expect(created.teamLeadStatus).toBe(ApprovalDecision.APPROVED);
    expect(prisma.leaveRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          teamLeadStatus: ApprovalDecision.APPROVED,
          hrStatus: ApprovalDecision.PENDING,
        }),
      }),
    );
    // A Team Lead's own request skips Team Lead review and goes straight to HR.
    expect(notificationsService.notifyRoles).toHaveBeenCalledWith(
      expect.arrayContaining([Role.HR_ADMIN]),
      expect.objectContaining({ type: 'LEAVE_PENDING' }),
    );
    expect(notificationsService.notifyUser).not.toHaveBeenCalled();
  });

  it('should prevent Team Lead from approving a leave request outside their team', async () => {
    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'req-1',
      userId: 'emp-other',
      user: { id: 'emp-other', teamId: 'team-south' },
    });
    prisma.user.findUnique.mockResolvedValue({ teamId: 'team-east' });

    await expect(
      service.submitTeamLeadDecision(
        'req-1',
        teamLeadUser,
        { decision: 'APPROVED' },
        {},
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('should keep overall status PENDING when only Team Lead approves (HR still pending)', async () => {
    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'req-1',
      userId: 'emp-1',
      leaveType: LeaveType.CASUAL,
      startDate: new Date('2026-12-01T00:00:00Z'),
      endDate: new Date('2026-12-02T00:00:00Z'),
      totalDays: 2,
      status: LeaveStatus.PENDING,
      teamLeadStatus: ApprovalDecision.PENDING,
      hrStatus: ApprovalDecision.PENDING,
      user: { id: 'emp-1', teamId: 'team-east' },
    });
    prisma.user.findUnique.mockResolvedValue({ teamId: 'team-east' });
    prisma.leaveRequest.update.mockResolvedValue({
      id: 'req-1',
      userId: 'emp-1',
      leaveType: LeaveType.LOP,
      totalDays: 2,
      user: applicant,
      status: LeaveStatus.PENDING,
      teamLeadStatus: ApprovalDecision.APPROVED,
      hrStatus: ApprovalDecision.PENDING,
    });

    const result = await service.submitTeamLeadDecision(
      'req-1',
      teamLeadUser,
      { decision: 'APPROVED', remarks: 'TL approved' },
      {},
    );

    expect(result.status).toBe(LeaveStatus.PENDING);
    expect(prisma.leaveBalance.updateMany).not.toHaveBeenCalled();
    expect(prisma.attendanceMaster.upsert).not.toHaveBeenCalled();
    expect(notificationsService.notifyUser).toHaveBeenCalledWith(
      'emp-1',
      expect.objectContaining({ type: 'LEAVE_PROGRESS' }),
    );
    expect(notificationsService.notifyRoles).toHaveBeenCalledWith(
      expect.arrayContaining([Role.HR_ADMIN]),
      expect.objectContaining({ type: 'LEAVE_PENDING' }),
    );
  });

  it('should finalize approval, increment LOP usedDays, and sync AttendanceStatus.LOP when BOTH Team Lead and HR approve', async () => {
    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'req-1',
      userId: 'emp-1',
      leaveType: LeaveType.LOP,
      startDate: new Date('2026-12-01T00:00:00Z'),
      endDate: new Date('2026-12-02T00:00:00Z'),
      totalDays: 2,
      status: LeaveStatus.PENDING,
      teamLeadStatus: ApprovalDecision.APPROVED,
      hrStatus: ApprovalDecision.PENDING,
    });
    prisma.leaveBalance.findUnique.mockResolvedValue({
      id: 'bal-1',
      remainingDays: 0,
      usedDays: 1,
    });
    prisma.leaveBalance.update.mockResolvedValue({});
    prisma.attendanceMaster.upsert.mockResolvedValue({});
    prisma.leaveRequest.update.mockResolvedValue({
      id: 'req-1',
      userId: 'emp-1',
      leaveType: LeaveType.LOP,
      totalDays: 2,
      user: applicant,
      status: LeaveStatus.APPROVED,
      teamLeadStatus: ApprovalDecision.APPROVED,
      hrStatus: ApprovalDecision.APPROVED,
    });

    const result = await service.submitHrDecision(
      'req-1',
      hrUser,
      { decision: 'APPROVED', remarks: 'HR approved' },
      {},
    );

    expect(result.status).toBe(LeaveStatus.APPROVED);
    expect(prisma.leaveBalance.updateMany).toHaveBeenCalledWith({
      where: { userId: 'emp-1', leaveType: LeaveType.LOP, year: 2026 },
      data: { usedDays: { increment: 2 } },
    });
    expect(prisma.attendanceMaster.upsert).toHaveBeenCalledTimes(2);
    expect(prisma.attendanceMaster.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ status: AttendanceStatus.LOP }),
      }),
    );
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'LEAVE_APPROVED_FINAL' }),
    );
    expect(notificationsService.notifyUser).toHaveBeenCalledWith(
      'emp-1',
      expect.objectContaining({ type: 'LEAVE_APPROVED' }),
    );
  });

  it('should not count a company holiday or the weekly off as leave days', async () => {
    prisma.leaveRequest.findFirst.mockResolvedValue(null);
    prisma.leaveBalance.findMany.mockResolvedValue([
      { leaveType: LeaveType.CASUAL },
      { leaveType: LeaveType.SICK },
      { leaveType: LeaveType.EARNED },
      { leaveType: LeaveType.LOP },
    ]);
    // Thu 24 Dec to Mon 28 Dec 2026: Christmas on the 25th, weekly off on the 27th.
    prisma.companyHoliday.findMany.mockResolvedValue([{ date: new Date('2026-12-25T00:00:00Z') }]);
    prisma.leaveRequest.create.mockResolvedValue({
      id: 'req-xmas',
      leaveType: LeaveType.LOP,
      user: applicant,
      status: LeaveStatus.PENDING,
    });

    await service.applyLeave(
      employeeUser,
      { leaveType: LeaveType.LOP, startDate: '2026-12-24', endDate: '2026-12-28', reason: 'Trip' },
      {},
    );

    expect(prisma.leaveRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ totalDays: 3 }) }),
    );
  });

  it('should refuse leave that starts or ends on a weekly off or holiday', async () => {
    prisma.companyHoliday.findMany.mockResolvedValue([{ date: new Date('2026-12-25T00:00:00Z') }]);
    const apply = (startDate: string, endDate: string) =>
      service.applyLeave(
        employeeUser,
        { leaveType: LeaveType.LOP, startDate, endDate, reason: 'x' },
        {},
      );

    // Ends on Sunday 27 Dec (weekly off).
    await expect(apply('2026-12-24', '2026-12-27')).rejects.toThrow(/end date is your weekly off/i);
    // Starts on Christmas.
    await expect(apply('2026-12-25', '2026-12-28')).rejects.toThrow(/start date is a company holiday/i);
    // A single weekly off.
    await expect(apply('2026-12-27', '2026-12-27')).rejects.toThrow(BadRequestException);
    expect(prisma.leaveRequest.create).not.toHaveBeenCalled();
  });

  it('should refuse leave that covers only a company holiday', async () => {
    prisma.companyHoliday.findMany.mockResolvedValue([{ date: new Date('2026-12-25T00:00:00Z') }]);

    await expect(
      service.applyLeave(
        employeeUser,
        { leaveType: LeaveType.LOP, startDate: '2026-12-25', endDate: '2026-12-25', reason: 'x' },
        {},
      ),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.leaveRequest.create).not.toHaveBeenCalled();
  });

  it('should refuse leave for a past date', async () => {
    await expect(
      service.applyLeave(
        employeeUser,
        { leaveType: LeaveType.LOP, startDate: '2026-10-30', endDate: '2026-11-03', reason: 'x' },
        {},
      ),
    ).rejects.toThrow(/past date/i);
    expect(prisma.leaveRequest.create).not.toHaveBeenCalled();
  });

  describe('cancelling', () => {
    const approvedLeave = {
      id: 'req-1',
      userId: 'emp-1',
      leaveType: LeaveType.LOP,
      startDate: new Date('2026-12-01T00:00:00Z'),
      endDate: new Date('2026-12-02T00:00:00Z'),
      totalDays: 2,
      status: LeaveStatus.APPROVED,
    };

    it('should undo an approved leave that has not started', async () => {
      prisma.leaveRequest.findUnique.mockResolvedValue(approvedLeave);
      prisma.leaveRequest.update.mockResolvedValue({
        ...approvedLeave,
        status: LeaveStatus.CANCELLED,
        user: applicant,
      });

      const result = await service.cancelLeave('req-1', employeeUser, {});

      expect(result.status).toBe(LeaveStatus.CANCELLED);
      // The two days go back to the used-leave count...
      expect(prisma.leaveBalance.updateMany).toHaveBeenCalledWith({
        where: { userId: 'emp-1', leaveType: LeaveType.LOP, year: 2026, usedDays: { gte: 2 } },
        data: { usedDays: { decrement: 2 } },
      });
      // ...and the leave marks come off attendance.
      expect(prisma.attendanceMaster.deleteMany).toHaveBeenCalledWith({
        where: {
          userId: 'emp-1',
          attendanceDate: { gte: approvedLeave.startDate, lte: approvedLeave.endDate },
          status: AttendanceStatus.LOP,
        },
      });
      expect(notificationsService.notifyRoles).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ type: 'LEAVE_CANCELLED' }),
      );
    });

    it('should refuse to cancel an approved leave that has already started', async () => {
      vi.setSystemTime(new Date('2026-12-01T06:00:00.000Z'));
      prisma.leaveRequest.findUnique.mockResolvedValue(approvedLeave);

      await expect(service.cancelLeave('req-1', employeeUser, {})).rejects.toThrow(
        /already started/i,
      );
      expect(prisma.leaveRequest.update).not.toHaveBeenCalled();
      expect(prisma.attendanceMaster.deleteMany).not.toHaveBeenCalled();
    });

    it('should cancel a pending request without touching balance or attendance', async () => {
      prisma.leaveRequest.findUnique.mockResolvedValue({
        ...approvedLeave,
        status: LeaveStatus.PENDING,
      });
      prisma.leaveRequest.update.mockResolvedValue({
        ...approvedLeave,
        status: LeaveStatus.CANCELLED,
        user: applicant,
      });

      await service.cancelLeave('req-1', employeeUser, {});

      expect(prisma.leaveBalance.updateMany).not.toHaveBeenCalled();
      expect(prisma.attendanceMaster.deleteMany).not.toHaveBeenCalled();
    });

    it("should refuse to cancel someone else's leave", async () => {
      prisma.leaveRequest.findUnique.mockResolvedValue({ ...approvedLeave, userId: 'emp-2' });

      await expect(service.cancelLeave('req-1', employeeUser, {})).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('holiday marked after leave was approved', () => {
    // Approved leave Thu 24 to Sat 26 Dec 2026, three days, before Christmas was marked.
    const leave = {
      id: 'req-1',
      userId: 'emp-1',
      leaveType: LeaveType.LOP,
      startDate: new Date('2026-12-24T00:00:00Z'),
      endDate: new Date('2026-12-26T00:00:00Z'),
      totalDays: 3,
      status: LeaveStatus.APPROVED,
    };
    const christmas = new Date('2026-12-25T00:00:00Z');

    it('should take the holiday out of the leave: days, balance and attendance', async () => {
      prisma.leaveRequest.findMany.mockResolvedValue([{ id: 'req-1', userId: 'emp-1' }]);
      prisma.leaveRequest.findUnique.mockResolvedValue(leave);
      prisma.companyHoliday.findMany.mockResolvedValue([{ date: christmas }]);

      await service.createHoliday({ date: '2026-12-25', title: 'Christmas' }, 'hr-1');

      expect(prisma.leaveRequest.update).toHaveBeenCalledWith({
        where: { id: 'req-1' },
        data: { totalDays: 2 },
      });
      expect(prisma.leaveBalance.updateMany).toHaveBeenCalledWith({
        where: { userId: 'emp-1', leaveType: LeaveType.LOP, year: 2026, usedDays: { gte: 1 } },
        data: { usedDays: { decrement: 1 } },
      });
      expect(prisma.attendanceMaster.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'emp-1', attendanceDate: christmas, status: AttendanceStatus.LOP },
      });
      expect(notificationsService.notifyUser).toHaveBeenCalledWith(
        'emp-1',
        expect.objectContaining({ title: 'Leave Days Updated' }),
      );
    });

    it('should cancel a one-day leave that falls on the new holiday', async () => {
      const oneDay = { ...leave, startDate: christmas, endDate: christmas, totalDays: 1 };
      prisma.leaveRequest.findMany.mockResolvedValue([{ id: 'req-1', userId: 'emp-1' }]);
      prisma.leaveRequest.findUnique.mockResolvedValue(oneDay);
      prisma.companyHoliday.findMany.mockResolvedValue([{ date: christmas }]);

      await service.createHoliday({ date: '2026-12-25', title: 'Christmas' }, 'hr-1');

      expect(prisma.leaveRequest.update).toHaveBeenCalledWith({
        where: { id: 'req-1' },
        data: { status: LeaveStatus.CANCELLED },
      });
      expect(prisma.leaveBalance.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: { usedDays: { decrement: 1 } } }),
      );
      expect(notificationsService.notifyUser).toHaveBeenCalledWith(
        'emp-1',
        expect.objectContaining({ title: 'Leave Cancelled (Company Holiday)' }),
      );
    });

    it('should leave alone a leave whose day count does not change', async () => {
      prisma.leaveRequest.findMany.mockResolvedValue([{ id: 'req-1', userId: 'emp-1' }]);
      prisma.leaveRequest.findUnique.mockResolvedValue({ ...leave, totalDays: 2 });
      prisma.companyHoliday.findMany.mockResolvedValue([{ date: christmas }]);

      await service.createHoliday({ date: '2026-12-25', title: 'Christmas' }, 'hr-1');

      expect(prisma.leaveRequest.update).not.toHaveBeenCalled();
      expect(prisma.leaveBalance.updateMany).not.toHaveBeenCalled();
    });
  });

  it('should force leaveType to LOP even if another type is submitted', async () => {
    prisma.leaveRequest.findFirst.mockResolvedValue(null);
    prisma.leaveBalance.findMany.mockResolvedValue([
      { leaveType: LeaveType.CASUAL },
      { leaveType: LeaveType.SICK },
      { leaveType: LeaveType.EARNED },
      { leaveType: LeaveType.LOP },
    ]);
    prisma.leaveRequest.create.mockResolvedValue({
      id: 'req-lop-1',
      leaveType: LeaveType.LOP,
      user: applicant,
      status: LeaveStatus.PENDING,
    });

    const created = await service.applyLeave(
      employeeUser,
      {
        leaveType: LeaveType.CASUAL,
        startDate: '2026-12-01',
        endDate: '2026-12-03',
        reason: 'Out of station',
      },
      {},
    );

    expect(created.leaveType).toBe(LeaveType.LOP);
    expect(prisma.leaveRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ leaveType: LeaveType.LOP }),
      }),
    );
  });

  describe('paged leave requests', () => {
    it("pages on the server, keeps a Team Lead's queue to others, and counts everyone in view", async () => {
      prisma.user.findUnique.mockResolvedValue({ teamId: 'team-east' });
      prisma.leaveRequest.findMany.mockResolvedValue([{ id: 'lr-11' }]);
      prisma.leaveRequest.count
        .mockResolvedValueOnce(23) // matching the filter
        .mockResolvedValueOnce(4) // pending in view
        .mockResolvedValueOnce(9); // approved in view
      prisma.leaveRequest.aggregate.mockResolvedValue({ _sum: { totalDays: 6.5 } });

      const res = await service.getVisibleRequests(teamLeadUser, {
        status: LeaveStatus.REJECTED,
        view: 'others',
        page: 2,
        limit: 10,
      });

      const args = prisma.leaveRequest.findMany.mock.calls[0][0];
      expect(args).toMatchObject({ skip: 10, take: 10, where: { status: LeaveStatus.REJECTED } });
      expect(args.where.AND).toEqual([{ userId: { not: 'tl-1' } }]);
      // The number cards ignore the status filter but keep the view.
      const pendingWhere = prisma.leaveRequest.count.mock.calls[1][0].where;
      expect(pendingWhere).toMatchObject({ status: LeaveStatus.PENDING, AND: [{ userId: { not: 'tl-1' } }] });
      expect(res).toMatchObject({
        total: 23,
        page: 2,
        summary: { pending: 4, approved: 9, approvedLopDays: 6.5 },
      });
    });

    it('opens the page that holds a request from a notification link', async () => {
      prisma.leaveRequest.findMany
        .mockResolvedValueOnce(Array.from({ length: 25 }, (_, i) => ({ id: `lr-${i}` })))
        .mockResolvedValueOnce([]);
      prisma.leaveRequest.count.mockResolvedValue(0);
      prisma.leaveRequest.aggregate.mockResolvedValue({ _sum: { totalDays: null } });

      const res = await service.getVisibleRequests(hrUser, { limit: 10, focusId: 'lr-21' });

      expect(res).toMatchObject({ page: 3 });
      expect(prisma.leaveRequest.findMany.mock.calls[1][0]).toMatchObject({ skip: 20, take: 10 });
    });

    it('still returns the plain list when no page is asked for', async () => {
      prisma.leaveRequest.findMany.mockResolvedValue([]);
      const res = await service.getVisibleRequests(employeeUser, { view: 'mine', booked: true });
      expect(Array.isArray(res)).toBe(true);
      expect(prisma.leaveRequest.findMany.mock.calls[0][0].where.status).toEqual({
        in: [LeaveStatus.PENDING, LeaveStatus.APPROVED],
      });
    });
  });
});
