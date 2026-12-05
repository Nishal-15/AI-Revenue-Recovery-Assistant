import type { AppointmentStatus, Permission, Role } from '@aesthetiq/shared';

export interface PublicUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  patientId?: string;
  patientCode?: string;
  doctorId?: string;
  mfaEnabled: boolean;
  mfaEnrollmentRequired: boolean;
  permissions: Permission[];
}

export interface SessionPayload {
  accessToken: string;
  user: PublicUser;
}

/** Staff get a one-time sign-in code by email/SMS before a session is issued. */
export interface OtpChallenge {
  mfaRequired: true;
  method: 'otp';
  mfaToken: string;
  sentTo: string[];
  expiresInSeconds: number;
}
export type LoginResult = SessionPayload | OtpChallenge;

export interface ServiceDTO {
  id: string;
  slug: string;
  name: string;
  category: string;
  shortDescription: string;
  durationMinutes: number;
  basePricePaise: number;
  isBookableOnline: boolean;
  /** Prisma Decimal, serialised as a string. */
  gstRate?: string | number;
  sacCode?: string;
}

export interface DoctorDTO {
  id: string;
  slug: string;
  title: string;
  displayName: string;
  specialization: string;
  photoUrl?: string | null;
  colorHex?: string;
  services?: { service: { id: string; slug: string; name: string } }[];
}

export interface SlotDTO {
  doctorId: string;
  date: string;
  start: string;
  end: string;
  localTime: string;
  score: number;
  reasons: string[];
}

export interface AvailabilityDTO {
  service: { id: string; name: string; durationMinutes: number };
  doctors: DoctorDTO[];
  slots: SlotDTO[];
  recommended: SlotDTO[];
  nearest: SlotDTO | null;
  nearestAhead: SlotDTO[];
  availabilityByDate: Record<string, number>;
}

export interface AppointmentDTO {
  id: string;
  reference: string;
  status: AppointmentStatus;
  startsAt: string;
  endsAt: string;
  source: string;
  mode: 'IN_CLINIC' | 'VIRTUAL';
  patientNotes?: string | null;
  noShowRisk?: number | null;
  noShowDrivers?: string[];
  rejectionReason?: string | null;
  videoRoomUrl?: string | null;
  createdAt: string;
  patient?: { id: string; patientCode: string; firstName: string; lastName: string; phone: string; email?: string | null };
  doctor: { id?: string; displayName: string; title: string; colorHex?: string };
  service: { id?: string; name: string; durationMinutes: number; category?: string };
  waitingEntry?: { id: string; token: number; status: string } | null;
}

export interface Paged<T> {
  items: T[];
  total: number;
  page?: number;
  pageSize?: number;
}

export interface InvoiceDTO {
  id: string;
  number: string | null;
  status: 'DRAFT' | 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' | 'VOID' | 'REFUNDED';
  totalPaise: number;
  amountPaidPaise: number;
  amountRefundedPaise?: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  taxablePaise: number;
  issuedAt: string | null;
  dueDate: string | null;
  createdAt: string;
  patient?: { firstName: string; lastName: string; patientCode: string };
  items?: { id: string; description: string; quantity: number; unitPricePaise: number; gstRate: number | string; totalPaise: number }[];
  payments?: { id: string; amountPaise: number; method: string; paidAt: string; status: string }[];
  emiPlan?: { months: number; installments: { id: string; sequence: number; dueDate: string; amountPaise: number; status: string }[] } | null;
}

export interface TreatmentPlanDTO {
  id: string;
  title: string;
  status: string;
  estimateTotalPaise: number;
  notes?: string | null;
  createdAt: string;
  proposedAt?: string | null;
  acceptedAt?: string | null;
  doctor: { displayName: string; title: string };
  items: { id: string; teeth: number[]; phase: number; quantity: number; unitPricePaise: number; discountPaise: number; status: string; service: { name: string } }[];
}

export interface PrescriptionDTO {
  id: string;
  issuedAt: string;
  notes?: string | null;
  fileId?: string | null;
  doctor: { displayName: string; title: string };
  items: { id: string; drug: string; strength?: string | null; dosage: string; frequency: string; durationDays: number; instructions?: string | null }[];
}

export interface FileDTO {
  id: string;
  kind: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  scanStatus: string;
  description?: string | null;
  teeth: number[];
  createdAt: string;
}

export interface PatientSummary {
  id: string;
  patientCode: string;
  firstName: string;
  lastName: string;
  phone: string;
  email?: string | null;
  dateOfBirth?: string | null;
  gender?: string | null;
  city?: string | null;
  createdAt?: string;
}

export interface AnalyticsDTO {
  range: { from: string; to: string; timeZone: string };
  kpis: {
    appointments: number;
    revenuePaise: number;
    newPatients: number;
    noShowRate: number;
    pendingApprovals: number;
    /** Live counters, independent of the selected range. */
    totalPatients: number;
    appointmentsToday: number;
    outstandingPaise: number;
    pendingVisitRequests?: number;
    change: { appointments: number | null; revenue: number | null; newPatients: number | null; noShowRate: number };
  };
  daily: { date: string; total: number; completed: number; confirmed: number; pending: number; cancelled: number; noShow: number }[];
  revenue: { month: string; collectedPaise: number; refundedPaise: number; netPaise: number }[];
  funnel: { requested: number; confirmed: number; attended: number; confirmationRate: number; attendanceRate: number };
  leads: { total: number; converted: number; conversionRate: number; bySource: { source: string; leads: number; converted: number; rate: number }[] };
  utilization: { doctorId: string; name: string; color: string; availableMinutes: number; bookedMinutes: number; completed: number; utilization: number }[];
  patientsMix: { new: number; returning: number; returningShare: number };
  treatments: { serviceId: string; name: string; category: string; booked: number; completed: number; revenuePaise: number; planAcceptanceRate: number }[];
  marketing: { campaignId: string; name: string; channel: string; spendPaise: number; leads: number; converted: number; revenuePaise: number; costPerLeadPaise: number | null; roi: number | null }[];
}

export interface InsightsDTO {
  date: string;
  modelVersion: string;
  clinicUtilization: number;
  expectedNoShows: number;
  doctors: { doctor: { id: string; displayName: string; colorHex: string }; utilization: number; idleMinutes: number; gaps: { from: string; to: string; minutes: number }[] }[];
  highRisk: { id: string; reference: string; patient: string; time: string; service: string; risk: number | null; drivers: string[]; action: string }[];
  pendingApprovals: { id: string; reference: string; service: string; time: string }[];
}

export type DayPeriodDTO = 'MORNING' | 'AFTERNOON' | 'EVENING';
export type VisitRequestStatusDTO = 'PENDING' | 'ALTERNATIVES_OFFERED' | 'SCHEDULED' | 'DECLINED' | 'CANCELLED';

export interface VisitRequestDTO {
  id: string;
  reference: string;
  status: VisitRequestStatusDTO;
  /** YYYY-MM-DD (clinic calendar day) */
  date: string;
  period: DayPeriodDTO;
  patientNotes?: string | null;
  clinicMessage?: string | null;
  createdAt: string;
  handledAt?: string | null;
  patient?: { id: string; patientCode: string; firstName: string; lastName: string; phone: string };
  service: { id: string; name: string; durationMinutes: number };
  doctor?: { id: string; displayName: string; title: string } | null;
  appointment?: { id: string; reference: string; startsAt: string; status: string; doctor: { displayName: string; title: string } } | null;
  offeredOptions: { doctorId: string; start: string; doctorName: string }[];
}

export interface VisitOptionDTO {
  doctorId: string;
  doctorName: string;
  date: string;
  start: string;
  localTime: string;
}

export interface VisitOptionsDTO {
  request: VisitRequestDTO;
  sameDay: VisitOptionDTO[];
  suggested: VisitOptionDTO[];
}

export type FileKindDTO = 'XRAY' | 'RADIOLOGY' | 'REPORT' | 'CASE_SHEET' | 'TREATMENT_RECORD' | 'PRESCRIPTION' | 'CONSENT' | 'INTRAORAL_PHOTO' | 'OTHER';

/** Staff view of a patient document (Super Admin / Doctor). */
export interface PatientFileDTO {
  id: string;
  patientId?: string;
  storageId?: string;
  kind: FileKindDTO;
  kindLabel?: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  scanStatus: string;
  scanDetail?: string | null;
  description?: string | null;
  createdAt: string;
  appointmentId?: string | null;
  visibleToPatient?: boolean;
  releasedAt?: string | null;
  archivedAt?: string | null;
  archiveReason?: string | null;
  uploadedBy?: { firstName: string; lastName: string; role: string };
  /** True for your own upload while it can still be deleted (see UPLOAD_DELETE_WINDOW_HOURS). */
  canDelete?: boolean;
}

/** What an uploader (e.g. a nurse) sees after uploading — metadata only. */
export interface UploadReceiptDTO {
  id: string;
  kind: FileKindDTO;
  fileName: string;
  sizeBytes: number;
  createdAt: string;
  scanStatus: string;
  mimeType: string;
  duplicate?: boolean;
  canDelete?: boolean;
}

/** A patient's own released document. */
export interface MyDocumentDTO {
  id: string;
  kind: FileKindDTO;
  kindLabel: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  description?: string | null;
  createdAt: string;
  releasedAt?: string | null;
}

/** A follow-up review as the clinic sees it (patient fields are identification-level only). */
export interface ReviewDTO {
  id: string;
  patientId: string;
  patient: { id: string; patientCode: string; firstName: string; lastName: string };
  doctor: { id: string; name: string } | null;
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

/** A review as the patient sees it. */
export interface MyReviewDTO {
  id: string;
  reviewDate: string;
  period: 'MORNING' | 'AFTERNOON' | 'EVENING' | null;
  purpose: string | null;
  status: 'SCHEDULED' | 'COMPLETED' | 'CANCELLED';
  doctor: string | null;
  remindAt: string | null;
  reminderSentAt: string | null;
}
