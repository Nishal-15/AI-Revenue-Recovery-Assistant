import { Injectable } from '@nestjs/common';
import type { NotificationChannel } from '@aesthetiq/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { ChannelRouter, ProviderError, type SendResult } from './providers';
import type { TemplateData, TemplateKey } from './templates';

/**
 * Delivers one stored Notification row through its channel provider and records
 * the honest outcome: SENT (provider accepted it, with its message id), SKIPPED
 * (provider not configured / dry run — nothing was sent), or FAILED.
 * Delivery receipts (DELIVERED/READ) only ever come from provider webhooks.
 *
 * Used by the BullMQ worker (with retries) and, when Redis is not configured,
 * directly by the API process (single attempt).
 */
@Injectable()
export class NotificationSender {
  constructor(
    private readonly prisma: PrismaService,
    private readonly router: ChannelRouter,
  ) {}

  async deliver(notificationId: string, isFinalAttempt: boolean): Promise<SendResult | 'noop'> {
    const n = await this.prisma.notification.findUnique({ where: { id: notificationId } });
    if (!n || ['SENT', 'DELIVERED', 'READ', 'SKIPPED'].includes(n.status)) return 'noop';
    try {
      const result = await this.router.send(n.channel as NotificationChannel, n.recipient, n.template as TemplateKey, n.payload as TemplateData);
      await this.prisma.notification.update({
        where: { id: n.id },
        data: {
          status: result.skipped ? 'SKIPPED' : 'SENT',
          provider: result.provider,
          providerMessageId: result.messageId,
          attempts: { increment: 1 },
          sentAt: result.skipped ? null : new Date(),
          error: result.skipped ? 'Provider not configured — message not sent' : null,
        },
      });
      return result;
    } catch (err) {
      const retryable = !(err instanceof ProviderError) || err.retryable;
      await this.prisma.notification.update({
        where: { id: n.id },
        data: { status: isFinalAttempt || !retryable ? 'FAILED' : 'QUEUED', error: String(err).slice(0, 500), attempts: { increment: 1 } },
      });
      throw err;
    }
  }
}
