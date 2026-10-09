import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import { JOB_REMINDER, JOB_SEND, NOTIFICATIONS_QUEUE } from './notifications.constants';
import { NotificationSender } from './notification-sender';
import { NotificationsService } from './notifications.service';
import { ProviderError } from './providers';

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
    private readonly sender: NotificationSender,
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
    const finalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    try {
      return await this.sender.deliver(job.data.notificationId, finalAttempt);
    } catch (err) {
      if (err instanceof ProviderError && !err.retryable) throw new UnrecoverableError(String(err));
      throw err;
    }
  }

  private async reminder(job: Job<ReminderJob>) {
    const { appointmentId, offsetHours, startsAt } = job.data;
    const sent = await this.notifications.sendReminder(appointmentId, offsetHours, startsAt);
    if (sent) this.logger.log(`Reminder T-${offsetHours}h queued for ${appointmentId}`);
    return sent ? 'queued' : 'stale';
  }
}
