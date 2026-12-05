import { ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { DAY_PERIOD_LABELS, doctorName, formatINR, localDateISO, localMinuteOfDay, periodOfMinute, type DayPeriod } from '@aesthetiq/shared';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { AppointmentsService } from '../appointments/appointments.service';
import { formatWhen, NotificationsService } from '../notifications/notifications.service';
import { AvailabilityService } from '../scheduling/availability.service';
import { VisitRequestsService } from '../visit-requests/visit-requests.service';
import { ConfirmationGate } from './confirmation-gate';
import { GeminiClient, isGeminiTranscript } from './gemini.client';
import { PORTAL_ASSISTANT_SYSTEM, PORTAL_ASSISTANT_TOOLS } from './portal-assistant.prompt';

const CHANNEL = 'portal';
const MAX_TOOL_ROUNDS = 8;
const MAX_TURNS = 40;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const period = z.enum(['MORNING', 'AFTERNOON', 'EVENING']);

/** Tools that change something: they only prepare, and run after the patient confirms (ConfirmationGate). */
const NEEDS_CONFIRMATION = new Set(['request_visit', 'cancel_booking', 'accept_offered_time']);

const inputs = {
  check_availability: z.object({ service_id: z.string(), doctor_id: z.string().optional(), from_date: isoDate, days: z.number().int().min(1).max(14).optional() }),
  request_visit: z.object({ service_id: z.string(), date: isoDate, period, doctor_id: z.string().optional(), notes: z.string().trim().max(500).optional() }),
  accept_offered_time: z.object({ request_id: z.string(), doctor_id: z.string(), start: z.iso.datetime() }),
  ask_for_other_times: z.object({ request_id: z.string(), note: z.string().trim().max(500).optional() }),
  cancel_booking: z.object({ kind: z.enum(['visit_request', 'appointment']), id: z.string(), reason: z.string().trim().max(300).optional() }),
  escalate_to_staff: z.object({ urgency: z.enum(['EMERGENCY', 'HIGH', 'NORMAL']), summary: z.string().max(2000) }),
};

export interface PortalAssistantReply {
  conversationId: string;
  reply: string;
  /** A request or appointment was created, accepted or cancelled: the portal refreshes its lists. */
  bookingsChanged: boolean;
  escalated: boolean;
}

interface TurnState {
  bookingsChanged: boolean;
  escalated: boolean;
}

/**
 * The patient portal's booking assistant: Gemini with tools that act as the signed-in patient.
 * Same tool loop as the website concierge (GeminiClient.toolChat), but no identity check is
 * needed and bookings use the portal's visit-request flow, so every rule (open-request limit,
 * days ahead, full periods, the 4-hour change cut-off, ownership) is enforced by the same services
 * the portal's own forms call.
 */
@Injectable()
export class PortalAssistantService {
  constructor(
    private readonly gemini: GeminiClient,
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly appointments: AppointmentsService,
    private readonly visitRequests: VisitRequestsService,
    private readonly notifications: NotificationsService,
    private readonly gate: ConfirmationGate,
  ) {}

  get enabled() {
    return env().AI_PORTAL_ASSISTANT_ENABLED && this.gemini.enabled;
  }

  async chat(actor: AuthUser, input: { conversationId?: string; message: string }): Promise<PortalAssistantReply> {
    if (!this.enabled) throw new HttpException({ code: 'AI_DISABLED', message: 'The booking assistant is offline right now. You can still request a visit with the form below.' }, 503);
    if (!actor.patientId) throw new ForbiddenException();
    const convo = input.conversationId
      ? await this.prisma.aiConversation.findFirst({ where: { id: input.conversationId, channel: CHANNEL, patientId: actor.patientId } })
      : await this.prisma.aiConversation.create({ data: { channel: CHANNEL, patientId: actor.patientId, messages: [] } });
    if (!convo || !isGeminiTranscript(convo.messages)) throw new NotFoundException('This chat has expired. Please start a new one.');
    if (convo.turnCount >= MAX_TURNS) {
      return { conversationId: convo.id, reply: 'We’ve covered a lot! For anything else, please start a new chat or call the clinic.', bookingsChanged: false, escalated: convo.escalated };
    }

    const e = env();
    const patient = await this.prisma.patient.findUniqueOrThrow({ where: { id: actor.patientId }, select: { firstName: true } });
    const clock = new Intl.DateTimeFormat('en-IN', { timeZone: e.CLINIC_TIMEZONE, dateStyle: 'full', timeStyle: 'short' }).format(new Date());
    const state: TurnState = { bookingsChanged: false, escalated: convo.escalated };

    // Only the first name goes to the model; tools return no phone numbers or email addresses.
    const result = await this.gemini.toolChat({
      system: PORTAL_ASSISTANT_SYSTEM,
      tools: PORTAL_ASSISTANT_TOOLS,
      history: convo.messages,
      message: `[Clinic time: ${clock} IST · today is ${localDateISO(new Date(), e.CLINIC_TIMEZONE)} · patient's first name: ${patient.firstName}]
${input.message}`,
      runTool: (name, args) => this.runTool(name, args, actor, convo.id, convo.turnCount, state),
      maxRounds: MAX_TOOL_ROUNDS,
    });
    const reply = result.blocked
      ? 'I can’t help with that here, but the clinic team will be glad to. Please call or WhatsApp us.'
      : result.reply || 'Let me pass this to the clinic team. They’ll get in touch shortly.';

    await this.prisma.aiConversation.update({
      where: { id: convo.id },
      data: { messages: result.history as unknown as Prisma.InputJsonValue, turnCount: { increment: 1 }, escalated: state.escalated },
    });
    return { conversationId: convo.id, reply, bookingsChanged: state.bookingsChanged, escalated: state.escalated };
  }

  private parse<K extends keyof typeof inputs>(name: K, raw: unknown): z.infer<(typeof inputs)[K]> {
    const r = inputs[name].safeParse(raw);
    if (!r.success) throw new Error(`Invalid input: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    return r.data as z.infer<(typeof inputs)[K]>;
  }

  private dayLabel(dateISO: string) {
    return new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${dateISO}T00:00:00Z`));
  }

  /** Changes go through the confirmation gate; everything else runs straight away. */
  private async runTool(name: string, raw: unknown, actor: AuthUser, conversationId: string, turn: number, state: TurnState) {
    if (name === 'confirm_action') {
      const pending = await this.gate.take(conversationId, turn);
      return this.execute(pending.action, pending.args, actor, conversationId, state);
    }
    if (NEEDS_CONFIRMATION.has(name)) {
      const args = this.parse(name as 'request_visit' | 'cancel_booking' | 'accept_offered_time', raw);
      return this.gate.propose(conversationId, turn, name, args, await this.summarise(name, args, actor));
    }
    return this.execute(name, raw, actor, conversationId, state);
  }

  /** What the patient is asked to confirm. Also checks the booking is theirs before asking. */
  private async summarise(name: string, args: unknown, actor: AuthUser): Promise<string> {
    if (name === 'request_visit') {
      const a = args as z.infer<typeof inputs.request_visit>;
      const service = await this.prisma.service.findFirst({ where: { id: a.service_id, isActive: true }, select: { name: true } });
      if (!service) throw new Error('Unknown service id: use list_services');
      const doctor = a.doctor_id ? await this.prisma.doctor.findUnique({ where: { id: a.doctor_id }, select: { title: true, displayName: true } }) : null;
      return `Visit request: ${service.name}, ${this.dayLabel(a.date)}, ${DAY_PERIOD_LABELS[a.period].label.toLowerCase()}${doctor ? `, with ${doctorName(doctor)}` : ''}${a.notes ? `. Note: ${a.notes}` : ''}. The clinic then confirms the exact time.`;
    }
    if (name === 'cancel_booking') {
      const a = args as z.infer<typeof inputs.cancel_booking>;
      if (a.kind === 'visit_request') {
        const r = (await this.visitRequests.listMine(actor)).find((x) => x.id === a.id);
        if (!r) throw new Error('That request isn’t among this patient’s bookings: use my_bookings');
        return `Cancel visit request ${r.reference}: ${r.service.name}, ${this.dayLabel(r.date)} (${DAY_PERIOD_LABELS[r.period as DayPeriod].label.toLowerCase()}).`;
      }
      const appt = (await this.appointments.forPatient(actor.patientId!)).find((x) => x.id === a.id);
      if (!appt) throw new Error('That appointment isn’t among this patient’s bookings: use my_bookings');
      return `Cancel appointment ${appt.reference}: ${appt.service.name}, ${formatWhen(appt.startsAt)} with ${doctorName(appt.doctor)}.`;
    }
    const a = args as z.infer<typeof inputs.accept_offered_time>;
    const r = (await this.visitRequests.listMine(actor)).find((x) => x.id === a.request_id);
    const option = r?.offeredOptions.find((o) => o.doctorId === a.doctor_id && new Date(o.start).getTime() === new Date(a.start).getTime());
    if (!r || !option) throw new Error('That isn’t one of the times offered to this patient: use my_bookings');
    return `Confirm ${r.service.name} on ${formatWhen(new Date(option.start))} with ${option.doctorName}. This books the appointment straight away.`;
  }

  private async execute(name: string, raw: unknown, actor: AuthUser, conversationId: string, state: TurnState) {
    const tz = env().CLINIC_TIMEZONE;
    switch (name) {
      case 'list_services': {
        const services = await this.prisma.service.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } });
        return services.map((s) => ({
          id: s.id,
          name: s.name,
          duration_minutes: s.durationMinutes,
          from_price: formatINR(s.basePricePaise),
          bookable_online: s.isBookableOnline,
          summary: s.shortDescription,
        }));
      }
      case 'check_availability': {
        const i = this.parse(name, raw);
        const res = await this.availability.availability({ serviceId: i.service_id, doctorId: i.doctor_id, from: i.from_date, days: i.days ?? 7, preference: 'ANY' });
        if (res.doctors.length === 0) return { days: [], note: 'This treatment can’t be requested online yet. Ask the patient to call the clinic.' };
        const byDay = new Map<string, Set<DayPeriod>>();
        for (const s of res.slots) {
          const p = periodOfMinute(localMinuteOfDay(new Date(s.start), tz));
          (byDay.get(s.date) ?? byDay.set(s.date, new Set()).get(s.date)!).add(p);
        }
        const order: DayPeriod[] = ['MORNING', 'AFTERNOON', 'EVENING'];
        const days = [...byDay.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([date, ps]) => ({ date, label: this.dayLabel(date), periods: order.filter((p) => ps.has(p)).map((p) => ({ period: p, label: DAY_PERIOD_LABELS[p].label })) }));
        return {
          days,
          doctors: res.doctors.map((d) => ({ id: d.id, name: doctorName(d) })),
          ...(days.length ? {} : { note: 'No room on these days. Try later dates.', nearest: res.nearestAhead.slice(0, 3).map((s) => ({ date: s.date, label: formatWhen(new Date(s.start)) })) }),
        };
      }
      case 'request_visit': {
        const i = this.parse(name, raw);
        // The same request already open (a repeated confirmation, a retry) is not sent twice.
        const same = (await this.visitRequests.listMine(actor)).find(
          (r) => (r.status === 'PENDING' || r.status === 'ALTERNATIVES_OFFERED') && r.service.id === i.service_id && r.date === i.date && r.period === i.period,
        );
        if (same) return { reference: same.reference, status: same.status, already_requested: true };
        const r = await this.visitRequests.create(actor, { serviceId: i.service_id, doctorId: i.doctor_id, date: i.date, period: i.period, notes: i.notes });
        state.bookingsChanged = true;
        return { reference: r.reference, status: r.status, service: r.service.name, day: this.dayLabel(r.date), part_of_day: DAY_PERIOD_LABELS[r.period as DayPeriod].label };
      }
      case 'my_bookings': {
        const now = new Date();
        const [appointments, requests] = await Promise.all([this.appointments.forPatient(actor.patientId!), this.visitRequests.listMine(actor)]);
        return {
          upcoming_appointments: appointments
            .filter((a) => a.startsAt > now && ['PENDING', 'CONFIRMED'].includes(a.status))
            .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
            .map((a) => ({ id: a.id, reference: a.reference, status: a.status, when: formatWhen(a.startsAt), service: a.service.name, doctor: doctorName(a.doctor) })),
          open_requests: requests
            .filter((r) => r.status === 'PENDING' || r.status === 'ALTERNATIVES_OFFERED')
            .map((r) => ({
              id: r.id,
              reference: r.reference,
              status: r.status,
              service: r.service.name,
              day: this.dayLabel(r.date),
              part_of_day: DAY_PERIOD_LABELS[r.period as DayPeriod].label,
              clinic_message: r.clinicMessage,
              offered_times: r.offeredOptions.map((o) => ({ doctor_id: o.doctorId, start: o.start, label: formatWhen(new Date(o.start)), doctor: o.doctorName })),
            })),
        };
      }
      case 'accept_offered_time': {
        const i = this.parse(name, raw);
        const appt = await this.visitRequests.accept(actor, i.request_id, { doctorId: i.doctor_id, start: i.start });
        state.bookingsChanged = true;
        return { confirmed: true, appointment: appt };
      }
      case 'ask_for_other_times': {
        const i = this.parse(name, raw);
        const r = await this.visitRequests.reopen(actor, i.request_id, i.note);
        state.bookingsChanged = true;
        return { reference: r.reference, status: r.status };
      }
      case 'cancel_booking': {
        const i = this.parse(name, raw);
        if (i.kind === 'visit_request') {
          const r = await this.visitRequests.cancel(actor, i.id);
          state.bookingsChanged = true;
          return { reference: r.reference, status: r.status };
        }
        const a = await this.appointments.cancel(i.id, actor, i.reason ? `Patient (assistant): ${i.reason}` : 'Cancelled by the patient via the booking assistant');
        state.bookingsChanged = true;
        return { reference: a.reference, status: a.status };
      }
      case 'escalate_to_staff': {
        const i = this.parse(name, raw);
        state.escalated = true;
        const p = await this.prisma.patient.findUniqueOrThrow({ where: { id: actor.patientId! }, select: { id: true, patientCode: true, firstName: true, lastName: true } });
        await this.notifications.publishAdminEvent({
          type: i.urgency === 'EMERGENCY' ? 'ai.emergency' : 'ai.escalation',
          title: i.urgency === 'EMERGENCY' ? '⚠ Emergency raised in the patient portal' : 'Patient portal assistant needs a person',
          body: `${p.firstName} ${p.lastName} (${p.patientCode}) · ${i.summary.slice(0, 300)}`,
          link: `/admin/patients/${p.id}`,
        });
        return { escalated: true, clinic_phone: env().CLINIC_PHONE, conversation: conversationId };
      }
      default:
        throw new Error(`Unknown tool ${name}`);
    }
  }
}
