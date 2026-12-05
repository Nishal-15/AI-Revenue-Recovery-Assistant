import './config/load-env';
import './instrument';
import 'reflect-metadata';
import { BullModule } from '@nestjs/bullmq';
import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { env } from './config/env';
import { bullConnection } from './config/redis-connection';
import { JobsService } from './jobs/jobs.service';
import { InboxService } from './modules/notifications/inbox';
import { DoctorDigestService, NotificationJobs, ReminderService, ReviewReminderService } from './modules/notifications/reminders';
import { SettingsService } from './modules/settings/settings.module';
import { AuditService } from './modules/audit/audit.service';
import { NOTIFICATIONS_QUEUE } from './modules/notifications/notifications.constants';
import { NotificationSender } from './modules/notifications/notification-sender';
import { NotificationsProcessor } from './modules/notifications/notifications.processor';
import { NotificationsService } from './modules/notifications/notifications.service';
import { ChannelRouter, EmailProvider, SmsProvider, WhatsAppProvider } from './modules/notifications/providers';
import { PrismaModule } from './prisma/prisma.service';
import { RedisModule } from './redis/redis.module';

/**
 * Worker process: delivers WhatsApp/SMS/email, fires reminders and runs
 * scheduled jobs. Scaled independently of the API; no HTTP surface.
 */
@Module({
  imports: [
    PrismaModule,
    RedisModule,
    BullModule.forRoot({ connection: bullConnection(), prefix: 'aq' }),
    BullModule.registerQueue({ name: NOTIFICATIONS_QUEUE }),
    ScheduleModule.forRoot(),
  ],
  providers: [
    NotificationsService,
    NotificationsProcessor,
    NotificationSender,
    ChannelRouter,
    WhatsAppProvider,
    SmsProvider,
    EmailProvider,
    AuditService,
    JobsService,
    SettingsService,
    InboxService,
    ReminderService,
    DoctorDigestService,
    ReviewReminderService,
    // Durable reminders (16 h), patients' review reminders and the doctor's daily summary, every minute.
    NotificationJobs,
  ],
})
class WorkerModule {}

async function bootstrap() {
  if (!env().REDIS_URL) {
    new Logger('Worker').error('REDIS_URL is not set. The worker needs Redis; without it the API process sends notifications and runs scheduled jobs itself.');
    process.exit(1);
  }
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
  new Logger('Worker').log('Notification worker and scheduler running');
}

void bootstrap();
