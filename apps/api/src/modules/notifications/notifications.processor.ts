import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { NotificationChannel } from '@aesthetiq/shared';
import { Job, UnrecoverableError } from 'bullmq';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { JOB_REMINDER, JOB_SEND, NOTIFICATIONS_QUEUE } from './notifications.constants';
import { appointmentTemplateData, NotificationsService } from './notifications.service';
import { ChannelRouter, ProviderError } from './providers';
import type { TemplateData, TemplateKey } from './templates';

interface SendJob {
  notificationId: string;
}
interface ReminderJob {
  appointmentId: string;
  offsetHours: number;
  startsAt: string;
}

/** Runs only in the worker process (src/worker.ts). */
@Processor(NOTIFICATIONS_QUEUE, { concurrency: 10, limiter: { max: 50, duration: 1000 } })
export class NotificationsProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationsProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly router: ChannelRouter,
    private readonly notifications: NotificationsService,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case JOB_SEND:
        return this.send(job as Job<SendJob>);
      case JOB_REMINDER:
        return this.reminder(job as Job<ReminderJob>);
      default:
        throw new UnrecoverableError(`Unknown job ${job.name}`);
    }
  }

  private async send(job: Job<SendJob>) {
    const n = await this.prisma.notification.findUnique({ where: { id: job.data.notificationId } });
    if (!n || ['SENT', 'DELIVERED', 'READ', 'SKIPPED'].includes(n.status)) return 'noop';
    try {
      const result = await this.router.send(
        n.channel as NotificationChannel,
        n.recipient,
        n.template as TemplateKey,
        n.payload as TemplateData,
      );
      await this.prisma.notification.update({
        where: { id: n.id },
        data: {
          status: result.skipped ? 'SKIPPED' : 'SENT',
          provider: result.provider,
          providerMessageId: result.messageId,
          attempts: { increment: 1 },
          sentAt: new Date(),
          error: null,
        },
      });
      return result;
    } catch (err) {
      const retryable = !(err instanceof ProviderError) || err.retryable;
      const final = !retryable || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      await this.prisma.notification.update({
        where: { id: n.id },
        data: { status: final ? 'FAILED' : 'QUEUED', error: String(err).slice(0, 500), attempts: { increment: 1 } },
      });
      if (!retryable) throw new UnrecoverableError(String(err));
      throw err;
    }
  }

  private async reminder(job: Job<ReminderJob>) {
    const { appointmentId, offsetHours, startsAt } = job.data;
    const a = await this.notifications.loadAppointment(appointmentId);
    // Stale if cancelled, not yet approved, or moved since the job was scheduled.
    if (!a || a.status !== 'CONFIRMED' || a.startsAt.toISOString() !== startsAt) return 'stale';

    const relative = offsetHours >= 48 ? 'in 2 days' : offsetHours >= 24 ? 'tomorrow' : 'in 2 hours';
    const channels: NotificationChannel[] = offsetHours >= 48 ? ['WHATSAPP', 'SMS', 'EMAIL'] : ['WHATSAPP', 'SMS'];
    await this.notifications.dispatch({
      template: 'appointment_reminder',
      data: appointmentTemplateData(a, { relative, phone: env().CLINIC_PHONE }),
      recipients: { email: a.patient.email, phone: a.patient.phone },
      optIns: { whatsapp: a.patient.whatsappOptIn, sms: a.patient.smsOptIn, email: a.patient.emailOptIn },
      channels,
      patientId: a.patientId,
      appointmentId: a.id,
      dedupeKey: `reminder:${a.id}:${offsetHours}h:${a.startsAt.getTime()}`,
    });
    this.logger.log(`Reminder T-${offsetHours}h queued for ${a.reference}`);
    return 'queued';
  }
}
