'use client';

import { can, doctorName, localDateISO } from '@aesthetiq/shared';
import { CalendarPlus, MessageSquareText, Video } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AppointmentActions, RiskPill } from '@/components/admin/appointment-actions';
import { PendingRequestsBanner } from '@/components/admin/pending-requests-banner';
import { PageTitle, statusTone } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { useApiQuery } from '@/lib/api/hooks';
import { useAreaBase } from '@/lib/area';
import type { AppointmentDTO, Paged } from '@/lib/api/types';
import { CLINIC_TZ, cn, fmtDateTime, titleCase } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';

const TABS = [
  { id: 'PENDING', label: 'Awaiting approval' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'today', label: 'Today' },
  { id: 'all', label: 'All' },
] as const;

function AppointmentsInner() {
  const base = useAreaBase();
  const role = useAuth((s) => s.user!.role);
  const params = useSearchParams();
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>((params.get('status') as 'PENDING') ?? 'PENDING');
  const [page, setPage] = useState(1);
  const today = localDateISO(new Date(), CLINIC_TZ);
  const query =
    tab === 'PENDING' ? `status=PENDING` : tab === 'upcoming' ? `status=CONFIRMED&from=${today}&sort=asc` : tab === 'today' ? `from=${today}&to=${today}&sort=asc` : '';
  const q = useApiQuery<Paged<AppointmentDTO>>(['appointments', tab, page], `/appointments?${query}&page=${page}&pageSize=20`, { refetchInterval: 30_000 });
  const focus = params.get('focus');
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / 20));

  return (
    <>
      <PageTitle
        title="Appointments"
        subtitle="Approve, reject, reschedule or cancel. Patients are notified on WhatsApp, SMS and email when those providers are configured."
        actions={
          can(role, 'appointment:create') && (
            <Button asChild variant="ink" size="sm">
              <Link href={`${base}/appointments/new`}>
                <CalendarPlus /> New appointment
              </Link>
            </Button>
          )
        }
      />
      <PendingRequestsBanner />
      <div className="mb-6 flex flex-wrap gap-2" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            type="button"
            onClick={() => {
              setTab(t.id);
              setPage(1);
            }}
            className={cn('rounded-full px-4 py-1.5 text-sm', tab === t.id ? 'bg-ink-900 text-white' : 'bg-white text-ink-600 shadow-soft hover:bg-porcelain-50')}
          >
            {t.label}
            {t.id === 'PENDING' && tab === 'PENDING' && q.data ? ` · ${q.data.total}` : ''}
          </button>
        ))}
      </div>
      <Card className="divide-y divide-ink-900/[0.05]">
        {q.isLoading && <div className="space-y-2 p-4">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-20" />)}</div>}
        {q.data?.items.length === 0 && (
          <div className="p-6">
            <EmptyState title={tab === 'PENDING' ? 'All caught up' : 'Nothing here'} description={tab === 'PENDING' ? 'There are no requests waiting for approval.' : undefined} />
          </div>
        )}
        {q.data?.items.map((a) => (
          <div key={a.id} className={cn('flex flex-col gap-4 p-5 lg:flex-row lg:items-center', focus === a.id && 'bg-champagne-200/30')}>
            <div className="w-44 shrink-0">
              <p className="font-semibold text-ink-900">{fmtDateTime(a.startsAt)}</p>
              <p className="font-mono text-xs text-ink-400">{a.reference}</p>
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-medium text-ink-900">
                {a.patient?.id ? (
                  <Link href={`${base}/patients/${a.patient.id}`} className="hover:underline">
                    {a.patient.firstName} {a.patient.lastName}
                  </Link>
                ) : null}{' '}
                <span className="text-xs font-normal text-ink-400">{a.patient?.patientCode}</span>
              </p>
              <p className="text-sm text-ink-500">
                {a.service.name} · {doctorName(a.doctor)}
                {a.mode === 'VIRTUAL' && (
                  <span className="ml-2 inline-flex items-center gap-1 text-xs text-mist-700">
                    <Video className="size-3" /> Virtual
                  </span>
                )}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Badge tone={statusTone(a.status)}>{titleCase(a.status)}</Badge>
                <Badge tone="neutral">{titleCase(a.source)}</Badge>
                <RiskPill risk={a.noShowRisk} drivers={a.noShowDrivers} />
              </div>
              {a.patientNotes && (
                <p className="mt-2 flex items-start gap-1.5 text-xs text-ink-500">
                  <MessageSquareText className="mt-0.5 size-3.5 shrink-0" /> {a.patientNotes}
                </p>
              )}
            </div>
            <AppointmentActions a={a} />
          </div>
        ))}
      </Card>
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-end gap-3 text-sm">
          <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="disabled:opacity-40">
            ← Previous
          </button>
          <span className="text-ink-500">
            Page {page} of {pages}
          </span>
          <button type="button" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} className="disabled:opacity-40">
            Next →
          </button>
        </div>
      )}
    </>
  );
}

export default function AppointmentsPage() {
  return (
    <Suspense>
      <AppointmentsInner />
    </Suspense>
  );
}
