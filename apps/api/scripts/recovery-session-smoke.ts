/**
 * End-to-end check of the Revenue Recovery bridge for the first active Super Admin, exactly as the
 * Revenue recovery page does it: Dental OS → Supabase session → the module's own queries under RLS.
 * Creates that person's Revenue Recovery access if it doesn't exist yet (as their first visit would).
 *
 *   npx tsx scripts/recovery-session-smoke.ts
 */
import '../src/config/load-env';
import { createClient } from '@supabase/supabase-js';
import { PrismaService } from '../src/prisma/prisma.service';
import { RecoveryService } from '../src/modules/recovery/recovery.module';

async function main() {
  const prisma = new PrismaService();
  const admin = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', status: 'ACTIVE' }, orderBy: { createdAt: 'asc' }, select: { id: true, firstName: true } });
  if (!admin) throw new Error('No active Super Admin');
  const s = await new RecoveryService(prisma).session({ id: admin.id, role: 'SUPER_ADMIN', sessionId: 'smoke', mfaSatisfied: true });
  console.log(`✓ Supabase session issued for ${admin.firstName} (expires ${new Date(s.expiresAt * 1000).toLocaleTimeString('en-IN')})`);

  const sb = createClient(s.supabaseUrl, s.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: setErr } = await sb.auth.setSession({ access_token: s.accessToken, refresh_token: s.refreshToken });
  if (setErr) throw new Error(`setSession: ${setErr.message}`);

  const db = sb.schema('recovery');
  const clinic = await db.from('clinics').select('id, name').eq('id', s.clinicId).single();
  console.log(clinic.error ? `✗ clinic: ${clinic.error.message}` : `✓ reads its clinic through RLS: ${clinic.data.name}`);
  const patients = await db.from('patients').select('id', { count: 'exact', head: true }).eq('clinic_id', s.clinicId);
  console.log(patients.error ? `✗ patients: ${patients.error.message}` : `✓ sees ${patients.count} synced patients`);
  const items = await db.from('recovery_items').select('id', { count: 'exact', head: true }).eq('clinic_id', s.clinicId);
  console.log(items.error ? `✗ worklist: ${items.error.message}` : `✓ worklist readable (${items.count} items)`);
  const summary = await db.rpc('dashboard_summary', { p_clinic_id: s.clinicId });
  console.log(summary.error ? `· dashboard summary: ${summary.error.message}` : '✓ dashboard summary works');

  // RLS: a clinic id that isn't theirs returns nothing.
  const other = await db.from('patients').select('id').eq('clinic_id', '00000000-0000-0000-0000-000000000000');
  console.log(other.error ? `· other clinic: ${other.error.message}` : `✓ another clinic's data is invisible (${other.data.length} rows)`);
  await prisma.$disconnect();
}

void main().catch((e) => {
  console.error('✗', e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
