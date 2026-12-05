import { Inject, Injectable, Logger } from '@nestjs/common';
import { EndSensitivity, Modality, StartSensitivity, type LiveServerMessage, type Session } from '@google/genai';
import { doctorName, formatINR, localDateISO, normalizePhone } from '@aesthetiq/shared';
import type { Prisma } from '@prisma/client';
import Redis from 'ioredis';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { REDIS } from '../../redis/redis.module';
import { AppointmentsService } from '../appointments/appointments.service';
import { formatWhen, NotificationsService } from '../notifications/notifications.service';
import { PatientsService } from '../patients/patients.service';
import { AvailabilityService } from '../scheduling/availability.service';
import { ConfirmationGate } from './confirmation-gate';
import { GeminiClient } from './gemini.client';
import { VOICE_AGENT_SYSTEM, VOICE_AGENT_TOOLS } from './voice-agent.prompt';

export const VOICE_CHANNEL = 'voice';
const TICKET_TTL_SECONDS = 60;
const MAX_VERIFY_ATTEMPTS = 3;
const ticketKey = (t: string) => `ai:voice-ticket:${t}`;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Tools that change something: they only prepare, and run after the caller's yes (ConfirmationGate). */
const NEEDS_CONFIRMATION = new Set(['book_appointment', 'reschedule_appointment', 'cancel_appointment']);

/** The model sometimes drops the time zone; a bare date-time is clinic time (IST). */
const clinicTime = z.preprocess((v) => {
  if (typeof v !== 'string') return v;
  const t = v.trim().replace(' ', 'T');
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2})?(\.\d+)?$/.exec(t);
  return m ? `${m[1]}${m[2] ?? ':00'}+05:30` : t;
}, z.iso.datetime({ offset: true }));

const inputs = {
  verify_caller: z.object({ date_of_birth: isoDate.optional(), full_name: z.string().trim().max(160).optional() }),
  find_available_slots: z.object({
    service_id: z.string().max(40),
    from_date: isoDate,
    preference: z.enum(['ANY', 'MORNING', 'AFTERNOON', 'EVENING']).optional(),
    doctor_id: z.string().max(40).optional(),
  }),
  book_appointment: z.object({
    service_id: z.string().max(40),
    doctor_id: z.string().max(40),
    start: clinicTime,
    first_name: z.string().trim().min(1).max(80).optional(),
    last_name: z.string().trim().min(1).max(80).optional(),
    notes: z.string().trim().max(500).optional(),
  }),
  reschedule_appointment: z.object({ appointment_id: z.string().max(40), new_start: clinicTime }),
  cancel_appointment: z.object({ appointment_id: z.string().max(40), reason: z.string().trim().max(300).optional() }),
  transfer_to_reception: z.object({ urgency: z.enum(['EMERGENCY', 'HIGH', 'NORMAL']), summary: z.string().trim().max(1000) }),
};

export interface VoiceTicket {
  /** Staff member who started the test call (Phase 1: calls are started from the portal). */
  userId: string;
  callerPhone: string;
}

/** Something the browser (or, later, the phone bridge) should show or do. */
export type VoiceEvent =
  | { type: 'ready'; conversationId: string; callerOnFile: boolean }
  | { type: 'caller'; text: string }
  | { type: 'agent'; text: string }
  | { type: 'turn_end' }
  | { type: 'interrupted' }
  | { type: 'action'; name: string; ok: boolean; detail?: string }
  | { type: 'booked'; reference: string; status: string; when: string }
  | { type: 'transfer'; urgency: string; summary: string }
  | { type: 'ended'; reason: string };

/** The transport the call runs over: a browser WebSocket now, a telephony stream later. */
export interface VoiceTransport {
  sendAudio(pcm24k: Buffer): void;
  sendEvent(e: VoiceEvent): void;
  close(): void;
}

interface Candidate {
  id: string;
  firstName: string;
  lastName: string;
  dateOfBirth: Date | null;
}

/** Per-call state the tools read and update. */
interface CallState {
  conversationId: string;
  /** Active treatments, loaded once at the start of the call. */
  services: { id: string; name: string; durationMinutes: number; basePricePaise: number; isBookableOnline: boolean }[];
  /** Active doctors (id and name), for matching a doctor named instead of an id. */
  doctors: { id: string; title: string | null; displayName: string }[];
  callerPhone: string;
  candidates: Candidate[];
  verifiedPatientId?: string;
  verifyAttempts: number;
  /** Counts caller utterances; the confirmation gate needs a new one between "prepare" and "confirm". */
  callerTurn: number;
  escalated: boolean;
  endRequested: boolean;
}

const normName = (n: string) => n.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Voice booking agent: caller identification, the clinic tools, tickets, and the live call loop.
 * Tools act through the same services as the portal and website, so every booking rule applies.
 * Bookings wait for staff approval (PENDING, source PHONE). Only text transcripts are kept; audio
 * is streamed through and never stored.
 */
@Injectable()
export class VoiceAgentService {
  private readonly logger = new Logger(VoiceAgentService.name);
  private active = 0;

  constructor(
    private readonly gemini: GeminiClient,
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly appointments: AppointmentsService,
    private readonly patients: PatientsService,
    private readonly notifications: NotificationsService,
    private readonly gate: ConfirmationGate,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  get enabled() {
    return env().AI_VOICE_AGENT_ENABLED && this.gemini.enabled;
  }

  get activeCalls() {
    return this.active;
  }

  /** One-time, 60-second ticket that lets the browser open the call socket (no token in the URL). */
  async issueTicket(user: AuthUser, callerPhone: string): Promise<{ ticket: string; expiresIn: number }> {
    const phone = normalizePhone(callerPhone);
    if (!phone) throw new Error('Invalid phone number');
    const ticket = randomBytes(24).toString('base64url');
    const value: VoiceTicket = { userId: user.id, callerPhone: phone };
    await this.redis.set(ticketKey(ticket), JSON.stringify(value), 'EX', TICKET_TTL_SECONDS);
    return { ticket, expiresIn: TICKET_TTL_SECONDS };
  }

  async redeemTicket(ticket: string): Promise<VoiceTicket | null> {
    if (!/^[\w-]{20,64}$/.test(ticket)) return null;
    const res = await this.redis.multi().get(ticketKey(ticket)).del(ticketKey(ticket)).exec();
    const raw = res?.[0]?.[1];
    return typeof raw === 'string' ? (JSON.parse(raw) as VoiceTicket) : null;
  }

  /**
   * Runs one call until either side hangs up, the time limit passes, or the agent ends it.
   * Returns the handlers the transport feeds caller audio and text into.
   */
  async startCall(ticket: VoiceTicket, transport: VoiceTransport) {
    const e = env();
    if (this.active >= e.AI_VOICE_MAX_CONCURRENT) {
      transport.sendEvent({ type: 'ended', reason: 'busy' });
      transport.close();
      return null;
    }
    this.active++;

    // All lookups at once: every round trip here delays the greeting.
    const [candidates, convo, services, doctors] = await Promise.all([
      this.prisma.patient.findMany({
        where: { deletedAt: null, OR: [{ phoneE164: ticket.callerPhone }, { phone: ticket.callerPhone }] },
        select: { id: true, firstName: true, lastName: true, dateOfBirth: true },
        orderBy: { createdAt: 'asc' },
        take: 5,
      }),
      this.prisma.aiConversation.create({ data: { channel: VOICE_CHANNEL, messages: [] } }),
      this.prisma.service.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
        select: { id: true, name: true, durationMinutes: true, basePricePaise: true, isBookableOnline: true },
      }),
      this.prisma.doctor.findMany({ select: { id: true, title: true, displayName: true } }),
    ]);
    const state: CallState = {
      conversationId: convo.id,
      services,
      doctors,
      callerPhone: ticket.callerPhone,
      candidates,
      verifyAttempts: 0,
      callerTurn: 0,
      escalated: false,
      endRequested: false,
    };
    const transcript: { role: 'user' | 'model'; text: string }[] = [
      { role: 'user', text: `[Phone call · caller number ending ${ticket.callerPhone.slice(-4)} · ${candidates.length ? 'number on file' : 'number not on file'} · test call started by staff ${ticket.userId}]` },
    ];
    let callerText = '';
    let agentText = '';
    let callerSpeaking = false;
    let closed = false;
    let session: Session | undefined;
    const timers: NodeJS.Timeout[] = [];

    const flush = () => {
      if (callerText.trim()) transcript.push({ role: 'user', text: callerText.trim() });
      if (agentText.trim()) transcript.push({ role: 'model', text: agentText.trim() });
      callerText = '';
      agentText = '';
    };

    const finish = async (reason: string) => {
      if (closed) return;
      closed = true;
      timers.forEach(clearTimeout);
      this.active--;
      flush();
      try {
        session?.close();
      } catch {
        /* already closed */
      }
      transport.sendEvent({ type: 'ended', reason });
      transport.close();
      await this.prisma.aiConversation
        .update({
          where: { id: state.conversationId },
          data: {
            messages: transcript.map((t) => ({ role: t.role, parts: [{ text: t.text }] })) as unknown as Prisma.InputJsonValue,
            turnCount: state.callerTurn,
            escalated: state.escalated,
            patientId: state.verifiedPatientId,
          },
        })
        .catch((err) => this.logger.warn(`Voice transcript not saved: ${String(err)}`));
      this.logger.log(`Voice call ${state.conversationId} ended (${reason}) after ${state.callerTurn} caller turns`);
    };

    const onToolCall = async (calls: { id?: string; name?: string; args?: Record<string, unknown> }[]) => {
      const functionResponses = [];
      for (const c of calls) {
        const name = c.name ?? '';
        try {
          const result = await this.runTool(name, c.args ?? {}, state, transport);
          functionResponses.push({ id: c.id, name, response: { result } });
          if (name !== 'end_call') transport.sendEvent({ type: 'action', name, ok: true });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          functionResponses.push({ id: c.id, name, response: { error: message } });
          this.logger.warn(`Voice call ${state.conversationId}: ${name} failed: ${message.slice(0, 300)}`);
          transport.sendEvent({ type: 'action', name, ok: false, detail: message.slice(0, 200) });
        }
      }
      if (!closed) session?.sendToolResponse({ functionResponses });
    };

    const onMessage = (m: LiveServerMessage) => {
      if (closed) return;
      if (m.toolCall?.functionCalls?.length) {
        void onToolCall(m.toolCall.functionCalls);
        return;
      }
      if (m.goAway) this.logger.warn(`Gemini Live will close call ${state.conversationId} soon`);
      const sc = m.serverContent;
      if (!sc) return;
      if (sc.inputTranscription?.text) {
        if (!callerSpeaking) {
          // A new caller utterance: what the agent said before it is complete.
          if (agentText.trim()) {
            transcript.push({ role: 'model', text: agentText.trim() });
            agentText = '';
          }
          callerSpeaking = true;
          state.callerTurn++;
        }
        callerText += sc.inputTranscription.text;
        transport.sendEvent({ type: 'caller', text: sc.inputTranscription.text });
      }
      for (const part of sc.modelTurn?.parts ?? []) {
        if (part.inlineData?.data) transport.sendAudio(Buffer.from(part.inlineData.data, 'base64'));
      }
      if (sc.outputTranscription?.text) {
        if (callerSpeaking) {
          if (callerText.trim()) transcript.push({ role: 'user', text: callerText.trim() });
          callerText = '';
          callerSpeaking = false;
        }
        agentText += sc.outputTranscription.text;
        transport.sendEvent({ type: 'agent', text: sc.outputTranscription.text });
      }
      if (sc.interrupted) transport.sendEvent({ type: 'interrupted' });
      if (sc.turnComplete) {
        callerSpeaking = false;
        flush();
        transport.sendEvent({ type: 'turn_end' });
        // The agent said goodbye (or handed over): give the caller's speaker a moment to finish playing.
        if (state.endRequested) timers.push(setTimeout(() => void finish(state.escalated ? 'transferred' : 'agent_ended'), 1500));
      }
    };

    const clock = new Intl.DateTimeFormat('en-IN', { timeZone: e.CLINIC_TIMEZONE, dateStyle: 'full', timeStyle: 'short' }).format(new Date());
    try {
      session = await this.gemini.liveConnect({
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: VOICE_AGENT_SYSTEM,
          tools: [{ functionDeclarations: VOICE_AGENT_TOOLS }],
          // Only the clinic's languages (otherwise English said with an Indian accent can come out in
          // Telugu or Malayalam letters), plus the clinic's own words.
          inputAudioTranscription: {
            languageCodes: ['ta-IN', 'en-IN', 'hi-IN'],
            customVocabulary: ['Aesthetiq Foundation', 'Aria', ...services.map((x) => x.name), ...doctors.map((d) => d.displayName)].slice(0, 100),
          },
          outputAudioTranscription: {},
          thinkingConfig: { thinkingBudget: e.GEMINI_LIVE_THINKING_BUDGET },
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: e.GEMINI_LIVE_VOICE } } },
          contextWindowCompression: { slidingWindow: {} },
          // A phone call needs quick turn-taking: notice speech at once and answer after ~0.5 s of silence
          // (the default waits longer). Short pauses mid-sentence still don't cut the caller off.
          realtimeInputConfig: {
            automaticActivityDetection: {
              startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
              endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
              prefixPaddingMs: 100,
              silenceDurationMs: e.AI_VOICE_SILENCE_MS,
            },
          },
        },
        callbacks: {
          onmessage: onMessage,
          onerror: (err) => {
            this.logger.warn(`Gemini Live error on call ${state.conversationId}: ${err.message}`);
            void finish('ai_error');
          },
          onclose: () => void finish('ai_closed'),
        },
      });
    } catch (err) {
      this.logger.warn(`Gemini Live connect failed: ${String(err)}`);
      await finish('ai_unavailable');
      return null;
    }

    // Kick off the greeting. Only whether the number is on file is shared, never a name.
    session.sendClientContent({
      turns: [
        {
          role: 'user',
          parts: [
            {
              text: `[The call has connected. Clinic time: ${clock} IST · today is ${localDateISO(new Date(), e.CLINIC_TIMEZONE)}. Caller ID: ${
                candidates.length
                  ? `matches ${candidates.length === 1 ? 'a patient' : `${candidates.length} patients (a family number)`} on file — verify with their date of birth before sharing anything`
                  : 'NOT on file — this is a new caller. Do not ask for a date of birth; just help them book and take their name'
              }. Treatments (id · name · from price · minutes): ${services
                .map((x) => `${x.id} · ${x.name} · ${formatINR(x.basePricePaise)} · ${x.durationMinutes}${x.isBookableOnline ? '' : ' · not bookable by phone'}`)
                .join('; ')}. Use these ids directly; no need to call list_services. Greet the caller now.]`,
            },
          ],
        },
      ],
      turnComplete: true,
    });

    const limitMs = e.AI_VOICE_MAX_CALL_SECONDS * 1000;
    timers.push(
      setTimeout(() => {
        if (closed) return;
        // Native-audio models take mid-call text as realtime input (client content only seeds the start).
        session?.sendRealtimeInput({ text: '[System: about one minute of call time is left. Finish the current step, then offer to transfer to reception or say goodbye.]' });
      }, Math.max(limitMs - 60_000, 30_000)),
      setTimeout(() => void finish('time_limit'), limitMs),
    );
    transport.sendEvent({ type: 'ready', conversationId: state.conversationId, callerOnFile: candidates.length > 0 });

    return {
      conversationId: state.conversationId,
      /** 16 kHz, 16-bit mono PCM from the caller. */
      audio: (pcm16k: Buffer) => {
        if (closed || !session || pcm16k.length === 0) return;
        session.sendRealtimeInput({ audio: { data: pcm16k.toString('base64'), mimeType: 'audio/pcm;rate=16000' } });
      },
      /** Typed input (test page, or when the line is too noisy). */
      text: (message: string) => {
        if (closed || !session) return;
        const t = message.trim().slice(0, 500);
        if (!t) return;
        flush();
        state.callerTurn++;
        transcript.push({ role: 'user', text: t });
        session.sendRealtimeInput({ text: t });
      },
      hangUp: () => void finish('caller_hung_up'),
    };
  }

  private parse<K extends keyof typeof inputs>(name: K, raw: unknown): z.infer<(typeof inputs)[K]> {
    const r = inputs[name].safeParse(raw);
    if (!r.success) throw new Error(`Invalid input: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    return r.data as z.infer<(typeof inputs)[K]>;
  }

  /** Acts as the verified patient, so ownership and the 4-hour change cut-off apply. */
  private patientActor(patientId: string, conversationId: string): AuthUser {
    return { id: 'ai-voice-agent', role: 'PATIENT', patientId, sessionId: conversationId, mfaSatisfied: true };
  }

  private requireVerified(state: CallState): string {
    if (!state.verifiedPatientId) throw new Error('The caller is not verified yet. Ask for their date of birth and call verify_caller.');
    return state.verifiedPatientId;
  }

  private async upcoming(patientId: string) {
    const now = new Date();
    const list = (await this.appointments.forPatient(patientId))
      .filter((a) => a.startsAt > now && ['PENDING', 'CONFIRMED'].includes(a.status))
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
      .slice(0, 5)
      .map((a) => ({ appointment_id: a.id, when: formatWhen(a.startsAt), treatment: a.service.name, doctor: doctorName(a.doctor), status: a.status === 'PENDING' ? 'waiting for the clinic to confirm' : 'confirmed' }));
    return list.length ? { upcoming_appointments: list } : { upcoming_appointments: [], note: 'No upcoming appointments. Offer to book one.' };
  }

  /** The model sometimes passes a name ("Hygiene & Airflow Cleaning", "Dr. Sandosh") where an id belongs. */
  private resolveIds(raw: unknown, state: CallState): unknown {
    if (!raw || typeof raw !== 'object') return raw;
    const a = { ...(raw as Record<string, unknown>) };
    const norm = (t: string) => t.toLowerCase().replace(/^dr\.?\s*/, '').replace(/[^a-z0-9]+/g, ' ').trim();
    if (typeof a.service_id === 'string' && !state.services.some((x) => x.id === a.service_id)) {
      const n = norm(a.service_id);
      const hit = state.services.find((x) => norm(x.name) === n) ?? state.services.find((x) => norm(x.name).includes(n) || n.includes(norm(x.name)));
      if (hit) a.service_id = hit.id;
    }
    if (typeof a.doctor_id === 'string' && !state.doctors.some((d) => d.id === a.doctor_id)) {
      const n = norm(a.doctor_id);
      const hit = state.doctors.find((d) => norm(d.displayName) === n) ?? state.doctors.find((d) => norm(d.displayName).includes(n) || n.includes(norm(d.displayName)));
      if (hit) a.doctor_id = hit.id;
    }
    return a;
  }

  /** Changes go through the confirmation gate; everything else runs straight away. */
  async runTool(name: string, raw: unknown, state: CallState, transport: VoiceTransport): Promise<unknown> {
    raw = this.resolveIds(raw, state);
    if (name === 'confirm_action') {
      const pending = await this.gate.take(state.conversationId, state.callerTurn);
      return this.execute(pending.action, pending.args, state, transport);
    }
    if (NEEDS_CONFIRMATION.has(name)) {
      const args = this.parse(name as 'book_appointment' | 'reschedule_appointment' | 'cancel_appointment', raw);
      return this.gate.propose(state.conversationId, state.callerTurn, name, args, await this.summarise(name, args, state));
    }
    return this.execute(name, raw, state, transport);
  }

  /** What the caller is asked to confirm. Also checks the request is allowed before asking. */
  private async summarise(name: string, args: unknown, state: CallState): Promise<string> {
    if (name === 'book_appointment') {
      const a = args as z.infer<typeof inputs.book_appointment>;
      const [service, doctor] = await Promise.all([
        this.prisma.service.findFirst({ where: { id: a.service_id, isActive: true }, select: { name: true } }),
        this.prisma.doctor.findUnique({ where: { id: a.doctor_id }, select: { title: true, displayName: true } }),
      ]);
      if (!service || !doctor) throw new Error('Unknown treatment or doctor: use list_services and find_available_slots');
      let who: string;
      if (state.verifiedPatientId) who = 'for the verified caller';
      else if (a.first_name && a.last_name) who = `for ${a.first_name} ${a.last_name} (new patient)`;
      else if (a.first_name) throw new Error('A last name is needed for a new patient. Ask once for their last name (an initial is fine), then call book_appointment again.');
      else throw new Error('Verify the caller first (verify_caller), or for someone new ask for their first and last name.');
      return `${service.name} with ${doctorName(doctor)}, ${formatWhen(new Date(a.start))}, ${who}. The clinic confirms it by WhatsApp or SMS.`;
    }
    const patientId = this.requireVerified(state);
    const id = (args as { appointment_id: string }).appointment_id;
    const appt = (await this.appointments.forPatient(patientId)).find((x) => x.id === id);
    if (!appt) throw new Error('That appointment isn’t among this caller’s bookings: use my_appointments');
    if (name === 'reschedule_appointment') {
      const a = args as z.infer<typeof inputs.reschedule_appointment>;
      return `Move ${appt.service.name} from ${formatWhen(appt.startsAt)} to ${formatWhen(new Date(a.new_start))}. The clinic confirms the new time.`;
    }
    return `Cancel ${appt.service.name} on ${formatWhen(appt.startsAt)} with ${doctorName(appt.doctor)}.`;
  }

  private async execute(name: string, raw: unknown, state: CallState, transport: VoiceTransport): Promise<unknown> {
    switch (name) {
      case 'verify_caller': {
        const i = this.parse(name, raw);
        if (state.verifiedPatientId) return { verified: true, note: 'Already verified' };
        if (state.candidates.length === 0) return { verified: false, note: 'No patient record has this phone number. Treat the caller as new: ask for first and last name when booking.' };
        if (state.verifyAttempts >= MAX_VERIFY_ATTEMPTS) return { verified: false, note: 'Too many attempts. Offer to transfer the call to reception.' };
        state.verifyAttempts++;
        const withDob = state.candidates.filter((c) => c.dateOfBirth);
        let match: Candidate | undefined;
        if (i.date_of_birth) match = withDob.find((c) => c.dateOfBirth!.toISOString().slice(0, 10) === i.date_of_birth);
        // Name check only for records without a date of birth on file.
        if (!match && i.full_name) {
          const said = normName(i.full_name);
          match = state.candidates.find((c) => !c.dateOfBirth && said === normName(`${c.firstName} ${c.lastName}`));
        }
        if (!match) {
          const left = MAX_VERIFY_ATTEMPTS - state.verifyAttempts;
          const noDob = state.candidates.some((c) => !c.dateOfBirth);
          return { verified: false, attempts_left: left, ...(noDob && !i.full_name ? { note: 'A record with this number has no date of birth on file: ask for the full name instead.' } : {}) };
        }
        state.verifiedPatientId = match.id;
        await this.prisma.aiConversation.update({ where: { id: state.conversationId }, data: { patientId: match.id } });
        // Returned together so the agent never needs a second, chained call (and never guesses).
        return { verified: true, first_name: match.firstName, ...(await this.upcoming(match.id)) };
      }
      case 'list_services':
        return state.services.map((s) => ({ id: s.id, name: s.name, duration_minutes: s.durationMinutes, from_price: formatINR(s.basePricePaise), bookable_by_phone: s.isBookableOnline }));
      case 'find_available_slots': {
        const i = this.parse(name, raw);
        const res = await this.availability.availability({ serviceId: i.service_id, doctorId: i.doctor_id, from: i.from_date, days: 5, preference: i.preference ?? 'ANY' });
        if (res.doctors.length === 0) return { slots: [], note: 'This treatment can’t be booked by phone. Offer to transfer to reception.' };
        const names = new Map(res.doctors.map((d) => [d.id, doctorName(d)]));
        const fmt = (s: { start: string; doctorId: string }) => ({ start: s.start, when: formatWhen(new Date(s.start)), doctor_id: s.doctorId, doctor: names.get(s.doctorId) });
        const pick = (res.recommended.length ? res.recommended : res.slots).slice(0, 5);
        return pick.length ? { slots: pick.map(fmt) } : { slots: [], nearest: res.nearestAhead.slice(0, 3).map(fmt), note: 'Those days are full' };
      }
      case 'book_appointment': {
        const i = this.parse(name, raw);
        const common = { serviceId: i.service_id, doctorId: i.doctor_id, start: i.start, mode: 'IN_CLINIC' as const, notes: i.notes, consentToContact: true as const, whatsappOptIn: true, source: 'PHONE' as const };
        let appt;
        if (state.verifiedPatientId) {
          appt = await this.appointments.book(common, this.patientActor(state.verifiedPatientId, state.conversationId), { source: 'PHONE' });
        } else if (i.first_name && i.last_name) {
          const patient = { firstName: i.first_name, lastName: i.last_name, phone: state.callerPhone };
          if (state.candidates.length === 0) {
            // A new number: the booking creates the patient (and a lead) in one transaction.
            appt = await this.appointments.book({ ...common, patient, utm: { source: 'ai-phone' } }, undefined);
          } else {
            // A family member on a number already on file: a separate patient record.
            const created = await this.patients.create({ ...patient, gender: 'UNDISCLOSED' } as Parameters<PatientsService['create']>[0]);
            try {
              appt = await this.appointments.book(common, this.patientActor(created.id, state.conversationId), { source: 'PHONE' });
            } catch (err) {
              await this.prisma.patient.delete({ where: { id: created.id } }).catch(() => undefined);
              throw err;
            }
          }
          state.verifiedPatientId ??= appt.patientId; // they can now ask about the booking they just made
          state.candidates.push({ id: appt.patientId, firstName: i.first_name, lastName: i.last_name, dateOfBirth: null });
        } else {
          throw new Error('Verify the caller first, or ask a new caller for their first and last name.');
        }
        const when = formatWhen(appt.startsAt);
        transport.sendEvent({ type: 'booked', reference: appt.reference, status: appt.status, when });
        return { booked: true, status: appt.status === 'PENDING' ? 'requested — the clinic confirms it' : 'confirmed', when, treatment: appt.service.name, doctor: doctorName(appt.doctor) };
      }
      case 'my_appointments':
        return this.upcoming(this.requireVerified(state));
      case 'reschedule_appointment': {
        const i = this.parse(name, raw);
        const patientId = this.requireVerified(state);
        const a = await this.appointments.reschedule(i.appointment_id, { start: i.new_start, reason: 'Rescheduled by phone (AI voice agent)' }, this.patientActor(patientId, state.conversationId));
        return { moved: true, when: formatWhen(a.startsAt), status: 'waiting for the clinic to confirm' };
      }
      case 'cancel_appointment': {
        const i = this.parse(name, raw);
        const patientId = this.requireVerified(state);
        await this.appointments.cancel(i.appointment_id, this.patientActor(patientId, state.conversationId), i.reason ? `By phone: ${i.reason}` : 'Cancelled by phone (AI voice agent)');
        return { cancelled: true };
      }
      case 'transfer_to_reception': {
        const i = this.parse(name, raw);
        state.escalated = true;
        state.endRequested = true;
        await this.notifications.publishAdminEvent({
          type: i.urgency === 'EMERGENCY' ? 'ai.emergency' : 'ai.escalation',
          title: i.urgency === 'EMERGENCY' ? '⚠ Emergency on a phone call' : 'Phone call needs reception',
          body: `Caller ending ${state.callerPhone.slice(-4)} · ${i.summary.slice(0, 300)}`,
          link: `/admin/ai/conversations/${state.conversationId}`,
        });
        transport.sendEvent({ type: 'transfer', urgency: i.urgency, summary: i.summary.slice(0, 300) });
        return { transferring: true, say: 'Tell the caller you are connecting them to reception now.' };
      }
      case 'end_call':
        state.endRequested = true;
        return { ending: true };
      default:
        throw new Error(`Unknown tool ${name}`);
    }
  }
}
