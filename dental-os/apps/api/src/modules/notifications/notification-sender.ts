import { Injectable } from '@nestjs/common';
import type { NotificationChannel } from '@aesthetiq/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { InboxService } from './inbox';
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
    private readonly inbox: InboxService,
  ) {}

  async deliver(notificationId: string, isFinalAttempt: boolean): Promise<SendResult | 'noop'> {
    // Claim: only QUEUED / RETRY_SCHEDULED rows are sent, and only by one worker at a time.
    const claimed = await this.prisma.notification.updateMany({ where: { id: notificationId, status: { in: ['QUEUED', 'RETRY_SCHEDULED'] } }, data: { status: 'SENDING' } });
    if (!claimed.count) return 'noop';
    const n = await this.prisma.notification.findUniqueOrThrow({ where: { id: notificationId } });
    const attempt = await this.prisma.notificationAttempt.create({ data: { notificationId: n.id, attempt: n.attempts + 1, outcome: 'SENDING' } });
    try {
      const result = await this.router.send(n.channel as NotificationChannel, n.recipient, n.template as TemplateKey, n.payload as TemplateData);
      await this.prisma.notificationAttempt.update({
        where: { id: attempt.id },
        data: { outcome: result.skipped ? 'SKIPPED' : 'SENT', provider: result.provider, providerMessageId: result.messageId, finishedAt: new Date(), error: result.skipped ? 'Provider not configured' : null },
      });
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
      const final = isFinalAttempt || !retryable;
      await this.prisma.notificationAttempt.update({ where: { id: attempt.id }, data: { outcome: final ? 'FAILED' : 'RETRY_SCHEDULED', error: String(err).slice(0, 500), finishedAt: new Date() } });
      await this.prisma.notification.update({
        where: { id: n.id },
        data: { status: final ? 'FAILED' : 'RETRY_SCHEDULED', error: String(err).slice(0, 500), attempts: { increment: 1 } },
      });
      if (final) {
        // Integration failure → Super Admin alert (no message content, just which channel/template failed).
        await this.inbox.notifyRoles(['SUPER_ADMIN'], {
          type: 'integration.failure',
          title: `${n.channel === 'WHATSAPP' ? 'WhatsApp' : n.channel === 'SMS' ? 'SMS' : 'Email'} message failed`,
          body: `${n.template.replace(/_/g, ' ')} could not be delivered. See Communications.`,
          link: '/admin/communications',
          dedupeKey: `notification-failed:${n.id}`,
        });
      }
      throw err;
    }
  }
}
