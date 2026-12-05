# 1 · Database schema

PostgreSQL 16 via Prisma 6. Source of truth: [`apps/api/prisma/schema.prisma`](../apps/api/prisma/schema.prisma) (≈45 models).
Migrations: [`prisma/migrations`](../apps/api/prisma/migrations) — `…_init` is generated from the schema;
`…_constraints_search_audit` adds what Prisma can't express.

## Conventions

| Rule | Why |
|---|---|
| `cuid()` string ids; `@@map` snake_case tables | Non-enumerable ids in URLs; SQL-friendly table names |
| Money is **integer paise** (`…Paise Int`) | No float drift in GST maths |
| Every instant is **`timestamptz`** (`@db.Timestamptz(3)`); calendar days are `@db.Date` | Unambiguous UTC storage; clinic-local conversion uses `AT TIME ZONE 'Asia/Kolkata'` |
| PHI tables carry `deletedAt` (soft delete) | Clinical records have statutory retention; purge is a reviewed admin action |
| Encrypted columns end in `Enc` (`mfaSecretEnc`) | AES-256-GCM at the application layer on top of RDS/KMS encryption |

## Entity relationships (core)

```mermaid
erDiagram
  User ||--o| Patient : "portal login"
  User ||--o| Doctor : "clinician profile"
  User ||--o{ Session : "refresh-token family"
  User ||--o{ AuditLog : actor
  Patient ||--o{ Appointment : books
  Doctor ||--o{ Appointment : attends
  Service ||--o{ Appointment : "type of visit"
  Doctor }o--o{ Service : "DoctorService"
  Doctor ||--o{ ScheduleWindow : "WORK / BREAK"
  Doctor ||--o{ TimeBlock : "leave, emergency"
  Doctor ||--o{ Holiday : leave
  Appointment ||--o{ AppointmentEvent : "status history"
  Appointment ||--o| WaitingRoomEntry : "check-in token"
  Patient ||--o| MedicalHistory : has
  Patient ||--o| DentalHistory : has
  Patient ||--o{ Allergy : has
  Patient ||--o{ Medication : takes
  Patient ||--o{ ClinicalNote : "SOAP"
  Patient ||--o{ Diagnosis : has
  Patient ||--o{ DentalChartEntry : odontogram
  Patient ||--o{ TreatmentPlan : has
  TreatmentPlan ||--o{ TreatmentPlanItem : phases
  Patient ||--o{ Prescription : receives
  Prescription ||--o{ PrescriptionItem : lines
  Patient ||--o{ MedicalFile : "X-rays, photos, reports"
  Patient ||--o{ ConsentRecord : signs
  ConsentTemplate ||--o{ ConsentRecord : versioned
  Patient ||--o{ Invoice : billed
  Invoice ||--o{ InvoiceItem : lines
  Invoice ||--o{ Payment : settled
  Payment ||--o{ Refund : reversed
  Invoice ||--o| EmiPlan : financed
  EmiPlan ||--o{ EmiInstallment : schedule
  Patient ||--o{ Notification : "WhatsApp/SMS/email trail"
  Campaign ||--o{ Lead : attributes
  Lead ||--o| Patient : converts
```

## Domains → tables

| Domain | Tables |
|---|---|
| Identity & access | `users`, `sessions`, `password_resets`, `staff_profiles`, `staff_shifts` |
| Clinic configuration | `clinic_settings`, `opening_hours`, `services`, `doctors`, `doctor_services`, `schedule_windows`, `time_blocks`, `holidays` |
| Patients & EHR | `patient_sequences`, `patients`, `medical_histories`, `dental_histories`, `allergies`, `medications`, `clinical_notes`, `diagnoses`, `dental_chart_entries`, `medical_files` |
| Scheduling | `appointments`, `appointment_events`, `waiting_room_entries` |
| Treatment | `treatment_plans`, `treatment_plan_items`, `prescriptions`, `prescription_items` |
| Consent | `consent_templates` (versioned, body hash), `consent_records` |
| Billing | `invoice_sequences`, `invoices`, `invoice_items`, `payments`, `refunds`, `emi_plans`, `emi_installments` |
| Messaging | `notifications` (one row per channel per message, idempotency `dedupeKey`) |
| Marketing & CMS | `campaigns`, `leads`, `blog_posts`, `testimonials`, `gallery_cases`, `marketing_drafts`, `contact_messages` |
| AI | `ai_conversations` (receptionist transcripts, 90-day retention) |
| Audit | `audit_logs` (append-only, hash-chained) |

## Invariants enforced by the database

Verified against a real Postgres engine (see "Verification" in the README):

| Invariant | Mechanism |
|---|---|
| A doctor can't have two overlapping active appointments | `EXCLUDE USING gist ("doctorId" WITH =, tstzrange("startsAt","endsAt") WITH &&) WHERE status IN (PENDING, CONFIRMED, CHECKED_IN, IN_PROGRESS)` |
| Patient IDs `AF-YYYY-NNNNNN` are unique & gap-free per year | `patient_sequences` + atomic `INSERT … ON CONFLICT DO UPDATE … RETURNING` |
| GST invoice numbers are consecutive per financial year | `invoice_sequences` keyed by FY label (`2627`) |
| Audit log can't be edited or deleted | `BEFORE UPDATE/DELETE/TRUNCATE` triggers raise; hash chain detects superuser tampering |
| Signed clinical notes are immutable | trigger on `clinical_notes`; corrections are addenda (`addendumToId`) |
| Money can't go negative / over-pay | `CHECK` constraints on invoices, payments, refunds |
| Search stays in sync with data | `GENERATED ALWAYS AS (…) STORED` tsvector columns + GIN; `pg_trgm` GIN for typo-tolerant names/drugs/files |
