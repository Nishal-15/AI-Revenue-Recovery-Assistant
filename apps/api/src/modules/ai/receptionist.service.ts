import { HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { formatINR, localDateISO } from '@aesthetiq/shared';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { AppointmentsService } from '../appointments/appointments.service';
import { formatWhen, NotificationsService } from '../notifications/notifications.service';
import { AvailabilityService } from '../scheduling/availability.service';
import { ClaudeClient } from './claude.client';
import { RECEPTIONIST_SYSTEM, RECEPTIONIST_TOOLS } from './receptionist.prompt';

type Msg = Anthropic.Beta.BetaMessageParam;

const MAX_TOOL_ROUNDS = 8;
const MAX_TURNS = 40;

const inputs = {
  find_available_slots: z.object({
    service_id: z.string(),
    doctor_id: z.string().optional(),
    from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    days: z.number().int().min(1).max(14).optional(),
    preference: z.enum(['ANY', 'MORNING', 'AFTERNOON', 'EVENING']).optional(),
  }),
  request_booking: z.object({
    service_id: z.string(),
    doctor_id: z.string(),
    start: z.iso.datetime(),
    first_name: z.string().min(1).max(80),
    last_name: z.string().min(1).max(80),
    phone: z.string().regex(/^\+?[1-9]\d{7,14}$/),
    email: z.email().optional(),
    notes: z.string().max(1000).optional(),
    consent_to_contact: z.boolean(),
  }),
  lookup_appointment: z.object({ reference: z.string().max(20), phone: z.string().max(20) }),
  reschedule_appointment: z.object({ reference: z.string().max(20), phone: z.string().max(20), new_start: z.iso.datetime() }),
  save_callback_request: z.object({
    name: z.string().min(1).max(120),
    phone: z.string().regex(/^\+?[1-9]\d{7,14}$/),
    email: z.email().optional(),
    interest: z.string().max(200),
    preferred_time: z.string().max(100).optional(),
  }),
  escalate_to_staff: z.object({
    urgency: z.enum(['EMERGENCY', 'HIGH', 'NORMAL']),
    summary: z.string().max(2000),
    contact_phone: z.string().max(20).optional(),
  }),
};

const lastTen = (p: string) => p.replace(/\D/g, '').slice(-10);

export interface ReceptionistReply {
  conversationId: string;
  reply: string;
  booking?: { reference: string; status: string; when: string };
  escalated: boolean;
}

/**
 * AI receptionist: Claude with clinic tools in an append-only manual loop.
 * The transcript (including tool calls and thinking blocks) is persisted
 * verbatim so every follow-up request extends — never edits — the history.
 */
@Injectable()
export class ReceptionistService {
  private readonly logger = new Logger(ReceptionistService.name);

  constructor(
    private readonly claude: ClaudeClient,
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly appointments: AppointmentsService,
    private readonly notifications: NotificationsService,
  ) {}

  async chat(input: { conversationId?: string; message: string }, meta: { ip?: string }): Promise<ReceptionistReply> {
    if (!env().AI_RECEPTIONIST_ENABLED || !this.claude.enabled) {
      throw new HttpException({ code: 'AI_DISABLED', message: 'Our concierge is offline right now — please call or WhatsApp us.' }, 503);
    }
    const convo = input.conversationId
      ? await this.prisma.aiConversation.findUnique({ where: { id: input.conversationId } })
      : await this.prisma.aiConversation.create({ data: { messages: [], ip: meta.ip } });
    if (!convo) throw new NotFoundException('Conversation expired — please start a new chat');
    if (convo.turnCount >= MAX_TURNS) {
      return { conversationId: convo.id, reply: 'We’ve covered a lot! For anything else, our team is a WhatsApp message or call away.', escalated: convo.escalated };
    }

    const messages = convo.messages as unknown as Msg[];
    const clock = new Intl.DateTimeFormat('en-IN', { timeZone: env().CLINIC_TIMEZONE, dateStyle: 'full', timeStyle: 'short' }).format(new Date());
    messages.push({ role: 'user', content: `[Clinic time: ${clock} IST · today is ${localDateISO(new Date(), env().CLINIC_TIMEZONE)}]\n${input.message}` });

    const state: { booking?: ReceptionistReply['booking']; escalated: boolean } = { escalated: convo.escalated };
    let reply = '';

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const response = await this.claude.client.beta.messages.create({
        model: this.claude.model,
        max_tokens: 8000,
        system: [{ type: 'text', text: RECEPTIONIST_SYSTEM, cache_control: { type: 'ephemeral' } }],
        tools: RECEPTIONIST_TOOLS,
        messages,
        output_config: { effort: 'low' },
        betas: [ClaudeClient.FALLBACK_BETA],
        fallbacks: 'default',
      });
      messages.push({ role: 'assistant', content: response.content as Anthropic.Beta.BetaContentBlockParam[] });

      if (response.stop_reason === 'refusal') {
        reply = 'I’m not able to help with that here, but our team will be glad to — please call or WhatsApp the clinic.';
        break;
      }
      const toolUses = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
      if (response.stop_reason !== 'tool_use' || toolUses.length === 0) {
        reply = response.content
          .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
          .map((b) => b.text)
          .join('\n')
          .trim();
        break;
      }
      // Run every tool call from this turn and return all results in one user message.
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = await Promise.all(
        toolUses.map(async (t) => {
          try {
            const out = await this.runTool(t.name, t.input, convo.id, state);
            return { type: 'tool_result' as const, tool_use_id: t.id, content: JSON.stringify(out) };
          } catch (err) {
            const message = err instanceof HttpException ? JSON.stringify(err.getResponse()) : err instanceof Error ? err.message : 'Tool failed';
            return { type: 'tool_result' as const, tool_use_id: t.id, is_error: true, content: message.slice(0, 500) };
          }
        }),
      );
      messages.push({ role: 'user', content: results });
    }

    if (!reply) reply = 'Let me get a team member to help with this — they’ll reach out shortly.';
    await this.prisma.aiConversation.update({
      where: { id: convo.id },
      data: { messages: messages as unknown as Prisma.InputJsonValue, turnCount: { increment: 1 }, escalated: state.escalated },
    });
    return { conversationId: convo.id, reply, booking: state.booking, escalated: state.escalated };
  }

  private parse<K extends keyof typeof inputs>(name: K, raw: unknown): z.infer<(typeof inputs)[K]> {
    const r = inputs[name].safeParse(raw);
    if (!r.success) throw new Error(`Invalid input: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    return r.data as z.infer<(typeof inputs)[K]>;
  }

  private async verify(reference: string, phone: string) {
    const appt = await this.prisma.appointment.findUnique({
      where: { reference: reference.trim().toUpperCase() },
      include: { patient: true, service: true, doctor: true },
    });
    // Same error for "not found" and "phone mismatch" — no enumeration.
    if (!appt || lastTen(appt.patient.phone) !== lastTen(phone)) throw new Error('No appointment matches that reference and mobile number');
    return appt;
  }

  private async runTool(name: string, raw: unknown, conversationId: string, state: { booking?: ReceptionistReply['booking']; escalated: boolean }) {
    switch (name) {
      case 'list_services': {
        const services = await this.prisma.service.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } });
        return services.map((s) => ({
          id: s.id,
          name: s.name,
          category: s.category,
          duration_minutes: s.durationMinutes,
          from_price: formatINR(s.basePricePaise),
          bookable_online: s.isBookableOnline,
          summary: s.shortDescription,
        }));
      }
      case 'find_available_slots': {
        const i = this.parse(name, raw);
        const res = await this.availability.availability({
          serviceId: i.service_id,
          doctorId: i.doctor_id,
          from: i.from_date,
          days: i.days ?? 5,
          preference: i.preference ?? 'ANY',
        });
        const doctorName = new Map(res.doctors.map((d) => [d.id, `${d.title} ${d.displayName}`]));
        const pick = (res.recommended.length ? res.recommended : res.slots).slice(0, 8);
        const fmt = (s: { start: string; doctorId: string; reasons: string[] }) => ({
          start: s.start,
          label: formatWhen(new Date(s.start)),
          doctor_id: s.doctorId,
          doctor: doctorName.get(s.doctorId),
          why: s.reasons.slice(0, 1),
        });
        return pick.length
          ? { slots: pick.map(fmt) }
          : { slots: [], nearest_alternatives: res.nearestAhead.map(fmt), note: 'Requested days are full' };
      }
      case 'request_booking': {
        const i = this.parse(name, raw);
        if (!i.consent_to_contact) throw new Error('Ask the guest for consent to be contacted before booking');
        const appt = await this.appointments.book(
          {
            serviceId: i.service_id,
            doctorId: i.doctor_id,
            start: i.start,
            mode: 'IN_CLINIC',
            patient: { firstName: i.first_name, lastName: i.last_name, phone: i.phone, email: i.email },
            notes: i.notes,
            consentToContact: true,
            whatsappOptIn: true,
            source: 'AI_RECEPTIONIST',
          },
          undefined,
        );
        state.booking = { reference: appt.reference, status: appt.status, when: formatWhen(appt.startsAt) };
        await this.prisma.aiConversation.update({ where: { id: conversationId }, data: { patientId: appt.patientId } });
        return { reference: appt.reference, status: appt.status, when: state.booking.when, service: appt.service.name, doctor: appt.doctor.displayName };
      }
      case 'lookup_appointment': {
        const i = this.parse(name, raw);
        const a = await this.verify(i.reference, i.phone);
        return { reference: a.reference, status: a.status, when: formatWhen(a.startsAt), service: a.service.name, doctor: a.doctor.displayName, service_id: a.serviceId, doctor_id: a.doctorId };
      }
      case 'reschedule_appointment': {
        const i = this.parse(name, raw);
        const a = await this.verify(i.reference, i.phone);
        // Acts as the verified patient: ownership, cut-off and re-approval rules all apply.
        const actor: AuthUser = { id: 'ai-receptionist', role: 'PATIENT', patientId: a.patientId, sessionId: conversationId, mfaSatisfied: true };
        const updated = await this.appointments.reschedule(a.id, { start: i.new_start, reason: 'Rescheduled via AI concierge' }, actor);
        return { reference: updated.reference, status: updated.status, when: formatWhen(updated.startsAt) };
      }
      case 'save_callback_request': {
        const i = this.parse(name, raw);
        const lead = await this.prisma.lead.create({
          data: { name: i.name, phone: i.phone, email: i.email, source: 'ai-receptionist', interest: i.interest, message: i.preferred_time ? `Preferred time: ${i.preferred_time}` : undefined },
        });
        await this.prisma.aiConversation.update({ where: { id: conversationId }, data: { leadId: lead.id } });
        await this.notifications.publishAdminEvent({ type: 'lead.callback', title: `Callback requested · ${i.interest}`, body: i.name, link: '/admin/leads' });
        return { saved: true };
      }
      case 'escalate_to_staff': {
        const i = this.parse(name, raw);
        state.escalated = true;
        await this.notifications.publishAdminEvent({
          type: i.urgency === 'EMERGENCY' ? 'ai.emergency' : 'ai.escalation',
          title: i.urgency === 'EMERGENCY' ? '⚠ Emergency raised by AI concierge' : 'AI concierge needs a human',
          body: `${i.summary.slice(0, 300)}${i.contact_phone ? ` · ${i.contact_phone}` : ''}`,
          link: `/admin/ai/conversations/${conversationId}`,
        });
        return { escalated: true, emergency_line: env().CLINIC_PHONE || 'the clinic emergency line' };
      }
      default:
        throw new Error(`Unknown tool ${name}`);
    }
  }

  /** Staff view of a conversation (for escalations) — tool plumbing stripped. */
  async transcript(id: string) {
    const c = await this.prisma.aiConversation.findUniqueOrThrow({ where: { id } });
    const turns = (c.messages as unknown as Msg[]).flatMap((m) => {
      const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : (m.content as { type: string; text?: string }[]);
      const text = blocks.filter((b) => b.type === 'text' && b.text).map((b) => b.text).join('\n');
      return text ? [{ role: m.role, text }] : [];
    });
    return { id: c.id, createdAt: c.createdAt, escalated: c.escalated, patientId: c.patientId, leadId: c.leadId, turns };
  }

  recentEscalations() {
    return this.prisma.aiConversation.findMany({
      where: { escalated: true, updatedAt: { gte: new Date(Date.now() - 14 * 86_400_000) } },
      orderBy: { updatedAt: 'desc' },
      select: { id: true, updatedAt: true, patientId: true, leadId: true, turnCount: true },
    });
  }
}
