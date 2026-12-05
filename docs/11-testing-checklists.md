# 11 · Manual test checklists (per role, and notifications)

Use **synthetic data** in a development or staging database, never real patients. The automated suite covers the same rules through the API:

```bash
npm run verify:e2e
```

It needs `E2E_ADMIN_EMAIL`, `E2E_ADMIN_PASSWORD` and `E2E_OTP_LOG`; see `apps/api/scripts/verify-e2e.mjs`. The checklists below are for clicking through the screens.

## Sign-in and portals

- [ ] `/admin/login`, `/doctor/login`, `/nurse/login` and `/patient/login` each show their own heading. Staff get an emailed 6-digit code after the password; patients don't.
- [ ] A doctor signing in at `/admin/login` lands on `/doctor`. A nurse lands on `/nurse`, a patient on `/portal`. Typing another portal's URL sends you back to your own.
- [ ] Wrong password: "Incorrect email or password", identical for unknown emails. Five failures lock the account for 15 minutes.
- [ ] Suspend a staff member in **Staff**: their open session stops working within seconds (their next click asks them to sign in).

## Super Admin

- [ ] Dashboard counts; **Doctor schedules** shows any doctor's day.
- [ ] **Patients → Phone lookup** finds a patient typed as `98200 12345`, `+91 98200 12345` or `098200-12345`. Family members sharing a number appear separately.
- [ ] Patient record → **X-rays & files**: upload, view, download and **Archive** with a reason. Archived items appear only with "Show archived". There is no release to the patient.
- [ ] **Reviews**: schedule one (quick dates, part of day, label, optional reminder), edit it, mark it done, cancel one. Counts for Today / Next 7 days / Overdue / No doctor assigned update.
- [ ] **Visit requests**: confirm a time, offer alternatives, decline.
- [ ] **Communications**: statuses show honestly. Without providers, messages are "Skipped".
- [ ] **Clinic settings**: change the reminder hours or the summary time and save; the change appears in the **Audit log**.
- [ ] **Staff**: the role list offers only Super Admin, Doctor and Receptionist; invite a Doctor and a Receptionist; nobody can change their own role.

## Doctor

- [ ] **Today's patients**: today in clinic time. Filters: confirmed, pending requests, awaiting patient, upcoming, completed, cancelled. Filtering by name, ID or phone works.
- [ ] Requests show only **Morning / Afternoon / Evening**, never an invented time. Only confirmed visits show a confirmed time.
- [ ] Phone search, then **Open profile** gives history, notes, chart, plans, prescriptions, files and billing on one page.
- [ ] Confirm, reschedule and cancel work in your own diary; booking into another doctor's diary is refused.
- [ ] The bell shows new requests, confirmations, reminders, nurse uploads, reviews assigned to you and the daily summary.
- [ ] **Reviews**: your reviews plus unassigned ones; you can't change another doctor's review.

## Receptionist

- [ ] The menu shows **Upload files**, **Billing**, **Reviews** and **Revenue recovery**, but not Staff, Audit or Clinic settings.
- [ ] **Upload files**: upload several files across categories. A tick appears only after the server has stored them. A double click doesn't create two records.
- [ ] **Delete**: the bin icon on a just-uploaded file asks "Delete file?"; it disappears from "Your uploads". After 24 hours there is no bin icon.
- [ ] "Your uploads for this patient" lists metadata only. There's no View or Download anywhere.
- [ ] **Billing → New invoice**: create and issue an invoice; there is no Void, refund or EMI option.
- [ ] **Reviews**: schedule a review and assign a doctor.

## Patient

- [ ] **Request a visit**: past days can't be chosen; full days and parts of the day are disabled; there's no exact-time picker.
- [ ] **Appointments**: request statuses; choose an offered alternative; "None of these suit me".
- [ ] The menu is only **Overview, Request a visit, Appointments, Reviews, Reminders**. Opening `/portal/documents`, `/portal/consents` or `/portal/profile` returns to the overview.
- [ ] **Reviews**: a review appears only after a doctor is assigned. Set a reminder (presets that have already passed are disabled), change it, remove it.
- [ ] **Reminders**: received, confirmed (with the exact time), appointment reminder, review scheduled / moved / cancelled, review reminder.
- [ ] Editing another patient's ID in any URL or API call returns "not found" or "forbidden", never their data.

## Reminders and notification delivery

- [ ] Confirm a visit ≥ 17 h ahead: two reminder rows appear in `appointment_reminders` (PATIENT, DOCTOR), due exactly 16 h before the start.
- [ ] Reschedule it: the old rows are `CANCELLED`; new `PENDING` rows have the new due time.
- [ ] Cancel it: no `PENDING` rows remain.
- [ ] Confirm a visit 4 h ahead: reminders go out on the next minute (late policy). One 2 h ahead gets `SKIPPED`.
- [ ] Run `POST /api/v1/ops/notifications/run` twice: no duplicate messages or in-app items.
- [ ] Set the daily summary to a time just passed: each doctor gets exactly one summary.
- [ ] With WhatsApp configured: statuses move `SENDING → SENT → DELIVERED → READ` via the webhook. A wrong number ends in `FAILED` and the Super Admin is alerted.
- [ ] Stop the worker before a reminder is due, then start it again: the reminder still goes out (once).
- [ ] Review reminder: set one for a few minutes ahead; exactly one "Reminder: your review is …" arrives, and "Reminder sent" shows on both sides.
