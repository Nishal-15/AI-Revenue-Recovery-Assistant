import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { addDaysISO, doctorName, localDateISO, localMinuteOfDay, localToUtc } from '@aesthetiq/shared';
import type { AppointmentReminder, ReminderRecipient } from '@prisma/client';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.module';
import { InboxService } from './inbox';
import { NotificationsService } from './notifications.service';

const tz = () => env().CLINIC_TIMEZONE;
const timeLabel = (d: Date) => new Intl.DateTimeFormat('en-IN', { timeZone: tz(), hour: 'numeric', minute: '2-digit' }).format(d);
const dateLabel = (d: Date) => new Intl.DateTimeFormat('en-IN', { timeZone: tz(), weekday: 'short', day: 'numeric', month: 'short' }).format(d);

/** "today at 10:00 am" / "tomorrow at 10:00 am" / "on Mon, 20 Oct at 10:00 am" — computed in clinic time. */
export function whenPhrase(startsAt: Date, now = new Date()): string {
  const day = localDateISO(startsAt, tz());
  const today = localDateISO(now, tz());
  const word = day === today ? 'today' : day === addDaysISO(today, 1) ? 'tomorrow' : `on ${dateLabel(startsAt)}`;
  return `${word} at ${timeLabel(startsAt)}`;
}

/** "today" / "tomorrow" / "on Mon, 20 Oct" for a clinic-local calendar date (YYYY-MM-DD). */
export function reviewDayPhrase(dateISO: string, now = new Date()): string {
  const today = localDateISO(now, tz());
  if (dateISO === today) return 'today';
  if (dateISO === addDaysISO(today, 1)) return 'tomorrow';
  return `on ${new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${dateISO}T00:00:00Z`))}`;
}

const MAX_ATTEMPTS = 5;

/**
 * Durable appointment reminders (default 16 h before the CONFIRMED start, to patient and doctor).
 *
 * - Rows live in Postgres (appointment_reminders), so they survive restarts and deploys.
 * - idempotencyKey = appointment + recipient + start time → never two reminders for the same visit time.
 * - A reschedule/cancellation marks pending rows CANCELLED; the processor also re-checks the live
 *   appointment before sending, so an obsolete reminder can never go out.
 * - Rows are claimed with FOR UPDATE SKIP LOCKED, so parallel/duplicate workers can't double-send;
 *   outgoing messages additionally carry dedupe keys.
 */
@Injectable()
export class ReminderService {
  private readonly logger = new Logger(ReminderService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly inbox: InboxService,
  ) {}

  /** Create the reminders for a confirmed appointment (no-op for anything else). */
  async schedule(appointmentId: string, now = new Date()) {
    const a = await this.prisma.appointment.findUnique({ where: { id: appointmentId }, select: { id: true, status: true, startsAt: true } });
    if (!a || a.status !== 'CONFIRMED') return [];
    // Anything computed from an older start time is obsolete.
    await this.invalidate(a.id, 'Appointment time changed', a.startsAt);
    const cfg = (await this.settings.get()).reminders;
    const recipients: ReminderRecipient[] = [...(cfg.patient ? ['PATIENT' as const] : []), ...(cfg.doctor ? ['DOCTOR' as const] : [])];
    const ideal = new Date(a.startsAt.getTime() - cfg.hoursBefore * 3_600_000);
    const leadMs = a.startsAt.getTime() - now.getTime();
    const rows = recipients.map((recipient) => {
      const base = { appointmentId: a.id, recipient, appointmentStartsAt: a.startsAt, idempotencyKey: `${a.id}:${recipient}:${a.startsAt.toISOString()}` };
      if (ideal > now) return { ...base, dueAt: ideal, status: 'PENDING' as const };
      if (leadMs >= cfg.lateMinLeadHours * 3_600_000) return { ...base, dueAt: now, status: 'PENDING' as const, note: `Confirmed less than ${cfg.hoursBefore} h ahead — sent right away (late policy)` };
      return { ...base, dueAt: ideal, status: 'SKIPPED' as const, note: `Confirmed less than ${cfg.lateMinLeadHours} h ahead — no reminder (the confirmation was sent)`, processedAt: now };
    });
    await this.prisma.appointmentReminder.createMany({ data: rows, skipDuplicates: true });
    return this.prisma.appointmentReminder.findMany({ where: { appointmentId: a.id, appointmentStartsAt: a.startsAt } });
  }

  /** Cancel pending reminders (all, or those computed from a start time other than `keepStartsAt`). */
  invalidate(appointmentId: string, reason: string, keepStartsAt?: Date) {
    return this.prisma.appointmentReminder.updateMany({
      where: { appointmentId, status: 'PENDING', ...(keepStartsAt ? { appointmentStartsAt: { not: keepStartsAt } } : {}) },
      data: { status: 'CANCELLED', note: reason, processedAt: new Date() },
    });
  }

  /** Claim and send everything due. Safe to run concurrently and repeatedly. */
  async processDue(limit = 50, now = new Date()) {
    // Crash recovery: rows stuck in PROCESSING (worker died mid-send) go back to the queue.
    await this.prisma.$executeRaw`UPDATE appointment_reminders SET status = 'PENDING', "updatedAt" = now() WHERE status = 'PROCESSING' AND "updatedAt" < ${new Date(now.getTime() - 10 * 60_000)}`;
    const claimed = await this.prisma.$queryRaw<AppointmentReminder[]>`
      UPDATE appointment_reminders SET status = 'PROCESSING', attempts = attempts + 1, "updatedAt" = now()
      WHERE id IN (
        SELECT id FROM appointment_reminders
        WHERE status = 'PENDING' AND "dueAt" <= ${now}
        ORDER BY "dueAt" ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING *`;
    let sent = 0;
    for (const r of claimed) {
      try {
        const outcome = await this.deliver(r, now);
        await this.prisma.appointmentReminder.update({ where: { id: r.id }, data: { status: outcome.status, note: outcome.note, processedAt: new Date() } });
        if (outcome.status === 'SENT') sent++;
      } catch (err) {
        const retry = r.attempts < MAX_ATTEMPTS;
        await this.prisma.appointmentReminder.update({
          where: { id: r.id },
          data: retry
            ? { status: 'PENDING', dueAt: new Date(Date.now() + 2 ** r.attempts * 60_000), note: `Retrying: ${String(err).slice(0, 200)}` }
            : { status: 'FAILED', note: String(err).slice(0, 300), processedAt: new Date() },
        });
        this.logger.warn(`Reminder ${r.id} failed (attempt ${r.attempts}): ${String(err)}`);
      }
    }
    return { claimed: claimed.length, sent };
  }

  private async deliver(r: AppointmentReminder, now: Date): Promise<{ status: 'SENT' | 'SKIPPED' | 'CANCELLED'; note?: string }> {
    const a = await this.prisma.appointment.findUnique({
      where: { id: r.appointmentId },
      include: { patient: true, service: true, doctor: { include: { user: { select: { id: true, email: true, phone: true, firstName: true } } } } },
    });
    if (!a || a.status !== 'CONFIRMED') return { status: 'CANCELLED', note: 'Appointment is no longer confirmed' };
    if (a.startsAt.getTime() !== r.appointmentStartsAt.getTime()) return { status: 'CANCELLED', note: 'Appointment was moved' };
    if (a.startsAt <= now) return { status: 'SKIPPED', note: 'Appointment already started' };

    const when = whenPhrase(a.startsAt, now);
    const key = `reminder:${r.idempotencyKey}`;
    if (r.recipient === 'PATIENT') {
      await this.inbox.notifyUser(a.patient.userId, {
        type: 'appointment.reminder',
        title: `Reminder: your appointment is ${when}`,
        body: `${a.service.name} with ${doctorName(a.doctor)} at ${env().CLINIC_NAME}.`,
        link: '/portal/appointments',
        dedupeKey: key,
      });
      await this.notifications.dispatch({
        template: 'appointment_reminder',
        data: { firstName: a.patient.firstName, service: a.service.name, doctor: doctorName(a.doctor), when, relative: when, phone: env().CLINIC_PHONE, location: `${env().CLINIC_NAME}, ${env().CLINIC_ADDRESS}`, link: `${env().APP_URL}/portal/appointments` },
        recipients: { email: a.patient.email, phone: a.patient.phone },
        optIns: { whatsapp: a.patient.whatsappOptIn, sms: a.patient.smsOptIn, email: a.patient.emailOptIn },
        patientId: a.patientId,
        appointmentId: a.id,
        dedupeKey: key,
      });
    } else {
      const u = a.doctor.user;
      await this.inbox.notifyUser(u?.id, {
        type: 'appointment.reminder',
        title: `Upcoming: ${a.patient.firstName} ${a.patient.lastName} ${when}`,
        body: `${a.patient.patientCode} · ${a.service.name}`,
        link: `/doctor/patients/${a.patientId}`,
        dedupeKey: key,
      });
      if (u) {
        await this.notifications.dispatch({
          template: 'doctor_reminder',
          data: { doctor: doctorName(a.doctor), patient: `${a.patient.firstName} ${a.patient.lastName}`, patientCode: a.patient.patientCode, when, service: a.service.name, link: `${env().APP_URL}/doctor` },
          recipients: { email: u.email, phone: u.phone },
          appointmentId: a.id,
          userId: u.id,
          dedupeKey: key,
        });
      }
    }
    return { status: 'SENT' };
  }
}

/**
 * The doctor's daily summary at the configured clinic-local time. One per doctor per date
 * (a unique row is claimed BEFORE sending, so duplicates are impossible even with two workers).
 */
@Injectable()
export class DoctorDigestService {
  private readonly logger = new Logger(DoctorDigestService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly inbox: InboxService,
  ) {}

  async run(now = new Date(), force = false) {
    const cfg = (await this.settings.get()).doctorDailySchedule;
    if (!cfg.enabled) return { sent: 0, reason: 'disabled' };
    const [h, m] = cfg.time.split(':').map(Number);
    if (!force && localMinuteOfDay(now, tz()) < h! * 60 + m!) return { sent: 0, reason: 'before configured time' };
    const date = localDateISO(now, tz());
    const doctors = await this.prisma.doctor.findMany({ where: { user: { status: 'ACTIVE' } }, include: { user: { select: { id: true, email: true, phone: true } } } });
    let sent = 0;
    for (const d of doctors) {
      const from = localToUtc(date, 0, tz());
      const to = localToUtc(addDaysISO(date, 1), 0, tz());
      const appts = await this.prisma.appointment.findMany({
        where: { doctorId: d.id, startsAt: { gte: from, lt: to }, status: { in: ['CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'PENDING'] } },
        include: { patient: { select: { firstName: true, lastName: true, patientCode: true } }, service: { select: { name: true } } },
        orderBy: { startsAt: 'asc' },
      });
      // Claim today's summary for this doctor (ON CONFLICT DO NOTHING) before sending anything.
      const claim = await this.prisma.doctorDailyDigest.createMany({ data: [{ doctorId: d.id, date: new Date(`${date}T00:00:00Z`), appointmentCount: appts.length }], skipDuplicates: true });
      if (!claim.count) continue; // already sent today
      if (appts.length === 0 && !cfg.sendWhenEmpty) continue;
      const lines = appts.map((a) => `${timeLabel(a.startsAt)} · ${a.patient.firstName} ${a.patient.lastName} (${a.patient.patientCode}) · ${a.service.name} · ${a.status === 'PENDING' ? 'awaiting confirmation' : a.status.toLowerCase().replace('_', ' ')}`);
      const title = appts.length ? `Today: ${appts.length} patient${appts.length === 1 ? '' : 's'} on your schedule` : 'No appointments scheduled today';
      const key = `digest:${d.id}:${date}`;
      await this.inbox.notifyUser(d.userId, { type: 'schedule.daily', title, body: lines.slice(0, 20).join('\n') || undefined, link: '/doctor', dedupeKey: key });
      if (d.user) {
        await this.notifications.dispatch({
          template: 'doctor_daily_schedule',
          data: { doctor: doctorName(d), date: dateLabel(from), count: String(appts.length), summary: lines.join('; ').slice(0, 900) || 'No appointments', lines: lines.join('\n') || 'No appointments scheduled.', link: `${env().APP_URL}/doctor` },
          recipients: { email: d.user.email, phone: d.user.phone },
          userId: d.user.id,
          dedupeKey: key,
        });
      }
      sent++;
    }
    return { sent, date };
  }
}

/**
 * Review reminders chosen by the patient (or set by staff for them). A row is claimed by setting
 * reminderSentAt only while it is still null for that exact remindAt — so two workers, a repeated
 * run or a reminder changed mid-flight can never produce a duplicate. In-app first, then the
 * patient's channels (each with the same dedupe key).
 */
@Injectable()
export class ReviewReminderService {
  private readonly logger = new Logger(ReviewReminderService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly inbox: InboxService,
  ) {}

  async processDue(limit = 50, now = new Date()) {
    const due = await this.prisma.patientReview.findMany({
      where: { status: 'SCHEDULED', reminderSentAt: null, remindAt: { lte: now }, doctorId: { not: null } },
      include: { patient: true, doctor: { select: { displayName: true, title: true } } },
      orderBy: { remindAt: 'asc' },
      take: limit,
    });
    let sent = 0;
    for (const r of due) {
      const claim = await this.prisma.patientReview.updateMany({ where: { id: r.id, reminderSentAt: null, remindAt: r.remindAt, status: 'SCHEDULED' }, data: { reminderSentAt: now } });
      if (!claim.count || !r.doctor || !r.remindAt) continue;
      const date = r.reviewDate.toISOString().slice(0, 10);
      if (date < localDateISO(now, tz())) continue; // the review day has passed — nothing useful to say
      const day = reviewDayPhrase(date, now);
      const purpose = r.purpose ?? 'Follow-up review';
      const key = `review-reminder:${r.id}:${r.remindAt.getTime()}`;
      try {
        await this.inbox.notifyUser(r.patient.userId, {
          type: 'review.reminder',
          title: `Reminder: your review is ${day}`,
          body: `${purpose} with ${doctorName(r.doctor)}. Please contact the clinic if you need to change it.`,
          link: '/portal/reviews',
          dedupeKey: key,
        });
        await this.notifications.dispatch({
          template: 'review_reminder',
          data: { firstName: r.patient.firstName, when: day, purpose, doctor: doctorName(r.doctor), phone: env().CLINIC_PHONE, link: `${env().APP_URL}/portal/reviews` },
          recipients: { email: r.patient.email, phone: r.patient.phone },
          optIns: { whatsapp: r.patient.whatsappOptIn, sms: r.patient.smsOptIn, email: r.patient.emailOptIn },
          patientId: r.patientId,
          dedupeKey: key,
        });
        sent++;
      } catch (err) {
        this.logger.warn(`Review reminder ${r.id} failed: ${String(err)}`);
      }
    }
    return { due: due.length, sent };
  }
}

/** Schedules the jobs above. Registered where cron runs: the worker (with Redis) or the API (without). */
@Injectable()
export class NotificationJobs {
  private readonly logger = new Logger(NotificationJobs.name);
  private running = false;
  constructor(
    private readonly reminders: ReminderService,
    private readonly digests: DoctorDigestService,
    private readonly reviewReminders: ReviewReminderService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async tick() {
    if (this.running || !env().NOTIFICATION_JOBS_ENABLED) return;
    this.running = true;
    try {
      await this.reminders.processDue();
      await this.reviewReminders.processDue();
      await this.digests.run();
    } catch (err) {
      this.logger.error(`Notification jobs failed: ${String(err)}`);
    } finally {
      this.running = false;
    }
  }
}
