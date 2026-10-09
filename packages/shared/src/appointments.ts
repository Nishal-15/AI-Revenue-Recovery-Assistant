/**
 * Appointment lifecycle state machine.
 *
 *   PENDING ──approve──▶ CONFIRMED ──check-in──▶ CHECKED_IN ──▶ IN_PROGRESS ──▶ COMPLETED
 *      │                    │  │
 *      ├─reject─▶ REJECTED  │  └─no-show─▶ NO_SHOW
 *      └─cancel─▶ CANCELLED ◀┘
 *
 * Rescheduling keeps the same appointment row, moves the time and (for
 * patient-initiated changes) returns it to PENDING for re-approval.
 */

export const APPOINTMENT_STATUSES = [
  'PENDING',
  'CONFIRMED',
  'REJECTED',
  'CHECKED_IN',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

/** Statuses that occupy a doctor's time and therefore block new bookings. */
export const ACTIVE_APPOINTMENT_STATUSES: readonly AppointmentStatus[] = [
  'PENDING',
  'CONFIRMED',
  'CHECKED_IN',
  'IN_PROGRESS',
];

const TRANSITIONS: Record<AppointmentStatus, readonly AppointmentStatus[]> = {
  PENDING: ['CONFIRMED', 'REJECTED', 'CANCELLED', 'PENDING'],
  CONFIRMED: ['CHECKED_IN', 'CANCELLED', 'NO_SHOW', 'PENDING', 'CONFIRMED'],
  CHECKED_IN: ['IN_PROGRESS', 'CANCELLED', 'COMPLETED'],
  IN_PROGRESS: ['COMPLETED'],
  COMPLETED: [],
  REJECTED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

export function canTransition(from: AppointmentStatus, to: AppointmentStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: AppointmentStatus, to: AppointmentStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`Invalid appointment transition ${from} → ${to}`);
  }
}

export const APPOINTMENT_SOURCES = [
  'WEBSITE',
  'PATIENT_PORTAL',
  'RECEPTION',
  'PHONE',
  'WHATSAPP',
  'AI_RECEPTIONIST',
  'WALK_IN',
] as const;
export type AppointmentSource = (typeof APPOINTMENT_SOURCES)[number];

export const CONSULTATION_MODES = ['IN_CLINIC', 'VIRTUAL'] as const;
export type ConsultationMode = (typeof CONSULTATION_MODES)[number];

/** Reminder offsets, in hours before the appointment start. */
export const REMINDER_OFFSETS_HOURS = [48, 24, 2] as const;

export const NOTIFICATION_CHANNELS = ['WHATSAPP', 'SMS', 'EMAIL', 'IN_APP'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/** Human readable reference, e.g. AQ-7K2M9P. Unambiguous alphabet (no 0/O/1/I). */
export function generateBookingReference(random: () => number = Math.random): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += alphabet[Math.floor(random() * alphabet.length)];
  return `AQ-${out}`;
}
