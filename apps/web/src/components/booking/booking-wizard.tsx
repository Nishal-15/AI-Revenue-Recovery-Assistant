'use client';

import { addDaysISO, bookingRequestSchema, localDateISO } from '@aesthetiq/shared';
import { ArrowLeft, Bell, CalendarPlus, Check, CheckCircle2, Clock, MessageCircle, Sparkles, Video, Building2 } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { DoctorPortrait, ServiceGlyph } from '@/components/site/art';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Skeleton, Textarea } from '@/components/ui/primitives';
import { services as serviceContent } from '@/content/services';
import { api, ApiError, refreshSession } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { AppointmentDTO, AvailabilityDTO, DoctorDTO, ServiceDTO, SlotDTO } from '@/lib/api/types';
import { websiteUrl } from '@/lib/site-config';
import { CLINIC_TZ, cn, fmt, fmtDateTime, inr } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';
import { useBooking, type Preference } from '@/stores/booking-store';

const STEPS = ['Treatment', 'Doctor', 'Date & time', 'Your details', 'Confirmed'] as const;
const PREFS: { v: Preference; label: string }[] = [
  { v: 'ANY', label: 'Any time' },
  { v: 'MORNING', label: 'Morning' },
  { v: 'AFTERNOON', label: 'Afternoon' },
  { v: 'EVENING', label: 'Evening' },
];

const today = () => localDateISO(new Date(), CLINIC_TZ);
const glyphFor = (slug: string) => serviceContent.find((s) => s.slug === slug)?.icon ?? 'consult';

export function BookingWizard() {
  const params = useSearchParams();
  const b = useBooking();
  const user = useAuth((s) => s.user);
  const authStatus = useAuth((s) => s.status);
  const [confirmed, setConfirmed] = useState<AppointmentDTO | null>(null);

  // Quietly restore a signed-in patient's session so they don't retype their details.
  useEffect(() => {
    if (authStatus === 'idle') void refreshSession().then((s) => !s && useAuth.getState().setStatus('anonymous'));
  }, [authStatus]);

  const services = useApiQuery<ServiceDTO[]>(['services'], '/services', { staleTime: 5 * 60_000 });
  const doctors = useApiQuery<DoctorDTO[]>(['doctors'], '/doctors', { staleTime: 5 * 60_000 });
  const bookable = useMemo(() => (services.data ?? []).filter((s) => s.isBookableOnline), [services.data]);
  const service = bookable.find((s) => s.id === b.serviceId);
  const eligibleDoctors = useMemo(
    () => (doctors.data ?? []).filter((d) => !service || d.services?.some((x) => x.service.id === service.id)),
    [doctors.data, service],
  );

  // Deep links: /book?service=implants&doctor=dr-…&mode=VIRTUAL
  useEffect(() => {
    if (!services.data || !doctors.data) return;
    const s = bookable.find((x) => x.slug === params.get('service'));
    const d = doctors.data.find((x) => x.slug === params.get('doctor'));
    const mode = params.get('mode') === 'VIRTUAL' ? 'VIRTUAL' : undefined;
    if (s || d || mode) {
      b.set({
        serviceId: s?.id ?? b.serviceId,
        serviceSlug: s?.slug ?? b.serviceSlug,
        doctorId: d?.id,
        mode: mode ?? b.mode,
        step: s ? (d ? 2 : 1) : 0,
        slot: undefined,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [services.data, doctors.data]);

  const go = (step: typeof b.step) => {
    b.set({ step });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="mx-auto max-w-5xl">
      {/* progress */}
      <ol className="mb-12 grid grid-cols-5 gap-2" aria-label="Booking progress">
        {STEPS.map((label, i) => (
          <li key={label} aria-current={i === b.step ? 'step' : undefined}>
            <div className={cn('h-1 rounded-full transition-colors duration-500', i <= b.step ? 'bg-champagne-500' : 'bg-ink-900/10')} />
            <span className={cn('mt-3 hidden text-xs font-semibold tracking-wider uppercase sm:block', i === b.step ? 'text-ink-900' : 'text-ink-400')}>{label}</span>
          </li>
        ))}
      </ol>

      {b.step > 0 && b.step < 4 && (
        <button type="button" onClick={() => go((b.step - 1) as typeof b.step)} className="mb-6 flex items-center gap-2 text-sm text-ink-500 hover:text-ink-900">
          <ArrowLeft className="size-4" /> Back
        </button>
      )}

      {b.step === 0 && (
        <section aria-labelledby="step-service">
          <h2 id="step-service" className="text-4xl text-ink-900 sm:text-5xl">What would you like to book?</h2>
          <p className="mt-3 text-ink-500">Not sure? Start with a comprehensive consultation — we’ll guide you from there.</p>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {services.isLoading && Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-44 rounded-2xl" />)}
            {bookable.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  b.set({ serviceId: s.id, serviceSlug: s.slug, doctorId: undefined, slot: undefined, holdToken: undefined });
                  go(1);
                }}
                className={cn(
                  'group flex flex-col rounded-2xl border bg-white p-6 text-left transition hover:-translate-y-0.5 hover:shadow-lift',
                  b.serviceId === s.id ? 'border-champagne-500 ring-2 ring-champagne-300/50' : 'border-ink-900/[0.07]',
                )}
              >
                <ServiceGlyph icon={glyphFor(s.slug)} className="size-9 text-champagne-600" />
                <span className="mt-5 font-display text-2xl text-ink-900">{s.name}</span>
                <span className="mt-2 line-clamp-2 flex-1 text-sm text-ink-500">{s.shortDescription}</span>
                <span className="mt-5 flex items-center gap-4 text-xs text-ink-400">
                  <span className="flex items-center gap-1">
                    <Clock className="size-3.5" /> {s.durationMinutes} min
                  </span>
                  <span>from {inr(s.basePricePaise)}</span>
                </span>
              </button>
            ))}
          </div>
          <p className="mt-8 text-sm text-ink-500">
            In pain or swelling? <a href={`${websiteUrl}/emergency`} className="font-semibold text-champagne-700 underline underline-offset-4">Get emergency care today</a>.
          </p>
        </section>
      )}

      {b.step === 1 && service && (
        <section aria-labelledby="step-doctor">
          <h2 id="step-doctor" className="text-4xl text-ink-900 sm:text-5xl">Choose your clinician</h2>
          <p className="mt-3 text-ink-500">Or let our scheduling engine find the earliest, best-balanced appointment across the team.</p>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <button
              type="button"
              onClick={() => {
                b.set({ doctorId: undefined, slot: undefined });
                go(2);
              }}
              className="flex flex-col justify-between rounded-2xl bg-ink-900 p-6 text-left text-porcelain-50 transition hover:-translate-y-0.5 hover:shadow-lift"
            >
              <Sparkles className="size-8 text-champagne-300" aria-hidden />
              <span className="mt-10">
                <span className="block font-display text-2xl">Any available specialist</span>
                <span className="mt-2 block text-sm text-porcelain-200/70">Fastest availability, intelligently matched</span>
              </span>
            </button>
            {eligibleDoctors.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => {
                  b.set({ doctorId: d.id, slot: undefined });
                  go(2);
                }}
                className={cn('flex gap-4 rounded-2xl border bg-white p-4 text-left transition hover:-translate-y-0.5 hover:shadow-lift', b.doctorId === d.id ? 'border-champagne-500' : 'border-ink-900/[0.07]')}
              >
                <span className="block h-28 w-22 shrink-0 overflow-hidden rounded-xl">
                  <DoctorPortrait name={`${d.title} ${d.displayName}`} color={d.colorHex ?? '#B8935A'} />
                </span>
                <span className="py-1">
                  <span className="block font-display text-xl text-ink-900">
                    {d.title} {d.displayName}
                  </span>
                  <span className="mt-1 block text-sm text-ink-500">{d.specialization}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {b.step === 2 && service && <SlotStep service={service} doctors={eligibleDoctors} onNext={() => go(3)} />}

      {b.step === 3 && service && b.slot && (
        <DetailsStep
          service={service}
          doctor={eligibleDoctors.find((d) => d.id === b.slot!.doctorId)}
          onBooked={(a) => {
            setConfirmed(a);
            go(4);
          }}
        />
      )}

      {b.step === 4 && confirmed && <Confirmation appointment={confirmed} onDone={() => b.reset()} />}
      {b.step === 4 && !confirmed && (
        <div className="text-center">
          <p className="text-ink-500">Your booking request was submitted.</p>
          <Button className="mt-6" onClick={() => b.reset()}>
            Book another visit
          </Button>
        </div>
      )}
    </div>
  );
}

// ───────────────────────────── Step 3: slots ─────────────────────────────
function SlotStep({ service, doctors, onNext }: { service: ServiceDTO; doctors: DoctorDTO[]; onNext: () => void }) {
  const b = useBooking();
  const [windowStart, setWindowStart] = useState(today());
  const [holding, setHolding] = useState<string>();
  const [error, setError] = useState<string>();
  const date = b.date && b.date >= windowStart && b.date < addDaysISO(windowStart, 14) ? b.date : undefined;

  const q = useApiQuery<AvailabilityDTO>(
    ['availability', service.id, b.doctorId ?? 'any', windowStart, b.preference],
    `/scheduling/availability?serviceId=${service.id}${b.doctorId ? `&doctorId=${b.doctorId}` : ''}&from=${windowStart}&days=14&preference=${b.preference}`,
    { staleTime: 20_000, refetchInterval: 60_000 },
  );

  const days = Array.from({ length: 14 }, (_, i) => addDaysISO(windowStart, i));
  const selectedDate = date ?? days.find((d) => (q.data?.availabilityByDate[d] ?? 0) > 0);
  const daySlots = (q.data?.slots ?? []).filter((s) => s.date === selectedDate);
  const doctorName = (id: string) => {
    const d = doctors.find((x) => x.id === id) ?? q.data?.doctors.find((x) => x.id === id);
    return d ? `${d.title} ${d.displayName}` : '';
  };
  const groups = [
    { label: 'Morning', slots: daySlots.filter((s) => s.localTime < '12:00') },
    { label: 'Afternoon', slots: daySlots.filter((s) => s.localTime >= '12:00' && s.localTime < '16:00') },
    { label: 'Evening', slots: daySlots.filter((s) => s.localTime >= '16:00') },
  ].filter((g) => g.slots.length);

  async function choose(slot: SlotDTO) {
    setError(undefined);
    setHolding(slot.start);
    try {
      const hold = await api.post<{ holdToken: string; expiresAt: string }>('/scheduling/holds', { serviceId: service.id, doctorId: slot.doctorId, start: slot.start });
      b.set({ slot, holdToken: hold.holdToken, holdExpiresAt: hold.expiresAt, date: slot.date });
      onNext();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That time is no longer available.');
      void q.refetch();
    } finally {
      setHolding(undefined);
    }
  }

  return (
    <section aria-labelledby="step-slot">
      <h2 id="step-slot" className="text-4xl text-ink-900 sm:text-5xl">Pick a time</h2>
      <p className="mt-3 text-ink-500">
        {service.name} · {service.durationMinutes} minutes{b.doctorId ? ` · ${doctorName(b.doctorId)}` : ' · any specialist'}
      </p>

      <div className="mt-8 flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Time of day preference">
        {PREFS.map((p) => (
          <button
            key={p.v}
            type="button"
            role="radio"
            aria-checked={b.preference === p.v}
            onClick={() => b.set({ preference: p.v })}
            className={cn('rounded-full border px-4 py-1.5 text-sm transition', b.preference === p.v ? 'border-ink-900 bg-ink-900 text-porcelain-50' : 'border-ink-900/15 text-ink-600 hover:border-ink-900/40')}
          >
            {p.label}
          </button>
        ))}
      </div>

      {q.data && q.data.recommended.length > 0 && (
        <div className="mt-8 rounded-3xl bg-gradient-to-br from-ink-900 to-ink-800 p-6 text-porcelain-50 sm:p-8">
          <p className="flex items-center gap-2 text-sm font-semibold text-champagne-300">
            <Sparkles className="size-4" aria-hidden /> Recommended for you
          </p>
          <p className="mt-1 text-xs text-porcelain-200/60">Ranked by our scheduling engine for your preference, the nearest dates and a calm, punctual clinic day.</p>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {q.data.recommended.slice(0, 6).map((s) => (
              <button
                key={`${s.doctorId}-${s.start}`}
                type="button"
                disabled={!!holding}
                onClick={() => choose(s)}
                className="glass rounded-2xl p-4 text-left transition hover:ring-2 hover:ring-champagne-400/60 disabled:opacity-60"
              >
                <span className="block font-display text-xl">{fmt(s.start, { weekday: 'short', day: 'numeric', month: 'short' })} · {fmt(s.start, { hour: 'numeric', minute: '2-digit' })}</span>
                <span className="mt-1 block text-xs text-porcelain-200/70">{doctorName(s.doctorId)}</span>
                {s.reasons[0] && <span className="mt-2 block text-[0.7rem] text-champagne-200/80">{s.reasons[0]}</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mt-10 flex items-center justify-between">
        <h3 className="font-sans text-sm font-semibold tracking-wider text-ink-500 uppercase">All availability</h3>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={windowStart <= today()} onClick={() => setWindowStart(addDaysISO(windowStart, -14))}>
            Earlier
          </Button>
          <Button variant="outline" size="sm" onClick={() => setWindowStart(addDaysISO(windowStart, 14))}>
            Later
          </Button>
        </div>
      </div>

      <div className="-mx-1 mt-4 flex gap-2 overflow-x-auto px-1 pb-2" role="listbox" aria-label="Dates">
        {days.map((d) => {
          const count = q.data?.availabilityByDate[d] ?? 0;
          const dt = new Date(`${d}T12:00:00+05:30`);
          return (
            <button
              key={d}
              type="button"
              role="option"
              aria-selected={selectedDate === d}
              disabled={!count}
              onClick={() => b.set({ date: d })}
              className={cn(
                'flex w-16 shrink-0 flex-col items-center rounded-2xl border py-3 transition disabled:cursor-not-allowed disabled:opacity-35',
                selectedDate === d ? 'border-ink-900 bg-ink-900 text-porcelain-50' : 'border-ink-900/10 bg-white hover:border-ink-900/40',
              )}
            >
              <span className="text-[0.65rem] font-semibold tracking-wider uppercase opacity-70">{fmt(dt, { weekday: 'short' })}</span>
              <span className="font-display text-2xl">{fmt(dt, { day: 'numeric' })}</span>
              <span className={cn('mt-1 size-1.5 rounded-full', count > 6 ? 'bg-success' : count > 0 ? 'bg-champagne-500' : 'bg-transparent')} aria-hidden />
              <span className="sr-only">{count} slots</span>
            </button>
          );
        })}
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-danger">
          {error}
        </p>
      )}

      <div className="mt-6 min-h-40">
        {q.isLoading && <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">{Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="h-11" />)}</div>}
        {q.isError && <p className="text-danger">{q.error.message}</p>}
        {q.data && groups.map((g) => (
          <div key={g.label} className="mb-6">
            <p className="mb-3 text-sm text-ink-400">{g.label}</p>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-7">
              {g.slots.map((s) => (
                <button
                  key={`${s.doctorId}-${s.start}`}
                  type="button"
                  disabled={!!holding}
                  onClick={() => choose(s)}
                  title={b.doctorId ? undefined : doctorName(s.doctorId)}
                  className={cn(
                    'h-11 rounded-xl border text-sm font-medium transition hover:border-champagne-500 hover:bg-champagne-200/40',
                    holding === s.start ? 'border-champagne-500 bg-champagne-200' : 'border-ink-900/10 bg-white text-ink-800',
                  )}
                >
                  {fmt(s.start, { hour: 'numeric', minute: '2-digit' })}
                </button>
              ))}
            </div>
          </div>
        ))}
        {q.data && q.data.slots.length === 0 && (doctors.length === 0 || q.data.doctors.length === 0) && (
          <div className="rounded-3xl bg-porcelain-100 p-8">
            <p className="font-display text-2xl text-ink-900">Online booking isn’t open for this treatment yet.</p>
            <p className="mt-2 text-ink-500">No dentist is currently taking online appointments for it. Please call or WhatsApp the clinic and we’ll find a time for you.</p>
          </div>
        )}
        {q.data && q.data.slots.length === 0 && doctors.length > 0 && q.data.doctors.length > 0 && (
          <div className="rounded-3xl bg-porcelain-100 p-8">
            <p className="font-display text-2xl text-ink-900">These two weeks are fully booked.</p>
            {q.data.nearestAhead.length > 0 ? (
              <>
                <p className="mt-2 text-ink-500">Here are the nearest available times:</p>
                <div className="mt-5 flex flex-wrap gap-2">
                  {q.data.nearestAhead.map((s) => (
                    <Button key={s.start} variant="outline" onClick={() => choose(s)}>
                      {fmtDateTime(s.start)}
                    </Button>
                  ))}
                </div>
              </>
            ) : (
              <p className="mt-2 text-ink-500">Please call us — we’ll find a time for you.</p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

// ───────────────────────────── Step 4: details ─────────────────────────────
function DetailsStep({ service, doctor, onBooked }: { service: ServiceDTO; doctor?: DoctorDTO; onBooked: (a: AppointmentDTO) => void }) {
  const b = useBooking();
  const user = useAuth((s) => s.user);
  const isPatient = user?.role === 'PATIENT';
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string>();
  const [secondsLeft, setSecondsLeft] = useState<number>();
  const slot = b.slot!;

  useEffect(() => {
    if (!b.holdExpiresAt) return;
    const tick = () => setSecondsLeft(Math.max(0, Math.round((new Date(b.holdExpiresAt!).getTime() - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [b.holdExpiresAt]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const utm = Object.fromEntries([...new URLSearchParams(location.search)].filter(([k]) => k.startsWith('utm_')).map(([k, v]) => [k.slice(4), v]));
    const details = {
      firstName: String(fd.get('firstName') ?? ''),
      lastName: String(fd.get('lastName') ?? ''),
      email: String(fd.get('email') ?? ''),
      phone: String(fd.get('phone') ?? '').replace(/[\s-]/g, ''),
      notes: String(fd.get('notes') ?? ''),
    };
    b.set({ details });
    const parsed = bookingRequestSchema.safeParse({
      serviceId: service.id,
      doctorId: slot.doctorId,
      start: slot.start,
      mode: b.mode,
      holdToken: b.holdToken,
      patient: isPatient ? undefined : { ...details, email: details.email || undefined },
      notes: details.notes || undefined,
      consentToContact: fd.get('consent') === 'on',
      whatsappOptIn: fd.get('whatsapp') === 'on',
      utm: Object.keys(utm).length ? utm : undefined,
    });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path.at(-1)), i.message])));
      return;
    }
    setErrors({});
    setBusy(true);
    setServerError(undefined);
    try {
      onBooked(await api.post<AppointmentDTO>('/appointments', parsed.data));
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'We couldn’t complete the booking. Please try again or call us.');
    } finally {
      setBusy(false);
    }
  }

  const aria = (k: string) => ({ 'aria-invalid': errors[k] ? true : undefined, 'aria-describedby': errors[k] ? `${k}-error` : undefined });
  return (
    <section aria-labelledby="step-details" className="grid gap-10 lg:grid-cols-[1.3fr_1fr]">
      <form onSubmit={submit} noValidate className="order-2 lg:order-1">
        <h2 id="step-details" className="text-4xl text-ink-900 sm:text-5xl">{isPatient ? 'Confirm your request' : 'Your details'}</h2>
        {isPatient ? (
          <p className="mt-3 text-ink-500">
            Booking as {user!.firstName} {user!.lastName} · {user!.patientCode}
          </p>
        ) : (
          <p className="mt-3 text-ink-500">
            Already a patient? <Link href="/?next=/portal/book" className="font-semibold text-champagne-700 underline underline-offset-4">Sign in</Link> to book faster.
          </p>
        )}

        {service.slug === 'consultation' && (
          <fieldset className="mt-8">
            <legend className="mb-3 text-sm font-medium text-ink-700">Consultation type</legend>
            <div className="grid grid-cols-2 gap-3">
              {(
                [
                  ['IN_CLINIC', 'At the clinic', Building2],
                  ['VIRTUAL', 'Virtual (video)', Video],
                ] as const
              ).map(([v, label, Icon]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={b.mode === v}
                  onClick={() => b.set({ mode: v })}
                  className={cn('flex items-center gap-3 rounded-2xl border p-4 text-left text-sm', b.mode === v ? 'border-ink-900 bg-ink-900 text-porcelain-50' : 'border-ink-900/10 bg-white')}
                >
                  <Icon className="size-4" aria-hidden /> {label}
                </button>
              ))}
            </div>
          </fieldset>
        )}

        {!isPatient && (
          <div className="mt-8 grid gap-5 sm:grid-cols-2">
            <Field label="First name" htmlFor="firstName" error={errors.firstName}>
              <Input id="firstName" name="firstName" autoComplete="given-name" defaultValue={b.details.firstName} {...aria('firstName')} />
            </Field>
            <Field label="Last name" htmlFor="lastName" error={errors.lastName}>
              <Input id="lastName" name="lastName" autoComplete="family-name" defaultValue={b.details.lastName} {...aria('lastName')} />
            </Field>
            <Field label="Mobile number" htmlFor="phone" error={errors.phone} hint="With country code — used for WhatsApp & SMS confirmations">
              <Input id="phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="+91 98200 00000" defaultValue={b.details.phone} {...aria('phone')} />
            </Field>
            <Field label="Email" htmlFor="email" error={errors.email} hint="For your confirmation and invoices">
              <Input id="email" name="email" type="email" autoComplete="email" defaultValue={b.details.email} {...aria('email')} />
            </Field>
          </div>
        )}
        <Field label="Anything we should know? (optional)" htmlFor="notes" className="mt-5" hint="Please don’t share detailed medical information here.">
          <Textarea id="notes" name="notes" defaultValue={b.details.notes} maxLength={1000} />
        </Field>
        <div className="mt-6 space-y-3">
          <Checkbox id="whatsapp" name="whatsapp" defaultChecked label="Send my confirmation and reminders on WhatsApp too." />
          <Checkbox id="consent" name="consent" label={<>I agree to be contacted about this booking and accept the <a href={`${websiteUrl}/privacy-policy`} target="_blank" rel="noreferrer" className="underline">privacy policy</a>.</>} />
          {errors.consentToContact && (
            <p role="alert" className="text-xs font-medium text-danger">
              {errors.consentToContact}
            </p>
          )}
        </div>
        {serverError && (
          <p role="alert" className="mt-6 rounded-xl bg-red-50 px-4 py-3 text-sm text-danger">
            {serverError}{' '}
            <button type="button" className="font-semibold underline" onClick={() => b.set({ step: 2, slot: undefined })}>
              Choose another time
            </button>
          </p>
        )}
        <Button type="submit" variant="gold" size="lg" className="mt-8 w-full sm:w-auto" loading={busy}>
          Request appointment
        </Button>
      </form>

      <aside className="order-1 lg:order-2">
        <div className="sticky top-28 rounded-3xl bg-ink-900 p-8 text-porcelain-50">
          <p className="eyebrow text-champagne-400">Your appointment</p>
          <p className="mt-4 font-display text-3xl">{service.name}</p>
          <dl className="mt-6 space-y-3 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-porcelain-200/60">When</dt>
              <dd className="text-right">{fmt(slot.start, { weekday: 'long', day: 'numeric', month: 'long' })}<br />{fmt(slot.start, { hour: 'numeric', minute: '2-digit' })} IST</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-porcelain-200/60">With</dt>
              <dd>{doctor ? `${doctor.title} ${doctor.displayName}` : 'Your specialist'}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-porcelain-200/60">Duration</dt>
              <dd>{service.durationMinutes} minutes</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-porcelain-200/60">From</dt>
              <dd>{inr(service.basePricePaise)}</dd>
            </div>
          </dl>
          {secondsLeft !== undefined && (
            <p className={cn('mt-6 rounded-xl px-4 py-3 text-xs', secondsLeft > 0 ? 'bg-white/5 text-champagne-200' : 'bg-red-500/20 text-red-100')}>
              {secondsLeft > 0
                ? `We’re holding this time for you for ${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}.`
                : 'Your hold has expired — the time may still be free; submit to try.'}
            </p>
          )}
        </div>
      </aside>
    </section>
  );
}

// ───────────────────────────── Step 5: confirmation ─────────────────────────────
function icsFor(a: AppointmentDTO) {
  const stamp = (d: string) => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//aesthetiq foundation//booking//EN',
    'BEGIN:VEVENT',
    `UID:${a.reference}@aesthetiq`,
    `DTSTAMP:${stamp(new Date().toISOString())}`,
    `DTSTART:${stamp(a.startsAt)}`,
    `DTEND:${stamp(a.endsAt)}`,
    `SUMMARY:${a.service.name} — äesthetiq foundation (pending confirmation)`,
    `DESCRIPTION:Reference ${a.reference}. We will confirm by WhatsApp, SMS and email.`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

function Confirmation({ appointment: a, onDone }: { appointment: AppointmentDTO; onDone: () => void }) {
  const user = useAuth((s) => s.user);
  const steps = [
    { Icon: CheckCircle2, t: 'Request received', d: 'Status: pending — our concierge team reviews it now.', done: true },
    { Icon: MessageCircle, t: 'Confirmation', d: 'You’ll receive WhatsApp, SMS and email once confirmed.' },
    { Icon: Bell, t: 'Reminders', d: '48 hours, 24 hours and 2 hours before your visit.' },
  ];
  return (
    <section aria-labelledby="step-done" className="mx-auto max-w-2xl text-center">
      <div className="mx-auto grid size-20 place-items-center rounded-full bg-gradient-to-br from-champagne-300 to-champagne-600 text-ink-950 shadow-glow">
        <Check className="size-9" aria-hidden />
      </div>
      <h2 id="step-done" className="mt-8 text-5xl text-ink-900">Request received</h2>
      <p className="mt-4 text-lg text-ink-500">
        {a.service.name} with {a.doctor.title} {a.doctor.displayName}
        <br />
        <strong className="text-ink-800">{fmtDateTime(a.startsAt)} IST</strong>
      </p>
      <p className="mt-6 inline-flex items-center gap-3 rounded-full bg-porcelain-100 px-5 py-2 text-sm">
        Reference <strong className="font-mono tracking-wider text-ink-900">{a.reference}</strong>
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">PENDING</span>
      </p>
      <ol className="mt-12 grid gap-4 text-left sm:grid-cols-3">
        {steps.map(({ Icon, t, d, done }) => (
          <li key={t} className={cn('rounded-2xl border p-5', done ? 'border-champagne-400 bg-champagne-200/30' : 'border-ink-900/[0.07] bg-white')}>
            <Icon className="size-5 text-champagne-700" aria-hidden />
            <p className="mt-3 font-semibold text-ink-900">{t}</p>
            <p className="mt-1 text-sm text-ink-500">{d}</p>
          </li>
        ))}
      </ol>
      <div className="mt-10 flex flex-wrap justify-center gap-3">
        <Button asChild variant="outline">
          <a href={`data:text/calendar;charset=utf-8,${encodeURIComponent(icsFor(a))}`} download={`aesthetiq-${a.reference}.ics`}>
            <CalendarPlus aria-hidden /> Add to calendar
          </a>
        </Button>
        {user?.role === 'PATIENT' ? (
          <Button asChild variant="ink">
            <Link href="/portal/appointments" onClick={onDone}>View in my portal</Link>
          </Button>
        ) : (
          <Button asChild variant="ink">
            <Link href="/register" onClick={onDone}>Create your patient portal</Link>
          </Button>
        )}
      </div>
    </section>
  );
}
