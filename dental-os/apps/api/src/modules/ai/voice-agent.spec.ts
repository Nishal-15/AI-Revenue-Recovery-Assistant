import { randomBytes } from 'node:crypto';

process.env.DATABASE_URL = 'postgresql://test';
process.env.JWT_ACCESS_SECRET = 'a'.repeat(48);
process.env.JWT_MFA_SECRET = 'b'.repeat(48);
process.env.FIELD_ENCRYPTION_KEY = randomBytes(32).toString('base64');
process.env.GEMINI_API_KEY = 'test-key';
process.env.AI_VOICE_AGENT_ENABLED = 'true';
process.env.AI_VOICE_MAX_CONCURRENT = '1';
process.env.CLINIC_TIMEZONE = 'Asia/Kolkata';

import type { LiveServerMessage } from '@google/genai';
import RedisMock from 'ioredis-mock';
import type { AuthUser } from '../../common/auth-user';
import { ConfirmationGate } from './confirmation-gate';
import { GeminiClient } from './gemini.client';
import { VOICE_AGENT_TOOLS } from './voice-agent.prompt';
import { VoiceAgentService, type VoiceEvent } from './voice-agent.service';

const staff: AuthUser = { id: 'staff1', role: 'RECEPTIONIST', sessionId: 's1', mfaSatisfied: true };
const tick = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

function setup(opts: { onFile?: boolean } = {}) {
  let onmessage: (m: LiveServerMessage) => void = () => undefined;
  const session = { sendToolResponse: jest.fn(), sendClientContent: jest.fn(), sendRealtimeInput: jest.fn(), close: jest.fn() };
  const gemini = new GeminiClient();
  jest.spyOn(gemini, 'liveConnect').mockImplementation(async (p) => {
    onmessage = p.callbacks!.onmessage!;
    return session as never;
  });

  const prisma = {
    patient: {
      findMany: jest.fn(async () => (opts.onFile === false ? [] : [{ id: 'p1', firstName: 'Asha', lastName: 'Raman', dateOfBirth: new Date('1990-04-12T00:00:00Z') }])),
      delete: jest.fn(),
    },
    aiConversation: { create: jest.fn(async () => ({ id: 'c1' })), update: jest.fn(async (_args: unknown) => ({})) },
    service: {
      findFirst: jest.fn(async () => ({ name: 'Consultation' })),
      findMany: jest.fn(async () => [{ id: 'svc1', name: 'Hygiene & Airflow Cleaning', durationMinutes: 45, basePricePaise: 350000, isBookableOnline: true }]),
    },
    doctor: { findUnique: jest.fn(async () => ({ title: 'Dr.', displayName: 'Meera Nair' })), findMany: jest.fn(async () => [{ id: 'd1', title: 'Dr.', displayName: 'Meera Nair' }]) },
  };
  const booked = { reference: 'AQ-123456', status: 'PENDING', startsAt: new Date('2026-12-07T04:30:00Z'), patientId: 'p1', service: { name: 'Consultation' }, doctor: { title: 'Dr.', displayName: 'Meera Nair' } };
  const appointments = { book: jest.fn(async () => booked), forPatient: jest.fn(async () => []), reschedule: jest.fn(), cancel: jest.fn() };
  const notifications = { publishAdminEvent: jest.fn(async () => undefined) };
  const redis = new RedisMock();
  const service = new VoiceAgentService(gemini, prisma as never, {} as never, appointments as never, { create: jest.fn() } as never, notifications as never, new ConfirmationGate(redis as never), redis as never);

  const events: VoiceEvent[] = [];
  const audio: Buffer[] = [];
  const transport = { sendAudio: (b: Buffer) => audio.push(b), sendEvent: (e: VoiceEvent) => events.push(e), close: jest.fn() };

  /** The model asks for one tool; returns what we answered. */
  const callTool = async (name: string, args: Record<string, unknown> = {}) => {
    session.sendToolResponse.mockClear();
    onmessage({ toolCall: { functionCalls: [{ id: `id_${name}`, name, args }] } } as LiveServerMessage);
    await tick();
    return session.sendToolResponse.mock.calls[0]![0].functionResponses[0].response as { result?: Record<string, unknown>; error?: string };
  };
  const callerSays = (text: string) => onmessage({ serverContent: { inputTranscription: { text } } } as LiveServerMessage);
  const agentSays = (text: string) => onmessage({ serverContent: { outputTranscription: { text }, turnComplete: true } } as LiveServerMessage);
  return { service, session, prisma, appointments, notifications, events, audio, transport, callTool, callerSays, agentSays };
}

const ticket = { userId: 'staff1', callerPhone: '+919876543210' };
const slot = { service_id: 'svc1', doctor_id: 'd1', start: '2026-12-07T04:30:00.000Z' };

describe('Voice booking agent', () => {
  it('declares every tool in the Live (OpenAPI) format', () => {
    for (const t of VOICE_AGENT_TOOLS) {
      expect(t).not.toHaveProperty('parametersJsonSchema');
      if (t.parameters) expect(t.parameters.type).toBe('OBJECT');
    }
  });

  it('issues one-time tickets', async () => {
    const { service } = setup();
    const { ticket: t } = await service.issueTicket(staff, '98765 43210');
    expect(await service.redeemTicket(t)).toEqual({ userId: 'staff1', callerPhone: '+919876543210' });
    expect(await service.redeemTicket(t)).toBeNull();
    expect(await service.redeemTicket('../../bad')).toBeNull();
  });

  it('shares nothing from the record until the date of birth matches', async () => {
    const s = setup();
    const call = await s.service.startCall(ticket, s.transport);
    const greeting = s.session.sendClientContent.mock.calls[0]![0].turns[0].parts[0].text as string;
    expect(greeting).toContain('matches a patient on file');
    expect(greeting).not.toContain('Asha');

    expect((await s.callTool('my_appointments')).error).toMatch(/not verified/);
    expect((await s.callTool('verify_caller', { date_of_birth: '1991-04-12' })).result).toMatchObject({ verified: false, attempts_left: 2 });
    // Verified: the upcoming appointments come back in the same answer (no chained call, no guessing).
    expect((await s.callTool('verify_caller', { date_of_birth: '1990-04-12' })).result).toEqual({ verified: true, first_name: 'Asha', upcoming_appointments: [], note: expect.stringMatching(/No upcoming/) });
    expect(s.appointments.forPatient).toHaveBeenCalledWith('p1');
    expect(s.prisma.aiConversation.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { patientId: 'p1' } });
    call!.hangUp();
  });

  it('books only after the caller says yes in a later turn', async () => {
    const s = setup();
    const call = await s.service.startCall(ticket, s.transport);
    s.callerSays('My date of birth is 12 April 1990');
    await s.callTool('verify_caller', { date_of_birth: '1990-04-12' });

    expect((await s.callTool('book_appointment', slot)).result).toMatchObject({ status: 'NEEDS_CONFIRMATION' });
    // The model tries to confirm in the same turn, without the caller answering.
    expect((await s.callTool('confirm_action')).error).toMatch(/Not confirmed yet/);
    expect(s.appointments.book).not.toHaveBeenCalled();

    s.agentSays('Consultation on Monday at ten. Shall I book it?');
    s.callerSays('Aamaa, book pannunga');
    const done = await s.callTool('confirm_action');
    expect(done.result).toMatchObject({ booked: true });
    expect(s.appointments.book).toHaveBeenCalledTimes(1);
    const [input, actor, opts] = s.appointments.book.mock.calls[0] as unknown as [Record<string, unknown>, AuthUser, { source: string }];
    expect(input).toMatchObject({ serviceId: 'svc1', doctorId: 'd1', source: 'PHONE' });
    expect(actor).toMatchObject({ role: 'PATIENT', patientId: 'p1' });
    expect(opts.source).toBe('PHONE');
    expect(s.events).toContainEqual(expect.objectContaining({ type: 'booked', reference: 'AQ-123456' }));
    // A second "yes" can't book twice.
    s.callerSays('yes');
    expect((await s.callTool('confirm_action')).error).toBeDefined();
    expect(s.appointments.book).toHaveBeenCalledTimes(1);
    call!.hangUp();
  });

  it('books a new caller with their name and the calling number', async () => {
    const s = setup({ onFile: false });
    const call = await s.service.startCall(ticket, s.transport);
    expect((await s.callTool('book_appointment', slot)).error).toMatch(/first and last name/);
    await s.callTool('book_appointment', { ...slot, first_name: 'Ravi', last_name: 'Kumar' });
    s.callerSays('haan ji');
    await s.callTool('confirm_action');
    const [input, actor] = s.appointments.book.mock.calls[0] as unknown as [Record<string, unknown>, AuthUser | undefined];
    expect(input).toMatchObject({ source: 'PHONE', patient: { firstName: 'Ravi', lastName: 'Kumar', phone: '+919876543210' } });
    expect(actor).toBeUndefined();
    call!.hangUp();
  });

  it('streams audio both ways, saves only the text transcript, and limits concurrent calls', async () => {
    const s = setup();
    const call = await s.service.startCall(ticket, s.transport);
    call!.audio(Buffer.alloc(640));
    expect(s.session.sendRealtimeInput).toHaveBeenCalledWith({ audio: { data: expect.any(String), mimeType: 'audio/pcm;rate=16000' } });

    const busy = setup();
    expect(await s.service.startCall(ticket, busy.transport)).toBeNull();
    expect(busy.events).toContainEqual({ type: 'ended', reason: 'busy' });

    s.callerSays('Hello, I want a cleaning');
    s.agentSays('Sure, which day suits you?');
    call!.hangUp();
    await tick();
    const saved = (s.prisma.aiConversation.update.mock.calls.at(-1) as unknown[])[0] as { data: { messages: { role: string; parts: { text: string }[] }[]; turnCount: number } };
    const texts = saved.data.messages.map((m) => `${m.role}: ${m.parts[0]!.text}`);
    expect(texts).toEqual(expect.arrayContaining(['user: Hello, I want a cleaning', 'model: Sure, which day suits you?']));
    expect(texts[0]).toMatch(/ending 3210/);
    expect(JSON.stringify(saved.data.messages)).not.toContain('+919876543210');
    expect(s.events).toContainEqual({ type: 'ended', reason: 'caller_hung_up' });
  });

  it('accepts a time without a time zone (clinic time) and names instead of ids', async () => {
    const s = setup();
    const call = await s.service.startCall(ticket, s.transport);
    const kickoff = s.session.sendClientContent.mock.calls[0]![0].turns[0].parts[0].text as string;
    expect(kickoff).toContain('svc1 · Hygiene & Airflow Cleaning'); // treatments come with the call, no lookup needed
    await s.callTool('verify_caller', { date_of_birth: '1990-04-12' });
    const r = await s.callTool('book_appointment', { service_id: 'Hygiene & Airflow Cleaning', doctor_id: 'Dr. Meera Nair', start: '2026-12-07T17:30' });
    expect(r.result).toMatchObject({ status: 'NEEDS_CONFIRMATION' });
    s.callerSays('yes');
    await s.callTool('confirm_action');
    expect((s.appointments.book.mock.calls[0] as unknown[])[0]).toMatchObject({ serviceId: 'svc1', doctorId: 'd1', start: '2026-12-07T17:30:00+05:30' });
    call!.hangUp();
  });

  it('asks for the last name when a new caller gives only one name', async () => {
    const s = setup({ onFile: false });
    const call = await s.service.startCall(ticket, s.transport);
    expect((await s.callTool('book_appointment', { ...slot, first_name: 'Nishal' })).error).toMatch(/last name/);
    call!.hangUp();
  });

  it('transfers to reception and alerts the clinic', async () => {
    const s = setup();
    const call = await s.service.startCall(ticket, s.transport);
    const r = await s.callTool('transfer_to_reception', { urgency: 'EMERGENCY', summary: 'Severe swelling since morning' });
    expect(r.result).toMatchObject({ transferring: true });
    expect(s.notifications.publishAdminEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'ai.emergency' }));
    expect(s.events).toContainEqual(expect.objectContaining({ type: 'transfer', urgency: 'EMERGENCY' }));
    call!.hangUp();
  });
});
