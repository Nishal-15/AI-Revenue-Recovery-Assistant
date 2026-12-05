# Testing äesthetiq foundation — Dental OS

This package is the complete source code: the Dental OS portal, the public website, the
backend (API), shared code, database migrations, deployment files and documentation.

It deliberately does **not** contain passwords, keys or patient data. You create your own
in step B2 — nothing from the clinic's live system is needed to test.

---

## What you need (once)

1. **Node.js 20 or newer** — download the "LTS" version from https://nodejs.org and install it.
2. That's all for option A. Option B also needs a free database (step B1).

---

## Option A — Quick look (5 minutes, no database)

Uses fictional demo data inside the browser. Nothing is saved.

1. Unzip the file anywhere, e.g. `C:\aesthetiq-foundation`.
2. Double-click **`1-install.bat`** and wait until it says *Done* (a few minutes the first time).
3. Double-click **`2-start-demo.bat`**.
4. Open **http://localhost:3000** — use the one-click demo buttons (Super Admin, Doctor, Patient…).

To stop it, close the black window.

---

## Option B — Full system with a real database

### B1. Create a free database (Supabase)

1. Sign up at https://supabase.com → **New project** (region: Mumbai). Save the database password.
2. Click **Connect** (top of the project page) → **ORMs → Prisma**. Copy the address ending in
   `:5432/postgres` (the session pooler). Use it for **both** `DATABASE_URL` and `DIRECT_URL`.

### B2. Settings file

1. Double-click **`1-install.bat`** (if you haven't already). It also creates a file called
   **`.env`** with fresh secret keys for this computer.
2. Open `.env` in Notepad. Replace the two lines `DATABASE_URL=…` and `DIRECT_URL=…` with the
   address from Supabase, putting your database password where it says `[YOUR-PASSWORD]`.
   Add `?sslmode=require` to the end of both, and to `DATABASE_URL` also `&connection_limit=5&pool_timeout=20`
   (keeps the app within Supabase's 15-connection limit). Save.

> Never share `.env` — it holds your database password and encryption key.

### B3. Prepare the database (once)

Double-click **`3-setup-database.bat`**. It creates the tables, adds the clinic's services, and
asks you for the first **Super Admin** (your name, email and a strong password — typed hidden).

### B4. Start

Double-click **`4-start-full.bat`**. Three windows open: the backend, the portal, and the Revenue Recovery engine (if the `revenue-recovery` folder sits next to this one; it syncs every 15 minutes). Then:

| Who | Open |
|---|---|
| Super Admin | http://localhost:3000/admin/login |
| Doctor | http://localhost:3000/doctor/login |
| Receptionist | http://localhost:3000/reception/login |
| Patient | http://localhost:3000/patient/login (new patients: /register) |

Each sign-in page accepts only its own accounts (a doctor can't sign in on the Admin page, and so on).
The general page http://localhost:3000 accepts everyone and sends each person to their own area.

**Sign-in codes:** only the Super Admin gets a 6-digit code after the password. Receptionists,
doctors and patients sign in with their password alone. Until an email service is set up, the
admin's code appears in the **backend window** ("Sign-in code for …").

---

## What to test

A full checklist per role is in **`docs/11-testing-checklists.md`**. Main flows:

- **Super Admin:** Staff → invite a Doctor (tick treatments) and a Receptionist; open each invite link in a private window to set a password.
- **Patient:** Request a visit (day + morning/afternoon/evening) → appears in **Visit requests** → Doctor or Admin confirms a time → the patient's bell shows "confirmed".
- **Reviews:** Admin, Doctor or Receptionist → **Reviews → Schedule review** (assign a doctor) → the patient sees it under **Reviews** and sets a reminder.
- **Files:** Receptionist uploads an X-ray/report → Doctor and Admin can view it; the receptionist and the patient cannot. The uploader can delete a wrong upload within 24 hours.
- **Billing:** Receptionist → **Billing → New invoice**.
- **Voice agent:** Admin or Receptionist → **Voice agent** → enter a patient's mobile number → **Start test call** → allow the microphone and speak Tamil, English or Hindi. The agent asks for the date of birth before sharing anything, and books only after you say yes. The booking appears in **Appointments** with the source *Phone*, waiting for approval. Try a new number too: it books with just a name. See docs/14.
- **Clinic settings:** reminder hours and the doctor's daily summary time.

Use made-up people only (no real patient data) while testing.

---

## Automated checks (for developers)

```bash
npm test -w @aesthetiq/shared
npm test -w @aesthetiq/api
```

The end-to-end suite (`apps/api/scripts/verify-e2e.mjs`, 209 checks) runs against a running API
and a throw-away database — see the comments at the top of that file.

## Going live

See **`docs/09-deploy-production.md`** (Render for the backend, Vercel for the portal and
website, Supabase production database, Resend for email, WhatsApp templates in `docs/08`).

## Problems?

| Message | Fix |
|---|---|
| `'npm' is not recognized` | Node.js isn't installed — step "What you need". |
| `Environment variable not found: DIRECT_URL` | `.env` is missing the database lines — step B2. |
| `tenant/user … not found` | The Supabase project is paused — open it in Supabase and click **Restore**. |
| `EPERM … query_engine` | Close all running windows of the app, then try again. |
| Sign-in page keeps reloading | The backend window isn't running (step B4). |
