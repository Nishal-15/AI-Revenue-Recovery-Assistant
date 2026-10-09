'use client';

import { doctorName } from '@aesthetiq/shared';
import { CalendarDays, CalendarPlus, ChevronRight, FileSignature, Inbox, Phone } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, Skeleton } from '@/components/ui/primitives';
import { useApiQuery } from '@/lib/api/hooks';
import type { AppointmentDTO } from '@/lib/api/types';
import { site } from '@/lib/site-config';
import { fmtDate, fmtDateTime } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';

interface Dashboard {
  patient: { patientCode: string; firstName: string; lastName: string; createdAt: string };
  upcoming: AppointmentDTO[];
  openRequests: number;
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
        <Button asChild variant="gold" size="lg">
          <Link href="/portal/book">
            <CalendarPlus /> Request a visit
          </Link>
        </Button>
      </div>

      {!d ? (
        <div className="grid gap-4 md:grid-cols-3">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-36 rounded-2xl" />)}</div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="overflow-hidden lg:col-span-2">
            <div className="relative bg-ink-900 p-8 text-porcelain-50 grain">
              <p className="eyebrow text-champagne-400">Your next visit</p>
              {next ? (
                <>
                  <p className="mt-3 font-display text-4xl">{fmtDateTime(next.startsAt)}</p>
                  <p className="mt-2 text-porcelain-200/75">
                    {next.service.name} with {doctorName(next.doctor)}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    <Badge tone="dark">{next.status === 'PENDING' ? 'Awaiting confirmation' : 'Confirmed'}</Badge>
                    <span className="font-mono text-xs text-porcelain-200/60">{next.reference}</span>
                  </div>
                </>
              ) : (
                <>
                  <p className="mt-3 font-display text-3xl">No visits scheduled</p>
                  <p className="mt-2 text-porcelain-200/70">Choose a day that suits you and we’ll confirm the time.</p>
                </>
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

          <div className="space-y-4">
            <Link href="/portal/appointments" className="flex items-center gap-4 rounded-2xl bg-white p-5 shadow-soft">
              {d.openRequests > 0 ? <Inbox className="size-5 text-champagne-600" /> : <CalendarDays className="size-5 text-champagne-600" />}
              <span className="flex-1 text-sm text-ink-800">
                {d.openRequests > 0 ? `${d.openRequests} request${d.openRequests > 1 ? 's' : ''} in progress` : 'My appointments'}
              </span>
              <ChevronRight className="size-4" />
            </Link>
            {d.pendingConsents.length > 0 && (
              <Link href="/portal/consents" className="flex items-center gap-4 rounded-2xl border border-champagne-400 bg-champagne-200/30 p-5">
                <FileSignature className="size-5 text-champagne-700" />
                <span className="flex-1 text-sm text-ink-800">
                  {d.pendingConsents.length} consent form{d.pendingConsents.length > 1 ? 's' : ''} to review
                </span>
                <ChevronRight className="size-4" />
              </Link>
            )}
            <a href={site.phoneHref} className="flex items-center gap-4 rounded-2xl bg-white p-5 shadow-soft">
              <Phone className="size-5 text-champagne-600" />
              <span className="flex-1 text-sm text-ink-800">
                Need help? Call us
                <span className="block text-xs text-ink-400">{site.phone}</span>
              </span>
              <ChevronRight className="size-4" />
            </a>
          </div>
        </div>
      )}
    </>
  );
}
