import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { doctorName, type NotificationChannel } from '@aesthetiq/shared';
import { NotificationSender } from './notification-sender';
import { Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';
import type Redis from 'ioredis';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { REDIS } from '../../redis/redis.module';
import { ADMIN_EVENTS_CHANNEL, JOB_SEND, NOTIFICATIONS_QUEUE } from './notifications.constants';
import { CHANNEL_MATRIX, TEMPLATES, type TemplateData, type TemplateKey } from './templates';

export interface DispatchInput {
  template: TemplateKey;
  data: TemplateData;
  recipients: { email?: string | null; phone?: string | null };
  optIns?: { whatsapp?: boolean; sms?: boolean; email?: boolean };
  channels?: NotificationChannel[];
  patientId?: string;
  appointmentId?: string;
  userId?: string;
  /** idempotency prefix — the channel is appended */
  dedupeKey?: string;
}

export interface AdminEvent {
  type: string;
  title: string;
  body?: string;
  link?: string;
  at: string;
}

const appointmentInclude = {
  patient: true,
  doctor: true,
  service: true,
} satisfies Prisma.AppointmentInclude;
export type AppointmentWithRelations = Prisma.AppointmentGetPayload<{ include: typeof appointmentInclude }>;

export function formatWhen(date: Date): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: env().CLINIC_TIMEZONE,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function appointmentTemplateData(a: AppointmentWithRelations, extra: TemplateData = {}): TemplateData {
  const e = env();
  return {
    appointmentId: a.id,
    firstName: a.patient.firstName,
    service: a.service.name,
    doctor: `${doctorName(a.doctor)}`,
    when: formatWhen(a.startsAt),
    reference: a.reference,
    location: a.mode === 'VIRTUAL' ? 'Virtual consultation — your secure video link will be shared before the call' : `${e.CLINIC_NAME}, ${e.CLINIC_ADDRESS}`,
    link: `${e.APP_URL}/portal/appointments`,
    ...extra,
  };
}

/**
 * Producer side of the notification system. Each message becomes a
 * Notification row (status trail + idempotency) and a BullMQ job; delivery
 * runs in the worker process with retries and exponential back-off.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly sender: NotificationSender,
    /** Absent when REDIS_URL is not configured → messages are delivered directly, once. */
    @Optional() @InjectQueue(NOTIFICATIONS_QUEUE) private readonly queue?: Queue,
  ) {}

  get queueEnabled(): boolean {
    return !!this.queue;
  }

  private enqueueOrSend(notificationId: string) {
    if (this.queue) {
      return this.queue.add(
        JOB_SEND,
        { notificationId },
        { jobId: `send-${notificationId}`, attempts: 6, backoff: { type: 'exponential', delay: 30_000 }, removeOnComplete: 1000, removeOnFail: 5000 },
      );
    }
    // Direct mode: deliver in the background; the outcome is recorded on the Notification row.
    void this.sender.deliver(notificationId, true).catch((err) => this.logger.warn(`Notification ${notificationId} failed: ${String(err)}`));
  }

  async dispatch(input: DispatchInput): Promise<number> {
    const def = TEMPLATES[input.template];
    const wanted = input.channels ?? CHANNEL_MATRIX[input.template];
    let queued = 0;

    for (const channel of wanted) {
      let recipient: string | null | undefined;
      if (channel === 'EMAIL' && def.email && input.optIns?.email !== false) recipient = input.recipients.email;
      if (channel === 'SMS' && def.sms && input.optIns?.sms !== false) recipient = input.recipients.phone;
      if (channel === 'WHATSAPP' && def.whatsapp && input.optIns?.whatsapp !== false) recipient = input.recipients.phone;
      if (!recipient) continue;

      const data = {
        channel,
        template: input.template,
        recipient,
        payload: input.data,
        patientId: input.patientId,
        appointmentId: input.appointmentId,
        userId: input.userId,
        dedupeKey: input.dedupeKey ? `${input.dedupeKey}:${channel}` : undefined,
      };
      let id: string;
      if (data.dedupeKey) {
        // Idempotent insert (ON CONFLICT DO NOTHING): a repeat of the same event creates nothing.
        const res = await this.prisma.notification.createMany({ data: [data], skipDuplicates: true });
        if (!res.count) continue; // already sent
        id = (await this.prisma.notification.findUniqueOrThrow({ where: { dedupeKey: data.dedupeKey }, select: { id: true } })).id;
      } else {
        id = (await this.prisma.notification.create({ data, select: { id: true } })).id;
      }
      await this.enqueueOrSend(id);
      queued++;
    }
    return queued;
  }

  async loadAppointment(id: string): Promise<AppointmentWithRelations | null> {
    return this.prisma.appointment.findUnique({ where: { id }, include: appointmentInclude });
  }

  async notifyAppointment(template: TemplateKey, appointmentId: string, extra: TemplateData = {}, dedupeKey?: string) {
    const a = await this.loadAppointment(appointmentId);
    if (!a) return;
    await this.dispatch({
      template,
      data: appointmentTemplateData(a, extra),
      recipients: { email: a.patient.email, phone: a.patient.phone },
      optIns: { whatsapp: a.patient.whatsappOptIn, sms: a.patient.smsOptIn, email: a.patient.emailOptIn },
      patientId: a.patientId,
      appointmentId: a.id,
      dedupeKey,
    });
  }

  /** Real-time feed for the admin dashboard (SSE fan-out via Redis pub/sub). */
  async publishAdminEvent(event: Omit<AdminEvent, 'at'>) {
    await this.redis.publish(ADMIN_EVENTS_CHANNEL, JSON.stringify({ ...event, at: new Date().toISOString() }));
  }

  async retry(notificationId: string) {
    await this.prisma.notification.update({ where: { id: notificationId }, data: { status: 'QUEUED', error: null } });
    await this.enqueueOrSend(notificationId);
    return { ok: true };
  }
}
