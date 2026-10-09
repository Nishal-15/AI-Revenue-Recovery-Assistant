'use client';

import { can, localDateISO } from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Ban, CalendarClock, Check, LogIn, Play, UserX, X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/primitives';
import { Dialog, DialogContent } from '@/components/ui/radix';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { AppointmentDTO, AvailabilityDTO } from '@/lib/api/types';
import { CLINIC_TZ, fmt, fmtDateTime } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';

export function RiskPill({ risk, drivers }: { risk?: number | null; drivers?: string[] }) {
  if (risk == null) return null;
  const pct = Math.round(risk * 100);
  const level = risk >= 0.3 ? 'High' : risk >= 0.15 ? 'Medium' : 'Low';
  return (
    <span
      title={drivers?.length ? `No-show drivers: ${drivers.join(', ')}` : undefined}
      className={
        risk >= 0.3
          ? 'inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-800'
          : risk >= 0.15
            ? 'inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800'
            : 'inline-flex items-center gap-1 rounded-full bg-porcelain-200 px-2 py-0.5 text-xs text-ink-500'
      }
    >
      {risk >= 0.3 && <AlertTriangle className="size-3" aria-hidden />}
      {level} no-show risk · {pct}%
    </span>
  );
}

export function AppointmentActions({ a, compact }: { a: AppointmentDTO; compact?: boolean }) {
  const role = useAuth((s) => s.user!.role);
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [rejecting, setRejecting] = useState(false);
  const [rescheduling, setRescheduling] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const isToday = localDateISO(new Date(a.startsAt), CLINIC_TZ) === localDateISO(new Date(), CLINIC_TZ);
  const past = new Date(a.startsAt) < new Date();

  async function act(action: string, body: object = {}) {
    setBusy(action);
    setError(undefined);
    try {
      await api.post(`/appointments/${a.id}/${action}`, body);
      await Promise.all(['appointments', 'insights', 'waiting-room', 'analytics', 'timeline'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
      setRejecting(false);
      setRescheduling(false);
      setCancelling(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Action failed');
    } finally {
      setBusy(undefined);
    }
  }

  const size = compact ? 'sm' : 'sm';
  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap justify-end gap-2">
        {a.status === 'PENDING' && can(role, 'appointment:approve') && (
          <>
            <Button size={size} variant="success" loading={busy === 'approve'} onClick={() => act('approve')}>
              <Check /> Approve
            </Button>
            <Button size={size} variant="outline" onClick={() => setRejecting(true)}>
              <X /> Reject
            </Button>
          </>
        )}
        {['PENDING', 'CONFIRMED'].includes(a.status) && can(role, 'appointment:reschedule') && (
          <Button size={size} variant="outline" onClick={() => setRescheduling(true)}>
            <CalendarClock /> Reschedule
          </Button>
        )}
        {['PENDING', 'CONFIRMED'].includes(a.status) && !past && can(role, 'appointment:cancel') && (
          <Button size={size} variant="ghost" onClick={() => setCancelling(true)}>
            <Ban /> Cancel
          </Button>
        )}
        {a.status === 'CONFIRMED' && isToday && can(role, 'appointment:check-in') && (
          <Button size={size} variant="ink" loading={busy === 'check-in'} onClick={() => act('check-in')}>
            <LogIn /> Check in
          </Button>
        )}
        {a.status === 'CONFIRMED' && past && can(role, 'appointment:check-in') && (
          <Button size={size} variant="ghost" loading={busy === 'no-show'} onClick={() => act('no-show')}>
            <UserX /> No-show
          </Button>
        )}
        {a.status === 'CHECKED_IN' && can(role, 'waiting-room:manage') && (
          <Button size={size} variant="ink" loading={busy === 'start'} onClick={() => act('start')}>
            <Play /> Seat patient
          </Button>
        )}
        {a.status === 'IN_PROGRESS' && can(role, 'waiting-room:manage') && (
          <Button size={size} variant="success" loading={busy === 'complete'} onClick={() => act('complete')}>
            <Check /> Complete
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}

      <Dialog open={rejecting} onOpenChange={setRejecting}>
        <DialogContent title="Decline this request" description="The patient is notified on WhatsApp, SMS and email with a link to choose another time.">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim();
              if (reason.length >= 3) void act('reject', { reason });
            }}
            className="space-y-4"
          >
            <label htmlFor="reason" className="text-sm font-medium text-ink-700">
              Note to the patient
            </label>
            <Textarea id="reason" name="reason" required minLength={3} placeholder="e.g. Dr. Rao is in surgery that afternoon — please pick a morning slot." />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setRejecting(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" loading={busy === 'reject'}>
                Decline request
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={cancelling} onOpenChange={setCancelling}>
        <DialogContent title="Cancel this appointment" description={`${a.service.name} · ${fmtDateTime(a.startsAt)}. The slot is released and the patient is notified (if a messaging provider is configured).`}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const reason = String(new FormData(e.currentTarget).get('cancel-reason') ?? '').trim();
              void act('cancel', reason ? { reason } : {});
            }}
            className="space-y-4"
          >
            <label htmlFor={`cancel-reason-${a.id}`} className="text-sm font-medium text-ink-700">
              Reason (optional)
            </label>
            <Textarea id={`cancel-reason-${a.id}`} name="cancel-reason" maxLength={500} placeholder="e.g. Patient called to cancel" />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setCancelling(false)}>
                Keep appointment
              </Button>
              <Button type="submit" variant="danger" loading={busy === 'cancel'}>
                Cancel appointment
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {rescheduling && <RescheduleDialog a={a} busy={busy === 'reschedule'} onClose={() => setRescheduling(false)} onPick={(start) => act('reschedule', { start, reason: 'Rescheduled by clinic' })} />}
    </div>
  );
}

function RescheduleDialog({ a, onClose, onPick, busy }: { a: AppointmentDTO; onClose: () => void; onPick: (start: string) => void; busy: boolean }) {
  const today = localDateISO(new Date(), CLINIC_TZ);
  const q = useApiQuery<AvailabilityDTO>(
    ['availability', a.service.id, a.doctor.id, today, 'staff'],
    a.service.id && a.doctor.id ? `/scheduling/availability?serviceId=${a.service.id}&doctorId=${a.doctor.id}&from=${today}&days=10` : null,
  );
  const byDay = new Map<string, AvailabilityDTO['slots']>();
  for (const s of q.data?.slots ?? []) byDay.set(s.date, [...(byDay.get(s.date) ?? []), s]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Reschedule appointment" description={`${a.service.name} with ${a.doctor.title} ${a.doctor.displayName} · currently ${fmtDateTime(a.startsAt)}`} className="max-w-2xl">
        {q.isLoading && <p className="text-sm text-ink-400">Finding open times…</p>}
        {q.data && q.data.recommended.length > 0 && (
          <div className="mb-5">
            <p className="mb-2 text-xs font-semibold tracking-wider text-champagne-700 uppercase">AI suggestions</p>
            <div className="flex flex-wrap gap-2">
              {q.data.recommended.slice(0, 4).map((s) => (
                <Button key={s.start} size="sm" variant="soft" disabled={busy} onClick={() => onPick(s.start)}>
                  {fmtDateTime(s.start)}
                </Button>
              ))}
            </div>
          </div>
        )}
        <div className="max-h-80 space-y-4 overflow-y-auto">
          {[...byDay.entries()].map(([day, slots]) => (
            <div key={day}>
              <p className="mb-2 text-sm font-medium text-ink-700">{fmt(`${day}T12:00:00+05:30`, { weekday: 'long', day: 'numeric', month: 'short' })}</p>
              <div className="flex flex-wrap gap-1.5">
                {slots.map((s) => (
                  <button key={s.start} type="button" disabled={busy} onClick={() => onPick(s.start)} className="rounded-lg border border-ink-900/10 px-2.5 py-1 text-sm hover:border-champagne-500 hover:bg-champagne-200/40">
                    {s.localTime}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
        <p className="mt-4 text-xs text-ink-400">The patient is notified of the new time and reminders are re-scheduled automatically.</p>
      </DialogContent>
    </Dialog>
  );
}
