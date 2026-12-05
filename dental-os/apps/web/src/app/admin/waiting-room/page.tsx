'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Megaphone } from 'lucide-react';
import { PageTitle } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { api, API_BASE } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import { fmtTime, titleCase } from '@/lib/utils';

interface Entry {
  id: string;
  token: number;
  status: 'WAITING' | 'CALLED' | 'IN_CHAIR' | 'DONE' | 'LEFT';
  waitingMinutes: number;
  patient: { firstName: string; lastName: string; patientCode: string };
  appointment: { id: string; startsAt: string; reference: string; doctor: { displayName: string }; service: { name: string } } | null;
}

const COLUMNS: { status: Entry['status']; label: string }[] = [
  { status: 'WAITING', label: 'Waiting' },
  { status: 'CALLED', label: 'Called' },
  { status: 'IN_CHAIR', label: 'In chair' },
  { status: 'DONE', label: 'Done' },
];
const NEXT: Partial<Record<Entry['status'], { to: Entry['status']; label: string }>> = {
  WAITING: { to: 'CALLED', label: 'Call in' },
  CALLED: { to: 'IN_CHAIR', label: 'Seat' },
  IN_CHAIR: { to: 'DONE', label: 'Finish' },
};

export default function WaitingRoomPage() {
  const qc = useQueryClient();
  const q = useApiQuery<Entry[]>(['waiting-room'], '/waiting-room', { refetchInterval: 15_000 });
  const move = async (e: Entry, to: Entry['status']) => {
    await api.patch(`/waiting-room/${e.id}`, { status: to });
    if (e.appointment && to === 'IN_CHAIR') await api.post(`/appointments/${e.appointment.id}/start`, {}).catch(() => undefined);
    if (e.appointment && to === 'DONE') await api.post(`/appointments/${e.appointment.id}/complete`).catch(() => undefined);
    await qc.invalidateQueries({ queryKey: ['waiting-room'] });
  };
  return (
    <>
      <PageTitle
        title="Waiting room"
        subtitle="Live queue. The lobby screen shows token numbers only — never names."
        actions={
          <Button variant="outline" size="sm" asChild>
            <a href={`${API_BASE}/waiting-room/display`} target="_blank" rel="noopener noreferrer">
              <Megaphone /> Lobby display feed
            </a>
          </Button>
        }
      />
      {q.isLoading ? (
        <Skeleton className="h-96" />
      ) : !q.data?.length ? (
        <EmptyState title="The lounge is empty" description="Patients appear here when the front desk checks them in." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {COLUMNS.map((c) => {
            const list = q.data.filter((e) => e.status === c.status);
            return (
              <Card key={c.status} className="bg-porcelain-50 p-4">
                <p className="mb-3 flex items-center justify-between text-sm font-semibold text-ink-700">
                  {c.label} <Badge>{list.length}</Badge>
                </p>
                <div className="space-y-3">
                  {list.map((e) => (
                    <div key={e.id} className="rounded-xl bg-white p-4 shadow-soft">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-display text-4xl text-champagne-600">#{e.token}</span>
                        {c.status === 'WAITING' && (
                          <Badge tone={e.waitingMinutes > 20 ? 'danger' : e.waitingMinutes > 10 ? 'warning' : 'neutral'}>{e.waitingMinutes} min</Badge>
                        )}
                      </div>
                      <p className="mt-1 font-medium text-ink-900">
                        {e.patient.firstName} {e.patient.lastName}
                      </p>
                      {e.appointment && (
                        <p className="text-xs text-ink-500">
                          {fmtTime(e.appointment.startsAt)} · {e.appointment.service.name} · {e.appointment.doctor.displayName}
                        </p>
                      )}
                      {NEXT[e.status] && (
                        <Button size="sm" variant="ink" className="mt-3 w-full" onClick={() => move(e, NEXT[e.status]!.to)}>
                          {NEXT[e.status]!.label}
                        </Button>
                      )}
                      {e.status === 'WAITING' && (
                        <button type="button" onClick={() => move(e, 'LEFT')} className="mt-2 w-full text-xs text-ink-400 hover:text-danger">
                          Left without being seen
                        </button>
                      )}
                    </div>
                  ))}
                  {list.length === 0 && <p className="py-4 text-center text-xs text-ink-400">{titleCase(c.status)}: none</p>}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
