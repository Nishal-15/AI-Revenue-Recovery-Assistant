'use client';

import { doctorName, localDateISO } from '@aesthetiq/shared';
import { Card, CardContent, CardHeader, CardTitle, EmptyState, Skeleton } from '@/components/ui/primitives';
import { Badge } from '@/components/ui/primitives';
import { useApiQuery } from '@/lib/api/hooks';
import type { AppointmentDTO, Paged } from '@/lib/api/types';
import { CLINIC_TZ, fmtTime, titleCase } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';
import { AppointmentActions, RiskPill } from './appointment-actions';
import { InsightsPanel } from './insights-panel';
import { PendingRequestsBanner } from './pending-requests-banner';
import { PageTitle, statusTone } from './shell';

/** Home for clinical & front-desk roles: today's list (doctors see their own) + AI day insights. */
export function TodayBoard() {
  const user = useAuth((s) => s.user)!;
  const today = localDateISO(new Date(), CLINIC_TZ);
  const q = useApiQuery<Paged<AppointmentDTO>>(['appointments', 'today', today], `/appointments?from=${today}&to=${today}&pageSize=100`);
  const mine = (q.data?.items ?? [])
    .filter((a) => user.role !== 'DOCTOR' || a.doctor.id === user.doctorId)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));

  return (
    <>
      <PageTitle title={`Good day, ${user.firstName}`} subtitle={user.role === 'DOCTOR' ? 'Your patients today' : 'Today at the clinic'} />
      <PendingRequestsBanner />
      <div className="grid gap-6 xl:grid-cols-[1.5fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Schedule · {mine.length} appointments</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {q.isLoading && Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-16" />)}
            {q.data && mine.length === 0 && <EmptyState title="A quiet day" description="No appointments scheduled today." />}
            {mine.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center gap-4 rounded-xl border border-ink-900/[0.06] p-3">
                <span className="w-16 text-sm font-semibold text-ink-900" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {fmtTime(a.startsAt)}
                </span>
                <span className="h-9 w-1 rounded-full" style={{ background: a.doctor.colorHex ?? '#b8935a' }} aria-hidden />
                <div className="min-w-40 flex-1">
                  <p className="font-medium text-ink-900">
                    {a.patient?.firstName} {a.patient?.lastName} <span className="text-xs text-ink-400">{a.patient?.patientCode}</span>
                  </p>
                  <p className="text-xs text-ink-500">
                    {a.service.name} · {doctorName(a.doctor)}
                  </p>
                </div>
                <Badge tone={statusTone(a.status)}>{titleCase(a.status)}</Badge>
                <RiskPill risk={a.noShowRisk} drivers={a.noShowDrivers} />
                <AppointmentActions a={a} compact />
              </div>
            ))}
          </CardContent>
        </Card>
        <InsightsPanel date={today} />
      </div>
    </>
  );
}
