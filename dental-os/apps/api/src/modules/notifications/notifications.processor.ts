import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import { JOB_SEND, NOTIFICATIONS_QUEUE } from './notifications.constants';
import { NotificationSender } from './notification-sender';
import { NotificationsService } from './notifications.service';
import { ProviderError } from './providers';

interface SendJob {
  notificationId: string;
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
}
