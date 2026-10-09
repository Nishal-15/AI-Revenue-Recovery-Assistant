'use client';

import { CalendarPlus, ChevronRight, FileSignature, Pill, Receipt } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, Skeleton } from '@/components/ui/primitives';
import { useApiQuery } from '@/lib/api/hooks';
import type { AppointmentDTO } from '@/lib/api/types';
import { fmtDate, fmtDateTime, inr, titleCase } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';

interface Dashboard {
  patient: { patientCode: string; firstName: string; lastName: string; createdAt: string };
  upcoming: AppointmentDTO[];
  activePlans: { id: string; title: string; status: string; estimateTotalPaise: number; progress: number }[];
  outstandingPaise: number;
  counts: { prescriptions: number; files: number };
  pendingConsents: { id: string; title: string; required: boolean }[];
}

export default function PortalHome() {
  const user = useAuth((s) => s.user)!;
  const q = useApiQuery<Dashboard>(['me', 'dashboard'], '/me/dashboard');
  const d = q.data;
  const next = d?.upcoming[0];
  return (
    <>
      <div className="mb-10 flex flex-col justify-between gap-6 sm:flex-row sm:items-end">
        <div>
          <p className="eyebrow text-champagne-700">Patient portal</p>
          <h1 className="mt-2 text-5xl text-ink-900">Hello, {user.firstName}</h1>
          <p className="mt-2 text-ink-500">
            Patient ID <span className="font-mono text-ink-800">{user.patientCode}</span>
            {d && <> · with us since {fmtDate(d.patient.createdAt)}</>}
          </p>
        </div>
        <Button asChild variant="gold">
          <Link href="/portal/book">
            <CalendarPlus /> Request a visit
          </Link>
        </Button>
      </div>

      {!d ? (
        <div className="grid gap-4 md:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-36 rounded-2xl" />)}</div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="overflow-hidden lg:col-span-2">
            <div className="relative bg-ink-900 p-8 text-porcelain-50 grain">
              <p className="eyebrow text-champagne-400">Your next visit</p>
              {next ? (
                <>
                  <p className="mt-3 font-display text-4xl">{fmtDateTime(next.startsAt)}</p>
                  <p className="mt-2 text-porcelain-200/75">
                    {next.service.name} with {next.doctor.title} {next.doctor.displayName}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    <Badge tone="dark">{next.status === 'PENDING' ? 'Awaiting confirmation' : 'Confirmed'}</Badge>
                    <span className="font-mono text-xs text-porcelain-200/60">{next.reference}</span>
                  </div>
                </>
              ) : (
                <p className="mt-3 font-display text-3xl">No visits scheduled</p>
              )}
            </div>
            {d.upcoming.length > 1 && (
              <CardContent className="pt-5">
                <p className="mb-2 text-xs text-ink-400">Also coming up</p>
                {d.upcoming.slice(1).map((a) => (
                  <p key={a.id} className="text-sm text-ink-700">
                    {fmtDateTime(a.startsAt)} · {a.service.name}
                  </p>
                ))}
              </CardContent>
            )}
          </Card>

          <Card className="p-6">
            <p className="text-sm text-ink-500">Balance due</p>
            <p className="mt-2 text-4xl font-semibold text-ink-900">{inr(d.outstandingPaise)}</p>
            <Button asChild variant={d.outstandingPaise > 0 ? 'ink' : 'outline'} size="sm" className="mt-6">
              <Link href="/portal/invoices">
                <Receipt /> {d.outstandingPaise > 0 ? 'View & pay' : 'Invoices'}
              </Link>
            </Button>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Your treatment plans</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {d.activePlans.length === 0 && <EmptyState title="No active plans" />}
              {d.activePlans.map((p) => (
                <Link key={p.id} href="/portal/treatment-plans" className="block rounded-2xl border border-ink-900/[0.06] p-5 hover:bg-porcelain-50">
                  <div className="flex items-start justify-between gap-4">
                    <p className="font-medium text-ink-900">{p.title}</p>
                    <Badge tone={p.status === 'PROPOSED' ? 'warning' : 'info'}>{p.status === 'PROPOSED' ? 'Awaiting your approval' : titleCase(p.status)}</Badge>
                  </div>
                  <div className="mt-4 flex items-center gap-3">
                    <div className="h-2 flex-1 rounded-full bg-porcelain-200" role="progressbar" aria-valuenow={p.progress} aria-valuemin={0} aria-valuemax={100} aria-label={`${p.title} progress`}>
                      <div className="h-2 rounded-full bg-champagne-500" style={{ width: `${p.progress}%` }} />
                    </div>
                    <span className="text-xs text-ink-500">{p.progress}%</span>
                  </div>
                  <p className="mt-2 text-xs text-ink-400">Estimate {inr(p.estimateTotalPaise)}</p>
                </Link>
              ))}
            </CardContent>
          </Card>

          <div className="space-y-4">
            {d.pendingConsents.length > 0 && (
              <Link href="/portal/consents" className="flex items-center gap-4 rounded-2xl border border-champagne-400 bg-champagne-200/30 p-5">
                <FileSignature className="size-5 text-champagne-700" />
                <span className="flex-1 text-sm text-ink-800">
                  {d.pendingConsents.length} consent form{d.pendingConsents.length > 1 ? 's' : ''} to review
                </span>
                <ChevronRight className="size-4" />
              </Link>
            )}
            <Link href="/portal/prescriptions" className="flex items-center gap-4 rounded-2xl bg-white p-5 shadow-soft">
              <Pill className="size-5 text-champagne-600" />
              <span className="flex-1 text-sm text-ink-800">{d.counts.prescriptions} prescription{d.counts.prescriptions === 1 ? '' : 's'}</span>
              <ChevronRight className="size-4" />
            </Link>
            <Link href="/portal/records" className="flex items-center gap-4 rounded-2xl bg-white p-5 shadow-soft">
              <FileSignature className="size-5 text-champagne-600" />
              <span className="flex-1 text-sm text-ink-800">{d.counts.files} X-ray{d.counts.files === 1 ? '' : 's'} & report{d.counts.files === 1 ? '' : 's'}</span>
              <ChevronRight className="size-4" />
            </Link>
          </div>
        </div>
      )}
    </>
  );
}
