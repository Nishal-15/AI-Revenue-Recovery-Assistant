import { Injectable } from '@nestjs/common';
import { formatPatientCode, localDateISO } from '@aesthetiq/shared';
import type { Prisma } from '@prisma/client';
import { env } from '../../config/env';

/**
 * Allocates AF-YYYY-NNNNNN codes with a single atomic UPSERT … RETURNING, so
 * concurrent registrations can never receive the same number and the sequence
 * restarts at 000001 every calendar year (clinic timezone).
 */
@Injectable()
export class PatientCodeService {
  async next(tx: Prisma.TransactionClient, now = new Date()): Promise<string> {
    const year = Number(localDateISO(now, env().CLINIC_TIMEZONE).slice(0, 4));
    const rows = await tx.$queryRaw<{ value: number }[]>`
      INSERT INTO patient_sequences ("year", "lastValue") VALUES (${year}, 1)
      ON CONFLICT ("year") DO UPDATE SET "lastValue" = patient_sequences."lastValue" + 1
      RETURNING "lastValue" AS value`;
    return formatPatientCode(year, Number(rows[0].value));
  }
}
