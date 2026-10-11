import { Body, Controller, Get, Global, Injectable, Module, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { Audit, CurrentUser, Public, RequirePermissions } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { PrismaService } from '../../prisma/prisma.service';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM');

export const clinicConfigSchema = z.object({
  reminders: z.object({
    /** Reminders go this many hours before the CONFIRMED start time. */
    hoursBefore: z.number().int().min(1).max(72),
    /**
     * Late-confirmation policy: if an appointment is confirmed after its reminder time has
     * passed, a reminder is still sent right away when at least this many hours remain;
     * otherwise no (stale) reminder is sent — the confirmation itself already went out.
     */
    lateMinLeadHours: z.number().min(0).max(24),
    patient: z.boolean(),
    doctor: z.boolean(),
  }),
  doctorDailySchedule: z.object({
    enabled: z.boolean(),
    /** doctor_daily_schedule_notification_time — clinic-local time the summary is sent. */
    time: hhmm,
    /** Send "No appointments scheduled today" when the day is empty. */
    sendWhenEmpty: z.boolean(),
  }),
  booking: z.object({
    /**
     * Same-day visit requests are accepted until this clinic-local time (HH:MM). null = no extra
     * cutoff: same-day requests are allowed while free time remains (online lead time applies).
     */
    sameDayCutoff: hhmm.nullable(),
  }),
});
export type ClinicConfig = z.infer<typeof clinicConfigSchema>;

/**
 * Defaults (documented in docs/10-notifications-and-reminders.md):
 *  - reminders 16 h before, to patient and doctor; late confirmations still get one if ≥ 3 h remain;
 *  - doctor's daily summary at 07:30 clinic time (90 min before the default 09:00 opening);
 *  - no same-day cutoff beyond the existing online lead time.
 */
export const CLINIC_CONFIG_DEFAULTS: ClinicConfig = {
  reminders: { hoursBefore: 16, lateMinLeadHours: 3, patient: true, doctor: true },
  doctorDailySchedule: { enabled: true, time: '07:30', sendWhenEmpty: false },
  booking: { sameDayCutoff: null },
};

const KEY = 'clinic.config';

@Injectable()
export class SettingsService {
  private cache?: { value: ClinicConfig; at: number };
  constructor(private readonly prisma: PrismaService) {}

  async get(): Promise<ClinicConfig> {
    if (this.cache && Date.now() - this.cache.at < 30_000) return this.cache.value;
    const row = await this.prisma.clinicSetting.findUnique({ where: { key: KEY } });
    const stored = (row?.value ?? {}) as Partial<ClinicConfig>;
    const merged: ClinicConfig = {
      reminders: { ...CLINIC_CONFIG_DEFAULTS.reminders, ...(stored.reminders ?? {}) },
      doctorDailySchedule: { ...CLINIC_CONFIG_DEFAULTS.doctorDailySchedule, ...(stored.doctorDailySchedule ?? {}) },
      booking: { ...CLINIC_CONFIG_DEFAULTS.booking, ...(stored.booking ?? {}) },
    };
    this.cache = { value: merged, at: Date.now() };
    return merged;
  }

  async set(value: ClinicConfig, actorId: string) {
    await this.prisma.clinicSetting.upsert({
      where: { key: KEY },
      create: { key: KEY, value: value as unknown as Prisma.InputJsonValue, updatedBy: actorId },
      update: { value: value as unknown as Prisma.InputJsonValue, updatedBy: actorId },
    });
    this.cache = undefined;
    return this.get();
  }
}

@ApiTags('settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  /** Clinic configuration — Super Admin only. */
  @Get()
  @ApiBearerAuth()
  @RequirePermissions('settings:manage')
  get() {
    return this.settings.get();
  }

  @Put()
  @ApiBearerAuth()
  @RequirePermissions('settings:manage')
  @Audit({ action: 'settings.update', entityType: 'ClinicSetting' })
  set(@Body(new ZodPipe(clinicConfigSchema)) body: ClinicConfig, @CurrentUser() user: AuthUser) {
    return this.settings.set(body, user.id);
  }

  /** Booking rules the patient form needs (no secrets). */
  @Get('booking')
  @Public()
  async booking() {
    return (await this.settings.get()).booking;
  }
}

@Global()
@Module({ controllers: [SettingsController], providers: [SettingsService], exports: [SettingsService] })
export class SettingsModule {}
