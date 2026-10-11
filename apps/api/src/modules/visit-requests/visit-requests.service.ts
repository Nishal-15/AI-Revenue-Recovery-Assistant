import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { addDaysISO, DAY_PERIOD_LABELS, type DayPeriod, doctorName, generateBookingReference, localDateISO, localMinuteOfDay, periodOfMinute, VISIT_REQUEST_MAX_DAYS_AHEAD, VISIT_REQUEST_MAX_OPEN, type VisitRequestCreate } from '@aesthetiq/shared';
import { Prisma, type VisitRequestStatus } from '@prisma/client';
import type { AuthUser } from '../../common/auth-user';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { AppointmentsService } from '../appointments/appointments.service';
import { InboxService } from '../notifications/inbox';
import { formatWhen, NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.module';
import { AvailabilityService } from '../scheduling/availability.service';

const OPEN: VisitRequestStatus[] = ['PENDING', 'ALTERNATIVES_OFFERED'];

const include = {
  patient: { select: { id: true, patientCode: true, firstName: true, lastName: true, phone: true, email: true, whatsappOptIn: true, smsOptIn: true, emailOptIn: true } },
  service: { select: { id: true, name: true, durationMinutes: true } },
  doctor: { select: { id: true, displayName: true, title: true } },
  appointment: { select: { id: true, reference: true, startsAt: true, status: true, doctor: { select: { displayName: true, title: true } } } },
} satisfies Prisma.VisitRequestInclude;
type RequestRow = Prisma.VisitRequestGetPayload<{ include: typeof include }>;

interface SlotOption {
  doctorId: string;
  start: string;
}

/**
 * Visit requests: the patient chooses a day and a part of the day; the clinic
 * (front desk or the doctor) either confirms an exact time — creating a
 * CONFIRMED appointment through the normal, conflict-safe booking path — or
 * offers alternative times, which the patient accepts with one click.
 * Every step sends a polite, automated message on the patient's channels.
 */
@Injectable()
export class VisitRequestsService {
  private readonly logger = new Logger(VisitRequestsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly appointments: AppointmentsService,
    private readonly notifications: NotificationsService,
    private readonly inbox: InboxService,
    private readonly settings: SettingsService,
  ) {}

  /** In-app: the requested doctor (or every doctor offering the treatment) and Super Admins. */
  private async inboxClinic(r: RequestRow, title: string, key: string) {
    const body = `${r.patient.firstName} ${r.patient.lastName} · ${r.service.name} · ${this.dayLabel(this.dateISO(r.date))} (${DAY_PERIOD_LABELS[r.period].label.toLowerCase()})`;
    const doctors = r.doctorId
      ? await this.prisma.doctor.findMany({ where: { id: r.doctorId }, select: { userId: true } })
      : await this.prisma.doctor.findMany({ where: { services: { some: { serviceId: r.serviceId } }, user: { status: 'ACTIVE' } }, select: { userId: true } });
    for (const d of doctors) await this.inbox.notifyUser(d.userId, { type: 'visit-request', title, body, link: `/doctor/requests?focus=${r.id}`, dedupeKey: key });
    await this.inbox.notifyRoles(['SUPER_ADMIN'], { type: 'visit-request', title, body, link: `/admin/requests?focus=${r.id}`, dedupeKey: key });
  }

  // ── helpers ────────────────────────────────────────────────────────────
  private tz() {
    return env().CLINIC_TIMEZONE;
  }
  private dateISO(d: Date) {
    return d.toISOString().slice(0, 10); // @db.Date → UTC midnight
  }
  private dayLabel(dateISO: string) {
    return new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${dateISO}T00:00:00Z`));
  }
  private periodLabel(p: DayPeriod) {
    return `${DAY_PERIOD_LABELS[p].label.toLowerCase()}, ${DAY_PERIOD_LABELS[p].hint}`;
  }
  private inPeriod(startIso: string, period: DayPeriod) {
    return periodOfMinute(localMinuteOfDay(new Date(startIso), this.tz())) === period;
  }
  private async get(id: string): Promise<RequestRow> {
    const r = await this.prisma.visitRequest.findUnique({ where: { id }, include });
    if (!r) throw new NotFoundException('Request not found');
    return r;
  }
  private async doctorNames(ids: string[]) {
    const docs = await this.prisma.doctor.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true, title: true } });
    return new Map(docs.map((d) => [d.id, `${doctorName(d)}`]));
  }
  private messageData(r: RequestRow, extra: Record<string, string> = {}) {
    const date = this.dateISO(r.date);
    return {
      firstName: r.patient.firstName,
      service: r.service.name,
      day: this.dayLabel(date),
      period: this.periodLabel(r.period),
      reference: r.reference,
      link: `${env().APP_URL}/portal/appointments`,
      ...extra,
    };
  }
  private notifyPatient(template: 'visit_request_received' | 'visit_request_alternatives' | 'visit_request_declined', r: RequestRow, data: Record<string, string>, key: string) {
    return this.notifications
      .dispatch({
        template,
        data,
        recipients: { email: r.patient.email, phone: r.patient.phone },
        optIns: { whatsapp: r.patient.whatsappOptIn, sms: r.patient.smsOptIn, email: r.patient.emailOptIn },
        patientId: r.patient.id,
        dedupeKey: key,
      })
      .catch((err) => this.logger.error(`Could not queue ${template} for ${r.id}`, err instanceof Error ? err.stack : String(err)));
  }
  private async alertClinic(r: RequestRow, title: string) {
    const link = `${env().APP_URL}/admin/requests?focus=${r.id}`;
    const day = `${this.dayLabel(this.dateISO(r.date))} · ${DAY_PERIOD_LABELS[r.period].label}`;
    try {
      await this.notifications.publishAdminEvent({ type: 'visit-request', title, body: `${r.patient.firstName} ${r.patient.lastName} · ${r.service.name} · ${day}`, link });
      const to = env().ADMIN_ALERT_EMAIL;
      if (to) {
        await this.notifications.dispatch({
          template: 'appointment_admin_alert',
          channels: ['EMAIL'],
          recipients: { email: to },
          data: { service: r.service.name, doctor: r.doctor ? r.doctor.displayName : 'Any doctor', when: day, source: 'Patient portal request', risk: 'n/a', link },
          dedupeKey: `admin-alert:${r.id}:${r.status}:${r.updatedAt.getTime()}`,
        });
      }
    } catch (err) {
      this.logger.warn(`Clinic alert failed for ${r.id}: ${String(err)}`);
    }
  }

  /** Doctors see requests for themselves and "any doctor" requests for treatments they perform. */
  private async scopeFor(actor: AuthUser): Promise<Prisma.VisitRequestWhereInput> {
    if (actor.role !== 'DOCTOR') return {};
    return { OR: [{ doctorId: actor.doctorId }, { doctorId: null, service: { doctors: { some: { doctorId: actor.doctorId } } } }] };
  }
  private async assertCanHandle(actor: AuthUser, r: RequestRow) {
    if (actor.role !== 'DOCTOR') return;
    const scoped = await this.prisma.visitRequest.count({ where: { id: r.id, ...(await this.scopeFor(actor)) } });
    if (!scoped) throw new ForbiddenException('This request is for another doctor');
  }

  /** Free start times on a date (optionally limited to one period) for the doctors allowed to take the request. */
  private async freeSlots(r: RequestRow, actor: AuthUser | null, fromDate: string, days: number) {
    const restrict = actor?.role === 'DOCTOR' ? [actor.doctorId!] : r.doctorId ? [r.doctorId] : undefined;
    const { slots } = await this.availability.staffSlots(r.serviceId, restrict, fromDate, days);
    return slots;
  }

  // ── patient side ───────────────────────────────────────────────────────
  async create(actor: AuthUser, input: VisitRequestCreate) {
    if (!actor.patientId) throw new ForbiddenException();
    const today = localDateISO(new Date(), this.tz());
    if (input.date < today) throw new BadRequestException('Please choose today or a later date');
    if (input.date > addDaysISO(today, VISIT_REQUEST_MAX_DAYS_AHEAD)) throw new BadRequestException(`Requests can be made up to ${VISIT_REQUEST_MAX_DAYS_AHEAD} days ahead`);
    // Optional same-day cutoff (clinic setting; none by default — the online lead time still applies).
    const cutoff = (await this.settings.get()).booking.sameDayCutoff;
    if (input.date === today && cutoff) {
      const [h, m] = cutoff.split(':').map(Number);
      if (localMinuteOfDay(new Date(), this.tz()) >= h! * 60 + m!) {
        throw new BadRequestException({ code: 'SAME_DAY_CLOSED', message: `Same-day requests close at ${cutoff}. Please choose a later date.` });
      }
    }

    const open = await this.prisma.visitRequest.count({ where: { patientId: actor.patientId, status: { in: OPEN } } });
    if (open >= VISIT_REQUEST_MAX_OPEN) throw new ConflictException('You already have several requests waiting. We’ll be in touch shortly — or cancel one to make a new request.');

    // Only accept periods that actually have room, so the clinic can usually say yes.
    const avail = await this.availability.availability({ serviceId: input.serviceId, doctorId: input.doctorId, from: input.date, days: 1, preference: input.period });
    if (avail.doctors.length === 0) throw new BadRequestException('Online requests aren’t open for this treatment yet. Please call the clinic.');
    if (!avail.slots.some((s) => s.date === input.date && this.inPeriod(s.start, input.period))) {
      throw new ConflictException({ code: 'PERIOD_FULL', message: 'That part of the day is fully booked. Please choose another time of day or date.' });
    }

    const created = await this.prisma.visitRequest.create({
      data: {
        reference: generateBookingReference().replace(/^AQ-/, 'VR-'),
        patientId: actor.patientId,
        serviceId: input.serviceId,
        doctorId: input.doctorId,
        date: new Date(`${input.date}T00:00:00Z`),
        period: input.period,
        patientNotes: input.notes,
      },
      include,
    });
    void this.notifyPatient('visit_request_received', created, this.messageData(created), `visit-received:${created.id}`);
    void this.alertClinic(created, `New visit request · ${created.service.name}`);
    void this.inbox.notifyUser(actor.id, { type: 'visit-request.submitted', title: 'Request received', body: `${created.service.name} · ${this.dayLabel(input.date)} (${DAY_PERIOD_LABELS[input.period].label.toLowerCase()}). We’ll confirm the exact time shortly.`, link: '/portal/appointments', dedupeKey: `visit-received:${created.id}` });
    void this.inboxClinic(created, 'New visit request', `visit-new:${created.id}`);
    return this.present(created);
  }

  async listMine(actor: AuthUser) {
    const rows = await this.prisma.visitRequest.findMany({ where: { patientId: actor.patientId }, include, orderBy: { createdAt: 'desc' }, take: 50 });
    return Promise.all(rows.map((r) => this.present(r)));
  }

  private async mine(actor: AuthUser, id: string) {
    const r = await this.get(id);
    if (r.patientId !== actor.patientId) throw new NotFoundException('Request not found');
    return r;
  }

  /** Patient picks one of the offered times → confirmed appointment straight away. */
  async accept(actor: AuthUser, id: string, choice: SlotOption) {
    const r = await this.mine(actor, id);
    if (r.status !== 'ALTERNATIVES_OFFERED') throw new ConflictException('This request no longer has times to choose from');
    const offered = (r.offeredOptions as unknown as SlotOption[] | null) ?? [];
    const match = offered.find((o) => o.doctorId === choice.doctorId && new Date(o.start).getTime() === new Date(choice.start).getTime());
    if (!match) throw new BadRequestException('Please choose one of the offered times');
    return this.bookFor(r, match, actor, 'ALTERNATIVES_OFFERED', { confirmed: true });
  }

  async reopen(actor: AuthUser, id: string, note?: string) {
    const r = await this.mine(actor, id);
    if (r.status !== 'ALTERNATIVES_OFFERED') throw new ConflictException('This request is not waiting for your choice');
    const notes = [r.patientNotes, note ? `None of the offered times suit me: ${note}` : 'None of the offered times suit me.'].filter(Boolean).join('\n');
    const updated = await this.prisma.visitRequest.update({ where: { id }, data: { status: 'PENDING', patientNotes: notes.slice(0, 1000), offeredOptions: Prisma.DbNull }, include });
    void this.alertClinic(updated, `Patient asked for other times · ${updated.service.name}`);
    void this.inboxClinic(updated, 'Patient asked for other times', `visit-reopen:${updated.id}:${updated.updatedAt.getTime()}`);
    return this.present(updated);
  }

  async cancel(actor: AuthUser, id: string) {
    const r = await this.mine(actor, id);
    const res = await this.prisma.visitRequest.updateMany({ where: { id: r.id, status: { in: OPEN } }, data: { status: 'CANCELLED' } });
    if (!res.count) throw new ConflictException('This request can no longer be cancelled');
    return this.present(await this.get(id));
  }

  // ── clinic side ────────────────────────────────────────────────────────
  async list(actor: AuthUser, status?: VisitRequestStatus) {
    const rows = await this.prisma.visitRequest.findMany({
      where: { ...(status ? { status } : { status: { in: OPEN } }), ...(await this.scopeFor(actor)) },
      include,
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      take: 200,
    });
    return Promise.all(rows.map((r) => this.present(r)));
  }

  async countPending(): Promise<number> {
    return this.prisma.visitRequest.count({ where: { status: 'PENDING' } });
  }

  /**
   * What the clinic can offer: free times inside the requested period, and
   * suggested alternatives (nearest days, same part of the day first).
   */
  async options(actor: AuthUser, id: string) {
    const r = await this.get(id);
    await this.assertCanHandle(actor, r);
    const date = this.dateISO(r.date);
    const today = localDateISO(new Date(), this.tz());
    const sameDay = (await this.freeSlots(r, actor, date < today ? today : date, 1)).filter((s) => s.date === date && this.inPeriod(s.start, r.period));

    const ahead = await this.freeSlots(r, actor, date < today ? today : date, 21);
    const later = ahead.filter((s) => !(s.date === date && this.inPeriod(s.start, r.period)));
    const pickDistinctDays = (list: typeof later, n: number, taken: Set<string>) => {
      const out: typeof later = [];
      for (const s of list) {
        if (out.length >= n) break;
        if (taken.has(s.date)) continue;
        taken.add(s.date);
        out.push(s);
      }
      return out;
    };
    const taken = new Set<string>();
    let suggested = pickDistinctDays(later.filter((s) => this.inPeriod(s.start, r.period)), 3, taken);
    if (suggested.length < 3) suggested = [...suggested, ...pickDistinctDays(later.filter((s) => !this.inPeriod(s.start, r.period)), 3 - suggested.length, taken)];
    suggested.sort((a, b) => a.start.localeCompare(b.start));

    const names = await this.doctorNames([...new Set([...sameDay, ...suggested].map((s) => s.doctorId))]);
    const label = (s: { doctorId: string; start: string; localTime: string; date: string }) => ({ ...s, doctorName: names.get(s.doctorId) ?? '' });
    return { request: await this.present(r), sameDay: sameDay.map(label), suggested: suggested.map(label) };
  }

  /** Confirm the request at an exact time (front desk, admin, or the doctor for their own diary). */
  async schedule(actor: AuthUser, id: string, choice: SlotOption) {
    const r = await this.get(id);
    await this.assertCanHandle(actor, r);
    if (!OPEN.includes(r.status)) throw new ConflictException('This request has already been handled');
    this.appointments.assertOwnDiary(actor, choice.doctorId);
    return this.bookFor(r, choice, actor, r.status, {});
  }

  async offer(actor: AuthUser, id: string, options: SlotOption[], message?: string) {
    const r = await this.get(id);
    await this.assertCanHandle(actor, r);
    if (!OPEN.includes(r.status)) throw new ConflictException('This request has already been handled');
    for (const o of options) this.appointments.assertOwnDiary(actor, o.doctorId);

    // Every offered time must be free right now.
    const service = await this.prisma.service.findUniqueOrThrow({ where: { id: r.serviceId } });
    for (const o of options) {
      await this.availability.assertBookable({ doctorId: o.doctorId, start: new Date(o.start), durationMinutes: service.durationMinutes, bufferMinutes: service.bufferMinutes, staff: true });
    }
    const updated = await this.prisma.visitRequest.update({
      where: { id },
      data: { status: 'ALTERNATIVES_OFFERED', offeredOptions: options as unknown as Prisma.InputJsonValue, clinicMessage: message, handledById: actor.id, handledAt: new Date() },
      include,
    });
    const names = await this.doctorNames(options.map((o) => o.doctorId));
    const lines = options.map((o) => `• ${formatWhen(new Date(o.start))} with ${names.get(o.doctorId) ?? 'our doctor'}`).join('\n');
    void this.notifyPatient('visit_request_alternatives', updated, this.messageData(updated, { options: lines, message: message ?? '' }), `visit-alternatives:${id}:${updated.updatedAt.getTime()}`);
    const patientUser = await this.prisma.patient.findUnique({ where: { id: updated.patientId }, select: { userId: true } });
    void this.inbox.notifyUser(patientUser?.userId, { type: 'visit-request.alternatives', title: 'Please choose a time', body: 'The doctor is fully booked at the time you asked for. We’ve offered other available times.', link: '/portal/appointments', dedupeKey: `visit-alternatives:${id}:${updated.updatedAt.getTime()}` });
    return this.present(updated);
  }

  async decline(actor: AuthUser, id: string, reason: string) {
    const r = await this.get(id);
    await this.assertCanHandle(actor, r);
    const res = await this.prisma.visitRequest.updateMany({ where: { id, status: { in: OPEN } }, data: { status: 'DECLINED', clinicMessage: reason, handledById: actor.id, handledAt: new Date() } });
    if (!res.count) throw new ConflictException('This request has already been handled');
    const updated = await this.get(id);
    void this.notifyPatient('visit_request_declined', updated, this.messageData(updated, { message: reason, link: `${env().APP_URL}/portal/book` }), `visit-declined:${id}`);
    const pu = await this.prisma.patient.findUnique({ where: { id: updated.patientId }, select: { userId: true } });
    void this.inbox.notifyUser(pu?.userId, { type: 'visit-request.declined', title: 'About your visit request', body: 'We’re sorry — we couldn’t arrange this visit. You can send a new request any time.', link: '/portal/book', dedupeKey: `visit-declined:${id}` });
    return this.present(updated);
  }

  /**
   * Claim the request (so two people can't schedule it twice), then book through the
   * normal booking path: same locks, availability check and DB exclusion constraint.
   * On failure the claim is released and the error (e.g. "time just taken") returned.
   */
  private async bookFor(r: RequestRow, choice: SlotOption, actor: AuthUser, fromStatus: VisitRequestStatus, opts: { confirmed?: boolean }) {
    const claimed = await this.prisma.visitRequest.updateMany({ where: { id: r.id, status: fromStatus }, data: { status: 'SCHEDULED', handledById: actor.role === 'PATIENT' ? r.handledById : actor.id, handledAt: new Date() } });
    if (!claimed.count) throw new ConflictException('This request was just updated by someone else');
    try {
      const appt = await this.appointments.book(
        {
          serviceId: r.serviceId,
          doctorId: choice.doctorId,
          start: choice.start,
          mode: 'IN_CLINIC',
          patientId: r.patientId,
          notes: r.patientNotes ?? undefined,
          consentToContact: true,
          whatsappOptIn: r.patient.whatsappOptIn,
          source: 'PATIENT_PORTAL',
        },
        actor,
        opts,
      );
      const updated = await this.prisma.visitRequest.update({ where: { id: r.id }, data: { appointmentId: appt.id }, include });
      return this.present(updated);
    } catch (err) {
      await this.prisma.visitRequest.update({ where: { id: r.id }, data: { status: fromStatus } });
      throw err;
    }
  }

  /** API shape: plain date string and offered options with doctor names. */
  private async present(r: RequestRow) {
    const offered = (r.offeredOptions as unknown as SlotOption[] | null) ?? [];
    const names = offered.length ? await this.doctorNames(offered.map((o) => o.doctorId)) : new Map<string, string>();
    return {
      id: r.id,
      reference: r.reference,
      status: r.status,
      date: this.dateISO(r.date),
      period: r.period,
      patientNotes: r.patientNotes,
      clinicMessage: r.clinicMessage,
      createdAt: r.createdAt,
      handledAt: r.handledAt,
      patient: r.patient && { id: r.patient.id, patientCode: r.patient.patientCode, firstName: r.patient.firstName, lastName: r.patient.lastName, phone: r.patient.phone },
      service: r.service,
      doctor: r.doctor,
      appointment: r.appointment,
      offeredOptions: offered.map((o) => ({ ...o, doctorName: names.get(o.doctorId) ?? '' })),
    };
  }
}
