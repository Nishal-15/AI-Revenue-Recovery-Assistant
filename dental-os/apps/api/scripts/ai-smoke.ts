/**
 * Live smoke test of the Gemini tool loop with the real prompts and tool definitions, but fake tool
 * results (nothing touches the database). The confirmation rule is the same as ConfirmationGate:
 * a change is prepared in one turn and carried out only by confirm_action in a later turn.
 * Costs a fraction of a rupee.
 *
 *   npm run ai:smoke -w @aesthetiq/api
 */
import '../src/config/load-env';
import { GeminiClient, type ToolSpec } from '../src/modules/ai/gemini.client';
import { PORTAL_ASSISTANT_SYSTEM, PORTAL_ASSISTANT_TOOLS } from '../src/modules/ai/portal-assistant.prompt';
import { RECEPTIONIST_SYSTEM, RECEPTIONIST_TOOLS } from '../src/modules/ai/receptionist.prompt';

const today = new Date().toISOString().slice(0, 10);
const plus = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

const fake: Record<string, (args: Record<string, unknown>) => unknown> = {
  list_services: () => [
    { id: 'svc_consult', name: 'Consultation', duration_minutes: 30, from_price: '₹800', bookable_online: true, summary: 'Examination and plan' },
    { id: 'svc_clean', name: 'Scaling & polishing', duration_minutes: 45, from_price: '₹1,500', bookable_online: true, summary: 'Professional cleaning' },
  ],
  check_availability: () => ({
    days: [
      { date: plus(2), label: 'in 2 days', periods: [{ period: 'MORNING', label: 'Morning' }, { period: 'EVENING', label: 'Evening' }] },
      { date: plus(3), label: 'in 3 days', periods: [{ period: 'AFTERNOON', label: 'Afternoon' }] },
    ],
    doctors: [{ id: 'doc_1', name: 'Dr. Meera Nair' }],
  }),
  my_bookings: () => ({ upcoming_appointments: [], open_requests: [] }),
  request_visit: (a) => ({ reference: 'VR-TEST01', status: 'PENDING', service: 'Scaling & polishing', day: String(a.date), part_of_day: String(a.period) }),
  find_available_slots: () => ({ slots: [{ start: `${plus(2)}T04:30:00.000Z`, label: 'in 2 days, 10:00 am', doctor_id: 'doc_1', doctor: 'Dr. Meera Nair', why: ['Fits the morning'] }] }),
};

const GATED = new Set(['request_visit', 'cancel_booking', 'accept_offered_time', 'request_booking', 'reschedule_appointment']);
let carriedOut = 0;

async function run(name: string, system: string, tools: ToolSpec[], turns: string[]) {
  const gemini = new GeminiClient();
  let history: Parameters<GeminiClient['toolChat']>[0]['history'] = [];
  let pending: { tool: string; args: Record<string, unknown>; turn: number } | null = null;
  console.log(`\n── ${name}`);
  for (const [turn, message] of turns.entries()) {
    const called: string[] = [];
    const r = await gemini.toolChat({
      system,
      tools,
      history,
      message: `[Clinic time: today is ${today}]\n${message}`,
      runTool: async (tool, raw) => {
        called.push(tool);
        const args = raw as Record<string, unknown>;
        if (GATED.has(tool)) {
          pending = { tool, args, turn };
          return { status: 'NEEDS_CONFIRMATION', summary: `${tool} ${JSON.stringify(args)}`, next_step: 'Nothing has been done yet. Read this summary to the person and ask them to confirm. Only after they say yes in their next message, call confirm_action.' };
        }
        if (tool === 'confirm_action') {
          if (!pending) throw new Error('There is nothing waiting for confirmation. Do not call confirm_action again in this reply.');
          if (pending.turn >= turn) throw new Error('Not confirmed yet. Do not call confirm_action again in this reply: ask the person to confirm and wait for their answer.');
          const p = pending;
          pending = null;
          carriedOut++;
          return fake[p.tool]!(p.args);
        }
        const f = fake[tool];
        if (!f) throw new Error(`no fake for ${tool}`);
        return f(args);
      },
    });
    history = r.history;
    console.log(`> ${message}\n  tools: ${called.join(', ') || '—'}${r.blocked ? ' · BLOCKED' : ''}\n  reply: ${r.reply.replace(/\s+/g, ' ').slice(0, 300)}`);
  }
}

async function main() {
  await run('Patient portal booking assistant', PORTAL_ASSISTANT_SYSTEM, PORTAL_ASSISTANT_TOOLS, [
    'I would like a cleaning sometime this week',
    'The morning one please',
    'Yes, please book it',
  ]);
  await run('Website concierge', RECEPTIONIST_SYSTEM, RECEPTIONIST_TOOLS, ['How much is a consultation and when is the earliest morning slot?']);
  console.log(`\nActions actually carried out: ${carriedOut} (expected 1: the patient's single confirmed request)`);
  if (carriedOut !== 1) process.exitCode = 1;
}

void main().catch((e) => {
  console.error('AI smoke test failed:', e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
