import { randomBytes } from 'node:crypto';

process.env.DATABASE_URL = 'postgresql://test';
process.env.JWT_ACCESS_SECRET = 'a'.repeat(48);
process.env.JWT_MFA_SECRET = 'b'.repeat(48);
process.env.FIELD_ENCRYPTION_KEY = randomBytes(32).toString('base64');
process.env.GEMINI_API_KEY = 'test-key';
process.env.AI_PORTAL_ASSISTANT_ENABLED = 'true';
process.env.CLINIC_TIMEZONE = 'Asia/Kolkata';

import { ForbiddenException } from '@nestjs/common';
import type { Content } from '@google/genai';
import RedisMock from 'ioredis-mock';
import { ConfirmationGate } from './confirmation-gate';
import type { AuthUser } from '../../common/auth-user';
import { GeminiClient, plainText, recentTurns } from './gemini.client';
import { PORTAL_ASSISTANT_TOOLS } from './portal-assistant.prompt';
import { PortalAssistantService } from './portal-assistant.service';

const patient: AuthUser = { id: 'u1', role: 'PATIENT', patientId: 'p1', sessionId: 's1', mfaSatisfied: true };

/** A Gemini response that asks for one function call. */
const callTurn = (name: string, args: unknown) => {
  const parts = [{ functionCall: { id: `call_${name}`, name, args } }];
  return { candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], functionCalls: parts.map((p) => p.functionCall), text: undefined };
};
/** A Gemini response with a text answer. */
const textTurn = (text: string) => ({ candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }], functionCalls: undefined, text });

function setup(turns: unknown[]) {
  const generateContent = jest.fn();
  for (const t of turns) generateContent.mockResolvedValueOnce(t);
  const gemini = new GeminiClient();
  (gemini as unknown as { instance: unknown }).instance = { models: { generateContent } };

  const conversations: Record<string, { id: string; messages: unknown[]; turnCount: number; escalated: boolean }> = {};
  const prisma = {
    aiConversation: {
      create: jest.fn(async () => (conversations.c1 = { id: 'c1', messages: [], turnCount: 0, escalated: false })),
      findFirst: jest.fn(async ({ where }: { where: { id: string; patientId: string } }) => (where.patientId === 'p1' ? (conversations[where.id] ?? null) : null)),
      // like the database: each answered message advances the conversation's turn
      update: jest.fn(async ({ where }: { where: { id: string } }) => {
        if (conversations[where.id]) conversations[where.id]!.turnCount++;
        return {};
      }),
    },
    patient: { findUniqueOrThrow: jest.fn(async () => ({ id: 'p1', firstName: 'Asha', lastName: 'Raman', patientCode: 'AF-2026-000001' })) },
    service: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => ({ name: 'Consultation' })) },
    doctor: { findUnique: jest.fn(async () => null) },
  };
  const availability = {
    availability: jest.fn(async () => ({
      doctors: [{ id: 'd1', title: 'Dr.', displayName: 'Meera Nair' }],
      // 03:30Z = 09:00 IST (morning), 09:30Z = 15:00 IST (afternoon)
      slots: [
        { date: '2026-12-02', start: '2026-12-02T03:30:00.000Z' },
        { date: '2026-12-02', start: '2026-12-02T04:00:00.000Z' },
        { date: '2026-12-03', start: '2026-12-03T09:30:00.000Z' },
      ],
      nearestAhead: [],
    })),
  };
  const visitRequests = {
    create: jest.fn(async () => ({ reference: 'VR-ABC123', status: 'PENDING', service: { name: 'Consultation' }, date: '2026-12-02', period: 'MORNING' })),
    listMine: jest.fn(async () => []),
    cancel: jest.fn(async () => ({ reference: 'VR-ABC123', status: 'CANCELLED' })),
  };
  const appointments = { forPatient: jest.fn(async () => []), cancel: jest.fn() };
  const notifications = { publishAdminEvent: jest.fn(async () => undefined) };
  const service = new PortalAssistantService(gemini, prisma as never, availability as never, appointments as never, visitRequests as never, notifications as never, new ConfirmationGate(new RedisMock() as never));
  return { service, generateContent, prisma, visitRequests };
}

/** The function response we sent back to Gemini on the second request. */
const functionResponse = (generateContent: jest.Mock) => {
  const contents = generateContent.mock.calls[1]![0].contents as Content[];
  const part = contents.flatMap((c) => c.parts ?? []).find((p) => p.functionResponse);
  if (!part?.functionResponse) throw new Error('no function response sent');
  return part.functionResponse.response as { result?: unknown; error?: string };
};

describe('PortalAssistantService (Gemini)', () => {
  it('declares closed JSON schemas for every tool', () => {
    for (const t of PORTAL_ASSISTANT_TOOLS) expect(t.input_schema.additionalProperties).toBe(false);
  });

  it('uses the budget settings: system instruction, small output cap, low temperature', async () => {
    const { service, generateContent } = setup([textTurn('Hello!')]);
    await service.chat(patient, { message: 'hi' });
    const req = generateContent.mock.calls[0]![0];
    expect(req.model).toBe('gemini-3.5-flash-lite');
    expect(req.config.systemInstruction).toContain('booking assistant');
    expect(req.config.maxOutputTokens).toBeLessThanOrEqual(800);
    expect(req.config.temperature).toBeLessThanOrEqual(0.3);
  });

  it('groups open times into days and parts of the day', async () => {
    const { service, generateContent } = setup([callTurn('check_availability', { service_id: 's1', from_date: '2026-12-02' }), textTurn('Here are the days.')]);
    const r = await service.chat(patient, { message: 'When can I come?' });
    expect(r.reply).toBe('Here are the days.');
    const out = functionResponse(generateContent).result as { days: unknown; doctors: unknown };
    expect(out.days).toEqual([
      { date: '2026-12-02', label: expect.any(String), periods: [{ period: 'MORNING', label: expect.any(String) }] },
      { date: '2026-12-03', label: expect.any(String), periods: [{ period: 'AFTERNOON', label: expect.any(String) }] },
    ]);
    expect(out.doctors).toEqual([{ id: 'd1', name: expect.stringContaining('Meera Nair') }]);
  });

  it('books only after the patient confirms in their next message', async () => {
    const { service, visitRequests, generateContent } = setup([
      // turn 1: the model prepares the request and (wrongly) tries to confirm it straight away
      callTurn('request_visit', { service_id: 's1', date: '2026-12-02', period: 'MORNING' }),
      callTurn('confirm_action', {}),
      textTurn('Consultation on Wed 2 Dec, morning. Shall I send it?'),
      // turn 2: the patient said yes
      callTurn('confirm_action', {}),
      textTurn('Done — reference VR-ABC123.'),
    ]);
    const first = await service.chat(patient, { message: 'Book a consultation on the 2nd, morning' });
    expect(visitRequests.create).not.toHaveBeenCalled();
    expect(first.bookingsChanged).toBe(false);
    const sentBack = JSON.stringify(generateContent.mock.calls[2]![0].contents);
    expect(sentBack).toContain('NEEDS_CONFIRMATION');
    expect(sentBack).toContain('Not confirmed yet');

    const second = await service.chat(patient, { conversationId: first.conversationId, message: 'Yes please' });
    expect(visitRequests.create).toHaveBeenCalledTimes(1);
    expect(visitRequests.create).toHaveBeenCalledWith(patient, { serviceId: 's1', doctorId: undefined, date: '2026-12-02', period: 'MORNING', notes: undefined });
    expect(second.bookingsChanged).toBe(true);
  });

  it('does not send the same request twice', async () => {
    const { service, visitRequests } = setup([callTurn('request_visit', { service_id: 's1', date: '2026-12-02', period: 'MORNING' }), textTurn('Confirm?'), callTurn('confirm_action', {}), textTurn('Already sent.')]);
    visitRequests.listMine.mockResolvedValue([{ reference: 'VR-OLD', status: 'PENDING', service: { id: 's1' }, date: '2026-12-02', period: 'MORNING' }] as never);
    const first = await service.chat(patient, { message: 'book' });
    await service.chat(patient, { conversationId: first.conversationId, message: 'yes' });
    expect(visitRequests.create).not.toHaveBeenCalled();
  });

  it('returns tool failures to the model instead of failing the chat', async () => {
    const { service, visitRequests, generateContent } = setup([callTurn('check_availability', { service_id: 's1', from_date: '2026-12-02' }), textTurn('Sorry, try again.')]);
    void visitRequests;
    const svc = service as unknown as { availability: { availability: jest.Mock } };
    svc.availability.availability.mockRejectedValueOnce(new ForbiddenException('Online requests aren’t open for this treatment'));
    const r = await service.chat(patient, { message: 'When?' });
    expect(functionResponse(generateContent).error).toContain('Online requests');
    expect(r.bookingsChanged).toBe(false);
  });

  it('refuses to prepare a cancellation for someone else’s booking', async () => {
    const { service, generateContent } = setup([callTurn('cancel_booking', { kind: 'visit_request', id: 'not-mine' }), textTurn('I couldn’t find that booking.')]);
    await service.chat(patient, { message: 'Cancel it' });
    expect(functionResponse(generateContent).error).toContain('isn’t among this patient’s bookings');
  });

  it('answers politely when Gemini blocks the request', async () => {
    const { service } = setup([{ candidates: [{ finishReason: 'SAFETY' }], functionCalls: undefined, text: undefined }]);
    const r = await service.chat(patient, { message: '…' });
    expect(r.reply).toMatch(/clinic team/);
  });

  it('never continues another patient’s conversation', async () => {
    const { service } = setup([textTurn('hi')]);
    await expect(service.chat({ ...patient, patientId: 'p2' }, { conversationId: 'c1', message: 'hello' })).rejects.toThrow(/expired/);
  });

  it('rejects invalid tool input before calling any service', async () => {
    const { service, visitRequests } = setup([callTurn('request_visit', { service_id: 's1', date: '2 Dec', period: 'MORNING' }), textTurn('Which date?')]);
    await service.chat(patient, { message: 'book' });
    expect(visitRequests.create).not.toHaveBeenCalled();
  });
});

describe('plainText', () => {
  it('removes markdown the model adds anyway', () => {
    expect(plainText(['Your reference is **VR-1**.', '* Morning', '## Note'].join('\n'))).toBe(['Your reference is VR-1.', '– Morning', 'Note'].join('\n'));
  });
});

describe('recentTurns (keeps cost flat in long chats)', () => {
  const typed = (t: string): Content => ({ role: 'user', parts: [{ text: t }] });
  const model = (t: string): Content => ({ role: 'model', parts: [{ text: t }] });
  const call: Content = { role: 'model', parts: [{ functionCall: { name: 'my_bookings', args: {} } }] };
  const result: Content = { role: 'user', parts: [{ functionResponse: { name: 'my_bookings', response: { result: [] } } }] };

  it('sends only the last N typed turns and never splits a function call from its result', () => {
    const history = [typed('1'), model('a'), typed('2'), call, result, model('b'), typed('3'), model('c')];
    expect(recentTurns(history, 2)).toEqual([typed('2'), call, result, model('b'), typed('3'), model('c')]);
    expect(recentTurns(history, 10)).toEqual(history);
  });
});
