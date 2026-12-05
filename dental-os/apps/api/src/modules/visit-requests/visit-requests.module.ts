import { Body, Controller, Get, Module, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  VISIT_REQUEST_STATUSES,
  visitRequestAcceptSchema,
  visitRequestCreateSchema,
  visitRequestDeclineSchema,
  visitRequestOfferSchema,
  visitRequestReopenSchema,
  visitRequestScheduleSchema,
  type VisitRequestCreate,
} from '@aesthetiq/shared';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { Audit, CurrentUser, RequirePermissions } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { AppointmentsModule } from '../appointments/appointments.module';
import { SchedulingModule } from '../scheduling/scheduling.module';
import { VisitRequestsService } from './visit-requests.service';

const listQuery = z.object({ status: z.enum(VISIT_REQUEST_STATUSES).optional() });
type Slot = z.infer<typeof visitRequestScheduleSchema>;

/** Patient side: request a day + part of day, then accept an offered time if needed. */
@ApiTags('visit-requests')
@ApiBearerAuth()
@Controller('me/visit-requests')
export class MyVisitRequestsController {
  constructor(private readonly requests: VisitRequestsService) {}

  @Get()
  @RequirePermissions('self:read')
  list(@CurrentUser() user: AuthUser) {
    return this.requests.listMine(user);
  }

  @Post()
  @RequirePermissions('self:book')
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @Audit({ action: 'visit_request.create', entityType: 'VisitRequest' })
  create(@Body(new ZodPipe(visitRequestCreateSchema)) body: VisitRequestCreate, @CurrentUser() user: AuthUser) {
    return this.requests.create(user, body);
  }

  @Post(':id/accept')
  @RequirePermissions('self:book')
  @Audit({ action: 'visit_request.accept', entityType: 'VisitRequest', idParam: 'id' })
  accept(@Param('id') id: string, @Body(new ZodPipe(visitRequestAcceptSchema)) body: Slot, @CurrentUser() user: AuthUser) {
    return this.requests.accept(user, id, body);
  }

  @Post(':id/reopen')
  @RequirePermissions('self:book')
  @Audit({ action: 'visit_request.reopen', entityType: 'VisitRequest', idParam: 'id' })
  reopen(@Param('id') id: string, @Body(new ZodPipe(visitRequestReopenSchema)) body: { note?: string }, @CurrentUser() user: AuthUser) {
    return this.requests.reopen(user, id, body.note);
  }

  @Post(':id/cancel')
  @RequirePermissions('self:book')
  @Audit({ action: 'visit_request.cancel', entityType: 'VisitRequest', idParam: 'id' })
  cancel(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.requests.cancel(user, id);
  }
}

/** Clinic side: front desk, admins and doctors (their own diary only). */
@ApiTags('visit-requests')
@ApiBearerAuth()
@Controller('visit-requests')
export class VisitRequestsController {
  constructor(private readonly requests: VisitRequestsService) {}

  @Get()
  @RequirePermissions('appointment:read')
  list(@Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>, @CurrentUser() user: AuthUser) {
    return this.requests.list(user, q.status);
  }

  @Get(':id/options')
  @RequirePermissions('appointment:approve')
  options(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.requests.options(user, id);
  }

  @Post(':id/schedule')
  @RequirePermissions('appointment:approve')
  @Audit({ action: 'visit_request.schedule', entityType: 'VisitRequest', idParam: 'id' })
  schedule(@Param('id') id: string, @Body(new ZodPipe(visitRequestScheduleSchema)) body: Slot, @CurrentUser() user: AuthUser) {
    return this.requests.schedule(user, id, body);
  }

  @Post(':id/offer')
  @RequirePermissions('appointment:approve')
  @Audit({ action: 'visit_request.offer_alternatives', entityType: 'VisitRequest', idParam: 'id' })
  offer(@Param('id') id: string, @Body(new ZodPipe(visitRequestOfferSchema)) body: z.infer<typeof visitRequestOfferSchema>, @CurrentUser() user: AuthUser) {
    return this.requests.offer(user, id, body.options, body.message);
  }

  @Post(':id/decline')
  @RequirePermissions('appointment:approve')
  @Audit({ action: 'visit_request.decline', entityType: 'VisitRequest', idParam: 'id' })
  decline(@Param('id') id: string, @Body(new ZodPipe(visitRequestDeclineSchema)) body: { reason: string }, @CurrentUser() user: AuthUser) {
    return this.requests.decline(user, id, body.reason);
  }
}

@Module({
  imports: [SchedulingModule, AppointmentsModule],
  controllers: [MyVisitRequestsController, VisitRequestsController],
  providers: [VisitRequestsService],
  exports: [VisitRequestsService],
})
export class VisitRequestsModule {}
