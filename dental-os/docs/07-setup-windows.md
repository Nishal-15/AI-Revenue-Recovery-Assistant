# 07 · Running Dental OS on Windows (hosted PostgreSQL)

This guide takes a Windows 10/11 machine from a fresh clone to a working Dental OS connected to a hosted PostgreSQL database: **Supabase** (§2A) or **Neon** (§2B). No Docker is required.

| App | Folder | URL |
|---|---|---|
| **Dental OS portal** (staff workspace + patient portal) | `apps/web` | http://localhost:3000 (sign-in page is the root `/`) |
| **API** | `apps/api` | http://localhost:4000/api/v1 · Swagger UI: http://localhost:4000/api/docs |
| **Health check** | | http://localhost:4000/api/v1/health/ready |
| Public marketing website (separate app, optional) | `apps/site` | http://localhost:3001 |

## 1. Prerequisites

- **Node.js 20 or newer** (22 LTS recommended): https://nodejs.org. Check with `node -v`.
- **Git**.
- A **Supabase** account (https://supabase.com) or a **Neon** account (https://neon.tech). The free tiers are fine for development.

Redis is optional in development. Without `REDIS_URL` the API uses an in-memory fallback and an in-process scheduler for reminders; the API logs a warning saying so. Production requires Redis (the API refuses to start without it when `NODE_ENV=production`).

## 2A. Create the database (Supabase)

Dental OS uses Supabase **only as a managed PostgreSQL database**. It does not use Supabase Auth, Storage or the auto-generated REST "Data API"; the NestJS backend owns authentication and access control.

1. **New project.** Choose region **Mumbai (ap-south-1)** for an Indian clinic. Set a strong **Database password** and store it in a password manager; you need it below. (Lost it? *Project Settings → Database → Reset database password*.)
2. Click **Connect** at the top of the project, then open the **ORMs** tab and pick **Prisma**. Supabase shows the two lines you need:
   - `DIRECT_URL`: **Session pooler**, port **5432**. Used for migrations.
   - `DATABASE_URL`: use the **same session pooler address (port 5432)**, not the port-6543 one Supabase also shows, and add a small pool: `&connection_limit=5&pool_timeout=20`. Used at runtime.

   **Why:** the pooler accepts only **15** clients on small projects. Prisma would otherwise open about twice your CPU count, and requests then fail with *"Timed out fetching a new connection from the connection pool"*. The API is a long-running server, so the session pooler suits it (in testing it was about 10× faster than port 6543). Keep the total under 15: API 5 + worker 5 + the Revenue Recovery engine 3.

   The username has the form `postgres.<project-ref>`. Replace `[YOUR-PASSWORD]` with your database password. If the password contains special characters, URL-encode them (`@` → `%40`, `#` → `%23`, `/` → `%2F`, `:` → `%3A`).
3. Use the **pooler** hosts (`aws-0-<region>.pooler.supabase.com`) for both strings. The "Direct connection" host `db.<ref>.supabase.co` is **IPv6-only** and fails on most Windows/home networks unless you buy the IPv4 add-on.
4. Make sure both end with `sslmode=require`.
5. **Do not enable** `pg_trgm`, `citext` or `btree_gist` from the Supabase dashboard; the first migration installs them where the app expects them.
6. **Data API lock-down.** Supabase exposes `public` tables to its `anon`/`authenticated` roles, whose keys are public by design. Migration `20261010000000_lock_down_public_schema` enables row-level security (no policies) on every table and revokes all privileges from those roles, so patient data can't be read through the Data API. You can also turn the Data API off entirely (*Project Settings → Data API*). Never put the Supabase `service_role` key or the database password in frontend code; Dental OS doesn't need either key at all.

```dotenv
DATABASE_URL=postgresql://postgres.<ref>:<password>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require&connection_limit=5&pool_timeout=20
DIRECT_URL=postgresql://postgres.<ref>:<password>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require
```

For the end-to-end test (§8), use a separate Supabase project (e.g. *dentalos-staging*) or a Supabase *branch*. Don't run it against the production project.

## 2B. Create the database (Neon)

1. In Neon, create a **Project** (region close to the clinic, e.g. *AWS Asia Pacific (Singapore)* or *Mumbai*) and a database, e.g. `dentalos`.
2. Open **Dashboard → Connect**. You need **two** connection strings for the same database:
   - **Pooled** (toggle *Connection pooling* **on**; the host contains `-pooler`). This becomes `DATABASE_URL`.
   - **Direct** (pooling **off**). This becomes `DIRECT_URL`; Prisma uses it for migrations.
3. Keep the strings private. Do **not** paste them into chat, tickets, screenshots or any frontend code.

## 3. Environment variables

The repository already contains `.env` (git-ignored) with freshly generated secrets. If it is missing, copy `.env.example` to `.env` and follow the comments inside it to generate secrets.

Open `.env` in a text editor and fill in (Neon shown; for Supabase use the two lines from §2A):

```dotenv
# Pooled (host contains -pooler)
DATABASE_URL=postgresql://USER:PASSWORD@ep-xxxx-pooler.REGION.aws.neon.tech/dentalos?sslmode=require&pgbouncer=true&connect_timeout=15
# Direct (no -pooler)
DIRECT_URL=postgresql://USER:PASSWORD@ep-xxxx.REGION.aws.neon.tech/dentalos?sslmode=require
# Optional in development; required in production
REDIS_URL=
```

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes | Pooled connection. Used at runtime. |
| `DIRECT_URL` | yes for hosted DBs | Direct connection. Used by `prisma migrate`. |
| `JWT_ACCESS_SECRET`, `JWT_MFA_SECRET` | yes | ≥ 32 random characters each (pre-generated in `.env`). |
| `FIELD_ENCRYPTION_KEY` | yes | 32-byte base64 key (pre-generated). It also encrypts patient files stored on disk. **Back it up**: losing it makes encrypted data and files unreadable. |
| `APP_URL` | yes | Portal URL used in emails and links (`http://localhost:3000`). |
| `WEBSITE_URL` | no | Public website, used for "book again" links (`http://localhost:3001`). |
| `CORS_ORIGINS` | yes | Comma-separated origins allowed to call the API (`http://localhost:3000`). |
| `STORAGE_DRIVER` / `STORAGE_DIR` | no | Where patient files go. `local` (default) = encrypted files in `storage/files`; `s3` = AWS S3 or Supabase Storage. |
| `EMAIL_PROVIDER` | yes | `console` in development. Invitation and reset links are then printed by the API and shown to the inviting admin. Use `ses`/`smtp` in production. |
| `REDIS_URL` | prod only | e.g. Upstash `rediss://…`. |
| `WHATSAPP_*`, `MSG91_*`, `RAZORPAY_*`, `S3_*`, `GEMINI_API_KEY` | no | Leave blank until you have the accounts (see §9). |

Credentials live **only** in `.env` on the server. The frontend never receives them: the browser talks to the API, and the API talks to the database.

## 4. Install, migrate, seed

Run these from the repository root (`aesthetiq-foundation`) in PowerShell or Windows Terminal:

```powershell
npm install
npm run db:generate      # Prisma client
npm run db:migrate       # prisma migrate deploy: applies pending migrations, never resets data
npm run db:status        # should list 6 migrations, "Database schema is up to date"
npm run db:seed          # services catalogue, consent templates, default opening hours, holidays
```

- `db:migrate` uses `prisma migrate deploy`. It only applies new migrations and **never drops or resets data**.
- `db:seed` is safe to re-run. It upserts services and templates, and only creates opening hours if none exist. It does **not** create doctors or an administrator. (`npm run db:seed -- --demo-doctors` adds five placeholder doctors for a demo database only.)
- Never run `prisma migrate reset` or `prisma migrate dev` against a database with real data.

## 5. Create the first administrator

```powershell
npm run admin:create
```

The script asks for email, first name, last name and password. The password is typed hidden and must have at least 12 characters with upper-case, lower-case and a number. It is hashed with Argon2id; nothing is stored in files or logs. The script **refuses to run once a Super Admin exists**, so it cannot be used to add a second, hidden admin. The creation is written to the audit log.

## 6. Start

Use two terminals, both at the repository root:

```powershell
npm run dev:api          # API on http://localhost:4000
```

```powershell
npm run dev:web          # Dental OS on http://localhost:3000
```

Optional:

```powershell
npm run dev:site         # public website on http://localhost:3001
npm run dev:worker       # background worker (only when REDIS_URL is set)
```

Check the API: open http://localhost:4000/api/v1/health/ready. You should see `"status":"ok"`, the Postgres version, `"migrations":{"applied":6,"failed":0}` and the Redis mode. If the database is unreachable, the API log explains why (wrong password, host unreachable, SSL required, database missing) with the password masked.

## 7. First sign-in

1. Open http://localhost:3000. The root page is the sign-in page.
2. Sign in with the administrator you created. Staff sign in with **password + a 6-digit code** sent to their email (and by SMS once an SMS provider is configured). The code expires in 10 minutes, works once, and a new one can be requested after 30 seconds.
   - **Development without an email provider** (`EMAIL_PROVIDER=console`): the code is printed in the **API terminal** (the one running `npm run dev:api`), on a line starting `[DEV ONLY …] Sign-in code for …`. This never happens in production.
   - **Production / real use:** set an email provider so codes arrive by email. Easiest is SMTP, e.g. Gmail with an *App password*: `EMAIL_PROVIDER=smtp`, `SMTP_URL=smtps://you%40gmail.com:APP-PASSWORD@smtp.gmail.com:465`, `EMAIL_FROM=you@gmail.com`. In production the API refuses to sign staff in if no code can be delivered.
3. Under **Staff → Invite staff**, add your team (roles: Clinic Admin, Doctor, Receptionist, Nurse, Finance). For doctors, enter the specialisation, registration number and services; default hours are Mon–Sat 10:00–18:00 with a 13:00–14:00 break, editable via **Hours**. With `EMAIL_PROVIDER=console`, the set-password link is shown once in the dialog; share it privately. It expires in 72 hours.
4. Patients create their own portal account at http://localhost:3000/register, or reception registers them under **Patients → Register patient**. Each patient receives a backend-generated ID: `AF-YYYY-NNNNNN`.

After sign-in, each role lands on its own home: patients on `/portal`, staff on `/admin`. Navigation and API access follow the role's permissions (`packages/shared/src/rbac.ts`). The API enforces every permission; the UI only hides what you cannot use.

## 8. Verify end-to-end (optional, creates test data)

`apps/api/scripts/verify-e2e.mjs` exercises the running API against the real database with 65 checks: patients, IDs, appointment conflicts, RBAC, billing, dashboard, audit chain and rate limiting. It creates records labelled **E2E** (`@e2e.test` emails, `+91 99990…` numbers), so run it against a development database or branch, **not one holding real patients**. Neon makes this easy: create a *branch* of the database and point `.env` at it.

```powershell
$env:E2E_ADMIN_EMAIL="you@clinic.com"; $env:E2E_ADMIN_PASSWORD="…"; $env:E2E_OTP_LOG="C:\path	opi.log"   # API output redirected to a file, so the script can read dev sign-in codes
npm run verify:e2e
```

## 9. Features that need external credentials

| Feature | Variables | Without them |
|---|---|---|
| WhatsApp confirmations, reminders, cancellations, reschedules | `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | Messages are recorded with status **SKIPPED: "Provider not configured"**, never shown as sent. See [08 · WhatsApp](08-whatsapp.md). |
| SMS (MSG91, DLT) | `MSG91_*` | SKIPPED |
| Email | `EMAIL_PROVIDER=ses` + AWS credentials, or SMTP | Printed to the API console (development only) |
| Online card/UPI payments | `RAZORPAY_*` | Staff can still record cash/UPI/card payments manually |
| X-ray/document uploads | `S3_*` (any S3-compatible store) | Upload endpoints return an error |
| AI concierge, portal booking assistant, marketing drafts | `GEMINI_API_KEY` (+ `AI_RECEPTIONIST_ENABLED` / `AI_PORTAL_ASSISTANT_ENABLED`) | AI features are disabled |
| Reminders via queue and worker | `REDIS_URL` | In-process scheduler checks every 5 minutes (single API instance only) |

## 10. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `P1001 Can't reach database server` | Wrong host, or the Neon compute is suspended (it wakes on connect; retry). Check that the URL has no spaces or quotes. |
| `P1000 Authentication failed` | Wrong user or password. Copy the string again from Neon → Connect. |
| `P1011 / SSL` errors | Add `sslmode=require` to both URLs. |
| `prepared statement "s0" already exists` | `DATABASE_URL` points at port **6543** (transaction pooler): switch it to port **5432** as above, or add `pgbouncer=true`. |
| `Timed out fetching a new connection from the connection pool` | Add `connection_limit=5&pool_timeout=20` to `DATABASE_URL` and use port **5432** (see step 2). The API's start-up log warns when this is missing. |
| `max clients reached in session mode - max clients are limited to pool_size: 15` | Too many connections in total: lower `connection_limit` (API and worker) or `DB_POOL_MAX_SIZE` (Revenue Recovery engine) so they add up to less than 15. |
| Supabase: `Tenant or user not found` | The username must be `postgres.<project-ref>` (with the dot) when using the pooler host. |
| Supabase: `P1001` on `db.<ref>.supabase.co` | That host is IPv6-only. Use the Session pooler string (pooler host, port 5432) for `DIRECT_URL`. |
| Supabase: migrations stall on port 6543 | `DIRECT_URL` must use port **5432** (session mode); transaction mode can't run migrations. |
| Supabase project paused | Free projects pause after a week of inactivity. Restore it from the dashboard. |
| Migrations hang or fail on the pooled URL | `DIRECT_URL` must be the direct (non-pooler) string. |
| `A Super Admin already exists` | Sign in and invite staff from **Staff**. To recover a lost admin login, use the password reset link (email) or ask another Super Admin to send a new invite. |
| Sign-in page keeps reloading | The API isn't running, or `CORS_ORIGINS`/`APP_URL` don't match the portal URL. |

## 11. Who can do what (summary)

| | Super Admin | Clinic Admin | Doctor | Nurse | Receptionist | Finance | Patient |
|---|---|---|---|---|---|---|---|
| Upload X-rays, lab reports, records, photos | ✓ | — | ✓ | ✓ | — | — | — |
| View / download those files | ✓ | — | ✓ | — | — | — | — |
| Book appointments | ✓ | ✓ | ✓ own diary | — | ✓ | — | request a visit |
| Approve / reschedule | ✓ | ✓ | ✓ own diary | — | ✓ | — | own visits |
| Schedule follow-up reviews | ✓ | ✓ | ✓ own / unassigned | ✓ | — | — | sees own (doctor assigned), sets reminder |
| Patient portal | — | — | — | — | — | — | visits, requests, reviews, reminders |

Every file upload, view and download is written to the audit log. Patients never see clinical files. Requests for a copy of their data, corrections or erasure (rights under India's DPDP Act) come to the clinic by phone or email; handle them from the patient's record.
