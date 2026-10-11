import { Body, Controller, ForbiddenException, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  appointmentListQuerySchema,
  approveAppointmentSchema,
  bookingRequestSchema,
  can,
  cancelAppointmentSchema,
  rejectAppointmentSchema,
  rescheduleAppointmentSchema,
  type BookingRequest,
  type Permission,
} from '@aesthetiq/shared';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { Audit, CurrentUser, Public, RequirePermissions } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { AppointmentsService } from './appointments.service';
import { WaitingRoomService } from './waiting-room.service';

const dayQuery = z.object({ date: z.iso.date().optional(), doctorId: z.string().max(40).optional() });

const staffBookingSchema = bookingRequestSchema.extend({
  patientId: z.string().optional(),
  consentToContact: z.boolean().default(true),
});

@ApiTags('appointments')
@Controller('appointments')
export class AppointmentsController {
  constructor(private readonly appointments: AppointmentsService) {}

  /** Website / portal booking. Guests supply `patient`; signed-in patients don't. */
  @Post()
  @Public()
  @Throttle({ default: { limit: 8, ttl: 600_000 } })
  @Audit({ action: 'appointment.request', entityType: 'Appointment' })
  book(@Body(new ZodPipe(bookingRequestSchema)) body: BookingRequest, @CurrentUser() user?: AuthUser) {
    return this.appointments.book(body, user && user.role === 'PATIENT' ? user : undefined);
  }

  /** Front desk booking — auto-confirmed, may book off-grid and without lead time. */
  @Post('staff')
  @ApiBearerAuth()
  @RequirePermissions('appointment:create')
  @Audit({ action: 'appointment.create', entityType: 'Appointment' })
  staffBook(@Body(new ZodPipe(staffBookingSchema)) body: z.infer<typeof staffBookingSchema>, @CurrentUser() user: AuthUser) {
    // Doctors book into their own diary; front desk and admins into any.
    this.appointments.assertOwnDiary(user, body.doctorId);
    return this.appointments.book({ ...body, consentToContact: true }, user);
  }

  @Get()
  @ApiBearerAuth()
  @RequirePermissions('appointment:read')
  list(@Query(new ZodPipe(appointmentListQuerySchema)) q: z.infer<typeof appointmentListQuerySchema>, @CurrentUser() user: AuthUser) {
    return this.appointments.list(q, user);
  }

  /** A doctor's day (clinic-local): appointments of every status + pending requests. */
  @Get('day')
  @ApiBearerAuth()
  @RequirePermissions('appointment:read')
  @Audit({ action: 'schedule.day.read', entityType: 'Doctor' })
  day(@Query(new ZodPipe(dayQuery)) q: z.infer<typeof dayQuery>, @CurrentUser() user: AuthUser) {
    return this.appointments.daySchedule(user, q);
  }

  @Get(':id')
  @ApiBearerAuth()
  @Audit({ action: 'appointment.read', entityType: 'Appointment', idParam: 'id' })
  get(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.appointments.get(id, user);
  }

  @Post(':id/approve')
  @ApiBearerAuth()
  @RequirePermissions('appointment:approve')
  @Audit({ action: 'appointment.approve', entityType: 'Appointment', idParam: 'id' })
  approve(@Param('id') id: string, @Body(new ZodPipe(approveAppointmentSchema)) body: z.infer<typeof approveAppointmentSchema>, @CurrentUser() user: AuthUser) {
    return this.appointments.approve(id, user, body.note);
  }

  @Post(':id/reject')
  @ApiBearerAuth()
  @RequirePermissions('appointment:approve')
  @Audit({ action: 'appointment.reject', entityType: 'Appointment', idParam: 'id' })
  reject(@Param('id') id: string, @Body(new ZodPipe(rejectAppointmentSchema)) body: z.infer<typeof rejectAppointmentSchema>, @CurrentUser() user: AuthUser) {
    return this.appointments.reject(id, user, body.reason);
  }

  /** Staff (appointment:reschedule) or the patient who owns it (ownership enforced in the service). */
  @Post(':id/reschedule')
  @ApiBearerAuth()
  @Audit({ action: 'appointment.reschedule', entityType: 'Appointment', idParam: 'id' })
  reschedule(@Param('id') id: string, @Body(new ZodPipe(rescheduleAppointmentSchema)) body: z.infer<typeof rescheduleAppointmentSchema>, @CurrentUser() user: AuthUser) {
    if (user.role !== 'PATIENT') this.assertCan(user, 'appointment:reschedule');
    return this.appointments.reschedule(id, body, user);
  }

  @Post(':id/cancel')
  @ApiBearerAuth()
  @Audit({ action: 'appointment.cancel', entityType: 'Appointment', idParam: 'id' })
  cancel(@Param('id') id: string, @Body(new ZodPipe(cancelAppointmentSchema)) body: z.infer<typeof cancelAppointmentSchema>, @CurrentUser() user: AuthUser) {
    if (user.role !== 'PATIENT') this.assertCan(user, 'appointment:cancel');
    return this.appointments.cancel(id, user, body.reason);
  }

  @Post(':id/check-in')
  @ApiBearerAuth()
  @RequirePermissions('appointment:check-in')
  @Audit({ action: 'appointment.check_in', entityType: 'Appointment', idParam: 'id' })
  checkIn(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.appointments.checkIn(id, user);
  }

  @Post(':id/start')
  @ApiBearerAuth()
  @RequirePermissions('waiting-room:manage')
  @Audit({ action: 'appointment.start', entityType: 'Appointment', idParam: 'id' })
  start(@Param('id') id: string, @Body(new ZodPipe(z.object({ chair: z.string().max(20).optional() }))) body: { chair?: string }, @CurrentUser() user: AuthUser) {
    return this.appointments.start(id, user, body.chair);
  }

  @Post(':id/complete')
  @ApiBearerAuth()
  @RequirePermissions('waiting-room:manage')
  @Audit({ action: 'appointment.complete', entityType: 'Appointment', idParam: 'id' })
  complete(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.appointments.complete(id, user);
  }

  @Post(':id/no-show')
  @ApiBearerAuth()
  @RequirePermissions('appointment:check-in')
  @Audit({ action: 'appointment.no_show', entityType: 'Appointment', idParam: 'id' })
  noShow(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.appointments.markNoShow(id, user);
  }

  private assertCan(user: AuthUser, permission: Permission) {
    if (!can(user.role, permission)) throw new ForbiddenException('You do not have permission to perform this action');
  }
}

@ApiTags('waiting-room')
@Controller('waiting-room')
export class WaitingRoomController {
  constructor(private readonly waiting: WaitingRoomService) {}

  @Get()
  @ApiBearerAuth()
  @RequirePermissions('waiting-room:manage')
  board() {
    return this.waiting.board();
  }

  /** Public lobby screen — anonymous token numbers only. */
  @Get('display')
  @Public()
  display() {
    return this.waiting.display();
  }

  @Patch(':id')
  @ApiBearerAuth()
  @RequirePermissions('waiting-room:manage')
  @Audit({ action: 'waiting_room.update', entityType: 'WaitingRoomEntry', idParam: 'id' })
  update(
    @Param('id') id: string,
    @Body(new ZodPipe(z.object({ status: z.enum(['WAITING', 'CALLED', 'IN_CHAIR', 'DONE', 'LEFT']), chair: z.string().max(20).optional() })))
    body: { status: 'WAITING' | 'CALLED' | 'IN_CHAIR' | 'DONE' | 'LEFT'; chair?: string },
  ) {
    return this.waiting.update(id, body.status, body.chair);
  }
}
