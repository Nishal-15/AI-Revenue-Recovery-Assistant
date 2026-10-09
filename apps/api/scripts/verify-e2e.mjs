/**
 * End-to-end verification against a RUNNING API and a REAL PostgreSQL database.
 *
 * Every check is a real HTTP call (plus optional direct database checks) — nothing
 * is mocked. It creates clearly-labelled test data ("E2E …" names, +91 99990… phone
 * numbers, @e2e.test emails), so run it against a development/staging database or a
 * dedicated schema — not against live patient data.
 *
 *   API_URL=http://localhost:4000/api/v1 \
 *   E2E_ADMIN_EMAIL=… E2E_ADMIN_PASSWORD=… [E2E_ADMIN_TOTP_SECRET=…] \
 *   [DATABASE_URL=…  # enables the direct database checks] \
 *   node scripts/verify-e2e.mjs
 *
 * The admin must be a SUPER_ADMIN. If they have not enrolled in MFA yet, the script
 * enrols them and prints nothing secret; if they have, supply E2E_ADMIN_TOTP_SECRET.
 * Requires EMAIL_PROVIDER=console on the API (invite links are returned to the admin).
 * Exit code is non-zero if any check fails.
 */
import { createHmac, randomBytes } from 'node:crypto';

const API = (process.env.API_URL ?? 'http://localhost:4000/api/v1').replace(/\/$/, '');
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD;
if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
  console.error('Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (a Super Admin).');
  process.exit(2);
}

// ── tiny harness ────────────────────────────────────────────────────────────
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}
async function call(method, path, { token, body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  const text = await res.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

// RFC 6238 TOTP (same algorithm as the API) so the script can complete MFA.
function base32Decode(s) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0;
  const out = [];
  for (const c of s.replace(/=+$/, '').toUpperCase()) {
    value = (value << 5) | alphabet.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
function totp(secret, at = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const mac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const o = mac[mac.length - 1] & 0xf;
  const bin = ((mac[o] & 0x7f) << 24) | (mac[o + 1] << 16) | (mac[o + 2] << 8) | mac[o + 3];
  return String(bin % 1_000_000).padStart(6, '0');
}

/** Sign in; completes MFA enrolment or verification as needed. Returns a fully-authenticated token. */
async function signIn(email, password, totpSecret) {
  const r = await call('POST', '/auth/login', { body: { email, password } });
  if (r.status !== 200 && r.status !== 201) throw new Error(`login ${email} → ${r.status} ${JSON.stringify(r.data)}`);
  if (r.data.mfaRequired) {
    if (!totpSecret) throw new Error(`${email} has MFA enabled; provide its TOTP secret`);
    const v = await call('POST', '/auth/mfa/verify', { body: { mfaToken: r.data.mfaToken, code: totp(totpSecret) } });
    if (!v.data?.accessToken) throw new Error(`mfa verify failed ${v.status}`);
    return { token: v.data.accessToken, user: v.data.user };
  }
  return { token: r.data.accessToken, user: r.data.user, enrolmentRequired: !!r.data.user?.mfaEnrollmentRequired };
}
async function enrolMfa(token) {
  const s = await call('POST', '/auth/mfa/setup', { token });
  const e = await call('POST', '/auth/mfa/enable', { token, body: { code: totp(s.data.secret) } });
  return { token: e.data?.accessToken, secret: s.data.secret, status: e.status };
}

const tag = randomBytes(3).toString('hex');
const phone = (n) => `+9199990${tag.replace(/\D/g, '').padEnd(3, '7').slice(0, 3)}${String(n).padStart(3, '0')}`;
const strongPassword = () => `E2e-${randomBytes(9).toString('base64url')}Aa1`;

async function main() {
  console.log(`API: ${API}\n`);

  // ── 0. Health & database ─────────────────────────────────────────────────
  const health = await call('GET', '/health/ready');
  check('Health: database reachable', health.status === 200 && health.data?.database?.ok, `postgres ${health.data?.database?.postgres}, latency ${health.data?.database?.latencyMs}ms`);
  check('Health: migrations applied, none failed', health.data?.database?.migrations?.applied >= 4 && health.data?.database?.migrations?.failed === 0, JSON.stringify(health.data?.database?.migrations));

  // ── 1. Authentication, MFA enforcement ───────────────────────────────────
  const bad = await call('POST', '/auth/login', { body: { email: ADMIN_EMAIL, password: 'definitely-wrong-password-1A' } });
  check('Auth: wrong password rejected (401)', bad.status === 401);

  let admin = await signIn(ADMIN_EMAIL, ADMIN_PASSWORD, process.env.E2E_ADMIN_TOTP_SECRET);
  if (admin.enrolmentRequired) {
    const blocked = await call('GET', '/patients', { token: admin.token });
    check('Auth: staff without MFA cannot open patient data (403)', blocked.status === 403, blocked.data?.message);
    const enrolled = await enrolMfa(admin.token);
    check('Auth: MFA enrolment with a valid TOTP code', !!enrolled.token, `status ${enrolled.status}`);
    admin = { token: enrolled.token };
  }
  const noToken = await call('GET', '/patients');
  check('Auth: protected route without token rejected (401)', noToken.status === 401);

  // ── 2. Patients ──────────────────────────────────────────────────────────
  const year = new Date().getFullYear();
  const pA = await call('POST', '/patients', { token: admin.token, body: { firstName: 'E2E', lastName: `Alpha ${tag}`, phone: phone(1), email: `alpha.${tag}@e2e.test`, gender: 'FEMALE', city: 'E2E City', dateOfBirth: '1990-05-17' } });
  check('Patients: create', pA.status === 201 && pA.data?.id, `status ${pA.status}`);
  check('Patients: backend-generated ID format AF-YYYY-NNNNNN', new RegExp(`^AF-${year}-\\d{6}$`).test(pA.data?.patientCode ?? ''), pA.data?.patientCode);
  const got = await call('GET', `/patients/${pA.data?.id}`, { token: admin.token });
  check('Patients: retrieve by id returns same record', got.status === 200 && got.data?.patientCode === pA.data?.patientCode && got.data?.phone === phone(1));

  const many = await Promise.all(Array.from({ length: 8 }, (_, i) => call('POST', '/patients', { token: admin.token, body: { firstName: 'E2E', lastName: `Burst${i} ${tag}`, phone: phone(10 + i), gender: 'MALE' } })));
  const codes = many.map((r) => r.data?.patientCode).filter(Boolean);
  check('Patients: 8 concurrent registrations all succeed', many.every((r) => r.status === 201), many.map((r) => r.status).join(','));
  check('Patients: concurrent registrations get unique IDs', new Set([...codes, pA.data?.patientCode]).size === codes.length + 1, codes.join(' '));

  // Family members often share one mobile number, so a shared number is allowed — but each person gets their own Patient ID.
  const sharedPhone = await call('POST', '/patients', { token: admin.token, body: { firstName: 'E2E', lastName: `Family ${tag}`, phone: phone(1) } });
  check('Patients: family member sharing a mobile gets a distinct Patient ID', sharedPhone.status === 201 && sharedPhone.data?.patientCode !== pA.data?.patientCode, sharedPhone.data?.patientCode);

  const search = await call('GET', `/patients/search?q=${encodeURIComponent(`Alpha ${tag}`)}`, { token: admin.token });
  check('Patients: search finds the patient', search.status === 200 && search.data?.some?.((p) => p.id === pA.data?.id));
  const byCode = await call('GET', `/patients/search?q=${pA.data?.patientCode}`, { token: admin.token });
  check('Patients: search by Patient ID', byCode.data?.[0]?.id === pA.data?.id);
  const filtered = await call('GET', `/patients?gender=FEMALE&city=E2E%20City`, { token: admin.token });
  check('Patients: filter by gender + city', filtered.status === 200 && filtered.data?.items?.some((p) => p.id === pA.data?.id) && filtered.data.items.every((p) => p.gender === 'FEMALE'));
  const edit = await call('PATCH', `/patients/${pA.data?.id}`, { token: admin.token, body: { city: 'E2E Town', bloodGroup: 'O+' } });
  const afterEdit = await call('GET', `/patients/${pA.data?.id}`, { token: admin.token });
  check('Patients: edit persists', edit.status === 200 && afterEdit.data?.city === 'E2E Town' && afterEdit.data?.bloodGroup === 'O+');
  check('Patients: Patient ID unchanged by edit', afterEdit.data?.patientCode === pA.data?.patientCode);

  // ── 3. Staff & roles ─────────────────────────────────────────────────────
  const services = (await call('GET', '/services')).data ?? [];
  const recPw = strongPassword();
  const inviteRec = await call('POST', '/staff', { token: admin.token, body: { firstName: 'E2E', lastName: `Reception ${tag}`, email: `reception.${tag}@e2e.test`, role: 'RECEPTIONIST' } });
  check('Staff: invite receptionist', inviteRec.status === 201, `status ${inviteRec.status}`);
  const missingDoctorFields = await call('POST', '/staff', { token: admin.token, body: { firstName: 'E2E', lastName: 'NoReg', email: `noreg.${tag}@e2e.test`, role: 'DOCTOR' } });
  check('Staff: doctor invite without registration details rejected (400)', missingDoctorFields.status === 400);
  const inviteDoc = await call('POST', '/staff', {
    token: admin.token,
    body: { firstName: 'E2E', lastName: `Doctor ${tag}`, email: `doctor.${tag}@e2e.test`, role: 'DOCTOR', doctor: { specialization: 'General Dentist', registrationNumber: `E2E-${tag}`, serviceIds: services.slice(0, 2).map((s) => s.id) } },
  });
  check('Staff: invite doctor (creates clinical profile)', inviteDoc.status === 201 && inviteDoc.data?.doctor?.id, `status ${inviteDoc.status}`);
  const windows = await call('GET', `/scheduling/doctors/${inviteDoc.data?.doctor?.id}/windows`, { token: admin.token });
  check('Staff: new doctor has default availability (Mon–Sat + lunch break)', windows.data?.filter?.((w) => w.kind === 'WORK').length === 6 && windows.data.some((w) => w.kind === 'BREAK'));
  const setWin = await call('PUT', `/scheduling/doctors/${inviteDoc.data?.doctor?.id}/windows`, { token: admin.token, body: { windows: [{ dayOfWeek: 1, startMinute: 540, endMinute: 780, kind: 'WORK' }] } });
  check('Staff: doctor availability can be changed', setWin.status === 200 && setWin.data?.length === 1);

  let reception;
  if (!inviteRec.data?.setupLink) {
    check('Staff: invite link available (EMAIL_PROVIDER=console)', false, 'API is not in console email mode; skipping receptionist sign-in checks');
  } else {
    const token = new URL(inviteRec.data.setupLink).searchParams.get('token');
    const reset = await call('POST', '/auth/password/reset', { body: { token, password: recPw } });
    check('Staff: invitee sets password via one-time link', reset.status >= 200 && reset.status < 300, `status ${reset.status}`);
    const reuse = await call('POST', '/auth/password/reset', { body: { token, password: strongPassword() } });
    check('Staff: invite link cannot be reused', reuse.status >= 400);
    const r = await signIn(`reception.${tag}@e2e.test`, recPw);
    const enrolled = await enrolMfa(r.token);
    reception = enrolled.token;
    check('Staff: receptionist signs in and enrols MFA', !!reception);
  }

  // ── 4. Role-based access control ─────────────────────────────────────────
  if (reception) {
    check('RBAC: receptionist can list patients', (await call('GET', '/patients', { token: reception })).status === 200);
    check('RBAC: receptionist cannot manage staff (403)', (await call('GET', '/staff', { token: reception })).status === 403);
    check('RBAC: receptionist cannot read audit log (403)', (await call('GET', '/audit', { token: reception })).status === 403);
    check('RBAC: receptionist cannot create a Super Admin (403)', (await call('POST', '/staff', { token: reception, body: { firstName: 'X', lastName: 'Y', email: `x.${tag}@e2e.test`, role: 'SUPER_ADMIN' } })).status === 403);
    check('RBAC: receptionist cannot view analytics (403)', (await call('GET', '/analytics/dashboard', { token: reception })).status === 403);
  }
  const reg = await call('POST', '/auth/register', {
    body: { firstName: 'E2E', lastName: `Patient ${tag}`, email: `patient.${tag}@e2e.test`, phone: phone(50), dateOfBirth: '1988-02-02', gender: 'OTHER', password: strongPassword(), acceptPrivacyPolicy: true },
  });
  check('Patients: self-registration via portal', reg.status === 201 && reg.data?.user?.role === 'PATIENT', `status ${reg.status}`);
  const patientToken = reg.data?.accessToken;
  if (patientToken) {
    check('RBAC: patient cannot list all patients (403)', (await call('GET', '/patients', { token: patientToken })).status === 403);
    check('RBAC: patient cannot open another patient (403)', (await call('GET', `/patients/${pA.data?.id}`, { token: patientToken })).status === 403);
    check('RBAC: patient can read own profile', (await call('GET', '/me/profile', { token: patientToken })).status === 200);
    check('RBAC: patient cannot read billing reports (403)', (await call('GET', '/billing/outstanding', { token: patientToken })).status === 403);
  }

  // ── 5. Appointments ──────────────────────────────────────────────────────
  const doctors = (await call('GET', '/doctors')).data ?? [];
  const doctor = doctors.find((d) => d.services?.length) ?? doctors[0];
  const service = services.find((s) => doctor?.services?.some((x) => x.service.id === s.id)) ?? services[0];
  const today = new Date().toISOString().slice(0, 10);
  const avail = await call('GET', `/scheduling/availability?serviceId=${service?.id}&doctorId=${doctor?.id}&from=${today}&days=14`);
  const slots = avail.data?.slots ?? [];
  check('Appointments: availability returns open slots', avail.status === 200 && slots.length >= 4, `${slots.length} slots for ${service?.name} / ${doctor?.displayName}`);

  if (slots.length >= 4) {
    const [s1, s2, s3, s4] = [slots[0], slots[Math.floor(slots.length / 3)], slots[Math.floor((2 * slots.length) / 3)], slots[slots.length - 1]];
    const book = (patientId, slot, token = admin.token) => call('POST', '/appointments/staff', { token, body: { patientId, serviceId: service.id, doctorId: slot.doctorId, start: slot.start, source: 'RECEPTION' } });

    const a1 = await book(pA.data.id, s1);
    check('Appointments: staff booking created & confirmed', a1.status === 201 && a1.data?.status === 'CONFIRMED', `status ${a1.status} ${a1.data?.status ?? a1.data?.message}`);
    const clash = await book(many[0].data.id, s1);
    check('Appointments: double booking of the same doctor/time rejected (409)', clash.status === 409, clash.data?.message);

    const race = await Promise.all([book(many[1].data.id, s2), book(many[2].data.id, s2), book(many[3].data.id, s2)]);
    const won = race.filter((r) => r.status === 201).length;
    check('Appointments: 3 concurrent bookings for one slot → exactly 1 succeeds', won === 1, race.map((r) => r.status).join(','));

    const guest = await call('POST', '/appointments', {
      body: { serviceId: service.id, doctorId: s3.doctorId, start: s3.start, consentToContact: true, patient: { firstName: 'E2E', lastName: `Guest ${tag}`, phone: phone(60), email: `guest.${tag}@e2e.test` } },
    });
    check('Appointments: online booking request lands as PENDING', guest.status === 201 && guest.data?.status === 'PENDING', `status ${guest.status} ${guest.data?.status ?? guest.data?.message}`);
    const pending = await call('GET', '/appointments?status=PENDING&pageSize=100', { token: admin.token });
    check('Appointments: pending list includes the request', pending.data?.items?.some((a) => a.id === guest.data?.id));
    const approve = await call('POST', `/appointments/${guest.data?.id}/approve`, { token: admin.token, body: {} });
    check('Appointments: confirm (approve) a request', approve.status === 201 && approve.data?.status === 'CONFIRMED', `status ${approve.status}`);

    const resch = await call('POST', `/appointments/${a1.data?.id}/reschedule`, { token: admin.token, body: { start: s4.start, reason: 'E2E reschedule' } });
    check('Appointments: reschedule to a free slot', (resch.status === 201 || resch.status === 200) && new Date(resch.data?.startsAt).getTime() === new Date(s4.start).getTime(), `status ${resch.status}`);
    const reuseOld = await book(many[4].data.id, s1);
    check('Appointments: original slot is released after reschedule', reuseOld.status === 201, `status ${reuseOld.status}`);
    const cancel = await call('POST', `/appointments/${reuseOld.data?.id}/cancel`, { token: admin.token, body: { reason: 'E2E cancel' } });
    check('Appointments: cancel', cancel.status === 201 && cancel.data?.status === 'CANCELLED', `status ${cancel.status}`);
    const rebook = await book(many[5].data.id, s1);
    check('Appointments: cancelled slot can be booked again', rebook.status === 201);
    if (reception) {
      const recBook = await call('POST', `/appointments/${rebook.data?.id}/cancel`, { token: reception, body: {} });
      check('RBAC: receptionist may cancel appointments', recBook.status === 201);
    }
  }

  // ── 6. Billing ───────────────────────────────────────────────────────────
  const inv = await call('POST', '/billing/invoices', { token: admin.token, body: { patientId: pA.data.id, issue: true, items: [{ description: 'E2E consultation', quantity: 1, unitPricePaise: 150000, gstRate: 0 }, { description: 'E2E whitening', quantity: 1, unitPricePaise: 100000, gstRate: 18 }] } });
  check('Billing: create & issue invoice', inv.status === 201 && inv.data?.number && inv.data?.totalPaise === 268000, `status ${inv.status} no=${inv.data?.number} total=${inv.data?.totalPaise}`);
  const pay = await call('POST', '/billing/payments', { token: admin.token, body: { invoiceId: inv.data?.id, amountPaise: 100000, method: 'UPI', reference: `E2E-${tag}` } });
  check('Billing: record partial payment', pay.status === 201, `status ${pay.status}`);
  const invAfter = await call('GET', `/billing/invoices/${inv.data?.id}`, { token: admin.token });
  check('Billing: invoice becomes PARTIALLY_PAID with correct balance', invAfter.data?.status === 'PARTIALLY_PAID' && invAfter.data.totalPaise - invAfter.data.amountPaidPaise === 168000);
  const over = await call('POST', '/billing/payments', { token: admin.token, body: { invoiceId: inv.data?.id, amountPaise: 999999900, method: 'CASH' } });
  check('Billing: overpayment rejected', over.status >= 400 && over.status < 500, `status ${over.status}`);
  const outstanding = await call('GET', '/billing/outstanding', { token: admin.token });
  check('Billing: outstanding balances include the invoice', outstanding.data?.items?.some((i) => i.id === inv.data?.id && i.balancePaise === 168000));

  // ── 7. Dashboard from the API ────────────────────────────────────────────
  const dash = await call('GET', '/analytics/dashboard?fresh=true', { token: admin.token });
  const allPatients = await call('GET', '/patients?pageSize=1', { token: admin.token });
  const allPending = await call('GET', `/appointments?status=PENDING&from=${today}&pageSize=1`, { token: admin.token });
  check('Dashboard: loads from API', dash.status === 200 && dash.data?.kpis);
  check('Dashboard: total patients matches database', dash.data?.kpis?.totalPatients === allPatients.data?.total, `${dash.data?.kpis?.totalPatients} vs ${allPatients.data?.total}`);
  check('Dashboard: outstanding matches billing', dash.data?.kpis?.outstandingPaise === outstanding.data?.totalPaise, `${dash.data?.kpis?.outstandingPaise} vs ${outstanding.data?.totalPaise}`);
  check('Dashboard: pending confirmations is a live count', typeof dash.data?.kpis?.pendingApprovals === 'number' && dash.data.kpis.pendingApprovals <= (allPending.data?.total ?? 0) + 0, `${dash.data?.kpis?.pendingApprovals}`);

  // ── 8. Notifications are honest ──────────────────────────────────────────
  await new Promise((r) => setTimeout(r, 1500));
  const notes = await call('GET', '/notifications?take=200', { token: admin.token });
  const wa = (notes.data ?? []).filter((n) => n.channel === 'WHATSAPP');
  check('Notifications: appointment messages recorded', wa.length > 0, `${wa.length} WhatsApp rows`);
  const waStatuses = [...new Set(wa.map((n) => n.status))].join(',');
  check('Notifications: no fake "SENT" without a configured provider', process.env.WHATSAPP_CONFIGURED === 'true' || wa.every((n) => n.status !== 'SENT' && n.status !== 'DELIVERED'), waStatuses);

  // ── 9. Audit trail ───────────────────────────────────────────────────────
  const audit = await call('GET', '/audit?pageSize=50', { token: admin.token });
  check('Audit: actions are logged', audit.data?.items?.some((a) => a.action === 'patient.create' || a.action?.startsWith('patient')), `${audit.data?.total} entries`);
  const verify = await call('GET', '/audit/verify', { token: admin.token });
  check('Audit: hash chain verifies', verify.data?.ok === true, JSON.stringify(verify.data));

  // ── 10. Direct database checks (optional) ────────────────────────────────
  if (process.env.DATABASE_URL) {
    const { PrismaClient } = await import('@prisma/client');
    const prisma = new PrismaClient();
    try {
      const idx = await prisma.$queryRawUnsafe(`SELECT indexdef FROM pg_indexes WHERE tablename = 'patients' AND indexname = 'patients_patientCode_key'`);
      check('Database: unique index on Patient ID', /CREATE UNIQUE INDEX/.test(idx[0]?.indexdef ?? ''), idx[0]?.indexdef);
      // ON CONFLICT only works against a real unique index; 0 rows inserted proves the duplicate was refused.
      const probe = await prisma.$queryRawUnsafe(
        `INSERT INTO patients (id, "patientCode", "firstName", "lastName", phone, "updatedAt") VALUES ($1, $2, 'E2E', 'Dup code', $3, now()) ON CONFLICT ("patientCode") DO NOTHING RETURNING id`,
        `e2e_dup_${tag}`,
        pA.data.patientCode,
        phone(99),
      );
      check('Database: inserting a duplicate Patient ID is refused', probe.length === 0, `${probe.length} rows inserted`);
      const total = await prisma.patient.count({ where: { patientCode: pA.data.patientCode } });
      check('Database: exactly one patient holds the ID', total === 1, `${total}`);
      const c = await prisma.$queryRawUnsafe(`SELECT conname FROM pg_constraint WHERE conname = 'appointments_no_overlap' AND contype = 'x'`);
      check('Database: overlap exclusion constraint present', c.length === 1);
      const rls = await prisma.$queryRawUnsafe(`SELECT count(*) FILTER (WHERE NOT rowsecurity)::int AS off FROM pg_tables WHERE schemaname = 'public'`);
      check('Database: row-level security enabled on every table', rls[0].off === 0, `${rls[0].off} tables without RLS`);
      const anon = await prisma.$queryRawUnsafe(`SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AS present`);
      if (anon[0].present) {
        const priv = await prisma.$queryRawUnsafe(`SELECT has_table_privilege('anon', 'public.patients', 'SELECT') AS can_read`);
        check('Database (Supabase): Data API role "anon" cannot read patients', priv[0].can_read === false);
      }
    } finally {
      await prisma.$disconnect();
    }
  }

  // ── 11. Rate limiting (last: it locks this IP out of /auth/login for a minute) ─
  let limited = false;
  for (let i = 0; i < 8 && !limited; i++) limited = (await call('POST', '/auth/login', { body: { email: `nobody.${tag}@e2e.test`, password: 'Wrong-password-123' } })).status === 429;
  check('Security: login is rate limited (429)', limited);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) {
    console.log('Failed:\n' + failed.map((f) => `  - ${f.name}`).join('\n'));
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error('Verification aborted:', e.message);
  process.exitCode = 1;
});
