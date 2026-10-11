'use client';

import { addDaysISO, can, doctorName, localDateISO } from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { PatientPicker } from '@/components/admin/patient-picker';
import { PageTitle } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, EmptyState, Field, Select, Skeleton, Textarea } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import { useAreaBase } from '@/lib/area';
import type { AppointmentDTO, AvailabilityDTO, DoctorDTO, PatientSummary, ServiceDTO, SlotDTO } from '@/lib/api/types';
import { CLINIC_TZ, fmt, fmtDateTime } from '@/lib/utils';
import { useAuth } from '@/stores/auth-store';

/**
 * Front-desk booking for an existing patient. Slots come from the same availability
 * engine as online booking; the server re-checks the slot inside a transaction and the
 * database exclusion constraint rejects any overlap, so a double booking cannot be saved.
 * Staff bookings are confirmed immediately.
 */
function NewAppointment() {
  const base = useAreaBase();
  const params = useSearchParams();
  const role = useAuth((s) => s.user!.role);
  // Doctors book into their own diary only (the API enforces this too).
  const ownDoctorId = useAuth((s) => (s.user?.role === 'DOCTOR' ? s.user.doctorId : undefined));
  const qc = useQueryClient();
  const preselected = params.get('patientId');
  const pre = useApiQuery<PatientSummary>(['patient', preselected], preselected ? `/patients/${preselected}` : null);
  const [picked, setPicked] = useState<PatientSummary>();
  const patient = picked ?? (preselected && pre.data ? pre.data : undefined);
  const [cleared, setCleared] = useState(false);

  const services = useApiQuery<ServiceDTO[]>(['services'], '/services');
  const doctors = useApiQuery<DoctorDTO[]>(['doctors'], '/doctors');
  const [serviceId, setServiceId] = useState('');
  const [doctorId, setDoctorId] = useState(ownDoctorId ?? '');
  const today = localDateISO(new Date(), CLINIC_TZ);
  const [from, setFrom] = useState(today);
  const avail = useApiQuery<AvailabilityDTO>(
    ['availability', serviceId, doctorId, from, 'front-desk'],
    serviceId ? `/scheduling/availability?serviceId=${serviceId}${doctorId ? `&doctorId=${doctorId}` : ''}&from=${from}&days=7` : null,
  );
  const [slot, setSlot] = useState<SlotDTO>();
  const [source, setSource] = useState('RECEPTION');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [booked, setBooked] = useState<AppointmentDTO>();

  if (!can(role, 'appointment:create')) return <EmptyState title="Not permitted" description="Your role can’t create appointments." />;

  const eligibleDoctors = doctors.data?.filter((d) => !serviceId || !d.services || d.services.some((s) => s.service.id === serviceId)) ?? [];
  const byDay = new Map<string, SlotDTO[]>();
  for (const s of avail.data?.slots ?? []) byDay.set(s.date, [...(byDay.get(s.date) ?? []), s]);
  const nameOf = (id: string) => {
    const d = avail.data?.doctors.find((x) => x.id === id) ?? doctors.data?.find((x) => x.id === id);
    return d ? doctorName(d) : '';
  };

  async function book() {
    if (!patient || !slot) return;
    setBusy(true);
    setError(undefined);
    try {
      const a = await api.post<AppointmentDTO>('/appointments/staff', {
        patientId: patient.id,
        serviceId,
        doctorId: slot.doctorId,
        start: slot.start,
        mode: 'IN_CLINIC',
        source,
        notes: notes.trim() || undefined,
      });
      await Promise.all(['appointments', 'analytics', 'availability'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
      setBooked(a);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not book this slot');
      if (err instanceof ApiError && err.status === 409) {
        setSlot(undefined);
        await qc.invalidateQueries({ queryKey: ['availability'] });
      }
    } finally {
      setBusy(false);
    }
  }

  if (booked) {
    return (
      <Card className="mx-auto max-w-lg p-8 text-center">
        <CheckCircle2 className="mx-auto size-10 text-[#006300]" aria-hidden />
        <h2 className="mt-4 text-2xl text-ink-900">Appointment confirmed</h2>
        <p className="mt-2 text-ink-500">
          {booked.service?.name} · {fmtDateTime(booked.startsAt)}
          <br />
          Reference <span className="font-mono">{booked.reference}</span>
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <Button asChild variant="ink">
            <Link href={`${base}/appointments`}>View appointments</Link>
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setBooked(undefined);
              setSlot(undefined);
              setNotes('');
            }}
          >
            Book another
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <>
      <PageTitle
        title="New appointment"
        subtitle="Front-desk booking for a registered patient. Confirmed immediately."
        actions={
          <Button asChild size="sm" variant="ghost">
            <Link href={`${base}/appointments`}>
              <ArrowLeft /> Back
            </Link>
          </Button>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[22rem_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <Field label="Patient" htmlFor="ap-patient" hint="Not registered yet? Register them on the Patients page first.">
              {preselected && pre.isLoading && !cleared ? (
                <Skeleton className="h-10" />
              ) : (
                <PatientPicker
                  id="ap-patient"
                  value={cleared ? picked : patient}
                  onChange={(p) => {
                    setPicked(p);
                    setCleared(!p);
                  }}
                />
              )}
            </Field>
            <Field label="Treatment" htmlFor="ap-service">
              <Select
                id="ap-service"
                value={serviceId}
                onChange={(e) => {
                  setServiceId(e.target.value);
                  setSlot(undefined);
                }}
              >
                <option value="">Choose…</option>
                {services.data?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {s.durationMinutes} min
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Doctor" htmlFor="ap-doctor">
              <Select
                id="ap-doctor"
                value={doctorId}
                disabled={!!ownDoctorId}
                onChange={(e) => {
                  setDoctorId(e.target.value);
                  setSlot(undefined);
                }}
              >
                {!ownDoctorId && <option value="">Any available doctor</option>}
                {eligibleDoctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {doctorName(d)} · {d.specialization}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Booked via" htmlFor="ap-source">
              <Select id="ap-source" value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="RECEPTION">Reception desk</option>
                <option value="PHONE">Phone call</option>
                <option value="WALK_IN">Walk-in</option>
                <option value="WHATSAPP">WhatsApp</option>
              </Select>
            </Field>
            <Field label="Notes (optional)" htmlFor="ap-notes">
              <Textarea id="ap-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
            <CardTitle>Available times</CardTitle>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" disabled={from <= today} onClick={() => setFrom(addDaysISO(from, -7) < today ? today : addDaysISO(from, -7))}>
                Earlier
              </Button>
              <Button size="sm" variant="outline" onClick={() => setFrom(addDaysISO(from, 7))}>
                Later
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {!serviceId && <p className="text-sm text-ink-400">Choose a treatment to see open times.</p>}
            {avail.isLoading && <Skeleton className="h-64" />}
            {avail.error && <p className="text-sm text-danger">{avail.error.message}</p>}
            {doctors.data?.length === 0 && (
              <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                No doctors are set up yet, so there are no times to offer. Add one under{' '}
                <Link href="/admin/staff" className="font-semibold underline">
                  Staff → Invite staff
                </Link>{' '}
                (role Doctor) and choose the treatments they perform.
              </p>
            )}
            {avail.data && byDay.size === 0 && !!doctors.data?.length && (
              <p className="text-sm text-ink-400">{eligibleDoctors.length === 0 ? 'No doctor performs this treatment yet. Assign it to a doctor under Staff.' : 'No open times this week. Try “Later” or another doctor.'}</p>
            )}
            <div className="max-h-[28rem] space-y-4 overflow-y-auto">
              {[...byDay.entries()].map(([day, slots]) => (
                <div key={day}>
                  <p className="mb-2 text-sm font-medium text-ink-700">{fmt(`${day}T12:00:00+05:30`, { weekday: 'long', day: 'numeric', month: 'short' })}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {slots.map((s) => {
                      const active = slot?.start === s.start && slot.doctorId === s.doctorId;
                      return (
                        <button
                          key={`${s.doctorId}-${s.start}`}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setSlot(s)}
                          className={
                            active
                              ? 'rounded-lg border border-ink-900 bg-ink-900 px-2.5 py-1 text-sm text-white'
                              : 'rounded-lg border border-ink-900/10 px-2.5 py-1 text-sm hover:border-champagne-500 hover:bg-champagne-200/40'
                          }
                          title={nameOf(s.doctorId)}
                        >
                          {s.localTime}
                          {!doctorId && <span className="ml-1 text-xs opacity-60">{nameOf(s.doctorId).split(" ").slice(0, 2).join(" ")}</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-ink-900/[0.06] pt-4">
              <p className="text-sm text-ink-500">
                {slot ? (
                  <>
                    {fmtDateTime(slot.start)} with <span className="font-medium text-ink-900">{nameOf(slot.doctorId)}</span>
                  </>
                ) : (
                  'No time selected'
                )}
              </p>
              <Button variant="ink" disabled={!patient || !slot || !serviceId} loading={busy} onClick={() => void book()}>
                Confirm booking
              </Button>
            </div>
            {error && (
              <p role="alert" className="mt-3 text-sm text-danger">
                {error}
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

export default function NewAppointmentPage() {
  return (
    <Suspense>
      <NewAppointment />
    </Suspense>
  );
}
