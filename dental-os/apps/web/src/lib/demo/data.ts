/**
 * Deterministic demo dataset (DEMO MODE ONLY — never bundled into the
 * production code path). Generates a believable clinic month around "today":
 * patients, appointments, invoices, plans, prescriptions and audit events.
 */
import {
  addDaysISO,
  CATALOG_DOCTORS,
  CATALOG_SERVICES,
  CLINIC_OPENING_HOURS,
  computeInvoice,
  dayOfWeekISO,
  doctorWindows,
  findSlots,
  formatPatientCode,
  generateBookingReference,
  localDateISO,
  predictNoShow,
  type AppointmentStatus,
  type ClinicCalendar,
  type DoctorCalendar,
} from '@aesthetiq/shared';

export const TZ = 'Asia/Kolkata';

export function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const svcId = (slug: string) => `svc_${slug}`;
export const docId = (slug: string) => `doc_${slug.replace('dr-', '')}`;

export interface DemoPatient {
  id: string;
  patientCode: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  dateOfBirth: string;
  gender: 'FEMALE' | 'MALE' | 'OTHER' | 'UNDISCLOSED';
  city: string;
  createdAt: string;
  allergies: { id: string; substance: string; severity: string; reaction?: string }[];
  medications: { id: string; name: string; dosage?: string; active: boolean }[];
  conditions: string[];
  bloodGroup?: string;
}

export interface DemoAppointment {
  id: string;
  reference: string;
  patientId: string;
  doctorId: string;
  serviceId: string;
  startsAt: string;
  endsAt: string;
  bufferMinutes: number;
  status: AppointmentStatus;
  source: string;
  mode: 'IN_CLINIC' | 'VIRTUAL';
  patientNotes?: string;
  noShowRisk: number;
  noShowDrivers: string[];
  rejectionReason?: string;
  createdAt: string;
  history: { toStatus: AppointmentStatus; note?: string; at: string }[];
  waitingToken?: number;
  waitingStatus?: string;
}

export interface DemoInvoice {
  id: string;
  number: string | null;
  patientId: string;
  status: 'DRAFT' | 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' | 'VOID' | 'REFUNDED';
  items: { id: string; description: string; quantity: number; unitPricePaise: number; gstRate: number; totalPaise: number; serviceId?: string }[];
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  amountPaidPaise: number;
  issuedAt: string | null;
  dueDate: string | null;
  createdAt: string;
  payments: { id: string; amountPaise: number; method: string; paidAt: string; status: string }[];
  emiPlan?: { months: number; installments: { id: string; sequence: number; dueDate: string; amountPaise: number; status: string }[] } | null;
}

export interface DemoState {
  version: 3;
  generatedFor: string;
  patients: DemoPatient[];
  appointments: DemoAppointment[];
  invoices: DemoInvoice[];
  plans: {
    id: string;
    patientId: string;
    doctorId: string;
    title: string;
    status: string;
    estimateTotalPaise: number;
    createdAt: string;
    proposedAt?: string;
    acceptedAt?: string;
    notes?: string;
    items: { id: string; serviceId: string; teeth: number[]; phase: number; quantity: number; unitPricePaise: number; discountPaise: number; status: string }[];
  }[];
  prescriptions: { id: string; patientId: string; doctorId: string; issuedAt: string; notes?: string; items: { id: string; drug: string; strength?: string; dosage: string; frequency: string; durationDays: number; instructions?: string }[] }[];
  files: { id: string; patientId: string; kind: string; fileName: string; mimeType: string; sizeBytes: number; description?: string; teeth: number[]; createdAt: string; scanStatus: string }[];
  notes: { id: string; patientId: string; authorName: string; subjective?: string; objective?: string; assessment?: string; plan?: string; signedAt?: string; createdAt: string }[];
  diagnoses: { id: string; patientId: string; code?: string; description: string; teeth: number[]; createdAt: string }[];
  chart: { tooth: number; condition: string; surfaces: string[]; notes?: string }[];
  consents: { id: string; patientId: string; code: string; title: string; signedAt: string }[];
  leads: { id: string; name: string; phone: string; source: string; interest: string; status: string; createdAt: string }[];
  audit: { id: string; action: string; actor: string; role: string; entity?: string; createdAt: string; ip: string }[];
  notifications: { id: string; channel: string; template: string; status: string; createdAt: string; recipient: string; error?: string; attempts?: number }[];
  marketingDrafts: { id: string; kind: string; topic: string; createdAt: string; status: string; content: unknown }[];
  /** follow-up reviews — seeded lazily so older saved demo states keep working */
  reviews?: DemoReview[];
}

export interface DemoReview {
  id: string;
  patientId: string;
  doctorId: string | null;
  reviewDate: string;
  period: 'MORNING' | 'AFTERNOON' | 'EVENING' | null;
  purpose: string | null;
  status: 'SCHEDULED' | 'COMPLETED' | 'CANCELLED';
  remindAt: string | null;
  reminderSetByRole: string | null;
  reminderSentAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  createdBy: string;
  createdByRole: string;
}

const FIRST = ['Aarav', 'Ishita', 'Kabir', 'Meher', 'Rohan', 'Tara', 'Vihaan', 'Anika', 'Dev', 'Kiara', 'Arjun', 'Zara', 'Neel', 'Saanvi', 'Reyansh', 'Myra', 'Aditya', 'Riya', 'Kunal', 'Nisha', 'Farhan', 'Leela', 'Siddharth', 'Pooja', 'Imran', 'Diya', 'Kartik', 'Sneha', 'Yash', 'Aisha', 'Varun', 'Gauri', 'Ritvik', 'Mira', 'Advait', 'Naina', 'Omar', 'Tanvi', 'Rahul', 'Esha'];
const LAST = ['Mehta', 'Kapoor', 'Iyer', 'Nair', 'Shah', 'Reddy', 'Desai', 'Malhotra', 'Bose', 'Kulkarni', 'Pillai', 'Chopra', 'Joshi', 'Sinha', 'Menon', 'Rao', 'Khan', 'Fernandes', 'Ghosh', 'Patil'];
const CITIES = ['Chennai', 'Chennai', 'Chennai', 'Tambaram', 'Avadi', 'Chengalpattu'];

export function clinicCalendar(): ClinicCalendar {
  return { timeZone: TZ, openingHours: CLINIC_OPENING_HOURS, holidays: [], blocks: [] };
}

export function doctorCalendar(slug: string, appts: DemoAppointment[], extraHolds: { start: Date; end: Date }[] = []): DoctorCalendar {
  const d = CATALOG_DOCTORS.find((x) => x.slug === slug)!;
  const { work, breaks } = doctorWindows(d);
  const id = docId(slug);
  return {
    doctorId: id,
    workingHours: work,
    breaks,
    leaves: [],
    blocks: [],
    bookings: [
      ...appts
        .filter((a) => a.doctorId === id && ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED', 'NO_SHOW'].includes(a.status))
        .map((a) => ({ start: new Date(a.startsAt), end: new Date(new Date(a.endsAt).getTime() + a.bufferMinutes * 60_000) })),
      ...extraHolds,
    ],
  };
}

export function generate(now = new Date()): DemoState {
  const r = rng(20261008);
  const pick = <T,>(arr: readonly T[]) => arr[Math.floor(r() * arr.length)]!;
  const today = localDateISO(now, TZ);
  const iso = (d: Date) => d.toISOString();

  // ───── patients ─────
  const patients: DemoPatient[] = Array.from({ length: 48 }, (_, i) => {
    const firstName = i === 0 ? 'Asha' : FIRST[i % FIRST.length]!;
    const lastName = i === 0 ? 'Rao' : LAST[(i * 7) % LAST.length]!;
    const created = new Date(now.getTime() - (200 - i * 4) * 86_400_000);
    return {
      id: `pat_${String(i + 1).padStart(3, '0')}`,
      patientCode: formatPatientCode(2026, i + 1),
      firstName,
      lastName,
      phone: `+9198${String(20000000 + Math.floor(r() * 7999999)).padStart(8, '0')}`,
      email: `${firstName.toLowerCase()}.${lastName.toLowerCase()}@example.com`,
      dateOfBirth: `${1958 + Math.floor(r() * 50)}-${String(1 + Math.floor(r() * 12)).padStart(2, '0')}-${String(1 + Math.floor(r() * 27)).padStart(2, '0')}`,
      gender: i % 2 ? 'MALE' : 'FEMALE',
      city: pick(CITIES),
      createdAt: iso(created),
      allergies: i === 0 ? [{ id: 'alg_1', substance: 'Penicillin', severity: 'SEVERE', reaction: 'Hives' }] : r() < 0.15 ? [{ id: `alg_${i}`, substance: pick(['Latex', 'Ibuprofen', 'Lidocaine (with epinephrine)']), severity: 'MODERATE' }] : [],
      medications: i === 0 ? [{ id: 'med_1', name: 'Levothyroxine', dosage: '50 mcg', active: true }] : [],
      conditions: i === 0 ? ['Hypothyroidism'] : r() < 0.2 ? [pick(['Type 2 diabetes', 'Hypertension', 'Asthma'])] : [],
      bloodGroup: pick(['O+', 'B+', 'A+', 'AB+', 'O-']),
    };
  });

  // ───── appointments: fill each doctor's days using the real slot engine ─────
  const appointments: DemoAppointment[] = [];
  const clinic = clinicCalendar();
  const serviceMix = ['consultation', 'consultation', 'hygiene', 'root-canal', 'teeth-whitening', 'dental-implants', 'braces-aligners', 'smile-design', 'pediatric-dentistry'];
  for (let offset = -32; offset <= 14; offset++) {
    const date = addDaysISO(today, offset);
    if (dayOfWeekISO(date) === 0) continue;
    for (const d of CATALOG_DOCTORS) {
      const target = offset < 0 ? 4 + Math.floor(r() * 3) : offset <= 2 ? 3 + Math.floor(r() * 3) : 1 + Math.floor(r() * 3);
      for (let k = 0; k < target; k++) {
        const candidates = serviceMix.filter((s) => d.services.includes(s));
        if (!candidates.length) continue;
        const slug = pick(candidates);
        const svc = CATALOG_SERVICES.find((s) => s.slug === slug)!;
        const { slots } = findSlots(clinic, [doctorCalendar(d.slug, appointments)], {
          now: new Date(0),
          fromDate: date,
          days: 1,
          durationMinutes: svc.durationMinutes,
          bufferMinutes: svc.bufferMinutes,
          minLeadMinutes: 0,
          granularityMinutes: 15,
        });
        if (!slots.length) break;
        const slot = slots[Math.floor(r() * Math.min(slots.length, 6))]!;
        const past = slot.start.getTime() < now.getTime();
        const roll = r();
        const status: AppointmentStatus = past
          ? roll < 0.82 ? 'COMPLETED' : roll < 0.9 ? 'NO_SHOW' : 'CANCELLED'
          : offset <= 3 && roll < 0.22 ? 'PENDING' : 'CONFIRMED';
        const patient = patients[Math.floor(r() * patients.length)]!;
        const pred = predictNoShow({
          priorAppointments: Math.floor(r() * 6),
          priorNoShows: r() < 0.12 ? 1 + Math.floor(r() * 2) : 0,
          priorLateCancellations: 0,
          leadTimeDays: 1 + r() * 20,
          isNewPatient: r() < 0.3,
          hour: Number(slot.localTime.slice(0, 2)),
          dayOfWeek: dayOfWeekISO(date),
          confirmedReminder: r() < 0.6,
          depositPaid: false,
          bookedOnline: r() < 0.55,
        });
        const created = new Date(slot.start.getTime() - (1 + Math.floor(r() * 14)) * 86_400_000);
        appointments.push({
          id: `apt_${appointments.length + 1}`,
          reference: generateBookingReference(r),
          patientId: patient.id,
          doctorId: docId(d.slug),
          serviceId: svcId(slug),
          startsAt: iso(slot.start),
          endsAt: iso(slot.end),
          bufferMinutes: svc.bufferMinutes,
          status,
          source: pick(['WEBSITE', 'WEBSITE', 'RECEPTION', 'PHONE', 'WHATSAPP', 'AI_RECEPTIONIST', 'PATIENT_PORTAL']),
          mode: slug === 'consultation' && r() < 0.15 ? 'VIRTUAL' : 'IN_CLINIC',
          noShowRisk: pred.probability,
          noShowDrivers: pred.drivers,
          createdAt: iso(created),
          history: [{ toStatus: 'PENDING', at: iso(created), note: 'Booked online' }, ...(status !== 'PENDING' ? [{ toStatus: status, at: iso(new Date(created.getTime() + 3_600_000)) }] : [])],
        });
      }
    }
  }
  // Asha (demo patient) — a guaranteed upcoming visit and history
  const ashaUpcoming = appointments.find((a) => a.status === 'CONFIRMED' && a.serviceId === svcId('consultation'));
  if (ashaUpcoming) ashaUpcoming.patientId = 'pat_001';
  appointments.filter((a) => a.status === 'COMPLETED').slice(0, 3).forEach((a) => (a.patientId = 'pat_001'));

  // Today's waiting room
  let token = 0;
  for (const a of appointments.filter((x) => localDateISO(new Date(x.startsAt), TZ) === today).sort((x, y) => x.startsAt.localeCompare(y.startsAt))) {
    if (new Date(a.startsAt).getTime() < now.getTime() + 30 * 60_000 && a.status === 'CONFIRMED' && token < 5) {
      a.status = token < 1 ? 'IN_PROGRESS' : 'CHECKED_IN';
      a.waitingToken = ++token;
      a.waitingStatus = token < 2 ? 'IN_CHAIR' : 'WAITING';
    }
  }

  // ───── invoices for completed visits ─────
  let invSeq = 120;
  const invoices: DemoInvoice[] = appointments
    .filter((a) => a.status === 'COMPLETED')
    .map((a, i) => {
      const svc = CATALOG_SERVICES.find((s) => svcId(s.slug) === a.serviceId)!;
      const t = computeInvoice([{ description: svc.name, quantity: 1, unitPricePaise: svc.basePricePaise, gstRate: svc.gstRate }], { clinicStateCode: '33', placeOfSupplyStateCode: '33' });
      const paidRoll = r();
      const paid = paidRoll < 0.78 ? t.grandTotalPaise : paidRoll < 0.9 ? Math.round(t.grandTotalPaise / 2 / 100) * 100 : 0;
      return {
        id: `inv_${i + 1}`,
        number: `AF/2627/${String(++invSeq).padStart(6, '0')}`,
        patientId: a.patientId,
        status: paid >= t.grandTotalPaise ? 'PAID' : paid > 0 ? 'PARTIALLY_PAID' : 'ISSUED',
        items: [{ id: `ii_${i}`, description: svc.name, quantity: 1, unitPricePaise: svc.basePricePaise, gstRate: svc.gstRate, totalPaise: t.lines[0]!.totalPaise, serviceId: a.serviceId }],
        taxablePaise: t.taxablePaise,
        cgstPaise: t.cgstPaise,
        sgstPaise: t.sgstPaise,
        igstPaise: 0,
        totalPaise: t.grandTotalPaise,
        amountPaidPaise: paid,
        issuedAt: a.endsAt,
        dueDate: addDaysISO(a.endsAt.slice(0, 10), 15),
        createdAt: a.endsAt,
        payments: paid ? [{ id: `pay_${i}`, amountPaise: paid, method: pick(['UPI', 'UPI', 'CARD', 'CASH', 'GATEWAY']), paidAt: a.endsAt, status: 'SUCCEEDED' }] : [],
        emiPlan: null,
      };
    });
  // A larger implant-plan invoice with EMI for Asha
  invoices.push({
    id: 'inv_asha_implant',
    number: `AF/2627/${String(++invSeq).padStart(6, '0')}`,
    patientId: 'pat_001',
    status: 'PARTIALLY_PAID',
    items: [{ id: 'ii_imp', description: 'Dental implant with ceramic crown (tooth 36)', quantity: 1, unitPricePaise: 6_500_000, gstRate: 0, totalPaise: 6_500_000, serviceId: svcId('dental-implants') }],
    taxablePaise: 6_500_000,
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise: 0,
    totalPaise: 6_500_000,
    amountPaidPaise: 2_500_000,
    issuedAt: iso(new Date(now.getTime() - 20 * 86_400_000)),
    dueDate: addDaysISO(today, 10),
    createdAt: iso(new Date(now.getTime() - 20 * 86_400_000)),
    payments: [{ id: 'pay_asha_1', amountPaise: 2_500_000, method: 'UPI', paidAt: iso(new Date(now.getTime() - 20 * 86_400_000)), status: 'SUCCEEDED' }],
    emiPlan: {
      months: 4,
      installments: [1, 2, 3, 4].map((n) => ({ id: `emi_${n}`, sequence: n, dueDate: addDaysISO(today, n * 30 - 20), amountPaise: 1_000_000, status: n === 1 ? 'PAID' : 'DUE' })),
    },
  });

  const consultId = svcId('consultation');
  return {
    version: 3,
    generatedFor: today,
    patients,
    appointments,
    invoices,
    plans: [
      {
        id: 'plan_1',
        patientId: 'pat_001',
        doctorId: docId('dr-vikram-rao'),
        title: 'Replace lower-left molar (36) with a guided implant',
        status: 'IN_PROGRESS',
        estimateTotalPaise: 6_500_000,
        createdAt: iso(new Date(now.getTime() - 40 * 86_400_000)),
        proposedAt: iso(new Date(now.getTime() - 39 * 86_400_000)),
        acceptedAt: iso(new Date(now.getTime() - 35 * 86_400_000)),
        items: [
          { id: 'pi_1', serviceId: consultId, teeth: [36], phase: 1, quantity: 1, unitPricePaise: 150_000, discountPaise: 150_000, status: 'DONE' },
          { id: 'pi_2', serviceId: svcId('dental-implants'), teeth: [36], phase: 2, quantity: 1, unitPricePaise: 4_500_000, discountPaise: 0, status: 'DONE' },
          { id: 'pi_3', serviceId: svcId('dental-implants'), teeth: [36], phase: 3, quantity: 1, unitPricePaise: 2_000_000, discountPaise: 0, status: 'PLANNED' },
        ],
      },
      {
        id: 'plan_2',
        patientId: 'pat_001',
        doctorId: docId('dr-ananya-mehra'),
        title: 'Smile refresh — whitening and composite bonding (11, 21)',
        status: 'PROPOSED',
        estimateTotalPaise: 3_776_000,
        createdAt: iso(new Date(now.getTime() - 5 * 86_400_000)),
        proposedAt: iso(new Date(now.getTime() - 5 * 86_400_000)),
        notes: 'Whitening first, then shade-matched bonding after two weeks.',
        items: [
          { id: 'pi_4', serviceId: svcId('teeth-whitening'), teeth: [], phase: 1, quantity: 1, unitPricePaise: 1_800_000, discountPaise: 0, status: 'PLANNED' },
          { id: 'pi_5', serviceId: svcId('smile-design'), teeth: [11, 21], phase: 2, quantity: 1, unitPricePaise: 1_400_000, discountPaise: 0, status: 'PLANNED' },
        ],
      },
    ],
    prescriptions: [
      {
        id: 'rx_1',
        patientId: 'pat_001',
        doctorId: docId('dr-vikram-rao'),
        issuedAt: iso(new Date(now.getTime() - 34 * 86_400_000)),
        notes: 'Avoid hot food for 24 hours. Soft diet for 3 days.',
        items: [
          { id: 'rxi_1', drug: 'Paracetamol', strength: '650 mg', dosage: '1 tablet', frequency: 'Every 8 hours if needed', durationDays: 3 },
          { id: 'rxi_2', drug: 'Chlorhexidine mouthwash', strength: '0.12%', dosage: '10 ml rinse', frequency: 'Twice daily', durationDays: 7, instructions: 'Start 24 hours after surgery' },
        ],
      },
    ],
    files: [
      { id: 'file_1', patientId: 'pat_001', kind: 'XRAY', fileName: 'OPG-panoramic.dcm', mimeType: 'application/dicom', sizeBytes: 8_400_000, description: 'Panoramic radiograph', teeth: [], createdAt: iso(new Date(now.getTime() - 41 * 86_400_000)), scanStatus: 'CLEAN' },
      { id: 'file_2', patientId: 'pat_001', kind: 'XRAY', fileName: 'CBCT-36-implant-plan.pdf', mimeType: 'application/pdf', sizeBytes: 2_100_000, description: 'CBCT implant planning report', teeth: [36], createdAt: iso(new Date(now.getTime() - 40 * 86_400_000)), scanStatus: 'CLEAN' },
      { id: 'file_3', patientId: 'pat_001', kind: 'INTRAORAL_PHOTO', fileName: 'smile-frontal.jpg', mimeType: 'image/jpeg', sizeBytes: 1_600_000, description: 'Frontal smile photograph', teeth: [], createdAt: iso(new Date(now.getTime() - 5 * 86_400_000)), scanStatus: 'CLEAN' },
      { id: 'file_4', patientId: 'pat_001', kind: 'PRESCRIPTION', fileName: 'prescription-implant-surgery.pdf', mimeType: 'application/pdf', sizeBytes: 64_000, description: 'Post-operative prescription', teeth: [], createdAt: iso(new Date(now.getTime() - 34 * 86_400_000)), scanStatus: 'CLEAN' },
    ],
    notes: [
      { id: 'note_1', patientId: 'pat_001', authorName: 'Dr. Vikram Rao', subjective: 'Missing 36 for two years; difficulty chewing on the left.', objective: 'Healed edentulous site 36, adequate keratinised tissue. CBCT: 11 mm bone height, 7 mm width.', assessment: 'Single-tooth edentulous space 36, suitable for implant.', plan: 'Guided implant placement, 4.1 × 10 mm. Crown after 12 weeks.', signedAt: iso(new Date(now.getTime() - 40 * 86_400_000)), createdAt: iso(new Date(now.getTime() - 40 * 86_400_000)) },
      { id: 'note_2', patientId: 'pat_001', authorName: 'Dr. Ananya Mehra', subjective: 'Would like a brighter smile; dislikes chipped edges on front teeth.', objective: 'Shade A3. Incisal chipping 11, 21. Healthy gingiva.', assessment: 'Extrinsic staining and minor incisal wear.', plan: 'Whitening followed by composite bonding 11, 21.', signedAt: iso(new Date(now.getTime() - 5 * 86_400_000)), createdAt: iso(new Date(now.getTime() - 5 * 86_400_000)) },
    ],
    diagnoses: [
      { id: 'dx_1', patientId: 'pat_001', code: 'K08.1', description: 'Loss of tooth due to extraction (36)', teeth: [36], createdAt: iso(new Date(now.getTime() - 40 * 86_400_000)) },
      { id: 'dx_2', patientId: 'pat_001', code: 'K03.6', description: 'Deposits (accretions) on teeth — extrinsic staining', teeth: [], createdAt: iso(new Date(now.getTime() - 5 * 86_400_000)) },
    ],
    chart: [
      { tooth: 36, condition: 'IMPLANT', surfaces: [], notes: 'Guided implant, crown pending' },
      { tooth: 11, condition: 'WATCH', surfaces: ['I'], notes: 'Incisal chipping' },
      { tooth: 21, condition: 'WATCH', surfaces: ['I'], notes: 'Incisal chipping' },
      { tooth: 46, condition: 'FILLED', surfaces: ['O'] },
      { tooth: 17, condition: 'ROOT_CANAL', surfaces: [] },
      { tooth: 18, condition: 'MISSING', surfaces: [] },
      { tooth: 28, condition: 'MISSING', surfaces: [] },
    ],
    consents: [
      { id: 'cons_1', patientId: 'pat_001', code: 'PRIVACY', title: 'Privacy notice & consent to process health data', signedAt: iso(new Date(now.getTime() - 41 * 86_400_000)) },
      { id: 'cons_2', patientId: 'pat_001', code: 'TREATMENT_GENERAL', title: 'General consent for examination and treatment', signedAt: iso(new Date(now.getTime() - 41 * 86_400_000)) },
    ],
    leads: Array.from({ length: 14 }, (_, i) => ({
      id: `lead_${i}`,
      name: `${pick(FIRST)} ${pick(LAST)}`,
      phone: `+9199${String(10000000 + Math.floor(r() * 8999999))}`,
      source: pick(['website', 'instagram', 'google-ads', 'ai-receptionist', 'referral', 'whatsapp']),
      interest: pick(['Implants', 'Aligners', 'Whitening', 'Smile design', 'Consultation']),
      status: pick(['NEW', 'NEW', 'CONTACTED', 'BOOKED', 'LOST']),
      createdAt: iso(new Date(now.getTime() - i * 1.7 * 86_400_000)),
    })),
    audit: Array.from({ length: 40 }, (_, i) => ({
      id: String(9000 - i),
      action: pick(['patient.read', 'record.read', 'appointment.approve', 'auth.login', 'invoice.create', 'file.download', 'record.note.create', 'payment.record', 'auth.login.failed']),
      actor: pick(['Clinic Administrator', 'Dr. Ananya Mehra', 'Dr. Vikram Rao', 'Priya (Front desk)', 'Kavya (Finance)']),
      role: pick(['SUPER_ADMIN', 'DOCTOR', 'RECEPTIONIST', 'FINANCE']),
      entity: `pat_00${1 + (i % 9)}`,
      createdAt: iso(new Date(now.getTime() - i * 47 * 60_000)),
      ip: `10.0.${i % 4}.${20 + (i % 30)}`,
    })),
    notifications: Array.from({ length: 30 }, (_, i) => ({
      id: `ntf_${i}`,
      channel: pick(['WHATSAPP', 'WHATSAPP', 'SMS', 'EMAIL']),
      template: pick(['appointment_confirmed', 'appointment_reminder', 'appointment_requested', 'payment_receipt', 'invoice_issued']),
      // Demo mode never pretends a message was delivered.
      status: 'SKIPPED',
      error: 'Demo mode — not sent',
      attempts: 1,
      createdAt: iso(new Date(now.getTime() - i * 53 * 60_000)),
      recipient: '***' + String(1000 + i).slice(-4),
    })),
    marketingDrafts: [],
  };
}
