import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../../core/decorators/current-user.decorator.js';
import { AppRole, Roles } from '../../../core/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../../auth/types/jwt-payload.type.js';
import type { Request } from 'express';
import { AttendanceService } from '../attendance.service.js';
import { BiometricSyncDto } from '../dto/biometric-sync.dto.js';
import { MapBiometricDto } from '../dto/map-biometric.dto.js';
import { AttendanceAgentService } from './attendance-agent.service.js';

const HR_ROLES = [AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR];

@ApiTags('Attendance & Site Visits')
@ApiBearerAuth('JWT-auth')
@Controller('attendance/biometric')
export class AttendanceAgentController {
  constructor(
    private readonly agentService: AttendanceAgentService,
    private readonly attendanceService: AttendanceService,
  ) {}

  @Roles(...HR_ROLES)
  @Get('status')
  @ApiOperation({ summary: 'Windows node (biometric sync agent) connection and last sync' })
  status() {
    return this.agentService.getStatus();
  }

  @Roles(...HR_ROLES)
  @Throttle({ default: { ttl: 60_000, limit: 6 } })
  @Post('sync')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Pull new punches from the biometric device now (via the Windows node)' })
  async syncNow(@CurrentUser() user: AuthenticatedUser, @Body() dto: BiometricSyncDto) {
    const summary = await this.agentService.requestSync(user.email ?? user.id, dto?.force === true);
    return { summary, status: this.agentService.getStatus() };
  }

  @Roles(...HR_ROLES)
  @Get('unmapped')
  @ApiOperation({ summary: 'Device numbers that punched but match no HRMS employee (punches are held)' })
  unmapped() {
    return this.attendanceService.listUnmappedBiometric();
  }

  @Roles(AppRole.SUPER_ADMIN, AppRole.HR_ADMIN)
  @Post('unmapped/:enroll/map')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Link a device number to an employee: their HRMS ID becomes the device's (475 -> MNA0475)",
  })
  mapToEmployee(
    @Param('enroll') enroll: string,
    @Body() dto: MapBiometricDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.attendanceService.mapBiometricToEmployee(enroll, dto.userId, user, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }
}
