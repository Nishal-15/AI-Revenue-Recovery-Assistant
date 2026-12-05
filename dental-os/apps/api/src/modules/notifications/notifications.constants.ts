export const NOTIFICATIONS_QUEUE = 'notifications';

export const JOB_SEND = 'send';
export const JOB_REMINDER = 'reminder';

export const ADMIN_EVENTS_CHANNEL = 'admin-events';

/** Domain events emitted by services and turned into messages by the listener. */
export const Events = {
  AppointmentRequested: 'appointment.requested',
  AppointmentConfirmed: 'appointment.confirmed',
  AppointmentRejected: 'appointment.rejected',
  AppointmentRescheduled: 'appointment.rescheduled',
  AppointmentCancelled: 'appointment.cancelled',
  PaymentReceived: 'payment.received',
  InvoiceIssued: 'invoice.issued',
  PrescriptionIssued: 'prescription.issued',
  ReportShared: 'report.shared',
} as const;

export interface AppointmentEventPayload {
  appointmentId: string;
  actorId?: string;
  reason?: string;
}
