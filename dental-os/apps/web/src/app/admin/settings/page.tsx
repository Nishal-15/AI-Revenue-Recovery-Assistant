'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { PageTitle } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Card, Checkbox, Field, Input, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';

interface ClinicConfig {
  reminders: { hoursBefore: number; lateMinLeadHours: number; patient: boolean; doctor: boolean };
  doctorDailySchedule: { enabled: boolean; time: string; sendWhenEmpty: boolean };
  booking: { sameDayCutoff: string | null };
}

/** Super Admin: reminder, daily-summary and booking rules (stored in the database, audited). */
export default function ClinicSettings() {
  const qc = useQueryClient();
  const q = useApiQuery<ClinicConfig>(['settings'], '/settings');
  const [cfg, setCfg] = useState<ClinicConfig>();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  useEffect(() => {
    if (q.data) setCfg(q.data);
  }, [q.data]);

  if (q.isLoading || !cfg) return <Skeleton className="h-96" />;
  const set = <K extends keyof ClinicConfig>(k: K, v: Partial<ClinicConfig[K]>) => setCfg((c) => (c ? { ...c, [k]: { ...c[k], ...v } } : c));

  return (
    <>
      <PageTitle title="Clinic settings" subtitle="How reminders, the doctor's daily summary and same-day requests work. Changes apply within a minute and are recorded in the audit log." />
      <div className="grid max-w-3xl gap-6">
        <Card className="p-6">
          <h2 className="text-lg text-ink-900">Appointment reminders</h2>
          <p className="mt-1 text-sm text-ink-500">Sent before each confirmed appointment, timed from the exact confirmed start (clinic time). Cancelled or moved appointments never get an outdated reminder.</p>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <Field label="Hours before the appointment" htmlFor="s-hours">
              <Input id="s-hours" type="number" min={1} max={72} value={cfg.reminders.hoursBefore} onChange={(e) => set('reminders', { hoursBefore: Number(e.target.value) })} />
            </Field>
            <Field label="Late confirmations: still remind if at least (hours) remain" htmlFor="s-late" hint="If an appointment is confirmed after the reminder time, a reminder goes out right away only when this much time is left. Otherwise none (the confirmation was just sent).">
              <Input id="s-late" type="number" min={0} max={24} step={0.5} value={cfg.reminders.lateMinLeadHours} onChange={(e) => set('reminders', { lateMinLeadHours: Number(e.target.value) })} />
            </Field>
            <Checkbox id="s-rp" label="Remind the patient" checked={cfg.reminders.patient} onChange={(e) => set('reminders', { patient: e.currentTarget.checked })} />
            <Checkbox id="s-rd" label="Remind the doctor" checked={cfg.reminders.doctor} onChange={(e) => set('reminders', { doctor: e.currentTarget.checked })} />
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="text-lg text-ink-900">Doctor’s daily schedule</h2>
          <p className="mt-1 text-sm text-ink-500">Each doctor receives a summary of the day’s patients (in the app, and by WhatsApp/email when configured). One per doctor per day.</p>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <Field label="Send at (clinic time)" htmlFor="s-time" hint="doctor_daily_schedule_notification_time">
              <Input id="s-time" type="time" value={cfg.doctorDailySchedule.time} onChange={(e) => set('doctorDailySchedule', { time: e.target.value })} />
            </Field>
            <div className="space-y-3 pt-6">
              <Checkbox id="s-den" label="Send the daily summary" checked={cfg.doctorDailySchedule.enabled} onChange={(e) => set('doctorDailySchedule', { enabled: e.currentTarget.checked })} />
              <Checkbox id="s-dem" label="Also send “No appointments today”" checked={cfg.doctorDailySchedule.sendWhenEmpty} onChange={(e) => set('doctorDailySchedule', { sendWhenEmpty: e.currentTarget.checked })} />
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="text-lg text-ink-900">Same-day visit requests</h2>
          <p className="mt-1 text-sm text-ink-500">Patients can always request today while there’s free time (the online lead time applies). Optionally stop same-day requests after a set time.</p>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <Checkbox
              id="s-cut-on"
              label="Close same-day requests at a set time"
              checked={cfg.booking.sameDayCutoff !== null}
              onChange={(e) => set('booking', { sameDayCutoff: e.currentTarget.checked ? '17:00' : null })}
            />
            {cfg.booking.sameDayCutoff !== null && (
              <Field label="Cutoff (clinic time)" htmlFor="s-cut">
                <Input id="s-cut" type="time" value={cfg.booking.sameDayCutoff} onChange={(e) => set('booking', { sameDayCutoff: e.target.value })} />
              </Field>
            )}
          </div>
        </Card>

        <div className="flex items-center gap-3">
          <Button
            variant="ink"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setMsg(undefined);
              try {
                await api.put('/settings', cfg);
                await qc.invalidateQueries({ queryKey: ['settings'] });
                setMsg({ ok: true, text: 'Saved.' });
              } catch (err) {
                setMsg({ ok: false, text: err instanceof ApiError ? err.message : 'Could not save' });
              } finally {
                setBusy(false);
              }
            }}
          >
            Save settings
          </Button>
          {msg && <p className={msg.ok ? 'text-sm text-[#006300]' : 'text-sm text-danger'}>{msg.text}</p>}
        </div>
      </div>
    </>
  );
}
