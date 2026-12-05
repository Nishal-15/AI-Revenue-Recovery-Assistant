/**
 * Request schemas shared by the API (validation pipe) and the web app (forms).
 * One definition → identical validation on both sides of the wire.
 */
import { z } from 'zod';
import { APPOINTMENT_SOURCES, APPOINTMENT_STATUSES, CONSULTATION_MODES } from './appointments';
import { ASSIGNABLE_STAFF_ROLES } from './rbac';

const phone = z
  .string()
  .trim()
  .regex(/^\+?[1-9]\d{7,14}$/, 'Enter a valid mobile number with country code, e.g. +919876543210');
const email = z.string().trim().toLowerCase().email('Enter a valid email address').max(254);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const cuid = z.string().min(8).max(40);
const password = z
  .string()
  .min(12, 'Use at least 12 characters')
  .max(128)
  .refine((v) => /[a-z]/.test(v) && /[A-Z]/.test(v) && /\d/.test(v), {
    message: 'Include upper-case, lower-case letters and a number',
  });

// ───────────────────────────── Auth ─────────────────────────────
export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const mfaVerifySchema = z.object({
  mfaToken: z.string().min(10),
  code: z.string().trim().regex(/^(\d{6}|[A-Z0-9]{10})$/i, 'Enter the 6-digit code or a recovery code'),
});

export const mfaEnableSchema = z.object({ code: z.string().regex(/^\d{6}$/) });

export const registerPatientSchema = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  email,
  phone,
  dateOfBirth: isoDate,
  gender: z.enum(['FEMALE', 'MALE', 'OTHER', 'UNDISCLOSED']),
  password,
  acceptPrivacyPolicy: z.literal(true, { message: 'You must accept the privacy policy' }),
  marketingOptIn: z.boolean().default(false),
});
export type RegisterPatientInput = z.infer<typeof registerPatientSchema>;

/**
 * "Sign up with Google" for new patients: Google supplies the verified email address (taken only
 * from the signed Google token, never from the form), so there is no email or password field.
 */
export const googleRegisterSchema = registerPatientSchema.omit({ email: true, password: true }).extend({
  credential: z.string().min(100).max(4096),
});
export type GoogleRegisterInput = z.infer<typeof googleRegisterSchema>;

export const forgotPasswordSchema = z.object({ email });
export const resetPasswordSchema = z.object({ token: z.string().min(20), password });

export const createStaffSchema = z.object({
  email,
  phone: phone.optional(),
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  /** New staff: Super Admin, Doctor or Receptionist. */
  role: z.enum(ASSIGNABLE_STAFF_ROLES),
  /** Required when role = DOCTOR: creates the clinical profile used for scheduling. */
  doctor: z
    .object({
      specialization: z.string().trim().min(2).max(120),
      registrationNumber: z.string().trim().min(2).max(40),
      serviceIds: z.array(z.string()).max(50).default([]),
    })
    .optional(),
});

// ─────────────────────────── Booking ────────────────────────────
export const availabilityQuerySchema = z.object({
  serviceId: cuid,
  doctorId: cuid.optional(),
  from: isoDate,
  days: z.coerce.number().int().min(1).max(31).default(7),
  preference: z.enum(['ANY', 'MORNING', 'AFTERNOON', 'EVENING']).default('ANY'),
});
export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;

export const slotHoldSchema = z.object({
  serviceId: cuid,
  doctorId: cuid,
  start: z.iso.datetime(),
});

export const bookingRequestSchema = z.object({
  serviceId: cuid,
  doctorId: cuid,
  start: z.iso.datetime(),
  mode: z.enum(CONSULTATION_MODES).default('IN_CLINIC'),
  holdToken: z.string().optional(),
  patient: z
    .object({
      firstName: z.string().trim().min(1).max(80),
      lastName: z.string().trim().min(1).max(80),
      email: email.optional(),
      phone,
      dateOfBirth: isoDate.optional(),
    })
    .optional(),
  notes: z.string().trim().max(1000).optional(),
  consentToContact: z.literal(true, { message: 'Please allow us to contact you about this booking' }),
  whatsappOptIn: z.boolean().default(true),
  utm: z
    .object({
      source: z.string().max(100).optional(),
      medium: z.string().max(100).optional(),
      campaign: z.string().max(100).optional(),
    })
    .optional(),
  source: z.enum(APPOINTMENT_SOURCES).default('WEBSITE'),
});
export type BookingRequest = z.infer<typeof bookingRequestSchema>;

export const approveAppointmentSchema = z.object({ note: z.string().max(500).optional() });
export const rejectAppointmentSchema = z.object({ reason: z.string().trim().min(3).max(500) });
export const rescheduleAppointmentSchema = z.object({
  start: z.iso.datetime(),
  doctorId: cuid.optional(),
  reason: z.string().max(500).optional(),
});
export const cancelAppointmentSchema = z.object({ reason: z.string().max(500).optional() });

export const appointmentListQuerySchema = z.object({
  status: z.enum(APPOINTMENT_STATUSES).optional(),
  doctorId: cuid.optional(),
  patientId: cuid.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  sort: z.enum(['asc', 'desc']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const workingHoursSchema = z.object({
  doctorId: cuid,
  windows: z
    .array(
      z.object({
        dayOfWeek: z.number().int().min(0).max(6),
        startMinute: z.number().int().min(0).max(1440),
        endMinute: z.number().int().min(0).max(1440),
        kind: z.enum(['WORK', 'BREAK']).default('WORK'),
        label: z.string().max(60).optional(),
      }),
    )
    .max(50),
});

export const timeBlockSchema = z.object({
  doctorId: cuid.optional(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  type: z.enum(['EMERGENCY', 'LEAVE', 'MEETING', 'MAINTENANCE', 'OTHER']),
  reason: z.string().max(200).optional(),
});

export const holidaySchema = z.object({
  date: isoDate,
  name: z.string().trim().min(1).max(100),
  doctorId: cuid.optional(),
});

// ─────────────────────────── Patients ───────────────────────────
export const patientCreateSchema = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  email: email.optional(),
  phone,
  dateOfBirth: isoDate.optional(),
  gender: z.enum(['FEMALE', 'MALE', 'OTHER', 'UNDISCLOSED']).default('UNDISCLOSED'),
  addressLine: z.string().max(200).optional(),
  city: z.string().max(80).optional(),
  stateCode: z.string().length(2).optional(),
  postalCode: z.string().max(10).optional(),
  emergencyContactName: z.string().max(120).optional(),
  emergencyContactPhone: phone.optional(),
  bloodGroup: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']).optional(),
  referralSource: z.string().max(100).optional(),
});
export type PatientCreateInput = z.infer<typeof patientCreateSchema>;
export const patientUpdateSchema = patientCreateSchema.partial();

export const patientSearchSchema = z.object({
  q: z.string().trim().min(2).max(100),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const medicalHistorySchema = z.object({
  conditions: z.array(z.string().max(120)).max(50).default([]),
  surgeries: z.array(z.string().max(200)).max(30).default([]),
  isPregnant: z.boolean().optional(),
  smoker: z.boolean().optional(),
  bloodThinners: z.boolean().optional(),
  notes: z.string().max(4000).optional(),
});

export const dentalHistorySchema = z.object({
  lastVisit: isoDate.optional(),
  chiefComplaint: z.string().max(500).optional(),
  previousTreatments: z.array(z.string().max(200)).max(50).default([]),
  brushingFrequency: z.string().max(50).optional(),
  sensitivity: z.boolean().optional(),
  bruxism: z.boolean().optional(),
  notes: z.string().max(4000).optional(),
});

export const allergySchema = z.object({
  substance: z.string().trim().min(1).max(120),
  reaction: z.string().max(200).optional(),
  severity: z.enum(['MILD', 'MODERATE', 'SEVERE', 'ANAPHYLAXIS']),
});

export const medicationSchema = z.object({
  name: z.string().trim().min(1).max(120),
  dosage: z.string().max(80).optional(),
  frequency: z.string().max(80).optional(),
  active: z.boolean().default(true),
});

// ─────────────────────────── Clinical ───────────────────────────
/** FDI two-digit tooth notation: 11–48 permanent, 51–85 primary. */
const tooth = z
  .number()
  .int()
  .refine((n) => /^[1-4][1-8]$|^[5-8][1-5]$/.test(String(n)), 'Invalid FDI tooth number');

export const clinicalNoteSchema = z.object({
  appointmentId: cuid.optional(),
  subjective: z.string().max(8000).optional(),
  objective: z.string().max(8000).optional(),
  assessment: z.string().max(8000).optional(),
  plan: z.string().max(8000).optional(),
  sign: z.boolean().default(false),
});

export const diagnosisSchema = z.object({
  appointmentId: cuid.optional(),
  code: z.string().max(20).optional(),
  description: z.string().trim().min(2).max(500),
  teeth: z.array(tooth).max(32).default([]),
});

export const dentalChartEntrySchema = z.object({
  tooth,
  surfaces: z.array(z.enum(['M', 'O', 'D', 'B', 'L', 'I'])).max(6).default([]),
  condition: z.enum([
    'HEALTHY', 'CARIES', 'FILLED', 'CROWN', 'MISSING', 'IMPLANT', 'ROOT_CANAL',
    'BRIDGE', 'VENEER', 'FRACTURED', 'IMPACTED', 'WATCH',
  ]),
  notes: z.string().max(500).optional(),
});

export const treatmentPlanSchema = z.object({
  title: z.string().trim().min(2).max(160),
  notes: z.string().max(4000).optional(),
  items: z
    .array(
      z.object({
        serviceId: cuid,
        teeth: z.array(tooth).max(32).default([]),
        phase: z.number().int().min(1).max(10).default(1),
        quantity: z.number().int().min(1).max(32).default(1),
        unitPricePaise: z.number().int().min(0).optional(),
        discountPaise: z.number().int().min(0).default(0),
        notes: z.string().max(500).optional(),
      }),
    )
    .min(1)
    .max(60),
});

export const prescriptionSchema = z.object({
  appointmentId: cuid.optional(),
  notes: z.string().max(2000).optional(),
  items: z
    .array(
      z.object({
        drug: z.string().trim().min(1).max(160),
        strength: z.string().max(60).optional(),
        dosage: z.string().trim().min(1).max(120),
        frequency: z.string().trim().min(1).max(120),
        durationDays: z.number().int().min(1).max(365),
        instructions: z.string().max(300).optional(),
      }),
    )
    .min(1)
    .max(20),
});

export const FILE_KINDS = ['XRAY', 'INTRAORAL_PHOTO', 'REPORT', 'PRESCRIPTION', 'CONSENT', 'OTHER', 'RADIOLOGY', 'CASE_SHEET', 'TREATMENT_RECORD'] as const;
export type FileKind = (typeof FILE_KINDS)[number];
/** Document categories staff can upload, in the order shown in the upload workflow. */
export const UPLOADABLE_FILE_KINDS = ['XRAY', 'RADIOLOGY', 'REPORT', 'CASE_SHEET', 'TREATMENT_RECORD', 'PRESCRIPTION', 'CONSENT', 'INTRAORAL_PHOTO', 'OTHER'] as const;
export const FILE_KIND_LABELS: Record<FileKind, string> = {
  XRAY: 'Dental X-ray',
  RADIOLOGY: 'Other radiology',
  REPORT: 'Lab report',
  CASE_SHEET: 'Case sheet',
  TREATMENT_RECORD: 'Treatment record',
  PRESCRIPTION: 'Prescription',
  CONSENT: 'Consent document',
  INTRAORAL_PHOTO: 'Clinical photo',
  OTHER: 'Other clinical attachment',
};
export const ALLOWED_UPLOAD_MIME = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'application/dicom',
] as const;
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
/** How long the person who uploaded a file can still delete it (a wrong file or the wrong patient). Afterwards it can only be archived. */
export const UPLOAD_DELETE_WINDOW_HOURS = 24;

export const uploadRequestSchema = z.object({
  patientId: cuid,
  kind: z.enum(FILE_KINDS),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.enum(ALLOWED_UPLOAD_MIME),
  sizeBytes: z.number().int().min(1).max(MAX_UPLOAD_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  description: z.string().max(500).optional(),
  teeth: z.array(tooth).max(32).default([]),
  appointmentId: cuid.optional(),
});

// ─────────────────────────── Billing ────────────────────────────
export const invoiceCreateSchema = z.object({
  patientId: cuid,
  treatmentPlanId: cuid.optional(),
  placeOfSupplyStateCode: z.string().length(2).optional(),
  dueDate: isoDate.optional(),
  notes: z.string().max(1000).optional(),
  items: z
    .array(
      z.object({
        serviceId: cuid.optional(),
        description: z.string().trim().min(1).max(200),
        sacCode: z.string().max(8).optional(),
        quantity: z.number().int().min(1).max(100),
        unitPricePaise: z.number().int().min(0),
        discountPaise: z.number().int().min(0).default(0),
        gstRate: z.number().min(0).max(28),
      }),
    )
    .min(1)
    .max(60),
  issue: z.boolean().default(true),
});

export const paymentRecordSchema = z.object({
  invoiceId: cuid,
  amountPaise: z.number().int().min(100),
  method: z.enum(['CASH', 'CARD', 'UPI', 'NETBANKING', 'CHEQUE', 'BANK_TRANSFER', 'GATEWAY']),
  reference: z.string().max(120).optional(),
  installmentId: cuid.optional(),
});

export const refundSchema = z.object({
  paymentId: cuid,
  amountPaise: z.number().int().min(100),
  reason: z.string().trim().min(3).max(500),
});

export const emiPlanSchema = z.object({
  invoiceId: cuid,
  provider: z.string().max(80).default('In-house'),
  months: z.number().int().min(2).max(36),
  annualInterestPercent: z.number().min(0).max(36).default(0),
  downPaymentPaise: z.number().int().min(0).default(0),
  firstDueDate: isoDate,
});

// ──────────────────────────── AI ────────────────────────────────
export const receptionistMessageSchema = z.object({
  conversationId: z.string().max(40).optional(),
  message: z.string().trim().min(1).max(2000),
});

export const marketingGenerateSchema = z.object({
  kind: z.enum(['SOCIAL_POST', 'BLOG', 'CAMPAIGN']),
  topic: z.string().trim().min(3).max(300),
  audience: z.string().max(200).optional(),
  channel: z.enum(['INSTAGRAM', 'FACEBOOK', 'LINKEDIN', 'GOOGLE_BUSINESS', 'EMAIL', 'WHATSAPP', 'BLOG']).optional(),
  tone: z.enum(['LUXURY', 'WARM', 'CLINICAL', 'PLAYFUL']).default('LUXURY'),
});

// ─────────────────────────── Public ─────────────────────────────
export const contactSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: email.optional(),
  phone,
  message: z.string().trim().min(5).max(2000),
  topic: z.enum(['GENERAL', 'EMERGENCY', 'VIRTUAL_CONSULTATION', 'PRICING', 'FEEDBACK']).default('GENERAL'),
  consentToContact: z.literal(true, { message: 'Please allow us to contact you' }),
  utm: z.record(z.string(), z.string().max(100)).optional(),
});

export const consentSignSchema = z.object({
  templateId: cuid,
  signatureName: z.string().trim().min(2).max(120),
  agree: z.literal(true),
});
