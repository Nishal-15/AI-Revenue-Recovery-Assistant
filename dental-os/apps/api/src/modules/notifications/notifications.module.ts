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
import { NotificationOpsController } from './ops';
import { SecurityMonitor } from './security-monitor';
import { ChannelRouter, EmailProvider, SmsProvider, WhatsAppProvider } from './providers';
import { InboxController, InboxService } from './inbox';
import { DoctorDigestService, ReminderService, ReviewReminderService } from './reminders';

/**
 * API-process side: producers, event listener, webhooks, SSE.
 * With REDIS_URL → messages go through the BullMQ queue (delivered by the worker, with retries).
 * Without   → messages are delivered directly. Reminders and the doctor's daily summary are
 *             durable rows processed by NotificationJobs (worker, or API without Redis).
 */
@Global()
@Module({
  imports: redisEnabled() ? [BullModule.registerQueue({ name: NOTIFICATIONS_QUEUE })] : [],
  controllers: [NotificationsController, WhatsAppWebhookController, AdminEventsController, InboxController, NotificationOpsController],
  providers: [
    NotificationsService,
    NotificationsListener,
    NotificationSender,
    ChannelRouter,
    WhatsAppProvider,
    SmsProvider,
    EmailProvider,
    InboxService,
    ReminderService,
    DoctorDigestService,
    ReviewReminderService,
    SecurityMonitor,
  ],
  exports: [NotificationsService, EmailProvider, SmsProvider, InboxService, ReminderService, DoctorDigestService, ReviewReminderService],
})
export class NotificationsModule {}
