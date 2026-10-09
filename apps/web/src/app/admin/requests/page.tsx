'use client';

import { can, DAY_PERIOD_LABELS } from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, Send, XCircle } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { PageTitle } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, Skeleton, Textarea } from '@/components/ui/primitives';
import { Dialog, DialogContent } from '@/components/ui/radix';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { VisitOptionDTO, VisitOptionsDTO, VisitRequestDTO } from '@/lib/api/types';
import { cn, fmt, fmtDateTime } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';

const TABS = [
  { id: '', label: 'Open' },
  { id: 'SCHEDULED', label: 'Confirmed' },
  { id: 'DECLINED', label: 'Declined' },
  { id: 'CANCELLED', label: 'Cancelled by patient' },
] as const;

const dayLong = (iso: string) => fmt(`${iso}T12:00:00+05:30`, { weekday: 'long', day: 'numeric', month: 'long' });
const periodText = (r: VisitRequestDTO) => `${DAY_PERIOD_LABELS[r.period].label} (${DAY_PERIOD_LABELS[r.period].hint})`;

function RequestsInner() {
  const role = useAuth((s) => s.user!.role);
  const params = useSearchParams();
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('');
  const q = useApiQuery<VisitRequestDTO[]>(['visit-requests', tab], `/visit-requests${tab ? `?status=${tab}` : ''}`, { refetchInterval: 30_000 });
  const [open, setOpen] = useState<VisitRequestDTO>();
  const focus = params.get('focus');
  useEffect(() => {
    if (focus && q.data && !open) {
      const r = q.data.find((x) => x.id === focus);
      if (r && ['PENDING', 'ALTERNATIVES_OFFERED'].includes(r.status)) setOpen(r);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, q.data]);
  const canRespond = can(role, 'appointment:approve');

  return (
    <>
      <PageTitle title="Visit requests" subtitle="Patients choose a day and morning, afternoon or evening. Confirm an exact time, or offer alternatives. The patient is messaged automatically either way." />
      <div className="mb-5 flex flex-wrap gap-2" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn('rounded-full border px-4 py-1.5 text-sm', tab === t.id ? 'border-ink-900 bg-ink-900 text-white' : 'border-ink-900/15 bg-white text-ink-600 hover:bg-porcelain-50')}
          >
            {t.label}
          </button>
        ))}
      </div>
      {q.isLoading && <Skeleton className="h-60" />}
      {q.error && <p className="text-sm text-danger">{q.error.message}</p>}
      {q.data?.length === 0 && (
        <Card className="p-8">
          <EmptyState title={tab ? 'Nothing here' : 'No requests waiting'} description={tab ? undefined : 'New requests from the patient portal appear here.'} />
        </Card>
      )}
      <div className="space-y-3">
        {q.data?.map((r) => (
          <Card key={r.id} className={cn('p-5', focus === r.id && 'ring-2 ring-champagne-500')}>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-ink-900">
                  {r.patient?.firstName} {r.patient?.lastName} <span className="font-mono text-xs text-ink-400">{r.patient?.patientCode}</span>
                </p>
                <p className="text-sm text-ink-600">
                  {r.service.name} · <strong>{dayLong(r.date)}</strong> · {periodText(r)}
                </p>
                <p className="text-xs text-ink-400">
                  {r.doctor ? `Asked for ${r.doctor.title} ${r.doctor.displayName}` : 'Any doctor'} · {r.patient?.phone} · requested {fmtDateTime(r.createdAt)} · {r.reference}
                </p>
                {r.patientNotes && <p className="mt-2 rounded-lg bg-porcelain-100 px-3 py-2 text-sm whitespace-pre-line text-ink-700">{r.patientNotes}</p>}
                {r.status === 'ALTERNATIVES_OFFERED' && (
                  <p className="mt-2 text-xs text-ink-500">Offered: {r.offeredOptions.map((o) => `${fmtDateTime(o.start)} (${o.doctorName})`).join(' · ')}</p>
                )}
                {r.status === 'SCHEDULED' && r.appointment && (
                  <p className="mt-2 text-sm text-[#006300]">
                    Confirmed for {fmtDateTime(r.appointment.startsAt)} with {r.appointment.doctor.title} {r.appointment.doctor.displayName} · {r.appointment.reference}
                  </p>
                )}
                {r.status === 'DECLINED' && r.clinicMessage && <p className="mt-2 text-sm text-ink-500">Reason: {r.clinicMessage}</p>}
              </div>
              <div className="flex flex-col items-end gap-2">
                {r.status === 'PENDING' && <Badge tone="gold">New</Badge>}
                {r.status === 'ALTERNATIVES_OFFERED' && <Badge tone="neutral">Waiting for patient</Badge>}
                {r.status === 'SCHEDULED' && <Badge tone="success">Confirmed</Badge>}
                {r.status === 'DECLINED' && <Badge tone="neutral">Declined</Badge>}
                {r.status === 'CANCELLED' && <Badge tone="neutral">Cancelled</Badge>}
                {canRespond && ['PENDING', 'ALTERNATIVES_OFFERED'].includes(r.status) && (
                  <Button size="sm" variant="ink" onClick={() => setOpen(r)}>
                    {r.status === 'PENDING' ? 'Respond' : 'Change'}
                  </Button>
                )}
              </div>
            </div>
          </Card>
        ))}
      </div>
      {open && <RespondDialog request={open} onClose={() => setOpen(undefined)} />}
    </>
  );
}

function RespondDialog({ request: r, onClose }: { request: VisitRequestDTO; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useApiQuery<VisitOptionsDTO>(['visit-options', r.id], `/visit-requests/${r.id}/options`);
  const [chosen, setChosen] = useState<VisitOptionDTO>();
  const [offer, setOffer] = useState<string[]>();
  const [message, setMessage] = useState('');
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState(`We're very sorry, we're unable to arrange this visit at the moment. Please call us and we'll be happy to help.`);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();

  const suggested = q.data?.suggested ?? [];
  const selectedOffer = offer ?? suggested.map((s) => `${s.doctorId}|${s.start}`);
  const byDoctor = new Map<string, VisitOptionDTO[]>();
  for (const s of q.data?.sameDay ?? []) byDoctor.set(s.doctorName, [...(byDoctor.get(s.doctorName) ?? []), s]);

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(undefined);
    try {
      await fn();
      await Promise.all(['visit-requests', 'appointments', 'analytics'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Action failed');
      await qc.invalidateQueries({ queryKey: ['visit-options', r.id] });
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-2xl"
        title={`${r.patient?.firstName} ${r.patient?.lastName} · ${r.service.name}`}
        description={`Asked for ${dayLong(r.date)}, ${periodText(r).toLowerCase()}${r.doctor ? ` with ${r.doctor.title} ${r.doctor.displayName}` : ''}.`}
      >
        {q.isLoading && <Skeleton className="h-48" />}
        {q.error && <p className="text-sm text-danger">{q.error.message}</p>}
        {q.data && (
          <div className="space-y-6">
            <section>
              <h3 className="text-sm font-semibold text-ink-900">1 · Confirm a time on the requested day</h3>
              {byDoctor.size === 0 ? (
                <p className="mt-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">The diary is full in that part of the day. Offer alternatives below and the patient will be told politely.</p>
              ) : (
                <div className="mt-3 space-y-3">
                  {[...byDoctor.entries()].map(([doctor, slots]) => (
                    <div key={doctor}>
                      <p className="mb-1.5 text-xs text-ink-500">{doctor}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {slots.map((s) => {
                          const active = chosen?.start === s.start && chosen.doctorId === s.doctorId;
                          return (
                            <button
                              key={`${s.doctorId}-${s.start}`}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setChosen(s)}
                              className={cn('rounded-lg border px-2.5 py-1 text-sm', active ? 'border-ink-900 bg-ink-900 text-white' : 'border-ink-900/10 hover:border-champagne-500 hover:bg-champagne-200/40')}
                            >
                              {s.localTime}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  <Button variant="success" disabled={!chosen || !!busy} loading={busy === 'schedule'} onClick={() => chosen && void run('schedule', () => api.post(`/visit-requests/${r.id}/schedule`, { doctorId: chosen.doctorId, start: chosen.start }))}>
                    <CalendarCheck /> Confirm {chosen ? `${chosen.localTime} with ${chosen.doctorName}` : 'selected time'}
                  </Button>
                  <p className="text-xs text-ink-400">The patient receives the confirmation with the exact time, and reminders are scheduled.</p>
                </div>
              )}
            </section>

            <section className="border-t border-ink-900/[0.06] pt-5">
              <h3 className="text-sm font-semibold text-ink-900">2 · Or offer other times</h3>
              {suggested.length === 0 ? (
                <p className="mt-2 text-sm text-ink-500">No free times in the next three weeks.</p>
              ) : (
                <>
                  <p className="mt-1 text-xs text-ink-500">Nearest free times, same part of the day first. The patient picks one in their portal and it’s confirmed automatically.</p>
                  <div className="mt-3 space-y-2">
                    {suggested.map((s) => {
                      const key = `${s.doctorId}|${s.start}`;
                      const on = selectedOffer.includes(key);
                      return (
                        <label key={key} className="flex items-center gap-2 text-sm text-ink-700">
                          <input type="checkbox" className="size-4 accent-ink-900" checked={on} onChange={(e) => setOffer(e.target.checked ? [...selectedOffer, key] : selectedOffer.filter((k) => k !== key))} />
                          {fmtDateTime(s.start)} · {s.doctorName}
                        </label>
                      );
                    })}
                  </div>
                  <label htmlFor="offer-msg" className="mt-4 block text-xs font-medium text-ink-600">
                    Personal note (optional, added to the automatic message)
                  </label>
                  <Textarea id="offer-msg" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={500} placeholder="e.g. Dr Rao is in surgery that morning — we hope one of these suits you." />
                  <Button
                    className="mt-3"
                    variant="ink"
                    disabled={selectedOffer.length === 0 || !!busy}
                    loading={busy === 'offer'}
                    onClick={() =>
                      void run('offer', () =>
                        api.post(`/visit-requests/${r.id}/offer`, {
                          options: selectedOffer.slice(0, 3).map((k) => {
                            const [doctorId, start] = k.split('|');
                            return { doctorId, start };
                          }),
                          message: message.trim() || undefined,
                        }),
                      )
                    }
                  >
                    <Send /> Send {Math.min(selectedOffer.length, 3)} alternative{selectedOffer.length === 1 ? '' : 's'} to the patient
                  </Button>
                </>
              )}
            </section>

            <section className="border-t border-ink-900/[0.06] pt-5">
              {!declining ? (
                <button type="button" className="text-sm text-ink-500 underline underline-offset-4 hover:text-ink-900" onClick={() => setDeclining(true)}>
                  Decline this request instead
                </button>
              ) : (
                <>
                  <label htmlFor="decline-msg" className="block text-xs font-medium text-ink-600">
                    Message to the patient
                  </label>
                  <Textarea id="decline-msg" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
                  <Button className="mt-3" variant="danger" disabled={reason.trim().length < 3 || !!busy} loading={busy === 'decline'} onClick={() => void run('decline', () => api.post(`/visit-requests/${r.id}/decline`, { reason: reason.trim() }))}>
                    <XCircle /> Decline and notify
                  </Button>
                </>
              )}
            </section>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function VisitRequestsPage() {
  return (
    <Suspense>
      <RequestsInner />
    </Suspense>
  );
}
