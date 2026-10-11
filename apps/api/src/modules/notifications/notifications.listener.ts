import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { doctorName, formatINR } from '@aesthetiq/shared';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { AppointmentEventPayload, Events } from './notifications.constants';
import { InboxService } from './inbox';
import { formatWhen, NotificationsService } from './notifications.service';
import { ReminderService } from './reminders';

/**
 * Maps domain events to patient messages, staff alerts and reminder jobs.
 * Handlers are async + error-isolated: a provider outage never fails a booking.
 */
@Injectable()
export class NotificationsListener {
  private readonly logger = new Logger(NotificationsListener.name);

  constructor(
    private readonly notifications: NotificationsService,
    private readonly prisma: PrismaService,
    private readonly inbox: InboxService,
    private readonly reminders: ReminderService,
  ) {}

  private async safe(name: string, fn: () => Promise<unknown>) {
    try {
      await fn();
    } catch (err) {
      this.logger.error(`Listener ${name} failed`, err instanceof Error ? err.stack : String(err));
    }
  }

  @OnEvent(Events.AppointmentRequested, { async: true })
  onRequested(p: AppointmentEventPayload) {
    return this.safe('requested', async () => {
      await this.notifications.notifyAppointment('appointment_requested', p.appointmentId, {}, `requested:${p.appointmentId}`);
      const a = await this.notifications.loadAppointment(p.appointmentId);
      if (!a) return;
      const link = `${env().APP_URL}/admin/appointments?focus=${a.id}`;
      const who = `${a.patient.firstName} ${a.patient.lastName} · ${formatWhen(a.startsAt)}`;
      await this.inbox.notifyUser(a.patient.userId, { type: 'appointment.requested', title: 'Appointment request received', body: `${a.service.name} — ${formatWhen(a.startsAt)}. We’ll confirm shortly.`, link: '/portal/appointments', dedupeKey: `requested:${a.id}` });
      await this.inbox.notifyUser(a.doctor.userId, { type: 'appointment.requested', title: 'New appointment request', body: `${who} · ${a.service.name}`, link: '/doctor?filter=requests', dedupeKey: `requested:${a.id}` });
      await this.inbox.notifyRoles(['SUPER_ADMIN'], { type: 'appointment.requested', title: 'New appointment request', body: `${who} · ${doctorName(a.doctor)}`, link: `/admin/appointments?focus=${a.id}`, dedupeKey: `requested:${a.id}` });
      await this.notifications.publishAdminEvent({
        type: 'appointment.requested',
        title: `New request · ${a.service.name}`,
        body: `${a.patient.firstName} ${a.patient.lastName} · ${formatWhen(a.startsAt)} · ${a.doctor.displayName}`,
        link,
      });
      const alertTo = env().ADMIN_ALERT_EMAIL;
      if (alertTo) {
        await this.notifications.dispatch({
          template: 'appointment_admin_alert',
          channels: ['EMAIL'],
          recipients: { email: alertTo },
          data: {
            service: a.service.name,
            doctor: a.doctor.displayName,
            when: formatWhen(a.startsAt),
            source: a.source,
            risk: a.noShowRisk != null ? `${Math.round(a.noShowRisk * 100)}%` : 'n/a',
            link,
          },
          appointmentId: a.id,
          dedupeKey: `admin-alert:${a.id}`,
        });
      }
    });
  }

  @OnEvent(Events.AppointmentConfirmed, { async: true })
  onConfirmed(p: AppointmentEventPayload) {
    return this.safe('confirmed', async () => {
      const a = await this.notifications.loadAppointment(p.appointmentId);
      // Only ever announce what the database says is confirmed, with the time from the record.
      if (!a || a.status !== 'CONFIRMED') return;
      const key = `confirmed:${a.id}:${a.startsAt.getTime()}`;
      await this.notifications.notifyAppointment('appointment_confirmed', a.id, {}, key);
      await this.inbox.notifyUser(a.patient.userId, { type: 'appointment.confirmed', title: 'Appointment confirmed', body: `${formatWhen(a.startsAt)} · ${a.service.name} with ${doctorName(a.doctor)}`, link: '/portal/appointments', dedupeKey: key });
      await this.inbox.notifyUser(a.doctor.userId, { type: 'appointment.confirmed', title: `Confirmed: ${a.patient.firstName} ${a.patient.lastName}`, body: `${formatWhen(a.startsAt)} · ${a.patient.patientCode} · ${a.service.name}`, link: `/doctor/patients/${a.patientId}`, dedupeKey: key });
      await this.reminders.schedule(a.id);
    });
  }

  @OnEvent(Events.AppointmentRejected, { async: true })
  onRejected(p: AppointmentEventPayload) {
    return this.safe('rejected', async () => {
      await this.reminders.invalidate(p.appointmentId, 'Request declined');
      await this.notifications.notifyAppointment('appointment_rejected', p.appointmentId, { reason: p.reason ?? '', link: `${env().WEBSITE_URL}/book` }, `rejected:${p.appointmentId}`);
      const a = await this.notifications.loadAppointment(p.appointmentId);
      if (a) await this.inbox.notifyUser(a.patient.userId, { type: 'appointment.declined', title: 'We couldn’t confirm your requested time', body: 'Please choose another time — we’re sorry for the inconvenience.', link: '/portal/book', dedupeKey: `rejected:${a.id}` });
    });
  }

  @OnEvent(Events.AppointmentRescheduled, { async: true })
  onRescheduled(p: AppointmentEventPayload & { previousStartsAt: string }) {
    return this.safe('rescheduled', async () => {
      const a = await this.notifications.loadAppointment(p.appointmentId);
      if (!a) return;
      // Reminders computed from the old time are cancelled; new ones are computed from the new time.
      await this.reminders.invalidate(a.id, 'Appointment was rescheduled', a.startsAt);
      const key = `rescheduled:${a.id}:${a.startsAt.getTime()}`;
      await this.notifications.notifyAppointment('appointment_rescheduled', a.id, {}, key);
      await this.inbox.notifyUser(a.patient.userId, { type: 'appointment.rescheduled', title: 'Appointment rescheduled', body: `Now ${formatWhen(a.startsAt)} · ${a.service.name}`, link: '/portal/appointments', dedupeKey: key });
      await this.inbox.notifyUser(a.doctor.userId, { type: 'appointment.rescheduled', title: `Rescheduled: ${a.patient.firstName} ${a.patient.lastName}`, body: `Now ${formatWhen(a.startsAt)} · ${a.patient.patientCode}`, link: '/doctor', dedupeKey: key });
      if (a.status === 'CONFIRMED') await this.reminders.schedule(a.id);
    });
  }

  @OnEvent(Events.PaymentReceived, { async: true })
  onPayment(p: { paymentId: string }) {
    return this.safe('payment', async () => {
      const pay = await this.prisma.payment.findUnique({ where: { id: p.paymentId }, include: { invoice: { include: { patient: true } } } });
      if (!pay) return;
      const patient = pay.invoice.patient;
      await this.notifications.dispatch({
        template: 'payment_receipt',
        data: {
          firstName: patient.firstName,
          amount: formatINR(pay.amountPaise),
          invoice: pay.invoice.number ?? '',
          link: `${env().APP_URL}/portal`,
        },
        recipients: { email: patient.email, phone: patient.phone },
        optIns: { whatsapp: patient.whatsappOptIn, email: patient.emailOptIn },
        patientId: patient.id,
        dedupeKey: `receipt:${pay.id}`,
      });
    });
  }

  @OnEvent(Events.InvoiceIssued, { async: true })
  onInvoice(p: { invoiceId: string }) {
    return this.safe('invoice', async () => {
      const inv = await this.prisma.invoice.findUnique({ where: { id: p.invoiceId }, include: { patient: true } });
      if (!inv) return;
      await this.notifications.dispatch({
        template: 'invoice_issued',
        data: { firstName: inv.patient.firstName, invoice: inv.number ?? '', amount: formatINR(inv.totalPaise), link: `${env().APP_URL}/portal` },
        recipients: { email: inv.patient.email },
        optIns: { email: inv.patient.emailOptIn },
        patientId: inv.patientId,
        dedupeKey: `invoice:${inv.id}`,
      });
    });
  }

  /**
   * Prescriptions and clinical files are kept within the clinic (the patient portal no
   * longer shows them), so no "ready in your portal" message is sent to the patient.
   */
  @OnEvent(Events.PrescriptionIssued, { async: true })
  onPrescription(_p: { prescriptionId: string; patientId: string; doctorName: string }) {
    return undefined;
  }

  /**
   * Prescriptions and clinical files are kept within the clinic (the patient portal no
   * longer shows them), so no "ready in your portal" message is sent to the patient.
   */
  @OnEvent(Events.ReportShared, { async: true })
  onReport(_p: { fileId: string; patientId: string }) {
    return undefined;
  }

  @OnEvent(Events.AppointmentCancelled, { async: true })
  onCancelled(p: AppointmentEventPayload) {
    return this.safe('cancelled', async () => {
      await this.reminders.invalidate(p.appointmentId, 'Appointment cancelled');
      const a = await this.notifications.loadAppointment(p.appointmentId);
      if (!a) return;
      await this.notifications.notifyAppointment('appointment_cancelled', a.id, { reason: p.reason ?? '', link: `${env().WEBSITE_URL}/book` }, `cancelled:${a.id}`);
      await this.inbox.notifyUser(a.patient.userId, { type: 'appointment.cancelled', title: 'Appointment cancelled', body: `${formatWhen(a.startsAt)} · ${a.service.name}`, link: '/portal/appointments', dedupeKey: `cancelled:${a.id}` });
      await this.inbox.notifyUser(a.doctor.userId, { type: 'appointment.cancelled', title: `Cancelled: ${a.patient.firstName} ${a.patient.lastName}`, body: `${formatWhen(a.startsAt)} · ${a.patient.patientCode}`, link: '/doctor', dedupeKey: `cancelled:${a.id}` });
    });
  }

  /** Nurse upload → uploader confirmation; doctors who see this patient + Super Admins are told a new document arrived. */
  @OnEvent('document.uploaded', { async: true })
  onDocumentUploaded(p: { fileId: string; patientId: string; actorId: string; actorRole: string; kind: string }) {
    return this.safe('document.uploaded', async () => {
      const patient = await this.prisma.patient.findUnique({ where: { id: p.patientId }, select: { id: true, firstName: true, lastName: true, patientCode: true } });
      if (!patient) return;
      const label = p.kind.replace(/_/g, ' ').toLowerCase();
      await this.inbox.notifyUser(p.actorId, { type: 'document.upload.succeeded', title: 'Upload stored', body: `${label} for ${patient.firstName} ${patient.lastName} (${patient.patientCode})`, link: undefined, dedupeKey: `upload:${p.fileId}` });
      if (p.actorRole !== 'NURSE') return;
      const recent = await this.prisma.appointment.findMany({
        where: { patientId: p.patientId, startsAt: { gte: new Date(Date.now() - 180 * 86_400_000) } },
        select: { doctor: { select: { userId: true } } },
        distinct: ['doctorId'],
      });
      const item = { type: 'document.uploaded', title: 'New document uploaded', body: `${label} for ${patient.firstName} ${patient.lastName} (${patient.patientCode})`, dedupeKey: `upload:${p.fileId}` };
      for (const r of recent) await this.inbox.notifyUser(r.doctor.userId, { ...item, link: `/doctor/patients/${patient.id}` });
      await this.inbox.notifyRoles(['SUPER_ADMIN'], { ...item, link: `/admin/patients/${patient.id}` });
    });
  }

  /** A document was released to the patient's portal. */
  @OnEvent('document.released', { async: true })
  onDocumentReleased(p: { fileId: string; patientId: string; kind: string }) {
    return this.safe('document.released', async () => {
      const patient = await this.prisma.patient.findUnique({ where: { id: p.patientId }, select: { userId: true } });
      await this.inbox.notifyUser(patient?.userId, { type: 'document.released', title: 'A document has been shared with you', body: 'Open “My documents” to view or download it.', link: '/portal/documents', dedupeKey: `released:${p.fileId}` });
    });
  }

}
