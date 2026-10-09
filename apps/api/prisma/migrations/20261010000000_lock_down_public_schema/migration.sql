-- Defence in depth for hosted Postgres (Supabase in particular).
--
-- Supabase auto-exposes the `public` schema through its REST "Data API" to the
-- `anon` and `authenticated` roles, whose keys are designed to be public.
-- Dental OS never uses that API: the NestJS backend connects as the table owner.
-- So:
--   1. Row-level security is enabled on every table, with NO policies: other
--      roles see nothing. The owner (the app's connection) bypasses RLS, so the
--      application is unaffected.
--   2. All privileges are revoked from anon/authenticated (when those roles exist),
--      including on objects created by future migrations.
-- On plain Postgres/Neon this is harmless (no such roles; owner bypasses RLS).

DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', r);
    END IF;
  END LOOP;
END $$;
