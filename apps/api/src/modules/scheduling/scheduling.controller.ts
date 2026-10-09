import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  availabilityQuerySchema,
  holidaySchema,
  slotHoldSchema,
  timeBlockSchema,
  workingHoursSchema,
  type AvailabilityQuery,
} from '@aesthetiq/shared';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { Audit, CurrentUser, Public, RequirePermissions } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { PrismaService } from '../../prisma/prisma.service';
import { AvailabilityService } from './availability.service';

const dateQuery = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
const rangeQuery = z.object({
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  doctorId: z.string().optional(),
});
const openingHoursSchema = z.object({
  windows: z
    .array(z.object({ dayOfWeek: z.number().int().min(0).max(6), startMinute: z.number().int().min(0).max(1440), endMinute: z.number().int().min(0).max(1440) }))
    .max(21),
});

@ApiTags('scheduling')
@Controller('scheduling')
export class SchedulingController {
  constructor(
    private readonly availability: AvailabilityService,
    private readonly prisma: PrismaService,
  ) {}

  // ───────────── Public: smart appointment engine ─────────────

  @Get('availability')
  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  getAvailability(@Query(new ZodPipe(availabilityQuerySchema)) q: AvailabilityQuery) {
    return this.availability.availability(q);
  }

  /** Soft-reserve a slot for 5 minutes while the patient completes their details. */
  @Post('holds')
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  hold(@Body(new ZodPipe(slotHoldSchema)) body: z.infer<typeof slotHoldSchema>) {
    return this.availability.hold(body.serviceId, body.doctorId, new Date(body.start));
  }

  // ───────────── Staff: AI insights & schedule management ─────────────

  @Get('insights')
  @ApiBearerAuth()
  @RequirePermissions('appointment:read')
  insights(@Query(new ZodPipe(dateQuery)) q: z.infer<typeof dateQuery>) {
    return this.availability.insights(q.date);
  }

  @Get('opening-hours')
  @Public()
  openingHours() {
    return this.prisma.openingHour.findMany({ orderBy: [{ dayOfWeek: 'asc' }, { startMinute: 'asc' }] });
  }

  @Put('opening-hours')
  @ApiBearerAuth()
  @RequirePermissions('schedule:manage')
  @Audit({ action: 'schedule.opening_hours.update', entityType: 'OpeningHour' })
  async setOpeningHours(@Body(new ZodPipe(openingHoursSchema)) body: z.infer<typeof openingHoursSchema>) {
    await this.prisma.$transaction([this.prisma.openingHour.deleteMany(), this.prisma.openingHour.createMany({ data: body.windows })]);
    return this.openingHours();
  }

  @Get('doctors/:doctorId/windows')
  @ApiBearerAuth()
  @RequirePermissions('appointment:read')
  windows(@Param('doctorId') doctorId: string) {
    return this.prisma.scheduleWindow.findMany({ where: { doctorId }, orderBy: [{ dayOfWeek: 'asc' }, { startMinute: 'asc' }] });
  }

  /** Replace a doctor's weekly working hours and breaks (e.g. lunch 13:00–14:00). */
  @Put('doctors/:doctorId/windows')
  @ApiBearerAuth()
  @RequirePermissions('schedule:manage')
  @Audit({ action: 'schedule.windows.update', entityType: 'Doctor', idParam: 'doctorId' })
  async setWindows(@Param('doctorId') doctorId: string, @Body(new ZodPipe(workingHoursSchema.omit({ doctorId: true }))) body: Omit<z.infer<typeof workingHoursSchema>, 'doctorId'>) {
    await this.prisma.$transaction([
      this.prisma.scheduleWindow.deleteMany({ where: { doctorId } }),
      this.prisma.scheduleWindow.createMany({ data: body.windows.map((w) => ({ ...w, doctorId })) }),
    ]);
    return this.windows(doctorId);
  }

  @Get('blocks')
  @ApiBearerAuth()
  @RequirePermissions('appointment:read')
  blocks(@Query(new ZodPipe(rangeQuery)) q: z.infer<typeof rangeQuery>) {
    return this.prisma.timeBlock.findMany({
      where: {
        doctorId: q.doctorId,
        endsAt: q.from ? { gt: new Date(q.from) } : { gt: new Date() },
        startsAt: q.to ? { lt: new Date(q.to) } : undefined,
      },
      orderBy: { startsAt: 'asc' },
      take: 500,
    });
  }

  /** Emergency blocks keep a chair free for walk-in emergencies; leave/meetings remove a doctor's time. */
  @Post('blocks')
  @ApiBearerAuth()
  @RequirePermissions('schedule:manage')
  @Audit({ action: 'schedule.block.create', entityType: 'TimeBlock' })
  createBlock(@Body(new ZodPipe(timeBlockSchema)) body: z.infer<typeof timeBlockSchema>, @CurrentUser() user: AuthUser) {
    return this.prisma.timeBlock.create({
      data: { ...body, startsAt: new Date(body.startsAt), endsAt: new Date(body.endsAt), createdById: user.id },
    });
  }

  @Delete('blocks/:id')
  @ApiBearerAuth()
  @RequirePermissions('schedule:manage')
  @Audit({ action: 'schedule.block.delete', entityType: 'TimeBlock', idParam: 'id' })
  deleteBlock(@Param('id') id: string) {
    return this.prisma.timeBlock.delete({ where: { id } });
  }

  @Get('holidays')
  @Public()
  holidays() {
    return this.prisma.holiday.findMany({
      where: { date: { gte: new Date(Date.now() - 86_400_000) }, doctorId: null },
      orderBy: { date: 'asc' },
      select: { date: true, name: true },
    });
  }

  @Post('holidays')
  @ApiBearerAuth()
  @RequirePermissions('schedule:manage')
  @Audit({ action: 'schedule.holiday.create', entityType: 'Holiday' })
  createHoliday(@Body(new ZodPipe(holidaySchema)) body: z.infer<typeof holidaySchema>) {
    return this.prisma.holiday.create({ data: { ...body, date: new Date(`${body.date}T00:00:00Z`) } });
  }

  @Delete('holidays/:id')
  @ApiBearerAuth()
  @RequirePermissions('schedule:manage')
  @Audit({ action: 'schedule.holiday.delete', entityType: 'Holiday', idParam: 'id' })
  deleteHoliday(@Param('id') id: string) {
    return this.prisma.holiday.delete({ where: { id } });
  }
}
