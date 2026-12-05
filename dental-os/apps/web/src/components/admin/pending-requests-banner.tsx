'use client';

import { DAY_PERIOD_LABELS } from '@aesthetiq/shared';
import { ChevronRight, Inbox } from 'lucide-react';
import Link from 'next/link';
import { useApiQuery } from '@/lib/api/hooks';
import { useAreaBase } from '@/lib/area';
import type { VisitRequestDTO } from '@/lib/api/types';
import { fmt } from '@/lib/utils';

/**
 * Visit requests (from the portal form, the booking assistant or the website) wait for staff to
 * pick an exact time before they become appointments. This banner puts them in front of the
 * people who confirm them: on the reception and doctor home pages and on Appointments.
 * Doctors see only requests for treatments they provide (the API scopes the list).
 */
export function PendingRequestsBanner({ className = 'mb-6' }: { className?: string }) {
  const base = useAreaBase();
  const q = useApiQuery<VisitRequestDTO[]>(['visit-requests', 'PENDING'], '/visit-requests?status=PENDING', { refetchInterval: 30_000 });
  const rows = q.data ?? [];
  if (!rows.length) return null;
  const first = rows[0]!;
  const day = fmt(`${first.date}T12:00:00+05:30`, { weekday: 'short', day: 'numeric', month: 'short' });
  return (
    <Link
      href={`${base}/requests?focus=${encodeURIComponent(first.id)}`}
      className={`flex flex-wrap items-center gap-3 rounded-2xl border border-champagne-400 bg-champagne-200/40 p-4 text-sm text-ink-800 transition hover:bg-champagne-200/70 ${className}`}
    >
      <Inbox className="size-5 shrink-0 text-champagne-700" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="font-semibold text-ink-900">
          {rows.length} visit {rows.length === 1 ? 'request' : 'requests'} waiting for a time
        </span>
        <span className="block text-ink-600">
          {first.service.name} · {day}, {DAY_PERIOD_LABELS[first.period].label.toLowerCase()}
          {first.patient ? ` · ${first.patient.firstName} ${first.patient.lastName}` : ''}
          {rows.length > 1 ? ` and ${rows.length - 1} more` : ''}
        </span>
      </span>
      <span className="flex items-center gap-1 font-semibold text-champagne-700">
        Confirm a time <ChevronRight className="size-4" aria-hidden />
      </span>
    </Link>
  );
}
