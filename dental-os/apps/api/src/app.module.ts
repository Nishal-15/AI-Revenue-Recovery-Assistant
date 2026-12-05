import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import type Redis from 'ioredis';
import { AppThrottlerGuard, JwtAuthGuard, PermissionsGuard } from './common/guards';
import { PatientAccessModule, PatientScopeGuard } from './common/patient-access';
import { redisEnabled } from './config/env';
import { bullConnection } from './config/redis-connection';
import { JobsService } from './jobs/jobs.service';
import { NotificationJobs } from './modules/notifications/reminders';
import { SettingsModule } from './modules/settings/settings.module';
import { AiModule } from './modules/ai/ai.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AppointmentsModule } from './modules/appointments/appointments.module';
import { AuditInterceptor } from './modules/audit/audit.interceptor';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { BillingModule } from './modules/billing/billing.module';
import { CatalogModule } from './modules/catalog/catalog.controller';
import { CmsModule } from './modules/cms/cms.module';
import { DocumentsModule } from './modules/documents/pdf.service';
import { FilesModule } from './modules/files/files.module';
import { HealthModule } from './modules/health/health.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PatientsModule } from './modules/patients/patients.module';
import { PortalModule } from './modules/portal/portal.module';
import { RecoveryModule } from './modules/recovery/recovery.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { VisitRequestsModule } from './modules/visit-requests/visit-requests.module';
import { SchedulingModule } from './modules/scheduling/scheduling.module';
import { TreatmentModule } from './modules/treatment/treatment.module';
import { UsersModule } from './modules/users/users.controller';
import { PrismaModule } from './prisma/prisma.service';
import { REDIS, RedisModule } from './redis/redis.module';

@Module({
  imports: [
    // infrastructure
    PrismaModule,
    RedisModule,
    EventEmitterModule.forRoot({ wildcard: false, maxListeners: 30 }),
    // Queue + shared rate-limit store only when Redis is configured. Without it (local
    // development) the throttler keeps counters in memory and scheduled jobs run in-process.
    ...(redisEnabled() ? [BullModule.forRoot({ connection: bullConnection(), prefix: 'aq' })] : [ScheduleModule.forRoot()]),
    ThrottlerModule.forRootAsync({
      inject: [REDIS],
      useFactory: (redis: Redis) => ({
        // Global defaults per user (or per IP when signed out): 120 requests a minute and 3,000 an hour.
        // Sensitive routes (sign-in, codes, booking, search, uploads, downloads, AI) set tighter @Throttle limits.
        throttlers: [
          { name: 'default', ttl: 60_000, limit: 120 },
          { name: 'burst', ttl: 3_600_000, limit: 3_000 },
        ],
        storage: redisEnabled() ? new ThrottlerStorageRedisService(redis) : undefined,
      }),
    }),
    // cross-cutting
    AuditModule,
    PatientAccessModule,
    NotificationsModule,
    DocumentsModule,
    FilesModule,
    AuthModule,
    // domain
    PatientsModule,
    CatalogModule,
    UsersModule,
    SchedulingModule,
    AppointmentsModule,
    TreatmentModule,
    BillingModule,
    AnalyticsModule,
    AiModule,
    PortalModule,
    VisitRequestsModule,
    ReviewsModule,
    SettingsModule,
    RecoveryModule,
    CmsModule,
    HealthModule,
  ],
  providers: [
    // Order matters: authenticate → rate-limit (per verified user, else per IP) → authorise.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    // object level: patients reach only their own records, doctors only patients assigned to them
    { provide: APP_GUARD, useClass: PatientScopeGuard },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
    // Without a separate worker (no Redis), retention / EMI / model jobs run in the API process.
    // Scheduled jobs run here only without Redis; with Redis they run in the worker process.
    ...(redisEnabled() ? [] : [JobsService, NotificationJobs]),
  ],
})
export class AppModule {}
