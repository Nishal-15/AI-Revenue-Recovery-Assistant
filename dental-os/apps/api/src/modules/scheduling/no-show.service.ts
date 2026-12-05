import { Injectable } from '@nestjs/common';
import {
  DEFAULT_NO_SHOW_MODEL,
  dayOfWeekISO,
  localDateISO,
  localMinuteOfDay,
  predictNoShow,
  type NoShowModel,
  type NoShowPrediction,
} from '@aesthetiq/shared';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';

export const NO_SHOW_MODEL_SETTING = 'ai.noShowModel';

/** Computes booking-time features from the patient's history and scores them. */
@Injectable()
export class NoShowService {
  private cache?: { model: NoShowModel; at: number };

  constructor(private readonly prisma: PrismaService) {}

  async model(): Promise<NoShowModel> {
    if (this.cache && Date.now() - this.cache.at < 10 * 60_000) return this.cache.model;
    const row = await this.prisma.clinicSetting.findUnique({ where: { key: NO_SHOW_MODEL_SETTING } });
    const model = (row?.value as unknown as NoShowModel | undefined) ?? DEFAULT_NO_SHOW_MODEL;
    this.cache = { model, at: Date.now() };
    return model;
  }

  async predict(input: {
    patientId: string;
    startsAt: Date;
    bookedOnline: boolean;
    confirmedReminder?: boolean;
    depositPaid?: boolean;
    excludeAppointmentId?: string;
  }): Promise<NoShowPrediction> {
    const tz = env().CLINIC_TIMEZONE;
    const past = await this.prisma.appointment.groupBy({
      by: ['status'],
      where: {
        patientId: input.patientId,
        startsAt: { lt: new Date() },
        id: input.excludeAppointmentId ? { not: input.excludeAppointmentId } : undefined,
      },
      _count: true,
    });
    const count = (s: string) => past.find((p) => p.status === s)?._count ?? 0;
    const lateCancels = await this.prisma.appointmentEvent.count({
      where: {
        appointment: { patientId: input.patientId },
        toStatus: 'CANCELLED',
        metadata: { path: ['lateCancellation'], equals: true },
      },
    });
    const completed = count('COMPLETED');
    const noShows = count('NO_SHOW');
    return predictNoShow(
      {
        priorAppointments: completed + noShows + count('CANCELLED'),
        priorNoShows: noShows,
        priorLateCancellations: lateCancels,
        leadTimeDays: Math.max(0, (input.startsAt.getTime() - Date.now()) / 86_400_000),
        isNewPatient: completed === 0,
        hour: Math.floor(localMinuteOfDay(input.startsAt, tz) / 60),
        dayOfWeek: dayOfWeekISO(localDateISO(input.startsAt, tz)),
        confirmedReminder: input.confirmedReminder ?? false,
        depositPaid: input.depositPaid ?? false,
        bookedOnline: input.bookedOnline,
      },
      await this.model(),
    );
  }
}
