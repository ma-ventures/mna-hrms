import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { MailModule } from '../../shared/mail/mail.module.js';
import { BiometricPhotosService } from '../../shared/storage/biometric-photos.service.js';
import { S3StorageService } from '../../shared/storage/s3-storage.service.js';
import { EmployeesController } from './employees.controller.js';
import { EmployeesService } from './employees.service.js';

@Module({
  imports: [AuditModule, MailModule],
  controllers: [EmployeesController],
  providers: [EmployeesService, S3StorageService, BiometricPhotosService],
  exports: [EmployeesService],
})
export class EmployeesModule {}
