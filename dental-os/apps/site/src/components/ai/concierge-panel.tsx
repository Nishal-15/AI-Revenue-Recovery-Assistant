'use client';

import { ArrowUp, CalendarCheck, Loader2, Phone, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api/client';
import { site } from '@/lib/site-config';
import { cn } from '@/lib/utils';

interface Msg {
  role: 'user' | 'assistant';
  text: string;
  booking?: { reference: string; status: string; when: string };
}

interface ReplyDTO {
  conversationId: string;
  reply: string;
  booking?: Msg['booking'];
  escalated: boolean;
  demo?: boolean;
}

const SUGGESTIONS = ['Book a consultation', 'How much do implants cost?', 'What are your hours?', 'I have a toothache'];
const STORE = 'aq-concierge';

export default function ConciergePanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [messages, setMessages] = useState<Msg[]>([
    { role: 'assistant', text: 'Good day — I’m Aria, the äesthetiq concierge. I can answer questions, check real availability and request a booking for you. How may I help?' },
  ]);
  const [conversationId, setConversationId] = useState<string>();
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Resume the conversation for this tab (sessionStorage — cleared when the tab closes).
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(STORE) ?? 'null') as { id: string; messages: Msg[] } | null;
      if (saved) {
        setConversationId(saved.id);
        setMessages(saved.messages);
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (conversationId) sessionStorage.setItem(STORE, JSON.stringify({ id: conversationId, messages }));
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' });
  }, [messages, conversationId]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  async function send(text: string) {
    const message = text.trim();
    if (!message || busy) return;
    setInput('');
    setMessages((m) => [...m, { role: 'user', text: message }]);
    setBusy(true);
    try {
      const res = await api.post<ReplyDTO>('/ai/receptionist', { conversationId, message });
      setConversationId(res.conversationId);
      setDemo(!!res.demo);
      setMessages((m) => [...m, { role: 'assistant', text: res.reply, booking: res.booking }]);
    } catch (err) {
      const text =
        err instanceof ApiError && err.status === 429
          ? 'You’re sending messages quickly — please wait a moment.'
          : err instanceof ApiError && err.message
            ? err.message
            : `I couldn’t connect just now. Please call us on ${site.phone} or message us on WhatsApp.`;
      setMessages((m) => [...m, { role: 'assistant', text }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      id="concierge-panel"
      aria-label="AI concierge chat"
      hidden={!open}
      className="fixed right-3 bottom-24 z-50 flex h-[min(38rem,calc(100svh-8rem))] w-[calc(100vw-1.5rem)] max-w-[25rem] flex-col overflow-hidden rounded-3xl bg-porcelain-50 shadow-lift ring-1 ring-ink-900/10 sm:right-6"
    >
      <header className="flex items-center justify-between gap-3 bg-ink-900 px-5 py-4 text-porcelain-50">
        <div>
          <p className="font-display text-xl leading-none">Aria</p>
          <p className="mt-1 text-xs text-porcelain-200/70">AI concierge · replies instantly{demo ? ' · demo mode' : ''}</p>
        </div>
        <div className="flex items-center gap-1">
          <a href={site.phoneHref} className="rounded-full p-2 text-porcelain-200 hover:bg-white/10" aria-label="Call the clinic">
            <Phone className="size-4" />
          </a>
          <button type="button" onClick={onClose} className="rounded-full p-2 text-porcelain-200 hover:bg-white/10" aria-label="Close chat">
            <X className="size-4" />
          </button>
        </div>
      </header>

      <div ref={scroller} className="flex-1 space-y-3 overflow-y-auto px-4 py-5" aria-live="polite">
        {messages.map((m, i) => (
          <div key={i} className={cn('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
            <div
              className={cn(
                'max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-line',
                m.role === 'user' ? 'rounded-br-md bg-ink-900 text-porcelain-50' : 'rounded-bl-md bg-white text-ink-700 shadow-soft',
              )}
            >
              {m.text}
              {m.booking && (
                <div className="mt-3 flex items-center gap-2 rounded-xl bg-champagne-200/60 px-3 py-2 text-xs text-ink-800">
                  <CalendarCheck className="size-4 text-champagne-700" aria-hidden />
                  <span>
                    <strong>{m.booking.reference}</strong> · {m.booking.when} · {m.booking.status.toLowerCase()}
                  </span>
                </div>
              )}
            </div>
          </div>
        ))}
        {busy && (
          <div className="flex items-center gap-2 text-xs text-ink-400">
            <Loader2 className="size-3.5 animate-spin" /> Aria is typing…
          </div>
        )}
        {messages.length === 1 && (
          <div className="flex flex-wrap gap-2 pt-2">
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" onClick={() => send(s)} className="rounded-full border border-ink-900/10 bg-white px-3 py-1.5 text-xs text-ink-600 hover:border-champagne-500 hover:text-ink-900">
                {s}
              </button>
            ))}
          </div>
        )}
      </div>

      <form
        className="border-t border-ink-900/[0.07] bg-white p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <div className="flex items-end gap-2 rounded-2xl bg-porcelain-100 p-1.5 pl-4">
          <label htmlFor="concierge-input" className="sr-only">
            Message
          </label>
          <textarea
            ref={inputRef}
            id="concierge-input"
            rows={1}
            value={input}
            maxLength={2000}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send(input);
              }
            }}
            placeholder="Ask about treatments or book a visit…"
            className="max-h-28 flex-1 resize-none bg-transparent py-2 text-sm text-ink-900 placeholder:text-ink-300 focus:outline-none"
          />
          <button type="submit" disabled={busy || !input.trim()} className="grid size-9 place-items-center rounded-xl bg-ink-900 text-porcelain-50 disabled:opacity-40" aria-label="Send">
            <ArrowUp className="size-4" />
          </button>
        </div>
        <p className="mt-2 px-1 text-[0.68rem] leading-snug text-ink-400">
          AI assistant — not medical advice. Don’t share card numbers or passwords. For emergencies call {site.emergencyPhone}.
        </p>
      </form>
    </section>
  );
}
