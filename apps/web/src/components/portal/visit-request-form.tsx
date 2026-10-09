'use client';

import { addDaysISO, DAY_PERIOD_LABELS, DAY_PERIODS, localDateISO, localMinuteOfDay, periodOfMinute, visitRequestCreateSchema, type DayPeriod } from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Moon, Sun, Sunrise } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, Field, Select, Skeleton, Textarea } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { AvailabilityDTO, DoctorDTO, ServiceDTO, VisitRequestDTO } from '@/lib/api/types';
import { CLINIC_TZ, cn, fmt } from '@/lib/utils';

const DAYS_SHOWN = 21;
const PERIOD_ICON: Record<DayPeriod, typeof Sun> = { MORNING: Sunrise, AFTERNOON: Sun, EVENING: Moon };

/**
 * Patients choose a treatment, a day and a part of the day. The clinic then
 * confirms the exact time (or offers alternatives) and the patient is notified.
 * Days and periods without any free time are shown but can't be chosen.
 */
export function VisitRequestForm() {
  const qc = useQueryClient();
  const services = useApiQuery<ServiceDTO[]>(['services'], '/services', { staleTime: 5 * 60_000 });
  const doctors = useApiQuery<DoctorDTO[]>(['doctors'], '/doctors', { staleTime: 5 * 60_000 });
  const today = localDateISO(new Date(), CLINIC_TZ);

  const [serviceId, setServiceId] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [date, setDate] = useState<string>();
  const [period, setPeriod] = useState<DayPeriod>();
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<VisitRequestDTO>();

  const bookable = services.data?.filter((s) => s.isBookableOnline) ?? [];
  const eligible = doctors.data?.filter((d) => !serviceId || d.services?.some((x) => x.service.id === serviceId)) ?? [];
  const avail = useApiQuery<AvailabilityDTO>(
    ['availability', 'visit', serviceId, doctorId, today],
    serviceId ? `/scheduling/availability?serviceId=${serviceId}${doctorId ? `&doctorId=${doctorId}` : ''}&from=${today}&days=${DAYS_SHOWN}` : null,
  );

  // date → free start times per part of day
  const capacity = useMemo(() => {
    const map = new Map<string, Record<DayPeriod, number>>();
    for (const s of avail.data?.slots ?? []) {
      const p = periodOfMinute(localMinuteOfDay(new Date(s.start), CLINIC_TZ));
      const row = map.get(s.date) ?? { MORNING: 0, AFTERNOON: 0, EVENING: 0 };
      row[p]++;
      map.set(s.date, row);
    }
    return map;
  }, [avail.data]);
  const days = Array.from({ length: DAYS_SHOWN }, (_, i) => addDaysISO(today, i));
  const noDoctors = !!avail.data && avail.data.doctors.length === 0;

  async function submit() {
    setError(undefined);
    const parsed = visitRequestCreateSchema.safeParse({ serviceId, doctorId: doctorId || undefined, date, period, notes: notes.trim() || undefined });
    if (!parsed.success) return setError('Please choose a treatment, a day and a time of day.');
    setBusy(true);
    try {
      const r = await api.post<VisitRequestDTO>('/me/visit-requests', parsed.data);
      await qc.invalidateQueries({ queryKey: ['me'] });
      setSent(r);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'We couldn’t send your request. Please try again.');
      if (err instanceof ApiError && err.status === 409) await qc.invalidateQueries({ queryKey: ['availability'] });
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <Card className="mx-auto max-w-xl p-8 text-center">
        <CheckCircle2 className="mx-auto size-12 text-[#006300]" aria-hidden />
        <h2 className="mt-4 text-3xl text-ink-900">Request sent</h2>
        <p className="mt-3 text-ink-600">
          Thank you. We’ve received your request for <strong>{sent.service.name}</strong> on{' '}
          <strong>{fmt(`${sent.date}T12:00:00+05:30`, { weekday: 'long', day: 'numeric', month: 'long' })}</strong> ({DAY_PERIOD_LABELS[sent.period].label.toLowerCase()}).
        </p>
        <p className="mt-3 text-ink-500">
          Our team will confirm the exact time shortly. You’ll get a message on WhatsApp or email, and you can follow it under <em>Appointments</em>.
        </p>
        <p className="mt-4 font-mono text-sm text-ink-400">Reference {sent.reference}</p>
        <div className="mt-6 flex justify-center gap-2">
          <Button asChild variant="ink">
            <Link href="/portal/appointments">View my requests</Link>
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setSent(undefined);
              setDate(undefined);
              setPeriod(undefined);
              setNotes('');
            }}
          >
            Request another visit
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card className="p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Treatment" htmlFor="vr-service">
            {services.isLoading ? (
              <Skeleton className="h-11" />
            ) : (
              <Select
                id="vr-service"
                value={serviceId}
                onChange={(e) => {
                  setServiceId(e.target.value);
                  setDoctorId('');
                  setDate(undefined);
                  setPeriod(undefined);
                }}
              >
                <option value="">Choose a treatment…</option>
                {bookable.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Doctor" htmlFor="vr-doctor">
            <Select
              id="vr-doctor"
              value={doctorId}
              disabled={!serviceId}
              onChange={(e) => {
                setDoctorId(e.target.value);
                setDate(undefined);
                setPeriod(undefined);
              }}
            >
              <option value="">No preference — first available</option>
              {eligible.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title} {d.displayName}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Card>

      {serviceId && (
        <Card className="p-6">
          <h2 className="text-xl text-ink-900">Which day suits you?</h2>
          <p className="mt-1 text-sm text-ink-500">Choose a day and a time of day. We’ll confirm the exact time with you.</p>
          {avail.isLoading && <Skeleton className="mt-5 h-24" />}
          {noDoctors && (
            <p className="mt-5 rounded-xl bg-porcelain-100 p-4 text-sm text-ink-600">
              Online requests aren’t open for this treatment yet. Please call or WhatsApp the clinic and we’ll gladly arrange a visit.
            </p>
          )}
          {avail.data && !noDoctors && (
            <div className="mt-5 flex gap-2 overflow-x-auto pb-2" role="radiogroup" aria-label="Day">
              {days.map((d) => {
                const c = capacity.get(d);
                const free = c ? c.MORNING + c.AFTERNOON + c.EVENING : 0;
                const selected = d === date;
                return (
                  <button
                    key={d}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={free === 0}
                    onClick={() => {
                      setDate(d);
                      setPeriod(undefined);
                    }}
                    className={cn(
                      'flex w-16 shrink-0 flex-col items-center rounded-2xl border px-2 py-3 text-center transition',
                      selected ? 'border-ink-900 bg-ink-900 text-white' : 'border-ink-900/10 bg-white hover:border-champagne-500',
                      free === 0 && 'cursor-not-allowed opacity-40 hover:border-ink-900/10',
                    )}
                  >
                    <span className="text-[11px] tracking-wide uppercase">{fmt(`${d}T12:00:00+05:30`, { weekday: 'short' })}</span>
                    <span className="text-xl font-semibold">{fmt(`${d}T12:00:00+05:30`, { day: 'numeric' })}</span>
                    <span className="text-[11px]">{fmt(`${d}T12:00:00+05:30`, { month: 'short' })}</span>
                    <span className={cn('mt-1 text-[10px]', selected ? 'text-champagne-300' : 'text-ink-400')}>{free === 0 ? 'Full' : free <= 3 ? 'Few left' : 'Open'}</span>
                  </button>
                );
              })}
            </div>
          )}

          {date && (
            <div className="mt-6 grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Time of day">
              {DAY_PERIODS.map((p) => {
                const n = capacity.get(date)?.[p] ?? 0;
                const Icon = PERIOD_ICON[p];
                const selected = p === period;
                return (
                  <button
                    key={p}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={n === 0}
                    onClick={() => setPeriod(p)}
                    className={cn(
                      'flex items-center gap-3 rounded-2xl border p-4 text-left transition',
                      selected ? 'border-ink-900 bg-ink-900 text-white' : 'border-ink-900/10 bg-white hover:border-champagne-500',
                      n === 0 && 'cursor-not-allowed opacity-40 hover:border-ink-900/10',
                    )}
                  >
                    <Icon className={cn('size-6 shrink-0', selected ? 'text-champagne-300' : 'text-champagne-700')} aria-hidden />
                    <span>
                      <span className="block font-medium">{DAY_PERIOD_LABELS[p].label}</span>
                      <span className={cn('block text-xs', selected ? 'text-porcelain-200' : 'text-ink-500')}>
                        {DAY_PERIOD_LABELS[p].hint} · {n === 0 ? 'fully booked' : n <= 2 ? 'limited availability' : 'available'}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {date && period && (
        <Card className="p-6">
          <Field label="Anything we should know? (optional)" htmlFor="vr-notes" hint="E.g. pain or sensitivity, or times you can’t make. Please don’t share sensitive medical details here.">
            <Textarea id="vr-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
          </Field>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink-600">
              {fmt(`${date}T12:00:00+05:30`, { weekday: 'long', day: 'numeric', month: 'long' })} · {DAY_PERIOD_LABELS[period].label}
            </p>
            <Button variant="ink" size="lg" loading={busy} onClick={() => void submit()}>
              Send request
            </Button>
          </div>
          {error && (
            <p role="alert" className="mt-3 text-sm text-danger">
              {error}
            </p>
          )}
        </Card>
      )}
    </div>
  );
}
