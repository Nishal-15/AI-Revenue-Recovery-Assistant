'use client';

import { useQueryClient } from '@tanstack/react-query';
import { RotateCcw, Send, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import { cn } from '@/lib/utils';

interface Reply {
  conversationId: string;
  reply: string;
  bookingsChanged: boolean;
  escalated: boolean;
}

interface Line {
  from: 'patient' | 'assistant';
  text: string;
  failed?: boolean;
}

const GREETING = 'Hello! I can request a visit for you, show your bookings, or cancel one. What would you like to do?';
const SUGGESTIONS = ['Book a check-up next week', 'Show my bookings', 'I need to cancel an appointment'];

/**
 * Chat with the booking assistant (POST /ai/portal-assistant). It acts only as the signed-in
 * patient and uses the same visit-request rules as the form below. Hidden when the clinic hasn't
 * switched it on. The conversation lives in this page only.
 */
export function BookingAssistant() {
  const status = useApiQuery<{ enabled: boolean }>(['ai', 'portal-assistant'], '/ai/portal-assistant/status', { staleTime: 5 * 60_000 });
  const qc = useQueryClient();
  const [lines, setLines] = useState<Line[]>([{ from: 'assistant', text: GREETING }]);
  const [conversationId, setConversationId] = useState<string>();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const log = useRef<HTMLOListElement>(null);

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' });
  }, [lines, busy]);

  if (!status.data?.enabled) return null;

  async function send(text: string) {
    const message = text.trim();
    if (!message || busy) return;
    setDraft('');
    setLines((ls) => [...ls, { from: 'patient', text: message }]);
    setBusy(true);
    try {
      const r = await api.post<Reply>('/ai/portal-assistant', { conversationId, message });
      setConversationId(r.conversationId);
      setLines((ls) => [...ls, { from: 'assistant', text: r.reply }]);
      if (r.bookingsChanged) {
        await Promise.all([
          qc.invalidateQueries({ queryKey: ['me', 'visit-requests'] }),
          qc.invalidateQueries({ queryKey: ['me', 'appointments'] }),
          qc.invalidateQueries({ queryKey: ['me', 'dashboard'] }),
        ]);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setConversationId(undefined);
      setLines((ls) => [...ls, { from: 'assistant', text: err instanceof ApiError ? err.message : 'Something went wrong. Please try again.', failed: true }]);
    } finally {
      setBusy(false);
    }
  }

  const restart = () => {
    setConversationId(undefined);
    setLines([{ from: 'assistant', text: GREETING }]);
  };

  return (
    <Card className="mb-8 max-w-3xl overflow-hidden p-0">
      <div className="flex items-center gap-3 border-b border-ink-900/[0.06] px-5 py-4">
        <span className="grid size-9 place-items-center rounded-full bg-ink-900 text-champagne-300">
          <Sparkles className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-xl text-ink-900">Booking assistant</h2>
          <p className="text-xs text-ink-400">Requests a visit for you. The clinic still confirms the exact time.</p>
        </div>
        {lines.length > 1 && (
          <Button variant="ghost" size="sm" onClick={restart} disabled={busy} aria-label="Start a new chat" title="New chat">
            <RotateCcw />
          </Button>
        )}
      </div>

      <ol ref={log} className="max-h-[26rem] space-y-3 overflow-y-auto bg-porcelain-50 px-5 py-4" aria-live="polite" aria-label="Conversation">
        {lines.map((l, i) => (
          <li key={i} className={cn('flex', l.from === 'patient' ? 'justify-end' : 'justify-start')}>
            <p
              className={cn(
                'max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-line',
                l.from === 'patient' ? 'bg-ink-900 text-porcelain-50' : 'border border-ink-900/[0.06] bg-white text-ink-800',
                l.failed && 'border-danger/30 text-danger',
              )}
            >
              <span className="sr-only">{l.from === 'patient' ? 'You: ' : 'Assistant: '}</span>
              {l.text}
            </p>
          </li>
        ))}
        {busy && (
          <li className="flex justify-start" role="status">
            <span className="rounded-2xl border border-ink-900/[0.06] bg-white px-4 py-2.5 text-sm text-ink-400">Thinking…</span>
          </li>
        )}
      </ol>

      {lines.length === 1 && (
        <div className="flex flex-wrap gap-2 px-5 pt-3">
          {SUGGESTIONS.map((s) => (
            <button key={s} type="button" onClick={() => void send(s)} className="rounded-full border border-ink-900/15 bg-white px-3 py-1.5 text-xs text-ink-600 hover:border-champagne-500">
              {s}
            </button>
          ))}
        </div>
      )}

      <form
        className="flex items-end gap-2 px-5 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <label htmlFor="assistant-input" className="sr-only">
          Message the booking assistant
        </label>
        <textarea
          id="assistant-input"
          rows={1}
          value={draft}
          maxLength={2000}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send(draft);
            }
          }}
          placeholder="e.g. A cleaning on Saturday morning"
          className="max-h-32 min-h-11 flex-1 resize-none rounded-xl border border-ink-900/10 bg-white px-4 py-2.5 text-sm text-ink-900 placeholder:text-ink-400 focus:border-champagne-500 focus:outline-none"
        />
        <Button type="submit" variant="ink" disabled={busy || !draft.trim()} aria-label="Send">
          <Send />
        </Button>
      </form>
      <p className="px-5 pb-4 text-[11px] text-ink-400">The assistant can’t give medical advice. In an emergency, call the clinic.</p>
    </Card>
  );
}
