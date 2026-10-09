import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { REMINDER_OFFSETS_HOURS, type NotificationChannel } from '@aesthetiq/shared';
import { Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';
import type Redis from 'ioredis';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { REDIS } from '../../redis/redis.module';
import { ADMIN_EVENTS_CHANNEL, JOB_REMINDER, JOB_SEND, NOTIFICATIONS_QUEUE } from './notifications.constants';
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
    doctor: `${a.doctor.title} ${a.doctor.displayName}`,
    when: formatWhen(a.startsAt),
    reference: a.reference,
    location: a.mode === 'VIRTUAL' ? 'Virtual consultation — your secure video link will be shared before the call' : e.CLINIC_NAME,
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
    @InjectQueue(NOTIFICATIONS_QUEUE) private readonly queue: Queue,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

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

      try {
        const n = await this.prisma.notification.create({
          data: {
            channel,
            template: input.template,
            recipient,
            payload: input.data,
            patientId: input.patientId,
            appointmentId: input.appointmentId,
            userId: input.userId,
            dedupeKey: input.dedupeKey ? `${input.dedupeKey}:${channel}` : undefined,
          },
        });
        await this.queue.add(
          JOB_SEND,
          { notificationId: n.id },
          {
            jobId: `send-${n.id}`,
            attempts: 6,
            backoff: { type: 'exponential', delay: 30_000 },
            removeOnComplete: 1000,
            removeOnFail: 5000,
          },
        );
        queued++;
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') continue; // already sent
        throw err;
      }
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

  /** Delayed jobs at T-48h, T-24h, T-2h. The start time is part of the job id so reschedules never fire stale reminders. */
  async scheduleReminders(appointment: { id: string; startsAt: Date }) {
    const now = Date.now();
    for (const hours of REMINDER_OFFSETS_HOURS) {
      const fireAt = appointment.startsAt.getTime() - hours * 3_600_000;
      const delay = fireAt - now;
      if (delay <= 60_000) continue;
      await this.queue.add(
        JOB_REMINDER,
        { appointmentId: appointment.id, offsetHours: hours, startsAt: appointment.startsAt.toISOString() },
        {
          jobId: this.reminderJobId(appointment.id, hours, appointment.startsAt),
          delay,
          attempts: 3,
          backoff: { type: 'exponential', delay: 60_000 },
          removeOnComplete: true,
          removeOnFail: 1000,
        },
      );
    }
  }

  async cancelReminders(appointment: { id: string; startsAt: Date }) {
    for (const hours of REMINDER_OFFSETS_HOURS) {
      try {
        await this.queue.remove(this.reminderJobId(appointment.id, hours, appointment.startsAt));
      } catch (err) {
        this.logger.warn(`Could not remove reminder job: ${String(err)}`);
      }
    }
  }

  private reminderJobId(id: string, hours: number, startsAt: Date) {
    return `reminder-${id}-${hours}h-${startsAt.getTime()}`;
  }

  /** Real-time feed for the admin dashboard (SSE fan-out via Redis pub/sub). */
  async publishAdminEvent(event: Omit<AdminEvent, 'at'>) {
    await this.redis.publish(ADMIN_EVENTS_CHANNEL, JSON.stringify({ ...event, at: new Date().toISOString() }));
  }

  async retry(notificationId: string) {
    await this.prisma.notification.update({ where: { id: notificationId }, data: { status: 'QUEUED', error: null } });
    await this.queue.add(JOB_SEND, { notificationId }, { attempts: 3, backoff: { type: 'exponential', delay: 30_000 } });
    return { ok: true };
  }
}
