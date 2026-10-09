import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import {
  AdminEventsController,
  NotificationsController,
  WhatsAppWebhookController,
} from './notifications.controller';
import { NOTIFICATIONS_QUEUE } from './notifications.constants';
import { NotificationsListener } from './notifications.listener';
import { NotificationsService } from './notifications.service';

/** API-process side: producers, event listener, webhooks, SSE. */
@Global()
@Module({
  imports: [BullModule.registerQueue({ name: NOTIFICATIONS_QUEUE })],
  controllers: [NotificationsController, WhatsAppWebhookController, AdminEventsController],
  providers: [NotificationsService, NotificationsListener],
  exports: [NotificationsService],
})
export class NotificationsModule {}
