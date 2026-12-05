/**
 * In-browser stand-in for the Dental OS API, used only when
 * NEXT_PUBLIC_DEMO_MODE=true. Mirrors the real routes and response shapes,
 * runs the real shared scheduling engine, and persists to localStorage so a
 * booking made on the website appears in the admin approval queue.
 */
import {
  addDaysISO,
  canTransition,
  CATALOG_DOCTORS,
  CATALOG_SERVICES,
  checkSlot,
  collapseByTime,
  computeInvoice,
  doctorName,
  findSlots,
  generateBookingReference,
  idleGaps,
  localDateISO,
  localMinuteOfDay,
  minutesToHHMM,
  reviewReminderProblem,
  ROLE_PERMISSIONS,
  type AppointmentStatus,
  type Role,
} from '@aesthetiq/shared';
import { ApiError } from '@/lib/api/client';
import type { PublicUser, SessionPayload } from '@/lib/api/types';
import { clinicCalendar, docId, doctorCalendar, generate, svcId, TZ, type DemoAppointment, type DemoReview, type DemoState } from './data';

const KEY = 'aq-demo-state';
const SESSION_KEY = 'aq-demo-session';

let state: DemoState | null = null;

function load(): DemoState {
  if (state) return state;
  const today = localDateISO(new Date(), TZ);
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DemoState;
      if (parsed.version === 3 && parsed.generatedFor === today) return (state = parsed);
    }
  } catch {
    /* corrupted → regenerate */
  }
  state = generate();
  save();
  return state;
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* quota — demo continues in memory */
  }
}

export function resetDemo() {
  localStorage.removeItem(KEY);
  state = null;
}

// ───────────────────────── users & sessions ─────────────────────────
export const DEMO_ACCOUNTS: { email: string; role: Role; firstName: string; lastName: string; label: string; doctorSlug?: string; patientId?: string }[] = [
  { email: 'admin@demo.aesthetiq', role: 'SUPER_ADMIN', firstName: 'Clinic', lastName: 'Administrator', label: 'Super Admin' },
  { email: 'ananya@demo.aesthetiq', role: 'DOCTOR', firstName: 'Ananya', lastName: 'Mehra', label: 'Doctor', doctorSlug: 'dr-ananya-mehra' },
  { email: 'frontdesk@demo.aesthetiq', role: 'RECEPTIONIST', firstName: 'Priya', lastName: 'Shah', label: 'Receptionist' },
  { email: 'finance@demo.aesthetiq', role: 'FINANCE', firstName: 'Kavya', lastName: 'Menon', label: 'Finance' },
  { email: 'nurse@demo.aesthetiq', role: 'NURSE', firstName: 'Rekha', lastName: 'Pillai', label: 'Nurse' },
  { email: 'asha@demo.aesthetiq', role: 'PATIENT', firstName: 'Asha', lastName: 'Rao', label: 'Patient', patientId: 'pat_001' },
];

function userFor(email: string): PublicUser | null {
  const a = DEMO_ACCOUNTS.find((x) => x.email === email.toLowerCase());
  if (!a) return null;
  return {
    id: `usr_${a.role.toLowerCase()}`,
    email: a.email,
    firstName: a.firstName,
    lastName: a.lastName,
    role: a.role,
    patientId: a.patientId,
    patientCode: a.patientId ? 'AF-2026-000001' : undefined,
    doctorId: a.doctorSlug ? docId(a.doctorSlug) : undefined,
    mfaEnabled: a.role !== 'PATIENT',
    mfaEnrollmentRequired: false,
    permissions: [...ROLE_PERMISSIONS[a.role]],
  };
}

function session(user: PublicUser): SessionPayload {
  const s = { accessToken: `demo.${btoa(user.email)}`, user };
  sessionStorage.setItem(SESSION_KEY, user.email);
  return s;
}

export function demoRefresh(): SessionPayload | null {
  const email = typeof window !== 'undefined' ? sessionStorage.getItem(SESSION_KEY) : null;
  const u = email ? userFor(email) : null;
  return u ? session(u) : null;
}

function currentUser(token: string | null): PublicUser | null {
  if (!token?.startsWith('demo.')) return null;
  return userFor(atob(token.slice(5)));
}

// ───────────────────────── helpers ─────────────────────────
const svc = (id: string) => CATALOG_SERVICES.find((s) => svcId(s.slug) === id)!;
const doc = (id: string) => CATALOG_DOCTORS.find((d) => docId(d.slug) === id)!;
const svcDTO = (s: (typeof CATALOG_SERVICES)[number]) => ({ id: svcId(s.slug), ...s, description: s.shortDescription });
const docDTO = (d: (typeof CATALOG_DOCTORS)[number]) => ({
  id: docId(d.slug),
  slug: d.slug,
  title: d.title,
  displayName: d.displayName,
  specialization: d.specialization,
  qualifications: d.qualifications,
  yearsOfExperience: d.yearsOfExperience,
  bio: d.bio,
  languages: d.languages,
  colorHex: d.colorHex,
  photoUrl: null,
  services: d.services.map((slug) => ({ service: { id: svcId(slug), slug, name: CATALOG_SERVICES.find((s) => s.slug === slug)!.name } })),
});

function apptDTO(a: DemoAppointment) {
  const s = load();
  const p = s.patients.find((x) => x.id === a.patientId)!;
  const d = doc(a.doctorId);
  const sv = svc(a.serviceId);
  return {
    ...a,
    patient: { id: p.id, patientCode: p.patientCode, firstName: p.firstName, lastName: p.lastName, phone: p.phone, email: p.email },
    doctor: { id: a.doctorId, displayName: d.displayName, title: d.title, colorHex: d.colorHex },
    service: { id: a.serviceId, name: sv.name, durationMinutes: sv.durationMinutes, category: sv.category },
    waitingEntry: a.waitingToken ? { id: `wr_${a.id}`, token: a.waitingToken, status: a.waitingStatus ?? 'WAITING' } : null,
    history: a.history.map((h) => ({ toStatus: h.toStatus, note: h.note, createdAt: h.at })),
  };
}

const fail = (status: number, message: string, code?: string): never => {
  throw new ApiError(message, status, code);
};

function requireUser(token: string | null, ...roles: Role[]) {
  const u = currentUser(token);
  if (!u) fail(401, 'Authentication required');
  if (roles.length && !roles.includes(u!.role)) fail(403, 'You do not have permission to perform this action');
  return u!;
}

const STAFF: Role[] = ['SUPER_ADMIN', 'CLINIC_ADMIN', 'DOCTOR', 'RECEPTIONIST', 'NURSE', 'FINANCE'];

function transition(a: DemoAppointment, to: AppointmentStatus, note?: string) {
  if (!canTransition(a.status, to)) fail(409, `Cannot move a ${a.status.toLowerCase()} appointment to ${to.toLowerCase()}`);
  a.status = to;
  a.history.push({ toStatus: to, note, at: new Date().toISOString() });
  load().notifications.unshift(
    ...(['WHATSAPP', 'SMS', 'EMAIL'] as const).map((channel, i) => ({
      id: `ntf_${Date.now()}_${i}`,
      channel,
      template: `appointment_${to.toLowerCase()}`,
      status: 'SKIPPED',
      error: 'Demo mode — not sent',
      attempts: 1,
      createdAt: new Date().toISOString(),
      recipient: '***' + load().patients.find((p) => p.id === a.patientId)!.phone.slice(-4),
    })),
  );
  save();
  return apptDTO(a);
}

function availability(params: URLSearchParams) {
  const s = load();
  const serviceId = params.get('serviceId')!;
  const sv = svc(serviceId);
  if (!sv) fail(404, 'Service not found');
  const doctorId = params.get('doctorId') ?? undefined;
  const doctors = CATALOG_DOCTORS.filter((d) => d.services.includes(sv.slug) && (!doctorId || docId(d.slug) === doctorId));
  const today = localDateISO(new Date(), TZ);
  const from = (params.get('from') ?? today) < today ? today : params.get('from')!;
  const days = Number(params.get('days') ?? 7);
  const run = (f: string, n: number) =>
    findSlots(clinicCalendar(), doctors.map((d) => doctorCalendar(d.slug, s.appointments)), {
      now: new Date(),
      fromDate: f,
      days: n,
      durationMinutes: sv.durationMinutes,
      bufferMinutes: sv.bufferMinutes,
      minLeadMinutes: 120,
      preference: (params.get('preference') as 'ANY') ?? 'ANY',
    });
  const res = run(from, days);
  const ahead = res.slots.length ? null : run(addDaysISO(from, days), 30);
  const ser = <T extends { start: Date; end: Date }>(x: T) => ({ ...x, start: x.start.toISOString(), end: x.end.toISOString() });
  return {
    service: { id: serviceId, name: sv.name, durationMinutes: sv.durationMinutes },
    doctors: doctors.map(docDTO),
    slots: (doctorId ? res.slots : collapseByTime(res.slots)).map(ser),
    recommended: res.recommended.map(ser),
    nearest: res.nearest ? ser(res.nearest) : null,
    nearestAhead: ahead ? (ahead.recommended.length ? ahead.recommended : ahead.slots.slice(0, 6)).map(ser) : [],
    availabilityByDate: res.availabilityByDate,
  };
}

function analytics(params: URLSearchParams) {
  const s = load();
  const today = localDateISO(new Date(), TZ);
  const to = params.get('to') ?? today;
  const from = params.get('from') ?? addDaysISO(to, -29);
  const inRange = (iso: string) => {
    const d = localDateISO(new Date(iso), TZ);
    return d >= from && d <= to;
  };
  const appts = s.appointments.filter((a) => inRange(a.startsAt));
  const byDay = new Map<string, Record<string, number>>();
  for (const a of appts) {
    const d = localDateISO(new Date(a.startsAt), TZ);
    const e = byDay.get(d) ?? {};
    e[a.status] = (e[a.status] ?? 0) + 1;
    byDay.set(d, e);
  }
  const payments = s.invoices.flatMap((i) => i.payments.map((p) => ({ ...p, invoice: i })));
  const revenue = payments.filter((p) => inRange(p.paidAt)).reduce((t, p) => t + p.amountPaise, 0);
  const completed = appts.filter((a) => a.status === 'COMPLETED').length;
  const noShow = appts.filter((a) => a.status === 'NO_SHOW').length;
  const months = new Map<string, number>();
  for (const p of payments) months.set(p.paidAt.slice(0, 7), (months.get(p.paidAt.slice(0, 7)) ?? 0) + p.amountPaise);
  // backfill a plausible year so the chart has shape
  const monthly = Array.from({ length: 12 }, (_, i) => {
    const d = new Date();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - (11 - i));
    const key = d.toISOString().slice(0, 7);
    const base = 1_850_000_00 + Math.round(Math.sin(i / 2) * 22_000_000) + i * 6_000_000;
    const collected = months.get(key) ?? base;
    return { month: key, collectedPaise: collected, refundedPaise: Math.round(collected * 0.012), netPaise: Math.round(collected * 0.988) };
  });
  const requested = appts.length;
  const confirmed = appts.filter((a) => ['CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED', 'NO_SHOW'].includes(a.status)).length;
  const attended = appts.filter((a) => ['COMPLETED', 'CHECKED_IN', 'IN_PROGRESS'].includes(a.status)).length;
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
  const patientsSeen = new Set(appts.filter((a) => a.status === 'COMPLETED').map((a) => a.patientId));
  const newPatients = s.patients.filter((p) => inRange(p.createdAt)).length;
  const bySource = new Map<string, { leads: number; converted: number }>();
  for (const a of appts) {
    const src = a.source.toLowerCase().replace('_', '-');
    const e = bySource.get(src) ?? { leads: 0, converted: 0 };
    e.leads++;
    if (a.status !== 'CANCELLED') e.converted++;
    bySource.set(src, e);
  }
  const workDays = Array.from({ length: 30 }, (_, i) => addDaysISO(from, i)).filter((d) => d <= to);
  return {
    range: { from, to, timeZone: TZ },
    kpis: {
      appointments: appts.filter((a) => !['CANCELLED', 'REJECTED'].includes(a.status)).length,
      revenuePaise: revenue,
      newPatients: Math.max(newPatients, 9),
      noShowRate: pct(noShow, completed + noShow),
      pendingApprovals: s.appointments.filter((a) => a.status === 'PENDING' && new Date(a.startsAt) > new Date()).length,
      totalPatients: s.patients.length,
      appointmentsToday: s.appointments.filter((a) => a.startsAt.slice(0, 10) === to && !['CANCELLED', 'REJECTED'].includes(a.status)).length,
      outstandingPaise: s.invoices.filter((i) => ['ISSUED', 'PARTIALLY_PAID'].includes(i.status)).reduce((x, i) => x + i.totalPaise - i.amountPaidPaise, 0),
      change: { appointments: 8.4, revenue: 12.7, newPatients: 15.2, noShowRate: -1.3 },
    },
    daily: [...byDay.entries()].sort().map(([date, e]) => ({
      date,
      total: Object.values(e).reduce((x, y) => x + y, 0),
      completed: e.COMPLETED ?? 0,
      confirmed: (e.CONFIRMED ?? 0) + (e.CHECKED_IN ?? 0) + (e.IN_PROGRESS ?? 0),
      pending: e.PENDING ?? 0,
      cancelled: (e.CANCELLED ?? 0) + (e.REJECTED ?? 0),
      noShow: e.NO_SHOW ?? 0,
    })),
    revenue: monthly,
    funnel: { requested, confirmed, attended, confirmationRate: pct(confirmed, requested), attendanceRate: pct(attended, confirmed) },
    leads: {
      total: requested + 37,
      converted: confirmed,
      conversionRate: pct(confirmed, requested + 37),
      bySource: [...bySource.entries()].map(([source, v]) => ({ source, ...v, rate: pct(v.converted, v.leads) })).sort((a, b) => b.leads - a.leads),
    },
    utilization: CATALOG_DOCTORS.map((d) => {
      const mine = appts.filter((a) => a.doctorId === docId(d.slug) && a.status !== 'CANCELLED');
      const booked = mine.reduce((t, a) => t + (new Date(a.endsAt).getTime() - new Date(a.startsAt).getTime()) / 60_000, 0);
      const perDay = d.schedule.reduce((t, b) => t + (b.end - b.start) - (b.lunch ? b.lunch[1] - b.lunch[0] : 0), 0);
      const available = workDays.filter((w) => d.schedule.some((b) => b.days.includes(new Date(`${w}T00:00:00Z`).getUTCDay()))).length * perDay;
      return { doctorId: docId(d.slug), name: `${d.title} ${d.displayName}`, color: d.colorHex, availableMinutes: available, bookedMinutes: booked, completed: mine.filter((a) => a.status === 'COMPLETED').length, utilization: pct(booked, available) };
    }),
    patientsMix: { new: Math.round(patientsSeen.size * 0.34), returning: Math.round(patientsSeen.size * 0.66), returningShare: 66 },
    treatments: CATALOG_SERVICES.map((sv) => {
      const mine = appts.filter((a) => a.serviceId === svcId(sv.slug));
      const rev = s.invoices.filter((i) => i.items.some((it) => it.serviceId === svcId(sv.slug)) && i.issuedAt && inRange(i.issuedAt)).reduce((t, i) => t + i.totalPaise, 0);
      return { serviceId: svcId(sv.slug), name: sv.name, category: sv.category, booked: mine.length, completed: mine.filter((a) => a.status === 'COMPLETED').length, revenuePaise: rev, planAcceptanceRate: 55 + ((sv.sortOrder * 7) % 35) };
    }).sort((a, b) => b.revenuePaise - a.revenuePaise),
    marketing: [
      { campaignId: 'c1', name: 'Aligner Season — Instagram', channel: 'Instagram', spendPaise: 12_000_000, leads: 64, converted: 11, revenuePaise: 61_000_000, costPerLeadPaise: 187_500, roi: 408.3 },
      { campaignId: 'c2', name: 'Implant Awareness — Google Search', channel: 'Google Ads', spendPaise: 18_000_000, leads: 41, converted: 7, revenuePaise: 47_500_000, costPerLeadPaise: 439_024, roi: 163.9 },
      { campaignId: 'c3', name: 'Wedding Smile Edit — Email', channel: 'Email', spendPaise: 1_500_000, leads: 22, converted: 6, revenuePaise: 14_400_000, costPerLeadPaise: 68_182, roi: 860 },
    ],
  };
}

function insights(date: string) {
  const s = load();
  const clinic = clinicCalendar();
  const onDay = s.appointments.filter((a) => localDateISO(new Date(a.startsAt), TZ) === date && ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'].includes(a.status));
  const docs = CATALOG_DOCTORS.map((d) => {
    const { gaps, utilization } = idleGaps(clinic, doctorCalendar(d.slug, s.appointments), date);
    return {
      doctor: { id: docId(d.slug), displayName: d.displayName, colorHex: d.colorHex },
      utilization: Math.round(utilization * 100),
      idleMinutes: gaps.reduce((t, g) => t + g.minutes, 0),
      gaps: gaps.filter((g) => g.minutes >= 30).map((g) => ({ from: minutesToHHMM(g.startMinute), to: minutesToHHMM(g.endMinute), minutes: g.minutes })),
    };
  });
  return {
    date,
    modelVersion: 'prior-2026.1',
    clinicUtilization: Math.round(docs.reduce((t, d) => t + d.utilization, 0) / docs.length),
    expectedNoShows: Math.round(onDay.reduce((t, a) => t + a.noShowRisk, 0) * 10) / 10,
    doctors: docs,
    highRisk: onDay
      .filter((a) => a.noShowRisk >= 0.2)
      .map((a) => {
        const p = s.patients.find((x) => x.id === a.patientId)!;
        return { id: a.id, reference: a.reference, patient: `${p.firstName} ${p.lastName}`, time: minutesToHHMM(localMinuteOfDay(new Date(a.startsAt), TZ)), service: svc(a.serviceId).name, risk: a.noShowRisk, drivers: a.noShowDrivers, action: 'Call to confirm, or offer a deposit-backed slot' };
      }),
    pendingApprovals: onDay.filter((a) => a.status === 'PENDING').map((a) => ({ id: a.id, reference: a.reference, service: svc(a.serviceId).name, time: minutesToHHMM(localMinuteOfDay(new Date(a.startsAt), TZ)) })),
  };
}

function concierge(message: string) {
  const m = message.toLowerCase();
  if (/(swell|bleed|knocked|trauma|severe|unbearable|emergency)/.test(m)) {
    return 'I’m sorry you’re going through this. Please call our emergency line now on +91 98200 00000 so a dentist can guide you immediately. If swelling is spreading to your eye or neck, or you have difficulty breathing or swallowing, go to the nearest hospital emergency department. I’ve alerted our team.';
  }
  if (/(price|cost|fee|how much|charges|emi)/.test(m)) {
    return 'Here are starting fees — your dentist confirms the final fee after examination:\n• Consultation — ₹1,500\n• Whitening — ₹18,000\n• Root canal (microscope) — from ₹9,500\n• Implants — from ₹45,000 per implant\n• Clear aligners — from ₹55,000\nEMI plans are available on treatment plans, subject to approval. Shall I find you a consultation time?';
  }
  if (/(hour|open|timing|sunday|close)/.test(m)) {
    return 'We’re open Monday to Saturday, 9:00 AM – 8:00 PM IST. Sundays are closed, but our emergency line is available. Would you like me to find you a time?';
  }
  if (/(book|appointment|slot|available|schedule|consult)/.test(m)) {
    const res = availability(new URLSearchParams({ serviceId: svcId('consultation'), days: '5' }));
    const opts = res.recommended.slice(0, 3).map((sl) => {
      const d = doc(sl.doctorId);
      return `• ${new Intl.DateTimeFormat('en-IN', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(sl.start))} with Dr. ${d.displayName}`;
    });
    return `Lovely — here are the best consultation times I can see:\n${opts.join('\n')}\nTell me which suits you, along with your name and mobile number, and I’ll submit the request. Bookings are confirmed by our concierge team, and you’ll get WhatsApp, SMS and email confirmations.`;
  }
  return 'I’m Aria, your äesthetiq concierge. I can share treatment information and fees, check real availability, book or reschedule visits, or arrange a call back. What would you like to do?';
}

// ───────────────────────── router ─────────────────────────
type Handler = (ctx: { params: Record<string, string>; query: URLSearchParams; body: Record<string, unknown>; token: string | null }) => unknown;
const routes: [string, RegExp, string[], Handler][] = [];
function route(method: string, pattern: string, handler: Handler) {
  const names: string[] = [];
  const re = new RegExp(`^${pattern.replace(/:([a-zA-Z]+)/g, (_, n) => (names.push(n), '([^/]+)'))}$`);
  routes.push([method, re, names, handler]);
}

// auth
route('POST', '/auth/login', ({ body }) => {
  const u = userFor(String(body.email ?? ''));
  if (!u) fail(401, 'Use one of the demo accounts listed below.');
  return session(u!);
});
route('POST', '/auth/register', ({ body }) => {
  const s = load();
  const id = `pat_${String(s.patients.length + 1).padStart(3, '0')}`;
  s.patients.push({ id, patientCode: `AF-2026-${String(s.patients.length + 1).padStart(6, '0')}`, firstName: String(body.firstName), lastName: String(body.lastName), phone: String(body.phone), email: String(body.email), dateOfBirth: String(body.dateOfBirth), gender: 'UNDISCLOSED', city: 'Mumbai', createdAt: new Date().toISOString(), allergies: [], medications: [], conditions: [] });
  save();
  return session({ ...userFor('asha@demo.aesthetiq')!, firstName: String(body.firstName), lastName: String(body.lastName), patientId: id, patientCode: s.patients.at(-1)!.patientCode });
});
route('POST', '/auth/logout', () => {
  sessionStorage.removeItem(SESSION_KEY);
  return undefined;
});
route('GET', '/auth/me', ({ token }) => requireUser(token));
route('POST', '/auth/mfa/setup', () => ({ otpauthUrl: 'otpauth://totp/demo', secret: 'JBSWY3DPEHPK3PXP', qrDataUrl: '' }));
route('POST', '/auth/mfa/enable', ({ token }) => ({ recoveryCodes: ['DEMO2K7Q9P', 'DEMOX4M8RT'], accessToken: token, user: requireUser(token) }));
route('POST', '/auth/password/forgot', () => ({ message: 'If that email is registered, a reset link is on its way.' }));

// catalog
route('GET', '/services', () => CATALOG_SERVICES.map(svcDTO));
route('GET', '/doctors', () => CATALOG_DOCTORS.map(docDTO));

// scheduling
route('GET', '/scheduling/availability', ({ query }) => availability(query));
route('POST', '/scheduling/holds', () => ({ holdToken: `hold_${Date.now()}`, expiresAt: new Date(Date.now() + 300_000).toISOString() }));
route('GET', '/scheduling/insights', ({ query, token }) => (requireUser(token, ...STAFF), insights(query.get('date') ?? localDateISO(new Date(), TZ))));

// appointments
route('POST', '/appointments', ({ body, token }) => {
  const s = load();
  const user = currentUser(token);
  const sv = svc(String(body.serviceId));
  const start = new Date(String(body.start));
  const date = localDateISO(start, TZ);
  const check = checkSlot(clinicCalendar(), doctorCalendar(doc(String(body.doctorId)).slug, s.appointments), start, sv.durationMinutes, sv.bufferMinutes, {
    now: new Date(),
    minLeadMinutes: 120,
    date,
    startMinute: localMinuteOfDay(start, TZ),
  });
  if (!check.ok) fail(409, 'That time was just booked. Please pick another slot.', `SLOT_${check.reason}`);
  let patientId = user?.patientId;
  if (!patientId) {
    const p = body.patient as Record<string, string>;
    const existing = s.patients.find((x) => x.phone === p.phone);
    patientId = existing?.id;
    if (!patientId) {
      patientId = `pat_${String(s.patients.length + 1).padStart(3, '0')}`;
      s.patients.push({ id: patientId, patientCode: `AF-2026-${String(s.patients.length + 1).padStart(6, '0')}`, firstName: p.firstName!, lastName: p.lastName!, phone: p.phone!, email: p.email ?? '', dateOfBirth: '1990-01-01', gender: 'UNDISCLOSED', city: 'Mumbai', createdAt: new Date().toISOString(), allergies: [], medications: [], conditions: [] });
    }
  }
  const a: DemoAppointment = {
    id: `apt_${Date.now()}`,
    reference: generateBookingReference(),
    patientId,
    doctorId: String(body.doctorId),
    serviceId: String(body.serviceId),
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + sv.durationMinutes * 60_000).toISOString(),
    bufferMinutes: sv.bufferMinutes,
    status: 'PENDING',
    source: user ? 'PATIENT_PORTAL' : 'WEBSITE',
    mode: (body.mode as 'IN_CLINIC') ?? 'IN_CLINIC',
    patientNotes: body.notes as string | undefined,
    noShowRisk: 0.11,
    noShowDrivers: ['First visit to the clinic'],
    createdAt: new Date().toISOString(),
    history: [{ toStatus: 'PENDING', at: new Date().toISOString(), note: 'Booked via website' }],
  };
  s.appointments.push(a);
  s.notifications.unshift({ id: `ntf_${Date.now()}`, channel: 'WHATSAPP', template: 'appointment_requested', status: 'SKIPPED', error: 'Demo mode — not sent', attempts: 1, createdAt: new Date().toISOString(), recipient: '***' + s.patients.find((x) => x.id === patientId)!.phone.slice(-4) });
  save();
  return apptDTO(a);
});
route('POST', '/appointments/staff', ({ body, token }) => {
  requireUser(token, ...STAFF);
  const s = load();
  const sv = svc(String(body.serviceId));
  const start = new Date(String(body.start));
  const check = checkSlot(clinicCalendar(), doctorCalendar(doc(String(body.doctorId)).slug, s.appointments), start, sv.durationMinutes, sv.bufferMinutes, {
    now: new Date(),
    minLeadMinutes: 0,
    date: localDateISO(start, TZ),
    startMinute: localMinuteOfDay(start, TZ),
  });
  if (!check.ok) fail(409, 'That time is no longer available. Please pick another slot.', `SLOT_${check.reason}`);
  const patientId = String(body.patientId ?? '');
  if (!s.patients.some((x) => x.id === patientId)) fail(404, 'Patient not found');
  const a: DemoAppointment = {
    id: `apt_${Date.now()}`,
    reference: generateBookingReference(),
    patientId,
    doctorId: String(body.doctorId),
    serviceId: String(body.serviceId),
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + sv.durationMinutes * 60_000).toISOString(),
    bufferMinutes: sv.bufferMinutes,
    status: 'CONFIRMED',
    source: 'RECEPTION',
    mode: 'IN_CLINIC',
    patientNotes: body.notes as string | undefined,
    noShowRisk: 0.08,
    noShowDrivers: [],
    createdAt: new Date().toISOString(),
    history: [{ toStatus: 'CONFIRMED', at: new Date().toISOString(), note: 'Booked by front desk' }],
  };
  s.appointments.push(a);
  save();
  return apptDTO(a);
});
route('GET', '/appointments/day', ({ query, token }) => {
  const u = requireUser(token, ...STAFF);
  const s = load();
  const date = query.get('date') ?? localDateISO(new Date(), TZ);
  const wanted = query.get('doctorId') ?? u.doctorId;
  const cat = CATALOG_DOCTORS.find((d) => docId(d.slug) === wanted) ?? CATALOG_DOCTORS[0]!;
  const mine = { id: docId(cat.slug), displayName: cat.displayName, title: cat.title };
  const appointments = s.appointments.filter((a) => a.doctorId === mine.id && localDateISO(new Date(a.startsAt), TZ) === date).sort((a, b) => a.startsAt.localeCompare(b.startsAt)).map(apptDTO);
  const pendingAppointments = s.appointments.filter((a) => a.doctorId === mine.id && a.status === 'PENDING' && new Date(a.startsAt) > new Date()).map(apptDTO);
  return { date, timeZone: TZ, doctor: { id: mine.id, displayName: mine.displayName, title: mine.title }, appointments, pendingAppointments };
});
route('GET', '/visit-requests', () => []);
route('GET', '/me/visit-requests', () => []);
route('GET', '/files/uploads/mine', () => []);
route('GET', '/settings/booking', () => ({ sameDayCutoff: null }));
route('GET', '/inbox', () => []);
route('GET', '/inbox/unread-count', () => ({ unread: 0 }));
route('GET', '/appointments', ({ query, token }) => {
  requireUser(token, ...STAFF);
  const s = load();
  const status = query.get('status');
  const from = query.get('from');
  const to = query.get('to');
  let items = s.appointments.filter((a) => (!status || a.status === status) && (!from || localDateISO(new Date(a.startsAt), TZ) >= from) && (!to || localDateISO(new Date(a.startsAt), TZ) <= to));
  const asc = (query.get('sort') ?? (status === 'PENDING' ? 'asc' : 'desc')) === 'asc';
  items = items.sort((a, b) => (asc ? a.startsAt.localeCompare(b.startsAt) : b.startsAt.localeCompare(a.startsAt)));
  const page = Number(query.get('page') ?? 1);
  const pageSize = Number(query.get('pageSize') ?? 25);
  return { items: items.slice((page - 1) * pageSize, page * pageSize).map(apptDTO), total: items.length, page, pageSize };
});
route('GET', '/appointments/:id', ({ params }) => apptDTO(load().appointments.find((a) => a.id === params.id) ?? fail(404, 'Not found')));
const act = (name: string, to: AppointmentStatus) =>
  route('POST', `/appointments/:id/${name}`, ({ params, body, token }) => {
    requireUser(token);
    const a = load().appointments.find((x) => x.id === params.id) ?? fail(404, 'Not found');
    if (to === 'REJECTED') a.rejectionReason = String(body.reason ?? '');
    if (to === 'CHECKED_IN') {
      a.waitingToken = Math.max(0, ...load().appointments.map((x) => x.waitingToken ?? 0)) + 1;
      a.waitingStatus = 'WAITING';
    }
    if (to === 'IN_PROGRESS') a.waitingStatus = 'IN_CHAIR';
    if (to === 'COMPLETED') a.waitingStatus = 'DONE';
    return transition(a, to, body.note as string | undefined);
  });
act('approve', 'CONFIRMED');
act('reject', 'REJECTED');
act('cancel', 'CANCELLED');
act('check-in', 'CHECKED_IN');
act('start', 'IN_PROGRESS');
act('complete', 'COMPLETED');
act('no-show', 'NO_SHOW');
route('POST', '/appointments/:id/reschedule', ({ params, body, token }) => {
  const u = requireUser(token);
  const a = load().appointments.find((x) => x.id === params.id) ?? fail(404, 'Not found');
  const sv = svc(a.serviceId);
  a.startsAt = String(body.start);
  a.endsAt = new Date(new Date(a.startsAt).getTime() + sv.durationMinutes * 60_000).toISOString();
  if (u.role === 'PATIENT') a.status = 'PENDING';
  a.history.push({ toStatus: a.status, note: 'Rescheduled', at: new Date().toISOString() });
  save();
  return apptDTO(a);
});
route('GET', '/waiting-room', ({ token }) => {
  requireUser(token, ...STAFF);
  return load()
    .appointments.filter((a) => a.waitingToken)
    .sort((a, b) => a.waitingToken! - b.waitingToken!)
    .map((a) => {
      const d = apptDTO(a);
      return { id: `wr_${a.id}`, token: a.waitingToken, status: a.waitingStatus, checkedInAt: a.startsAt, waitingMinutes: Math.max(0, Math.round((Date.now() - new Date(a.startsAt).getTime()) / 60_000)), patient: d.patient, appointment: { id: a.id, startsAt: a.startsAt, reference: a.reference, doctor: d.doctor, service: d.service } };
    });
});
route('PATCH', '/waiting-room/:id', ({ params, body }) => {
  const a = load().appointments.find((x) => `wr_${x.id}` === params.id) ?? fail(404, 'Not found');
  a.waitingStatus = String(body.status);
  save();
  return { ok: true };
});

// patients & records
const patientDTO = (id: string) => {
  const s = load();
  const p = s.patients.find((x) => x.id === id) ?? fail(404, 'Patient not found');
  const upcoming = s.appointments.filter((a) => a.patientId === id && new Date(a.startsAt) > new Date() && ['PENDING', 'CONFIRMED'].includes(a.status)).sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  const outstanding = s.invoices.filter((i) => i.patientId === id && ['ISSUED', 'PARTIALLY_PAID'].includes(i.status)).reduce((t, i) => t + i.totalPaise - i.amountPaidPaise, 0);
  return {
    ...p,
    medicalHistory: { conditions: p.conditions, surgeries: [], smoker: false, bloodThinners: false },
    dentalHistory: { chiefComplaint: p.id === 'pat_001' ? 'Missing lower-left molar; would like a brighter smile' : null, previousTreatments: [] },
    upcomingAppointment: upcoming ? apptDTO(upcoming) : null,
    outstandingPaise: outstanding,
  };
};
route('GET', '/patients', ({ query, token }) => {
  requireUser(token, ...STAFF);
  const s = load();
  const page = Number(query.get('page') ?? 1);
  const pageSize = Number(query.get('pageSize') ?? 25);
  const items = [...s.patients].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize };
});
route('GET', '/patients/search', ({ query, token }) => {
  requireUser(token, ...STAFF);
  const q = (query.get('q') ?? '').toLowerCase();
  return load()
    .patients.filter((p) => `${p.firstName} ${p.lastName} ${p.patientCode} ${p.phone} ${p.email}`.toLowerCase().includes(q))
    .slice(0, 20)
    .map((p) => ({ ...p, score: 1 }));
});
// ── New portal features (demo: read-only, illustrative) ─────────────────────────
route('GET', '/patients/identify', ({ query, token }) => {
  requireUser(token, ...STAFF);
  const q = (query.get('q') ?? '').toLowerCase();
  return load()
    .patients.filter((p) => `${p.firstName} ${p.lastName} ${p.patientCode} ${p.phone}`.toLowerCase().includes(q))
    .slice(0, 10)
    .map((p) => ({ id: p.id, patientCode: p.patientCode, firstName: p.firstName, lastName: p.lastName, birthYear: p.dateOfBirth ? Number(p.dateOfBirth.slice(0, 4)) : null, phoneLast4: p.phone.slice(-4) }));
});
route('GET', '/patients/lookup', ({ query, token }) => {
  requireUser(token, 'SUPER_ADMIN', 'DOCTOR');
  const digits = (query.get('phone') ?? '').replace(/\D/g, '').slice(-10);
  if (digits.length < 6) return { query: null, patients: [] };
  const s = load();
  const patients = s.patients
    .filter((p) => p.phone.replace(/\D/g, '').endsWith(digits))
    .map((p) => ({ ...p, visits: s.appointments.filter((a) => a.patientId === p.id).length, upcoming: null, lastVisit: null }));
  return { query: `+91${digits}`, patients };
});
route('GET', '/patients/:id', ({ params, token }) => (requireUser(token, ...STAFF), patientDTO(params.id!)));
route('GET', '/patients/:id/timeline', ({ params, token }) => {
  requireUser(token, ...STAFF);
  const s = load();
  const id = params.id!;
  return {
    appointments: s.appointments.filter((a) => a.patientId === id).sort((a, b) => b.startsAt.localeCompare(a.startsAt)).map(apptDTO),
    notes: s.notes.filter((n) => n.patientId === id).map((n) => ({ ...n, author: { firstName: n.authorName, lastName: '' } })),
    diagnoses: s.diagnoses.filter((d) => d.patientId === id),
    plans: s.plans.filter((p) => p.patientId === id).map((p) => planDTO(p.id)),
    prescriptions: s.prescriptions.filter((r) => r.patientId === id).map(rxDTO),
    files: s.files.filter((f) => f.patientId === id),
  };
});
route('GET', '/patients/:id/chart', ({ params }) => ({ teeth: params.id === 'pat_001' ? load().chart : [], history: [] }));
route('POST', '/patients/:id/notes', ({ params, body, token }) => {
  const u = requireUser(token, ...STAFF);
  const n = { id: `note_${Date.now()}`, patientId: params.id!, authorName: `${u.firstName} ${u.lastName}`, ...(body as object), signedAt: body.sign ? new Date().toISOString() : undefined, createdAt: new Date().toISOString() };
  load().notes.unshift(n);
  save();
  return n;
});
route('POST', '/patients/:id/diagnoses', ({ params, body }) => {
  const d = { id: `dx_${Date.now()}`, patientId: params.id!, code: body.code as string | undefined, description: String(body.description), teeth: (body.teeth as number[]) ?? [], createdAt: new Date().toISOString() };
  load().diagnoses.unshift(d);
  save();
  return d;
});
route('POST', '/patients', ({ body, token }) => {
  requireUser(token, ...STAFF);
  const s = load();
  const p = { id: `pat_${String(s.patients.length + 1).padStart(3, '0')}`, patientCode: `AF-2026-${String(s.patients.length + 1).padStart(6, '0')}`, firstName: String(body.firstName), lastName: String(body.lastName), phone: String(body.phone), email: String(body.email ?? ''), dateOfBirth: String(body.dateOfBirth ?? ''), gender: 'UNDISCLOSED' as const, city: 'Mumbai', createdAt: new Date().toISOString(), allergies: [], medications: [], conditions: [] };
  s.patients.push(p);
  save();
  return p;
});

const planDTO = (id: string) => {
  const p = load().plans.find((x) => x.id === id)!;
  const d = doc(p.doctorId);
  return { ...p, doctor: { displayName: d.displayName, title: d.title }, items: p.items.map((i) => ({ ...i, service: { name: svc(i.serviceId).name } })) };
};
const rxDTO = (r: DemoState['prescriptions'][number]) => ({ ...r, doctor: { displayName: doc(r.doctorId).displayName, title: 'Dr.' }, fileId: `file_rx_${r.id}` });

route('GET', '/patients/:id/treatment-plans', ({ params, token }) => {
  const u = requireUser(token);
  if (u.role === 'PATIENT' && u.patientId !== params.id) fail(403, 'You can only access your own records');
  return load().plans.filter((p) => p.patientId === params.id && (u.role !== 'PATIENT' || p.status !== 'DRAFT')).map((p) => planDTO(p.id));
});
route('POST', '/treatment-plans/:id/accept', ({ params }) => {
  const p = load().plans.find((x) => x.id === params.id) ?? fail(404, 'Not found');
  p.status = 'ACCEPTED';
  p.acceptedAt = new Date().toISOString();
  save();
  return planDTO(p.id);
});
route('GET', '/patients/:id/prescriptions', ({ params, token }) => {
  const u = requireUser(token);
  if (u.role === 'PATIENT' && u.patientId !== params.id) fail(403, 'You can only access your own records');
  return load().prescriptions.filter((r) => r.patientId === params.id).map(rxDTO);
});
route('POST', '/patients/:id/prescriptions', ({ params, body, token }) => {
  const u = requireUser(token, 'DOCTOR', 'SUPER_ADMIN');
  const r = { id: `rx_${Date.now()}`, patientId: params.id!, doctorId: u.doctorId ?? docId('dr-ananya-mehra'), issuedAt: new Date().toISOString(), notes: body.notes as string | undefined, items: ((body.items as object[]) ?? []).map((i, k) => ({ id: `rxi_${Date.now()}_${k}`, ...(i as { drug: string; dosage: string; frequency: string; durationDays: number }) })) };
  load().prescriptions.unshift(r);
  save();
  return rxDTO(r);
});
route('GET', '/files', ({ query, token }) => {
  const u = requireUser(token);
  const pid = query.get('patientId');
  if (u.role === 'PATIENT' && u.patientId !== pid) fail(403, 'You can only access your own records');
  return load().files.filter((f) => f.patientId === pid && (!query.get('kind') || f.kind === query.get('kind')));
});
route('DELETE', '/files/:id', () => ({ ok: true }));
// The booking assistant needs Gemini and the real API; the demo hides it.
route('GET', '/ai/portal-assistant/status', () => ({ enabled: false }));
// Revenue Recovery needs the real database (Supabase); the demo explains that instead of failing.
route('GET', '/recovery/session', () => fail(503, 'Revenue Recovery needs the real database, so it isn’t part of the demo.', 'RECOVERY_NOT_CONFIGURED'));
route('GET', '/files/:id/download', () => ({ url: '#demo-download', expiresInSeconds: 300 }));

// billing
const invDTO = (i: DemoState['invoices'][number]) => {
  const p = load().patients.find((x) => x.id === i.patientId)!;
  return { ...i, amountRefundedPaise: 0, patient: { firstName: p.firstName, lastName: p.lastName, patientCode: p.patientCode }, balancePaise: i.totalPaise - i.amountPaidPaise };
};
route('GET', '/billing/invoices', ({ query, token }) => {
  const u = requireUser(token);
  const pid = u.role === 'PATIENT' ? u.patientId : query.get('patientId');
  const status = query.get('status');
  const items = load().invoices.filter((i) => (!pid || i.patientId === pid) && (!status || i.status === status)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { items: items.slice(0, Number(query.get('pageSize') ?? 25)).map(invDTO), total: items.length };
});
route('GET', '/billing/invoices/:id', ({ params }) => invDTO(load().invoices.find((i) => i.id === params.id) ?? fail(404, 'Not found')));
route('POST', '/billing/invoices/:id/online-order', ({ params }) => {
  // Demo: settle the balance instantly instead of opening Razorpay Checkout.
  const i = load().invoices.find((x) => x.id === params.id) ?? fail(404, 'Not found');
  const due = i.totalPaise - i.amountPaidPaise;
  i.payments.push({ id: `pay_${Date.now()}`, amountPaise: due, method: 'GATEWAY', paidAt: new Date().toISOString(), status: 'SUCCEEDED' });
  i.amountPaidPaise = i.totalPaise;
  i.status = 'PAID';
  save();
  return { demoPaid: true, amount: due };
});
route('POST', '/billing/payments', ({ body, token }) => {
  requireUser(token, 'SUPER_ADMIN', 'RECEPTIONIST', 'FINANCE');
  const i = load().invoices.find((x) => x.id === body.invoiceId) ?? fail(404, 'Not found');
  const amt = Number(body.amountPaise);
  if (amt > i.totalPaise - i.amountPaidPaise) fail(400, 'Amount exceeds the balance due');
  i.payments.push({ id: `pay_${Date.now()}`, amountPaise: amt, method: String(body.method), paidAt: new Date().toISOString(), status: 'SUCCEEDED' });
  i.amountPaidPaise += amt;
  i.status = i.amountPaidPaise >= i.totalPaise ? 'PAID' : 'PARTIALLY_PAID';
  save();
  return { ok: true };
});
route('POST', '/billing/invoices', ({ body, token }) => {
  requireUser(token, 'SUPER_ADMIN', 'FINANCE');
  const s = load();
  const items = body.items as { description: string; quantity: number; unitPricePaise: number; discountPaise?: number; gstRate: number; serviceId?: string }[];
  const t = computeInvoice(items, { clinicStateCode: '27', placeOfSupplyStateCode: '27' });
  const inv = { id: `inv_${Date.now()}`, number: `AF/2627/${String(200 + s.invoices.length).padStart(6, '0')}`, patientId: String(body.patientId), status: 'ISSUED' as const, items: t.lines.map((l, k) => ({ id: `ii_${Date.now()}_${k}`, description: l.description, quantity: l.quantity, unitPricePaise: l.unitPricePaise, gstRate: l.gstRate, totalPaise: l.totalPaise, serviceId: items[k]!.serviceId })), taxablePaise: t.taxablePaise, cgstPaise: t.cgstPaise, sgstPaise: t.sgstPaise, igstPaise: t.igstPaise, totalPaise: t.grandTotalPaise, amountPaidPaise: 0, issuedAt: new Date().toISOString(), dueDate: addDaysISO(localDateISO(new Date(), TZ), 15), createdAt: new Date().toISOString(), payments: [], emiPlan: null };
  s.invoices.unshift(inv);
  save();
  return invDTO(inv);
});
route('GET', '/billing/outstanding', ({ token }) => {
  requireUser(token, ...STAFF);
  const open = load().invoices.filter((i) => ['ISSUED', 'PARTIALLY_PAID'].includes(i.status));
  const items = open.map((i) => {
    const age = Math.max(0, Math.floor((Date.now() - new Date(i.dueDate ?? i.createdAt).getTime()) / 86_400_000));
    const p = load().patients.find((x) => x.id === i.patientId)!;
    return { id: i.id, number: i.number, patient: { id: p.id, firstName: p.firstName, lastName: p.lastName, patientCode: p.patientCode, phone: p.phone }, balancePaise: i.totalPaise - i.amountPaidPaise, ageDays: age };
  });
  const bucket = (lo: number, hi: number) => items.filter((i) => i.ageDays > lo && i.ageDays <= hi).reduce((t, i) => t + i.balancePaise, 0);
  return {
    totalPaise: items.reduce((t, i) => t + i.balancePaise, 0),
    buckets: { current: items.filter((i) => i.ageDays === 0).reduce((t, i) => t + i.balancePaise, 0), d30: bucket(0, 30), d60: bucket(30, 60), d90: bucket(60, 99999) },
    items,
    emiDue: [],
  };
});
route('GET', '/billing/reports/financial', ({ token }) => {
  requireUser(token, 'SUPER_ADMIN', 'FINANCE');
  const inv = load().invoices;
  const pays = inv.flatMap((i) => i.payments);
  const sum = (f: (i: DemoState['invoices'][number]) => number) => inv.reduce((t, i) => t + f(i), 0);
  const byMethod = new Map<string, number>();
  for (const p of pays) byMethod.set(p.method, (byMethod.get(p.method) ?? 0) + p.amountPaise);
  return {
    collectedPaise: pays.reduce((t, p) => t + p.amountPaise, 0),
    refundedPaise: 0,
    netPaise: pays.reduce((t, p) => t + p.amountPaise, 0),
    paymentsCount: pays.length,
    invoiced: { count: inv.length, totalPaise: sum((i) => i.totalPaise), taxablePaise: sum((i) => i.taxablePaise), cgstPaise: sum((i) => i.cgstPaise), sgstPaise: sum((i) => i.sgstPaise), igstPaise: 0 },
    byMethod: [...byMethod.entries()].map(([method, amountPaise]) => ({ method, amountPaise })),
    byCategory: [],
  };
});

// analytics, staff, audit, notifications, leads
route('GET', '/analytics/dashboard', ({ query, token }) => (requireUser(token, 'SUPER_ADMIN', 'FINANCE'), analytics(query)));
route('GET', '/staff', ({ token }) => {
  requireUser(token, 'SUPER_ADMIN');
  return [
    ...DEMO_ACCOUNTS.filter((a) => a.role !== 'PATIENT').map((a, i) => ({ id: `usr_${i}`, email: a.email, firstName: a.firstName, lastName: a.lastName, role: a.role, status: 'ACTIVE', mfaEnabled: true, lastLoginAt: new Date(Date.now() - i * 3_600_000).toISOString(), staffProfile: { designation: a.label } })),
    ...CATALOG_DOCTORS.slice(1).map((d, i) => ({ id: `usr_doc_${i}`, email: d.email, firstName: d.firstName, lastName: d.lastName, role: 'DOCTOR', status: 'ACTIVE', mfaEnabled: i % 2 === 0, lastLoginAt: new Date(Date.now() - (i + 2) * 7_200_000).toISOString(), staffProfile: { designation: d.specialization } })),
  ];
});
const demoWindows = new Map<string, { dayOfWeek: number; startMinute: number; endMinute: number; kind: string; label?: string }[]>();
const defaultWindows = () =>
  [1, 2, 3, 4, 5, 6].flatMap((d) => [
    { dayOfWeek: d, startMinute: 600, endMinute: 1080, kind: 'WORK' },
    { dayOfWeek: d, startMinute: 780, endMinute: 840, kind: 'BREAK', label: 'Lunch' },
  ]);
route('GET', '/scheduling/doctors/:id/windows', ({ params }) => demoWindows.get(params.id!) ?? defaultWindows());
route('PUT', '/scheduling/doctors/:id/windows', ({ params, body }) => {
  demoWindows.set(params.id!, body.windows as never);
  return demoWindows.get(params.id!);
});
route('PATCH', '/staff/:id', ({ params, body }) => ({ id: params.id, ...body }));
route('POST', '/staff/:id/reset-mfa', () => ({ ok: true }));
route('PATCH', '/patients/:id', ({ params, body, token }) => {
  requireUser(token, ...STAFF);
  const p = load().patients.find((x) => x.id === params.id) ?? fail(404, 'Patient not found');
  Object.assign(p, body);
  save();
  return p;
});
route('POST', '/staff', ({ body }) => ({ id: `usr_${Date.now()}`, ...body, status: 'ACTIVE', mfaEnabled: false }));
route('GET', '/audit', ({ token }) => (requireUser(token, 'SUPER_ADMIN'), { items: load().audit.map((a) => ({ ...a, actor: { firstName: a.actor, lastName: '', email: '' }, actorRole: a.role, entityId: a.entity })), total: load().audit.length }));
route('GET', '/audit/verify', () => ({ ok: true, checked: load().audit.length }));
route('GET', '/notifications', ({ token }) => (requireUser(token, ...STAFF), load().notifications));
route('GET', '/admin/leads', () => load().leads);

// AI
route('POST', '/ai/receptionist', ({ body }) => ({ conversationId: String(body.conversationId ?? `demo_${Date.now()}`), reply: concierge(String(body.message ?? '')), escalated: false, demo: true }));
route('GET', '/ai/marketing/drafts', () => load().marketingDrafts);
route('POST', '/ai/marketing/generate', ({ body }) => {
  const topic = String(body.topic);
  const draft = {
    id: `md_${Date.now()}`,
    kind: String(body.kind),
    topic,
    createdAt: new Date().toISOString(),
    status: 'DRAFT',
    content: {
      posts: [
        { channel: 'Instagram', hook: `${topic}, thoughtfully.`, caption: `Every smile we design begins with listening. ${topic} at äesthetiq is planned digitally and previewed before treatment, so you always know what to expect.`, hashtags: ['#aesthetiqfoundation', '#smiledesign', '#mumbaidentist'], visual_direction: 'Soft daylight, porcelain textures, hands holding a ceramic shade guide.', call_to_action: 'Book a consultation — link in bio' },
        { channel: 'Instagram', hook: 'What happens at your first visit?', caption: `A 45-minute consultation, a 3D scan you can see on screen, and a written plan — no pressure, ever. Curious about ${topic.toLowerCase()}? Start here.`, hashtags: ['#dentalcare', '#digitaldentistry'], visual_direction: 'Carousel: lounge → scanner → plan on tablet.', call_to_action: 'Ask our concierge on WhatsApp' },
        { channel: 'Instagram', hook: 'The quiet details.', caption: 'Microscope precision. Class B sterilisation. Unhurried appointments. The details you may never notice — and the ones we never compromise on.', hashtags: ['#luxurydentistry'], visual_direction: 'Macro shots of instruments and microscope optics, warm gold accents.', call_to_action: 'Discover our technology' },
      ],
      compliance_notes: ['Demo output — add a Gemini API key on the server to generate real drafts.', 'Avoid outcome guarantees and superlatives (DCI code).'],
    },
  };
  load().marketingDrafts.unshift(draft);
  save();
  return draft;
});

// patient portal
route('GET', '/me/dashboard', ({ token }) => {
  const u = requireUser(token, 'PATIENT');
  const s = load();
  const id = u.patientId!;
  const p = s.patients.find((x) => x.id === id)!;
  const t = localDateISO(new Date(), TZ);
  const next = reviews()
    .filter((r) => r.patientId === id && r.doctorId && r.status === 'SCHEDULED' && r.reviewDate >= t)
    .sort((a, b) => a.reviewDate.localeCompare(b.reviewDate))[0];
  return {
    patient: { patientCode: p.patientCode, firstName: p.firstName, lastName: p.lastName, createdAt: p.createdAt },
    upcoming: s.appointments.filter((a) => a.patientId === id && new Date(a.startsAt) > new Date() && ['PENDING', 'CONFIRMED'].includes(a.status)).sort((a, b) => a.startsAt.localeCompare(b.startsAt)).map(apptDTO),
    openRequests: 0,
    nextReview: next ? myReviewDTO(next) : null,
  };
});
route('GET', '/me/appointments', ({ token }) => {
  const u = requireUser(token, 'PATIENT');
  return load().appointments.filter((a) => a.patientId === u.patientId).sort((a, b) => b.startsAt.localeCompare(a.startsAt)).map(apptDTO);
});
// follow-up reviews (patients see only reviews with a doctor assigned)
const REVIEW_STAFF: Role[] = ['SUPER_ADMIN', 'CLINIC_ADMIN', 'DOCTOR', 'NURSE'];
function reviews(): DemoReview[] {
  const s = load();
  if (!s.reviews) {
    const t = localDateISO(new Date(), TZ);
    const ananya = docId(CATALOG_DOCTORS[0]!.slug);
    const other = s.patients.find((p) => p.id !== 'pat_001');
    const base = { remindAt: null, reminderSetByRole: null, reminderSentAt: null, completedAt: null, cancelledAt: null, cancelReason: null, createdAt: new Date().toISOString(), createdBy: 'Ananya Mehra', createdByRole: 'DOCTOR' } as const;
    s.reviews = [
      { ...base, id: 'rev_001', patientId: 'pat_001', doctorId: ananya, reviewDate: addDaysISO(t, 6), period: 'MORNING', purpose: 'Post-treatment review', status: 'SCHEDULED' },
      { ...base, id: 'rev_002', patientId: 'pat_001', doctorId: ananya, reviewDate: addDaysISO(t, -40), period: null, purpose: 'Healing check', status: 'COMPLETED', completedAt: new Date(Date.now() - 40 * 86_400_000).toISOString() },
      ...(other ? [{ ...base, id: 'rev_003', patientId: other.id, doctorId: null, reviewDate: addDaysISO(t, 2), period: 'EVENING' as const, purpose: 'Suture removal', status: 'SCHEDULED' as const, createdBy: 'Rekha Pillai', createdByRole: 'NURSE' }] : []),
    ];
    save();
  }
  return s.reviews;
}
const reviewDoctor = (id: string | null) => (id ? CATALOG_DOCTORS.find((d) => docId(d.slug) === id) : undefined);
function staffReviewDTO(r: DemoReview) {
  const p = load().patients.find((x) => x.id === r.patientId)!;
  const d = reviewDoctor(r.doctorId);
  return { ...r, patient: { id: p.id, patientCode: p.patientCode, firstName: p.firstName, lastName: p.lastName }, doctor: d ? { id: r.doctorId!, name: doctorName(d) } : null };
}
function myReviewDTO(r: DemoReview) {
  const d = reviewDoctor(r.doctorId);
  return { id: r.id, reviewDate: r.reviewDate, period: r.period, purpose: r.purpose, status: r.status, doctor: d ? doctorName(d) : null, remindAt: r.remindAt, reminderSentAt: r.reminderSentAt };
}
function findReview(id: string, u: PublicUser) {
  const r = reviews().find((x) => x.id === id) ?? fail(404, 'Review not found');
  if (u.role === 'DOCTOR' && r.doctorId && r.doctorId !== u.doctorId) fail(403, 'Doctors can only manage their own patients’ reviews');
  return r;
}
function setReminder(r: DemoReview, remindAt: unknown, role: string) {
  if (r.status !== 'SCHEDULED') fail(409, 'Reminders can only be set for upcoming reviews');
  if (remindAt) {
    const problem = reviewReminderProblem(new Date(String(remindAt)), r.reviewDate, new Date(), TZ);
    if (problem) fail(400, problem);
  }
  Object.assign(r, { remindAt: remindAt ? new Date(String(remindAt)).toISOString() : null, reminderSetByRole: remindAt ? role : null, reminderSentAt: null });
  save();
}
route('GET', '/reviews/doctors', ({ token }) => (requireUser(token, ...REVIEW_STAFF), CATALOG_DOCTORS.map((d) => ({ id: docId(d.slug), name: doctorName(d) }))));
route('GET', '/reviews', ({ query, token }) => {
  const u = requireUser(token, ...REVIEW_STAFF);
  const status = query.get('status');
  const patientId = query.get('patientId');
  const from = query.get('from');
  return reviews()
    .filter((r) => (!status || r.status === status) && (!patientId || r.patientId === patientId) && (!from || r.reviewDate >= from))
    .filter((r) => u.role !== 'DOCTOR' || patientId || !r.doctorId || r.doctorId === u.doctorId)
    .sort((a, b) => a.reviewDate.localeCompare(b.reviewDate))
    .map(staffReviewDTO);
});
route('POST', '/reviews', ({ body, token }) => {
  const u = requireUser(token, ...REVIEW_STAFF);
  const doctorId = (body.doctorId as string | undefined) ?? (u.role === 'DOCTOR' ? (u.doctorId ?? null) : null);
  if (u.role === 'DOCTOR' && doctorId && doctorId !== u.doctorId) fail(403, 'Doctors can only manage their own patients’ reviews');
  if (String(body.reviewDate) < localDateISO(new Date(), TZ)) fail(400, 'A review date can’t be in the past.');
  const r: DemoReview = {
    id: `rev_${Date.now()}`,
    patientId: String(body.patientId),
    doctorId,
    reviewDate: String(body.reviewDate),
    period: (body.period as DemoReview['period']) ?? null,
    purpose: (body.purpose as string | undefined) ?? null,
    status: 'SCHEDULED',
    remindAt: null,
    reminderSetByRole: null,
    reminderSentAt: null,
    completedAt: null,
    cancelledAt: null,
    cancelReason: null,
    createdAt: new Date().toISOString(),
    createdBy: `${u.firstName} ${u.lastName}`,
    createdByRole: u.role,
  };
  reviews().push(r);
  save();
  return staffReviewDTO(r);
});
route('PATCH', '/reviews/:id', ({ params, body, token }) => {
  const r = findReview(params.id!, requireUser(token, ...REVIEW_STAFF));
  if (r.status !== 'SCHEDULED') fail(409, 'Only scheduled reviews can be changed');
  if (body.reviewDate && body.reviewDate !== r.reviewDate && r.remindAt) {
    const shifted = new Date(new Date(r.remindAt).getTime() + (Date.parse(`${String(body.reviewDate)}T00:00:00Z`) - Date.parse(`${r.reviewDate}T00:00:00Z`)));
    r.remindAt = reviewReminderProblem(shifted, String(body.reviewDate), new Date(), TZ) ? null : shifted.toISOString();
    r.reminderSentAt = null;
  }
  Object.assign(r, body);
  save();
  return staffReviewDTO(r);
});
route('POST', '/reviews/:id/complete', ({ params, token }) => {
  const r = findReview(params.id!, requireUser(token, ...REVIEW_STAFF));
  Object.assign(r, { status: 'COMPLETED', completedAt: new Date().toISOString() });
  save();
  return staffReviewDTO(r);
});
route('POST', '/reviews/:id/cancel', ({ params, body, token }) => {
  const r = findReview(params.id!, requireUser(token, ...REVIEW_STAFF));
  Object.assign(r, { status: 'CANCELLED', cancelledAt: new Date().toISOString(), cancelReason: (body.reason as string | undefined) ?? null });
  save();
  return staffReviewDTO(r);
});
route('PUT', '/reviews/:id/reminder', ({ params, body, token }) => {
  const u = requireUser(token, ...REVIEW_STAFF);
  const r = findReview(params.id!, u);
  setReminder(r, body.remindAt, u.role);
  return staffReviewDTO(r);
});
route('GET', '/me/reviews', ({ token }) => {
  const u = requireUser(token, 'PATIENT');
  return reviews()
    .filter((r) => r.patientId === u.patientId && r.doctorId && r.status !== 'CANCELLED')
    .sort((a, b) => a.reviewDate.localeCompare(b.reviewDate))
    .map(myReviewDTO);
});
route('PUT', '/me/reviews/:id/reminder', ({ params, body, token }) => {
  const u = requireUser(token, 'PATIENT');
  const r = reviews().find((x) => x.id === params.id && x.patientId === u.patientId && x.doctorId) ?? fail(404, 'Review not found');
  setReminder(r, body.remindAt, 'PATIENT');
  return myReviewDTO(r);
});
route('POST', '/contact', () => ({ id: `msg_${Date.now()}`, message: 'Thank you — our concierge team will be in touch shortly.' }));

// ───────────────────────── entry points ─────────────────────────
export async function demoRequest<T>(method: string, path: string, body: unknown, token: string | null): Promise<T> {
  await new Promise((r) => setTimeout(r, 180 + Math.random() * 220)); // feel like a network
  const [pathname, search] = path.split('?');
  for (const [m, re, names, handler] of routes) {
    if (m !== method) continue;
    const match = re.exec(pathname!);
    if (!match) continue;
    const params = Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(match[i + 1]!)]));
    return handler({ params, query: new URLSearchParams(search), body: (body ?? {}) as Record<string, unknown>, token }) as T;
  }
  throw new ApiError(`Demo mode: ${method} ${pathname} is not simulated`, 501, 'DEMO_NOT_IMPLEMENTED');
}

export function demoDownload(fileName: string) {
  const blob = new Blob([`Demo mode — ${fileName} would be a signed PDF generated by the API.`], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: url, download: fileName.replace(/\.pdf$/, '.txt') }).click();
  URL.revokeObjectURL(url);
}
