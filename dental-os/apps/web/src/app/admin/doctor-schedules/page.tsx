'use client';

import { doctorName, localDateISO } from '@aesthetiq/shared';
import Link from 'next/link';
import { useState } from 'react';
import { AppointmentActions } from '@/components/admin/appointment-actions';
import { PageTitle, statusTone } from '@/components/admin/shell';
import { Badge, Card, EmptyState, Field, Input, Select, Skeleton } from '@/components/ui/primitives';
import { useApiQuery } from '@/lib/api/hooks';
import { useAreaBase } from '@/lib/area';
import type { AppointmentDTO, DoctorDTO } from '@/lib/api/types';
import { CLINIC_TZ, fmt, titleCase } from '@/lib/utils';

interface DaySchedule {
  date: string;
  timeZone: string;
  doctor: { id: string; displayName: string; title: string };
  appointments: AppointmentDTO[];
}

/** Super Admin / front desk: any doctor's patient list for any clinic-local date. */
export default function DoctorSchedules() {
  const base = useAreaBase();
  const doctors = useApiQuery<DoctorDTO[]>(['doctors'], '/doctors');
  const [doctorId, setDoctorId] = useState('');
  const [date, setDate] = useState(localDateISO(new Date(), CLINIC_TZ));
  const chosen = doctorId || doctors.data?.[0]?.id || '';
  const day = useApiQuery<DaySchedule>(['appointments', 'day', chosen, date], chosen ? `/appointments/day?doctorId=${chosen}&date=${date}` : null, { refetchInterval: 30_000 });

  return (
    <>
      <PageTitle title="Doctor schedules" subtitle="Each doctor’s patients for a day, in clinic time." />
      <Card className="mb-6 flex flex-wrap items-end gap-4 p-5">
        <Field label="Doctor" htmlFor="ds-doc">
          <Select id="ds-doc" value={chosen} onChange={(e) => setDoctorId(e.target.value)} className="w-64">
            {doctors.data?.map((d) => (
              <option key={d.id} value={d.id}>
                {doctorName(d)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date" htmlFor="ds-date">
          <Input id="ds-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </Card>
      {day.isLoading && <Skeleton className="h-48" />}
      {day.error && <p className="text-sm text-danger">{day.error.message}</p>}
      {day.data && day.data.appointments.length === 0 && (
        <Card className="p-8">
          <EmptyState title="No appointments" description={`${doctorName(day.data.doctor)} has nothing booked on ${fmt(`${date}T12:00:00+05:30`, { weekday: 'long', day: 'numeric', month: 'long' })}.`} />
        </Card>
      )}
      {!!day.data?.appointments.length && (
        <Card className="divide-y divide-ink-900/[0.05]">
          {day.data.appointments.map((a) => (
            <div key={a.id} className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
              <p className="w-24 text-lg font-semibold text-ink-900">{fmt(a.startsAt, { hour: 'numeric', minute: '2-digit' })}</p>
              <div className="min-w-0 flex-1">
                <Link href={`${base}/patients/${a.patient?.id}`} className="font-medium text-ink-900 hover:underline">
                  {a.patient?.firstName} {a.patient?.lastName}
                </Link>{' '}
                <span className="font-mono text-xs text-ink-400">{a.patient?.patientCode}</span>
                <p className="text-sm text-ink-500">
                  {a.service.name} · {a.patient?.phone}
                </p>
              </div>
              <Badge tone={statusTone(a.status)}>{titleCase(a.status)}</Badge>
              <AppointmentActions a={a} compact />
            </div>
          ))}
        </Card>
      )}
    </>
  );
}
