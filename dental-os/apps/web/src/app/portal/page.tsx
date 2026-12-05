'use client';

import { doctorName } from '@aesthetiq/shared';
import { Bell, BellOff, CalendarCheck, CalendarDays, CalendarPlus, ChevronRight, Inbox, Phone } from 'lucide-react';
import { dayLabel } from '@/components/admin/reviews-board';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, Skeleton } from '@/components/ui/primitives';
import { useApiQuery } from '@/lib/api/hooks';
import type { AppointmentDTO, MyReviewDTO } from '@/lib/api/types';
import { site } from '@/lib/site-config';
import { fmtDate, fmtDateTime } from '@/lib/utils';
import { requestDay, requestStatus, useOpenRequests } from '@/components/portal/open-request-note';
import { useAuth } from '@/stores/auth-store';

interface Dashboard {
  patient: { patientCode: string; firstName: string; lastName: string; createdAt: string };
  upcoming: AppointmentDTO[];
  openRequests: number;
  nextReview: MyReviewDTO | null;
}

export default function PortalHome() {
  const user = useAuth((s) => s.user)!;
  const q = useApiQuery<Dashboard>(['me', 'dashboard'], '/me/dashboard');
  const d = q.data;
  const next = d?.upcoming[0];
  const openRequest = useOpenRequests()[0];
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
              ) : openRequest ? (
                <>
                  <p className="mt-3 font-display text-4xl">{requestDay(openRequest)}</p>
                  <p className="mt-2 text-porcelain-200/75">{openRequest.service.name}</p>
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    <Badge tone="dark">{requestStatus(openRequest)}</Badge>
                    <span className="font-mono text-xs text-porcelain-200/60">{openRequest.reference}</span>
                  </div>
                  <Link href="/portal/appointments" className="mt-4 inline-block text-sm text-champagne-300 hover:underline">
                    See it in My appointments
                  </Link>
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
            <Link href="/portal/reviews" className="block rounded-2xl border border-champagne-400/60 bg-white p-5 shadow-soft transition hover:shadow-lift">
              <span className="flex items-center gap-4">
                <CalendarCheck className="size-5 text-champagne-600" />
                <span className="flex-1">
                  <span className="block text-xs tracking-wide text-ink-400 uppercase">Next review</span>
                  <span className="block text-sm font-medium text-ink-900">{d.nextReview ? `${dayLabel(d.nextReview.reviewDate, true)}` : 'None scheduled'}</span>
                  {d.nextReview && (
                    <span className="block text-xs text-ink-500">
                      {d.nextReview.purpose ?? 'Follow-up review'} · {d.nextReview.doctor}
                    </span>
                  )}
                </span>
                <ChevronRight className="size-4" />
              </span>
              {d.nextReview && (
                <span className={`mt-3 flex items-center gap-2 border-t border-ink-900/[0.06] pt-3 text-xs ${d.nextReview.remindAt ? 'text-ink-600' : 'text-champagne-700'}`}>
                  {d.nextReview.remindAt ? <Bell className="size-3.5" /> : <BellOff className="size-3.5" />}
                  {d.nextReview.reminderSentAt ? 'Reminder sent' : d.nextReview.remindAt ? `Reminder ${fmtDateTime(d.nextReview.remindAt)}` : 'Set a reminder'}
                </span>
              )}
            </Link>
            <Link href="/portal/appointments" className="flex items-center gap-4 rounded-2xl bg-white p-5 shadow-soft">
              {d.openRequests > 0 ? <Inbox className="size-5 text-champagne-600" /> : <CalendarDays className="size-5 text-champagne-600" />}
              <span className="flex-1 text-sm text-ink-800">
                {d.openRequests > 0 ? `${d.openRequests} request${d.openRequests > 1 ? 's' : ''} in progress` : 'My appointments'}
              </span>
              <ChevronRight className="size-4" />
            </Link>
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
