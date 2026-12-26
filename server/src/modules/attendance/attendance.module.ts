import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { BiometricPhotosService } from '../../shared/storage/biometric-photos.service.js';
import { S3StorageService } from '../../shared/storage/s3-storage.service.js';
import { AttendanceController } from './attendance.controller.js';
import { AttendanceService } from './attendance.service.js';
import { PunchNotifierService } from './punch-notifier.service.js';
import { AttendanceAgentController } from './agent/attendance-agent.controller.js';
import { AttendanceAgentGateway } from './agent/attendance-agent.gateway.js';
import { AttendanceAgentService } from './agent/attendance-agent.service.js';
import { CrmAttendanceController } from './crm/crm-attendance.controller.js';
import { CrmAttendanceService } from './crm/crm-attendance.service.js';
import { CrmClientService } from './crm/crm-client.service.js';
import { CrmWebhookGuard } from './crm/crm-webhook.guard.js';

@Module({
  imports: [AuditModule],
  controllers: [AttendanceController, AttendanceAgentController, CrmAttendanceController],
  providers: [
    AttendanceService,
    PunchNotifierService,
    AttendanceAgentService,
    AttendanceAgentGateway,
    CrmAttendanceService,
    CrmClientService,
    CrmWebhookGuard,
    S3StorageService,
    BiometricPhotosService,
  ],
  exports: [AttendanceService],
})
export class AttendanceModule {}
