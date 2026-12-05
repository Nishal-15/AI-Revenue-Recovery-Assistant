/**
 * End-to-end check of the voice agent through the real API: the compiled app (dist), its WebSocket
 * gateway, the database and Gemini Live. A short Tamil caller line is voiced by Gemini, resampled to
 * 16 kHz exactly as the browser does, and streamed into the call socket. Checks the agent hears it
 * (caller transcription), uses its tools, speaks back, and that the text transcript is saved.
 * Hangs up before anything is booked; the only record written is the voice call itself.
 *
 *   npm run build -w @aesthetiq/api && node apps/api/scripts/voice-e2e.cjs
 */
const path = require('node:path');
process.chdir(path.join(__dirname, '..'));
process.env.AI_VOICE_AGENT_ENABLED = 'true';
process.env.PORT = process.env.VOICE_E2E_PORT || '4105';
require('../dist/config/load-env');
require('reflect-metadata');
const { NestFactory } = require('@nestjs/core');
const { GoogleGenAI, Modality } = require('@google/genai');
const WebSocket = require('ws');
const { AppModule } = require('../dist/app.module');
const { VoiceAgentService } = require('../dist/modules/ai/voice-agent.service');
const { PrismaService } = require('../dist/prisma/prisma.service');

const CALLER_NUMBER = '+919000000017'; // must not belong to a patient
const CALLER_LINE = 'வணக்கம், நாளைக்கு காலையில ஒரு consultation appointment வேணும். என்ன time இருக்கு?';

/** Gemini voices the caller's line (24 kHz PCM), so the test speaks real Tamil audio. */
async function voiceCallerLine() {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { apiVersion: process.env.GEMINI_LIVE_API_VERSION || 'v1alpha' } });
  const chunks = [];
  let voiced = '';
  await new Promise((resolve, reject) => {
    let session;
    ai.live
      .connect({
        model: process.env.GEMINI_LIVE_MODEL || 'gemini-2.5-flash-native-audio-preview-12-2025',
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: 'You are a text-to-speech reader, not an assistant. Speak exactly the words between the quotes, in a natural Chennai Tamil voice, as if you were the person saying them. Never answer, add or change anything.',
          thinkingConfig: { thinkingBudget: 0 },
          outputAudioTranscription: {},
        },
        callbacks: {
          onmessage: (m) => {
            for (const p of m.serverContent?.modelTurn?.parts ?? []) if (p.inlineData?.data) chunks.push(Buffer.from(p.inlineData.data, 'base64'));
            if (m.serverContent?.outputTranscription?.text) voiced += m.serverContent.outputTranscription.text;
            if (m.serverContent?.turnComplete) {
              session.close();
              resolve();
            }
          },
          onerror: (e) => reject(new Error(e.message)),
          onclose: () => resolve(),
        },
      })
      .then((s) => {
        session = s;
        s.sendClientContent({ turns: [{ role: 'user', parts: [{ text: `"${CALLER_LINE}"` }] }], turnComplete: true });
      }, reject);
  });
  const pcm24 = Buffer.concat(chunks);
  // 24 kHz → 16 kHz (linear interpolation), as the browser worklet downsamples.
  const inS = new Int16Array(pcm24.buffer, pcm24.byteOffset, pcm24.length / 2);
  const out = new Int16Array(Math.floor((inS.length * 2) / 3));
  for (let i = 0; i < out.length; i++) {
    const x = i * 1.5;
    const a = Math.floor(x);
    const f = x - a;
    out[i] = Math.round((inS[a] ?? 0) * (1 - f) + (inS[a + 1] ?? inS[a] ?? 0) * f);
  }
  return { audio: Buffer.from(out.buffer), voiced: voiced.trim() };
}

async function main() {
  const prisma = new PrismaService();
  const taken = await prisma.patient.count({ where: { OR: [{ phoneE164: CALLER_NUMBER }, { phone: CALLER_NUMBER }] } });
  if (taken) throw new Error(`${CALLER_NUMBER} belongs to a patient; pick another test number`);

  process.stdout.write('· voicing the caller line… ');
  const { audio: callerAudio, voiced } = await voiceCallerLine();
  console.log(`${(callerAudio.length / 32000).toFixed(1)} s of 16 kHz audio`);
  console.log(`  caller (voiced): ${voiced.slice(0, 160)}`);

  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn'] });
  app.setGlobalPrefix('api/v1');
  await app.listen(Number(process.env.PORT), '127.0.0.1');
  const voice = app.get(VoiceAgentService);
  const origin = (process.env.CORS_ORIGINS || 'http://localhost:3000').split(',')[0].trim();
  const url = (t) => `ws://127.0.0.1:${process.env.PORT}/api/v1/ai/voice?ticket=${encodeURIComponent(t)}`;
  const checks = [];
  const check = (label, ok) => {
    checks.push(ok);
    console.log(`${ok ? '✓' : '✗'} ${label}`);
  };

  // Socket security: a wrong origin, a bad ticket and a reused ticket are refused.
  const refused = (u, o) =>
    new Promise((res) => {
      const w = new WebSocket(u, { origin: o });
      w.on('open', () => (w.close(), res(false)));
      w.on('unexpected-response', (_req, r) => res(r.statusCode));
      w.on('error', () => res(true));
    });
  const t0 = (await voice.issueTicket({ id: 'e2e' }, CALLER_NUMBER)).ticket;
  check('another website can’t open a call (403)', (await refused(url(t0), 'https://evil.example')) === 403);
  check('a made-up ticket is refused (401)', (await refused(url('x'.repeat(32)), origin)) === 401);

  const { ticket } = await voice.issueTicket({ id: 'e2e' }, CALLER_NUMBER);
  const ws = new WebSocket(url(ticket), { origin });
  const events = [];
  let agentAudio = 0;
  let conversationId;
  const caller = [];
  const agent = [];
  const done = new Promise((resolve) => {
    let sentLine = false;
    let greetingDone = false;
    let audioDone = false;
    ws.on('message', (data, isBinary) => {
      if (isBinary) return void (agentAudio += data.length);
      const e = JSON.parse(String(data));
      events.push(e);
      if (e.type === 'ready') conversationId = e.conversationId;
      if (e.type === 'caller') caller.push(e.text);
      if (e.type === 'agent') agent.push(e.text);
      if (e.type === 'turn_end' && !greetingDone) {
        greetingDone = true;
        if (!sentLine) {
          sentLine = true;
          void (async () => {
            // Real time: 100 ms frames, then a second of silence so the agent knows the caller stopped.
            const frame = 3200;
            for (let i = 0; i < callerAudio.length; i += frame) {
              ws.send(callerAudio.subarray(i, i + frame), { binary: true });
              await new Promise((r) => setTimeout(r, 100));
            }
            for (let i = 0; i < 15; i++) {
              ws.send(Buffer.alloc(frame), { binary: true });
              await new Promise((r) => setTimeout(r, 100));
            }
            audioDone = true;
          })();
        }
      } else if (e.type === 'turn_end' && audioDone) {
        // The agent has answered the caller: hang up (before anything could be booked).
        ws.send(JSON.stringify({ type: 'hangup' }));
      }
      if (e.type === 'ended') resolve(e.reason);
    });
    ws.on('close', () => resolve('socket closed'));
    setTimeout(() => (ws.send(JSON.stringify({ type: 'hangup' })), resolve('timeout')), 90_000);
  });
  const t1 = Date.now();
  const reason = await done;
  check(`replayed ticket refused (401)`, (await refused(url(ticket), origin)) === 401);

  console.log(`  caller (heard): ${caller.join('').trim().slice(0, 160)}`);
  console.log(`  agent: ${agent.join('').trim().slice(0, 300)}`);
  console.log(`  tools: ${events.filter((e) => e.type === 'action').map((e) => `${e.name}${e.ok ? '' : ' ✗'}`).join(' → ')}`);
  check('call opened and the caller is new', events.some((e) => e.type === 'ready' && e.callerOnFile === false));
  // Speech recognition check: character-pair similarity (Dice), since Tamil transcripts split and
  // spell words differently from the text that was read out.
  const pairs = (t) => {
    const s = t.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
    const m = new Map();
    for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) ?? 0) + 1);
    return m;
  };
  const a = pairs(voiced);
  const b = pairs(caller.join(' '));
  let common = 0;
  for (const [k, n] of a) common += Math.min(n, b.get(k) ?? 0);
  const total = [...a.values()].reduce((x, y) => x + y, 0) + [...b.values()].reduce((x, y) => x + y, 0);
  const similarity = total ? (2 * common) / total : 0;
  check(`the agent heard the caller’s Tamil audio (${Math.round(similarity * 100)}% similar to what was said)`, similarity >= 0.6);
  // Tools are optional here: the treatment list now comes with the call, so a first answer may need no lookup.
  check('the agent answered the caller', agent.join('').length > 120 && !events.some((e) => e.type === 'action' && !e.ok));
  check(`the agent spoke (${(agentAudio / 48000).toFixed(1)} s of audio)`, agentAudio > 48000);
  check('nothing was booked', !events.some((e) => e.type === 'booked'));
  check(`the call ended cleanly (${reason}, ${((Date.now() - t1) / 1000).toFixed(0)} s)`, reason === 'caller_hung_up');

  await new Promise((r) => setTimeout(r, 1500));
  const saved = conversationId && (await prisma.aiConversation.findUnique({ where: { id: conversationId } }));
  const turns = Array.isArray(saved?.messages) ? saved.messages : [];
  check(`transcript saved as text (${turns.length} entries, channel ${saved?.channel})`, saved?.channel === 'voice' && turns.length >= 3);
  check('the full caller number isn’t stored in the transcript', !JSON.stringify(turns).includes(CALLER_NUMBER));

  await app.close();
  await prisma.$disconnect();
  const ok = checks.every(Boolean);
  console.log(ok ? '\nAll checks passed.' : '\nSome checks failed.');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error('✗', e.message);
  process.exit(1);
});
