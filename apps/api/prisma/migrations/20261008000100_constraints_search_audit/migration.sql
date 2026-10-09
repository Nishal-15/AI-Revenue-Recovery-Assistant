-- ════════════════════════════════════════════════════════════════════════════
-- Objects Prisma's schema language can't express.
-- ════════════════════════════════════════════════════════════════════════════

-- 1. Double-booking backstop ─────────────────────────────────────────────────
-- The application checks availability inside a Redis lock; this exclusion
-- constraint guarantees that, even under a race or a bug, two active
-- appointments for the same doctor can never overlap in time.
ALTER TABLE "appointments"
  ADD CONSTRAINT "appointments_no_overlap"
  EXCLUDE USING gist (
    "doctorId" WITH =,
    tstzrange("startsAt", "endsAt", '[)') WITH &&
  )
  WHERE ("status" IN ('PENDING', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'));

ALTER TABLE "appointments"
  ADD CONSTRAINT "appointments_valid_range" CHECK ("endsAt" > "startsAt");

ALTER TABLE "time_blocks"
  ADD CONSTRAINT "time_blocks_valid_range" CHECK ("endsAt" > "startsAt");

ALTER TABLE "schedule_windows"
  ADD CONSTRAINT "schedule_windows_valid" CHECK ("dayOfWeek" BETWEEN 0 AND 6 AND "startMinute" >= 0 AND "endMinute" <= 1440 AND "endMinute" > "startMinute");

ALTER TABLE "opening_hours"
  ADD CONSTRAINT "opening_hours_valid" CHECK ("dayOfWeek" BETWEEN 0 AND 6 AND "startMinute" >= 0 AND "endMinute" <= 1440 AND "endMinute" > "startMinute");

-- Money can never go negative.
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_amounts_non_negative"
  CHECK ("totalPaise" >= 0 AND "amountPaidPaise" >= 0 AND "amountRefundedPaise" >= 0 AND "amountPaidPaise" <= "totalPaise");
ALTER TABLE "payments" ADD CONSTRAINT "payments_positive" CHECK ("amountPaise" > 0);
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_positive" CHECK ("amountPaise" > 0);

-- 2. Search ──────────────────────────────────────────────────────────────────
-- Generated tsvector columns stay in sync automatically.
ALTER TABLE "patients" DROP COLUMN "searchVector";
ALTER TABLE "patients" ADD COLUMN "searchVector" tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('simple', coalesce("firstName", '') || ' ' || coalesce("lastName", '')), 'A') ||
  setweight(to_tsvector('simple', coalesce("patientCode", '') || ' ' || coalesce("phone", '') || ' ' || coalesce("email"::text, '')), 'B') ||
  setweight(to_tsvector('simple', coalesce("city", '')), 'C')
) STORED;
CREATE INDEX "patients_search_idx" ON "patients" USING gin ("searchVector");
-- Trigram index for typo-tolerant name lookup ("Priyanka" vs "Priyanaka").
CREATE INDEX "patients_name_trgm_idx" ON "patients" USING gin (("firstName" || ' ' || "lastName") gin_trgm_ops);
CREATE INDEX "patients_phone_trgm_idx" ON "patients" USING gin ("phone" gin_trgm_ops);

ALTER TABLE "clinical_notes" DROP COLUMN "searchVector";
ALTER TABLE "clinical_notes" ADD COLUMN "searchVector" tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('english', coalesce("assessment", '')), 'A') ||
  setweight(to_tsvector('english', coalesce("plan", '')), 'B') ||
  setweight(to_tsvector('english', coalesce("subjective", '') || ' ' || coalesce("objective", '')), 'C')
) STORED;
CREATE INDEX "clinical_notes_search_idx" ON "clinical_notes" USING gin ("searchVector");

CREATE INDEX "diagnoses_description_trgm_idx" ON "diagnoses" USING gin ("description" gin_trgm_ops);
CREATE INDEX "prescription_items_drug_trgm_idx" ON "prescription_items" USING gin ("drug" gin_trgm_ops);
CREATE INDEX "medical_files_name_trgm_idx" ON "medical_files" USING gin ("fileName" gin_trgm_ops);

-- 3. Immutable audit trail ───────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION audit_logs_block_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only (attempted %)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_no_update BEFORE UPDATE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_logs_block_mutation();
CREATE TRIGGER audit_logs_no_delete BEFORE DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_logs_block_mutation();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_block_mutation();

-- Signed clinical notes are immutable at the database level too.
CREATE OR REPLACE FUNCTION clinical_notes_protect_signed() RETURNS trigger AS $$
BEGIN
  IF OLD."signedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'signed clinical notes cannot be modified; add an addendum' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD; -- returning NULL here would silently cancel the delete
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER clinical_notes_signed_guard BEFORE UPDATE OR DELETE ON "clinical_notes"
  FOR EACH ROW EXECUTE FUNCTION clinical_notes_protect_signed();

-- 4. Least-privilege runtime role (run once per environment; see docs/09-security.md)
-- The API connects as `aesthetiq_app`, which owns nothing and cannot DDL.
-- DO $$ BEGIN
--   CREATE ROLE aesthetiq_app LOGIN PASSWORD :'app_password';
-- EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- GRANT USAGE ON SCHEMA public TO aesthetiq_app;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO aesthetiq_app;
-- REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM aesthetiq_app;
-- GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO aesthetiq_app;
