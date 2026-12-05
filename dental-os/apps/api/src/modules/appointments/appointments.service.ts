import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  appointmentListQuerySchema,
  can,
  canTransition,
  generateBookingReference,
  addDaysISO,
  localDateISO,
  localToUtc,
  rescheduleAppointmentSchema,
  type AppointmentStatus,
  type BookingRequest,
} from '@aesthetiq/shared';
import { Prisma, type AppointmentSource } from '@prisma/client';
import type { z } from 'zod';
import { assertPatientAccess } from '../../common/access';
import type { AuthUser } from '../../common/auth-user';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { LockService } from '../../redis/redis.module';
import { Events } from '../notifications/notifications.constants';
import { PatientsService } from '../patients/patients.service';
import { AvailabilityService } from '../scheduling/availability.service';
import { CalendarService } from '../scheduling/calendar.service';
import { NoShowService } from '../scheduling/no-show.service';

type ListQuery = z.infer<typeof appointmentListQuerySchema>;
type RescheduleInput = z.infer<typeof rescheduleAppointmentSchema>;

const LATE_CANCEL_HOURS = 24;
const PATIENT_CHANGE_CUTOFF_HOURS = 4;

const detailInclude = {
  patient: { select: { id: true, patientCode: true, firstName: true, lastName: true, phone: true, email: true } },
  doctor: { select: { id: true, displayName: true, title: true, colorHex: true } },
  service: { select: { id: true, name: true, durationMinutes: true, category: true } },
  waitingEntry: true,
} satisfies Prisma.AppointmentInclude;

@Injectable()
export class AppointmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly calendars: CalendarService,
    private readonly patients: PatientsService,
    private readonly noShow: NoShowService,
    private readonly locks: LockService,
    private readonly events: EventEmitter2,
  ) {}

  /**
   * Steps 1–7 of the booking flow. Runs the authoritative availability check
   * inside a per-doctor/day Redis lock, inserts the appointment (Postgres
   * exclusion constraint as the final guard), scores no-show risk and emits
   * `appointment.requested` so the admin is alerted and the patient notified.
   */
  /**
   * @param opts.confirmed  create the appointment as CONFIRMED even for a patient actor —
   *   used when the patient picks one of the times the clinic itself offered.
   * @param opts.source  server-side channel label (e.g. PHONE for the voice agent acting as a verified
   *   patient); never taken from a request body.
   */
  async book(input: BookingRequest & { patientId?: string }, actor: AuthUser | undefined, opts: { confirmed?: boolean; source?: AppointmentSource } = {}) {
    const isStaff = !!actor && actor.role !== 'PATIENT';
    const { service } = await this.availability.bookableDoctors(input.serviceId, input.doctorId, isStaff);
    const start = new Date(input.start);
    const end = new Date(start.getTime() + service.durationMinutes * 60_000);
    const date = localDateISO(start, env().CLINIC_TIMEZONE);

    const source: AppointmentSource = opts.source ?? (isStaff
      ? input.source === 'WEBSITE' ? 'RECEPTION' : input.source
      : actor?.role === 'PATIENT' ? 'PATIENT_PORTAL' : input.source);

    const appointment = await this.locks.withLock(`book:${input.doctorId}:${date}`, 8_000, async () => {
      await this.availability.assertBookable({
        doctorId: input.doctorId,
        start,
        durationMinutes: service.durationMinutes,
        bufferMinutes: service.bufferMinutes,
        staff: isStaff,
        holdToken: input.holdToken,
      });

      return this.prisma.$transaction(async (tx) => {
        let patientId: string;
        let createdPatient = false;
        if (actor?.role === 'PATIENT') {
          patientId = actor.patientId!;
        } else if (isStaff && input.patientId) {
          patientId = input.patientId;
        } else if (input.patient) {
          const r = await this.patients.findOrCreate(tx, input.patient);
          patientId = r.patient.id;
          createdPatient = r.created;
          await tx.patient.update({ where: { id: patientId }, data: { whatsappOptIn: input.whatsappOptIn } });
        } else {
          throw new BadRequestException('Patient details are required');
        }

        // Marketing attribution: every website booking from a new patient is a converted lead.
        if (createdPatient && input.patient) {
          const campaign = input.utm?.campaign
            ? await tx.campaign.findUnique({ where: { utmCampaign: input.utm.campaign } })
            : null;
          const lead = await tx.lead.create({
            data: {
              name: `${input.patient.firstName} ${input.patient.lastName}`,
              phone: input.patient.phone,
              email: input.patient.email,
              source: source === 'AI_RECEPTIONIST' ? 'ai-receptionist' : input.utm?.source ?? 'website',
              utmSource: input.utm?.source,
              utmMedium: input.utm?.medium,
              utmCampaign: input.utm?.campaign,
              campaignId: campaign?.id,
              interest: service.name,
              status: 'BOOKED',
            },
          });
          await tx.patient.update({ where: { id: patientId }, data: { leadId: lead.id } });
        }

        const autoConfirm = !!opts.confirmed || (isStaff && can(actor!.role, 'appointment:approve'));
        const created = await tx.appointment.create({
          data: {
            reference: generateBookingReference(),
            patientId,
            doctorId: input.doctorId,
            serviceId: service.id,
            startsAt: start,
            endsAt: end,
            bufferMinutes: service.bufferMinutes,
            status: autoConfirm ? 'CONFIRMED' : 'PENDING',
            approvedAt: autoConfirm ? new Date() : null,
            approvedById: autoConfirm && isStaff ? actor!.id : null,
            source,
            mode: input.mode,
            patientNotes: input.notes,
            createdById: actor?.id,
            history: {
              create: { toStatus: autoConfirm ? 'CONFIRMED' : 'PENDING', actorId: actor?.id, note: `Booked via ${source}` },
            },
          },
        });
        return created;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    });

    await this.calendars.releaseHold(input.doctorId, input.holdToken);

    // No-show risk is advisory; never block a booking on it.
    try {
      const risk = await this.noShow.predict({
        patientId: appointment.patientId,
        startsAt: appointment.startsAt,
        bookedOnline: !isStaff,
        excludeAppointmentId: appointment.id,
      });
      await this.prisma.appointment.update({
        where: { id: appointment.id },
        data: { noShowRisk: risk.probability, noShowDrivers: risk.drivers },
      });
    } catch {
      /* logged by Prisma */
    }

    this.events.emit(appointment.status === 'CONFIRMED' ? Events.AppointmentConfirmed : Events.AppointmentRequested, {
      appointmentId: appointment.id,
      actorId: actor?.id,
    });
    return this.prisma.appointment.findUniqueOrThrow({ where: { id: appointment.id }, include: detailInclude });
  }

  private async transition(
    id: string,
    to: AppointmentStatus,
    actor: AuthUser,
    data: Prisma.AppointmentUpdateInput = {},
    note?: string,
    metadata?: Prisma.InputJsonValue,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.appointment.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('Appointment not found');
      if (!canTransition(current.status, to)) {
        throw new ConflictException({ code: 'INVALID_TRANSITION', message: `Cannot move a ${current.status.toLowerCase()} appointment to ${to.toLowerCase()}` });
      }
      // Optimistic concurrency: only update if the status hasn't changed under us.
      const updated = await tx.appointment.updateMany({ where: { id, status: current.status }, data: { ...(data as Prisma.AppointmentUpdateManyMutationInput), status: to } });
      if (updated.count === 0) throw new ConflictException('This appointment was just updated by someone else');
      await tx.appointmentEvent.create({
        data: { appointmentId: id, fromStatus: current.status, toStatus: to, actorId: actor.id, note, metadata },
      });
      return tx.appointment.findUniqueOrThrow({ where: { id }, include: detailInclude });
    });
  }

  /** Doctors may act only on their own diary; front desk and admins on any. */
  assertOwnDiary(actor: AuthUser, doctorId: string) {
    if (actor.role === 'DOCTOR' && actor.doctorId !== doctorId) {
      throw new ForbiddenException('Doctors can only confirm or decline visits in their own diary');
    }
  }

  async approve(id: string, actor: AuthUser, note?: string) {
    const videoBase = env().VIDEO_ROOM_BASE_URL;
    const appt = await this.prisma.appointment.findUniqueOrThrow({ where: { id } });
    this.assertOwnDiary(actor, appt.doctorId);
    const result = await this.transition(
      id,
      'CONFIRMED',
      actor,
      {
        approvedAt: new Date(),
        approvedById: actor.id,
        videoRoomUrl: appt.mode === 'VIRTUAL' && videoBase ? `${videoBase.replace(/\/$/, '')}/${appt.reference.toLowerCase()}` : undefined,
      },
      note,
    );
    this.events.emit(Events.AppointmentConfirmed, { appointmentId: id, actorId: actor.id });
    return result;
  }

  async reject(id: string, actor: AuthUser, reason: string) {
    const appt = await this.prisma.appointment.findUniqueOrThrow({ where: { id }, select: { doctorId: true } });
    this.assertOwnDiary(actor, appt.doctorId);
    const result = await this.transition(id, 'REJECTED', actor, { rejectionReason: reason }, reason);
    this.events.emit(Events.AppointmentRejected, { appointmentId: id, actorId: actor.id, reason });
    return result;
  }

  async reschedule(id: string, input: RescheduleInput, actor: AuthUser) {
    const appt = await this.prisma.appointment.findUnique({ where: { id }, include: { service: true } });
    if (!appt) throw new NotFoundException('Appointment not found');
    assertPatientAccess(actor, appt.patientId);
    const isPatient = actor.role === 'PATIENT';
    if (!['PENDING', 'CONFIRMED'].includes(appt.status)) throw new ConflictException('Only upcoming appointments can be rescheduled');
    if (isPatient && appt.startsAt.getTime() - Date.now() < PATIENT_CHANGE_CUTOFF_HOURS * 3_600_000) {
      throw new ForbiddenException(`Changes within ${PATIENT_CHANGE_CUTOFF_HOURS} hours need a call to the clinic`);
    }
    const doctorId = input.doctorId ?? appt.doctorId;
    this.assertOwnDiary(actor, appt.doctorId);
    this.assertOwnDiary(actor, doctorId);
    const start = new Date(input.start);
    const end = new Date(start.getTime() + appt.service.durationMinutes * 60_000);
    const date = localDateISO(start, env().CLINIC_TIMEZONE);

    const updated = await this.locks.withLock(`book:${doctorId}:${date}`, 8_000, async () => {
      await this.availability.assertBookable({
        doctorId,
        start,
        durationMinutes: appt.service.durationMinutes,
        bufferMinutes: appt.bufferMinutes,
        staff: !isPatient,
        excludeAppointmentId: id,
      });
      // Patient-initiated moves go back for approval; staff moves stay confirmed.
      const nextStatus: AppointmentStatus = isPatient ? 'PENDING' : appt.status;
      return this.prisma.$transaction(async (tx) => {
        const r = await tx.appointment.updateMany({
          where: { id, status: appt.status, startsAt: appt.startsAt },
          data: { doctorId, startsAt: start, endsAt: end, status: nextStatus, rescheduleCount: { increment: 1 }, reminderConfirmedAt: null },
        });
        if (r.count === 0) throw new ConflictException('This appointment was just updated by someone else');
        await tx.appointmentEvent.create({
          data: {
            appointmentId: id,
            fromStatus: appt.status,
            toStatus: nextStatus,
            actorId: actor.id,
            note: input.reason ?? 'Rescheduled',
            metadata: { from: appt.startsAt.toISOString(), to: start.toISOString(), doctorId },
          },
        });
        return tx.appointment.findUniqueOrThrow({ where: { id }, include: detailInclude });
      });
    });
    this.events.emit(Events.AppointmentRescheduled, { appointmentId: id, actorId: actor.id, previousStartsAt: appt.startsAt.toISOString() });
    if (isPatient) this.events.emit(Events.AppointmentRequested, { appointmentId: id, actorId: actor.id });
    return updated;
  }

  async cancel(id: string, actor: AuthUser, reason?: string) {
    const appt = await this.prisma.appointment.findUnique({ where: { id } });
    if (!appt) throw new NotFoundException('Appointment not found');
    assertPatientAccess(actor, appt.patientId);
    this.assertOwnDiary(actor, appt.doctorId);
    const hoursAhead = (appt.startsAt.getTime() - Date.now()) / 3_600_000;
    if (actor.role === 'PATIENT' && hoursAhead < PATIENT_CHANGE_CUTOFF_HOURS) {
      throw new ForbiddenException(`Cancellations within ${PATIENT_CHANGE_CUTOFF_HOURS} hours need a call to the clinic`);
    }
    const result = await this.transition(id, 'CANCELLED', actor, { cancellationReason: reason }, reason, {
      lateCancellation: hoursAhead < LATE_CANCEL_HOURS,
      by: actor.role,
    });
    this.events.emit(Events.AppointmentCancelled, { appointmentId: id, actorId: actor.id, reason });
    return result;
  }

  async checkIn(id: string, actor: AuthUser) {
    const appt = await this.prisma.appointment.findUniqueOrThrow({ where: { id } });
    const tz = env().CLINIC_TIMEZONE;
    if (localDateISO(appt.startsAt, tz) !== localDateISO(new Date(), tz)) {
      throw new BadRequestException('Patients can only be checked in on the day of their appointment');
    }
    const result = await this.transition(id, 'CHECKED_IN', actor, { checkedInAt: new Date() });
    await this.prisma.$transaction(async (tx) => {
      // Daily token numbers for the waiting-room display; advisory lock avoids duplicates.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(724002)`;
      const today = new Date(`${localDateISO(new Date(), tz)}T00:00:00Z`);
      const count = await tx.waitingRoomEntry.count({ where: { checkedInAt: { gte: new Date(today.getTime() - 6 * 3_600_000) } } });
      await tx.waitingRoomEntry.create({ data: { appointmentId: id, patientId: appt.patientId, token: count + 1 } });
    });
    return result;
  }

  async start(id: string, actor: AuthUser, chair?: string) {
    const result = await this.transition(id, 'IN_PROGRESS', actor, { startedAt: new Date() });
    await this.prisma.waitingRoomEntry.updateMany({ where: { appointmentId: id }, data: { status: 'IN_CHAIR', seatedAt: new Date(), chair } });
    return result;
  }

  async complete(id: string, actor: AuthUser) {
    const result = await this.transition(id, 'COMPLETED', actor, { completedAt: new Date() });
    await this.prisma.waitingRoomEntry.updateMany({ where: { appointmentId: id }, data: { status: 'DONE', doneAt: new Date() } });
    return result;
  }

  async markNoShow(id: string, actor: AuthUser) {
    const appt = await this.prisma.appointment.findUniqueOrThrow({ where: { id } });
    if (appt.startsAt > new Date()) throw new BadRequestException('An appointment can only be marked as a no-show after its start time');
    return this.transition(id, 'NO_SHOW', actor);
  }

  async get(id: string, actor: AuthUser) {
    const appt = await this.prisma.appointment.findUnique({
      where: { id },
      include: { ...detailInclude, history: { orderBy: { createdAt: 'asc' } } },
    });
    if (!appt) throw new NotFoundException('Appointment not found');
    assertPatientAccess(actor, appt.patientId);
    this.assertOwnDiary(actor, appt.doctorId);
    if (actor.role === 'PATIENT') {
      const { internalNotes: _i, noShowRisk: _r, noShowDrivers: _d, ...safe } = appt;
      return safe;
    }
    return appt;
  }

  /**
   * One clinic-local day for one doctor: every appointment that day (any status) plus the
   * doctor's open requests. "Today" is computed here, in the clinic timezone — never in the browser.
   * Doctors get their own diary only; admins/front desk may pick a doctor.
   */
  async daySchedule(actor: AuthUser, q: { date?: string; doctorId?: string }) {
    const tz = env().CLINIC_TIMEZONE;
    const date = q.date ?? localDateISO(new Date(), tz);
    let doctorId = q.doctorId;
    if (actor.role === 'DOCTOR') {
      if (q.doctorId && q.doctorId !== actor.doctorId) throw new ForbiddenException('Doctors can only view their own schedule');
      doctorId = actor.doctorId;
    }
    if (!doctorId) throw new BadRequestException('Choose a doctor');
    const from = localToUtc(date, 0, tz);
    const to = localToUtc(addDaysISO(date, 1), 0, tz);
    const [doctor, appointments, pending] = await Promise.all([
      this.prisma.doctor.findUnique({ where: { id: doctorId }, select: { id: true, displayName: true, title: true } }),
      this.prisma.appointment.findMany({ where: { doctorId, startsAt: { gte: from, lt: to } }, include: detailInclude, orderBy: { startsAt: 'asc' } }),
      this.prisma.appointment.findMany({ where: { doctorId, status: 'PENDING', startsAt: { gte: new Date() } }, include: detailInclude, orderBy: { startsAt: 'asc' }, take: 50 }),
    ]);
    if (!doctor) throw new NotFoundException('Doctor not found');
    return { date, timeZone: tz, doctor, appointments, pendingAppointments: pending };
  }

  async list(q: ListQuery, actor?: AuthUser) {
    const tz = env().CLINIC_TIMEZONE;
    const where: Prisma.AppointmentWhereInput = {
      status: q.status,
      // Doctors only ever see their own diary.
      doctorId: actor?.role === 'DOCTOR' ? actor.doctorId : q.doctorId,
      patientId: q.patientId,
      // Date filters are clinic-local calendar days (not UTC, not the browser's timezone).
      startsAt: {
        gte: q.from ? localToUtc(q.from, 0, tz) : undefined,
        lt: q.to ? localToUtc(addDaysISO(q.to, 1), 0, tz) : undefined,
      },
    };
    const [items, total] = await Promise.all([
      this.prisma.appointment.findMany({
        where,
        include: detailInclude,
        orderBy: { startsAt: q.sort ?? (q.status === 'PENDING' ? 'asc' : 'desc') },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.prisma.appointment.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize, timeZone: tz };
  }

  forPatient(patientId: string) {
    return this.prisma.appointment.findMany({
      where: { patientId },
      orderBy: { startsAt: 'desc' },
      include: { doctor: { select: { displayName: true, title: true } }, service: { select: { name: true, durationMinutes: true } } },
      take: 200,
    });
  }
}
