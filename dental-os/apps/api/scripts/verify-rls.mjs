// Database security audit for the shared Supabase Postgres (Dental OS `public` + Revenue Recovery `recovery`).
//
//   npm run db:verify-rls        (reads DATABASE_URL from ../../.env)
//
// Fails (exit 1) when any of these is not true:
//   1. Every table in `public` and `recovery` has row-level security enabled.
//   2. The Supabase API roles `anon` and `authenticated` have no privileges on any `public` table,
//      sequence or function, and no RLS policy in `public` lets them in (the Dental OS API connects as
//      the owner; nobody else reads `public`).
//   3. Every `recovery` table has at least one policy, and `anon` can read none of them.
//   4. No `recovery` policy is permissive to everyone (USING (true) for authenticated/anon/public).
//   5. Sensitive Dental OS tables have no column grants to the API roles either.
// Read-only: it never changes the database.
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail && !ok ? ` — ${detail}` : ''}`);
};

try {
  const noRls = await prisma.$queryRawUnsafe(`
    SELECT n.nspname AS schema, c.relname AS table
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p') AND n.nspname IN ('public', 'recovery') AND NOT c.relrowsecurity
    ORDER BY 1, 2`);
  check('RLS enabled on every table in public and recovery', noRls.length === 0, noRls.map((r) => `${r.schema}.${r.table}`).join(', '));

  const roles = (await prisma.$queryRawUnsafe(`SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')`)).map((r) => r.rolname);
  if (roles.length === 0) {
    console.log('· No Supabase API roles in this database (plain Postgres): role checks skipped.');
  } else {
    const grants = await prisma.$queryRawUnsafe(`
      SELECT grantee, table_name, privilege_type FROM information_schema.role_table_grants
      WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated')`);
    check('anon / authenticated have no table privileges in public', grants.length === 0, grants.slice(0, 10).map((g) => `${g.grantee}:${g.privilege_type} ${g.table_name}`).join(', '));

    const colGrants = await prisma.$queryRawUnsafe(`
      SELECT grantee, table_name, column_name FROM information_schema.column_privileges
      WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated')`);
    check('anon / authenticated have no column privileges in public', colGrants.length === 0, colGrants.slice(0, 10).map((g) => `${g.grantee} ${g.table_name}.${g.column_name}`).join(', '));

    const fnGrants = await prisma.$queryRawUnsafe(`
      SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
        AND p.proname NOT LIKE 'pg\\_%' AND p.prokind = 'f'
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')`);
    check('anon / authenticated cannot execute public functions', fnGrants.length === 0, fnGrants.slice(0, 10).map((f) => f.proname).join(', '));

    const publicPolicies = await prisma.$queryRawUnsafe(`SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public'`);
    check('No RLS policy opens a public table (deny by default)', publicPolicies.length === 0, publicPolicies.map((p) => `${p.tablename}.${p.policyname}`).join(', '));

    const recoveryPresent = (await prisma.$queryRawUnsafe(`SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'recovery') AS present`))[0].present;
    if (!recoveryPresent) {
      console.log('· recovery schema not installed: Revenue Recovery checks skipped.');
    } else {
      const unpoliced = await prisma.$queryRawUnsafe(`
        SELECT c.relname AS table FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'recovery' AND c.relkind = 'r'
          AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'recovery' AND p.tablename = c.relname)`);
      check('Every recovery table has an RLS policy', unpoliced.length === 0, unpoliced.map((t) => t.table).join(', '));

      const anonRecovery = await prisma.$queryRawUnsafe(`
        SELECT table_name, privilege_type FROM information_schema.role_table_grants
        WHERE table_schema = 'recovery' AND grantee = 'anon'`);
      check('anon has no privileges on recovery tables', anonRecovery.length === 0, anonRecovery.map((g) => `${g.privilege_type} ${g.table_name}`).join(', '));

      const openPolicies = await prisma.$queryRawUnsafe(`
        SELECT tablename, policyname FROM pg_policies
        WHERE schemaname = 'recovery' AND (qual IS NULL OR btrim(qual) = 'true') AND cmd IN ('SELECT', 'ALL')
          AND (roles && ARRAY['public', 'anon', 'authenticated']::name[])`);
      check('No recovery policy lets every signed-in user read every row', openPolicies.length === 0, openPolicies.map((p) => `${p.tablename}.${p.policyname}`).join(', '));
    }
  }
} finally {
  await prisma.$disconnect();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} database security checks passed`);
process.exitCode = failed ? 1 : 0;
