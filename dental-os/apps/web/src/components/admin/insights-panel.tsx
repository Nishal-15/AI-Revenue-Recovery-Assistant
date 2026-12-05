'use client';

import { BrainCircuit, PhoneCall } from 'lucide-react';
import { BarList, SERIES } from '@/components/admin/charts';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives';
import { useApiQuery } from '@/lib/api/hooks';
import type { InsightsDTO } from '@/lib/api/types';

/** AI scheduling insights: utilisation, idle gaps to fill, and no-show risks to call. */
export function InsightsPanel({ date }: { date: string }) {
  const q = useApiQuery<InsightsDTO>(['insights', date], `/scheduling/insights?date=${date}`);
  const d = q.data;
  return (
    <Card className="bg-gradient-to-b from-white to-porcelain-50">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <BrainCircuit className="size-4 text-champagne-600" aria-hidden /> AI scheduling insights
        </CardTitle>
        <CardDescription>Model {d?.modelVersion ?? '…'} · recalculated live</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {!d ? (
          <Skeleton className="h-48" />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-porcelain-100 p-4">
                <p className="text-xs text-ink-500">Chair utilisation</p>
                <p className="text-2xl font-semibold text-ink-900">{d.clinicUtilization}%</p>
              </div>
              <div className="rounded-xl bg-porcelain-100 p-4">
                <p className="text-xs text-ink-500">Expected no-shows</p>
                <p className="text-2xl font-semibold text-ink-900">{d.expectedNoShows}</p>
              </div>
            </div>
            <BarList caption="Utilisation by doctor" max={100} format={(v) => `${v}%`} color={SERIES[1]} items={d.doctors.map((x) => ({ label: x.doctor.displayName, value: x.utilization, sub: `${x.idleMinutes} min idle` }))} />
            <div>
              <p className="mb-2 text-xs font-semibold tracking-wider text-ink-500 uppercase">Gaps worth filling</p>
              <ul className="space-y-1.5 text-sm">
                {d.doctors.flatMap((x) => x.gaps.slice(0, 2).map((g) => ({ ...g, name: x.doctor.displayName }))).slice(0, 5).map((g, i) => (
                  <li key={i} className="flex justify-between rounded-lg bg-white px-3 py-2 ring-1 ring-ink-900/[0.05]">
                    <span>
                      {g.name} · {g.from}–{g.to}
                    </span>
                    <span className="text-ink-400">{g.minutes} min</span>
                  </li>
                ))}
                {d.doctors.every((x) => x.gaps.length === 0) && <li className="text-ink-400">No usable gaps — a full day.</li>}
              </ul>
            </div>
            <div>
              <p className="mb-2 text-xs font-semibold tracking-wider text-ink-500 uppercase">Call ahead · high no-show risk</p>
              {d.highRisk.length === 0 ? (
                <p className="text-sm text-ink-400">No high-risk appointments today.</p>
              ) : (
                <ul className="space-y-2">
                  {d.highRisk.slice(0, 5).map((h) => (
                    <li key={h.id} className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-sm">
                      <p className="flex items-center justify-between font-medium text-ink-900">
                        <span>
                          {h.time} · {h.patient}
                        </span>
                        <span className="text-xs text-amber-800">{Math.round((h.risk ?? 0) * 100)}%</span>
                      </p>
                      <p className="mt-0.5 text-xs text-ink-500">{h.drivers.join(' · ') || h.service}</p>
                      <p className="mt-1 flex items-center gap-1 text-xs text-amber-800">
                        <PhoneCall className="size-3" aria-hidden /> {h.action}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
