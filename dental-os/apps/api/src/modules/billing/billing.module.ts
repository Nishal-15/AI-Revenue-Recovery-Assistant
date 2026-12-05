import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Module,
  Param,
  Post,
  Query,
  Req,
  Res,
  type RawBodyRequest,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { can, emiPlanSchema, invoiceCreateSchema, paymentRecordSchema, refundSchema } from '@aesthetiq/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { Audit, CurrentUser, Public, RequirePermissions } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { BillingService } from './billing.service';
import { RazorpayClient } from './razorpay.client';
import { WebhookReplayGuard } from '../../redis/redis.module';

const listQuery = z.object({
  patientId: z.string().optional(),
  status: z.enum(['DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'VOID', 'REFUNDED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const reportQuery = z.object({ from: z.iso.date(), to: z.iso.date() });
const checkoutBody = z.object({ orderId: z.string(), paymentId: z.string(), signature: z.string() });

function assertBillingRead(user: AuthUser) {
  if (user.role === 'PATIENT' || !can(user.role, 'billing:read')) throw new ForbiddenException();
}

@ApiTags('billing')
@Controller('billing')
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly razorpay: RazorpayClient,
    private readonly replay: WebhookReplayGuard,
  ) {}

  @Post('invoices')
  @ApiBearerAuth()
  @RequirePermissions('invoice:create')
  @Audit({ action: 'invoice.create', entityType: 'Invoice' })
  create(@Body(new ZodPipe(invoiceCreateSchema)) body: z.infer<typeof invoiceCreateSchema>, @CurrentUser() user: AuthUser) {
    return this.billing.create(body, user);
  }

  @Post('invoices/from-plan/:planId')
  @ApiBearerAuth()
  @RequirePermissions('invoice:create')
  @Audit({ action: 'invoice.create_from_plan', entityType: 'Invoice' })
  fromPlan(@Param('planId') planId: string, @CurrentUser() user: AuthUser) {
    return this.billing.fromTreatmentPlan(planId, user);
  }

  @Get('invoices')
  @ApiBearerAuth()
  list(@Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>, @CurrentUser() user: AuthUser) {
    assertBillingRead(user);
    return this.billing.list(q, user);
  }

  @Get('invoices/:id')
  @ApiBearerAuth()
  @Audit({ action: 'invoice.read', entityType: 'Invoice', idParam: 'id' })
  get(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    assertBillingRead(user);
    return this.billing.get(id, user);
  }

  @Get('invoices/:id/pdf')
  @ApiBearerAuth()
  @Audit({ action: 'invoice.download', entityType: 'Invoice', idParam: 'id' })
  async pdf(@Param('id') id: string, @CurrentUser() user: AuthUser, @Res() res: Response) {
    assertBillingRead(user);
    const { fileName, body } = await this.billing.pdfFor(id, user);
    res.set({
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${fileName}"`,
      'cache-control': 'no-store',
    });
    res.send(body);
  }

  @Post('invoices/:id/issue')
  @ApiBearerAuth()
  @RequirePermissions('invoice:create')
  @Audit({ action: 'invoice.issue', entityType: 'Invoice', idParam: 'id' })
  issue(@Param('id') id: string) {
    return this.billing.issue(id);
  }

  @Post('invoices/:id/void')
  @ApiBearerAuth()
  @RequirePermissions('billing:write')
  @Audit({ action: 'invoice.void', entityType: 'Invoice', idParam: 'id' })
  void(@Param('id') id: string, @Body(new ZodPipe(z.object({ reason: z.string().min(3).max(300) }))) body: { reason: string }) {
    return this.billing.void(id, body.reason);
  }

  @Post('payments')
  @ApiBearerAuth()
  @RequirePermissions('payment:record')
  @Audit({ action: 'payment.record', entityType: 'Payment' })
  pay(@Body(new ZodPipe(paymentRecordSchema)) body: z.infer<typeof paymentRecordSchema>, @CurrentUser() user: AuthUser) {
    return this.billing.recordPayment(body, user);
  }

  @Post('invoices/:id/online-order')
  @ApiBearerAuth()
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @Audit({ action: 'payment.order.create', entityType: 'Invoice', idParam: 'id' })
  order(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    if (user.role === 'PATIENT' || !can(user.role, 'payment:record')) throw new ForbiddenException();
    return this.billing.createOnlineOrder(id, user);
  }

  @Post('payments/verify')
  @ApiBearerAuth()
  @Audit({ action: 'payment.online.verify', entityType: 'Payment' })
  verify(@Body(new ZodPipe(checkoutBody)) body: z.infer<typeof checkoutBody>, @CurrentUser() user: AuthUser) {
    return this.billing.verifyCheckout(body, user);
  }

  /** Razorpay webhook (payment.captured) — source of truth if the browser closes mid-checkout. */
  @Post('webhooks/razorpay')
  @Public()
  @HttpCode(200)
  async webhook(@Req() req: RawBodyRequest<Request>) {
    const sig = req.get('x-razorpay-signature') ?? '';
    if (!req.rawBody || !this.razorpay.verifyWebhook(req.rawBody, sig)) throw new ForbiddenException();
    const evt = req.body as { event: string; created_at?: number; payload?: { payment?: { entity?: { id: string; order_id: string } } } };
    // Replay protection: each Razorpay event is acted on once, and stale events (older than Razorpay's 24 h retry window) are ignored.
    if (evt.created_at && Date.now() / 1000 - evt.created_at > 48 * 3600) return { ok: true, ignored: 'stale' };
    if (!(await this.replay.firstDelivery('razorpay', req.get('x-razorpay-event-id') ?? ''))) return { ok: true, duplicate: true };
    const p = evt.payload?.payment?.entity;
    if (evt.event === 'payment.captured' && p?.order_id) await this.billing.confirmGatewayPayment(p.order_id, p.id);
    return { ok: true };
  }

  @Post('refunds')
  @ApiBearerAuth()
  @RequirePermissions('refund:issue')
  @Audit({ action: 'refund.issue', entityType: 'Refund' })
  refund(@Body(new ZodPipe(refundSchema)) body: z.infer<typeof refundSchema>, @CurrentUser() user: AuthUser) {
    return this.billing.refund(body, user);
  }

  @Post('emi-plans')
  @ApiBearerAuth()
  @RequirePermissions('billing:write')
  @Audit({ action: 'emi.create', entityType: 'EmiPlan' })
  emi(@Body(new ZodPipe(emiPlanSchema)) body: z.infer<typeof emiPlanSchema>) {
    return this.billing.createEmiPlan(body);
  }

  @Get('outstanding')
  @ApiBearerAuth()
  @RequirePermissions('billing:read')
  outstanding() {
    return this.billing.outstanding();
  }

  @Get('reports/financial')
  @ApiBearerAuth()
  @RequirePermissions('finance:report')
  report(@Query(new ZodPipe(reportQuery)) q: z.infer<typeof reportQuery>) {
    return this.billing.report(new Date(`${q.from}T00:00:00Z`), new Date(new Date(`${q.to}T00:00:00Z`).getTime() + 86_400_000));
  }
}

@Module({ controllers: [BillingController], providers: [BillingService, RazorpayClient], exports: [BillingService] })
export class BillingModule {}
