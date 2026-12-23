import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentUser } from '../../../core/decorators/current-user.decorator.js';
import { Public } from '../../../core/decorators/public.decorator.js';
import { AppRole, Roles } from '../../../core/decorators/roles.decorator.js';
import { RATE_LIMITS } from '../../../core/throttle/rate-limit.js';
import type { AuthenticatedUser } from '../../auth/types/jwt-payload.type.js';
import { AttendanceSettingsDto } from '../dto/attendance-settings.dto.js';
import { QueryAttendanceDto } from '../dto/query-attendance.dto.js';
import { CrmAttendanceService } from './crm-attendance.service.js';
import { CrmWebhookGuard } from './crm-webhook.guard.js';

const HR_ROLES = [AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR];

@ApiTags('Attendance & Site Visits')
@Controller('attendance')
export class CrmAttendanceController {
  constructor(private readonly crmAttendance: CrmAttendanceService) {}

  @Public()
  @UseGuards(CrmWebhookGuard)
  @Throttle(RATE_LIMITS.devicePunch)
  @Post('crm-webhook')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'CRM pushes punch sessions, breaks and flag counts (signed: X-Api-Key, X-Crm-Timestamp, X-Crm-Signature). Up to 200 events per call.',
  })
  // A plain object, so the global ValidationPipe leaves it alone; each event is checked in the service.
  receiveCrmEvents(@Body() body: Record<string, unknown>) {
    return this.crmAttendance.ingest(body);
  }

  @ApiBearerAuth('JWT-auth')
  @Get('live')
  @ApiOperation({ summary: 'Live attendance: everyone in scope with where they are now (or how a past day went), CRM app and machine' })
  live(@CurrentUser() user: AuthenticatedUser, @Query() query: QueryAttendanceDto) {
    return this.crmAttendance.live(user, { date: query.startDate, team: query.team });
  }

  @ApiBearerAuth('JWT-auth')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN)
  @Get('live-map')
  @ApiOperation({ summary: 'Last known position of everyone on the CRM app, read live from the CRM (30 s cache)' })
  liveMap(@CurrentUser() user: AuthenticatedUser) {
    return this.crmAttendance.liveMap(user);
  }

  @ApiBearerAuth('JWT-auth')
  @Get('live/:userId/day')
  @ApiOperation({ summary: "One person's day: sessions, breaks, flags, and the CRM's locations and photos (read live)" })
  dayDetail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('userId') userId: string,
    @Query() query: QueryAttendanceDto,
  ) {
    return this.crmAttendance.dayDetail(user, userId, query.startDate);
  }

  @ApiBearerAuth('JWT-auth')
  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN)
  @Patch('live/:userId/settings')
  @ApiOperation({ summary: "Set a person's office and attendance source (Auto / Machine / CRM app)" })
  updateSettings(
    @CurrentUser() user: AuthenticatedUser,
    @Param('userId') userId: string,
    @Body() dto: AttendanceSettingsDto,
    @Req() req: Request,
  ) {
    return this.crmAttendance.updateSettings(user, userId, dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @ApiBearerAuth('JWT-auth')
  @Roles(...HR_ROLES)
  @Get('crm/unmapped')
  @ApiOperation({ summary: 'CRM employee codes that match nobody in HRMS, with their waiting events' })
  unmapped() {
    return this.crmAttendance.listUnmapped();
  }
}
