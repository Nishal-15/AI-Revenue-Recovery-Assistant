'use client';

import {
  addDaysISO,
  can,
  DAY_PERIOD_LABELS,
  DAY_PERIODS,
  localDateISO,
  REVIEW_REMINDER_DEFAULT_TIME,
  REVIEW_REMINDER_PRESETS,
  REVIEW_STATUS_LABELS,
  reviewReminderAt,
  reviewReminderProblem,
  type DayPeriod,
} from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Bell, BellOff, CalendarCheck, CalendarPlus, Check, Pencil, Search, Stethoscope, X } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { PatientPicker } from '@/components/admin/patient-picker';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, Field, Input, Select, Skeleton, Textarea } from '@/components/ui/primitives';
import { Dialog, DialogContent } from '@/components/ui/radix';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { PatientSummary, ReviewDTO } from '@/lib/api/types';
import { CLINIC_TZ, cn, fmtDateTime } from '@/lib/utils';
import { useAreaBase } from '@/lib/area';
import { useAuth } from '@/stores/auth-store';

type View = 'upcoming' | 'overdue' | 'completed' | 'cancelled';
interface DoctorOption {
  id: string;
  name: string;
}

const PURPOSES = ['Post-treatment review', 'Healing check', 'Suture removal', 'Implant review', 'Orthodontic adjustment', 'Root canal follow-up', 'Routine check-up'];
const QUICK_DATES = [
  { label: '1 week', days: 7 },
  { label: '2 weeks', days: 14 },
  { label: '1 month', days: 30 },
  { label: '3 months', days: 91 },
  { label: '6 months', days: 182 },
];

const today = () => localDateISO(new Date(), CLINIC_TZ);
/** "Today" / "Tomorrow" / "Thu, 3 Dec" for a clinic-local YYYY-MM-DD. */
export function dayLabel(dateISO: string, long = false) {
  const t = today();
  if (dateISO === t) return 'Today';
  if (dateISO === addDaysISO(t, 1)) return 'Tomorrow';
  if (dateISO === addDaysISO(t, -1)) return 'Yesterday';
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: long ? 'long' : 'short', day: 'numeric', month: long ? 'long' : 'short', year: dateISO.slice(0, 4) !== t.slice(0, 4) ? 'numeric' : undefined }).format(new Date(`${dateISO}T00:00:00Z`));
}
const dayNum = (iso: string) => Number(iso.slice(8, 10));
const monthShort = (iso: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', month: 'short' }).format(new Date(`${iso}T00:00:00Z`));
const statusTone = { SCHEDULED: 'info', COMPLETED: 'success', CANCELLED: 'neutral' } as const;

/**
 * Follow-up reviews, shared by the Super Admin, Doctor and Nurse portals and the patient record.
 * - Board mode (no `patient`): upcoming / overdue / completed / cancelled, with doctor filter and search.
 * - Patient mode: every review of one patient.
 * Nurses see identification-level patient details only and get no links into clinical records.
 */
export function ReviewsBoard({ patient }: { patient?: PatientSummary }) {
  const user = useAuth((s) => s.user!);
  const isDoctor = user.role === 'DOCTOR';
  const isNurse = user.role === 'NURSE';
  const canManage = can(user.role, 'review:manage');
  const areaBase = useAreaBase();
  const recordBase = isNurse ? null : isDoctor ? '/doctor' : can(user.role, 'patient:read') ? areaBase : null;

  const [view, setView] = useState<View>('upcoming');
  const [doctorFilter, setDoctorFilter] = useState('');
  const [term, setTerm] = useState('');
  const [editing, setEditing] = useState<ReviewDTO | 'new'>();
  const [cancelling, setCancelling] = useState<ReviewDTO>();

  const doctors = useApiQuery<DoctorOption[]>(['reviews', 'doctors'], '/reviews/doctors', { staleTime: 5 * 60_000 });
  const scheduled = useApiQuery<ReviewDTO[]>(['reviews', 'list', 'SCHEDULED', patient?.id ?? ''], patient ? `/reviews?patientId=${patient.id}` : '/reviews?status=SCHEDULED', { refetchInterval: 60_000 });
  const closedPath = view === 'completed' || view === 'cancelled' ? `/reviews?status=${view.toUpperCase()}&from=${addDaysISO(today(), -365)}` : null;
  const closed = useApiQuery<ReviewDTO[]>(['reviews', 'list', view], patient ? null : closedPath);

  const t = today();
  const all = scheduled.data ?? [];
  const live = patient ? all.filter((r) => r.status === 'SCHEDULED') : all;
  const counts = {
    today: live.filter((r) => r.reviewDate === t).length,
    week: live.filter((r) => r.reviewDate >= t && r.reviewDate <= addDaysISO(t, 6)).length,
    overdue: live.filter((r) => r.reviewDate < t).length,
    unassigned: live.filter((r) => !r.doctor).length,
  };

  const rows = useMemo(() => {
    let list: ReviewDTO[];
    if (patient) list = [...all].sort((a, b) => (a.status === 'SCHEDULED' ? 0 : 1) - (b.status === 'SCHEDULED' ? 0 : 1) || a.reviewDate.localeCompare(b.reviewDate));
    else if (view === 'upcoming') list = live.filter((r) => r.reviewDate >= t);
    else if (view === 'overdue') list = live.filter((r) => r.reviewDate < t);
    else list = [...(closed.data ?? [])].reverse();
    if (doctorFilter === 'none') list = list.filter((r) => !r.doctor);
    else if (doctorFilter) list = list.filter((r) => r.doctor?.id === doctorFilter);
    const q = term.trim().toLowerCase();
    if (q) list = list.filter((r) => `${r.patient.firstName} ${r.patient.lastName} ${r.patient.patientCode} ${r.purpose ?? ''}`.toLowerCase().includes(q));
    return list;
  }, [patient, all, live, view, closed.data, doctorFilter, term, t]);

  const loading = scheduled.isLoading || (!!closedPath && !patient && closed.isLoading);
  const error = scheduled.error ?? (patient ? null : closed.error);

  // Group the board by day so the list reads like a diary.
  const groups = useMemo(() => {
    if (patient) return [{ key: 'all', label: '', items: rows }];
    const m = new Map<string, ReviewDTO[]>();
    for (const r of rows) m.set(r.reviewDate, [...(m.get(r.reviewDate) ?? []), r]);
    return [...m.entries()].map(([d, items]) => ({ key: d, label: dayLabel(d, true), items }));
  }, [rows, patient]);

  return (
    <div>
      {!patient && (
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Today" value={counts.today} onClick={() => setView('upcoming')} />
          <Stat label="Next 7 days" value={counts.week} onClick={() => setView('upcoming')} />
          <Stat label="Overdue" value={counts.overdue} tone={counts.overdue ? 'warning' : undefined} onClick={() => setView('overdue')} />
          <Stat label="No doctor assigned" value={counts.unassigned} tone={counts.unassigned ? 'warning' : undefined} onClick={() => { setView('upcoming'); setDoctorFilter('none'); }} />
        </div>
      )}

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        {!patient && (
          <div role="tablist" aria-label="Reviews" className="flex flex-wrap gap-1.5">
            {(['upcoming', 'overdue', 'completed', 'cancelled'] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                onClick={() => setView(v)}
                className={cn('rounded-full border px-3.5 py-1.5 text-sm capitalize transition', view === v ? 'border-ink-900 bg-ink-900 text-white' : 'border-ink-900/15 bg-white text-ink-600 hover:bg-porcelain-50')}
              >
                {v}
                {v === 'overdue' && counts.overdue > 0 && <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 text-xs text-amber-800">{counts.overdue}</span>}
              </button>
            ))}
          </div>
        )}
        <div className={cn('flex flex-wrap items-center gap-2', patient && 'ml-auto')}>
          {!patient && (
            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-400" aria-hidden />
              <Input aria-label="Search reviews" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Patient name or ID" className="h-10 pl-9" />
            </div>
          )}
          {!patient && !isDoctor && (
            <Select aria-label="Doctor" value={doctorFilter} onChange={(e) => setDoctorFilter(e.target.value)} className="h-10 w-full sm:w-52">
              <option value="">All doctors</option>
              <option value="none">No doctor assigned</option>
              {doctors.data?.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          )}
          {canManage && (
            <Button variant="gold" size="sm" onClick={() => setEditing('new')}>
              <CalendarPlus /> Schedule review
            </Button>
          )}
        </div>
      </div>

      {loading && <Skeleton className="h-40 rounded-2xl" />}
      {error && <p className="text-sm text-danger">{error.message}</p>}
      {!loading && !error && rows.length === 0 && (
        <Card className="p-2">
          <EmptyState
            icon={<CalendarCheck className="size-7" />}
            title={patient ? 'No reviews yet' : view === 'overdue' ? 'Nothing overdue' : `No ${view} reviews`}
            description={patient ? 'Schedule a follow-up review and the patient will see it in their portal once a doctor is assigned.' : view === 'upcoming' ? 'Scheduled follow-up reviews appear here, grouped by day.' : undefined}
          />
        </Card>
      )}

      {!loading && rows.length > 0 && (
        <div className="space-y-6">
          {groups.map((g) => (
            <section key={g.key} aria-label={g.label || 'Reviews'}>
              {g.label && (
                <h3 className={cn('mb-2 text-xs font-semibold tracking-[0.14em] uppercase', g.key < t && view !== 'completed' && view !== 'cancelled' ? 'text-amber-700' : 'text-ink-400')}>
                  {g.label} <span className="font-normal text-ink-300">· {g.items.length}</span>
                </h3>
              )}
              <Card className="divide-y divide-ink-900/[0.05]">
                {g.items.map((r) => (
                  <ReviewRow key={r.id} r={r} recordBase={recordBase} showPatient={!patient} canManage={canManage && (!isDoctor || !r.doctor || r.doctor.id === user.doctorId)} onEdit={() => setEditing(r)} onCancel={() => setCancelling(r)} />
                ))}
              </Card>
            </section>
          ))}
        </div>
      )}

      {editing && <ReviewDialog review={editing === 'new' ? undefined : editing} patient={patient} doctors={doctors.data ?? []} onClose={() => setEditing(undefined)} />}
      {cancelling && <CancelDialog review={cancelling} onClose={() => setCancelling(undefined)} />}
    </div>
  );
}

function Stat({ label, value, tone, onClick }: { label: string; value: number; tone?: 'warning'; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cn('rounded-2xl bg-white p-4 text-left shadow-soft transition hover:shadow-lift', tone === 'warning' && 'ring-1 ring-amber-500/30')}>
      <p className="text-xs tracking-wide text-ink-400 uppercase">{label}</p>
      <p className={cn('mt-1 font-display text-3xl', tone === 'warning' ? 'text-amber-700' : 'text-ink-900')}>{value}</p>
    </button>
  );
}

function ReviewRow({ r, recordBase, showPatient, canManage, onEdit, onCancel }: { r: ReviewDTO; recordBase: string | null; showPatient: boolean; canManage: boolean; onEdit: () => void; onCancel: () => void }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const overdue = r.status === 'SCHEDULED' && r.reviewDate < today();
  const name = `${r.patient.firstName} ${r.patient.lastName}`;

  async function complete() {
    setBusy(true);
    setError(undefined);
    try {
      await api.post(`/reviews/${r.id}/complete`, {});
      await qc.invalidateQueries({ queryKey: ['reviews'] });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
      <div className={cn('flex size-14 shrink-0 flex-col items-center justify-center rounded-xl', overdue ? 'bg-amber-50 text-amber-800' : r.status === 'SCHEDULED' ? 'bg-ink-900 text-champagne-300' : 'bg-porcelain-100 text-ink-500')}>
        <span className="font-display text-2xl leading-none">{dayNum(r.reviewDate)}</span>
        <span className="text-[0.65rem] tracking-widest uppercase">{monthShort(r.reviewDate)}</span>
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {showPatient &&
            (recordBase ? (
              <Link href={`${recordBase}/patients/${r.patient.id}`} className="font-medium text-ink-900 hover:underline">
                {name}
              </Link>
            ) : (
              <span className="font-medium text-ink-900">{name}</span>
            ))}
          {showPatient && <span className="font-mono text-xs text-ink-400">{r.patient.patientCode}</span>}
          {!showPatient && <span className="font-medium text-ink-900">{dayLabel(r.reviewDate, true)}</span>}
          {r.status !== 'SCHEDULED' ? <Badge tone={statusTone[r.status]}>{REVIEW_STATUS_LABELS[r.status]}</Badge> : overdue ? <Badge tone="warning">Overdue</Badge> : null}
        </p>
        <p className="text-sm text-ink-600">
          {r.purpose ?? 'Follow-up review'}
          {r.period && <span className="text-ink-400"> · {DAY_PERIOD_LABELS[r.period].label}</span>}
        </p>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-500">
          {r.doctor ? (
            <span className="inline-flex items-center gap-1">
              <Stethoscope className="size-3.5 text-champagne-600" aria-hidden /> {r.doctor.name}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-amber-700">
              <AlertTriangle className="size-3.5" aria-hidden /> No doctor yet — hidden from the patient
            </span>
          )}
          {r.status === 'SCHEDULED' && <ReminderNote r={r} />}
          {r.status === 'CANCELLED' && r.cancelReason && <span>Reason: {r.cancelReason}</span>}
        </p>
        {error && <p className="text-xs text-danger">{error}</p>}
      </div>
      {canManage && r.status === 'SCHEDULED' && (
        <div className="flex shrink-0 gap-1.5">
          <Button size="sm" variant="outline" onClick={onEdit}>
            <Pencil /> Edit
          </Button>
          <Button size="sm" variant="soft" loading={busy} onClick={() => void complete()} title="Mark the review as done">
            <Check /> Done
          </Button>
          <Button size="sm" variant="ghost" onClick={onCancel} aria-label={`Cancel the review for ${name}`} title="Cancel review">
            <X />
          </Button>
        </div>
      )}
    </div>
  );
}

function ReminderNote({ r }: { r: ReviewDTO }) {
  if (r.reminderSentAt) {
    return (
      <span className="inline-flex items-center gap-1 text-emerald-700">
        <Bell className="size-3.5" aria-hidden /> Reminder sent {fmtDateTime(r.reminderSentAt)}
      </span>
    );
  }
  if (r.remindAt) {
    return (
      <span className="inline-flex items-center gap-1">
        <Bell className="size-3.5 text-champagne-600" aria-hidden /> Reminder {fmtDateTime(r.remindAt)}
        {r.reminderSetByRole && r.reminderSetByRole !== 'PATIENT' && <span className="text-ink-400">(set by clinic)</span>}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-ink-400">
      <BellOff className="size-3.5" aria-hidden /> No reminder set
    </span>
  );
}

/** Schedule a new review, or change date / doctor / part of day / label of an existing one. */
function ReviewDialog({ review, patient: fixedPatient, doctors, onClose }: { review?: ReviewDTO; patient?: PatientSummary; doctors: DoctorOption[]; onClose: () => void }) {
  const qc = useQueryClient();
  const user = useAuth((s) => s.user!);
  const isDoctor = user.role === 'DOCTOR';
  const t = today();
  const [patient, setPatient] = useState<PatientSummary | undefined>(fixedPatient);
  const [doctorId, setDoctorId] = useState(review ? (review.doctor?.id ?? '') : isDoctor ? (user.doctorId ?? '') : '');
  const [date, setDate] = useState(review?.reviewDate ?? addDaysISO(t, 7));
  const [period, setPeriod] = useState<DayPeriod | ''>(review?.period ?? '');
  const [purpose, setPurpose] = useState(review?.purpose ?? '');
  const [reminder, setReminder] = useState<string>('DAY');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const preset = REVIEW_REMINDER_PRESETS.find((p) => p.key === reminder);
  const remindAt = preset ? reviewReminderAt(date, preset.daysBefore, REVIEW_REMINDER_DEFAULT_TIME, CLINIC_TZ) : null;
  const reminderProblem = remindAt ? reviewReminderProblem(remindAt, date, new Date(), CLINIC_TZ) : null;
  const ownOrUnassigned = doctors.filter((d) => !isDoctor || d.id === user.doctorId);

  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      const body = { reviewDate: date, period: period || (review ? null : undefined), purpose: purpose.trim() || (review ? null : undefined) };
      if (review) {
        const changes: Record<string, unknown> = {};
        if (date !== review.reviewDate) changes.reviewDate = date;
        if ((period || null) !== review.period) changes.period = period || null;
        if ((purpose.trim() || null) !== review.purpose) changes.purpose = purpose.trim() || null;
        if ((doctorId || null) !== (review.doctor?.id ?? null)) changes.doctorId = doctorId || null;
        if (Object.keys(changes).length) await api.patch(`/reviews/${review.id}`, changes);
      } else {
        const created = await api.post<ReviewDTO>('/reviews', { ...body, patientId: patient!.id, doctorId: doctorId || undefined });
        if (doctorId && remindAt && !reminderProblem) await api.put(`/reviews/${created.id}/reminder`, { remindAt: remindAt.toISOString() });
      }
      await qc.invalidateQueries({ queryKey: ['reviews'] });
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the review');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-xl"
        title={review ? 'Edit review' : 'Schedule a review'}
        description={review ? `${review.patient.firstName} ${review.patient.lastName} · ${review.patient.patientCode}` : 'The patient sees the review in their portal once a doctor is assigned, and can set their own reminder.'}
      >
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {!review && (
            <Field label="Patient" htmlFor="rv-patient">
              {fixedPatient ? (
                <p className="rounded-xl border border-ink-900/10 bg-porcelain-50 px-3 py-2 text-sm">
                  <span className="font-medium text-ink-900">
                    {fixedPatient.firstName} {fixedPatient.lastName}
                  </span>{' '}
                  <span className="font-mono text-xs text-ink-400">{fixedPatient.patientCode}</span>
                </p>
              ) : (
                <PatientPicker id="rv-patient" value={patient} onChange={setPatient} identify={user.role === 'NURSE' || !can(user.role, 'patient:search')} />
              )}
            </Field>
          )}

          <Field label="Doctor" htmlFor="rv-doctor" hint={doctorId ? undefined : 'Without a doctor the review stays hidden from the patient.'}>
            <Select id="rv-doctor" value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
              {(!isDoctor || review?.doctor === null) && <option value="">Not assigned yet</option>}
              {isDoctor && review?.doctor && <option value="">Unassign (leave for another doctor)</option>}
              {ownOrUnassigned.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                  {d.id === user.doctorId ? ' (you)' : ''}
                </option>
              ))}
            </Select>
          </Field>

          <div>
            <Field label="Review date" htmlFor="rv-date">
              <Input id="rv-date" type="date" required min={t} max={addDaysISO(t, 730)} value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Quick dates">
              {QUICK_DATES.map((q) => {
                const d = addDaysISO(t, q.days);
                return (
                  <button key={q.label} type="button" onClick={() => setDate(d)} className={cn('rounded-full border px-3 py-1 text-xs', date === d ? 'border-champagne-500 bg-champagne-200/50 text-ink-900' : 'border-ink-900/12 text-ink-600 hover:bg-porcelain-50')}>
                    in {q.label}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-xs text-ink-400">{dayLabel(date, true)}</p>
          </div>

          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-ink-700">Part of the day</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(['', ...DAY_PERIODS] as const).map((p) => (
                <button
                  key={p || 'any'}
                  type="button"
                  aria-pressed={period === p}
                  onClick={() => setPeriod(p)}
                  className={cn('rounded-xl border px-3 py-2 text-left text-sm transition', period === p ? 'border-champagne-500 bg-champagne-200/40 text-ink-900' : 'border-ink-900/12 text-ink-600 hover:bg-porcelain-50')}
                >
                  {p ? DAY_PERIOD_LABELS[p].label : 'Any time'}
                  <span className="block text-[0.7rem] text-ink-400">{p ? DAY_PERIOD_LABELS[p].hint : 'clinic will confirm'}</span>
                </button>
              ))}
            </div>
          </fieldset>

          <Field label="What the review is for" htmlFor="rv-purpose" hint="Shown to the patient — keep it short and non-clinical.">
            <Input id="rv-purpose" list="rv-purposes" maxLength={120} value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="e.g. Post-treatment review" />
            <datalist id="rv-purposes">
              {PURPOSES.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          </Field>

          {!review && doctorId && (
            <Field label="Remind the patient" htmlFor="rv-remind" hint={reminderProblem ? 'That reminder time has already passed — choose another or none.' : remindAt ? `At ${fmtDateTime(remindAt)}. The patient can change it in their portal.` : 'The patient can still set their own reminder.'}>
              <Select id="rv-remind" value={reminder} onChange={(e) => setReminder(e.target.value)}>
                <option value="">No reminder — the patient chooses</option>
                {REVIEW_REMINDER_PRESETS.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label} (9 am)
                  </option>
                ))}
              </Select>
            </Field>
          )}

          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={onClose}>
              Close
            </Button>
            <Button type="submit" variant="gold" loading={busy} disabled={!review && !patient}>
              <CalendarCheck /> {review ? 'Save changes' : 'Schedule review'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({ review, onClose }: { review: ReviewDTO; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Cancel this review"
        description={`${review.patient.firstName} ${review.patient.lastName} · ${dayLabel(review.reviewDate, true)}.${review.doctor ? ' The patient is told politely that it is no longer needed.' : ''}`}
      >
        <label htmlFor="rv-cancel" className="text-sm font-medium text-ink-700">
          Reason (optional, for the clinic only)
        </label>
        <Textarea id="rv-cancel" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="e.g. Healed well — no review needed" />
        {error && <p className="mt-2 text-sm text-danger">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Keep review
          </Button>
          <Button
            variant="danger"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api.post(`/reviews/${review.id}/cancel`, reason.trim() ? { reason: reason.trim() } : {});
                await qc.invalidateQueries({ queryKey: ['reviews'] });
                onClose();
              } catch (err) {
                setError(err instanceof ApiError ? err.message : 'Could not cancel');
              } finally {
                setBusy(false);
              }
            }}
          >
            Cancel review
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

