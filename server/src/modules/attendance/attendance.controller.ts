import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RATE_LIMITS } from '../../core/throttle/rate-limit.js';
import type { Request } from 'express';
import { CurrentUser } from '../../core/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../core/decorators/permissions.decorator.js';
import { Public } from '../../core/decorators/public.decorator.js';
import { DeviceKeyGuard } from '../../core/guards/device-key.guard.js';
import { AppRole, Roles } from '../../core/decorators/roles.decorator.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import { AttendanceService } from './attendance.service.js';
import { PunchNotifierService } from './punch-notifier.service.js';
import { HardwarePunchDto } from './dto/hardware-punch.dto.js';
import { QueryAttendanceDto } from './dto/query-attendance.dto.js';
import { RegularizationDecisionDto } from './dto/regularization-decision.dto.js';
import { RegularizeAttendanceDto } from './dto/regularize-attendance.dto.js';
import { HrEditAttendanceDto } from './dto/hr-edit-attendance.dto.js';
import { HrFullDayDto } from './dto/hr-full-day.dto.js';
import { SitePunchDto } from './dto/site-punch.dto.js';

@ApiTags('Attendance & Site Visits')
@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly attendanceService: AttendanceService,
    private readonly punchFeed: PunchNotifierService,
  ) {}

  @Public()
  @UseGuards(DeviceKeyGuard)
  @Throttle(RATE_LIMITS.devicePunch)
  @Post('hardware-punch')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Office facial scan terminal webhook (Tier 1 append-only)' })
  recordHardwarePunch(@Body() dto: HardwarePunchDto, @Req() req: Request) {
    return this.attendanceService.recordHardwarePunch(dto, this.extractMeta(req));
  }

  @Public()
  @UseGuards(DeviceKeyGuard)
  @Throttle(RATE_LIMITS.devicePunch)
  @Post('cptams-sync')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sync calculated daily attendance records from CPTAMS Pro SQL Server' })
  syncCptamsRecords(
    @Body()
    body: {
      records: Array<{
        empCode: string;
        employeeName?: string;
        email?: string;
        date: string;
        inTime?: string | null;
        outTime?: string | null;
        hours?: number;
        minutes?: number;
        status?: string;
        lateMinutes?: number;
      }>;
    },
    @Req() req: Request,
  ) {
    const apiKey = (req.headers['x-api-key'] as string | undefined) ?? '';
    return this.attendanceService.syncCptamsRecords(body?.records ?? [], apiKey);
  }

  @ApiBearerAuth('JWT-auth')
  @Post('site-punch')
  @ApiOperation({ summary: 'CRM mobile app GPS site-visit punch (validates <= 300m geofence)' })
  recordSiteVisitPunch(
    @Body() dto: SitePunchDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.attendanceService.recordSiteVisitPunch(user, dto);
  }

  @ApiBearerAuth('JWT-auth')
  @Get('raw-logs')
  @ApiOperation({ summary: 'List immutable Tier 1 attendance raw logs scoped by role' })
  getRawLogs(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryAttendanceDto,
  ) {
    return this.attendanceService.getRawLogs(user, query);
  }

  @ApiBearerAuth('JWT-auth')
  @Get('master')
  @ApiOperation({ summary: 'List reconciled daily AttendanceMaster records scoped by role' })
  getMasterRecords(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryAttendanceDto,
  ) {
    return this.attendanceService.getMasterRecords(user, query);
  }

  @ApiBearerAuth('JWT-auth')
  @Get('punch-feed')
  @ApiOperation({
    summary:
      'Live punches for the "X punched in" pop-ups: those after `after` that the caller may see (HR and Super Admin all, a team lead their team, others their own). Without `after` it returns only the current position.',
  })
  @ApiQuery({ name: 'after', required: false, type: Number })
  getPunchFeed(@CurrentUser() user: AuthenticatedUser, @Query('after') after?: string) {
    const n = after === undefined || after === '' ? undefined : Number(after);
    return this.punchFeed.feed({ id: user.id, role: user.role }, n);
  }

  @ApiBearerAuth('JWT-auth')
  @Get('daily-summary')
  @ApiOperation({
    summary:
      'One row per day in the range (startDate..endDate): how many people were in, late, absent or on leave, and hours logged. Same scope as master; for the dashboard year heatmap.',
  })
  getDailySummary(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryAttendanceDto,
  ) {
    return this.attendanceService.getDailySummary(user, query);
  }

  @ApiBearerAuth('JWT-auth')
  @Get('missing')
  @ApiOperation({
    summary:
      'People with no attendance record for a day (startDate, default today), worked out live: on leave, WFH, week off, not in yet, or absent. Read-only; same scope as master.',
  })
  getMissingForDay(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryAttendanceDto,
  ) {
    return this.attendanceService.getMissingForDay(user, query);
  }

  @ApiBearerAuth('JWT-auth')
  @Get('site-visits')
  @ApiOperation({ summary: 'List field sales GPS site visits scoped by role' })
  getSiteVisits(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryAttendanceDto,
  ) {
    return this.attendanceService.getSiteVisits(user, query);
  }

  @ApiBearerAuth('JWT-auth')
  @Get('regularizations')
  @ApiOperation({ summary: 'List attendance regularization requests scoped by role' })
  getRegularizations(@CurrentUser() user: AuthenticatedUser, @Query() query: QueryAttendanceDto) {
    return this.attendanceService.getRegularizations(user, query.mine);
  }

  @ApiBearerAuth('JWT-auth')
  @Post('regularize')
  @ApiOperation({ summary: 'Submit a monthly attendance regularization request' })
  requestRegularization(
    @Body() dto: RegularizeAttendanceDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.attendanceService.requestRegularization(user, dto, this.extractMeta(req));
  }

  @ApiBearerAuth('JWT-auth')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN)
  @Post('hr-edit')
  @ApiOperation({ summary: "HR corrects an employee's in/out time for a day (recorded as an approved regularization)" })
  hrEditAttendance(
    @Body() dto: HrEditAttendanceDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.attendanceService.hrEditAttendance(user, dto, this.extractMeta(req));
  }

  @ApiBearerAuth('JWT-auth')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN)
  @Get('hr-full-day')
  @ApiOperation({ summary: 'People who came in on a day but are short of a full day' })
  getShortDays(@CurrentUser() user: AuthenticatedUser, @Query('date') date?: string) {
    return this.attendanceService.getShortDays(user, date);
  }

  @ApiBearerAuth('JWT-auth')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN)
  @Post('hr-full-day')
  @ApiOperation({ summary: 'HR counts a day as a full day for several people (e.g. the office closed early)' })
  hrMarkFullDay(@Body() dto: HrFullDayDto, @CurrentUser() user: AuthenticatedUser, @Req() req: Request) {
    return this.attendanceService.hrMarkFullDay(user, dto, this.extractMeta(req));
  }

  @ApiBearerAuth('JWT-auth')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR, AppRole.TEAM_LEADER)
  @Patch('regularize/:id/decision')
  @ApiOperation({ summary: 'Approve or reject an attendance regularization request' })
  decideRegularization(
    @Param('id') id: string,
    @Body() dto: RegularizationDecisionDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.attendanceService.decideRegularization(id, user, dto, this.extractMeta(req));
  }

  @ApiBearerAuth('JWT-auth')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN)
  @RequirePermissions('attendance:latecomer_control')
  @Post('reconcile')
  @ApiQuery({ name: 'date', required: false, example: '2026-11-25' })
  @ApiOperation({ summary: 'Manually trigger daily attendance reconciliation (HR Admin / SuperAdmin)' })
  reconcile(
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
    @Query('date') date?: string,
  ) {
    return this.attendanceService.reconcileAllForDate(date, {
      actorUserId: actor.id,
      meta: this.extractMeta(req),
    });
  }

  @ApiBearerAuth('JWT-auth')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN)
  @RequirePermissions('attendance:latecomer_control')
  @Post('latecomer-scan')
  @ApiOperation({ summary: 'Manually run the latecomer scan now: flags people past their own start time + grace with no punch (HR Admin / SuperAdmin)' })
  runLatecomerScan(@CurrentUser() actor: AuthenticatedUser, @Req() req: Request) {
    return this.attendanceService.runLatecomerScan({
      actorUserId: actor.id,
      meta: this.extractMeta(req),
    });
  }

  @ApiBearerAuth('JWT-auth')
  @Get('late-policy')
  @ApiOperation({ summary: "When the signed-in user's first punch counts as late (from .env), plus both groups" })
  getLatePolicy(@CurrentUser() user: AuthenticatedUser) {
    return this.attendanceService.getLatePolicy(user.id);
  }

  private extractMeta(req: Request): RequestMeta {
    return {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    };
  }
}
