'use client';

import { can } from '@aesthetiq/shared';
import { Mic, MicOff, Phone, PhoneOff, Send } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { PageTitle } from '@/components/admin/shell';
import { useVoiceCall, type TranscriptLine } from '@/components/voice/use-voice-call';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, Field, Input, Skeleton } from '@/components/ui/primitives';
import { useApiQuery } from '@/lib/api/hooks';
import { cn } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';

interface VoiceCallRow {
  id: string;
  createdAt: string;
  turnCount: number;
  escalated: boolean;
  patientId: string | null;
}

interface Transcript {
  turns: { role: 'user' | 'assistant'; text: string }[];
}

const EVENT_TONE: Record<NonNullable<TranscriptLine['tone']>, string> = {
  neutral: 'text-ink-500',
  success: 'text-success font-medium',
  warning: 'text-amber-700',
  danger: 'text-danger font-medium',
};

const when = (iso: string) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

/**
 * Try the AI phone receptionist from the browser before it's connected to the clinic's phone line.
 * Enter the number the "caller" is ringing from (a patient's number to test verification, or a new
 * one), then talk in Tamil, English or Hindi. Bookings are real: they appear in Appointments as
 * requests waiting for approval.
 */
export default function VoiceAgentPage() {
  const role = useAuth((s) => s.user!.role);
  const status = useApiQuery<{ enabled: boolean; activeCalls: number }>(['voice-status'], '/ai/voice/status');
  const calls = useApiQuery<VoiceCallRow[]>(['voice-calls'], '/ai/voice/calls');
  const call = useVoiceCall();
  const [phone, setPhone] = useState('');
  const [typed, setTyped] = useState('');
  const [openCall, setOpenCall] = useState<string>();
  const transcript = useApiQuery<Transcript>(['ai-conversation', openCall], openCall ? `/ai/conversations/${openCall}` : null);
  const end = useRef<HTMLDivElement>(null);

  // Braces matter: newer browsers return a Promise from scrollIntoView, which React would treat as a cleanup.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [call.lines]);
  const refetchCalls = calls.refetch;
  useEffect(() => {
    if (call.status === 'ended') void refetchCalls();
  }, [call.status, refetchCalls]);

  if (!can(role, 'appointment:create')) return <EmptyState title="Not permitted" description="Your role can’t use the voice agent." />;

  const inCall = call.status === 'connecting' || call.status === 'live';
  const phoneOk = /^\+?[0-9 ()-]{8,20}$/.test(phone.trim());

  return (
    <div>
      <PageTitle title="Voice agent" subtitle="Try the AI phone receptionist: it answers in Tamil, English or Hindi, checks free times and books visits for approval." />

      {status.data && !status.data.enabled && (
        <Card className="mb-6 p-5 text-sm text-ink-700">
          The voice agent is switched off. Set <code>AI_VOICE_AGENT_ENABLED=true</code> (and a Gemini key) in the API settings, then restart the API.
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-[22rem_1fr]">
        <Card className="h-fit space-y-5 p-6">
          <Field label="Caller’s mobile number" htmlFor="caller-phone" hint="As if they were ringing from this number. Use a patient’s number to test the date-of-birth check, or any other number for a new caller.">
            <Input id="caller-phone" inputMode="tel" autoComplete="off" placeholder="98765 43210" value={phone} disabled={inCall} onChange={(e) => setPhone(e.target.value)} />
          </Field>

          {!inCall ? (
            <Button variant="gold" className="w-full" disabled={!phoneOk || status.data?.enabled === false} onClick={() => void call.start(phone)}>
              <Phone /> Start test call
            </Button>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-3 rounded-2xl bg-porcelain-100 px-4 py-3 text-sm">
                <span className={cn('size-2.5 rounded-full', call.status === 'live' ? 'animate-pulse bg-success' : 'bg-champagne-500')} aria-hidden />
                <span className="text-ink-700">{call.status === 'connecting' ? 'Connecting…' : call.agentSpeaking ? 'Aria is speaking' : 'Listening'}</span>
                {call.callerOnFile !== undefined && (
                  <Badge tone={call.callerOnFile ? 'info' : 'mist'} className="ml-auto">
                    {call.callerOnFile ? 'Number on file' : 'New caller'}
                  </Badge>
                )}
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-porcelain-200" aria-label="Microphone level">
                <div className="h-full bg-champagne-500 transition-[width] duration-100" style={{ width: `${Math.min(100, Math.round(call.level * 140))}%` }} />
              </div>
              <div className="flex gap-2">
                <Button variant="outline" className="flex-1" onClick={() => call.setMuted(!call.muted)} aria-pressed={call.muted}>
                  {call.muted ? <MicOff /> : <Mic />} {call.muted ? 'Unmute' : 'Mute'}
                </Button>
                <Button variant="danger" className="flex-1" onClick={call.hangUp}>
                  <PhoneOff /> Hang up
                </Button>
              </div>
            </div>
          )}

          {call.error && (
            <p role="alert" className="text-sm text-danger">
              {call.error}
            </p>
          )}

          <div className="space-y-1.5 border-t border-ink-900/8 pt-4 text-xs leading-relaxed text-ink-500">
            <p>Use headphones if you can, so the agent doesn’t hear itself.</p>
            <p>Bookings are real requests: approve or decline them in Appointments. Only the text transcript is kept; audio isn’t recorded.</p>
            {status.data && <p>Calls in progress: {status.data.activeCalls}</p>}
          </div>
        </Card>

        <Card className="flex min-h-[28rem] flex-col p-0">
          <div className="flex-1 space-y-3 overflow-y-auto p-6" aria-live="polite">
            {call.lines.length === 0 && (
              <p className="py-16 text-center text-sm text-ink-400">{inCall ? 'Aria will greet the caller in a moment…' : 'The conversation appears here as it happens.'}</p>
            )}
            {call.lines.map((l) =>
              l.who === 'event' ? (
                <p key={l.id} className={cn('text-center text-xs', EVENT_TONE[l.tone ?? 'neutral'])}>
                  {l.text}
                </p>
              ) : (
                <div key={l.id} className={cn('flex', l.who === 'caller' ? 'justify-end' : 'justify-start')}>
                  <div
                    className={cn(
                      'max-w-[80%] rounded-2xl px-4 py-2.5 text-[0.95rem] leading-relaxed',
                      l.who === 'caller' ? 'bg-ink-900 text-porcelain-50' : 'bg-porcelain-100 text-ink-800',
                      l.open && 'opacity-80',
                    )}
                  >
                    <span className="mb-0.5 block text-[0.7rem] uppercase tracking-wider opacity-60">{l.who === 'caller' ? 'Caller' : 'Aria'}</span>
                    {l.text}
                  </div>
                </div>
              ),
            )}
            <div ref={end} />
          </div>
          <form
            className="flex gap-2 border-t border-ink-900/8 p-4"
            onSubmit={(e) => {
              e.preventDefault();
              call.say(typed);
              setTyped('');
            }}
          >
            <Input aria-label="Type what the caller says" placeholder={call.status === 'live' ? 'Or type what the caller says…' : 'Start a call to talk or type'} value={typed} disabled={call.status !== 'live'} onChange={(e) => setTyped(e.target.value)} maxLength={500} />
            <Button type="submit" variant="ink" size="icon" disabled={call.status !== 'live' || !typed.trim()} aria-label="Send">
              <Send />
            </Button>
          </form>
        </Card>
      </div>

      <h2 className="mb-3 mt-10 text-2xl text-ink-900">Recent voice calls</h2>
      <Card className="divide-y divide-ink-900/8 p-0">
        {calls.isLoading && <Skeleton className="m-4 h-10" />}
        {calls.data?.length === 0 && <p className="p-6 text-sm text-ink-500">No calls yet.</p>}
        {calls.data?.map((c) => (
          <div key={c.id}>
            <button type="button" className="flex w-full items-center gap-3 px-5 py-3.5 text-left text-sm hover:bg-porcelain-100/60" onClick={() => setOpenCall(openCall === c.id ? undefined : c.id)} aria-expanded={openCall === c.id}>
              <span className="text-ink-800">{when(c.createdAt)}</span>
              <span className="text-ink-500">{c.turnCount} caller turns</span>
              {c.patientId && <Badge tone="info">Patient identified</Badge>}
              {c.escalated && <Badge tone="warning">Sent to reception</Badge>}
              <span className="ml-auto text-xs text-champagne-700">{openCall === c.id ? 'Hide' : 'Transcript'}</span>
            </button>
            {openCall === c.id && (
              <div className="space-y-2 bg-porcelain-50 px-5 py-4 text-sm">
                {transcript.isLoading && <Skeleton className="h-16" />}
                {transcript.data?.turns.map((t, i) => (
                  <p key={i} className={t.role === 'user' ? 'text-ink-800' : 'text-ink-600'}>
                    <span className="mr-2 text-xs uppercase tracking-wider text-ink-400">{t.role === 'user' ? 'Caller' : 'Aria'}</span>
                    {t.text}
                  </p>
                ))}
              </div>
            )}
          </div>
        ))}
      </Card>
    </div>
  );
}
