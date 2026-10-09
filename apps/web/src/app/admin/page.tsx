'use client';

import { addDaysISO, can, localDateISO } from '@aesthetiq/shared';
import { Check } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { BarList, ColumnChart, Funnel, SERIES, StatTile } from '@/components/admin/charts';
import { PageTitle } from '@/components/admin/shell';
import { TodayBoard } from '@/components/admin/today-board';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@/components/ui/primitives';
import { useApiQuery } from '@/lib/api/hooks';
import type { AnalyticsDTO } from '@/lib/api/types';
import { CLINIC_TZ, cn, compactINR, fmt, inr, titleCase } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';

const RANGES = [
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
  { days: 90, label: 'Last 90 days' },
];

export default function AdminHome() {
  const user = useAuth((s) => s.user)!;
  if (!can(user.role, 'analytics:read')) return <TodayBoard />;
  return <AnalyticsDashboard />;
}

function AnalyticsDashboard() {
  const [days, setDays] = useState(30);
  const to = localDateISO(new Date(), CLINIC_TZ);
  const from = addDaysISO(to, -(days - 1));
  const q = useApiQuery<AnalyticsDTO>(['analytics', from, to], `/analytics/dashboard?from=${from}&to=${to}`, { placeholderData: (prev) => prev });
  const d = q.data;

  return (
    <>
      <PageTitle title="Practice overview" subtitle={`${fmt(from, { day: 'numeric', month: 'short' })} – ${fmt(to, { day: 'numeric', month: 'short', year: 'numeric' })} · all times IST`} />

      {/* filters: one row above everything they scope */}
      <div className="mb-6 flex flex-wrap gap-2" role="radiogroup" aria-label="Date range">
        {RANGES.map((r) => (
          <button
            key={r.days}
            type="button"
            role="radio"
            aria-checked={days === r.days}
            onClick={() => setDays(r.days)}
            className={cn('flex items-center gap-1.5 rounded-full border px-4 py-1.5 text-sm', days === r.days ? 'border-ink-900 bg-ink-900 text-white' : 'border-ink-900/15 bg-white text-ink-600 hover:bg-porcelain-50')}
          >
            {days === r.days && <Check className="size-4" strokeWidth={3} aria-hidden />}
            {r.label}
          </button>
        ))}
      </div>

      {!d ? (
        <div className="grid gap-4 md:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-32 rounded-2xl" />)}</div>
      ) : (
        <div className={cn('space-y-6 transition-opacity', q.isFetching && 'opacity-60')}>
          <div className="grid gap-4 sm:grid-cols-3" aria-label="Right now">
            <Link href="/admin/appointments" className="rounded-2xl border border-ink-900/[0.06] bg-white p-5 transition hover:bg-porcelain-50">
              <p className="text-sm text-ink-500">Appointments today</p>
              <p className="mt-2 text-3xl font-semibold text-ink-900">{d.kpis.appointmentsToday.toLocaleString('en-IN')}</p>
            </Link>
            <Link href="/admin/patients" className="rounded-2xl border border-ink-900/[0.06] bg-white p-5 transition hover:bg-porcelain-50">
              <p className="text-sm text-ink-500">Registered patients</p>
              <p className="mt-2 text-3xl font-semibold text-ink-900">{d.kpis.totalPatients.toLocaleString('en-IN')}</p>
            </Link>
            <Link href="/admin/billing" className="rounded-2xl border border-ink-900/[0.06] bg-white p-5 transition hover:bg-porcelain-50">
              <p className="text-sm text-ink-500">Outstanding balances</p>
              <p className="mt-2 text-3xl font-semibold text-ink-900">{compactINR(d.kpis.outstandingPaise)}</p>
            </Link>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <div className="sm:col-span-2 xl:col-span-1">
              <StatTile hero label="Revenue collected" value={compactINR(d.kpis.revenuePaise)} delta={d.kpis.change.revenue} trend={d.revenue.slice(-12).map((r) => r.netPaise)} />
            </div>
            <StatTile label="Appointments" value={d.kpis.appointments.toLocaleString('en-IN')} delta={d.kpis.change.appointments} />
            <StatTile label="New patients" value={d.kpis.newPatients.toLocaleString('en-IN')} delta={d.kpis.change.newPatients} />
            <StatTile label="No-show rate" value={`${d.kpis.noShowRate}%`} delta={d.kpis.change.noShowRate} upIsGood={false} period="pts vs previous" />
            <Link href={d.kpis.pendingVisitRequests ? '/admin/requests' : '/admin/appointments'} className="block rounded-2xl border border-champagne-400 bg-champagne-200/40 p-5 transition hover:bg-champagne-200/70">
              <p className="text-sm text-champagne-700">Awaiting approval</p>
              <p className="mt-2 text-3xl font-semibold text-ink-900">{d.kpis.pendingApprovals}</p>
              <p className="mt-2 text-xs font-medium text-champagne-700">Review requests →</p>
            </Link>
          </div>

          <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
            <Card>
              <CardHeader>
                <CardTitle>Daily appointments</CardTitle>
                <CardDescription>By outcome, per clinic day</CardDescription>
              </CardHeader>
              <CardContent>
                <ColumnChart
                  title="Daily appointments"
                  data={d.daily.map((r) => ({ ...r, attended: r.completed, scheduled: r.confirmed + r.pending, missed: r.noShow + r.cancelled }))}
                  x={(r) => fmt(`${r.date}T12:00:00+05:30`, { day: 'numeric', month: 'short' })}
                  xLabel={(r) => fmt(`${r.date}T12:00:00+05:30`, { weekday: 'short', day: 'numeric', month: 'short' })}
                  series={[
                    { key: 'attended', label: 'Attended', color: SERIES[2] },
                    { key: 'scheduled', label: 'Scheduled', color: SERIES[1] },
                    { key: 'missed', label: 'No-show / cancelled', color: SERIES[0] },
                  ]}
                />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Booking funnel</CardTitle>
                <CardDescription>Requests created in this period</CardDescription>
              </CardHeader>
              <CardContent className="space-y-8">
                <Funnel
                  stages={[
                    { label: 'Requested', value: d.funnel.requested },
                    { label: 'Confirmed', value: d.funnel.confirmed, rate: d.funnel.confirmationRate },
                    { label: 'Attended', value: d.funnel.attended, rate: d.funnel.attendanceRate },
                  ]}
                />
                <div className="grid grid-cols-2 gap-3 border-t border-ink-900/[0.06] pt-6">
                  <div>
                    <p className="text-xs text-ink-500">Lead conversion</p>
                    <p className="text-2xl font-semibold text-ink-900">{d.leads.conversionRate}%</p>
                  </div>
                  <div>
                    <p className="text-xs text-ink-500">Returning patients</p>
                    <p className="text-2xl font-semibold text-ink-900">{d.patientsMix.returningShare}%</p>
                    <p className="text-xs text-ink-400">
                      {d.patientsMix.new} new · {d.patientsMix.returning} returning
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
            <Card>
              <CardHeader>
                <CardTitle>Monthly revenue</CardTitle>
                <CardDescription>Net collections after refunds, last 12 months</CardDescription>
              </CardHeader>
              <CardContent>
                <ColumnChart
                  title="Monthly revenue"
                  data={d.revenue}
                  x={(r) => fmt(`${r.month}-15T12:00:00+05:30`, { month: 'short' })}
                  xLabel={(r) => fmt(`${r.month}-15T12:00:00+05:30`, { month: 'long', year: 'numeric' })}
                  series={[{ key: 'netPaise', label: 'Net revenue', color: SERIES[0] }]}
                  format={compactINR}
                />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Doctor utilisation</CardTitle>
                <CardDescription>Booked chair time ÷ available consulting time</CardDescription>
              </CardHeader>
              <CardContent>
                <BarList caption="Doctor utilisation" max={100} format={(v) => `${v}%`} color={SERIES[1]} items={d.utilization.map((u) => ({ label: u.name, value: u.utilization, sub: `${u.completed} visits` }))} />
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
            <Card>
              <CardHeader>
                <CardTitle>Treatment performance</CardTitle>
                <CardDescription>Bookings, completions, invoiced revenue and plan acceptance</CardDescription>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <table className="w-full min-w-[34rem] text-sm">
                  <thead className="text-left text-xs text-ink-400">
                    <tr>
                      <th className="pb-2 font-medium">Treatment</th>
                      <th className="pb-2 text-right font-medium">Booked</th>
                      <th className="pb-2 text-right font-medium">Completed</th>
                      <th className="pb-2 text-right font-medium">Revenue</th>
                      <th className="pb-2 text-right font-medium">Plan acceptance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-900/[0.05]" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {d.treatments.filter((t) => t.booked || t.revenuePaise).map((t) => (
                      <tr key={t.serviceId}>
                        <td className="py-2.5 text-ink-800">{t.name}</td>
                        <td className="py-2.5 text-right">{t.booked}</td>
                        <td className="py-2.5 text-right">{t.completed}</td>
                        <td className="py-2.5 text-right font-medium">{inr(t.revenuePaise)}</td>
                        <td className="py-2.5 text-right">{t.planAcceptanceRate}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Bookings by source</CardTitle>
                <CardDescription>Where requests came from</CardDescription>
              </CardHeader>
              <CardContent>
                <BarList caption="Bookings by source" items={d.leads.bySource.slice(0, 7).map((s) => ({ label: titleCase(s.source.replace(/-/g, ' ')), value: s.leads, sub: `${s.rate}% converted` }))} />
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Marketing ROI</CardTitle>
              <CardDescription>Revenue from campaign-attributed patients vs. spend (UTM attribution)</CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-sm">
                <thead className="text-left text-xs text-ink-400">
                  <tr>
                    <th className="pb-2 font-medium">Campaign</th>
                    <th className="pb-2 font-medium">Channel</th>
                    <th className="pb-2 text-right font-medium">Spend</th>
                    <th className="pb-2 text-right font-medium">Leads</th>
                    <th className="pb-2 text-right font-medium">Cost / lead</th>
                    <th className="pb-2 text-right font-medium">Converted</th>
                    <th className="pb-2 text-right font-medium">Revenue</th>
                    <th className="pb-2 text-right font-medium">ROI</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-900/[0.05]" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {d.marketing.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-ink-400">No campaigns in this period — add one under Marketing.</td>
                    </tr>
                  )}
                  {d.marketing.map((m) => (
                    <tr key={m.campaignId}>
                      <td className="py-2.5 text-ink-800">{m.name}</td>
                      <td className="py-2.5 text-ink-500">{m.channel}</td>
                      <td className="py-2.5 text-right">{inr(m.spendPaise)}</td>
                      <td className="py-2.5 text-right">{m.leads}</td>
                      <td className="py-2.5 text-right">{m.costPerLeadPaise != null ? inr(m.costPerLeadPaise) : '—'}</td>
                      <td className="py-2.5 text-right">{m.converted}</td>
                      <td className="py-2.5 text-right font-medium">{inr(m.revenuePaise)}</td>
                      <td className={cn('py-2.5 text-right font-semibold', (m.roi ?? 0) >= 0 ? 'text-[#006300]' : 'text-danger')}>{m.roi != null ? `${m.roi}%` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
