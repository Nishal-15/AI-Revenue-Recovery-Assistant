import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  addDaysISO,
  checkSlot,
  collapseByTime,
  findSlots,
  idleGaps,
  localDateISO,
  localMinuteOfDay,
  minutesToHHMM,
  predictNoShow,
  type AvailabilityQuery,
  type ScoredSlot,
  type UnavailableReason,
} from '@aesthetiq/shared';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { CalendarService } from './calendar.service';
import { NoShowService } from './no-show.service';

const PATIENT_MIN_LEAD_MINUTES = 120;
const NEAREST_SEARCH_DAYS = 45;

export const UNAVAILABLE_MESSAGES: Record<UnavailableReason, string> = {
  CLINIC_HOLIDAY: 'The clinic is closed that day',
  DOCTOR_LEAVE: 'The doctor is away that day',
  OUTSIDE_HOURS: 'That time is outside consulting hours',
  BREAK: 'That time falls in a scheduled break',
  BLOCKED: 'That time is reserved',
  DOUBLE_BOOKING: 'That time was just booked',
  LEAD_TIME: 'Online bookings need at least 2 hours notice — please call us for urgent care',
};

const serializeSlot = (s: ScoredSlot) => ({ ...s, start: s.start.toISOString(), end: s.end.toISOString() });

@Injectable()
export class AvailabilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly calendars: CalendarService,
    private readonly noShow: NoShowService,
  ) {}

  async bookableDoctors(serviceId: string, doctorId?: string, staff = false) {
    const service = await this.prisma.service.findFirst({ where: { id: serviceId, isActive: true } });
    if (!service) throw new NotFoundException('Service not found');
    if (!staff && !service.isBookableOnline) {
      throw new BadRequestException('This treatment is booked after a consultation — please book a consultation first');
    }
    const doctors = await this.prisma.doctor.findMany({
      where: {
        services: { some: { serviceId } },
        ...(doctorId ? { id: doctorId } : {}),
        ...(staff ? {} : { acceptsOnlineBooking: true, isPublic: true }),
        user: { status: 'ACTIVE' },
      },
      select: { id: true, displayName: true, title: true, specialization: true, photoUrl: true, slug: true },
    });
    if (doctorId && doctors.length === 0) throw new NotFoundException('This doctor does not offer that service');
    return { service, doctors };
  }

  /**
   * Public availability: every open slot, AI-ranked recommendations and — if
   * the requested window is full — the nearest open slots further out.
   */
  async availability(q: AvailabilityQuery) {
    const { service, doctors } = await this.bookableDoctors(q.serviceId, q.doctorId);
    const serviceInfo = { id: service.id, name: service.name, durationMinutes: service.durationMinutes };
    if (doctors.length === 0) {
      return { service: serviceInfo, doctors, slots: [], recommended: [], nearest: null, nearestAhead: [], availabilityByDate: {} };
    }
    const ids = doctors.map((d) => d.id);
    const now = new Date();
    const today = localDateISO(now, env().CLINIC_TIMEZONE);
    const from = q.from < today ? today : q.from;

    const run = async (fromDate: string, days: number) => {
      const { clinic, doctors: cals } = await this.calendars.load(ids, fromDate, days);
      return findSlots(clinic, cals, {
        now,
        fromDate,
        days,
        durationMinutes: service.durationMinutes,
        bufferMinutes: service.bufferMinutes,
        minLeadMinutes: PATIENT_MIN_LEAD_MINUTES,
        preference: q.preference,
      });
    };

    const result = await run(from, q.days);
    let nearestAhead: ScoredSlot[] = [];
    if (result.slots.length === 0) {
      const ahead = await run(addDaysISO(from, q.days), NEAREST_SEARCH_DAYS);
      nearestAhead = ahead.recommended.length ? ahead.recommended : ahead.slots.slice(0, 6);
    }
    // "Any doctor": show one slot per time, the engine already picked the best-balanced doctor.
    const slots = q.doctorId ? result.slots : collapseByTime(result.slots);
    return {
      service: serviceInfo,
      doctors,
      slots: slots.map(serializeSlot),
      recommended: result.recommended.map(serializeSlot),
      nearest: result.nearest ? serializeSlot(result.nearest) : null,
      nearestAhead: nearestAhead.map(serializeSlot),
      availabilityByDate: result.availabilityByDate,
    };
  }

  /**
   * Clinic-side availability: every free start time per doctor (not collapsed),
   * with no online-booking lead time. Used when staff turn a visit request into
   * an exact appointment or pick alternatives.
   */
  async staffSlots(serviceId: string, doctorIds: string[] | undefined, fromDate: string, days: number) {
    const { service, doctors } = await this.bookableDoctors(serviceId, undefined, true);
    const ids = doctors.map((d) => d.id).filter((id) => !doctorIds || doctorIds.includes(id));
    if (ids.length === 0) return { service, doctors: [], slots: [] as ReturnType<typeof serializeSlot>[] };
    const { clinic, doctors: cals } = await this.calendars.load(ids, fromDate, days);
    const result = findSlots(clinic, cals, {
      now: new Date(),
      fromDate,
      days,
      durationMinutes: service.durationMinutes,
      bufferMinutes: service.bufferMinutes,
      minLeadMinutes: 0,
      preference: 'ANY',
    });
    return { service, doctors: doctors.filter((d) => ids.includes(d.id)), slots: result.slots.map(serializeSlot) };
  }

  /** Authoritative check used inside the booking lock. Throws 409 with a human reason. */
  async assertBookable(input: {
    doctorId: string;
    start: Date;
    durationMinutes: number;
    bufferMinutes: number;
    staff: boolean;
    excludeAppointmentId?: string;
    holdToken?: string;
  }) {
    const tz = env().CLINIC_TIMEZONE;
    const date = localDateISO(input.start, tz);
    const startMinute = localMinuteOfDay(input.start, tz);
    if (!input.staff && startMinute % 15 !== 0) throw new BadRequestException('Please choose one of the offered times');
    const { clinic, doctors } = await this.calendars.load([input.doctorId], date, 1, {
      excludeAppointmentId: input.excludeAppointmentId,
      ignoreHoldToken: input.holdToken,
    });
    const check = checkSlot(clinic, doctors[0], input.start, input.durationMinutes, input.bufferMinutes, {
      now: new Date(),
      minLeadMinutes: input.staff ? 0 : PATIENT_MIN_LEAD_MINUTES,
      date,
      startMinute,
    });
    if (!check.ok) {
      throw new ConflictException({ code: `SLOT_${check.reason}`, message: UNAVAILABLE_MESSAGES[check.reason!] });
    }
  }

  async hold(serviceId: string, doctorId: string, start: Date) {
    const { service } = await this.bookableDoctors(serviceId, doctorId);
    await this.assertBookable({ doctorId, start, durationMinutes: service.durationMinutes, bufferMinutes: service.bufferMinutes, staff: false });
    const end = new Date(start.getTime() + (service.durationMinutes + service.bufferMinutes) * 60_000);
    return this.calendars.createHold(doctorId, start, end);
  }

  /**
   * AI scheduling insights for a clinic day: idle gaps per doctor, utilisation,
   * high no-show-risk appointments to call ahead, and pending requests that
   * would fit into gaps.
   */
  async insights(date: string) {
    const doctors = await this.prisma.doctor.findMany({ select: { id: true, displayName: true, colorHex: true } });
    const ids = doctors.map((d) => d.id);
    const { clinic, doctors: cals } = await this.calendars.load(ids, date, 1);
    const tz = env().CLINIC_TIMEZONE;
    const dayStart = new Date(`${date}T00:00:00Z`);
    const appointments = await this.prisma.appointment.findMany({
      where: {
        startsAt: { gte: new Date(dayStart.getTime() - 86_400_000), lt: new Date(dayStart.getTime() + 2 * 86_400_000) },
        status: { in: ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'] },
      },
      include: { patient: { select: { firstName: true, lastName: true, phone: true } }, service: { select: { name: true, durationMinutes: true } } },
    });
    const onDay = appointments.filter((a) => localDateISO(a.startsAt, tz) === date);
    const model = await this.noShow.model();

    const perDoctor = doctors.map((d) => {
      const cal = cals.find((c) => c.doctorId === d.id)!;
      const { gaps, utilization } = idleGaps(clinic, cal, date);
      return {
        doctor: d,
        utilization: Math.round(utilization * 100),
        idleMinutes: gaps.reduce((s, g) => s + g.minutes, 0),
        gaps: gaps.filter((g) => g.minutes >= 30).map((g) => ({ from: minutesToHHMM(g.startMinute), to: minutesToHHMM(g.endMinute), minutes: g.minutes })),
      };
    });

    const highRisk = onDay
      .filter((a) => (a.noShowRisk ?? 0) >= 0.3 && !a.reminderConfirmedAt)
      .map((a) => ({
        id: a.id,
        reference: a.reference,
        patient: `${a.patient.firstName} ${a.patient.lastName}`,
        time: minutesToHHMM(localMinuteOfDay(a.startsAt, tz)),
        service: a.service.name,
        risk: a.noShowRisk,
        drivers: a.noShowDrivers,
        action: 'Call to confirm, or offer a deposit-backed slot',
      }));

    const fillable = onDay
      .filter((a) => a.status === 'PENDING')
      .map((a) => ({ id: a.id, reference: a.reference, service: a.service.name, time: minutesToHHMM(localMinuteOfDay(a.startsAt, tz)) }));

    return {
      date,
      modelVersion: model.version,
      doctors: perDoctor,
      clinicUtilization: perDoctor.length ? Math.round(perDoctor.reduce((s, d) => s + d.utilization, 0) / perDoctor.length) : 0,
      highRisk,
      pendingApprovals: fillable,
      expectedNoShows: Math.round(onDay.reduce((s, a) => s + (a.noShowRisk ?? predictNoShow({
        priorAppointments: 0, priorNoShows: 0, priorLateCancellations: 0, leadTimeDays: 3, isNewPatient: true,
        hour: 12, dayOfWeek: 3, confirmedReminder: false, depositPaid: false, bookedOnline: true,
      }, model).probability), 0) * 10) / 10,
    };
  }
}
