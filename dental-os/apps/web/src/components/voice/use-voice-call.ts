'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api/client';

/** Events the API sends during a call (see VoiceEvent in the API's voice-agent.service.ts). */
type VoiceEvent =
  | { type: 'ready'; conversationId: string; callerOnFile: boolean }
  | { type: 'caller'; text: string }
  | { type: 'agent'; text: string }
  | { type: 'turn_end' }
  | { type: 'interrupted' }
  | { type: 'action'; name: string; ok: boolean; detail?: string }
  | { type: 'booked'; reference: string; status: string; when: string }
  | { type: 'transfer'; urgency: string; summary: string }
  | { type: 'ended'; reason: string };

export type CallStatus = 'idle' | 'connecting' | 'live' | 'ended';

export interface TranscriptLine {
  id: number;
  who: 'caller' | 'agent' | 'event';
  text: string;
  tone?: 'success' | 'warning' | 'danger' | 'neutral';
  /** Still being spoken (more text may arrive). */
  open?: boolean;
}

const TOOL_LABELS: Record<string, string> = {
  verify_caller: 'Checked the caller’s date of birth',
  list_services: 'Looked up treatments',
  find_available_slots: 'Checked free times',
  book_appointment: 'Prepared a booking',
  my_appointments: 'Looked up appointments',
  reschedule_appointment: 'Prepared a change',
  cancel_appointment: 'Prepared a cancellation',
  confirm_action: 'Carried it out after the caller’s yes',
  transfer_to_reception: 'Transferring to reception',
};

const END_REASONS: Record<string, string> = {
  caller_hung_up: 'Call ended.',
  agent_ended: 'The agent ended the call.',
  transferred: 'Handed to reception: the team has been alerted.',
  time_limit: 'Call time limit reached.',
  busy: 'All voice lines are busy. Try again in a minute.',
  ai_error: 'The AI connection dropped. Please try again.',
  ai_closed: 'The AI connection closed.',
  ai_unavailable: 'The AI service is unavailable right now.',
};

/** The API's WebSocket base: the API origin in production; the local API (port 4000) in development. */
function socketBase(): string {
  const configured = (process.env.NEXT_PUBLIC_API_URL ?? '').replace(/\/$/, '');
  const http = configured || (window.location.port === '3000' ? `${window.location.protocol}//${window.location.hostname}:4000` : window.location.origin);
  return http.replace(/^http/, 'ws');
}

/**
 * A browser test call to the voice booking agent: microphone → 16 kHz PCM → API → Gemini Live,
 * and the agent's 24 kHz audio back to the speakers, with a live transcript. Nothing is recorded:
 * audio only passes through.
 */
export function useVoiceCall() {
  const [status, setStatus] = useState<CallStatus>('idle');
  const [lines, setLines] = useState<TranscriptLine[]>([]);
  const [level, setLevel] = useState(0);
  const [agentSpeaking, setAgentSpeaking] = useState(false);
  const [callerOnFile, setCallerOnFile] = useState<boolean>();
  const [error, setError] = useState<string>();
  const [muted, setMuted] = useState(false);

  const ws = useRef<WebSocket | null>(null);
  const mic = useRef<MediaStream | null>(null);
  const captureCtx = useRef<AudioContext | null>(null);
  const playCtx = useRef<AudioContext | null>(null);
  const playing = useRef(new Set<AudioBufferSourceNode>());
  const nextStart = useRef(0);
  const ready = useRef(false);
  const mutedRef = useRef(false);
  const seq = useRef(0);

  mutedRef.current = muted;

  const add = useCallback((line: Omit<TranscriptLine, 'id'>) => setLines((ls) => [...ls, { ...line, id: ++seq.current }]), []);

  /** Appends streamed speech to the open line of the same speaker, or starts a new one. */
  const stream = useCallback((who: 'caller' | 'agent', text: string) => {
    setLines((ls) => {
      const last = ls.at(-1);
      if (last && last.who === who && last.open) return [...ls.slice(0, -1), { ...last, text: last.text + text }];
      return [...ls.map((l) => (l.open ? { ...l, open: false } : l)), { id: ++seq.current, who, text: text.trimStart(), open: true }];
    });
  }, []);

  const closeLines = useCallback(() => setLines((ls) => (ls.some((l) => l.open) ? ls.map((l) => (l.open ? { ...l, open: false } : l)) : ls)), []);

  const stopPlayback = useCallback(() => {
    for (const s of playing.current) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    playing.current.clear();
    nextStart.current = 0;
    setAgentSpeaking(false);
  }, []);

  const play = useCallback((buf: ArrayBuffer) => {
    const ctx = playCtx.current;
    if (!ctx || buf.byteLength < 2) return;
    const pcm = new Int16Array(buf);
    const audio = ctx.createBuffer(1, pcm.length, 24_000);
    const ch = audio.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i]! / 0x8000;
    const src = ctx.createBufferSource();
    src.buffer = audio;
    src.connect(ctx.destination);
    const at = Math.max(ctx.currentTime + 0.02, nextStart.current);
    src.start(at);
    nextStart.current = at + audio.duration;
    playing.current.add(src);
    setAgentSpeaking(true);
    src.onended = () => {
      playing.current.delete(src);
      if (playing.current.size === 0) setAgentSpeaking(false);
    };
  }, []);

  const teardown = useCallback(() => {
    ready.current = false;
    mic.current?.getTracks().forEach((t) => t.stop());
    mic.current = null;
    void captureCtx.current?.close().catch(() => undefined);
    captureCtx.current = null;
    // Let the agent's last words finish playing before closing the speaker side.
    const pc = playCtx.current;
    playCtx.current = null;
    const wait = pc ? Math.max(0, (nextStart.current - pc.currentTime) * 1000) + 300 : 0;
    setTimeout(() => void pc?.close().catch(() => undefined), wait);
    setLevel(0);
  }, []);

  const onEvent = useCallback(
    (e: VoiceEvent) => {
      switch (e.type) {
        case 'ready':
          ready.current = true;
          setCallerOnFile(e.callerOnFile);
          setStatus('live');
          break;
        case 'caller':
          stream('caller', e.text);
          break;
        case 'agent':
          stream('agent', e.text);
          break;
        case 'turn_end':
          closeLines();
          break;
        case 'interrupted':
          stopPlayback();
          closeLines();
          break;
        case 'action':
          add({ who: 'event', text: e.ok ? (TOOL_LABELS[e.name] ?? e.name) : `${TOOL_LABELS[e.name] ?? e.name}: ${e.detail ?? 'not possible'}`, tone: e.ok ? 'neutral' : 'warning' });
          break;
        case 'booked':
          add({ who: 'event', text: `Booking ${e.reference} · ${e.when} · ${e.status === 'PENDING' ? 'waiting for approval in Appointments' : e.status.toLowerCase()}`, tone: 'success' });
          break;
        case 'transfer':
          add({ who: 'event', text: `Transfer to reception (${e.urgency.toLowerCase()}): ${e.summary}`, tone: e.urgency === 'EMERGENCY' ? 'danger' : 'warning' });
          break;
        case 'ended':
          closeLines();
          add({ who: 'event', text: END_REASONS[e.reason] ?? 'Call ended.', tone: e.reason.startsWith('ai_') || e.reason === 'busy' ? 'danger' : 'neutral' });
          setStatus('ended');
          teardown();
          break;
      }
    },
    [add, closeLines, stopPlayback, stream, teardown],
  );

  const start = useCallback(
    async (callerPhone: string) => {
      setError(undefined);
      setLines([]);
      setCallerOnFile(undefined);
      setMuted(false);
      setStatus('connecting');
      try {
        // Ask for the microphone first, so the one-minute ticket isn't spent on the permission prompt.
        mic.current = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        const { ticket } = await api.post<{ ticket: string }>('/ai/voice/ticket', { callerPhone });

        playCtx.current = new AudioContext({ sampleRate: 24_000 });
        const cap = new AudioContext();
        captureCtx.current = cap;
        await cap.audioWorklet.addModule('/voice-capture-worklet.js');
        const node = new AudioWorkletNode(cap, 'voice-capture');
        const silent = cap.createGain();
        silent.gain.value = 0;
        cap.createMediaStreamSource(mic.current).connect(node).connect(silent).connect(cap.destination);

        const socket = new WebSocket(`${socketBase()}/api/v1/ai/voice?ticket=${encodeURIComponent(ticket)}`);
        socket.binaryType = 'arraybuffer';
        ws.current = socket;
        node.port.onmessage = (m: MessageEvent<{ pcm: ArrayBuffer; level: number }>) => {
          setLevel(mutedRef.current ? 0 : m.data.level);
          if (ready.current && !mutedRef.current && socket.readyState === WebSocket.OPEN) socket.send(m.data.pcm);
        };
        socket.onmessage = (m) => {
          if (m.data instanceof ArrayBuffer) play(m.data);
          else {
            try {
              onEvent(JSON.parse(String(m.data)) as VoiceEvent);
            } catch {
              /* ignore */
            }
          }
        };
        socket.onclose = () => {
          ws.current = null;
          setStatus((s) => (s === 'ended' ? s : 'ended'));
          teardown();
        };
        socket.onerror = () => setError('Couldn’t connect to the voice service. Is the API running and the voice agent switched on?');
      } catch (err) {
        teardown();
        setStatus('idle');
        const name = (err as { name?: string }).name;
        setError(
          name === 'NotAllowedError'
            ? 'Microphone access was blocked. Allow the microphone for this site and try again.'
            : name === 'NotFoundError'
              ? 'No microphone found.'
              : err instanceof Error
                ? err.message
                : 'Couldn’t start the call.',
        );
      }
    },
    [onEvent, play, teardown],
  );

  const hangUp = useCallback(() => {
    const s = ws.current;
    if (s?.readyState === WebSocket.OPEN) s.send(JSON.stringify({ type: 'hangup' }));
    else teardown();
  }, [teardown]);

  /** Typed caller input, e.g. when there's no microphone or the room is noisy. */
  const say = useCallback(
    (text: string) => {
      const s = ws.current;
      const t = text.trim();
      if (!t || s?.readyState !== WebSocket.OPEN) return;
      stopPlayback();
      closeLines();
      add({ who: 'caller', text: t });
      s.send(JSON.stringify({ type: 'text', text: t }));
    },
    [add, closeLines, stopPlayback],
  );

  // Leaving the page ends the call.
  useEffect(
    () => () => {
      ws.current?.close();
      teardown();
    },
    [teardown],
  );

  return { status, lines, level, agentSpeaking, callerOnFile, error, muted, setMuted, start, hangUp, say };
}
