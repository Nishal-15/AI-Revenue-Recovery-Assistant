import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { dayOfWeekISO, DEFAULT_NO_SHOW_MODEL, localDateISO, localMinuteOfDay, retrainIfBetter, type NoShowFeatures, type NoShowModel } from '@aesthetiq/shared';
import type { Prisma } from '@prisma/client';
import { env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../modules/audit/audit.service';
import { NotificationsService } from '../modules/notifications/notifications.service';
import { NO_SHOW_MODEL_SETTING } from '../modules/scheduling/no-show.service';

/**
 * Scheduled jobs — run only in the worker process (one replica holds the
 * BullMQ/cron role) so they never execute twice.
 */
@Injectable()
export class JobsService {
  private readonly logger = new Logger(JobsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Data-retention policy enforcement (see docs/10-compliance.md). */
  @Cron('0 30 2 * * *', { timeZone: 'Asia/Kolkata' })
  async enforceRetention() {
    const e = env();
    const day = 86_400_000;
    const now = Date.now();

    const transcripts = await this.prisma.aiConversation.deleteMany({
      where: { updatedAt: { lt: new Date(now - e.AI_TRANSCRIPT_RETENTION_DAYS * day) } },
    });
    const sessions = await this.prisma.session.deleteMany({ where: { expiresAt: { lt: new Date(now - 30 * day) } } });
    const resets = await this.prisma.passwordReset.deleteMany({ where: { expiresAt: { lt: new Date(now - 7 * day) } } });
    // Message payloads contain names/times; keep the delivery trail, drop the content after ~13 months.
    const redacted = await this.prisma.notification.updateMany({
      where: { createdAt: { lt: new Date(now - 400 * day) }, NOT: { recipient: 'redacted' } },
      data: { payload: {}, recipient: 'redacted' },
    });

    // Clinical records are never auto-deleted: patients past the statutory
    // window are surfaced for an administrator's documented decision.
    const cutoff = new Date(now - e.RECORD_RETENTION_YEARS * 365.25 * day);
    const eligible = await this.prisma.patient.count({
      where: { updatedAt: { lt: cutoff }, appointments: { none: { startsAt: { gte: cutoff } } } },
    });
    if (eligible > 0) {
      await this.notifications.publishAdminEvent({
        type: 'compliance.retention_review',
        title: `${eligible} patient record(s) past the ${e.RECORD_RETENTION_YEARS}-year retention period`,
        link: '/admin/compliance',
      });
    }
    await this.audit.record({
      action: 'compliance.retention.run',
      metadata: { transcripts: transcripts.count, sessions: sessions.count, resets: resets.count, redacted: redacted.count, eligibleForReview: eligible },
    });
    this.logger.log(`Retention: -${transcripts.count} transcripts, -${sessions.count} sessions, ${redacted.count} payloads redacted`);
  }

  @Cron(CronExpression.EVERY_DAY_AT_6AM, { timeZone: 'Asia/Kolkata' })
  async markOverdueInstallments() {
    const today = new Date(`${localDateISO(new Date(), env().CLINIC_TIMEZONE)}T00:00:00Z`);
    const r = await this.prisma.emiInstallment.updateMany({ where: { status: 'DUE', dueDate: { lt: today } }, data: { status: 'OVERDUE' } });
    if (r.count) {
      await this.notifications.publishAdminEvent({ type: 'billing.emi_overdue', title: `${r.count} EMI instalment(s) became overdue`, link: '/admin/billing' });
    }
  }

  /** Re-fit the no-show model weekly on the clinic's own outcomes (needs ≥ 300 resolved visits). */
  @Cron('0 0 3 * * 0', { timeZone: 'Asia/Kolkata' })
  async retrainNoShowModel() {
    const tz = env().CLINIC_TIMEZONE;
    const rows = await this.prisma.appointment.findMany({
      where: { status: { in: ['COMPLETED', 'NO_SHOW'] }, startsAt: { gte: new Date(Date.now() - 730 * 86_400_000) } },
      select: { patientId: true, startsAt: true, createdAt: true, status: true, source: true, reminderConfirmedAt: true },
      orderBy: { startsAt: 'asc' },
    });
    if (rows.length < 300) {
      this.logger.log(`No-show retrain skipped: ${rows.length} samples`);
      return;
    }
    // Rebuild features exactly as they were known at booking time (history before each visit).
    const history = new Map<string, { visits: number; noShows: number }>();
    const samples = rows.map((r) => {
      const h = history.get(r.patientId) ?? { visits: 0, noShows: 0 };
      const features: NoShowFeatures = {
        priorAppointments: h.visits,
        priorNoShows: h.noShows,
        priorLateCancellations: 0,
        leadTimeDays: (r.startsAt.getTime() - r.createdAt.getTime()) / 86_400_000,
        isNewPatient: h.visits - h.noShows === 0,
        hour: Math.floor(localMinuteOfDay(r.startsAt, tz) / 60),
        dayOfWeek: dayOfWeekISO(localDateISO(r.startsAt, tz)),
        confirmedReminder: !!r.reminderConfirmedAt,
        depositPaid: false,
        bookedOnline: ['WEBSITE', 'PATIENT_PORTAL', 'AI_RECEPTIONIST'].includes(r.source),
      };
      history.set(r.patientId, { visits: h.visits + 1, noShows: h.noShows + (r.status === 'NO_SHOW' ? 1 : 0) });
      return { features, noShow: r.status === 'NO_SHOW' };
    });
    const stored = await this.prisma.clinicSetting.findUnique({ where: { key: NO_SHOW_MODEL_SETTING } });
    const current = (stored?.value as unknown as NoShowModel | undefined) ?? DEFAULT_NO_SHOW_MODEL;
    const { model, currentAuc, candidateAuc } = retrainIfBetter(samples, current);
    await this.audit.record({
      action: 'ai.no_show_model.retrain',
      metadata: { samples: samples.length, currentAuc, candidateAuc, adopted: model?.version ?? null },
    });
    if (!model) return; // keep the current model unless the candidate wins on held-out data
    await this.prisma.clinicSetting.upsert({
      where: { key: NO_SHOW_MODEL_SETTING },
      create: { key: NO_SHOW_MODEL_SETTING, value: model as unknown as Prisma.InputJsonValue },
      update: { value: model as unknown as Prisma.InputJsonValue },
    });
  }

  /** Nudge the front desk about requests still pending close to their start time. */
  @Cron(CronExpression.EVERY_30_MINUTES)
  async stalePendingAlert() {
    const soon = new Date(Date.now() + 24 * 3_600_000);
    const count = await this.prisma.appointment.count({ where: { status: 'PENDING', startsAt: { lte: soon, gte: new Date() } } });
    if (count) {
      await this.notifications.publishAdminEvent({
        type: 'appointment.pending_soon',
        title: `${count} request(s) within 24 h still awaiting approval`,
        link: '/admin/appointments?status=PENDING',
      });
    }
  }
}
