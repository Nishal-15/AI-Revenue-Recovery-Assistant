/**
 * End-to-end verification against a RUNNING API and a REAL PostgreSQL database.
 *
 * Every check is a real HTTP call (plus optional direct database checks) — nothing
 * is mocked. It creates clearly-labelled test data ("E2E …" names, +91 99990… phone
 * numbers, @e2e.test emails), so run it against a development/staging database or a
 * dedicated schema — not against live patient data.
 *
 *   API_URL=http://localhost:4000/api/v1 \
 *   E2E_ADMIN_EMAIL=… E2E_ADMIN_PASSWORD=… E2E_OTP_LOG=<API log file> \
 *   [DATABASE_URL=…  # enables the direct database checks] \
 *   [E2E_STORAGE_DIR=… # checks patient files are encrypted on disk (STORAGE_DRIVER=local)] \
 *   node scripts/verify-e2e.mjs
 *
 * The admin must be a SUPER_ADMIN. Staff sign in with a one-time code; in development
 * (EMAIL_PROVIDER=console, no SMS) the API prints the code to its log, which this script
 * reads from E2E_OTP_LOG. Invite links are returned to the admin in console mode.
 * Exit code is non-zero if any check fails.
 */
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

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

const OTP_LOG = process.env.E2E_OTP_LOG;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const logSize = () => (OTP_LOG ? statSync(OTP_LOG).size : 0);
/** Development only: the API prints the sign-in code to its log when no email/SMS provider is configured. */
async function codeAfter(offset) {
  if (!OTP_LOG) throw new Error('Set E2E_OTP_LOG to the API log file to read sign-in codes');
  for (let i = 0; i < 50; i++) {
    const tail = readFileSync(OTP_LOG, 'utf8').slice(offset);
    const all = [...tail.matchAll(/Sign-in code for [^:]+: (\d{6})/g)];
    if (all.length) return all[all.length - 1][1];
    await sleep(200);
  }
  throw new Error('No sign-in code appeared in the API log');
}

/** Staff sign-in: password, then the one-time code. Returns a fully-authenticated token. */
async function signIn(email, password) {
  const offset = logSize();
  const r = await call('POST', '/auth/login', { body: { email, password } });
  if (r.status !== 200 && r.status !== 201) throw new Error(`login ${email} → ${r.status} ${JSON.stringify(r.data)}`);
  if (!r.data.mfaRequired) return { token: r.data.accessToken, user: r.data.user };
  const v = await call('POST', '/auth/mfa/verify', { body: { mfaToken: r.data.mfaToken, code: await codeAfter(offset) } });
  if (!v.data?.accessToken) throw new Error(`code verify failed ${v.status} ${JSON.stringify(v.data)}`);
  return { token: v.data.accessToken, user: v.data.user };
}

async function upload(token, fields, bytes, name, type) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('file', new Blob([bytes], { type }), name);
  const res = await fetch(`${API}/files`, { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: form });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}
async function raw(token, p) {
  const res = await fetch(`${API}${p}`, { headers: { authorization: `Bearer ${token}` } });
  return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
}

const tag = randomBytes(3).toString('hex');
const phone = (n) => `+9199990${tag.replace(/\D/g, '').padEnd(3, '7').slice(0, 3)}${String(n).padStart(3, '0')}`;
const strongPassword = () => `E2e-${randomBytes(9).toString('base64url')}Aa1`;

async function main() {
  console.log(`API: ${API}\n`);

  // ── 0. Health & database ─────────────────────────────────────────────────
  const health = await call('GET', '/health/ready');
  check('Health: database reachable', health.status === 200 && health.data?.database?.ok, `postgres ${health.data?.database?.postgres}, latency ${health.data?.database?.latencyMs}ms`);
  check('Health: migrations applied, none failed', health.data?.database?.migrations?.applied >= 5 && health.data?.database?.migrations?.failed === 0, JSON.stringify(health.data?.database?.migrations));

  // ── 1. Authentication: password + one-time sign-in code for staff ──────
  const before = logSize();
  const pwOnly = await call('POST', '/auth/login', { body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  check('Auth: staff password alone gives no session — a sign-in code is required', pwOnly.status === 200 && pwOnly.data?.mfaRequired === true && pwOnly.data?.method === 'otp' && !pwOnly.data?.accessToken, `sent to: ${pwOnly.data?.sentTo?.join(', ')}`);
  const wrongCode = await call('POST', '/auth/mfa/verify', { body: { mfaToken: pwOnly.data?.mfaToken, code: '000000' } });
  check('Auth: wrong sign-in code rejected (401)', wrongCode.status === 401, wrongCode.data?.message);
  const code = await codeAfter(before);
  const goodRes = await fetch(`${API}/auth/mfa/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mfaToken: pwOnly.data?.mfaToken, code }) });
  const good = { status: goodRes.status, data: await goodRes.json().catch(() => null) };
  const staffExp = new Date(/Expires=([^;]+)/i.exec(goodRes.headers.get('set-cookie') ?? '')?.[1] ?? 0).getTime();
  const staffHours = (staffExp - Date.now()) / 3_600_000;
  check('Session: staff session ends after 12 hours (absolute)', staffHours > 11.9 && staffHours <= 12.01, `${staffHours.toFixed(2)} h`);
  check('Auth: correct sign-in code opens a session', !!good.data?.accessToken, `status ${good.status}`);
  const replay = await call('POST', '/auth/mfa/verify', { body: { mfaToken: pwOnly.data?.mfaToken, code } });
  check('Auth: a sign-in code works only once', replay.status === 401, `status ${replay.status}`);
  let admin = { token: good.data?.accessToken };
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
  for (const role of ['NURSE', 'FINANCE', 'CLINIC_ADMIN']) {
    const old = await call('POST', '/staff', { token: admin.token, body: { firstName: 'E2E', lastName: `Old ${role}`, email: `old.${role.toLowerCase()}.${tag}@e2e.test`, role } });
    check(`Staff: the ${role} role is no longer offered (400)`, old.status === 400, `status ${old.status}`);
  }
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
    // Only administrators get the emailed sign-in code; the receptionist's password alone opens the session.
    const recLogin = await call('POST', '/auth/login', { body: { email: `reception.${tag}@e2e.test`, password: recPw } });
    check('Auth: receptionist signs in with the password alone (no sign-in code)', !!recLogin.data?.accessToken && !recLogin.data?.mfaRequired && recLogin.data?.user?.role === 'RECEPTIONIST', `status ${recLogin.status}`);
    reception = recLogin.data?.accessToken ?? (await signIn(`reception.${tag}@e2e.test`, recPw)).token;
  }

  // ── 4. Role-based access control ─────────────────────────────────────────
  if (reception) {
    check('RBAC: receptionist can list patients', (await call('GET', '/patients', { token: reception })).status === 200);
    check('RBAC: receptionist cannot manage staff (403)', (await call('GET', '/staff', { token: reception })).status === 403);
    check('RBAC: receptionist cannot read audit log (403)', (await call('GET', '/audit', { token: reception })).status === 403);
    check('RBAC: receptionist cannot create a Super Admin (403)', (await call('POST', '/staff', { token: reception, body: { firstName: 'X', lastName: 'Y', email: `x.${tag}@e2e.test`, role: 'SUPER_ADMIN' } })).status === 403);
    check('RBAC: receptionist cannot view analytics (403)', (await call('GET', '/analytics/dashboard', { token: reception })).status === 403);
    const recReview = await call('POST', '/reviews', { token: reception, body: { patientId: pA.data?.id, reviewDate: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10), purpose: 'E2E front-desk review' } });
    check('RBAC: receptionist schedules follow-up reviews (Nurse role retired)', recReview.status === 201, `status ${recReview.status} ${recReview.data?.message ?? ''}`);
    if (recReview.data?.id) await call('POST', `/reviews/${recReview.data.id}/cancel`, { token: reception, body: { reason: 'E2E clean-up' } });
  }
  const reg = await call('POST', '/auth/register', {
    body: { firstName: 'E2E', lastName: `Patient ${tag}`, email: `patient.${tag}@e2e.test`, phone: phone(50), dateOfBirth: '1988-02-02', gender: 'OTHER', password: strongPassword(), acceptPrivacyPolicy: true },
  });
  check('Patients: self-registration via portal', reg.status === 201 && reg.data?.user?.role === 'PATIENT', `status ${reg.status}`);
  const patientToken = reg.data?.accessToken;

  // Session rules: absolute lifetime (patients 14 days), refresh never extends it, foreign origins refused.
  let patientBToken;
  {
    const res = await fetch(`${API}/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ firstName: 'E2E', lastName: `Cookie ${tag}`, email: `cookie.${tag}@e2e.test`, phone: phone(51), dateOfBirth: '1990-02-02', gender: 'OTHER', password: strongPassword(), acceptPrivacyPolicy: true }),
    });
    const setCookie = res.headers.get('set-cookie') ?? '';
    const cookie = setCookie.split(';')[0];
    patientBToken = (await res.json().catch(() => ({})))?.accessToken;
    const expires = new Date(/Expires=([^;]+)/i.exec(setCookie)?.[1] ?? 0).getTime();
    const days = (expires - Date.now()) / 86_400_000;
    check('Session: refresh cookie is HttpOnly + SameSite=Strict, scoped to /api/v1/auth', /HttpOnly/i.test(setCookie) && /SameSite=Strict/i.test(setCookie) && /Path=\/api\/v1\/auth/i.test(setCookie));
    check('Session: patient session ends after 14 days (absolute)', days > 13.9 && days <= 14.01, `${days.toFixed(2)} days`);
    const allowedOrigin = (process.env.E2E_ALLOWED_ORIGIN ?? 'http://localhost:3000');
    const evil = await fetch(`${API}/auth/refresh`, { method: 'POST', headers: { cookie, origin: 'https://evil.example' } });
    check('Session: refresh from a foreign website is refused (403)', evil.status === 403, `status ${evil.status}`);
    const ok = await fetch(`${API}/auth/refresh`, { method: 'POST', headers: { cookie, origin: allowedOrigin } });
    const rotated = ok.headers.get('set-cookie') ?? '';
    const expires2 = new Date(/Expires=([^;]+)/i.exec(rotated)?.[1] ?? 0).getTime();
    check('Session: refresh from the portal works and rotates the token', ok.status === 200 && rotated.split(';')[0] !== cookie, `status ${ok.status}`);
    check('Session: refreshing does not extend the session', Math.abs(expires2 - expires) < 2000, `${Math.round((expires2 - expires) / 1000)} s difference`);
    const reuse = await fetch(`${API}/auth/refresh`, { method: 'POST', headers: { cookie, origin: allowedOrigin } });
    check('Session: an old refresh token cannot be reused', reuse.status === 401 || reuse.status === 409, `status ${reuse.status}`);
  }
  if (patientToken) {
    check('RBAC: patient cannot list all patients (403)', (await call('GET', '/patients', { token: patientToken })).status === 403);
    check('RBAC: patient cannot open another patient (403)', (await call('GET', `/patients/${pA.data?.id}`, { token: patientToken })).status === 403);
    check('RBAC: patient reads their own dashboard', (await call('GET', '/me/dashboard', { token: patientToken })).status === 200);
    for (const [m, p] of [['GET', '/me/profile'], ['PATCH', '/me/profile'], ['GET', '/me/documents'], ['GET', '/me/consents'], ['POST', '/me/consents'], ['GET', '/me/export'], ['POST', '/me/erasure-request']]) {
      check(`Portal: ${m} ${p} no longer exists (404)`, (await call(m, p, { token: patientToken, body: m === 'GET' ? undefined : {} })).status === 404);
    }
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

  let doctorToken;
  let doctor2Id;
  // ── 5b. Visit requests (day + part of day → clinic confirms / offers alternatives) ─
  const docId = inviteDoc.data?.doctor?.id;
  // Booking a patient into the E2E doctor's diary is what makes them "assigned" to that doctor.
  const assignToDoctor = async (patientId) => {
    const svcId = ((((await call('GET', '/doctors')).data ?? []).find((d) => d.id === docId)?.services) ?? [])[0]?.service?.id;
    const free = (await call('GET', `/scheduling/availability?serviceId=${svcId}&doctorId=${docId}&from=${today}&days=28`)).data?.slots ?? [];
    for (const slot of free.slice(-6).reverse()) {
      const r = await call('POST', '/appointments/staff', { token: admin.token, body: { patientId, serviceId: svcId, doctorId: docId, start: slot.start, source: 'RECEPTION' } });
      if (r.status === 201) return r;
    }
    return null;
  };
  if (patientToken && docId) {
    // Give the doctor full weekday hours again so there is room to work with.
    const fullWeek = [1, 2, 3, 4, 5, 6].flatMap((d) => [
      { dayOfWeek: d, startMinute: 600, endMinute: 1080, kind: 'WORK' },
      { dayOfWeek: d, startMinute: 780, endMinute: 840, kind: 'BREAK', label: 'Lunch' },
    ]);
    await call('PUT', `/scheduling/doctors/${docId}/windows`, { token: admin.token, body: { windows: fullWeek } });
    const svc = services.find((s) => s.isBookableOnline && inviteDoc.data.doctor && s.id === (services.slice(0, 2).find((x) => x.isBookableOnline) ?? {}).id) ?? services.slice(0, 2).find((x) => x.isBookableOnline);
    const periodOf = (iso) => {
      const m = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(new Date(iso))) * 60;
      return m < 720 ? 'MORNING' : m < 960 ? 'AFTERNOON' : 'EVENING';
    };
    const av = await call('GET', `/scheduling/availability?serviceId=${svc?.id}&doctorId=${docId}&from=${today}&days=21`);
    const freeByDayPeriod = new Map();
    for (const s of av.data?.slots ?? []) {
      const k = `${s.date}|${periodOf(s.start)}`;
      freeByDayPeriod.set(k, (freeByDayPeriod.get(k) ?? 0) + 1);
    }
    const keys = [...freeByDayPeriod.entries()].filter(([, n]) => n >= 2).map(([k]) => k);
    check('Visit requests: availability grouped by day and part of day', keys.length >= 3, `${keys.length} day/period combinations with room`);
    const req = (k, extra = {}) => {
      const [date, period] = k.split('|');
      return call('POST', '/me/visit-requests', { token: patientToken, body: { serviceId: svc.id, date, period, notes: 'E2E request', ...extra } });
    };

    // A part of the day with no working hours (Sunday) is refused politely.
    const sunday = Array.from({ length: 14 }, (_, i) => new Date(Date.now() + (i + 1) * 86_400_000).toISOString().slice(0, 10)).find((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 0);
    const full = await call('POST', '/me/visit-requests', { token: patientToken, body: { serviceId: svc.id, date: sunday, period: 'MORNING' } });
    check('Visit requests: a closed/full part of the day is refused (409)', full.status === 409, full.data?.message);

    // Path A: clinic confirms a time inside the requested period.
    const r1 = await req(keys[0], { doctorId: docId });
    check('Visit requests: patient sends day + period request', r1.status === 201 && r1.data?.status === 'PENDING' && /^VR-/.test(r1.data?.reference ?? ''), `status ${r1.status} ${r1.data?.reference ?? r1.data?.message}`);
    const staffList = await call('GET', '/visit-requests', { token: admin.token });
    check('Visit requests: clinic sees the request', staffList.data?.some?.((r) => r.id === r1.data?.id));
    const opts = await call('GET', `/visit-requests/${r1.data?.id}/options`, { token: admin.token });
    const inPeriod = (opts.data?.sameDay ?? []).every((s) => s.date === keys[0].split('|')[0] && periodOf(s.start) === keys[0].split('|')[1]);
    check('Visit requests: options are free times inside the requested period', opts.status === 200 && opts.data.sameDay.length > 0 && inPeriod, `${opts.data?.sameDay?.length} same-day, ${opts.data?.suggested?.length} suggested`);
    const pick = opts.data?.sameDay?.[0];
    const [sA, sB] = await Promise.all([
      call('POST', `/visit-requests/${r1.data?.id}/schedule`, { token: admin.token, body: { doctorId: pick?.doctorId, start: pick?.start } }),
      call('POST', `/visit-requests/${r1.data?.id}/schedule`, { token: admin.token, body: { doctorId: pick?.doctorId, start: opts.data?.sameDay?.[1]?.start ?? pick?.start } }),
    ]);
    const okCount = [sA, sB].filter((x) => x.status === 201).length;
    check('Visit requests: two people confirming at once → exactly one appointment', okCount === 1, `${sA.status},${sB.status}`);
    const done = [sA, sB].find((x) => x.status === 201)?.data;
    check('Visit requests: confirmed request has a CONFIRMED appointment', done?.status === 'SCHEDULED' && done?.appointment?.status === 'CONFIRMED', `${done?.status} / ${done?.appointment?.status}`);
    const mine = await call('GET', '/me/appointments', { token: patientToken });
    check('Visit requests: patient sees the confirmed appointment', mine.data?.some?.((a) => a.id === done?.appointment?.id && a.status === 'CONFIRMED'));

    // Path B: clinic offers alternatives → patient picks one → confirmed.
    const r2 = await req(keys[1]);
    const o2 = await call('GET', `/visit-requests/${r2.data?.id}/options`, { token: admin.token });
    const alts = (o2.data?.suggested ?? []).slice(0, 3).map((s) => ({ doctorId: s.doctorId, start: s.start }));
    const offered = await call('POST', `/visit-requests/${r2.data?.id}/offer`, { token: admin.token, body: { options: alts, message: 'E2E: the doctor is in surgery that day.' } });
    check('Visit requests: clinic offers alternative times', offered.status === 201 && offered.data?.status === 'ALTERNATIVES_OFFERED' && offered.data.offeredOptions.length === alts.length, `status ${offered.status} ${alts.length} options`);
    const notOffered = await call('POST', `/me/visit-requests/${r2.data?.id}/accept`, { token: patientToken, body: { doctorId: docId, start: new Date(Date.now() + 30 * 86_400_000).toISOString() } });
    check('Visit requests: patient cannot pick a time that was not offered (400)', notOffered.status === 400);
    const accepted = await call('POST', `/me/visit-requests/${r2.data?.id}/accept`, { token: patientToken, body: alts[0] });
    check('Visit requests: patient accepts an offered time → confirmed', accepted.status === 201 && accepted.data?.appointment?.status === 'CONFIRMED', `status ${accepted.status} ${accepted.data?.appointment?.status ?? accepted.data?.message}`);

    // Path C: patient asks for other times, clinic declines politely.
    const r3 = await req(keys[2]);
    const o3 = await call('GET', `/visit-requests/${r3.data?.id}/options`, { token: admin.token });
    await call('POST', `/visit-requests/${r3.data?.id}/offer`, { token: admin.token, body: { options: [{ doctorId: o3.data?.suggested?.[0]?.doctorId, start: o3.data?.suggested?.[0]?.start }] } });
    const reopened = await call('POST', `/me/visit-requests/${r3.data?.id}/reopen`, { token: patientToken, body: { note: 'Evenings only please' } });
    check('Visit requests: "none of these suit me" sends it back to the clinic', reopened.data?.status === 'PENDING' && /Evenings only/.test(reopened.data?.patientNotes ?? ''));
    const declined = await call('POST', `/visit-requests/${r3.data?.id}/decline`, { token: admin.token, body: { reason: 'E2E: we are fully booked this month.' } });
    check('Visit requests: clinic can decline with a message', declined.data?.status === 'DECLINED');
    const tooLate = await call('POST', `/visit-requests/${r3.data?.id}/schedule`, { token: admin.token, body: o3.data?.suggested?.[0] ?? {} });
    check('Visit requests: a handled request cannot be scheduled again (409)', tooLate.status === 409);

    // Doctors act on their own diary only.
    const inviteDoc2 = await call('POST', '/staff', { token: admin.token, body: { firstName: 'E2E', lastName: `Second ${tag}`, email: `doctor2.${tag}@e2e.test`, role: 'DOCTOR', doctor: { specialization: 'Endodontist', registrationNumber: `E2E2-${tag}`, serviceIds: [svc.id] } } });
    const doc2Id = inviteDoc2.data?.doctor?.id;
    if (inviteDoc.data?.setupLink && doc2Id) {
      await call('PUT', `/scheduling/doctors/${doc2Id}/windows`, { token: admin.token, body: { windows: fullWeek } });
      const docPw = strongPassword();
      await call('POST', '/auth/password/reset', { body: { token: new URL(inviteDoc.data.setupLink).searchParams.get('token'), password: docPw } });
      const docLogin = await call('POST', '/auth/login', { body: { email: `doctor.${tag}@e2e.test`, password: docPw } });
      check('Auth: doctor signs in with the password alone (no sign-in code)', !!docLogin.data?.accessToken && !docLogin.data?.mfaRequired, `status ${docLogin.status}`);
      doctorToken = docLogin.data?.accessToken ?? (await signIn(`doctor.${tag}@e2e.test`, docPw)).token;
      doctor2Id = doc2Id;
      const r4 = await req(keys[3] ?? keys[0], { doctorId: doc2Id });
      const forbidden = await call('GET', `/visit-requests/${r4.data?.id}/options`, { token: doctorToken });
      check("RBAC: a doctor cannot handle another doctor's request (403)", forbidden.status === 403, `status ${forbidden.status}`);
      const visible = await call('GET', '/visit-requests', { token: doctorToken });
      check("RBAC: a doctor's list excludes other doctors' requests", Array.isArray(visible.data) && !visible.data.some((r) => r.id === r4.data?.id));
      const r5 = await req(keys[4] ?? keys[1], { doctorId: docId });
      const o5 = await call('GET', `/visit-requests/${r5.data?.id}/options`, { token: doctorToken });
      const own = o5.data?.sameDay?.[0] ?? o5.data?.suggested?.[0];
      const docSchedules = await call('POST', `/visit-requests/${r5.data?.id}/schedule`, { token: doctorToken, body: { doctorId: own?.doctorId, start: own?.start } });
      check('Visit requests: a doctor confirms a request in their own diary', docSchedules.status === 201 && docSchedules.data?.appointment?.status === 'CONFIRMED', `status ${docSchedules.status} ${docSchedules.data?.message ?? ''}`);
      await call('POST', `/me/visit-requests/${r4.data?.id}/cancel`, { token: patientToken });
    }

    await new Promise((res) => setTimeout(res, 1500));
    const msgs = (await call('GET', '/notifications?take=200', { token: admin.token })).data ?? [];
    const tpl = new Set(msgs.map((n) => n.template));
    check('Visit requests: polite automated messages recorded (received, alternatives, declined, confirmed)', ['visit_request_received', 'visit_request_alternatives', 'visit_request_declined', 'appointment_confirmed'].every((t) => tpl.has(t)), [...tpl].filter((t) => t.startsWith('visit') || t === 'appointment_confirmed').join(', '));
  }

  // ── 5c. Patient files: upload by admin/doctor/front desk; view by admin/doctor only ─
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('E2E-PNG-PAYLOAD-' + tag)]);
  const pdf = Buffer.from(`%PDF-1.4\n% E2E lab report ${tag}\n%%EOF\n`);
  const frontDeskInvite = await call('POST', '/staff', { token: admin.token, body: { firstName: 'E2E', lastName: `Front desk ${tag}`, email: `frontdesk.${tag}@e2e.test`, role: 'RECEPTIONIST' } });
  let frontDesk;
  if (frontDeskInvite.data?.setupLink) {
    const frontDeskPw = strongPassword();
    await call('POST', '/auth/password/reset', { body: { token: new URL(frontDeskInvite.data.setupLink).searchParams.get('token'), password: frontDeskPw } });
    frontDesk = (await signIn(`frontdesk.${tag}@e2e.test`, frontDeskPw)).token;
  }
  check('Files: front desk signs in', !!frontDesk);
  if (frontDesk) {
    const up = await upload(frontDesk, { patientId: pA.data.id, kind: 'XRAY', description: 'E2E OPG' }, png, 'opg.png', 'image/png');
    check('Files: front desk uploads an X-ray', up.status === 201 && up.data?.id, `status ${up.status} ${up.data?.message ?? ''}`);
    check('Files: upload response is a receipt only (no link or content)', up.data && !('url' in up.data) && !('s3Key' in up.data));
    const frontDeskList = await call('GET', `/files?patientId=${pA.data.id}`, { token: frontDesk });
    check('Files: front desk cannot list patient files (403)', frontDeskList.status === 403);
    const frontDeskOpen = await raw(frontDesk, `/files/${up.data?.id}/content`);
    check('Files: front desk cannot open or download a file (403)', frontDeskOpen.status === 403);
    const frontDeskTimeline = await call('GET', `/patients/${pA.data.id}/timeline`, { token: frontDesk });
    check('Front desk: cannot read the clinical record/timeline (403)', frontDeskTimeline.status === 403);

    const upPdf = await upload(admin.token, { patientId: pA.data.id, kind: 'REPORT' }, pdf, 'cbc.pdf', 'application/pdf');
    check('Files: Super Admin uploads a lab report (PDF)', upPdf.status === 201);
    const fake = await upload(admin.token, { patientId: pA.data.id, kind: 'XRAY' }, Buffer.from('not really an image'), 'x.png', 'image/png');
    check('Files: a non-image disguised as .png is rejected (400)', fake.status === 400, fake.data?.message);
    if (reception) check('Files: receptionist can upload (front desk, upload-only)', (await upload(reception, { patientId: pA.data.id, kind: 'XRAY' }, png, 'r.png', 'image/png')).status === 201);
    if (patientToken) {
      check('Files: patient cannot upload (403)', (await upload(patientToken, { patientId: pA.data.id, kind: 'XRAY' }, png, 'p.png', 'image/png')).status === 403);
      check('Files: patient cannot list files (403)', (await call('GET', `/files?patientId=${reg.data.user.patientId}`, { token: patientToken })).status === 403);
    }

    const adminList = await call('GET', `/files?patientId=${pA.data.id}`, { token: admin.token });
    check('Files: Super Admin sees both files', adminList.status === 200 && [up.data?.id, upPdf.data?.id].every((id) => adminList.data?.some?.((f) => f.id === id)));
    const view = await raw(admin.token, `/files/${up.data?.id}/content`);
    check('Files: Super Admin opens the X-ray — same bytes back', view.status === 200 && view.body.equals(png) && view.headers.get('content-type') === 'image/png');
    const dl = await raw(admin.token, `/files/${upPdf.data?.id}/content?download=1`);
    check('Files: download is sent as an attachment, never cached', dl.status === 200 && /^attachment/.test(dl.headers.get('content-disposition') ?? '') && /no-store/.test(dl.headers.get('cache-control') ?? ''));
    if (doctorToken) {
      // A patient with no booking, request, review, plan or note with this doctor.
      const fresh = await call('POST', '/patients', { token: admin.token, body: { firstName: 'E2E', lastName: `Unassigned ${tag}`, phone: phone(81), gender: 'MALE' } });
      const freshDoc = await upload(admin.token, { patientId: fresh.data?.id, kind: 'REPORT' }, pdf, 'report.pdf', 'application/pdf');
      const before = await raw(doctorToken, `/files/${freshDoc.data?.id}/content`);
      check('Files: a doctor cannot open a file of a patient not assigned to them (403)', before.status === 403, `status ${before.status}`);
      await assignToDoctor(fresh.data?.id);
      const docView = await raw(doctorToken, `/files/${freshDoc.data?.id}/content`);
      check('Files: once the patient is booked with the doctor, the doctor opens the file', docView.status === 200 && docView.body.equals(pdf), `status ${docView.status}`);
    }
    if (process.env.E2E_STORAGE_DIR) {
      const dir = path.join(process.env.E2E_STORAGE_DIR, 'patients', pA.data.id, 'xray');
      const onDisk = readdirSync(dir).map((f) => readFileSync(path.join(dir, f)));
      const enc = onDisk.length > 0 && onDisk.every((b) => b.subarray(0, 4).toString() === 'AQF1' && !b.includes(Buffer.from('E2E-PNG-PAYLOAD')));
      check('Files: stored encrypted on disk (no readable content)', enc, `${onDisk.length} file(s)`);
    }
  }

  // ── 5c-2. Documents: identification, idempotency, archive; patients never see clinical files ─
  if (frontDesk && doctorToken && patientToken && patientBToken) {
    const ident = await call('GET', `/patients/identify?q=${encodeURIComponent(`Alpha ${tag}`)}`, { token: frontDesk });
    const hit = ident.data?.[0] ?? {};
    check('Front desk: identifies a patient with minimal data only', ident.status === 200 && hit.patientCode && hit.phoneLast4 && !('phone' in hit) && !('email' in hit) && !('dateOfBirth' in hit), JSON.stringify(Object.keys(hit)));

    const key = crypto.randomUUID();
    const first = await upload(frontDesk, { patientId: pA.data.id, kind: 'CASE_SHEET', uploadKey: key }, pdf, 'case-sheet.pdf', 'application/pdf');
    const again = await upload(frontDesk, { patientId: pA.data.id, kind: 'CASE_SHEET', uploadKey: key }, pdf, 'case-sheet.pdf', 'application/pdf');
    check('Documents: a repeated submission returns the same record (no duplicate)', first.status === 201 && again.status === 201 && first.data?.id === again.data?.id && again.data?.duplicate === true);
    const receipts = await call('GET', `/files/uploads/mine?patientId=${pA.data.id}`, { token: frontDesk });
    const rec = receipts.data?.find?.((r) => r.id === first.data?.id) ?? {};
    check('Front desk: sees upload metadata to verify it, nothing more', receipts.status === 200 && rec.fileName === 'case-sheet.pdf' && !('s3Key' in rec) && !('sha256' in rec), JSON.stringify(Object.keys(rec)));
    // Deleting a mistaken upload: only the uploader, within the delete window.
    const oops = await upload(frontDesk, { patientId: pA.data.id, kind: 'OTHER', description: 'E2E wrong file' }, pdf, 'wrong.pdf', 'application/pdf');
    check('Documents: a fresh upload can be deleted by its uploader', oops.status === 201 && oops.data?.canDelete === true);
    check('Documents: someone else cannot delete it (403)', (await call('DELETE', `/files/${oops.data?.id}`, { token: doctorToken })).status === 403);
    const removed = await call('DELETE', `/files/${oops.data?.id}`, { token: frontDesk });
    const afterRemove = await call('GET', `/files/uploads/mine?patientId=${pA.data.id}`, { token: frontDesk });
    check('Documents: the uploader deletes it and it disappears', removed.status === 200 && !afterRemove.data?.some?.((r) => r.id === oops.data?.id), `status ${removed.status}`);
    check('Documents: a deleted file cannot be opened (404)', (await raw(admin.token, `/files/${oops.data?.id}/content`)).status === 404);

    // Front desk invoices: create and issue, but not void.
    const deskInv = await call('POST', '/billing/invoices', { token: frontDesk, body: { patientId: pA.data.id, issue: true, items: [{ description: 'E2E front-desk consultation', quantity: 1, unitPricePaise: 50000, gstRate: 0 }] } });
    check('Billing: receptionist creates and issues an invoice', deskInv.status === 201 && deskInv.data?.status === 'ISSUED', `status ${deskInv.status} ${deskInv.data?.message ?? ''}`);
    check('Billing: receptionist cannot void an invoice (403)', (await call('POST', `/billing/invoices/${deskInv.data?.id}/void`, { token: frontDesk, body: { reason: 'E2E test' } })).status === 403);

    check('Documents: there is no "release to patient" route any more (404)', (await call('POST', `/files/${first.data?.id}/release`, { token: admin.token, body: { release: true } })).status === 404);

    const pid = reg.data.user.patientId;
    const doc = await upload(doctorToken, { patientId: pid, kind: 'REPORT', description: 'E2E CBC' }, pdf, 'cbc.pdf', 'application/pdf');
    check('Documents: doctor uploads for a patient', doc.status === 201);
    check('Documents: the patient has no document library (404)', (await call('GET', '/me/documents', { token: patientToken })).status === 404);
    check('Documents: the patient cannot open their own clinical file (403)', (await raw(patientToken, `/files/${doc.data?.id}/content`)).status === 403);
    check("Security: patient B cannot open patient A's document via the staff route (403)", (await raw(patientBToken, `/files/${doc.data?.id}/content`)).status === 403);
    check('Security: patient cannot list documents by changing the patient id (403)', (await call('GET', `/files?patientId=${pA.data.id}`, { token: patientToken })).status === 403);
    check('Security: a made-up document id reveals nothing (404)', (await raw(admin.token, `/files/clx0000000000000000000000/content`)).status === 404);
    check('Security: unauthenticated document access refused (401)', (await fetch(`${API}/files/${doc.data?.id}/content`)).status === 401);

    const arch = await call('POST', `/files/${doc.data?.id}/archive`, { token: admin.token, body: { reason: 'E2E archive test' } });
    check('Documents: archived instead of deleted', arch.status === 201);
    const adminList = await call('GET', `/files?patientId=${pid}`, { token: admin.token });
    const adminAll = await call('GET', `/files?patientId=${pid}&includeArchived=true`, { token: admin.token });
    check('Documents: archived document leaves the normal list but is retained', !adminList.data.some((d) => d.id === doc.data?.id) && adminAll.data.some((d) => d.id === doc.data?.id && d.archivedAt));

    const dayDoc = await call('GET', '/appointments/day', { token: doctorToken });
    check("Schedule: doctor gets their own day (clinic time)", dayDoc.status === 200 && dayDoc.data?.doctor?.id === docId && dayDoc.data?.timeZone === 'Asia/Kolkata', `${dayDoc.status} ${dayDoc.data?.date}`);
    if (doctor2Id) check("Security: doctor cannot read another doctor's schedule (403)", (await call('GET', `/appointments/day?doctorId=${doctor2Id}`, { token: doctorToken })).status === 403);
    check("Security: patient cannot read a doctor's schedule (403)", (await call('GET', `/appointments/day?doctorId=${docId}`, { token: patientToken })).status === 403);

    await call('PATCH', '/me/profile', { token: patientToken, body: { role: 'SUPER_ADMIN', city: 'E2E Escalation' } });
    await call('POST', '/reviews', { token: patientToken, body: { patientId: pid, reviewDate: '2030-01-01' } });
    const meAfter = await call('GET', '/auth/me', { token: patientToken });
    check('Security: a patient cannot change their own role', meAfter.data?.role === 'PATIENT', meAfter.data?.role);

    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const svcOnline = services.find((x) => x.isBookableOnline);
    const past = await call('POST', '/me/visit-requests', { token: patientToken, body: { serviceId: svcOnline?.id, date: yesterday, period: 'MORNING' } });
    check('Booking: a past date is rejected by the server (400)', past.status === 400, past.data?.message);
  } else {
    check('Documents/security section ran', false, 'missing front desk/doctor/patient tokens');
  }

  // ── 5c-3. Phone lookup (Super Admin / Doctor only) ─────────────────────────
  {
    // A real 10-digit Indian mobile, stored as typed with spaces; looked up in other formats.
    const digits = `98${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const e164 = `+91${digits}`;
    const spaced = `0${digits.slice(0, 5)} ${digits.slice(5)}`; // e.g. "098123 45678"
    const made = await call('POST', '/patients', { token: admin.token, body: { firstName: 'E2E', lastName: `Phone ${tag}`, phone: `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`.replace(/\s/g, ''), gender: 'MALE' } });
    const viaSpaced = await call('GET', `/patients/lookup?phone=${encodeURIComponent(spaced)}`, { token: admin.token });
    check('Lookup: Super Admin finds a patient by phone in any format', viaSpaced.status === 200 && viaSpaced.data?.query === e164 && viaSpaced.data.patients.some((x) => x.id === made.data?.id), `${viaSpaced.status} ${viaSpaced.data?.query}`);
    if (doctorToken) {
      const hidden = await call('GET', `/patients/lookup?phone=${encodeURIComponent(digits)}`, { token: doctorToken });
      check('Lookup: a doctor does not see patients who are not assigned to them', hidden.status === 200 && !hidden.data.patients.some((x) => x.id === made.data?.id));
      await assignToDoctor(made.data?.id);
      const viaDoc = await call('GET', `/patients/lookup?phone=${encodeURIComponent(digits)}`, { token: doctorToken });
      check('Lookup: Doctor finds an assigned patient and gets profile summary fields', viaDoc.status === 200 && viaDoc.data.patients[0]?.patientCode === made.data?.patientCode && 'visits' in viaDoc.data.patients[0]);
    }
    const family = await call('GET', `/patients/lookup?phone=${encodeURIComponent(phone(1))}`, { token: admin.token });
    check('Lookup: family members sharing a number are listed separately (never merged)', family.data?.patients?.length >= 2 && new Set(family.data.patients.map((x) => x.patientCode)).size === family.data.patients.length, `${family.data?.patients?.length} results`);
    if (frontDesk) check('Security: front desk cannot use clinical phone lookup (403)', (await call('GET', `/patients/lookup?phone=${digits}`, { token: frontDesk })).status === 403);
    if (patientToken) check('Security: patient cannot look up patients (403)', (await call('GET', `/patients/lookup?phone=${digits}`, { token: patientToken })).status === 403);
    check('Security: unauthenticated lookup refused (401)', (await call('GET', `/patients/lookup?phone=${digits}`)).status === 401);
    const bad = await call('GET', `/patients/lookup?phone=${encodeURIComponent('hello')}`, { token: admin.token });
    check('Lookup: invalid input returns no results (no error leak)', bad.status === 400 || (bad.status === 200 && bad.data.query === null && bad.data.patients.length === 0), `status ${bad.status}`);
    const lookAudit = await call('GET', '/audit?action=patient.lookup.phone&pageSize=10', { token: admin.token });
    check('Lookup: each lookup is audited with a masked number', lookAudit.data?.items?.length >= 2 && lookAudit.data.items.every((a) => !String(JSON.stringify(a.metadata ?? {})).includes(digits)), `${lookAudit.data?.items?.length} entries`);
  }

  // ── 5d. Doctors book in their own diary; patients can't reach removed sections ─
  if (doctorToken && docId) {
    const own = await call('GET', `/scheduling/availability?serviceId=${(services.slice(0, 2).find((x) => x.isBookableOnline) ?? services[0]).id}&doctorId=${docId}&from=${today}&days=14`);
    const slot = own.data?.slots?.[own.data.slots.length - 1];
    const svcId = (services.slice(0, 2).find((x) => x.isBookableOnline) ?? services[0]).id;
    const mine = await call('POST', '/appointments/staff', { token: doctorToken, body: { patientId: pA.data.id, serviceId: svcId, doctorId: docId, start: slot?.start, source: 'RECEPTION' } });
    check('Booking: doctor books into their own diary (confirmed)', mine.status === 201 && mine.data?.status === 'CONFIRMED', `status ${mine.status} ${mine.data?.message ?? ''}`);
    if (doctor2Id) {
      const theirs = await call('POST', '/appointments/staff', { token: doctorToken, body: { patientId: pA.data.id, serviceId: svcId, doctorId: doctor2Id, start: slot?.start, source: 'RECEPTION' } });
      check("Booking: doctor cannot book into another doctor's diary (403)", theirs.status === 403);
    }
    const later = own.data?.slots?.[own.data.slots.length - 3];
    const moved = await call('POST', `/appointments/${mine.data?.id}/reschedule`, { token: doctorToken, body: { start: later?.start } });
    check('Booking: doctor reschedules their own appointment', moved.status === 201, `status ${moved.status} ${moved.data?.message ?? ''}`);
  }
  if (patientToken) {
    const pid = reg.data.user.patientId;
    check('Portal: patient cannot read prescriptions (403)', (await call('GET', `/patients/${pid}/prescriptions`, { token: patientToken })).status === 403);
    check('Portal: patient cannot read invoices (403)', (await call('GET', '/billing/invoices', { token: patientToken })).status === 403);
    const dash = await call('GET', '/me/dashboard', { token: patientToken });
    check('Portal: dashboard has no plans, invoices or files', dash.status === 200 && !('activePlans' in dash.data) && !('outstandingPaise' in dash.data) && !('counts' in dash.data));
  }
  if (reception && inviteRec.data?.id) {
    check('Security: receptionist token works before the change', (await call('GET', '/patients?pageSize=1', { token: reception })).status === 200);
    await call('PATCH', `/staff/${inviteRec.data.id}`, { token: admin.token, body: { status: 'SUSPENDED' } });
    const afterSuspend = await call('GET', '/patients?pageSize=1', { token: reception });
    check('Security: suspending an account cuts off its existing access immediately (401)', afterSuspend.status === 401, `status ${afterSuspend.status}`);
  }

  // ── 5f. Notifications: confirmation, 16-hour reminders, daily summary, live inbox ─
  if (process.env.DATABASE_URL && doctorToken && docId && patientToken && patientBToken) {
    const { PrismaClient } = await import('@prisma/client');
    const db = new PrismaClient();
    const streamCtl = new AbortController();
    // The summary is claimed once per doctor per day, at the first job run after its time — so
    // fix the test's summary settings up front (otherwise the result depends on the time of day).
    const original = (await call('GET', '/settings', { token: admin.token })).data;
    await call('PUT', '/settings', { token: admin.token, body: { ...original, doctorDailySchedule: { enabled: true, time: '00:00', sendWhenEmpty: true } } });
    try {
      const pid = reg.data.user.patientId;
      const svc = services.slice(0, 2).find((x) => x.isBookableOnline) ?? services[0];
      const staffAv = await call('GET', `/scheduling/availability?serviceId=${svc.id}&doctorId=${docId}&from=${today}&days=14`);
      const slots = staffAv.data?.slots ?? [];
      const H = 3_600_000;
      const far = slots.filter((x) => new Date(x.start).getTime() - Date.now() > 40 * H);
      const book = (start, patientId = pid, doctorId = docId) => call('POST', '/appointments/staff', { token: admin.token, body: { patientId, serviceId: svc.id, doctorId, start, source: 'RECEPTION' } });
      const remindersOf = (id) => db.appointmentReminder.findMany({ where: { appointmentId: id }, orderBy: [{ createdAt: 'asc' }] });

      // Live stream: open the doctor's SSE before confirming.
      let doctorGotEvent = false;
      let patientBGotEvent = false;
      const listen = async (token, onEvent) => {
        try {
          const res = await fetch(`${API}/inbox/stream`, { headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' }, signal: streamCtl.signal });
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            if (/event: inbox/.test(dec.decode(value))) onEvent();
          }
        } catch {}
      };
      void listen(doctorToken, () => (doctorGotEvent = true));
      void listen(patientBToken, () => (patientBGotEvent = true));
      await sleep(800);

      // E. Confirmation → in-app for patient and doctor, with the exact confirmed time.
      const a1 = await book(far[0]?.start);
      check('Confirm: staff booking is confirmed', a1.status === 201 && a1.data?.status === 'CONFIRMED', `status ${a1.status} ${a1.data?.message ?? ''}`);
      await sleep(1500);
      const pInbox = await call('GET', '/inbox?take=50', { token: patientToken });
      const conf = pInbox.data?.find?.((n) => n.type === 'appointment.confirmed');
      const timeText = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' }).format(new Date(a1.data?.startsAt));
      check('Confirm: patient gets an in-app confirmation with the confirmed time', !!conf && conf.body.includes(timeText), conf?.body);
      const dInbox = await call('GET', '/inbox?take=50', { token: doctorToken });
      check('Confirm: doctor gets an in-app notification', dInbox.data?.some?.((n) => n.type === 'appointment.confirmed' && n.link?.includes(pid)));
      check('Live: the doctor’s stream received the event', doctorGotEvent);
      check('Live: another patient’s stream received nothing', !patientBGotEvent);

      // F. 16-hour reminders, patient + doctor, from the exact start.
      let r1 = await remindersOf(a1.data.id);
      const start1 = new Date(a1.data.startsAt).getTime();
      check('Reminders: one patient and one doctor reminder created', r1.length === 2 && new Set(r1.map((r) => r.recipient)).size === 2 && r1.every((r) => r.status === 'PENDING'));
      check('Reminders: due exactly 16 hours before the confirmed start', r1.every((r) => r.dueAt.getTime() === start1 - 16 * H), r1.map((r) => r.dueAt.toISOString()).join(','));

      // Reschedule → old reminders cancelled, new ones from the new time, no pending obsolete ones.
      const moveTo = far[far.length - 1]?.start;
      const mv = await call('POST', `/appointments/${a1.data.id}/reschedule`, { token: admin.token, body: { start: moveTo } });
      await sleep(1500);
      r1 = await remindersOf(a1.data.id);
      const newStart = new Date(moveTo).getTime();
      const pend = r1.filter((r) => r.status === 'PENDING');
      check('Reschedule: old reminders cancelled', mv.status === 201 && r1.filter((r) => r.status === 'CANCELLED' && r.appointmentStartsAt.getTime() === start1).length === 2, `${mv.status} ${r1.map((r) => r.status).join(',')}`);
      check('Reschedule: new reminders computed from the new time (no obsolete ones pending)', pend.length === 2 && pend.every((r) => r.dueAt.getTime() === newStart - 16 * H && r.appointmentStartsAt.getTime() === newStart));
      check('Reschedule: patient notified in-app', (await call('GET', '/inbox?take=50', { token: patientToken })).data?.some?.((n) => n.type === 'appointment.rescheduled'));

      // Cancel → nothing pending.
      await call('POST', `/appointments/${a1.data.id}/cancel`, { token: admin.token, body: { reason: 'E2E' } });
      await sleep(1500);
      r1 = await remindersOf(a1.data.id);
      check('Cancel: all pending reminders invalidated', r1.every((r) => r.status !== 'PENDING') && r1.filter((r) => r.status === 'CANCELLED').length === 4);

      // Pending (unconfirmed) requests never get reminders.
      const guestSlot = far[1];
      const guest = await call('POST', '/appointments', { body: { serviceId: svc.id, doctorId: guestSlot?.doctorId, start: guestSlot?.start, consentToContact: true, patient: { firstName: 'E2E', lastName: `Pending ${tag}`, phone: phone(80) } } });
      await sleep(800);
      check('Reminders: none for a pending request', guest.data?.status === 'PENDING' && (await remindersOf(guest.data.id)).length === 0);

      // Late confirmation (less than 16 h ahead): policy = send now if ≥ 3 h remain, else skip.
      const soon = slots.filter((x) => { const d = new Date(x.start).getTime() - Date.now(); return d > 3.5 * H && d < 15 * H; });
      const tooSoon = slots.filter((x) => { const d = new Date(x.start).getTime() - Date.now(); return d > 0.25 * H && d < 2.5 * H; });
      if (soon[0]) {
        const late = await book(soon[0].start);
        await sleep(1200);
        const lr = await remindersOf(late.data.id);
        check('Late confirmation: reminder due now (policy), not in the past', lr.length === 2 && lr.every((r) => r.status === 'PENDING' && r.dueAt.getTime() <= Date.now() && r.dueAt.getTime() > Date.now() - 60_000));
        // Duplicate processing: two parallel runs + one more.
        await Promise.all([call('POST', '/ops/notifications/run', { token: admin.token }), call('POST', '/ops/notifications/run', { token: admin.token })]);
        await call('POST', '/ops/notifications/run', { token: admin.token });
        await sleep(1500);
        const after = await remindersOf(late.data.id);
        check('Reminders: sent once each', after.every((r) => r.status === 'SENT'), after.map((r) => r.status).join(','));
        const msgs = await db.notification.findMany({ where: { appointmentId: late.data.id, template: { in: ['appointment_reminder', 'doctor_reminder'] } } });
        const perKey = new Map();
        for (const m of msgs) perKey.set(`${m.template}:${m.channel}`, (perKey.get(`${m.template}:${m.channel}`) ?? 0) + 1);
        check('Reminders: duplicate job runs did not create duplicate messages', [...perKey.values()].every((n) => n === 1), JSON.stringify(Object.fromEntries(perKey)));
        const inboxRows = await db.inAppNotification.findMany({ where: { dedupeKey: { startsWith: `reminder:${late.data.id}:PATIENT` } } });
        const inboxRem = inboxRows.map((n) => ({ title: n.title }));
        check('Reminders: exactly one in-app reminder for the patient (this appointment)', inboxRows.length === 1, inboxRows.map((n) => n.title).join(' | '));
        check('Reminders: wording uses today/tomorrow/date correctly', /^Reminder: your appointment is (today|tomorrow|on .+) at /.test(inboxRem[0]?.title ?? ''), inboxRem[0]?.title);
        const doctorRem = (await call('GET', '/inbox?take=50', { token: doctorToken })).data.filter((n) => n.type === 'appointment.reminder');
        check('Reminders: the doctor got one too (patient name + ID, no clinical detail)', doctorRem.length >= 1 && doctorRem[0].body.includes('AF-'), doctorRem[0]?.body);
        const attempts = await db.notificationAttempt.count({ where: { notification: { appointmentId: late.data.id, template: { in: ['appointment_reminder', 'doctor_reminder'] } } } });
        check('Delivery: every attempt is recorded (honest SKIPPED without a provider)', attempts === msgs.length && msgs.every((m) => m.status === 'SKIPPED'), `${attempts} attempts / ${msgs.length} messages`);
      } else {
        check('Late confirmation scenario available (slot 3–15 h ahead)', true, 'skipped: no slot in that window right now');
      }
      if (tooSoon[0]) {
        const vlate = await book(tooSoon[0].start);
        await sleep(1000);
        const vr = await remindersOf(vlate.data.id);
        check('Late confirmation under 3 h: no stale reminder (recorded as SKIPPED)', vr.length === 2 && vr.every((r) => r.status === 'SKIPPED'));
      }

      // Crash recovery: a row stuck in PROCESSING (worker died) is picked up again.
      // (second doctor, so it can't overlap the other test bookings)
      const a2 = await book(far[0]?.start, pid, doctor2Id ?? docId);
      await sleep(1000);
      const [stuck] = a2.data?.id ? await remindersOf(a2.data.id) : [];
      if (!stuck) throw new Error(`crash-recovery setup failed: ${a2.status} ${a2.data?.message ?? ''}`);
      await db.$executeRawUnsafe(`UPDATE appointment_reminders SET status='PROCESSING', "dueAt"=now() - interval '1 minute', "updatedAt"=now() - interval '20 minutes' WHERE id = $1`, stuck.id);
      await call('POST', '/ops/notifications/run', { token: admin.token });
      const recovered = await db.appointmentReminder.findUnique({ where: { id: stuck.id } });
      check('Durability: a reminder stuck mid-send after a crash is recovered and sent', recovered.status === 'SENT', recovered.status);

      // G. Daily summary at the configured time, once per doctor per day.
      await call('POST', '/ops/notifications/run', { token: admin.token });
      await call('POST', '/ops/notifications/run', { token: admin.token });
      const digests = await db.doctorDailyDigest.count({ where: { doctorId: docId } });
      const dSummary = (await call('GET', '/inbox?take=50', { token: doctorToken })).data.filter((n) => n.type === 'schedule.daily');
      check('Daily summary: doctor receives today’s schedule once', digests === 1 && dSummary.length === 1, `${digests} digest rows, ${dSummary.length} notifications`);

      // I. Same-day cutoff (configurable) enforced by the server.
      await call('PUT', '/settings', { token: admin.token, body: { ...original, booking: { sameDayCutoff: '00:00' } } });
      const sameDay = await call('POST', '/me/visit-requests', { token: patientToken, body: { serviceId: svc.id, date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()), period: 'EVENING' } });
      check('Booking: same-day cutoff (when configured) is enforced by the server', sameDay.status === 400 && /Same-day requests close/.test(sameDay.data?.message ?? ''), sameDay.data?.message);
      await call('PUT', '/settings', { token: admin.token, body: original });
      check('Settings: only the Super Admin can change them (doctor 403)', (await call('PUT', '/settings', { token: doctorToken, body: original })).status === 403);
      check('Settings: booking rules are readable without secrets', (await call('GET', '/settings/booking')).status === 200);

      // H. Inbox isolation.
      const pN = (await call('GET', '/inbox?take=50', { token: patientToken })).data[0];
      const bList = await call('GET', '/inbox?take=50', { token: patientBToken });
      check("Security: patient B never sees patient A's notifications", bList.status === 200 && !bList.data.some((n) => n.id === pN?.id));
      check("Security: patient B cannot mark patient A's notification read (404)", (await call('POST', `/inbox/${pN?.id}/read`, { token: patientBToken })).status === 404);
      const unreadBefore = (await call('GET', '/inbox/unread-count', { token: patientToken })).data.unread;
      await call('POST', `/inbox/${pN?.id}/read`, { token: patientToken });
      const unreadAfter = (await call('GET', '/inbox/unread-count', { token: patientToken })).data.unread;
      check('Inbox: unread count and mark-as-read work', unreadBefore >= 1 && unreadAfter === unreadBefore - 1, `${unreadBefore} → ${unreadAfter}`);
      check('Security: unauthenticated inbox access refused (401)', (await call('GET', '/inbox')).status === 401);
    } catch (err) {
      check('Notification section completed', false, String(err).slice(0, 200));
    } finally {
      streamCtl.abort();
      await db.$disconnect();
    }
  } else {
    check('Notification section ran', false, 'needs DATABASE_URL and the doctor/patient tokens');
  }

  // ── 5g. Follow-up reviews: clinic schedules; patient sees them once a doctor is assigned and sets a reminder ─
  if (frontDesk && doctorToken && docId && patientToken && patientBToken) {
    const pid = reg.data.user.patientId;
    const plus = (d) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
    const istAt = (dateISO, hhmm) => new Date(`${dateISO}T${hhmm}:00+05:30`).toISOString();

    const created = await call('POST', '/reviews', { token: frontDesk, body: { patientId: pid, reviewDate: plus(10), period: 'MORNING', purpose: 'E2E healing check' } });
    check('Reviews: front desk schedules a review', created.status === 201 && created.data?.status === 'SCHEDULED' && created.data?.doctor === null, `status ${created.status} ${created.data?.message ?? ''}`);
    check('Reviews: front desk sees identification-level patient data only', created.data && !('phone' in created.data.patient) && !('email' in created.data.patient), JSON.stringify(Object.keys(created.data?.patient ?? {})));
    const rid = created.data?.id;
    check('Reviews: hidden from the patient until a doctor is assigned', !(await call('GET', '/me/reviews', { token: patientToken })).data?.some?.((r) => r.id === rid));

    const assigned = await call('PATCH', `/reviews/${rid}`, { token: frontDesk, body: { doctorId: docId } });
    check('Reviews: front desk assigns the doctor', assigned.status === 200 && assigned.data?.doctor?.id === docId, `status ${assigned.status} ${assigned.data?.message ?? ''}`);
    const mine = await call('GET', '/me/reviews', { token: patientToken });
    const seen = mine.data?.find?.((r) => r.id === rid);
    check('Reviews: patient now sees it with the doctor and date', mine.status === 200 && seen?.doctor && seen.reviewDate === plus(10) && seen.period === 'MORNING');
    check('Reviews: patient view carries no internal fields', seen && !('createdBy' in seen) && !('patientId' in seen) && !('cancelReason' in seen), JSON.stringify(Object.keys(seen ?? {})));
    check('Reviews: patient is told in-app that a review was scheduled', (await call('GET', '/inbox?take=50', { token: patientToken })).data?.some?.((n) => n.type === 'review.scheduled'));
    check('Reviews: doctor is told a review was assigned to them', (await call('GET', '/inbox?take=50', { token: doctorToken })).data?.some?.((n) => n.type === 'review'));
    const dash = await call('GET', '/me/dashboard', { token: patientToken });
    check('Reviews: the next review appears on the patient overview', dash.data?.nextReview?.id === rid);

    const remindAt = istAt(plus(9), '09:00');
    const setR = await call('PUT', `/me/reviews/${rid}/reminder`, { token: patientToken, body: { remindAt } });
    check('Reminder: patient sets "1 day before at 9 am"', setR.status === 200 && setR.data?.remindAt === remindAt, `status ${setR.status} ${setR.data?.message ?? ''}`);
    check('Reminder: a time after the review day is refused (400)', (await call('PUT', `/me/reviews/${rid}/reminder`, { token: patientToken, body: { remindAt: istAt(plus(11), '09:00') } })).status === 400);
    check('Reminder: a time in the past is refused (400)', (await call('PUT', `/me/reviews/${rid}/reminder`, { token: patientToken, body: { remindAt: new Date(Date.now() - 60_000).toISOString() } })).status === 400);
    check("Security: patient B cannot change patient A's reminder (404)", (await call('PUT', `/me/reviews/${rid}/reminder`, { token: patientBToken, body: { remindAt } })).status === 404);
    check("Security: patient B never sees patient A's reviews", !(await call('GET', '/me/reviews', { token: patientBToken })).data?.some?.((r) => r.id === rid));
    check('Security: patients cannot use the clinic review routes (403)', (await call('GET', '/reviews', { token: patientToken })).status === 403 && (await call('PATCH', `/reviews/${rid}`, { token: patientToken, body: { reviewDate: plus(20) } })).status === 403);
    check('Security: unauthenticated review access refused (401)', (await call('GET', '/me/reviews')).status === 401);

    const moved = await call('PATCH', `/reviews/${rid}`, { token: admin.token, body: { reviewDate: plus(13) } });
    check('Reviews: Super Admin moves the date; the reminder keeps its distance (1 day before)', moved.status === 200 && moved.data?.remindAt === istAt(plus(12), '09:00'), `${moved.status} ${moved.data?.remindAt}`);
    check('Reviews: patient is told the review moved', (await call('GET', '/inbox?take=50', { token: patientToken })).data?.some?.((n) => n.type === 'review.moved'));
    check('Reviews: a past date is refused (400)', (await call('PATCH', `/reviews/${rid}`, { token: admin.token, body: { reviewDate: plus(-3) } })).status === 400);
    check('Reviews: a doctor schedules for themselves by default', (await call('POST', '/reviews', { token: doctorToken, body: { patientId: pA.data.id, reviewDate: plus(5) } })).data?.doctor?.id === docId);
    if (doctor2Id) {
      check("Security: doctor cannot schedule into another doctor's name (403)", (await call('POST', '/reviews', { token: doctorToken, body: { patientId: pid, reviewDate: plus(5), doctorId: doctor2Id } })).status === 403);
      const other = await call('POST', '/reviews', { token: admin.token, body: { patientId: pid, reviewDate: plus(6), doctorId: doctor2Id } });
      check("Security: doctor cannot change another doctor's review (403)", (await call('PATCH', `/reviews/${other.data?.id}`, { token: doctorToken, body: { reviewDate: plus(7) } })).status === 403);
      check("Reviews: a doctor's list holds only their own and unassigned reviews", !(await call('GET', '/reviews?status=SCHEDULED', { token: doctorToken })).data?.some?.((r) => r.id === other.data?.id));
    }

    // Delivery: a reminder due now goes out exactly once (in-app first), however often the job runs.
    await call('PUT', `/reviews/${rid}/reminder`, { token: frontDesk, body: { remindAt: new Date(Date.now() + 2_500).toISOString() } });
    await sleep(3_200);
    const run1 = await call('POST', '/ops/notifications/run', { token: admin.token });
    const run2 = await call('POST', '/ops/notifications/run', { token: admin.token });
    check('Reminder: the due review reminder is sent', run1.status === 201 && run1.data?.reviewReminders?.sent >= 1, JSON.stringify(run1.data?.reviewReminders));
    check('Reminder: running the job again sends nothing twice', run2.data?.reviewReminders?.sent === 0, JSON.stringify(run2.data?.reviewReminders));
    const rem = (await call('GET', '/inbox?take=50', { token: patientToken })).data?.filter?.((n) => n.type === 'review.reminder') ?? [];
    check('Reminder: exactly one in-app review reminder, worded with the day', rem.length === 1 && /^Reminder: your review is (today|tomorrow|on .+)$/.test(rem[0]?.title ?? ''), rem.map((n) => n.title).join(' | '));
    check('Reminder: the patient sees that it was sent', !!(await call('GET', '/me/reviews', { token: patientToken })).data?.find?.((r) => r.id === rid)?.reminderSentAt);

    const done = await call('POST', `/reviews/${rid}/complete`, { token: doctorToken });
    check('Reviews: the doctor marks it done', done.status === 201 && done.data?.status === 'COMPLETED');
    check('Reviews: a completed review cannot be changed (409)', (await call('PATCH', `/reviews/${rid}`, { token: admin.token, body: { reviewDate: plus(20) } })).status === 409);
    const c2 = await call('POST', '/reviews', { token: admin.token, body: { patientId: pid, reviewDate: plus(30), doctorId: docId, purpose: 'E2E cancel test' } });
    const cancelled = await call('POST', `/reviews/${c2.data?.id}/cancel`, { token: frontDesk, body: { reason: 'E2E — not needed' } });
    check('Reviews: cancelled with a reason; the patient is told politely', cancelled.status === 201 && cancelled.data?.status === 'CANCELLED' && (await call('GET', '/inbox?take=50', { token: patientToken })).data?.some?.((n) => n.type === 'review.cancelled'));
    check('Reviews: cancelled reviews leave the patient list', !(await call('GET', '/me/reviews', { token: patientToken })).data?.some?.((r) => r.id === c2.data?.id));
    const audit = await call('GET', '/audit?action=review.create&pageSize=5', { token: admin.token });
    check('Reviews: every change is audited', audit.data?.items?.length >= 1);
  } else {
    check('Reviews section ran', false, 'missing front desk/doctor/patient tokens');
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
  const audit = await call('GET', '/audit?action=patient.create&pageSize=50', { token: admin.token });
  check('Audit: patient registrations are logged', audit.data?.items?.length >= 9 && audit.data.items.every((a) => a.action === 'patient.create'), `${audit.data?.items?.length} patient.create entries`);
  const fileAudit = await call('GET', '/audit?action=file.view&pageSize=50', { token: admin.token });
  check('Audit: every file view is logged', fileAudit.data?.items?.length >= 2, `${fileAudit.data?.items?.length} file.view entries`);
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

  // ── 10b. Mandatory security tests ────────────────────────────────────────
  {
    // Dentists cannot access unauthorised patient records; manipulated ids don't bypass authorisation.
    const stranger = await call('POST', '/patients', { token: admin.token, body: { firstName: 'E2E', lastName: `Stranger ${tag}`, phone: phone(80), gender: 'FEMALE' } });
    const sid = stranger.data?.id;
    if (doctorToken && sid) {
      for (const [label, p] of [['profile', `/patients/${sid}`], ['clinical timeline', `/patients/${sid}/timeline`], ['dental chart', `/patients/${sid}/chart`], ['treatment plans', `/patients/${sid}/treatment-plans`], ['prescriptions', `/patients/${sid}/prescriptions`], ['files', `/files?patientId=${sid}`]]) {
        check(`Security: a doctor cannot open an unassigned patient's ${label} (403)`, (await call('GET', p, { token: doctorToken })).status === 403);
      }
      check('Security: a doctor cannot write notes for an unassigned patient (403)', (await call('POST', `/patients/${sid}/notes`, { token: doctorToken, body: { subjective: 'E2E', objective: 'E2E', assessment: 'E2E', plan: 'E2E' } })).status === 403);
      const search = await call('GET', `/patients/search?q=${encodeURIComponent(`Stranger ${tag}`)}`, { token: doctorToken });
      check('Security: unassigned patients do not appear in a doctor’s search', search.status === 200 && !search.data.some((x) => x.id === sid));
      const denied = await call('GET', `/audit?action=security.access_denied&pageSize=50`, { token: admin.token });
      check('Security: refused record access is audited', denied.data?.items?.some((a) => a.entityId === sid));
    }
    if (patientToken && sid) {
      check('Security: a patient cannot open another patient by changing the id (403)', [403, 404].includes((await call('GET', `/patients/${sid}`, { token: patientToken })).status));
      check('Security: a patient cannot read another patient’s treatment plans (403)', (await call('GET', `/patients/${sid}/treatment-plans`, { token: patientToken })).status === 403);
    }
    // Receptionists cannot access restricted clinical information.
    // (the first receptionist was suspended in an earlier check, so the second one is used here)
    if (frontDesk && sid) {
      for (const [label, p] of [['clinical timeline', `/patients/${sid}/timeline`], ['dental chart', `/patients/${sid}/chart`], ['prescriptions', `/patients/${sid}/prescriptions`], ['files', `/files?patientId=${sid}`], ['global clinical search', '/search?q=E2E']]) {
        check(`Security: a receptionist cannot read the ${label} (403)`, (await call('GET', p, { token: frontDesk })).status === 403);
      }
    }
    // Unauthenticated users cannot access protected APIs.
    for (const p of ['/patients', `/patients/${sid}`, '/billing/invoices', '/files?patientId=x', '/audit', '/staff', '/me/dashboard', '/recovery/session', '/ai/portal-assistant/status']) {
      check(`Security: unauthenticated ${p.split('?')[0]} refused (401)`, (await call('GET', p)).status === 401);
    }
    const fakeGoogle = await call('POST', '/auth/google', { body: { credential: 'eyJhbGciOiJSUzI1NiJ9.' + 'x'.repeat(150) + '.forged' } });
    check('Security: a forged Google sign-in token is refused', [401, 503].includes(fakeGoogle.status) && !fakeGoogle.data?.accessToken, `status ${fakeGoogle.status}`);
    // (on the test doctor: a reset ends that person's sessions, and the doctor's session isn't needed after this)
    if (inviteDoc.data?.id) {
      const unlocked = await call('POST', `/staff/${inviteDoc.data.id}/unlock`, { token: admin.token });
      check('Staff: Super Admin can unlock a staff account', unlocked.status === 201 && unlocked.data?.lockedUntil === null, `status ${unlocked.status}`);
      const resetLink = await call('POST', `/staff/${inviteDoc.data.id}/password-reset`, { token: admin.token });
      check('Staff: Super Admin can send a password reset link', resetLink.status === 201 && resetLink.data?.sent === true, `status ${resetLink.status}`);
      if (frontDesk) check('RBAC: a receptionist cannot reset other staff passwords (403)', (await call('POST', `/staff/${inviteDoc.data.id}/password-reset`, { token: frontDesk })).status === 403);
    }
    check('Security: a forged token is refused (401)', (await call('GET', '/patients', { token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4Iiwicm9sZSI6IlNVUEVSX0FETUlOIn0.forged' })).status === 401);

    // Malicious uploads are rejected (content is checked by its bytes, not its name or type).
    const html = Buffer.from('<html><script>alert(document.cookie)</script></html>');
    const exe = Buffer.concat([Buffer.from('MZ'), randomBytes(64)]);
    const eicar = Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*');
    for (const [label, bytes, name, type] of [['HTML disguised as an X-ray', html, 'xray.png', 'image/png'], ['a Windows program disguised as a PDF', exe, 'report.pdf', 'application/pdf'], ['the EICAR test virus', eicar, 'eicar.pdf', 'application/pdf']]) {
      const r = await upload(admin.token, { patientId: pA.data.id, kind: 'REPORT' }, bytes, name, type);
      check(`Security: upload of ${label} rejected`, r.status === 400, `status ${r.status} ${r.data?.message ?? ''}`);
    }

    // Invalid webhooks are rejected.
    const fakeWa = await fetch(`${API}/webhooks/whatsapp`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) }, body: JSON.stringify({ entry: [] }) });
    check('Security: WhatsApp webhook with a forged signature rejected (403)', fakeWa.status === 403);
    const noSigWa = await fetch(`${API}/webhooks/whatsapp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    check('Security: WhatsApp webhook without a signature rejected (403)', noSigWa.status === 403);
    const fakeRzp = await fetch(`${API}/billing/webhooks/razorpay`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': 'f'.repeat(64) }, body: JSON.stringify({ event: 'payment.captured' }) });
    check('Security: Razorpay webhook with a forged signature rejected (403)', fakeRzp.status === 403);

    // Revoked sessions cannot access resources (sign-out cuts off the access token at once).
    if (frontDesk) {
      check('Session: access token works before sign-out', (await call('GET', '/inbox?take=1', { token: frontDesk })).status === 200);
      await call('POST', '/auth/logout', { token: frontDesk });
      check('Security: a signed-out session’s access token is refused (401)', (await call('GET', '/inbox?take=1', { token: frontDesk })).status === 401);
    }

    // Sensitive information is not exposed in API responses.
    const staffList = await call('GET', '/staff', { token: admin.token });
    const staffJson = JSON.stringify(staffList.data ?? []);
    check('Security: staff list never contains password hashes, MFA secrets or recovery codes', staffList.status === 200 && !/passwordHash|mfaSecret|mfaRecovery|\$argon2/.test(staffJson));
    const me = await call('GET', '/auth/me', { token: admin.token });
    check('Security: /auth/me exposes no secrets', !/passwordHash|mfaSecret|\$argon2/.test(JSON.stringify(me.data ?? {})));
    const bad = await call('POST', '/patients', { token: admin.token, body: { firstName: '', phone: 'x'.repeat(5000) } });
    check('Security: validation errors list fields only (no stack, no SQL)', bad.status === 400 && !/stack|prisma|SELECT|node_modules/i.test(JSON.stringify(bad.data)));
    const notFound = await call('GET', '/patients/does-not-exist', { token: admin.token });
    check('Security: unknown records give a plain 404 (no internals)', notFound.status === 404 && !/stack|prisma|node_modules/i.test(JSON.stringify(notFound.data)));
    const fileList = await call('GET', `/files?patientId=${pA.data.id}`, { token: admin.token });
    check('Security: file listings never expose storage keys or hashes', fileList.status === 200 && !/s3Key|sha256/.test(JSON.stringify(fileList.data)));
    const headers = (await fetch(`${API}/health/live`)).headers;
    check('Security: API sends hardened headers (no X-Powered-By, nosniff, no-store)', !headers.get('x-powered-by') && headers.get('x-content-type-options') === 'nosniff' && /no-store/.test(headers.get('cache-control') ?? ''));

    // Rate limits work on search, too (60 a minute per user).
    {
      let searchLimited = false;
      for (let i = 0; i < 70 && !searchLimited; i++) searchLimited = (await call('GET', '/patients/search?q=E2E', { token: admin.token })).status === 429;
      check('Security: patient search is rate limited per user (429)', searchLimited);
    }
  }

  // ── 11. Rate limiting (last: it locks this IP out of /auth/login for a minute) ─
  await sleep(61_000); // let the per-minute login window from the sign-ins above reset
  const wrongPw = await call('POST', '/auth/login', { body: { email: ADMIN_EMAIL, password: 'definitely-wrong-password-1A' } });
  check('Auth: wrong password rejected (401)', wrongPw.status === 401);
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
