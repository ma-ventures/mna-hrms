import { Global, Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { WhatsAppService } from './whatsapp.service.js';
import { CelebrationsService } from './celebrations.service.js';
import { BiometricPhotosService } from '../../shared/storage/biometric-photos.service.js';
import { S3StorageService } from '../../shared/storage/s3-storage.service.js';

@Global()
@Module({
  imports: [AuditModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, WhatsAppService, CelebrationsService, S3StorageService, BiometricPhotosService],
  exports: [NotificationsService, WhatsAppService],
})
export class NotificationsModule {}
