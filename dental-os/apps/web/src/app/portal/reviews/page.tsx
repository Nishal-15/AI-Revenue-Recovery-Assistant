'use client';

import {
  DAY_PERIOD_LABELS,
  localDateISO,
  localToUtc,
  hhmmToMinutes,
  REVIEW_REMINDER_DEFAULT_TIME,
  REVIEW_REMINDER_PRESETS,
  reviewReminderAt,
  reviewReminderProblem,
} from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, BellRing, CalendarCheck, CheckCircle2, Phone, Stethoscope } from 'lucide-react';
import { useState } from 'react';
import { dayLabel } from '@/components/admin/reviews-board';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, Input, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import type { MyReviewDTO } from '@/lib/api/types';
import { site } from '@/lib/site-config';
import { CLINIC_TZ, cn, fmtDateTime } from '@/lib/utils';

const today = () => localDateISO(new Date(), CLINIC_TZ);

/** The patient's follow-up reviews (only those with a doctor assigned) and their own reminders. */
export default function MyReviews() {
  const q = useApiQuery<MyReviewDTO[]>(['me', 'reviews'], '/me/reviews');
  const t = today();
  const upcoming = (q.data ?? []).filter((r) => r.status === 'SCHEDULED' && r.reviewDate >= t);
  const past = (q.data ?? []).filter((r) => !upcoming.includes(r)).reverse();

  return (
    <>
      <div className="mb-8">
        <p className="eyebrow text-champagne-700">Follow-up care</p>
        <h1 className="mt-2 text-4xl text-ink-900">Your reviews</h1>
        <p className="mt-2 max-w-2xl text-ink-500">Review dates set by your doctor. Choose when you’d like to be reminded — we’ll notify you here and on your usual messages.</p>
      </div>

      {q.isLoading && <Skeleton className="h-56 rounded-2xl" />}
      {q.error && <p className="text-sm text-danger">{q.error.message}</p>}

      {q.data && (
        <div className="space-y-10">
          <section aria-labelledby="rv-upcoming">
            <h2 id="rv-upcoming" className="mb-3 font-sans text-sm font-semibold tracking-wider text-ink-500 uppercase">
              Upcoming
            </h2>
            {upcoming.length ? (
              <div className="grid gap-5 lg:grid-cols-2">
                {upcoming.map((r) => (
                  <ReviewCard key={r.id} r={r} />
                ))}
              </div>
            ) : (
              <Card className="p-2">
                <EmptyState icon={<CalendarCheck className="size-7" />} title="No reviews scheduled" description="When your doctor sets a review date, it will appear here and you can choose a reminder." />
              </Card>
            )}
          </section>

          {past.length > 0 && (
            <section aria-labelledby="rv-past">
              <h2 id="rv-past" className="mb-3 font-sans text-sm font-semibold tracking-wider text-ink-500 uppercase">
                Earlier
              </h2>
              <Card className="divide-y divide-ink-900/[0.05]">
                {past.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center gap-3 p-5">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-ink-900">{dayLabel(r.reviewDate, true)}</p>
                      <p className="text-sm text-ink-500">
                        {r.purpose ?? 'Follow-up review'} · {r.doctor}
                      </p>
                    </div>
                    {r.status === 'COMPLETED' ? (
                      <Badge tone="success">
                        <CheckCircle2 className="size-3" /> Completed
                      </Badge>
                    ) : (
                      <Badge tone="neutral">Date passed</Badge>
                    )}
                  </div>
                ))}
              </Card>
            </section>
          )}

          <a href={site.phoneHref} className="flex max-w-md items-center gap-4 rounded-2xl bg-white p-5 shadow-soft">
            <Phone className="size-5 text-champagne-600" />
            <span className="flex-1 text-sm text-ink-800">
              Need to change a review date? Call us
              <span className="block text-xs text-ink-400">{site.phone}</span>
            </span>
          </a>
        </div>
      )}
    </>
  );
}

function ReviewCard({ r }: { r: MyReviewDTO }) {
  const [editing, setEditing] = useState(!r.remindAt && !r.reminderSentAt);
  return (
    <Card className="overflow-hidden">
      <div className="relative bg-ink-900 p-6 text-porcelain-50 grain">
        <p className="eyebrow text-champagne-400">{r.purpose ?? 'Follow-up review'}</p>
        <p className="mt-2 font-display text-3xl">{dayLabel(r.reviewDate, true)}</p>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 text-sm text-porcelain-200/75">
          <span className="inline-flex items-center gap-1.5">
            <Stethoscope className="size-4" aria-hidden /> {r.doctor}
          </span>
          {r.period && (
            <span>
              {DAY_PERIOD_LABELS[r.period].label} · {DAY_PERIOD_LABELS[r.period].hint}
            </span>
          )}
        </p>
        <Badge tone="dark" className="mt-4">
          Confirmed by your doctor
        </Badge>
      </div>
      <div className="p-6">
        {editing ? (
          <ReminderPicker r={r} onDone={() => setEditing(false)} />
        ) : (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            {r.reminderSentAt ? (
              <p className="flex min-w-0 flex-1 items-start gap-2 text-sm text-emerald-700">
                <BellRing className="mt-0.5 size-4 shrink-0" />
                <span>Reminder sent {fmtDateTime(r.reminderSentAt)}</span>
              </p>
            ) : r.remindAt ? (
              <p className="flex min-w-0 flex-1 items-start gap-2 text-sm text-ink-700">
                <Bell className="mt-0.5 size-4 shrink-0 text-champagne-600" />
                <span>
                  We’ll remind you on <span className="font-medium whitespace-nowrap text-ink-900">{fmtDateTime(r.remindAt)}</span>
                </span>
              </p>
            ) : (
              <p className="flex min-w-0 flex-1 items-start gap-2 text-sm text-ink-500">
                <BellOff className="mt-0.5 size-4 shrink-0" />
                <span>No reminder set</span>
              </p>
            )}
            <Button size="sm" variant="outline" className="self-start sm:self-auto" onClick={() => setEditing(true)}>
              {r.remindAt || r.reminderSentAt ? 'Change reminder' : 'Set a reminder'}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

/** Quick choices ("1 day before") or a date of their own, at a time they choose. */
function ReminderPicker({ r, onDone }: { r: MyReviewDTO; onDone: () => void }) {
  const qc = useQueryClient();
  const now = new Date();
  const t = today();
  const [choice, setChoice] = useState<string>(() => REVIEW_REMINDER_PRESETS.find((p) => !reviewReminderProblem(reviewReminderAt(r.reviewDate, p.daysBefore, REVIEW_REMINDER_DEFAULT_TIME, CLINIC_TZ), r.reviewDate, now, CLINIC_TZ))?.key ?? 'CUSTOM');
  const [customDate, setCustomDate] = useState(t);
  const [time, setTime] = useState(REVIEW_REMINDER_DEFAULT_TIME);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const preset = REVIEW_REMINDER_PRESETS.find((p) => p.key === choice);
  const at = preset ? reviewReminderAt(r.reviewDate, preset.daysBefore, time || REVIEW_REMINDER_DEFAULT_TIME, CLINIC_TZ) : localToUtc(customDate, hhmmToMinutes(time || REVIEW_REMINDER_DEFAULT_TIME), CLINIC_TZ);
  const problem = reviewReminderProblem(at, r.reviewDate, now, CLINIC_TZ);

  async function submit(remindAt: string | null) {
    setBusy(true);
    setError(undefined);
    try {
      await api.put(`/me/reviews/${r.id}/reminder`, { remindAt });
      await qc.invalidateQueries({ queryKey: ['me'] });
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save your reminder');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!problem) void submit(at.toISOString());
      }}
      className="space-y-4"
    >
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-ink-800">When should we remind you?</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {REVIEW_REMINDER_PRESETS.map((p) => {
            const past = !!reviewReminderProblem(reviewReminderAt(r.reviewDate, p.daysBefore, '23:59', CLINIC_TZ), r.reviewDate, now, CLINIC_TZ);
            return (
              <button
                key={p.key}
                type="button"
                disabled={past}
                aria-pressed={choice === p.key}
                onClick={() => setChoice(p.key)}
                className={cn('rounded-xl border px-3 py-2.5 text-left text-sm transition disabled:cursor-not-allowed disabled:opacity-40', choice === p.key ? 'border-champagne-500 bg-champagne-200/40 text-ink-900' : 'border-ink-900/12 text-ink-600 hover:bg-porcelain-50')}
              >
                {p.label}
              </button>
            );
          })}
          <button
            type="button"
            aria-pressed={choice === 'CUSTOM'}
            onClick={() => setChoice('CUSTOM')}
            className={cn('rounded-xl border px-3 py-2.5 text-left text-sm transition', choice === 'CUSTOM' ? 'border-champagne-500 bg-champagne-200/40 text-ink-900' : 'border-ink-900/12 text-ink-600 hover:bg-porcelain-50')}
          >
            Pick a date
          </button>
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-3">
        {choice === 'CUSTOM' && (
          <label className="flex flex-col gap-1 text-sm text-ink-700">
            Date
            <Input type="date" min={t} max={r.reviewDate} value={customDate} onChange={(e) => setCustomDate(e.target.value)} className="h-10 w-44" />
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm text-ink-700">
          Time
          <Input type="time" step={900} value={time} onChange={(e) => setTime(e.target.value)} className="h-10 w-36" />
        </label>
      </div>
      <p className={cn('text-sm', problem ? 'text-danger' : 'text-ink-500')} role={problem ? 'alert' : undefined}>
        {problem ?? <>We’ll remind you on <span className="font-medium text-ink-900">{fmtDateTime(at)}</span>.</>}
      </p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="gold" size="sm" loading={busy} disabled={!!problem}>
          <Bell /> Save reminder
        </Button>
        {(r.remindAt || r.reminderSentAt) && (
          <>
            <Button type="button" variant="ghost" size="sm" onClick={onDone}>
              Keep current
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void submit(null)}>
              <BellOff /> Remove reminder
            </Button>
          </>
        )}
      </div>
    </form>
  );
}

