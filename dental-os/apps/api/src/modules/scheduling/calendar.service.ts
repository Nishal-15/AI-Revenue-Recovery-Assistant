import { Inject, Injectable } from '@nestjs/common';
import {
  ACTIVE_APPOINTMENT_STATUSES,
  addDaysISO,
  localToUtc,
  type AbsoluteRange,
  type ClinicCalendar,
  type DoctorCalendar,
  type WeeklyWindow,
} from '@aesthetiq/shared';
import type Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { REDIS } from '../../redis/redis.module';

const HOLD_TTL_MS = 5 * 60_000;

/** Default Mon–Sat 09:00–20:00 if the clinic hasn't configured opening hours yet. */
const DEFAULT_OPENING: WeeklyWindow[] = [1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, startMinute: 540, endMinute: 1200 }));

const toWeekly = (w: { dayOfWeek: number; startMinute: number; endMinute: number; label: string | null }): WeeklyWindow => ({
  dayOfWeek: w.dayOfWeek,
  startMinute: w.startMinute,
  endMinute: w.endMinute,
  label: w.label ?? undefined,
});

interface HoldRecord {
  token: string;
  start: number;
  end: number;
}

/**
 * Builds the inputs for the pure slot engine from the database + Redis:
 * opening hours, holidays/leave, emergency & one-off blocks, active
 * appointments and short-lived "slot holds" taken while a patient is checking out.
 */
@Injectable()
export class CalendarService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async load(
    doctorIds: string[],
    fromDate: string,
    days: number,
    opts: { excludeAppointmentId?: string; ignoreHoldToken?: string } = {},
  ): Promise<{ clinic: ClinicCalendar; doctors: DoctorCalendar[] }> {
    const tz = env().CLINIC_TIMEZONE;
    const windowStart = localToUtc(fromDate, 0, tz);
    const windowEnd = localToUtc(addDaysISO(fromDate, days), 0, tz);
    const fromDay = new Date(`${fromDate}T00:00:00Z`);
    const toDay = new Date(`${addDaysISO(fromDate, days)}T00:00:00Z`);

    const [opening, holidays, blocks, appointments, windows] = await Promise.all([
      this.prisma.openingHour.findMany(),
      this.prisma.holiday.findMany({
        where: { date: { gte: fromDay, lt: toDay }, OR: [{ doctorId: null }, { doctorId: { in: doctorIds } }] },
      }),
      this.prisma.timeBlock.findMany({
        where: {
          startsAt: { lt: windowEnd },
          endsAt: { gt: windowStart },
          OR: [{ doctorId: null }, { doctorId: { in: doctorIds } }],
        },
      }),
      this.prisma.appointment.findMany({
        where: {
          doctorId: { in: doctorIds },
          status: { in: [...ACTIVE_APPOINTMENT_STATUSES] },
          startsAt: { lt: windowEnd },
          endsAt: { gt: new Date(windowStart.getTime() - 3 * 3_600_000) },
          ...(opts.excludeAppointmentId ? { id: { not: opts.excludeAppointmentId } } : {}),
        },
        select: { doctorId: true, startsAt: true, endsAt: true, bufferMinutes: true },
      }),
      this.prisma.scheduleWindow.findMany({ where: { doctorId: { in: doctorIds } } }),
    ]);

    const iso = (d: Date) => d.toISOString().slice(0, 10);
    const clinic: ClinicCalendar = {
      timeZone: tz,
      openingHours: opening.length ? opening.map(({ dayOfWeek, startMinute, endMinute }) => ({ dayOfWeek, startMinute, endMinute })) : DEFAULT_OPENING,
      holidays: holidays.filter((h) => !h.doctorId).map((h) => iso(h.date)),
      blocks: blocks.filter((b) => !b.doctorId).map((b) => ({ start: b.startsAt, end: b.endsAt, label: b.type })),
    };

    const doctors: DoctorCalendar[] = [];
    for (const doctorId of doctorIds) {
      const holds = await this.activeHolds(doctorId, opts.ignoreHoldToken);
      const bookings: AbsoluteRange[] = appointments
        .filter((a) => a.doctorId === doctorId)
        // each booking occupies the chair through its own turnover/sterilisation buffer
        .map((a) => ({ start: a.startsAt, end: new Date(a.endsAt.getTime() + a.bufferMinutes * 60_000) }));
      doctors.push({
        doctorId,
        workingHours: windows.filter((w) => w.doctorId === doctorId && w.kind === 'WORK').map(toWeekly),
        breaks: windows.filter((w) => w.doctorId === doctorId && w.kind === 'BREAK').map(toWeekly),
        leaves: holidays.filter((h) => h.doctorId === doctorId).map((h) => iso(h.date)),
        blocks: blocks.filter((b) => b.doctorId === doctorId).map((b) => ({ start: b.startsAt, end: b.endsAt, label: b.type })),
        bookings: [...bookings, ...holds.map((h) => ({ start: new Date(h.start), end: new Date(h.end), label: 'hold' }))],
      });
    }
    return { clinic, doctors };
  }

  // ───────── slot holds (soft reservation while the patient completes the form) ─────────

  private holdKey(doctorId: string) {
    return `holds:${doctorId}`;
  }

  private async activeHolds(doctorId: string, ignoreToken?: string): Promise<HoldRecord[]> {
    const key = this.holdKey(doctorId);
    const now = Date.now();
    await this.redis.zremrangebyscore(key, '-inf', now);
    const members = await this.redis.zrangebyscore(key, now, '+inf');
    return members
      .map((m) => JSON.parse(m) as HoldRecord)
      .filter((h) => h.token !== ignoreToken);
  }

  async createHold(doctorId: string, start: Date, end: Date): Promise<{ holdToken: string; expiresAt: string }> {
    const token = randomUUID();
    const expires = Date.now() + HOLD_TTL_MS;
    const key = this.holdKey(doctorId);
    await this.redis.zadd(key, expires, JSON.stringify({ token, start: start.getTime(), end: end.getTime() } satisfies HoldRecord));
    await this.redis.pexpire(key, HOLD_TTL_MS * 2);
    return { holdToken: token, expiresAt: new Date(expires).toISOString() };
  }

  async releaseHold(doctorId: string, token?: string) {
    if (!token) return;
    const key = this.holdKey(doctorId);
    const members = await this.redis.zrange(key, 0, -1);
    for (const m of members) if ((JSON.parse(m) as HoldRecord).token === token) await this.redis.zrem(key, m);
  }
}
