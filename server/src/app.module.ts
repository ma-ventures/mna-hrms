import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { createObserveModule } from '@nestjs/observe';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { TextTooLongFilter } from './core/filters/text-too-long.filter.js';
import { JwtAuthGuard } from './core/guards/jwt-auth.guard.js';
import { PermissionsGuard } from './core/guards/permissions.guard.js';
import { RolesGuard } from './core/guards/roles.guard.js';
import {
  DEFAULT_RATE_LIMIT,
  RATE_LIMIT_MESSAGE,
  trackByUserOrIp,
} from './core/throttle/rate-limit.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { EmployeesModule } from './modules/employees/employees.module.js';
import { AttendanceModule } from './modules/attendance/attendance.module.js';
import { LeaveModule } from './modules/leave/leave.module.js';
import { RecruitmentModule } from './modules/recruitment/recruitment.module.js';
import { OnboardingModule } from './modules/onboarding/onboarding.module.js';
import { OffboardingModule } from './modules/offboarding/offboarding.module.js';
import { PerformanceModule } from './modules/performance/performance.module.js';
import { PayrollModule } from './modules/payroll/payroll.module.js';
import { AssetsModule } from './modules/assets/assets.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { RolesModule } from './modules/roles/roles.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { MailModule } from './shared/mail/mail.module.js';
import { LettersModule } from './modules/letters/letters.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

/**
 * Scheduled jobs (the @Cron methods) run only when ENABLE_SCHEDULED_JOBS=true.
 *
 * Why: every running copy of the server (each developer's laptop, staging,
 * production) shares the same database. With crons always on, each copy ran
 * every job: the 09:45 scan wrote ABSENT rows several times (and older copies
 * wrote them on week-offs), and reminder/rejection emails could go out more
 * than once. Turn this on for exactly one server: production.
 * The manual "run now" endpoints keep working either way.
 */
export const SCHEDULED_JOBS_ENABLED = process.env.ENABLE_SCHEDULED_JOBS === 'true';

@Module({
  imports: [
    // Without ScheduleModule the @Cron decorators are inert, so this one switch covers every job.
    ...(SCHEDULED_JOBS_ENABLED ? [ScheduleModule.forRoot()] : []),
    ThrottlerModule.forRoot({
      throttlers: [DEFAULT_RATE_LIMIT],
      getTracker: trackByUserOrIp,
      errorMessage: RATE_LIMIT_MESSAGE,
    }),
    PrismaModule,
    AuthModule,
    AuditModule,
    DashboardModule,
    EmployeesModule,
    AttendanceModule,
    LeaveModule,
    RecruitmentModule,
    LettersModule,
    OnboardingModule,
    OffboardingModule,
    PerformanceModule,
    PayrollModule,
    AssetsModule,
    NotificationsModule,
    RolesModule,
    SettingsModule,
    MailModule,
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? '',
      appSecret: process.env.OBSERVE_APP_SECRET ?? '',
      serviceId: 'server',
    }),
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_FILTER,
      useClass: TextTooLongFilter,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    // After JwtAuthGuard, so signed-in callers are counted per user, not per IP.
    // Registered as its own provider so tests can override it.
    ThrottlerGuard,
    {
      provide: APP_GUARD,
      useExisting: ThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PermissionsGuard,
    },
  ],
})
export class AppModule {}
