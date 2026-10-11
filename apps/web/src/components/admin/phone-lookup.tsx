'use client';

import { doctorName } from '@aesthetiq/shared';
import { CalendarClock, ChevronRight, Phone, Search } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, Input, Skeleton } from '@/components/ui/primitives';
import { useApiQuery } from '@/lib/api/hooks';
import { fmtDate, fmtDateTime, titleCase } from '@/lib/utils';

interface LookupPatient {
  id: string;
  patientCode: string;
  firstName: string;
  lastName: string;
  phone: string;
  email?: string | null;
  dateOfBirth?: string | null;
  gender?: string | null;
  city?: string | null;
  createdAt: string;
  visits: number;
  upcoming?: { id: string; startsAt: string; status: string; service: { name: string }; doctor: { displayName: string; title: string } } | null;
  lastVisit?: { startsAt: string; service: { name: string } } | null;
}

const age = (dob?: string | null) => (dob ? Math.floor((Date.now() - new Date(dob).getTime()) / 31_557_600_000) : null);

/**
 * Phone-number lookup (Super Admin / Doctor). The API normalises the number (+91 default),
 * searches the indexed column, and audits the lookup. Several matches are shown side by side —
 * family members can share a number; records are never merged automatically.
 */
export function PhoneLookup({ base, initial = '' }: { base: string; initial?: string }) {
  const [input, setInput] = useState(initial);
  const [phone, setPhone] = useState(initial);
  const q = useApiQuery<{ query: string | null; patients: LookupPatient[] }>(['patients', 'lookup', phone], phone.replace(/\D/g, '').length >= 6 ? `/patients/lookup?phone=${encodeURIComponent(phone)}` : null);

  return (
    <div>
      <form
        role="search"
        className="flex max-w-xl gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setPhone(input.trim());
        }}
      >
        <label htmlFor="phone-lookup" className="sr-only">
          Patient phone number
        </label>
        <div className="relative flex-1">
          <Phone className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-400" aria-hidden />
          <Input id="phone-lookup" type="tel" inputMode="tel" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Phone number, e.g. 98200 12345 or +44 20…" className="pl-9" autoComplete="off" />
        </div>
        <Button type="submit" variant="ink">
          <Search /> Find
        </Button>
      </form>
      <p className="mt-2 text-xs text-ink-400">Numbers without a country code are treated as Indian (+91). Lookups are logged.</p>

      {q.isLoading && <Skeleton className="mt-6 h-32" />}
      {q.error && <p className="mt-4 text-sm text-danger">{q.error.message}</p>}
      {q.data && !q.data.query && <p className="mt-4 text-sm text-danger">That doesn’t look like a phone number.</p>}
      {q.data?.query && q.data.patients.length === 0 && (
        <Card className="mt-6 p-6">
          <EmptyState title="No patient with this number" description={`Searched ${q.data.query}. Check the number, or register the patient.`} />
        </Card>
      )}
      {!!q.data?.patients.length && (
        <div className="mt-6 space-y-3">
          {q.data.patients.length > 1 && <p className="text-sm text-ink-500">{q.data.patients.length} patients share this number — check name and date of birth.</p>}
          {q.data.patients.map((p) => (
            <Card key={p.id} className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="text-lg font-medium text-ink-900">
                  {p.firstName} {p.lastName} <span className="font-mono text-xs text-ink-400">{p.patientCode}</span>
                </p>
                <p className="text-sm text-ink-500">
                  {p.phone}
                  {p.email ? ` · ${p.email}` : ''}
                  {age(p.dateOfBirth) !== null ? ` · ${age(p.dateOfBirth)} y` : ''}
                  {p.gender ? ` · ${titleCase(p.gender)}` : ''}
                  {p.city ? ` · ${p.city}` : ''}
                </p>
                <div className="mt-2 flex flex-wrap gap-2 text-xs">
                  {p.upcoming ? (
                    <Badge tone="gold">
                      <CalendarClock className="mr-1 inline size-3" /> Next: {fmtDateTime(p.upcoming.startsAt)} · {p.upcoming.service.name} · {doctorName(p.upcoming.doctor)}
                    </Badge>
                  ) : (
                    <Badge tone="neutral">No upcoming visit</Badge>
                  )}
                  {p.lastVisit && <Badge tone="neutral">Last visit {fmtDate(p.lastVisit.startsAt)} · {p.lastVisit.service.name}</Badge>}
                  <Badge tone="neutral">{p.visits} appointment{p.visits === 1 ? '' : 's'}</Badge>
                </div>
              </div>
              <Button asChild variant="ink">
                <Link href={`${base}/patients/${p.id}`}>
                  Open profile <ChevronRight />
                </Link>
              </Button>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
