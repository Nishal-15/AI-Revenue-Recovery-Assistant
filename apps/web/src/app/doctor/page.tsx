'use client';

import { addDaysISO, DAY_PERIOD_LABELS } from '@aesthetiq/shared';
import { CalendarCheck, ChevronRight, Clock, Phone, Search } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AppointmentActions } from '@/components/admin/appointment-actions';
import { PageTitle, statusTone } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, Input, Skeleton } from '@/components/ui/primitives';
import { useApiQuery } from '@/lib/api/hooks';
import type { AppointmentDTO, Paged, VisitRequestDTO } from '@/lib/api/types';
import { cn, fmt, fmtDateTime, titleCase } from '@/lib/utils';

interface DaySchedule {
  date: string;
  timeZone: string;
  doctor: { id: string; displayName: string; title: string };
  appointments: AppointmentDTO[];
  pendingAppointments: AppointmentDTO[];
}

const FILTERS = [
  { id: 'today', label: 'Today' },
  { id: 'confirmed', label: 'Confirmed' },
  { id: 'requests', label: 'Pending requests' },
  { id: 'alternatives', label: 'Awaiting patient' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'completed', label: 'Completed' },
  { id: 'cancelled', label: 'Cancelled' },
] as const;
type Filter = (typeof FILTERS)[number]['id'];

const timeOf = (iso: string) => fmt(iso, { hour: 'numeric', minute: '2-digit' });

/**
 * Doctor's home: "Today's patients" for the clinic-local date (computed by the API),
 * own requests, and a fast patient lookup. Only the doctor's own diary is shown.
 */
export default function DoctorToday() {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>('today');
  const [q, setQ] = useState('');
  const [nameFilter, setNameFilter] = useState('');
  const day = useApiQuery<DaySchedule>(['appointments', 'day'], '/appointments/day', { refetchInterval: 30_000 });
  const requests = useApiQuery<VisitRequestDTO[]>(['visit-requests', 'doctor'], '/visit-requests', { refetchInterval: 30_000 });
  const tomorrow = day.data ? addDaysISO(day.data.date, 1) : null;
  const upcoming = useApiQuery<Paged<AppointmentDTO>>(
    ['appointments', 'upcoming', tomorrow],
    // Loaded straight away (not only when the tab is opened) so the Upcoming count is right on arrival:
    // a visit confirmed by reception for a later day shows here at once.
    tomorrow ? `/appointments?status=CONFIRMED&from=${tomorrow}&sort=asc&pageSize=50` : null,
    { refetchInterval: 60_000 },
  );

  const all = day.data?.appointments ?? [];
  const confirmed = all.filter((a) => ['CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'].includes(a.status));
  const pendingReq = (requests.data ?? []).filter((r) => r.status === 'PENDING');
  const waiting = (requests.data ?? []).filter((r) => r.status === 'ALTERNATIVES_OFFERED');
  const counts: Record<Filter, number> = {
    today: all.length,
    confirmed: confirmed.length,
    requests: pendingReq.length + (day.data?.pendingAppointments.length ?? 0),
    alternatives: waiting.length,
    upcoming: upcoming.data?.total ?? 0,
    completed: all.filter((a) => a.status === 'COMPLETED').length,
    cancelled: all.filter((a) => ['CANCELLED', 'REJECTED', 'NO_SHOW'].includes(a.status)).length,
  };

  const matches = (first?: string, last?: string, phone?: string, code?: string) => {
    const n = nameFilter.trim().toLowerCase();
    if (!n) return true;
    const digits = n.replace(/\D/g, '');
    return `${first} ${last}`.toLowerCase().includes(n) || (code ?? '').toLowerCase().includes(n) || (digits.length >= 3 && (phone ?? '').includes(digits));
  };
  const apptRows = (
    filter === 'today'
      ? all
      : filter === 'confirmed'
        ? confirmed
        : filter === 'completed'
          ? all.filter((a) => a.status === 'COMPLETED')
          : filter === 'cancelled'
            ? all.filter((a) => ['CANCELLED', 'REJECTED', 'NO_SHOW'].includes(a.status))
            : filter === 'upcoming'
              ? (upcoming.data?.items ?? [])
              : filter === 'requests'
                ? (day.data?.pendingAppointments ?? [])
                : []
  ).filter((a) => matches(a.patient?.firstName, a.patient?.lastName, a.patient?.phone, a.patient?.patientCode));
  const reqRows = (filter === 'requests' ? pendingReq : filter === 'alternatives' ? waiting : []).filter((r) =>
    matches(r.patient?.firstName, r.patient?.lastName, r.patient?.phone, r.patient?.patientCode),
  );

  return (
    <>
      <PageTitle
        title="Today's patients"
        subtitle={day.data ? `${fmt(`${day.data.date}T12:00:00+05:30`, { weekday: 'long', day: 'numeric', month: 'long' })} · clinic time (${day.data.timeZone})` : 'Loading your day…'}
      />

      <div className="mb-6 grid gap-4 lg:grid-cols-[1fr_22rem]">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ['Patients today', counts.today],
            ['Confirmed', counts.confirmed],
            ['Requests to answer', counts.requests],
            ['Awaiting patient', counts.alternatives],
          ].map(([label, n]) => (
            <Card key={label as string} className="p-4">
              <p className="text-xs text-ink-500">{label}</p>
              <p className="mt-1 text-3xl font-semibold text-ink-900">{day.isLoading ? '…' : n}</p>
            </Card>
          ))}
        </div>
        <Card className="p-4">
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              if (q.trim().length >= 4) router.push(`/doctor/patients?phone=${encodeURIComponent(q.trim())}`);
            }}
          >
            <label htmlFor="doc-phone" className="text-xs font-medium text-ink-600">
              Find a patient by phone number
            </label>
            <div className="mt-2 flex gap-2">
              <Input id="doc-phone" type="tel" inputMode="tel" value={q} onChange={(e) => setQ(e.target.value)} placeholder="+91 98200 00000" />
              <Button type="submit" variant="ink" aria-label="Search">
                <Search />
              </Button>
            </div>
          </form>
        </Card>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
            className={cn('rounded-full border px-3.5 py-1.5 text-sm', filter === f.id ? 'border-ink-900 bg-ink-900 text-white' : 'border-ink-900/15 bg-white text-ink-600 hover:bg-porcelain-50')}
          >
            {f.label}
            {f.id !== 'upcoming' && <span className="ml-1.5 text-xs opacity-70">{counts[f.id]}</span>}
          </button>
        ))}
        <Input aria-label="Filter by patient name, ID or phone" value={nameFilter} onChange={(e) => setNameFilter(e.target.value)} placeholder="Filter by name, ID or phone" className="ml-auto h-9 w-full text-sm sm:w-64" />
      </div>

      {(day.isLoading || requests.isLoading) && <Skeleton className="h-64" />}
      {day.error && <p className="text-sm text-danger">{day.error.message}</p>}

      {!day.isLoading && apptRows.length === 0 && reqRows.length === 0 && (
        <Card className="p-8">
          <EmptyState
            icon={<CalendarCheck className="size-6" />}
            title={filter === 'today' ? 'No patients scheduled today' : 'Nothing here'}
            description={filter === 'today' ? 'Confirmed visits and requests for today will appear here as they are booked.' : undefined}
          />
        </Card>
      )}

      {apptRows.length > 0 && (
        <Card className="divide-y divide-ink-900/[0.05]">
          {apptRows.map((a) => {
            const isConfirmed = ['CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED'].includes(a.status);
            return (
              <div key={a.id} className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
                <div className="w-28 shrink-0">
                  <p className="text-lg font-semibold text-ink-900">{timeOf(a.startsAt)}</p>
                  <p className="text-xs text-ink-400">{filter === 'upcoming' || filter === 'requests' ? fmt(a.startsAt, { weekday: 'short', day: 'numeric', month: 'short' }) : isConfirmed ? 'Confirmed time' : 'Requested time'}</p>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-ink-900">
                    {a.patient?.firstName} {a.patient?.lastName} <span className="font-mono text-xs text-ink-400">{a.patient?.patientCode}</span>
                  </p>
                  <p className="text-sm text-ink-500">
                    {a.service.name} · {a.service.durationMinutes} min
                    {a.patient?.phone && (
                      <a href={`tel:${a.patient.phone}`} className="ml-2 inline-flex items-center gap-1 text-ink-600 hover:underline">
                        <Phone className="size-3" /> {a.patient.phone}
                      </a>
                    )}
                  </p>
                  {a.patientNotes && <p className="mt-1 text-xs text-ink-500 italic">“{a.patientNotes}”</p>}
                </div>
                <Badge tone={statusTone(a.status)}>{a.status === 'PENDING' ? 'Awaiting your confirmation' : titleCase(a.status)}</Badge>
                <div className="flex flex-wrap items-center gap-2">
                  <AppointmentActions a={a} compact />
                  {a.patient && (
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/doctor/patients/${a.patient.id}`}>
                        Open profile <ChevronRight />
                      </Link>
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </Card>
      )}

      {reqRows.length > 0 && (
        <>
          <h2 className="mt-8 mb-3 text-lg text-ink-900">{filter === 'requests' ? 'Visit requests (day + time of day)' : 'Alternatives offered — waiting for the patient'}</h2>
          <Card className="divide-y divide-ink-900/[0.05]">
            {reqRows.map((r) => (
              <div key={r.id} className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
                <div className="w-28 shrink-0">
                  <p className="font-semibold text-ink-900">{fmt(`${r.date}T12:00:00+05:30`, { weekday: 'short', day: 'numeric', month: 'short' })}</p>
                  <p className="flex items-center gap-1 text-xs text-ink-400">
                    <Clock className="size-3" /> {DAY_PERIOD_LABELS[r.period].label} — no time yet
                  </p>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-ink-900">
                    {r.patient?.firstName} {r.patient?.lastName} <span className="font-mono text-xs text-ink-400">{r.patient?.patientCode}</span>
                  </p>
                  <p className="text-sm text-ink-500">
                    {r.service.name} · requested {fmtDateTime(r.createdAt)}
                  </p>
                  {r.status === 'ALTERNATIVES_OFFERED' && <p className="text-xs text-ink-500">Offered: {r.offeredOptions.map((o) => fmtDateTime(o.start)).join(' · ')}</p>}
                </div>
                <div className="flex gap-2">
                  {r.status === 'PENDING' && (
                    <Button asChild size="sm" variant="ink">
                      <Link href={`/doctor/requests?focus=${r.id}`}>Respond</Link>
                    </Button>
                  )}
                  {r.patient && (
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/doctor/patients/${r.patient.id}`}>Open profile</Link>
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </Card>
        </>
      )}
    </>
  );
}
