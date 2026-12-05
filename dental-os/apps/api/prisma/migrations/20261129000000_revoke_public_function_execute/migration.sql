-- Least privilege for functions in the public schema.
--
-- Postgres grants EXECUTE on every new function to the PUBLIC pseudo-role, so the Supabase API roles
-- (anon, authenticated) inherited EXECUTE on the Dental OS trigger functions
-- (clinical_notes_protect_signed, audit_logs_block_mutation). Trigger functions can't be called
-- directly, but nothing outside the database owner needs EXECUTE on anything here: the API connects
-- as the owner. Found by `npm run db:verify-rls`.
-- Functions that belong to extensions (pg_trgm, btree_gist, …) are left alone.

DO $$
DECLARE f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f.sig);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM anon', f.sig);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM authenticated', f.sig);
    END IF;
  END LOOP;
END $$;

-- Functions created by later migrations start without EXECUTE for PUBLIC.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
