'use client';

import { addDaysISO, localDateISO, localMinuteOfDay } from '@aesthetiq/shared';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { InsightsPanel } from '@/components/admin/insights-panel';
import { PageTitle } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/primitives';
import { useApiQuery } from '@/lib/api/hooks';
import type { AppointmentDTO, DoctorDTO, Paged } from '@/lib/api/types';
import { CLINIC_TZ, cn, fmt, fmtTime } from '@/lib/utils';

const START = 9 * 60;
const END = 20 * 60;
const PX_PER_MIN = 1.1;

/** Day calendar: one column per doctor, appointments positioned on a 09:00–20:00 grid. */
export default function SchedulePage() {
  const [date, setDate] = useState(localDateISO(new Date(), CLINIC_TZ));
  const appts = useApiQuery<Paged<AppointmentDTO>>(['appointments', 'day', date], `/appointments?from=${date}&to=${date}&pageSize=100`);
  const doctors = useApiQuery<(DoctorDTO & { colorHex?: string })[]>(['doctors'], '/doctors');
  const active = (appts.data?.items ?? []).filter((a) => !['CANCELLED', 'REJECTED'].includes(a.status));
  const hours = Array.from({ length: (END - START) / 60 + 1 }, (_, i) => START + i * 60);

  return (
    <>
      <PageTitle
        title="Schedule"
        subtitle={fmt(`${date}T12:00:00+05:30`, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setDate(addDaysISO(date, -1))} aria-label="Previous day">
              <ChevronLeft />
            </Button>
            <Button variant="outline" size="sm" onClick={() => setDate(localDateISO(new Date(), CLINIC_TZ))}>
              Today
            </Button>
            <Button variant="outline" size="sm" onClick={() => setDate(addDaysISO(date, 1))} aria-label="Next day">
              <ChevronRight />
            </Button>
          </>
        }
      />
      <div className="grid gap-6 2xl:grid-cols-[1fr_22rem]">
        <Card className="overflow-x-auto p-4">
          {!doctors.data || appts.isLoading ? (
            <Skeleton className="h-[40rem]" />
          ) : (
            <div className="flex min-w-[46rem]">
              <div className="relative w-14 shrink-0" style={{ height: (END - START) * PX_PER_MIN + 40 }}>
                {hours.map((h) => (
                  <span key={h} className="absolute right-2 -translate-y-1/2 text-[0.68rem] text-ink-400" style={{ top: 40 + (h - START) * PX_PER_MIN }}>
                    {String(h / 60).padStart(2, '0')}:00
                  </span>
                ))}
              </div>
              {doctors.data.map((d) => (
                <div key={d.id} className="relative flex-1 border-l border-ink-900/[0.06]" style={{ height: (END - START) * PX_PER_MIN + 40 }}>
                  <div className="sticky top-0 flex h-10 items-center gap-2 px-2 text-xs font-semibold text-ink-700">
                    <span className="size-2 rounded-full" style={{ background: d.colorHex }} aria-hidden />
                    <span className="truncate">{d.displayName}</span>
                  </div>
                  {hours.map((h) => (
                    <div key={h} className="absolute inset-x-0 border-t border-ink-900/[0.05]" style={{ top: 40 + (h - START) * PX_PER_MIN }} />
                  ))}
                  {active
                    .filter((a) => a.doctor.id === d.id)
                    .map((a) => {
                      const top = 40 + (localMinuteOfDay(new Date(a.startsAt), CLINIC_TZ) - START) * PX_PER_MIN;
                      const h = ((new Date(a.endsAt).getTime() - new Date(a.startsAt).getTime()) / 60_000) * PX_PER_MIN;
                      return (
                        <div
                          key={a.id}
                          className={cn(
                            'absolute inset-x-1 overflow-hidden rounded-lg border-l-[3px] px-2 py-1 text-[0.7rem] leading-tight shadow-soft',
                            a.status === 'PENDING' ? 'border-dashed bg-amber-50' : a.status === 'COMPLETED' ? 'bg-emerald-50' : a.status === 'NO_SHOW' ? 'bg-red-50' : 'bg-white',
                          )}
                          style={{ top, height: Math.max(22, h - 2), borderLeftColor: d.colorHex }}
                          title={`${fmtTime(a.startsAt)} ${a.patient?.firstName} ${a.patient?.lastName} — ${a.service.name} (${a.status})`}
                        >
                          <p className="font-semibold text-ink-900">
                            {fmtTime(a.startsAt)} · {a.patient?.firstName} {a.patient?.lastName?.[0]}.
                          </p>
                          <p className="truncate text-ink-500">{a.service.name}</p>
                        </div>
                      );
                    })}
                </div>
              ))}
            </div>
          )}
          <p className="mt-3 text-xs text-ink-400">Dashed amber = awaiting approval · green = completed · red = no-show.</p>
        </Card>
        <InsightsPanel date={date} />
      </div>
    </>
  );
}
