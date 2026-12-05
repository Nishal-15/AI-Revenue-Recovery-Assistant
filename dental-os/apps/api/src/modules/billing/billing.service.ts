import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  computeInvoice,
  emiPlanSchema,
  emiSchedule,
  financialYearLabel,
  formatINR,
  formatInvoiceNumber,
  INDIAN_STATE_CODES,
  invoiceCreateSchema,
  paymentRecordSchema,
  refundSchema,
} from '@aesthetiq/shared';
import { Prisma, type PaymentMethod } from '@prisma/client';
import type { z } from 'zod';
import { PatientAccessService } from '../../common/patient-access';
import type { AuthUser } from '../../common/auth-user';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { PdfService } from '../documents/pdf.service';
import { Events } from '../notifications/notifications.constants';
import { RazorpayClient } from './razorpay.client';

type InvoiceInput = z.infer<typeof invoiceCreateSchema>;

const invoiceInclude = {
  items: true,
  payments: { include: { refunds: true }, orderBy: { paidAt: 'asc' as const } },
  emiPlan: { include: { installments: { orderBy: { sequence: 'asc' as const } } } },
  patient: { select: { id: true, patientCode: true, firstName: true, lastName: true, email: true, phone: true, addressLine: true, city: true, stateCode: true } },
} satisfies Prisma.InvoiceInclude;

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly razorpay: RazorpayClient,
    private readonly pdf: PdfService,
    private readonly events: EventEmitter2,
    private readonly access: PatientAccessService,
  ) {}

  /** Consecutive per-financial-year numbering via atomic UPSERT (GST Rule 46). */
  private async nextNumber(tx: Prisma.TransactionClient): Promise<string> {
    const fy = financialYearLabel(new Date(), env().CLINIC_TIMEZONE);
    const rows = await tx.$queryRaw<{ value: number }[]>`
      INSERT INTO invoice_sequences (fy, "lastValue") VALUES (${fy}, 1)
      ON CONFLICT (fy) DO UPDATE SET "lastValue" = invoice_sequences."lastValue" + 1
      RETURNING "lastValue" AS value`;
    return formatInvoiceNumber(fy, Number(rows[0].value));
  }

  async create(input: InvoiceInput, actor: AuthUser) {
    const patient = await this.prisma.patient.findUniqueOrThrow({ where: { id: input.patientId } });
    const placeOfSupply = input.placeOfSupplyStateCode ?? patient.stateCode ?? env().CLINIC_STATE_CODE;
    const totals = computeInvoice(input.items, { clinicStateCode: env().CLINIC_STATE_CODE, placeOfSupplyStateCode: placeOfSupply });

    const invoice = await this.prisma.$transaction(async (tx) => {
      const number = input.issue ? await this.nextNumber(tx) : null;
      return tx.invoice.create({
        data: {
          number,
          patientId: input.patientId,
          treatmentPlanId: input.treatmentPlanId,
          status: input.issue ? 'ISSUED' : 'DRAFT',
          issuedAt: input.issue ? new Date() : null,
          placeOfSupplyStateCode: placeOfSupply,
          subtotalPaise: totals.subtotalPaise,
          discountPaise: totals.discountPaise,
          taxablePaise: totals.taxablePaise,
          cgstPaise: totals.cgstPaise,
          sgstPaise: totals.sgstPaise,
          igstPaise: totals.igstPaise,
          roundOffPaise: totals.roundOffPaise,
          totalPaise: totals.grandTotalPaise,
          dueDate: input.dueDate ? new Date(`${input.dueDate}T00:00:00Z`) : null,
          notes: input.notes,
          createdById: actor.id,
          items: {
            create: totals.lines.map((l, i) => ({
              serviceId: input.items[i].serviceId,
              description: l.description,
              sacCode: l.sacCode ?? '999312',
              quantity: l.quantity,
              unitPricePaise: l.unitPricePaise,
              discountPaise: l.discountPaise ?? 0,
              gstRate: l.gstRate,
              taxablePaise: l.taxablePaise,
              cgstPaise: l.cgstPaise,
              sgstPaise: l.sgstPaise,
              igstPaise: l.igstPaise,
              totalPaise: l.totalPaise,
            })),
          },
        },
        include: invoiceInclude,
      });
    });
    if (invoice.status === 'ISSUED') this.events.emit(Events.InvoiceIssued, { invoiceId: invoice.id });
    return invoice;
  }

  /** Converts accepted/completed treatment-plan items into a GST invoice. */
  async fromTreatmentPlan(planId: string, actor: AuthUser) {
    const plan = await this.prisma.treatmentPlan.findUniqueOrThrow({
      where: { id: planId },
      include: { items: { where: { status: { not: 'CANCELLED' } }, include: { service: true } } },
    });
    if (!['ACCEPTED', 'IN_PROGRESS', 'COMPLETED'].includes(plan.status)) throw new ConflictException('Plan must be accepted before invoicing');
    return this.create(
      {
        patientId: plan.patientId,
        treatmentPlanId: plan.id,
        issue: true,
        items: plan.items.map((i) => ({
          serviceId: i.serviceId,
          description: `${i.service.name}${i.teeth.length ? ` (teeth ${i.teeth.join(', ')})` : ''}`,
          sacCode: i.service.sacCode,
          quantity: i.quantity,
          unitPricePaise: i.unitPricePaise,
          discountPaise: i.discountPaise,
          gstRate: Number(i.gstRate),
        })),
      },
      actor,
    );
  }

  async issue(id: string) {
    const invoice = await this.prisma.$transaction(async (tx) => {
      const inv = await tx.invoice.findUniqueOrThrow({ where: { id } });
      if (inv.status !== 'DRAFT') throw new ConflictException('Only drafts can be issued');
      return tx.invoice.update({ where: { id }, data: { status: 'ISSUED', issuedAt: new Date(), number: await this.nextNumber(tx) }, include: invoiceInclude });
    });
    this.events.emit(Events.InvoiceIssued, { invoiceId: id });
    return invoice;
  }

  async void(id: string, reason: string) {
    const inv = await this.prisma.invoice.findUniqueOrThrow({ where: { id } });
    if (inv.amountPaidPaise > 0) throw new ConflictException('Refund payments before voiding (issue a credit note)');
    // GST: an issued number is never reused — the voided invoice keeps it.
    return this.prisma.invoice.update({ where: { id }, data: { status: 'VOID', notes: `${inv.notes ?? ''}\nVOID: ${reason}`.trim() } });
  }

  async get(id: string, actor: AuthUser) {
    const inv = await this.prisma.invoice.findUnique({ where: { id }, include: invoiceInclude });
    if (!inv) throw new NotFoundException();
    await this.access.assert(actor, inv.patientId);
    if (actor.role === 'PATIENT' && inv.status === 'DRAFT') throw new NotFoundException();
    return { ...inv, balancePaise: inv.totalPaise - inv.amountPaidPaise + inv.amountRefundedPaise };
  }

  list(filter: { patientId?: string; status?: string; page: number; pageSize: number }, actor: AuthUser) {
    if (actor.role === 'PATIENT') filter.patientId = actor.patientId;
    const where: Prisma.InvoiceWhereInput = {
      patientId: filter.patientId,
      status: filter.status ? (filter.status as Prisma.EnumInvoiceStatusFilter['equals']) : actor.role === 'PATIENT' ? { not: 'DRAFT' } : undefined,
    };
    return Promise.all([
      this.prisma.invoice.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (filter.page - 1) * filter.pageSize,
        take: filter.pageSize,
        include: { patient: { select: { firstName: true, lastName: true, patientCode: true } } },
      }),
      this.prisma.invoice.count({ where }),
    ]).then(([items, total]) => ({ items, total }));
  }

  async pdfFor(id: string, actor: AuthUser) {
    const inv = await this.get(id, actor);
    if (!inv.number || !inv.issuedAt) throw new ConflictException('Draft invoices have no PDF');
    const p = inv.patient;
    return {
      fileName: `${inv.number.replace(/\//g, '-')}.pdf`,
      body: await this.pdf.invoice({
        number: inv.number,
        issuedAt: inv.issuedAt,
        dueDate: inv.dueDate,
        patient: { name: `${p.firstName} ${p.lastName}`, code: p.patientCode, address: [p.addressLine, p.city].filter(Boolean).join(', ') },
        placeOfSupply: inv.placeOfSupplyStateCode ? `${INDIAN_STATE_CODES[inv.placeOfSupplyStateCode] ?? ''} (${inv.placeOfSupplyStateCode})` : null,
        items: inv.items.map((i) => ({ ...i, gstRate: Number(i.gstRate) })),
        totals: {
          taxable: inv.taxablePaise,
          cgst: inv.cgstPaise,
          sgst: inv.sgstPaise,
          igst: inv.igstPaise,
          roundOff: inv.roundOffPaise,
          total: inv.totalPaise,
          paid: inv.amountPaidPaise - inv.amountRefundedPaise,
        },
      }),
    };
  }

  /** Applies a successful payment atomically with a row lock on the invoice. */
  private async applyPayment(
    tx: Prisma.TransactionClient,
    invoiceId: string,
    amountPaise: number,
    data: { method: PaymentMethod; reference?: string; installmentId?: string; receivedById?: string; gatewayOrderId?: string; gatewayPaymentId?: string },
    existingPaymentId?: string,
  ) {
    await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${invoiceId} FOR UPDATE`;
    const inv = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    if (!['ISSUED', 'PARTIALLY_PAID'].includes(inv.status)) throw new ConflictException(`Invoice is ${inv.status.toLowerCase()}`);
    const balance = inv.totalPaise - inv.amountPaidPaise;
    if (amountPaise > balance) throw new BadRequestException(`Amount exceeds the balance due (${formatINR(balance)})`);

    const payment = existingPaymentId
      ? await tx.payment.update({ where: { id: existingPaymentId }, data: { status: 'SUCCEEDED', paidAt: new Date(), gatewayPaymentId: data.gatewayPaymentId } })
      : await tx.payment.create({ data: { invoiceId, amountPaise, ...data, status: 'SUCCEEDED' } });
    const paid = inv.amountPaidPaise + amountPaise;
    await tx.invoice.update({ where: { id: invoiceId }, data: { amountPaidPaise: paid, status: paid >= inv.totalPaise ? 'PAID' : 'PARTIALLY_PAID' } });
    if (data.installmentId) {
      await tx.emiInstallment.update({ where: { id: data.installmentId }, data: { status: 'PAID', paidAt: new Date() } });
    }
    return payment;
  }

  async recordPayment(input: z.infer<typeof paymentRecordSchema>, actor: AuthUser) {
    const payment = await this.prisma.$transaction((tx) =>
      this.applyPayment(tx, input.invoiceId, input.amountPaise, {
        method: input.method,
        reference: input.reference,
        installmentId: input.installmentId,
        receivedById: actor.id,
      }),
    );
    this.events.emit(Events.PaymentReceived, { paymentId: payment.id });
    return payment;
  }

  /** Patient portal "Pay now": creates a Razorpay order for the outstanding balance. */
  async createOnlineOrder(invoiceId: string, actor: AuthUser) {
    const inv = await this.get(invoiceId, actor);
    const due = inv.totalPaise - inv.amountPaidPaise;
    if (due <= 0) throw new ConflictException('Nothing to pay');
    const order = await this.razorpay.createOrder(due, inv.number ?? inv.id, { invoiceId: inv.id, patientCode: inv.patient.patientCode });
    await this.prisma.payment.create({
      data: { invoiceId: inv.id, amountPaise: due, method: 'GATEWAY', status: 'PENDING', gatewayOrderId: order.id },
    });
    return {
      keyId: this.razorpay.keyId,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      name: env().CLINIC_NAME,
      description: `Invoice ${inv.number}`,
      prefill: { name: `${inv.patient.firstName} ${inv.patient.lastName}`, email: inv.patient.email ?? undefined, contact: inv.patient.phone },
    };
  }

  /** Called by both the checkout callback and the webhook — idempotent on gatewayPaymentId. */
  async confirmGatewayPayment(orderId: string, gatewayPaymentId: string) {
    const pending = await this.prisma.payment.findUnique({ where: { gatewayOrderId: orderId } });
    if (!pending) throw new NotFoundException('Unknown order');
    if (pending.status === 'SUCCEEDED') return pending;
    const payment = await this.prisma.$transaction((tx) =>
      this.applyPayment(tx, pending.invoiceId, pending.amountPaise, { method: 'GATEWAY', gatewayPaymentId }, pending.id),
    );
    this.events.emit(Events.PaymentReceived, { paymentId: payment.id });
    return payment;
  }

  async verifyCheckout(body: { orderId: string; paymentId: string; signature: string }, actor: AuthUser) {
    if (!this.razorpay.verifyPaymentSignature(body.orderId, body.paymentId, body.signature)) {
      throw new ForbiddenException('Payment signature invalid');
    }
    const p = await this.prisma.payment.findUnique({ where: { gatewayOrderId: body.orderId }, include: { invoice: true } });
    if (!p) throw new NotFoundException();
    await this.access.assert(actor, p.invoice.patientId);
    return this.confirmGatewayPayment(body.orderId, body.paymentId);
  }

  async refund(input: z.infer<typeof refundSchema>, actor: AuthUser) {
    const payment = await this.prisma.payment.findUniqueOrThrow({ where: { id: input.paymentId }, include: { refunds: true } });
    if (payment.status !== 'SUCCEEDED') throw new ConflictException('Only successful payments can be refunded');
    const refunded = payment.refunds.filter((r) => r.status !== 'FAILED').reduce((s, r) => s + r.amountPaise, 0);
    if (input.amountPaise > payment.amountPaise - refunded) throw new BadRequestException('Refund exceeds the refundable amount');

    let gatewayRefundId: string | undefined;
    if (payment.method === 'GATEWAY' && payment.gatewayPaymentId) {
      const r = await this.razorpay.refund(payment.gatewayPaymentId, input.amountPaise, { reason: input.reason.slice(0, 200) });
      gatewayRefundId = r.id;
    }
    return this.prisma.$transaction(async (tx) => {
      const refund = await tx.refund.create({
        data: {
          paymentId: payment.id,
          amountPaise: input.amountPaise,
          reason: input.reason,
          issuedById: actor.id,
          gatewayRefundId,
          status: 'PROCESSED',
          processedAt: new Date(),
        },
      });
      const inv = await tx.invoice.update({ where: { id: payment.invoiceId }, data: { amountRefundedPaise: { increment: input.amountPaise } } });
      if (inv.amountRefundedPaise >= inv.amountPaidPaise) await tx.invoice.update({ where: { id: inv.id }, data: { status: 'REFUNDED' } });
      return refund;
    });
  }

  async createEmiPlan(input: z.infer<typeof emiPlanSchema>) {
    const inv = await this.prisma.invoice.findUniqueOrThrow({ where: { id: input.invoiceId }, include: { emiPlan: true } });
    if (inv.emiPlan) throw new ConflictException('This invoice already has an EMI plan');
    const balance = inv.totalPaise - inv.amountPaidPaise - input.downPaymentPaise;
    if (balance <= 0) throw new BadRequestException('Nothing left to finance');
    const schedule = emiSchedule(balance, input.months, new Date(`${input.firstDueDate}T00:00:00Z`), input.annualInterestPercent);
    return this.prisma.emiPlan.create({
      data: {
        invoiceId: inv.id,
        provider: input.provider,
        months: input.months,
        annualInterestPercent: input.annualInterestPercent,
        downPaymentPaise: input.downPaymentPaise,
        financedPaise: balance,
        installments: { create: schedule.map((s, i) => ({ sequence: i + 1, dueDate: s.dueDate, amountPaise: s.amountPaise })) },
      },
      include: { installments: true },
    });
  }

  /** Outstanding dues with ageing buckets. */
  async outstanding() {
    const rows = await this.prisma.invoice.findMany({
      where: { status: { in: ['ISSUED', 'PARTIALLY_PAID'] } },
      include: { patient: { select: { id: true, firstName: true, lastName: true, patientCode: true, phone: true } } },
      orderBy: { issuedAt: 'asc' },
    });
    const now = Date.now();
    const buckets = { current: 0, d30: 0, d60: 0, d90: 0 };
    const items = rows.map((r) => {
      const balance = r.totalPaise - r.amountPaidPaise;
      const age = Math.floor((now - (r.dueDate ?? r.issuedAt ?? r.createdAt).getTime()) / 86_400_000);
      if (age <= 0) buckets.current += balance;
      else if (age <= 30) buckets.d30 += balance;
      else if (age <= 60) buckets.d60 += balance;
      else buckets.d90 += balance;
      return { id: r.id, number: r.number, patient: r.patient, balancePaise: balance, ageDays: Math.max(0, age) };
    });
    const emiDue = await this.prisma.emiInstallment.findMany({
      where: { status: { in: ['DUE', 'OVERDUE'] }, dueDate: { lte: new Date(now + 30 * 86_400_000) } },
      include: { plan: { include: { invoice: { select: { number: true, patient: { select: { firstName: true, lastName: true, phone: true } } } } } } },
      orderBy: { dueDate: 'asc' },
    });
    return { totalPaise: items.reduce((s, i) => s + i.balancePaise, 0), buckets, items, emiDue };
  }

  /** Financial report for a period: collections, refunds, GST liability, mix by method & category. */
  async report(from: Date, to: Date) {
    const [payments, refunds, gst, byMethod, byCategory] = await Promise.all([
      this.prisma.payment.aggregate({ where: { status: 'SUCCEEDED', paidAt: { gte: from, lt: to } }, _sum: { amountPaise: true }, _count: true }),
      this.prisma.refund.aggregate({ where: { status: 'PROCESSED', processedAt: { gte: from, lt: to } }, _sum: { amountPaise: true } }),
      this.prisma.invoice.aggregate({
        where: { issuedAt: { gte: from, lt: to }, status: { notIn: ['DRAFT', 'VOID'] } },
        _sum: { taxablePaise: true, cgstPaise: true, sgstPaise: true, igstPaise: true, totalPaise: true },
        _count: true,
      }),
      this.prisma.payment.groupBy({ by: ['method'], where: { status: 'SUCCEEDED', paidAt: { gte: from, lt: to } }, _sum: { amountPaise: true } }),
      this.prisma.$queryRaw<{ category: string; revenue: bigint }[]>`
        SELECT s.category::text AS category, SUM(ii."totalPaise")::bigint AS revenue
        FROM invoice_items ii
        JOIN invoices i ON i.id = ii."invoiceId"
        LEFT JOIN services s ON s.id = ii."serviceId"
        WHERE i."issuedAt" >= ${from} AND i."issuedAt" < ${to} AND i.status NOT IN ('DRAFT','VOID')
        GROUP BY 1 ORDER BY 2 DESC`,
    ]);
    const collected = payments._sum.amountPaise ?? 0;
    const refunded = refunds._sum.amountPaise ?? 0;
    return {
      period: { from: from.toISOString(), to: to.toISOString() },
      collectedPaise: collected,
      refundedPaise: refunded,
      netPaise: collected - refunded,
      paymentsCount: payments._count,
      invoiced: {
        count: gst._count,
        totalPaise: gst._sum.totalPaise ?? 0,
        taxablePaise: gst._sum.taxablePaise ?? 0,
        cgstPaise: gst._sum.cgstPaise ?? 0,
        sgstPaise: gst._sum.sgstPaise ?? 0,
        igstPaise: gst._sum.igstPaise ?? 0,
      },
      byMethod: byMethod.map((m) => ({ method: m.method, amountPaise: m._sum.amountPaise ?? 0 })),
      byCategory: byCategory.map((c) => ({ category: c.category ?? 'OTHER', revenuePaise: Number(c.revenue) })),
    };
  }
}
