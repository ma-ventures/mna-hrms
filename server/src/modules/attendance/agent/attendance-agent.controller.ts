import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../../core/decorators/current-user.decorator.js';
import { AppRole, Roles } from '../../../core/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../../auth/types/jwt-payload.type.js';
import { BiometricSyncDto } from '../dto/biometric-sync.dto.js';
import { AttendanceAgentService } from './attendance-agent.service.js';

const HR_ROLES = [AppRole.SUPER_ADMIN, AppRole.HR_ADMIN, AppRole.HR_COORDINATOR];

@ApiTags('Attendance & Site Visits')
@ApiBearerAuth('JWT-auth')
@Controller('attendance/biometric')
export class AttendanceAgentController {
  constructor(private readonly agentService: AttendanceAgentService) {}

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
}
