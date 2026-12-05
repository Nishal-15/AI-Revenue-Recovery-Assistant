# 13 · Security

How Dental OS meets the clinic's mandatory security requirements: the control for each one, where it lives in the code, which tool covers it, and the automated test that proves it.

**Status key:** ✅ in the code and tested · ⚙️ in the repo, switched on when its account or secret is added · 📋 a setting or procedure someone has to do

## Tools

| Tool | What it does here | Where | Status |
|---|---|---|---|
| **Cloudflare WAF** | Managed OWASP and Cloudflare rule sets, custom blocks (`/.env`, `/.git`, scanners), bot challenge on `/admin`, edge rate limits on sign-in, booking, AI, file downloads and patient search, DDoS protection | `infra/terraform/cloudflare.tf` | ⚙️ `terraform apply`. The free plan allows only one rate-limit rule; the full set needs Pro or Business |
| **Supabase RLS** | RLS on every table. `public` (Dental OS) denies everything to the Data API roles. `recovery` (Revenue Recovery) uses per-clinic policies | migrations `20261010000000`, `20261129000000`; `revenue-recovery/supabase/migrations` | ✅ checked by `npm run db:verify-rls` (also in CI) |
| **Supabase Auth + NestJS auth** | NestJS signs everyone in: password, emailed code for staff, rotating refresh tokens. Supabase Auth issues the short session the Revenue Recovery module needs, to staff the API has already checked (`GET /recovery/session`) | `modules/auth`, `modules/recovery` | ✅ |
| **Sentry** | Error monitoring for API, worker and portal. Nothing personal is collected, and everything is redacted first | `apps/api/src/instrument.ts`, `apps/web/src/instrumentation-client.ts`, `common/redact.ts` | ⚙️ set `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN` |
| **OWASP ZAP** | Weekly passive scan (DAST) of staging (portal, website, API), and after each deploy | `.github/workflows/zap.yml`, `.zap/rules.tsv` | ⚙️ set the repository variables `STAGING_*_URL` |
| **GitHub Advanced Security** | CodeQL (`security-extended`), dependency review on pull requests, secret scanning with push protection, Dependabot | `codeql.yml`, `dependency-review.yml`, `dependabot.yml` | ⚙️ + 📋 turn on secret scanning and push protection in repository settings |
| **Snyk** | Scans dependencies, code (SAST) and Terraform/Dockerfiles. Results go to GitHub code scanning; `main` is monitored continuously | `.github/workflows/snyk.yml` | ⚙️ add the `SNYK_TOKEN` secret |
| **1Password** | The only home for secrets. `.env.1password` holds `op://` references that are filled in at start-up (`npm run dev:api:op`), so no values sit on disk | `.env.1password`, `package.json` | 📋 create the "Dental OS" vault (below) |
| **Upstash Redis** | Shared rate limits, sign-in codes, locks, webhook replay keys, security counters and BullMQ queues, over TLS | `render.yaml` (`REDIS_URL`), `config/redis-connection.ts` | ⚙️ production refuses any URL that isn't `rediss://` |

Also in CI (unchanged): `npm audit`, gitleaks (secrets), Trivy (dependencies, secrets, infrastructure misconfiguration), Terraform validate, Lighthouse.

## Requirements → controls → tests

Test files: **[U]** API unit tests (`apps/api/src/**/*.spec.ts`, run in CI) · **[E]** end-to-end script (`npm run verify:e2e`, against a running API and a throw-away database) · **[D]** database audit (`npm run db:verify-rls`, run in CI)

### 1. Authentication
| Requirement | Control | Test |
|---|---|---|
| MFA for administrators | The Super Admin gets a 6-digit emailed code after the password (clinic decision: receptionists and doctors sign in with a strong password only, with lockout, rate limits and new-device alerts). The code is hashed, expires in 10 minutes, allows 5 attempts and has a resend cool-down. A token without the second factor is refused | [E] "wrong sign-in code rejected" · [U] `mfaRequiredFor` |
| Sign in with Google | Optional first factor instead of the password, for **existing** accounts only. The Google ID token is verified on the server (signature, our client id as audience, issuer, expiry, verified email). Lockouts and account status apply as for passwords, and staff still need the emailed code | [U] "Sign in with Google" · [E] "a forged Google sign-in token is refused" |
| Forgotten password / lockout help | The Super Admin can **Unlock** an account or **Send a reset link** (single use, 24 hours; the person is signed out everywhere). Without email (development) the link is shown to copy, and the backend window prints email links | [E] "Super Admin can unlock / send a password reset link", "a receptionist cannot reset other staff passwords" |
| Secure sessions | 15-minute access token kept in memory only. Refresh token is an `HttpOnly; Secure; SameSite=Strict` cookie scoped to `/api/v1/auth`. Staff sessions are capped (`STAFF_SESSION_HOURS`) | [E] "refresh from a foreign website is refused" |
| Refresh rotation and revocation | Rotated on every use. Reusing an old token revokes the whole session family. Signing out, suspension, role change and password reset cut off access tokens **immediately**: sign-out revokes the session in Redis, the others use a per-user cut-off time | [U] "refuses the access token of a signed-out session straight away", "refuses tokens issued before a role change" · [E] "an old refresh token cannot be reused", "a signed-out session's access token is refused", "suspending an account cuts off its existing access" |
| Password reset protection | 30-minute single-use hashed token. Same response whether or not the email exists. 3 requests per 15 minutes. All sessions revoked on success | [E] "invite link cannot be reused" |
| Brute force | 5 wrong passwords lock the account for 15 minutes. Sign-in is limited per IP at Cloudflare, Nginx and the API. Unknown emails take the same time as known ones (dummy hash). Credential stuffing triggers an alert | [E] "login is rate limited (429)" · [U] security monitor |

### 2. Authorisation
| Requirement | Control | Test |
|---|---|---|
| RBAC | `packages/shared/src/rbac.ts`. Only Super Admin, Doctor and Receptionist can be given to staff | [U] rbac suite · [E] RBAC checks |
| Object level / patient ownership | `PatientAccessService` + `PatientScopeGuard`: global, on every route whose `@Audit` names the patient parameter. Routes reached through another record (files, plans, invoices) check in their services | [U] "Patient-level access" · [E] "a patient cannot open another patient by changing the id" |
| Dentist assignment | A doctor reaches only patients they have an appointment, visit request, review, treatment plan or clinical note with. Search and phone lookup hide everyone else | [U] "doctors reach only patients assigned to them" · [E] "a doctor cannot open an unassigned patient's profile, timeline, chart, plans, prescriptions, files", "…write notes", "…search" |
| Clinic-level isolation | Dental OS is a single-clinic system. Revenue Recovery isolates clinics with RLS on `clinic_id` | [D] recovery policies |
| Least privilege | Receptionist can upload but not open files, and can create invoices but not void them or issue refunds. Patient files open only for Super Admin and doctors. The API's database role is the only one with access to `public` | [E] receptionist checks · [D] |

### 3. Database
| Requirement | Control | Test |
|---|---|---|
| Audit every table / verify RLS | `db:verify-rls` checks every table in `public` and `recovery` | [D] in CI on every push |
| Restrictive policies, no cross-patient access | `public`: RLS on, **no** policies, nothing granted to `anon`/`authenticated`. `recovery`: per-clinic policies only; no policy is open to everyone | [D] |
| Privileged credentials | Database URLs live only in the API and engine environments (from 1Password). Production requires `sslmode=require` | [U] production config |
| Service-role key never in the frontend | It's used only in the API (`SUPABASE_SERVICE_ROLE_KEY`). CI fails if a frontend file mentions it or a bundle contains one | `scripts/check-frontend-secrets.mjs` (CI) |

### 4. API security
| Requirement | Control | Test |
|---|---|---|
| Global validation, strict schemas | Every body and query goes through `ZodPipe` with the shared Zod schemas; unknown keys are stripped | [U] "runs in ZodPipe before validation" |
| Sanitisation | `common/sanitize.ts`: removes control and bidi-override characters and prototype-pollution keys from every input. Output is encoded where it's shown (React, `escapeHtml` in emails, plain text in PDFs) | [U] "Input sanitisation" |
| SQL injection | Prisma, plus tagged `$queryRaw` (parameterised). `LIKE` input is escaped (`escapeLike`) | CodeQL / Snyk Code |
| XSS / CSRF | Strict CSP on the portal. The API sends `default-src 'none'`. Documents are served with `sandbox` and `nosniff`. The refresh cookie is `SameSite=Strict` and checked against the request origin. The API uses bearer tokens, never cookies | [E] "refresh from a foreign website is refused", "hardened headers" |
| SSRF | Outbound calls go only to fixed provider addresses from configuration (Supabase, Meta, MSG91, Razorpay, Gemini, Resend). No user-supplied URL is ever fetched. The portal CSP lists the allowed hosts | CodeQL |
| CORS and headers | Exact HTTPS origins only (enforced in production). helmet with HSTS preload, `no-referrer`, `no-store`, no `X-Powered-By` | [E] "hardened headers" · [U] production config |
| Size and time limits | JSON 1 MB, forms 100 KB, files 50 MB. Headers within 15 s, a whole request within 2 minutes | `main.ts` |
| Function-level authorisation | Guard order: authenticate → rate limit → role permissions → patient scope | [U] guards · [E] |

### 5. Rate limiting
Redis-backed (Upstash), so limits are shared by every API instance. Signed-in users are limited **per user** (from the verified token), everyone else per IP. Accounts are protected by lockout and code-attempt limits. Cloudflare adds per-IP limits at the edge.

| Endpoint | API limit |
|---|---|
| Sign-in / code / reset | 5 per minute · 10 per minute · 3 per 15 minutes (+ account lockout) |
| Booking | 8 per 10 minutes; visit requests 10 per hour |
| Search / identify / phone lookup | 60 / 30 / 30 per minute |
| Upload / list / open-download / delete | 30 / 60 / 40 per minute (and 300 opens per hour) / 20 per minute |
| Record export | 10 per hour |
| AI (concierge, booking assistant, marketing) | 20 / 20 per minute · 10 per 10 minutes |
| Everything else | 120 per minute and 3,000 per hour |

Tests: [U] "Rate limits per verified user" · [E] "login is rate limited", "patient search is rate limited per user".

### 6. Files
Private storage (Supabase Storage bucket or local disk) with files encrypted by the application (AES-256-GCM). Uploads are checked by their bytes, not their name or type (only JPG, PNG, WebP, PDF and DICOM pass), capped at 50 MB, and virus-scanned with ClamAV; production refuses uploads when the scanner is down. Files are never given out as public or signed URLs: each opening is streamed through the API with an access check, an audit entry and `no-store`. The uploader can delete their own mistake within 24 hours; otherwise files are archived. Tests: [E] "upload of HTML disguised as an X-ray / a Windows program disguised as a PDF / the EICAR test virus rejected", "front desk cannot open or download a file", "unauthenticated document access refused".

### 7. Outbound
| Requirement | Control |
|---|---|
| AI data sharing | Gemini receives only what each chat needs: the patient's first name, never phone numbers or emails, and tool results without contact details. A paid-tier project is required: production refuses to start with AI on until `AI_DATA_PROCESSING_AGREEMENT=true`. Messages, emails and notifications never contain diagnoses or notes |
| Third-party destinations | Fixed provider hosts only (see SSRF). The portal's CSP `connect-src` is an allow-list |
| Webhooks | WhatsApp (`X-Hub-Signature-256`) and Razorpay HMAC checked in constant time. **Replay protection**: each event or message id is acted on once (Redis), and Razorpay events older than 48 hours are ignored. Tests: [U] "Webhook replay protection" · [E] "webhook with a forged / missing signature rejected" |
| No secrets in logs, errors or alerts | Error responses are generic (request id only). Logs and Sentry pass through `redact()`. Audit entries mask phone numbers. Security alerts carry ids and counts only. Tests: [U] "Log and error redaction", "never sends internal error details" · [E] "no stack, no SQL", "staff list never contains password hashes" |

### 8. Encryption
TLS everywhere: HSTS preload, Cloudflare to origin with authenticated pulls, Postgres with `sslmode=require`, Redis over `rediss://`. Supabase and S3 encrypt at rest. AES-256-GCM in the application for MFA secrets and every patient file. Backups are encrypted (Supabase PITR; AWS Backup in the Terraform setup). **Key rotation** is below. Test: [U] "Encryption key rotation".

### 9. Monitoring
| Requirement | Control |
|---|---|
| Tamper-resistant audit trail | `audit_logs` is append-only (a database trigger blocks update and delete) and hash-chained. `GET /audit/verify` re-walks the chain |
| Alerts | `SecurityMonitor` watches the audit stream and alerts the Super Admin (live feed and in-app), recording each alert as `security.alert`. It flags bulk downloads (>60 an hour), unusual record access (>30 different patients an hour), id guessing (8 refusals in 10 minutes), account lockouts, credential stuffing (>15 failed sign-ins from one address in 15 minutes) and sign-ins from a new network (the person is told too) |
| Administrative activity | Every mutation and every PHI read is audited (`@Audit`) |
| Errors | Sentry (redacted) |

Tests: [U] "Security monitor" · [E] "refused record access is audited", "hash chain verifies".

### 10. DevSecOps
CodeQL, Snyk (dependencies, code, IaC), npm audit, Dependabot, dependency review, gitleaks and Trivy, the frontend-secret check, the RLS audit and ZAP. **Protected deployment**: deploys only from `main` after CI passes, with a manual approval for production (GitHub environment protection). Set up branch protection as below.

## Account setup checklist (once)

**Ownership rule:** every account below is created with the **clinic's** email (or the clinic's Google Workspace), so the clinic owns it. The developer is invited as an admin or member, and passwords are never sent around: an invite is enough. When someone leaves, the clinic removes their access without losing anything.

Status as of the latest check: ✅ done · ⏳ waiting for the clinic

| # | Service | What it's for | Who creates it | Status |
|---|---|---|---|---|
| 1 | **Supabase** | Database; Revenue Recovery's Data API and sign-in bridge | Clinic organisation "Aesthetiq Foundation" | ✅ connected: `npm run recovery:check` all ✓, `npm run db:verify-rls` 8/8 |
| 2 | **Google AI Studio** (Gemini) | AI booking assistant, website concierge, marketing drafts | Clinic, with **billing on** | ⏳ key works; free tier hit rate limits, so turn on billing, then set `AI_DATA_PROCESSING_AGREEMENT=true` |
| 3 | **Google Cloud** (OAuth client) | "Continue with Google" / "Sign up with Google" | Clinic project "Dental OS", developer as Owner | ⏳ waiting for the Client ID |
| 4 | **Sentry** | Error alerts (redacted) | Clinic, developer invited | ⏳ |
| 5 | **Upstash Redis** | Shared rate limits, sign-in codes, queues, security counters | Clinic, developer invited | ⏳ (a built-in stand-in is used on a developer PC) |
| 6 | **GitHub** | Code, CI, CodeQL, dependency review, secret scanning | Clinic organisation, developer invited | ⏳ |
| 7 | **Snyk** | Dependency, code and Terraform scanning | Sign in with the GitHub account | ⏳ |
| 8 | **1Password** | The only home for keys and passwords | Clinic Teams account, developer invited | ⏳ |
| 9 | **Domain + Cloudflare** | DNS, WAF, DDoS protection, edge rate limits | Clinic | ⏳ |
| 10 | **Render** + **Vercel** | Hosting: API, worker and virus scanner; portal and website | Clinic, developer invited | ⏳ |
| 11 | **Resend** | Emails: sign-in codes, invites, reminders | Clinic, domain verified together | ⏳ |
| 12 | **Meta WhatsApp Business** | Appointment messages | Clinic (a number not used on the WhatsApp app) | ⏳ |

### How to set up each one

1. **Supabase** (the Dental OS project):
   - Run `npm run db:migrate`, then `npm run db:verify-rls`. It must show all checks passed.
   - *Project Settings → API Keys*: put the publishable key in `SUPABASE_ANON_KEY` and the secret key in `SUPABASE_SERVICE_ROLE_KEY`. The secret key never goes in a `NEXT_PUBLIC_*` variable.
   - *Integrations → Data API → Settings*: expose only `recovery`, then **Save**.
   - *Authentication → Sign In / Providers*: turn off **Allow new users to sign up** (Dental OS patients register through Dental OS, not Supabase). Leave the Google provider there **off**: Dental OS has its own Google sign-in.
   - Before go-live: upgrade to Pro and turn on Point-in-Time Recovery; make sure the clinic owner is an Owner of the organisation.
   - Check everything with `npm run recovery:check`.
2. **Gemini**: in Google AI Studio, turn on billing for the key's project (paid tier: prompts aren't used for training), then set `AI_DATA_PROCESSING_AGREEMENT=true`. Check with `npm run ai:smoke -w @aesthetiq/api`.
3. **Google Cloud (sign in with Google)**: a project "Dental OS" → *Google Auth Platform*: app name *äesthetiq foundation*, support email = the clinic's, audience External → *Clients → Create client*: Web application, *Authorised JavaScript origins* `http://localhost:3000` and the live portal address. Put the Client ID in `GOOGLE_CLIENT_ID` and `NEXT_PUBLIC_GOOGLE_CLIENT_ID` (it isn't secret). While the app is in *Testing*, add staff under *Audience → Test users*; **Publish app** before patients use it.
4. **1Password**: create a vault **"Dental OS"** with one item per service and the field names used in `.env.1password`. Developers run `npm run dev:api:op`. For Render and GitHub, paste values from 1Password; never keep them anywhere else. To automate this, create a 1Password Service Account (read-only, this vault) and use it with `1password/load-secrets-action` in GitHub Actions.
5. **Upstash**: create a Redis database in **ap-south-1 (Mumbai)**, TLS on, eviction **off**. BullMQ polls constantly, so a fixed-price plan usually costs less than pay-per-request. Put the `rediss://` URL in 1Password, then into Render as `REDIS_URL` (API and worker).
6. **Cloudflare**: proxy the portal, website and API, then run `terraform apply` for `cloudflare.tf`. Set SSL to Full (strict). The free plan allows one rate-limit rule; the full set needs Pro or Business.
7. **Sentry**:
   - Create projects for the API ("Node") and the portal ("Next.js") and set `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN`.
   - In each project, turn on *Data Scrubbing* and *Scrub IP addresses* as a second layer.
   - Keep performance tracing at 0 unless needed (`SENTRY_TRACES_SAMPLE_RATE`).
8. **GitHub** → Settings:
   - *Code security*: turn on secret scanning and **push protection**, Dependabot alerts and CodeQL.
   - *Branches*: protect `main` with pull requests required, these status checks required (CI, CodeQL, Dependency review, Snyk) and no force pushes.
   - *Environments*: `production` with required reviewers.
9. **Snyk**: connect the repository, then add the `SNYK_TOKEN` Actions secret.
10. **OWASP ZAP**: set repository variables `STAGING_APP_URL`, `STAGING_SITE_URL` and `STAGING_API_URL`. Review the issue it opens weekly.
11. **Render, Vercel, Resend and WhatsApp**: follow doc 09 (deployment) and doc 08 (WhatsApp).

## Key rotation
- **JWT secrets** (`JWT_ACCESS_SECRET`, `JWT_MFA_SECRET`): generate new ones in 1Password and redeploy. Everyone signs in again; nothing else is affected.
- **`FIELD_ENCRYPTION_KEY`** (patient files and MFA secrets):
  1. Generate a new key.
  2. Move the old one to `FIELD_ENCRYPTION_KEY_PREVIOUS` and set the new one as `FIELD_ENCRYPTION_KEY`, then deploy. Old data still opens; new data uses the new key.
  3. Run `npm run keys:reencrypt` until it reports nothing left on the old key.
  4. Remove `FIELD_ENCRYPTION_KEY_PREVIOUS` everywhere and destroy the old key.

  Never delete the old key before step 3 finishes.
- **Provider keys** (Supabase, Gemini, WhatsApp, Razorpay, Resend, MSG91, Upstash): create the new key, update 1Password and then Render/Vercel, redeploy, and only then revoke the old one.

## Incident response
1. **Detect**: from a security alert, Sentry, a ZAP or Snyk finding, or a report.
2. **Contain** (minutes):
   - Suspend the affected staff account (all its sessions end at once).
   - If needed, revoke every session by rotating the JWT secrets.
   - Turn on Cloudflare "Under Attack" mode, or block the source.
   - Switch off AI with `AI_*_ENABLED=false`.
3. **Investigate**:
   - Run `GET /audit/verify` first, to prove the log is intact.
   - Filter the audit log by actor, patient and `security.*` actions.
   - Look up the request ids in the API logs and Sentry.
4. **Eradicate**: rotate whatever was exposed (see Key rotation), patch, and redeploy through CI.
5. **Recover**: restore from Supabase PITR if data changed, then re-run `db:verify-rls` and the e2e suite.
6. **Notify**: under India's DPDP Act, tell the Data Protection Board and the affected patients without delay when personal data was breached. CERT-In must be told within 6 hours of noticing a reportable incident. Keep a written timeline.
7. **Review**: write a short post-incident note, add a test that would have caught it, and tune the alert thresholds (`SECURITY_THRESHOLDS`).

## Known limits
- The e2e suite needs a running API and a throw-away database, so it isn't in CI yet. Run `npm run verify:e2e` before each release.
- ZAP runs passive baseline scans. An authenticated active scan of staging is the next step.
- Cloudflare's free plan allows only one rate-limit rule; the API's own limits still apply in full.
