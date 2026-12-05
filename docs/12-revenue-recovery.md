# 12 · Revenue Recovery

**Revenue recovery** in the staff menu finds bookings the clinic is losing and helps win them back:

- missed enquiries (visit requests and leads nobody answered);
- patients who didn't come back for planned treatment or a follow-up review;
- overdue call-backs;
- pending appointment requests within 72 hours.

It also tracks the revenue recovered. The module itself is a separate project (`revenue-recovery`, package `@dental-os/revenue-recovery`), styled here in the äesthetiq colours and fonts.

**Who sees it:** the Super Admin only (permission `recovery:use`). Doctors, receptionists and patients don't; anyone who used it before loses access on the next sync.

## How it's connected

```
Dental OS portal ──GET /api/v1/recovery/session──► Dental OS API ──► Supabase Auth (admin)
   /admin/revenue-recovery          (checks role, links a Supabase user, returns a 1-hour session)
        │
        └── supabase-js (that session) ──► Supabase: recovery.* tables, Row Level Security

Revenue Recovery engine (Python) ── every scan ──► copies public.* (Dental OS) ──► recovery.*
```

- **One database.** The `recovery` schema lives in the same Supabase Postgres as the Dental OS (`DATABASE_URL`). Dental OS tables are not changed.
- **Sign-in.** Staff don't sign in twice. The API gives each staff member a Supabase user with no password, tagged with their Dental OS user id, and a short session. Role mapping: Super Admin → owner, Doctor → dentist, Receptionist → front desk. Someone who is deactivated or changes role in the Dental OS loses access on the next engine run.
- **Data.** The engine copies Dental OS records one way, before every scan. The Dental OS stays the source of truth.

  | Dental OS | Revenue Recovery |
  |---|---|
  | patients | patients (and WhatsApp opt-outs) |
  | appointments | appointments |
  | patient reviews, accepted treatment-plan items | planned follow-ups |
  | visit requests, leads | enquiries |
- **Reminders.** The Dental OS keeps sending appointment confirmations and reminders. The module's own "confirm upcoming appointments" sequence is switched off, so patients never get two. Its Patients and Appointments tabs and team management are hidden, because those are done here.
- **Look.** Porcelain, ink and champagne colours, Cormorant Garamond headings and Manrope text, using the fonts the portal already self-hosts (no Google Fonts requests).

## Set up (once)

1. **Database.** In the Supabase project that `DATABASE_URL` points to, open *SQL Editor* and run `revenue-recovery/supabase/setup_all_in_one.sql`. It creates the `recovery` schema only; nothing in `public` changes.
2. **Data API.** Go to *Project Settings → Data API*.
   - Make sure it is **on**.
   - Set *Exposed schemas* to **`recovery` only** (remove `public`). Dental OS tables stay locked by migration `20261010000000`.

   Docs/09 says to turn the Data API off; with Revenue Recovery it stays on, limited to `recovery`.
3. **Sign-ups.** Go to *Authentication → Sign In / Providers* and turn off **Allow new users to sign up**. The API creates the users it needs with the secret key.
4. **API settings.** Add these to `.env` (Render: the API service), from *Project Settings → API Keys*:
   ```
   SUPABASE_URL=https://<project-ref>.supabase.co
   SUPABASE_ANON_KEY=<publishable key>
   SUPABASE_SERVICE_ROLE_KEY=<secret key>
   ```
5. **Engine.** In `revenue-recovery/services/engine/.env` (or its Cloudflare secret), set `DATABASE_URL` to the same database (the pooler URL, port 6543). Then run it with the scheduler, or let the Cloudflare cron call `/jobs/scan`.
6. Open **Revenue recovery** as the Super Admin. The first visit creates the linked clinic and its starter reminders. Patients appear after the engine's next scan (every 15 minutes, or `POST /jobs/scan`).

## Updating the module

The portal installs the module from `vendor/dental-os-revenue-recovery-<version>.tgz`, so Vercel builds don't need the other project. After changing the module:

```bash
cd ../revenue-recovery && npm run pack:dental-os           # builds and writes the .tgz into vendor/
cd ../aesthetiq-foundation && npm install -w @aesthetiq/web ./vendor/dental-os-revenue-recovery-<version>.tgz
```

Bump the module's `version` first so npm picks up the new file.

## Patient messages: only from the Dental OS

Patients get WhatsApp, SMS and email from **one** system: the Dental OS (confirmations, reminders, follow-ups; doc 08 and doc 10). Revenue Recovery sends nothing:

- **The module** hides its Messages tab, its automatic WhatsApp settings and the **Send WhatsApp** buttons. On **Today**, staff **call** the patient (or message them from the Dental OS), then mark the item **Done** or **Snooze** it.
- **The engine** plans no automatic messages for the clinic linked to the Dental OS and never sends for it; anything left waiting is cancelled on its next run.
- **The database** refuses any new outgoing message for that clinic (migration `20261205000012`), so nothing can slip through.

**Existing installs:** in the Supabase *SQL Editor*, run `revenue-recovery/supabase/migrations/20261205000012_dental_os_sends_patient_messages.sql` once. It also cancels any message still waiting. (New installs get it from `setup_all_in_one.sql`.) Keep the engine without WhatsApp credentials.
