import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { formatINR } from '@aesthetiq/shared';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { AppointmentEventPayload, Events } from './notifications.constants';
import { formatWhen, NotificationsService } from './notifications.service';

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
      const a = await this.prisma.appointment.findUnique({ where: { id: p.appointmentId } });
      if (!a) return;
      await this.notifications.notifyAppointment('appointment_confirmed', a.id, {}, `confirmed:${a.id}:${a.startsAt.getTime()}`);
      await this.notifications.scheduleReminders(a);
    });
  }

  @OnEvent(Events.AppointmentRejected, { async: true })
  onRejected(p: AppointmentEventPayload) {
    return this.safe('rejected', () =>
      this.notifications.notifyAppointment('appointment_rejected', p.appointmentId, { reason: p.reason ?? '', link: `${env().WEBSITE_URL}/book` }, `rejected:${p.appointmentId}`),
    );
  }

  @OnEvent(Events.AppointmentRescheduled, { async: true })
  onRescheduled(p: AppointmentEventPayload & { previousStartsAt: string }) {
    return this.safe('rescheduled', async () => {
      const a = await this.prisma.appointment.findUnique({ where: { id: p.appointmentId } });
      if (!a) return;
      await this.notifications.cancelReminders({ id: a.id, startsAt: new Date(p.previousStartsAt) });
      await this.notifications.notifyAppointment('appointment_rescheduled', a.id, {}, `rescheduled:${a.id}:${a.startsAt.getTime()}`);
      if (a.status === 'CONFIRMED') await this.notifications.scheduleReminders(a);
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
      const a = await this.prisma.appointment.findUnique({ where: { id: p.appointmentId } });
      if (!a) return;
      await this.notifications.cancelReminders(a);
      await this.notifications.notifyAppointment('appointment_cancelled', a.id, { reason: p.reason ?? '', link: `${env().WEBSITE_URL}/book` }, `cancelled:${a.id}`);
    });
  }
}
