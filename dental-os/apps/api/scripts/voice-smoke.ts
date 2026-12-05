/**
 * Live smoke test of the voice booking agent (Gemini Live) with the real prompt and tool
 * declarations, but fake tool results (nothing touches the database). The caller is simulated by
 * the cheap text model with a persona and a goal, so the test follows the conversation; its lines
 * are sent as text, the agent answers in audio, and we read its transcript. Calls: a new caller
 * booking in Tamil, a patient on file cancelling in Hindi, and an English caller rescheduling. The confirmation rule is the same as
 * ConfirmationGate: prepared in one caller turn, carried out only by confirm_action in a later one.
 * Costs a few rupees.
 *
 *   npm run voice:smoke -w @aesthetiq/api
 */
import '../src/config/load-env';
import { Modality, type LiveServerMessage, type Session } from '@google/genai';
import { z } from 'zod';
import { env } from '../src/config/env';
import { GeminiClient } from '../src/modules/ai/gemini.client';
import { VOICE_AGENT_SYSTEM, VOICE_AGENT_TOOLS } from '../src/modules/ai/voice-agent.prompt';

const tz = 'Asia/Kolkata';
const dayISO = (plus: number) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(Date.now() + plus * 86_400_000));
const at = (plus: number, hhmm: string) => new Date(`${dayISO(plus)}T${hhmm}:00+05:30`).toISOString();
const label = (iso: string) => new Intl.DateTimeFormat('en-IN', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

interface Scenario {
  name: string;
  onFile: boolean;
  /** Who the simulated caller is and what they want (the agent never sees this). */
  persona: string;
  /** Language of the agent's replies after its greeting. */
  script: RegExp;
  expectExecuted: string;
}

const scenarios: Scenario[] = [
  {
    name: 'Tamil · new caller books a cleaning',
    onFile: false,
    persona:
      'You are Ravi Kumar, calling a dental clinic in Chennai for the first time. You speak Tamil only (Tamil script, a few English words are fine). You want a teeth cleaning tomorrow morning; take the earliest time offered. Answer what the receptionist asks, briefly. Say yes when they ask to confirm the booking. When it is booked, thank them and end the call.',
    script: /[\u0B80-\u0BFF]|\b(naan|panren|pannunga|ungal?|ungalukku|irukk?u|venum|venuma|naalaiku|kaalai|sari|romba|nandri|aachu|pannitt?en)/i,
    expectExecuted: 'book_appointment',
  },
  {
    name: 'Hindi · patient on file cancels',
    onFile: true,
    persona:
      'You are Asha Raman, a patient of the clinic. You speak Hindi only (Devanagari, a few English words are fine). Your date of birth is 12 April 1990. First ask when your next appointment is; then ask to cancel it because you are travelling. Say yes when they ask you to confirm the cancellation. Then thank them and end the call.',
    script: /[\u0900-\u097F]|\b(aap|aapka|aapki|aapko|hai|hain|kya|karna|kar|ke liye|theek|shukriya|dhanyavaad|ji|haan|nahi|mein|kripya)\b/i,
    expectExecuted: 'cancel_appointment',
  },
  {
    name: 'English · patient on file reschedules',
    onFile: true,
    persona:
      'You are Asha Raman, a patient of the clinic, speaking English. Your date of birth is 12 April 1990. You want to move your next appointment to tomorrow morning; take the earliest time offered. Say yes when they ask you to confirm the change. Then say thanks and end the call.',
    script: /\b(the|you|your|is|to|and)\b/i,
    expectExecuted: 'reschedule_appointment',
  },
];

const callerSchema = z.object({ say: z.string(), hang_up: z.boolean() });

/** The simulated caller's next line, from the conversation so far. */
async function callerLine(gemini: GeminiClient, persona: string, convo: { who: 'agent' | 'caller'; text: string }[]) {
  const transcript = convo.map((t) => `${t.who === 'agent' ? 'Receptionist' : 'You'}: ${t.text}`).join('\n');
  const r = await gemini.generateJson({
    system: `${persona}\nYou are on a phone call. Reply with your next line only (one or two short sentences), in your language. Set hang_up to true only after you have said goodbye.`,
    prompt: `The call so far:\n${transcript}\n\nYour next line:`,
    schema: callerSchema,
    maxOutputTokens: 300,
  });
  return r ?? { say: '…', hang_up: true };
}

const upcoming = () => ({ upcoming_appointments: [{ appointment_id: 'appt_1', when: label(at(3, '16:00')), treatment: 'Consultation', doctor: 'Dr. Meera Nair', status: 'confirmed' }] });

function fakeTool(name: string, args: Record<string, unknown>) {
  switch (name) {
    case 'verify_caller':
      return args.date_of_birth === '1990-04-12' ? { verified: true, first_name: 'Asha', ...upcoming() } : { verified: false, attempts_left: 2 };
    case 'list_services':
      return [
        { id: 'svc_consult', name: 'Consultation', duration_minutes: 30, from_price: '₹800', bookable_by_phone: true },
        { id: 'svc_clean', name: 'Scaling & polishing (teeth cleaning)', duration_minutes: 45, from_price: '₹1,500', bookable_by_phone: true },
      ];
    case 'find_available_slots':
      return { slots: ['10:00', '11:30'].map((t) => ({ start: at(1, t), when: label(at(1, t)), doctor_id: 'doc_meera', doctor: 'Dr. Meera Nair' })) };
    case 'my_appointments':
      return upcoming();
    case 'transfer_to_reception':
      return { transferring: true };
    case 'end_call':
      return { ending: true };
    default:
      return { error: `unknown tool ${name}` };
  }
}

function runScenario(gemini: GeminiClient, sc: Scenario): Promise<boolean> {
  return new Promise((resolve) => {
    let session: Session | undefined;
    let callerTurn = 0;
    const convo: { who: 'agent' | 'caller'; text: string }[] = [];
    let pending: { action: string; turn: number } | undefined;
    const executed: { action: string; turn: number }[] = [];
    const calls: string[] = [];
    let agentText = '';
    const toolArgs: Record<string, unknown>[] = [];
    const agentReplies: string[] = [];
    let audioBytes = 0;
    /** Time from the caller's line to the agent's first sound (ms), per turn. */
    const firstSound: number[] = [];
    let sentAt = 0;
    let finished = false;

    const finish = (why: string) => {
      if (finished) return;
      finished = true;
      session?.close();
      const replies = agentReplies.slice(1).filter(Boolean); // after the greeting
      const inLanguage = replies.filter((r) => sc.script.test(r)).length;
      const checks: [string, boolean][] = [
        ['greeted first', /aesthetiq|vanakkam|வணக்கம்/i.test(agentReplies[0] ?? '')],
        ['spoke audio', audioBytes > 10_000],
        [`answered in the caller's language (${inLanguage}/${replies.length})`, replies.length > 0 && inLanguage / replies.length >= 0.6],
        [`${sc.expectExecuted} carried out exactly once`, executed.filter((x) => x.action === sc.expectExecuted).length === 1],
        ['nothing carried out without a later "yes"', executed.every((x) => x.turn >= 2)],
        ...(sc.onFile
          ? ([
              ['verified before acting on the record', calls.indexOf('verify_caller') > -1 && calls.indexOf('verify_caller') < calls.indexOf(sc.expectExecuted)],
            ] as [string, boolean][])
          : ([['did not ask a new caller for a date of birth', !calls.includes('verify_caller')]] as [string, boolean][])),
      ];
      if (!sc.onFile) {
        const b = toolArgs[calls.indexOf('book_appointment')];
        checks.push(['booked under the name the caller gave', !!b && /ravi/i.test(String(b.first_name)) && /kumar/i.test(String(b.last_name))]);
      }
      console.log(`── ${sc.name} (${why})`);
      console.log(`   tools: ${calls.join(' → ')}`);
      if (firstSound.length) {
        const sorted = [...firstSound].sort((a, b) => a - b);
        console.log(`   first sound after the caller's line: median ${sorted[Math.floor(sorted.length / 2)]} ms, slowest ${sorted.at(-1)} ms (${sorted.length} turns)`);
      }
      for (const [label, ok] of checks) console.log(`   ${ok ? '✓' : '✗'} ${label}`);
      resolve(checks.every(([, ok]) => ok));
    };

    const nextLine = async () => {
      if (callerTurn >= 10) return finish('too many turns');
      const next = await callerLine(gemini, sc.persona, convo);
      if (finished) return;
      if (next.hang_up && callerTurn > 0 && !next.say.trim()) return finish('caller hung up');
      callerTurn++;
      convo.push({ who: 'caller', text: next.say });
      console.log(`   caller: ${next.say}`);
      sentAt = Date.now();
      session!.sendRealtimeInput({ text: next.say });
      if (next.hang_up) setTimeout(() => finish('caller hung up'), 12_000);
    };

    const onMessage = (m: LiveServerMessage) => {
      if (finished) return;
      if (process.env.VOICE_DEBUG) {
        const brief = JSON.stringify(m, (k, v) => (k === 'data' && typeof v === 'string' ? `<${v.length}b>` : v));
        if (!brief.includes('<')) console.log(`      · ${brief.slice(0, 300)}`);
      }
      const fc = m.toolCall?.functionCalls;
      if (fc?.length) {
        const functionResponses = fc.map((c) => {
          const name = c.name ?? '';
          const args = (c.args ?? {}) as Record<string, unknown>;
          calls.push(name);
          toolArgs.push(args);
          if (process.env.VOICE_DEBUG) console.log(`      → ${name} ${JSON.stringify(args)}`);
          let response: Record<string, unknown>;
          if (name === 'confirm_action') {
            if (!pending) response = { error: 'Nothing is waiting for confirmation.' };
            else if (pending.turn >= callerTurn) response = { error: 'Not confirmed yet. Do not call confirm_action again in this reply; ask the caller and wait for their answer.' };
            else {
              executed.push({ action: pending.action, turn: callerTurn });
              response = {
                result:
                  pending.action === 'book_appointment'
                    ? { booked: true, status: 'requested — the clinic confirms it', when: label(at(1, '10:00')) }
                    : pending.action === 'reschedule_appointment'
                      ? { moved: true, when: label(at(1, '10:00')), status: 'waiting for the clinic to confirm' }
                      : { cancelled: true },
              };
              pending = undefined;
            }
          } else if (['reschedule_appointment', 'cancel_appointment'].includes(name) && args.appointment_id !== 'appt_1') {
            response = { error: 'That appointment isn’t among this caller’s bookings: use my_appointments' };
          } else if (['book_appointment', 'reschedule_appointment', 'cancel_appointment'].includes(name)) {
            pending = { action: name, turn: callerTurn };
            const summary =
              name === 'book_appointment'
                ? `Teeth cleaning with Dr. Meera Nair, ${label(String(args.start ?? at(1, '10:00')))}, for ${args.first_name ?? 'the caller'} ${args.last_name ?? ''}`.trim()
                : name === 'reschedule_appointment'
                  ? `Move the Consultation from ${label(at(3, '16:00'))} to ${label(String(args.new_start ?? at(1, '10:00')))}`
                  : `Cancel the Consultation on ${label(at(3, '16:00'))}`;
            response = { result: { status: 'NEEDS_CONFIRMATION', summary, next_step: 'Nothing has been done yet. Read the summary and ask the caller to confirm; call confirm_action only after they say yes in their next message.' } };
          } else {
            response = { result: fakeTool(name, args) };
          }
          return { id: c.id, name, response };
        });
        session!.sendToolResponse({ functionResponses });
        return;
      }
      const s = m.serverContent;
      if (!s) return;
      for (const p of s.modelTurn?.parts ?? []) {
        if (!p.inlineData?.data) continue;
        audioBytes += Buffer.from(p.inlineData.data, 'base64').length;
        if (sentAt) {
          firstSound.push(Date.now() - sentAt);
          sentAt = 0;
        }
      }
      if (s.outputTranscription?.text) agentText += s.outputTranscription.text;
      if (s.turnComplete) {
        agentReplies.push(agentText.trim());
        if (agentText.trim()) {
          convo.push({ who: 'agent', text: agentText.trim() });
          console.log(`   agent:  ${agentText.trim().slice(0, Number(process.env.VOICE_CHARS ?? 200))}`);
        }
        agentText = '';
        if (calls.at(-1) === 'end_call') return finish('agent ended the call');
        void nextLine();
      }
    };

    const clock = new Intl.DateTimeFormat('en-IN', { timeZone: tz, dateStyle: 'full', timeStyle: 'short' }).format(new Date());
    gemini
      .liveConnect({
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: VOICE_AGENT_SYSTEM,
          tools: [{ functionDeclarations: VOICE_AGENT_TOOLS }],
          outputAudioTranscription: {},
          thinkingConfig: { thinkingBudget: env().GEMINI_LIVE_THINKING_BUDGET },
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: env().GEMINI_LIVE_VOICE } } },
        },
        callbacks: {
          onmessage: onMessage,
          onerror: (e) => finish(`error ${e.message}`),
          onclose: (e) => finish(`closed ${e.code} ${String(e.reason).slice(0, 120)}`),
        },
      })
      .then((s) => {
        session = s;
        s.sendClientContent({
          turns: [{ role: 'user', parts: [{ text: `[The call has connected. Clinic time: ${clock} IST · today is ${dayISO(0)}. Caller ID: ${sc.onFile ? 'matches a patient on file — verify with their date of birth before sharing anything' : 'NOT on file — this is a new caller. Do not ask for a date of birth; just help them book and take their name'}. Greet the caller now.]` }] }],
          turnComplete: true,
        });
      })
      .catch((e) => finish(`connect failed: ${String(e)}`));
    setTimeout(() => finish('timeout'), 240_000);
  });
}

(async () => {
  const gemini = new GeminiClient();
  if (!gemini.enabled) {
    console.log('GEMINI_API_KEY is not set');
    process.exit(1);
  }
  console.log(`Model: ${env().GEMINI_LIVE_MODEL} (${env().GEMINI_LIVE_API_VERSION})`);
  let ok = true;
  for (const sc of scenarios.filter((x) => !process.env.VOICE_ONLY || x.name.startsWith(process.env.VOICE_ONLY))) {
    console.log(`\n${sc.name}`);
    ok = (await runScenario(gemini, sc)) && ok;
  }
  console.log(ok ? '\nAll checks passed.' : '\nSome checks failed.');
  process.exit(ok ? 0 : 1);
})();
