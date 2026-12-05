# 2 · API architecture

NestJS 11 modular monolith, two processes from one image:

| Process | Entry | Responsibilities |
|---|---|---|
| **api** | `src/main.ts` | HTTP (REST under `/api/v1`), SSE admin feed, webhooks |
| **worker** | `src/worker.ts` | BullMQ consumers (WhatsApp/SMS/email delivery, reminders), cron jobs (retention, EMI ageing, model retraining, stale-request alerts) |

Interactive docs (non-production): `GET /api/docs` (Swagger).

## Request pipeline

```mermaid
flowchart LR
  C[Client] --> CF[Cloudflare WAF/CDN] --> ALB[ALB + AWS WAF] --> NG[Nginx rate limits]
  NG --> MW[request-id · helmet · CORS · body limit]
  MW --> TG[ThrottlerGuard<br/>Redis-backed] --> AG[JwtAuthGuard<br/>MFA gate] --> PG[PermissionsGuard<br/>RBAC]
  PG --> ZP[ZodPipe<br/>shared schemas] --> H[Controller → Service] --> DB[(Postgres)]
  H --> AI[AuditInterceptor<br/>hash-chained log]
  H -. domain events .-> L[NotificationsListener] --> Q[(BullMQ / Redis)] --> W[Worker → providers]
```

- **Validation**: request bodies/queries are parsed with the same Zod schemas the web forms use (`packages/shared/src/schemas.ts`); unknown keys are stripped.
- **AuthZ**: role → permission map in `packages/shared/src/rbac.ts`; object-level checks (`assertPatientAccess`) stop patients from reading others' data by id.
- **Errors**: one envelope `{ statusCode, code, message, requestId, issues? }`; Prisma/constraint errors are mapped (e.g. exclusion violation → `409 SLOT_TAKEN`), stack traces never leave the server.
- **Audit**: every PHI read and every mutation is decorated with `@Audit(...)`.

## Modules

| Module | Path | Highlights |
|---|---|---|
| auth | `modules/auth` | argon2id, lockout, TOTP MFA (RFC 6238, own impl), refresh rotation with reuse detection |
| users (staff) | `modules/users` | invite flow, role/status changes revoke sessions, MFA reset, shifts |
| patients & records | `modules/patients` | AF-ID allocation, EHR CRUD, SOAP notes + addenda, odontogram, global clinical search |
| catalog | `modules/catalog` | services & doctors (public read, admin write) |
| scheduling | `modules/scheduling` | calendar loader, slot holds, availability, AI insights, schedule admin |
| appointments | `modules/appointments` | booking, approval state machine, reschedule/cancel rules, check-in, waiting room |
| treatment | `modules/treatment` | treatment plans with GST estimates, e-signature acceptance, prescriptions + PDF |
| files | `modules/files` | presigned POST, magic-byte + SHA-256 verification, ClamAV/GuardDuty scanning, 5-min downloads |
| billing | `modules/billing` | GST invoices, FY numbering, payments, Razorpay orders/webhooks, refunds, EMI, ageing, reports |
| notifications | `modules/notifications` | templates, channel matrix, BullMQ producer/consumer, reminders, WhatsApp webhook, SSE |
| analytics | `modules/analytics` | dashboard KPIs, funnel, utilisation, cohorts, treatment performance, marketing ROI (5-min Redis cache) |
| ai | `modules/ai` | Gemini website concierge and patient-portal booking assistant (function calling) + marketing studio (JSON output) |
| portal | `modules/portal` | `/me/*` patient self-service, consents, export, erasure request |
| cms | `modules/cms` | blog/testimonials/gallery (consent-gated), contact → lead, campaigns |
| audit | `modules/audit` | list + chain verification |
| health | `modules/health` | liveness / readiness |

## Endpoint catalogue (abridged)

| Method & path | Who | Purpose |
|---|---|---|
| `POST /auth/login` · `/auth/mfa/verify` · `/auth/refresh` · `/auth/logout` | public / any | Session lifecycle |
| `POST /auth/register` | public | Patient sign-up → Patient ID |
| `POST /auth/mfa/setup` · `/auth/mfa/enable` | staff (MFA-pending allowed) | TOTP enrolment, recovery codes |
| `GET /services` · `/doctors` · `/doctors/:slug` | public | Catalogue |
| `GET /scheduling/availability?serviceId&doctorId&from&days&preference` | public | Ranked slots + nearest alternatives |
| `POST /scheduling/holds` | public | 5-minute soft reservation |
| `POST /appointments` | public / patient | Booking request → `PENDING` |
| `POST /appointments/staff` | `appointment:create` | Front-desk booking (auto-confirmed) |
| `POST /appointments/:id/approve` · `reject` | `appointment:approve` | Approval workflow |
| `POST /appointments/:id/reschedule` · `cancel` | staff or owning patient | With cut-off rules |
| `POST /appointments/:id/check-in` · `start` · `complete` · `no-show` | front desk / clinical | Day-of-visit flow |
| `GET /scheduling/insights?date=` | `appointment:read` | Idle gaps, utilisation, high no-show risk |
| `GET /waiting-room` · `PATCH /waiting-room/:id` · `GET /waiting-room/display` | staff / public display | Queue |
| `GET /patients/search?q=` · `GET /search?q=` | `patient:search` | Fuzzy patient + clinical search |
| `GET/PATCH /patients/:id` · `/timeline` · `/export` | `patient:read` / `record:read` | EHR |
| `POST /patients/:id/notes` · `/diagnoses` · `/chart` · `/allergies` · `/medications` | clinical | Record writes |
| `POST /patients/:id/treatment-plans` · `POST /treatment-plans/:id/propose|accept` | doctor / patient | Plans & e-signature |
| `POST /patients/:id/prescriptions` | `prescription:write` | Rx + PDF + patient notification |
| `POST /files/uploads` → S3 → `POST /files/:id/confirm` · `GET /files/:id/download` | `file:upload` / owners | Secure files |
| `POST /billing/invoices` · `/from-plan/:planId` · `/:id/issue|void` · `GET /:id/pdf` | finance | GST invoices |
| `POST /billing/payments` · `/invoices/:id/online-order` · `/payments/verify` · `/webhooks/razorpay` | front desk / patient / Razorpay | Payments |
| `POST /billing/refunds` · `/emi-plans` · `GET /outstanding` · `/reports/financial` | finance | Money ops |
| `GET /analytics/dashboard?from&to` | `analytics:read` | Admin dashboard |
| `POST /ai/receptionist` | public (20/min) | AI concierge |
| `POST /ai/marketing/generate` · `GET/PATCH /ai/marketing/drafts` | `marketing:ai` | Content studio |
| `GET /me/dashboard` · `/appointments` · `/consents` · `/export` · `PATCH /me/profile` · `POST /me/erasure-request` | patient | Portal |
| `GET/POST /webhooks/whatsapp` · `POST /files/scan-result` | Meta / GuardDuty relay (HMAC) | Inbound events |
| `GET /admin/events` (SSE) | staff | Live alerts |
| `GET /audit` · `/audit/verify` | `audit:read` | Audit |

## Rate limits (defence in depth)

| Layer | Auth | Booking | AI | Default |
|---|---|---|---|---|
| Cloudflare | 20/min/IP → block 10 min | 40/min → challenge | 40/min → challenge | DDoS always on |
| AWS WAF | 100 / 5 min / IP on `/api/v1/auth/` | — | — | managed rule sets |
| Nginx | 10 r/min burst 5 | 30 r/min | 30 r/min | 20 r/s |
| NestJS Throttler (Redis) | login 5/min, MFA 10/min, reset 3/15 min | 8 / 10 min | 20/min | 120/min |

## AI services (Google Gemini, budget tier)

- Model `gemini-3.5-flash-lite` (env `GEMINI_MODEL`), `@google/genai` SDK, one shared client (`modules/ai/gemini.client.ts`). Budget controls: flash-lite tier, temperature ≤ 0.3, 800-token reply cap, only the last 8 turns re-sent per request (long chats don't grow in cost), identical system prompt and tool list on every call (Gemini implicit caching). Patient chats need a paid-tier project; production refuses to start with AI on until `AI_DATA_PROCESSING_AGREEMENT=true`.
- **Receptionist** (website concierge): append-only function-calling loop (model turns stored exactly as returned, so Gemini's thought signatures come back unchanged). Tools: `list_services`, `find_available_slots`, `request_booking`, `lookup_appointment`, `reschedule_appointment`, `save_callback_request`, `escalate_to_staff`. Every tool input is Zod-validated; identity is verified by reference + mobile before revealing anything; bookings require explicit consent and still land as `PENDING`.
- **Patient portal booking assistant** (`POST /ai/portal-assistant`, patients only, 20/min; switch: `AI_PORTAL_ASSISTANT_ENABLED`): the same append-only tool loop, acting as the signed-in patient — no identity check. Tools: `list_services`, `check_availability` (free days × morning/afternoon/evening), `request_visit`, `my_bookings`, `accept_offered_time`, `ask_for_other_times`, `cancel_booking`, `escalate_to_staff`. Every tool calls the same services as the portal forms, so the visit-request limits, the 4-hour change cut-off and ownership checks all apply. Closed JSON-schema tool parameters, validated again with Zod; conversations stored with `channel = 'portal'` and the patient's id, and only that patient can continue one. Shown on **Request a visit** above the form.
- **Marketing**: Gemini JSON output against a JSON Schema generated from the Zod schema, validated with Zod (social posts, SEO blog, campaign plan); DCI advertising rules in the system prompt; drafts always need human review, blog drafts enter the CMS as `IN_REVIEW`.
- **Scheduling AI** (no LLM): explainable scoring + logistic no-show model in `packages/shared/src/scheduling`.
