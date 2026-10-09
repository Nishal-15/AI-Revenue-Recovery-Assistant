import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { redisEnabled } from '../../config/env';
import { NotificationSender } from './notification-sender';
import {
  AdminEventsController,
  NotificationsController,
  WhatsAppWebhookController,
} from './notifications.controller';
import { NOTIFICATIONS_QUEUE } from './notifications.constants';
import { NotificationsListener } from './notifications.listener';
import { NotificationsService } from './notifications.service';
import { ChannelRouter, EmailProvider, SmsProvider, WhatsAppProvider } from './providers';
import { ReminderSweeper } from './reminder-sweeper';

/**
 * API-process side: producers, event listener, webhooks, SSE.
 * With REDIS_URL → messages go through the BullMQ queue (delivered by the worker, with retries).
 * Without   → messages are delivered directly and reminders come from ReminderSweeper.
 */
@Global()
@Module({
  imports: redisEnabled() ? [BullModule.registerQueue({ name: NOTIFICATIONS_QUEUE })] : [],
  controllers: [NotificationsController, WhatsAppWebhookController, AdminEventsController],
  providers: [
    NotificationsService,
    NotificationsListener,
    NotificationSender,
    ChannelRouter,
    WhatsAppProvider,
    SmsProvider,
    EmailProvider,
    ...(redisEnabled() ? [] : [ReminderSweeper]),
  ],
  exports: [NotificationsService, EmailProvider, SmsProvider],
})
export class NotificationsModule {}
