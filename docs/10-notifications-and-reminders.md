# 10 · Notifications, reminders and the doctor's daily summary

## Channels

| Channel | Where it is configured | Status recorded |
|---|---|---|
| In-app (notification centre in every portal) | built in; always on | saved in `in_app_notifications` first, then pushed live |
| WhatsApp (Meta Cloud API) | `WHATSAPP_*` — see [08](08-whatsapp.md) | `notifications` + `notification_attempts` |
| Email (Resend/SMTP or SES) | `EMAIL_PROVIDER`, `SMTP_URL`, `EMAIL_FROM` | same |
| SMS (MSG91, DLT) | `MSG91_*` | same |

**Delivery states** of an external message: `QUEUED → SENDING → SENT` (the provider accepted it, with its message ID) → `DELIVERED` / `READ`. The last two come **only** from the provider's webhook. Other states:
- `RETRY_SCHEDULED`: a temporary failure; another attempt will be made.
- `FAILED`: final; the Super Admin is alerted in-app.
- `SKIPPED`: the provider isn't configured or the patient opted out, so **nothing was sent**.

Every attempt is a row in `notification_attempts`. A provider *accepting* a message is never shown as *delivered*.

## What triggers what

| Event | Patient | Doctor | Super Admin |
|---|---|---|---|
| Visit request submitted | in-app + WhatsApp/email "received" | in-app (requested doctor, or all doctors offering the treatment) | in-app |
| Appointment request (exact time, legacy/guest) | in-app + messages | in-app | in-app |
| Confirmed (database status CONFIRMED) | in-app + WhatsApp/SMS/email with the **exact confirmed time** | in-app | — |
| Alternatives offered / declined | in-app + messages | — | — |
| Rescheduled | in-app + messages | in-app | — |
| Cancelled | in-app + messages | in-app | — |
| Reminder (default 16 h before) | in-app + WhatsApp/SMS/email | in-app + WhatsApp/email | — |
| Daily summary (configured time) | — | in-app + WhatsApp/email | — |
| Document uploaded by a nurse | — | in-app (doctors who saw the patient in the last 180 days) | in-app |
| Upload stored | — | — | in-app to the uploader (nurse) |
| Document released | in-app ("a document has been shared with you") | — | — |
| A message failed for good | — | — | in-app |

Titles and bodies never contain diagnoses or clinical notes. The app doesn't use operating-system/browser pop-ups, so nothing private appears on a lock screen.

## Reminder policy (configurable under Admin → Clinic settings)

- **When:** `hoursBefore` (default **16**) before the **confirmed** start time, computed from the stored start in UTC and worded in clinic time (Asia/Kolkata): "today at …", "tomorrow at …" or "on Mon, 20 Oct at …". Example: a visit confirmed for 20 Oct 10:00 gets reminders on 19 Oct at 18:00.
- **Who:** the patient and the doctor (each can be switched off).
- **Only for confirmed appointments.** Pending, declined and cancelled requests never get reminders.
- **Reschedule:** pending reminders for the old time are marked `CANCELLED`; new ones are computed from the new time.
- **Cancel / decline:** all pending reminders are marked `CANCELLED`.
- **Late confirmations** (confirmed less than 16 h before the start): if at least `lateMinLeadHours` (default **3**) remain, the reminder is sent **right away**. Otherwise **no** reminder is sent; the row is recorded as `SKIPPED` because the confirmation was just sent. A reminder is never scheduled in the past.
- **Durability:** reminders are rows in `appointment_reminders`, processed every minute by the worker (or by the API when Redis isn't configured). They survive restarts and deploys.
  - Each row has a unique `idempotencyKey` (appointment + recipient + start time).
  - Rows are claimed with `FOR UPDATE SKIP LOCKED`, so parallel workers can't double-send. A row left mid-send by a crash is picked up again after 10 minutes.
  - Outgoing messages and in-app items carry dedupe keys, so a repeated run sends nothing twice.
  - Before sending, the processor re-checks that the appointment is still confirmed at the same time.
  - Failures retry with back-off (up to 5 attempts), then become `FAILED`.

## Doctor's daily summary

- Sent at `doctor_daily_schedule_notification_time` (Admin → Clinic settings → Doctor's daily schedule; default **07:30** clinic time, 90 minutes before the default 09:00 opening).
- At most **one per doctor per day**: a unique row in `doctor_daily_digests` is claimed before anything is sent.
- Lists that day's confirmed, in-progress and awaiting-confirmation appointments: time, patient name, Patient ID, service and status. No clinical detail.
- **Empty day:** the portal shows an empty schedule. A "No appointments scheduled today" message is sent only if that option is on.
- Appointments confirmed after the summary has gone out trigger their own "Confirmed: …" notification to the doctor, rather than a repeat of the summary.

## Booking date rules

- Patients choose a date and Morning / Afternoon / Evening; they never pick an exact time.
- Past dates can't be chosen in the form and are **rejected by the API** (clinic-timezone date).
- The API rechecks the date window (60 days), working days, holidays and blocks, and that the chosen part of the day has free time.
- Staff approval re-validates the exact slot inside a transaction. A database exclusion constraint makes double booking impossible.
- **Same-day cutoff:** off by default; same-day requests are allowed while free time remains, after the 2-hour online lead time. When a cutoff is set, today closes at that time in both the form and the API.

## Operations

- `POST /api/v1/ops/notifications/run` (Super Admin): process due reminders and the daily summary immediately. It's idempotent.
- `NOTIFICATION_JOBS_ENABLED=false` turns off the every-minute scheduler. Use it only for isolated test runs; production leaves it on.
