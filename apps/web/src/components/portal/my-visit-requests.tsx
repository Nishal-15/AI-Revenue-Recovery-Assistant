'use client';

import { DAY_PERIOD_LABELS } from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, Clock } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, Card, Textarea } from '@/components/ui/primitives';
import { Dialog, DialogContent } from '@/components/ui/radix';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { VisitRequestDTO } from '@/lib/api/types';
import { fmt, fmtDateTime } from '@/lib/utils';

const dayText = (r: VisitRequestDTO) => `${fmt(`${r.date}T12:00:00+05:30`, { weekday: 'long', day: 'numeric', month: 'long' })} · ${DAY_PERIOD_LABELS[r.period].label}`;

/** The patient's open visit requests: waiting, alternatives to choose from, or recently declined. */
export function MyVisitRequests() {
  const qc = useQueryClient();
  const q = useApiQuery<VisitRequestDTO[]>(['me', 'visit-requests'], '/me/visit-requests', { refetchInterval: 60_000 });
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [reopening, setReopening] = useState<VisitRequestDTO>();
  const recent = Date.now() - 14 * 86_400_000;
  const rows = (q.data ?? []).filter((r) => ['PENDING', 'ALTERNATIVES_OFFERED'].includes(r.status) || (r.status === 'DECLINED' && new Date(r.handledAt ?? r.createdAt).getTime() > recent));
  if (!rows.length) return null;

  async function act(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(undefined);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ['me'] });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
      await qc.invalidateQueries({ queryKey: ['me', 'visit-requests'] });
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section className="mb-8">
      <h2 className="mb-3 text-2xl text-ink-900">Your requests</h2>
      {error && (
        <p role="alert" className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-900">
          {error}
        </p>
      )}
      <div className="space-y-3">
        {rows.map((r) => (
          <Card key={r.id} className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-medium text-ink-900">{r.service.name}</p>
                <p className="text-sm text-ink-500">
                  Requested: {dayText(r)}
                  {r.doctor ? ` · ${r.doctor.title} ${r.doctor.displayName}` : ''}
                </p>
                <p className="font-mono text-xs text-ink-400">{r.reference}</p>
              </div>
              {r.status === 'PENDING' && (
                <Badge tone="gold">
                  <Clock className="mr-1 inline size-3" aria-hidden /> Awaiting confirmation
                </Badge>
              )}
              {r.status === 'ALTERNATIVES_OFFERED' && <Badge tone="gold">Please choose a time</Badge>}
              {r.status === 'DECLINED' && <Badge tone="neutral">Not available</Badge>}
            </div>

            {r.status === 'PENDING' && <p className="mt-3 text-sm text-ink-600">Thank you — our team is checking the doctor’s diary and will confirm the exact time shortly.</p>}

            {r.status === 'ALTERNATIVES_OFFERED' && (
              <div className="mt-4 rounded-2xl bg-champagne-200/30 p-4">
                <p className="text-sm text-ink-700">We’re sorry — the doctor is fully booked at the time you asked for. These times are available; choose one and it’s confirmed straight away.</p>
                {r.clinicMessage && <p className="mt-2 text-sm text-ink-600 italic">“{r.clinicMessage}”</p>}
                <div className="mt-4 flex flex-wrap gap-2">
                  {r.offeredOptions.map((o) => (
                    <Button
                      key={`${o.doctorId}-${o.start}`}
                      variant="outline"
                      loading={busy === `${r.id}-${o.start}`}
                      disabled={!!busy}
                      onClick={() => void act(`${r.id}-${o.start}`, () => api.post(`/me/visit-requests/${r.id}/accept`, { doctorId: o.doctorId, start: o.start }))}
                    >
                      <CalendarCheck aria-hidden /> {fmtDateTime(o.start)}
                      {o.doctorName && <span className="text-xs text-ink-400">· {o.doctorName}</span>}
                    </Button>
                  ))}
                </div>
                <button type="button" className="mt-3 text-sm text-ink-500 underline underline-offset-4 hover:text-ink-900" onClick={() => setReopening(r)}>
                  None of these suit me
                </button>
              </div>
            )}

            {r.status === 'DECLINED' && (
              <p className="mt-3 text-sm text-ink-600">
                We’re sorry we couldn’t arrange this visit.{r.clinicMessage ? ` ${r.clinicMessage}` : ''} You’re welcome to send a new request any time.
              </p>
            )}

            {['PENDING', 'ALTERNATIVES_OFFERED'].includes(r.status) && (
              <div className="mt-4 text-right">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!!busy}
                  onClick={() => {
                    if (confirm('Cancel this request?')) void act(`${r.id}-cancel`, () => api.post(`/me/visit-requests/${r.id}/cancel`, {}));
                  }}
                >
                  Cancel request
                </Button>
              </div>
            )}
          </Card>
        ))}
      </div>

      {reopening && (
        <Dialog open onOpenChange={(o) => !o && setReopening(undefined)}>
          <DialogContent title="Ask for other times" description="Tell us what would work better and our team will get back to you.">
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const note = String(new FormData(e.currentTarget).get('note') ?? '').trim();
                const r = reopening;
                setReopening(undefined);
                void act(`${r.id}-reopen`, () => api.post(`/me/visit-requests/${r.id}/reopen`, note ? { note } : {}));
              }}
            >
              <Textarea name="note" maxLength={500} placeholder="e.g. Any weekday after 5 pm, or Saturday morning" aria-label="What would suit you" />
              <Button type="submit" variant="ink" className="w-full">
                Send
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
