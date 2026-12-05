import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, Logger, Module, NotFoundException, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  addDaysISO,
  DAY_PERIOD_LABELS,
  doctorName,
  localDateISO,
  REVIEW_MAX_DAYS_AHEAD,
  reviewCancelSchema,
  reviewCreateSchema,
  reviewListQuerySchema,
  reviewReminderProblem,
  reviewReminderSchema,
  reviewUpdateSchema,
  type ReviewCreate,
  type ReviewListQuery,
  type ReviewUpdate,
} from '@aesthetiq/shared';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { Audit, CurrentUser, RequirePermissions } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { InboxService } from '../notifications/inbox';
import { NotificationsService } from '../notifications/notifications.service';
import { reviewDayPhrase } from '../notifications/reminders';

const include = {
  patient: { select: { id: true, patientCode: true, firstName: true, lastName: true, userId: true, email: true, phone: true, whatsappOptIn: true, smsOptIn: true, emailOptIn: true } },
  doctor: { select: { id: true, displayName: true, title: true, userId: true } },
  createdBy: { select: { firstName: true, lastName: true, role: true } },
} satisfies Prisma.PatientReviewInclude;
type ReviewRow = Prisma.PatientReviewGetPayload<{ include: typeof include }>;

const dateISO = (d: Date) => d.toISOString().slice(0, 10); // @db.Date → UTC midnight
const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const tz = () => env().CLINIC_TIMEZONE;

/** What the clinic sees. Patient fields are identification-level only (safe for nurses). */
function staffDTO(r: ReviewRow) {
  return {
    id: r.id,
    patientId: r.patientId,
    patient: { id: r.patient.id, patientCode: r.patient.patientCode, firstName: r.patient.firstName, lastName: r.patient.lastName },
    doctor: r.doctor ? { id: r.doctor.id, name: doctorName(r.doctor) } : null,
    reviewDate: dateISO(r.reviewDate),
    period: r.period,
    purpose: r.purpose,
    status: r.status,
    remindAt: r.remindAt,
    reminderSetByRole: r.reminderSetByRole,
    reminderSentAt: r.reminderSentAt,
    completedAt: r.completedAt,
    cancelledAt: r.cancelledAt,
    cancelReason: r.cancelReason,
    createdAt: r.createdAt,
    createdBy: `${r.createdBy.firstName} ${r.createdBy.lastName}`.trim(),
    createdByRole: r.createdBy.role,
  };
}

/** What the patient sees: their own review, its doctor and their reminder — nothing else. */
function patientDTO(r: ReviewRow) {
  return {
    id: r.id,
    reviewDate: dateISO(r.reviewDate),
    period: r.period,
    purpose: r.purpose,
    status: r.status,
    doctor: r.doctor ? doctorName(r.doctor) : null,
    remindAt: r.remindAt,
    reminderSentAt: r.reminderSentAt,
  };
}

/**
 * Follow-up reviews. Super Admin, Clinic Admin, Doctor and Nurse schedule them (doctors only for
 * themselves or unassigned reviews); the patient sees a review once a doctor is assigned and sets
 * their own reminder. Reviews are never deleted: they are completed or cancelled.
 */
@Injectable()
export class ReviewsService {
  private readonly logger = new Logger(ReviewsService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly inbox: InboxService,
    private readonly notifications: NotificationsService,
  ) {}

  // ── helpers ────────────────────────────────────────────────────────────
  private today() {
    return localDateISO(new Date(), tz());
  }
  private assertDate(iso: string) {
    const today = this.today();
    if (iso < today) throw new BadRequestException('A review date can’t be in the past.');
    if (iso > addDaysISO(today, REVIEW_MAX_DAYS_AHEAD)) throw new BadRequestException('A review can be scheduled up to two years ahead.');
  }
  /** Doctors work on their own reviews (and unassigned ones they pick up); others on any. */
  private assertScope(actor: AuthUser, doctorId: string | null) {
    if (actor.role === 'DOCTOR' && doctorId && doctorId !== actor.doctorId) {
      throw new ForbiddenException('Doctors can only manage their own patients’ reviews');
    }
  }
  private async assertDoctor(doctorId: string) {
    const d = await this.prisma.doctor.findFirst({ where: { id: doctorId, user: { status: 'ACTIVE' } }, select: { id: true } });
    if (!d) throw new BadRequestException('That doctor isn’t available');
  }
  private async get(id: string): Promise<ReviewRow> {
    const r = await this.prisma.patientReview.findUnique({ where: { id }, include });
    if (!r) throw new NotFoundException('Review not found');
    return r;
  }
  private dayText(r: ReviewRow) {
    const day = reviewDayPhrase(dateISO(r.reviewDate));
    return r.period ? `${day} (${DAY_PERIOD_LABELS[r.period].label.toLowerCase()})` : day;
  }

  /** Tell the patient (in-app + their channels) — only when a doctor is assigned, as the patient only sees those. */
  private async tellPatient(r: ReviewRow, kind: 'scheduled' | 'moved' | 'cancelled', key: string) {
    if (!r.doctor) return;
    const day = this.dayText(r);
    const label = r.purpose ?? 'Follow-up review';
    const titles = { scheduled: `Review scheduled ${day}`, moved: `Your review has moved to ${day.replace(/^on /, '')}`, cancelled: 'Your review has been cancelled' };
    const bodies = {
      scheduled: `${label} with ${doctorName(r.doctor)}. You can set a reminder for it.`,
      moved: `${label} with ${doctorName(r.doctor)}. Check your reminder time.`,
      cancelled: `${label} ${day} with ${doctorName(r.doctor)} is no longer needed. The clinic will contact you if a new date is needed.`,
    };
    await this.inbox.notifyUser(r.patient.userId, { type: `review.${kind}`, title: titles[kind], body: bodies[kind], link: '/portal/reviews', dedupeKey: key });
    if (kind === 'cancelled') return;
    await this.notifications
      .dispatch({
        template: 'review_scheduled',
        data: { firstName: r.patient.firstName, when: day, purpose: label, doctor: doctorName(r.doctor), phone: env().CLINIC_PHONE, link: `${env().APP_URL}/portal/reviews` },
        recipients: { email: r.patient.email, phone: r.patient.phone },
        optIns: { whatsapp: r.patient.whatsappOptIn, sms: r.patient.smsOptIn, email: r.patient.emailOptIn },
        patientId: r.patientId,
        dedupeKey: key,
      })
      .catch((err) => this.logger.error(`Could not queue review_scheduled for ${r.id}: ${String(err)}`));
  }

  /** The assigned doctor hears about reviews someone else scheduled for them. */
  private async tellDoctor(r: ReviewRow, actor: AuthUser, title: string, key: string) {
    if (!r.doctor || r.doctor.userId === actor.id) return;
    await this.inbox.notifyUser(r.doctor.userId, {
      type: 'review',
      title,
      body: `${r.patient.firstName} ${r.patient.lastName} (${r.patient.patientCode}) · ${this.dayText(r)}`,
      link: `/doctor/reviews`,
      dedupeKey: key,
    });
  }

  // ── clinic ─────────────────────────────────────────────────────────────
  /** Every active doctor (not only those on the public website) — for assigning a review. */
  async doctors() {
    const rows = await this.prisma.doctor.findMany({ where: { user: { status: 'ACTIVE' } }, select: { id: true, displayName: true, title: true }, orderBy: { displayName: 'asc' } });
    return rows.map((d) => ({ id: d.id, name: doctorName(d) }));
  }

  async list(actor: AuthUser, q: ReviewListQuery) {
    if (actor.role === 'DOCTOR' && q.doctorId && q.doctorId !== actor.doctorId) throw new ForbiddenException('Doctors see their own reviews');
    const where: Prisma.PatientReviewWhereInput = {
      status: q.status,
      patientId: q.patientId,
      doctorId: q.doctorId,
      reviewDate: q.from || q.to ? { gte: q.from ? toDate(q.from) : undefined, lte: q.to ? toDate(q.to) : undefined } : undefined,
      // A doctor's list: their reviews plus unassigned ones — except on a patient's own page.
      ...(actor.role === 'DOCTOR' && !q.patientId && !q.doctorId ? { OR: [{ doctorId: actor.doctorId ?? '__none__' }, { doctorId: null }] } : {}),
    };
    const rows = await this.prisma.patientReview.findMany({ where, include, orderBy: [{ reviewDate: 'asc' }, { createdAt: 'asc' }], take: 500 });
    return rows.map(staffDTO);
  }

  async create(actor: AuthUser, body: ReviewCreate) {
    const doctorId = body.doctorId ?? (actor.role === 'DOCTOR' ? actor.doctorId : undefined) ?? null;
    this.assertScope(actor, doctorId);
    this.assertDate(body.reviewDate);
    if (doctorId) await this.assertDoctor(doctorId);
    const patient = await this.prisma.patient.findFirst({ where: { id: body.patientId, deletedAt: null }, select: { id: true } });
    if (!patient) throw new NotFoundException('Patient not found');
    const created = await this.prisma.patientReview.create({
      data: { patientId: patient.id, doctorId, reviewDate: toDate(body.reviewDate), period: body.period, purpose: body.purpose, createdById: actor.id },
      include,
    });
    await this.tellPatient(created, 'scheduled', `review:${created.id}:scheduled`);
    await this.tellDoctor(created, actor, 'Review scheduled for your patient', `review:${created.id}:assigned:${doctorId}`);
    return staffDTO(created);
  }

  async update(actor: AuthUser, id: string, body: ReviewUpdate) {
    const r = await this.get(id);
    this.assertScope(actor, r.doctorId);
    if (r.status !== 'SCHEDULED') throw new ConflictException('Only scheduled reviews can be changed');
    if (body.doctorId !== undefined) {
      this.assertScope(actor, body.doctorId);
      if (body.doctorId) await this.assertDoctor(body.doctorId);
    }
    const newDate = body.reviewDate ?? dateISO(r.reviewDate);
    const moved = newDate !== dateISO(r.reviewDate);
    if (moved) this.assertDate(newDate);

    // Keep the patient's reminder the same number of days before the review; drop it if that no longer works.
    let reminder: Prisma.PatientReviewUpdateManyMutationInput = {};
    if (moved && r.remindAt) {
      const shifted = new Date(r.remindAt.getTime() + (toDate(newDate).getTime() - r.reviewDate.getTime()));
      reminder = reviewReminderProblem(shifted, newDate, new Date(), tz()) ? { remindAt: null, reminderSentAt: null } : { remindAt: shifted, reminderSentAt: null };
    }
    // Optimistic concurrency: two people editing the same review can't silently overwrite each other.
    const res = await this.prisma.patientReview.updateMany({
      where: { id, status: 'SCHEDULED', updatedAt: r.updatedAt },
      data: {
        ...(body.doctorId !== undefined ? { doctorId: body.doctorId } : {}),
        ...(moved ? { reviewDate: toDate(newDate) } : {}),
        ...(body.period !== undefined ? { period: body.period } : {}),
        ...(body.purpose !== undefined ? { purpose: body.purpose } : {}),
        ...reminder,
      },
    });
    if (!res.count) throw new ConflictException('This review was just updated by someone else — refresh and try again');
    const updated = await this.get(id);
    const newlyAssigned = !!updated.doctorId && updated.doctorId !== r.doctorId;
    const stamp = updated.updatedAt.getTime();
    if (newlyAssigned && !r.doctorId) await this.tellPatient(updated, 'scheduled', `review:${id}:scheduled`);
    else if (moved || newlyAssigned) await this.tellPatient(updated, 'moved', `review:${id}:moved:${stamp}`);
    if (newlyAssigned) await this.tellDoctor(updated, actor, 'Review assigned to you', `review:${id}:assigned:${updated.doctorId}`);
    else if (moved) await this.tellDoctor(updated, actor, 'Review date changed', `review:${id}:moved:${stamp}`);
    return staffDTO(updated);
  }

  async complete(actor: AuthUser, id: string) {
    const r = await this.get(id);
    this.assertScope(actor, r.doctorId);
    const res = await this.prisma.patientReview.updateMany({ where: { id, status: 'SCHEDULED' }, data: { status: 'COMPLETED', completedAt: new Date() } });
    if (!res.count) throw new ConflictException('Only scheduled reviews can be completed');
    return staffDTO(await this.get(id));
  }

  async cancel(actor: AuthUser, id: string, reason?: string) {
    const r = await this.get(id);
    this.assertScope(actor, r.doctorId);
    const res = await this.prisma.patientReview.updateMany({ where: { id, status: 'SCHEDULED' }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason } });
    if (!res.count) throw new ConflictException('Only scheduled reviews can be cancelled');
    const updated = await this.get(id);
    await this.tellPatient(updated, 'cancelled', `review:${id}:cancelled`);
    return staffDTO(updated);
  }

  /** Staff set or clear the reminder on the patient's behalf (e.g. at the front desk). */
  async setReminderAsStaff(actor: AuthUser, id: string, remindAt: string | null) {
    const r = await this.get(id);
    this.assertScope(actor, r.doctorId);
    return staffDTO(await this.applyReminder(r, remindAt, actor));
  }

  // ── patient ────────────────────────────────────────────────────────────
  private visibleToPatient(patientId: string): Prisma.PatientReviewWhereInput {
    return { patientId, doctorId: { not: null } };
  }

  async listMine(patientId: string) {
    const yearAgo = toDate(addDaysISO(this.today(), -365));
    const rows = await this.prisma.patientReview.findMany({
      where: { ...this.visibleToPatient(patientId), OR: [{ status: 'SCHEDULED' }, { status: 'COMPLETED', reviewDate: { gte: yearAgo } }] },
      include,
      orderBy: { reviewDate: 'asc' },
      take: 100,
    });
    return rows.map(patientDTO);
  }

  async nextForPatient(patientId: string) {
    const r = await this.prisma.patientReview.findFirst({
      where: { ...this.visibleToPatient(patientId), status: 'SCHEDULED', reviewDate: { gte: toDate(this.today()) } },
      include,
      orderBy: { reviewDate: 'asc' },
    });
    return r ? patientDTO(r) : null;
  }

  /** The patient's own reminder. Another patient's review id simply isn't found. */
  async setMyReminder(actor: AuthUser, id: string, remindAt: string | null) {
    const r = await this.prisma.patientReview.findFirst({ where: { id, ...this.visibleToPatient(actor.patientId ?? '__none__') }, include });
    if (!r) throw new NotFoundException('Review not found');
    return patientDTO(await this.applyReminder(r, remindAt, actor));
  }

  private async applyReminder(r: ReviewRow, remindAt: string | null, actor: AuthUser) {
    if (r.status !== 'SCHEDULED') throw new ConflictException('Reminders can only be set for upcoming reviews');
    if (remindAt) {
      const problem = reviewReminderProblem(new Date(remindAt), dateISO(r.reviewDate), new Date(), tz());
      if (problem) throw new BadRequestException(problem);
    }
    return this.prisma.patientReview.update({
      where: { id: r.id },
      data: remindAt ? { remindAt: new Date(remindAt), reminderSetByRole: actor.role, reminderSentAt: null } : { remindAt: null, reminderSetByRole: null, reminderSentAt: null },
      include,
    });
  }
}

type Reminder = z.infer<typeof reviewReminderSchema>;

/** Clinic side: Super Admin, Clinic Admin, Doctor (own and unassigned) and Nurse. */
@ApiTags('reviews')
@ApiBearerAuth()
@Controller('reviews')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get('doctors')
  @RequirePermissions('review:read')
  doctors() {
    return this.reviews.doctors();
  }

  @Get()
  @RequirePermissions('review:read')
  list(@Query(new ZodPipe(reviewListQuerySchema)) q: ReviewListQuery, @CurrentUser() user: AuthUser) {
    return this.reviews.list(user, q);
  }

  @Post()
  @RequirePermissions('review:manage')
  @Audit({ action: 'review.create', entityType: 'PatientReview' })
  create(@Body(new ZodPipe(reviewCreateSchema)) body: ReviewCreate, @CurrentUser() user: AuthUser) {
    return this.reviews.create(user, body);
  }

  @Patch(':id')
  @RequirePermissions('review:manage')
  @Audit({ action: 'review.update', entityType: 'PatientReview', idParam: 'id' })
  update(@Param('id') id: string, @Body(new ZodPipe(reviewUpdateSchema)) body: ReviewUpdate, @CurrentUser() user: AuthUser) {
    return this.reviews.update(user, id, body);
  }

  @Post(':id/complete')
  @RequirePermissions('review:manage')
  @Audit({ action: 'review.complete', entityType: 'PatientReview', idParam: 'id' })
  complete(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.reviews.complete(user, id);
  }

  @Post(':id/cancel')
  @RequirePermissions('review:manage')
  @Audit({ action: 'review.cancel', entityType: 'PatientReview', idParam: 'id' })
  cancel(@Param('id') id: string, @Body(new ZodPipe(reviewCancelSchema)) body: z.infer<typeof reviewCancelSchema>, @CurrentUser() user: AuthUser) {
    return this.reviews.cancel(user, id, body.reason);
  }

  @Put(':id/reminder')
  @RequirePermissions('review:manage')
  @Audit({ action: 'review.reminder.set', entityType: 'PatientReview', idParam: 'id' })
  reminder(@Param('id') id: string, @Body(new ZodPipe(reviewReminderSchema)) body: Reminder, @CurrentUser() user: AuthUser) {
    return this.reviews.setReminderAsStaff(user, id, body.remindAt);
  }
}

/** Patient side: their own reviews (doctor assigned) and their reminder. The patient id comes from the session. */
@ApiTags('reviews')
@ApiBearerAuth()
@Controller('me/reviews')
export class MyReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  @RequirePermissions('self:read')
  list(@CurrentUser() user: AuthUser) {
    return this.reviews.listMine(user.patientId ?? '__none__');
  }

  @Put(':id/reminder')
  @RequirePermissions('self:read')
  @Audit({ action: 'portal.review.reminder', entityType: 'PatientReview', idParam: 'id' })
  reminder(@Param('id') id: string, @Body(new ZodPipe(reviewReminderSchema)) body: Reminder, @CurrentUser() user: AuthUser) {
    return this.reviews.setMyReminder(user, id, body.remindAt);
  }
}

@Module({
  controllers: [ReviewsController, MyReviewsController],
  providers: [ReviewsService],
  exports: [ReviewsService],
})
export class ReviewsModule {}
