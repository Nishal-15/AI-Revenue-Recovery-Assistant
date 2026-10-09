import './config/load-env';
import 'reflect-metadata';
import { BullModule } from '@nestjs/bullmq';
import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { env } from './config/env';
import { bullConnection } from './config/redis-connection';
import { JobsService } from './jobs/jobs.service';
import { AuditService } from './modules/audit/audit.service';
import { NOTIFICATIONS_QUEUE } from './modules/notifications/notifications.constants';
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
    ChannelRouter,
    WhatsAppProvider,
    SmsProvider,
    EmailProvider,
    AuditService,
    JobsService,
  ],
})
class WorkerModule {}

async function bootstrap() {
  env();
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
  new Logger('Worker').log('Notification worker and scheduler running');
}

void bootstrap();
