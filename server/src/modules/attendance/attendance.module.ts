import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AttendanceController } from './attendance.controller.js';
import { AttendanceService } from './attendance.service.js';
import { AttendanceAgentController } from './agent/attendance-agent.controller.js';
import { AttendanceAgentGateway } from './agent/attendance-agent.gateway.js';
import { AttendanceAgentService } from './agent/attendance-agent.service.js';

@Module({
  imports: [AuditModule],
  controllers: [AttendanceController, AttendanceAgentController],
  providers: [AttendanceService, AttendanceAgentService, AttendanceAgentGateway],
  exports: [AttendanceService],
})
export class AttendanceModule {}
