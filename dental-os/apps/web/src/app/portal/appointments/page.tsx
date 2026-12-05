'use client';

import { doctorName } from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Video } from 'lucide-react';
import { useState } from 'react';
import Link from 'next/link';
import { statusTone } from '@/components/admin/shell';
import { MyVisitRequests } from '@/components/portal/my-visit-requests';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { Dialog, DialogContent } from '@/components/ui/radix';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { AppointmentDTO, AvailabilityDTO } from '@/lib/api/types';
import { fmtDateTime, titleCase } from '@/lib/utils';

export default function MyAppointments() {
  const qc = useQueryClient();
  const q = useApiQuery<AppointmentDTO[]>(['me', 'appointments'], '/me/appointments');
  const [moving, setMoving] = useState<AppointmentDTO | null>(null);
  const [error, setError] = useState<string>();
  const now = Date.now();
  const upcoming = (q.data ?? []).filter((a) => new Date(a.startsAt).getTime() > now && ['PENDING', 'CONFIRMED'].includes(a.status));
  const past = (q.data ?? []).filter((a) => !upcoming.includes(a));

  const cancel = async (a: AppointmentDTO) => {
    if (!confirm(`Cancel your ${a.service.name} on ${fmtDateTime(a.startsAt)}?`)) return;
    try {
      await api.post(`/appointments/${a.id}/cancel`, { reason: 'Cancelled by patient' });
      await qc.invalidateQueries({ queryKey: ['me'] });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not cancel');
    }
  };

  const row = (a: AppointmentDTO, actions: boolean) => (
    <div key={a.id} className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center">
      <div className="flex-1">
        <p className="font-medium text-ink-900">{fmtDateTime(a.startsAt)}</p>
        <p className="text-sm text-ink-500">
          {a.service.name} · {doctorName(a.doctor)}
          {a.mode === 'VIRTUAL' && (
            <span className="ml-2 inline-flex items-center gap-1 text-mist-700">
              <Video className="size-3.5" /> Virtual
            </span>
          )}
        </p>
        <p className="font-mono text-xs text-ink-400">{a.reference}</p>
      </div>
      <Badge tone={statusTone(a.status)}>{a.status === 'PENDING' ? 'Awaiting confirmation' : titleCase(a.status)}</Badge>
      {actions && (
        <div className="flex gap-2">
          {a.videoRoomUrl && a.status === 'CONFIRMED' && (
            <Button asChild size="sm" variant="ink">
              <a href={a.videoRoomUrl} target="_blank" rel="noopener noreferrer">
                Join call
              </a>
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => setMoving(a)}>
            Reschedule
          </Button>
          <Button size="sm" variant="ghost" onClick={() => cancel(a)}>
            Cancel
          </Button>
        </div>
      )}
    </div>
  );

  return (
    <>
      <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-4xl text-ink-900">Appointments</h1>
        <Button asChild variant="ink">
          <Link href="/portal/book">Request a visit</Link>
        </Button>
      </div>
      <MyVisitRequests />
      {error && (
        <p role="alert" className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-danger">
          {error}
        </p>
      )}
      {q.isLoading ? (
        <Skeleton className="h-60" />
      ) : (
        <div className="space-y-8">
          <section>
            <h2 className="mb-3 font-sans text-sm font-semibold tracking-wider text-ink-500 uppercase">Upcoming</h2>
            <Card className="divide-y divide-ink-900/[0.05]">{upcoming.length ? upcoming.map((a) => row(a, true)) : <EmptyState title="Nothing booked" description="Book your next visit in under a minute." />}</Card>
            <p className="mt-2 text-xs text-ink-400">Changes within 4 hours of your visit must be made by phone. Rescheduled visits are re-confirmed by our team.</p>
          </section>
          <section>
            <h2 className="mb-3 font-sans text-sm font-semibold tracking-wider text-ink-500 uppercase">History</h2>
            <Card className="divide-y divide-ink-900/[0.05]">{past.length ? past.map((a) => row(a, false)) : <EmptyState title="No past visits" />}</Card>
          </section>
        </div>
      )}
      {moving && <MoveDialog a={moving} onClose={() => setMoving(null)} />}
    </>
  );
}

function MoveDialog({ a, onClose }: { a: AppointmentDTO; onClose: () => void }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string>();
  const q = useApiQuery<AvailabilityDTO>(['availability', a.service.id, a.doctor.id, 'portal'], a.service.id && a.doctor.id ? `/scheduling/availability?serviceId=${a.service.id}&doctorId=${a.doctor.id}&days=10` : null);
  const pick = async (start: string) => {
    try {
      await api.post(`/appointments/${a.id}/reschedule`, { start });
      await qc.invalidateQueries({ queryKey: ['me'] });
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reschedule');
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Choose a new time" description={`${a.service.name} with ${doctorName(a.doctor)}`}>
        {q.isLoading && <Skeleton className="h-40" />}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {(q.data?.recommended.length ? q.data.recommended : (q.data?.slots ?? []).slice(0, 12)).map((s) => (
            <Button key={s.start} variant="outline" size="sm" onClick={() => pick(s.start)}>
              {fmtDateTime(s.start)}
            </Button>
          ))}
        </div>
        {error && <p className="mt-3 text-sm text-danger">{error}</p>}
      </DialogContent>
    </Dialog>
  );
}
