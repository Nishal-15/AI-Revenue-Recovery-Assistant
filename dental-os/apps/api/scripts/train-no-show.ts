/**
 * One-off manual retrain of the no-show model (the worker also does this weekly).
 *   npm run train:no-show -w @aesthetiq/api
 * Prints held-out accuracy/AUC so a human can judge whether to keep the fit.
 */
import {
  dayOfWeekISO,
  DEFAULT_NO_SHOW_MODEL,
  localDateISO,
  localMinuteOfDay,
  retrainIfBetter,
  type NoShowFeatures,
  type NoShowModel,
} from '@aesthetiq/shared';
import { PrismaClient, type Prisma } from '@prisma/client';

const prisma = new PrismaClient();
const tz = process.env.CLINIC_TIMEZONE ?? 'Asia/Kolkata';

async function main() {
  const rows = await prisma.appointment.findMany({
    where: { status: { in: ['COMPLETED', 'NO_SHOW'] } },
    select: { patientId: true, startsAt: true, createdAt: true, status: true, source: true, reminderConfirmedAt: true },
    orderBy: { startsAt: 'asc' },
  });
  const history = new Map<string, { visits: number; noShows: number }>();
  const samples = rows.map((r) => {
    const h = history.get(r.patientId) ?? { visits: 0, noShows: 0 };
    const features: NoShowFeatures = {
      priorAppointments: h.visits,
      priorNoShows: h.noShows,
      priorLateCancellations: 0,
      leadTimeDays: (r.startsAt.getTime() - r.createdAt.getTime()) / 86_400_000,
      isNewPatient: h.visits - h.noShows === 0,
      hour: Math.floor(localMinuteOfDay(r.startsAt, tz) / 60),
      dayOfWeek: dayOfWeekISO(localDateISO(r.startsAt, tz)),
      confirmedReminder: !!r.reminderConfirmedAt,
      depositPaid: false,
      bookedOnline: ['WEBSITE', 'PATIENT_PORTAL', 'AI_RECEPTIONIST'].includes(r.source),
    };
    history.set(r.patientId, { visits: h.visits + 1, noShows: h.noShows + (r.status === 'NO_SHOW' ? 1 : 0) });
    return { features, noShow: r.status === 'NO_SHOW' };
  });
  if (samples.length < 100) {
    console.log(`Only ${samples.length} resolved appointments — keeping the prior model.`);
    return;
  }
  const stored = await prisma.clinicSetting.findUnique({ where: { key: 'ai.noShowModel' } });
  const current = (stored?.value as unknown as NoShowModel | undefined) ?? DEFAULT_NO_SHOW_MODEL;
  // Time-ordered split: train on the past, evaluate on the most recent 20 %.
  const { model: final, currentAuc, candidateAuc } = retrainIfBetter(samples, current);
  console.log(`Held-out AUC — current (${current.version}): ${currentAuc.toFixed(3)}  candidate: ${candidateAuc.toFixed(3)}`);
  if (final) {
    await prisma.clinicSetting.upsert({
      where: { key: 'ai.noShowModel' },
      create: { key: 'ai.noShowModel', value: final as unknown as Prisma.InputJsonValue },
      update: { value: final as unknown as Prisma.InputJsonValue },
    });
    console.log(`Saved model ${final.version}`);
  } else {
    console.log('Fitted model did not beat the prior; not saved.');
  }
}

main().finally(() => prisma.$disconnect());
