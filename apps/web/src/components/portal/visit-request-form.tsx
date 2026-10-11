'use client';

import {
  addDaysISO,
  DAY_PERIOD_LABELS,
  DAY_PERIODS,
  doctorName,
  localDateISO,
  localMinuteOfDay,
  periodOfMinute,
  visitRequestCreateSchema,
  type DayPeriod,
} from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Clock, Moon, Stethoscope, Sun, Sunrise, UserRound } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, Field, Skeleton, Textarea } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { AvailabilityDTO, DoctorDTO, ServiceDTO, VisitRequestDTO } from '@/lib/api/types';
import { CLINIC_TZ, cn, fmt } from '@/lib/utils';

const DAYS_SHOWN = 21;
const PERIOD_ICON: Record<DayPeriod, typeof Sun> = { MORNING: Sunrise, AFTERNOON: Sun, EVENING: Moon };
const STEPS = ['Treatment', 'Doctor', 'Day & time', 'Review'] as const;
const longDay = (d: string) => fmt(`${d}T12:00:00+05:30`, { weekday: 'long', day: 'numeric', month: 'long' });

/**
 * Guided visit request: treatment → doctor → day + part of day → review.
 * The clinic confirms the exact time (or offers alternatives) and the patient is notified.
 * Days and parts of the day without any free time are shown but can't be chosen.
 */
export function VisitRequestForm() {
  const qc = useQueryClient();
  const services = useApiQuery<ServiceDTO[]>(['services'], '/services', { staleTime: 5 * 60_000 });
  const doctors = useApiQuery<DoctorDTO[]>(['doctors'], '/doctors', { staleTime: 5 * 60_000 });
  const today = localDateISO(new Date(), CLINIC_TZ);

  const [step, setStep] = useState(0);
  const [serviceId, setServiceId] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [date, setDate] = useState<string>();
  const [period, setPeriod] = useState<DayPeriod>();
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<VisitRequestDTO>();

  const bookable = services.data?.filter((s) => s.isBookableOnline) ?? [];
  const service = bookable.find((s) => s.id === serviceId);
  const eligible = doctors.data?.filter((d) => !serviceId || d.services?.some((x) => x.service.id === serviceId)) ?? [];
  const doctor = eligible.find((d) => d.id === doctorId);
  const avail = useApiQuery<AvailabilityDTO>(
    ['availability', 'visit', serviceId, doctorId, today],
    serviceId && step >= 2 ? `/scheduling/availability?serviceId=${serviceId}${doctorId ? `&doctorId=${doctorId}` : ''}&from=${today}&days=${DAYS_SHOWN}` : null,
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
  // Optional clinic rule: same-day requests close at a set time (the API enforces it too).
  const booking = useApiQuery<{ sameDayCutoff: string | null }>(['settings', 'booking'], '/settings/booking', { staleTime: 5 * 60_000 });
  const cutoff = booking.data?.sameDayCutoff;
  const sameDayClosed = !!cutoff && localMinuteOfDay(new Date(), CLINIC_TZ) >= Number(cutoff.slice(0, 2)) * 60 + Number(cutoff.slice(3, 5));
  const noDoctors = !!avail.data && avail.data.doctors.length === 0;
  const canNext = [!!serviceId, true, !!date && !!period, true][step];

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
      if (err instanceof ApiError && err.status === 409) {
        await qc.invalidateQueries({ queryKey: ['availability'] });
        setStep(2);
      }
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
          Thank you. We’ve received your request for <strong>{sent.service.name}</strong> on <strong>{longDay(sent.date)}</strong> ({DAY_PERIOD_LABELS[sent.period].label.toLowerCase()}).
        </p>
        <p className="mt-3 text-ink-500">Our team will confirm the exact time shortly. You’ll get a message on WhatsApp or email, and you can follow it under Appointments.</p>
        <p className="mt-4 font-mono text-sm text-ink-400">Reference {sent.reference}</p>
        <div className="mt-6 flex justify-center gap-2">
          <Button asChild variant="ink">
            <Link href="/portal/appointments">View my requests</Link>
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setSent(undefined);
              setStep(0);
              setServiceId('');
              setDoctorId('');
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
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <div>
        {/* Progress */}
        <ol className="mb-6 flex items-center gap-2" aria-label="Steps">
          {STEPS.map((label, i) => (
            <li key={label} className="flex flex-1 items-center gap-2">
              <span
                className={cn(
                  'grid size-8 shrink-0 place-items-center rounded-full text-sm font-semibold',
                  i < step ? 'bg-champagne-600 text-white' : i === step ? 'bg-ink-900 text-white' : 'bg-porcelain-200 text-ink-400',
                )}
                aria-current={i === step ? 'step' : undefined}
              >
                {i < step ? <Check className="size-4" aria-hidden /> : i + 1}
              </span>
              <span className={cn('hidden text-sm sm:block', i === step ? 'font-medium text-ink-900' : 'text-ink-400')}>{label}</span>
              {i < STEPS.length - 1 && <span className="h-px flex-1 bg-ink-900/10" aria-hidden />}
            </li>
          ))}
        </ol>

        <Card className="p-6">
          {step === 0 && (
            <section>
              <h2 className="text-2xl text-ink-900">What would you like to come in for?</h2>
              <p className="mt-1 text-sm text-ink-500">Not sure? Choose a consultation and the doctor will guide you.</p>
              {services.isLoading && <Skeleton className="mt-5 h-40" />}
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                {bookable.map((s) => {
                  const on = s.id === serviceId;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        setServiceId(s.id);
                        setDoctorId('');
                        setDate(undefined);
                        setPeriod(undefined);
                      }}
                      aria-pressed={on}
                      className={cn('rounded-2xl border p-4 text-left transition', on ? 'border-ink-900 bg-ink-900 text-white' : 'border-ink-900/10 bg-white hover:border-champagne-500')}
                    >
                      <span className="flex items-start justify-between gap-2">
                        <span className="font-medium">{s.name}</span>
                        {on && <Check className="size-4 shrink-0 text-champagne-300" aria-hidden />}
                      </span>
                      <span className={cn('mt-1 line-clamp-2 block text-xs', on ? 'text-porcelain-200' : 'text-ink-500')}>{s.shortDescription}</span>
                      <span className={cn('mt-2 inline-flex items-center gap-1 text-xs', on ? 'text-champagne-300' : 'text-ink-400')}>
                        <Clock className="size-3" aria-hidden /> about {s.durationMinutes} min
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {step === 1 && (
            <section>
              <h2 className="text-2xl text-ink-900">Do you have a preferred doctor?</h2>
              <p className="mt-1 text-sm text-ink-500">Choosing “first available” gives you the most options.</p>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                {[{ id: '', label: 'First available doctor', sub: 'Recommended — we’ll match you with the right specialist' }, ...eligible.map((d) => ({ id: d.id, label: doctorName(d), sub: d.specialization }))].map((o) => {
                  const on = o.id === doctorId;
                  return (
                    <button
                      key={o.id || 'any'}
                      type="button"
                      onClick={() => {
                        setDoctorId(o.id);
                        setDate(undefined);
                        setPeriod(undefined);
                      }}
                      aria-pressed={on}
                      className={cn('flex items-center gap-3 rounded-2xl border p-4 text-left transition', on ? 'border-ink-900 bg-ink-900 text-white' : 'border-ink-900/10 bg-white hover:border-champagne-500')}
                    >
                      <span className={cn('grid size-10 shrink-0 place-items-center rounded-full', on ? 'bg-champagne-600' : 'bg-porcelain-200')}>
                        {o.id ? <Stethoscope className="size-5" aria-hidden /> : <UserRound className="size-5" aria-hidden />}
                      </span>
                      <span>
                        <span className="block font-medium">{o.label}</span>
                        <span className={cn('block text-xs', on ? 'text-porcelain-200' : 'text-ink-500')}>{o.sub}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {eligible.length === 0 && doctors.data && <p className="mt-4 text-sm text-ink-500">Our team will assign the right doctor for this treatment.</p>}
            </section>
          )}

          {step === 2 && (
            <section>
              <h2 className="text-2xl text-ink-900">Which day and time of day suit you?</h2>
              <p className="mt-1 text-sm text-ink-500">We’ll confirm the exact time with you.</p>
              {avail.isLoading && <Skeleton className="mt-5 h-24" />}
              {noDoctors && (
                <p className="mt-5 rounded-xl bg-porcelain-100 p-4 text-sm text-ink-600">
                  Online requests aren’t open for this treatment yet. Please call or WhatsApp the clinic and we’ll gladly arrange a visit.
                </p>
              )}
              {sameDayClosed && <p className="mt-4 text-sm text-ink-500">Same-day requests close at {cutoff}. Please choose a later date.</p>}
              {avail.data && !noDoctors && (
                <div className="mt-5 flex gap-2 overflow-x-auto pb-2" role="radiogroup" aria-label="Day">
                  {days.map((d) => {
                    const c = capacity.get(d);
                    const free = d === today && sameDayClosed ? 0 : c ? c.MORNING + c.AFTERNOON + c.EVENING : 0;
                    const selected = d === date;
                    return (
                      <button
                        key={d}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={`${longDay(d)}${free === 0 ? ', fully booked' : ''}`}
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
                            {DAY_PERIOD_LABELS[p].hint} · {n === 0 ? 'fully booked' : n <= 2 ? 'limited' : 'available'}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {step === 3 && service && date && period && (
            <section>
              <h2 className="text-2xl text-ink-900">Review and send</h2>
              <dl className="mt-5 divide-y divide-ink-900/[0.06] rounded-2xl border border-ink-900/[0.06] text-sm">
                {[
                  ['Treatment', service.name, 0],
                  ['Doctor', doctor ? doctorName(doctor) : 'First available', 1],
                  ['Day', longDay(date), 2],
                  ['Time of day', `${DAY_PERIOD_LABELS[period].label} (${DAY_PERIOD_LABELS[period].hint})`, 2],
                ].map(([k, v, s]) => (
                  <div key={k as string} className="flex items-center gap-4 px-4 py-3">
                    <dt className="w-28 text-ink-500">{k}</dt>
                    <dd className="flex-1 font-medium text-ink-900">{v}</dd>
                    <button type="button" className="text-xs text-champagne-700 underline underline-offset-4" onClick={() => setStep(s as number)}>
                      Change
                    </button>
                  </div>
                ))}
              </dl>
              <Field label="Anything we should know? (optional)" htmlFor="vr-notes" hint="E.g. pain or sensitivity, or times you can’t make. Please don’t share sensitive medical details here." className="mt-5">
                <Textarea id="vr-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
              </Field>
              <p className="mt-4 text-xs text-ink-400">This is a request, not a booking yet. We’ll confirm the exact time by WhatsApp or email.</p>
            </section>
          )}

          {error && (
            <p role="alert" className="mt-4 text-sm text-danger">
              {error}
            </p>
          )}

          <div className="mt-6 flex items-center justify-between border-t border-ink-900/[0.06] pt-5">
            <Button type="button" variant="ghost" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>
              <ArrowLeft /> Back
            </Button>
            {step < 3 ? (
              <Button type="button" variant="ink" disabled={!canNext} onClick={() => setStep((s) => s + 1)}>
                Continue <ArrowRight />
              </Button>
            ) : (
              <Button type="button" variant="gold" size="lg" loading={busy} onClick={() => void submit()}>
                Send request
              </Button>
            )}
          </div>
        </Card>
      </div>

      {/* Summary */}
      <aside className="hidden lg:block">
        <Card className="sticky top-24 p-5">
          <p className="eyebrow text-champagne-700">Your request</p>
          <dl className="mt-4 space-y-3 text-sm">
            <div>
              <dt className="text-xs text-ink-400">Treatment</dt>
              <dd className="text-ink-900">{service?.name ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-400">Doctor</dt>
              <dd className="text-ink-900">{step >= 1 ? (doctor ? doctorName(doctor) : 'First available') : '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-400">When</dt>
              <dd className="text-ink-900">{date ? `${longDay(date)}${period ? ` · ${DAY_PERIOD_LABELS[period].label}` : ''}` : '—'}</dd>
            </div>
          </dl>
          <p className="mt-5 border-t border-ink-900/[0.06] pt-4 text-xs text-ink-500">You’ll receive a confirmation with the exact time once the clinic has checked the doctor’s diary — usually within a few working hours.</p>
        </Card>
      </aside>
    </div>
  );
}
