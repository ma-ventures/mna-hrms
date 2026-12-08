import { Global, Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { PushService } from './push.service.js';
import { WhatsAppService } from './whatsapp.service.js';

@Global()
@Module({
  imports: [AuditModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, WhatsAppService, PushService],
  exports: [NotificationsService, WhatsAppService, PushService],
})
export class NotificationsModule {}
