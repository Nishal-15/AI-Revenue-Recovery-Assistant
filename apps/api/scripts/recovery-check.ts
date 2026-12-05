/**
 * Revenue Recovery connection check — run after adding the Supabase keys to .env:
 *
 *   npm run recovery:check
 *
 * Read-only. Checks, in order:
 *   1. SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY are set and belong to the same
 *      project as DATABASE_URL;
 *   2. the publishable (anon) key is accepted by Supabase;
 *   3. the secret (service role) key is accepted by Supabase Auth's admin API;
 *   4. the Data API exposes the `recovery` schema;
 *   5. public sign-ups are switched off;
 *   6. the recovery tables and the Dental OS-linked clinic exist in the database.
 * Prints what to fix for anything that fails. Never prints a key.
 */
import '../src/config/load-env';
import { PrismaClient } from '@prisma/client';

const results: { name: string; ok: boolean; fix?: string }[] = [];
const check = (name: string, ok: boolean, fix?: string) => {
  results.push({ name, ok, fix });
  console.log(`${ok ? '✓' : '✗'} ${name}${!ok && fix ? `\n    → ${fix}` : ''}`);
};

async function main() {
  const url = (process.env.SUPABASE_URL ?? '').replace(/\/$/, '');
  const anon = process.env.SUPABASE_ANON_KEY ?? '';
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  const ref = /postgres\.([a-z0-9]+)[:@]/.exec(process.env.DATABASE_URL ?? '')?.[1];

  check('SUPABASE_URL is set', !!url, 'Add SUPABASE_URL=https://<project-ref>.supabase.co to .env');
  check('SUPABASE_URL is the same project as DATABASE_URL', !!url && !!ref && url.includes(ref), `Use https://${ref ?? '<project-ref>'}.supabase.co`);
  check('SUPABASE_ANON_KEY is set', anon.length > 20, 'Supabase → Project Settings → API Keys → Publishable key (or Legacy: anon)');
  check('SUPABASE_SERVICE_ROLE_KEY is set', secret.length > 20, 'Supabase → Project Settings → API Keys → Secret key (or Legacy: service_role)');
  check('The two keys are different', !anon || anon !== secret, 'SUPABASE_ANON_KEY must be the publishable key and SUPABASE_SERVICE_ROLE_KEY the secret key');

  if (url && anon.length > 20) {
    const settings = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: anon } });
    check('Supabase accepts the publishable key', settings.ok, `Supabase answered ${settings.status}: copy the publishable key again`);
    if (settings.ok) {
      const s = (await settings.json()) as { disable_signup?: boolean };
      check('Public sign-ups are off', s.disable_signup === true, 'Supabase → Authentication → Sign In / Providers → turn off "Allow new users to sign up"');
    }
    const rest = await fetch(`${url}/rest/v1/clinics?select=id&limit=1`, { headers: { apikey: anon, 'Accept-Profile': 'recovery' } });
    const body = await rest.text();
    const notExposed = /schema must be one of|PGRST106|Invalid schema/i.test(body);
    check('The Data API exposes the recovery schema', !notExposed && rest.status !== 404, 'Supabase → Project Settings → Data API: turn it on and set Exposed schemas to "recovery"');
  }

  if (url && secret.length > 20) {
    const admin = await fetch(`${url}/auth/v1/admin/users?page=1&per_page=1`, {
      headers: { apikey: secret, ...(secret.startsWith('eyJ') ? { authorization: `Bearer ${secret}` } : {}) },
    });
    check('Supabase accepts the secret key (admin access)', admin.ok, `Supabase answered ${admin.status}: copy the secret key again (not the publishable one)`);
  }

  const prisma = new PrismaClient();
  try {
    const [r] = await prisma.$queryRawUnsafe<{ tables: boolean; linked: number }[]>(`
      SELECT to_regclass('recovery.clinics') IS NOT NULL AS tables,
             (SELECT count(*)::int FROM recovery.clinics WHERE dental_os_linked) AS linked`);
    check('Revenue Recovery tables are in the database', !!r?.tables, 'Run revenue-recovery/supabase/setup_all_in_one.sql in the Supabase SQL Editor');
    check('The Dental OS clinic is linked', (r?.linked ?? 0) === 1, 'Open Revenue recovery once as Super Admin (it links the clinic)');
  } catch (err) {
    console.log(`    (database check failed: ${err instanceof Error ? err.message.split(/\r?\n/).pop() : String(err)})`);
    check('Revenue Recovery tables are in the database', false, 'Run revenue-recovery/supabase/setup_all_in_one.sql in the Supabase SQL Editor');
  } finally {
    await prisma.$disconnect();
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(failed ? `\n${failed} item(s) to fix — then restart 4-start-full.bat` : '\nAll set: restart 4-start-full.bat and open Revenue recovery.');
  process.exitCode = failed ? 1 : 0;
}

void main();
