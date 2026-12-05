import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  allergySchema,
  clinicalNoteSchema,
  dentalChartEntrySchema,
  dentalHistorySchema,
  diagnosisSchema,
  medicalHistorySchema,
  medicationSchema,
} from '@aesthetiq/shared';
import type { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { escapeLike } from '../../common/access';
import { PrismaService } from '../../prisma/prisma.service';

const toDate = (d?: string) => (d ? new Date(`${d}T00:00:00Z`) : undefined);

@Injectable()
export class RecordsService {
  constructor(private readonly prisma: PrismaService) {}

  upsertMedicalHistory(patientId: string, input: z.infer<typeof medicalHistorySchema>, actor: AuthUser) {
    const data = { ...input, updatedById: actor.id };
    return this.prisma.medicalHistory.upsert({ where: { patientId }, create: { patientId, ...data }, update: data });
  }

  upsertDentalHistory(patientId: string, input: z.infer<typeof dentalHistorySchema>, actor: AuthUser) {
    const data = { ...input, lastVisit: toDate(input.lastVisit), updatedById: actor.id };
    return this.prisma.dentalHistory.upsert({ where: { patientId }, create: { patientId, ...data }, update: data });
  }

  addAllergy(patientId: string, input: z.infer<typeof allergySchema>) {
    return this.prisma.allergy.create({ data: { patientId, ...input } });
  }

  async removeAllergy(patientId: string, allergyId: string) {
    const r = await this.prisma.allergy.deleteMany({ where: { id: allergyId, patientId } });
    if (!r.count) throw new NotFoundException();
    return { ok: true };
  }

  addMedication(patientId: string, input: z.infer<typeof medicationSchema>) {
    return this.prisma.medication.create({ data: { patientId, ...input } });
  }

  async setMedicationActive(patientId: string, medicationId: string, active: boolean) {
    const r = await this.prisma.medication.updateMany({ where: { id: medicationId, patientId }, data: { active } });
    if (!r.count) throw new NotFoundException();
    return { ok: true };
  }

  addNote(patientId: string, input: z.infer<typeof clinicalNoteSchema>, actor: AuthUser) {
    const { sign, ...soap } = input;
    return this.prisma.clinicalNote.create({
      data: { patientId, authorId: actor.id, ...soap, signedAt: sign ? new Date() : null },
    });
  }

  /** Signed notes are immutable — clinicians correct them with an addendum. */
  async updateNote(noteId: string, input: z.infer<typeof clinicalNoteSchema>, actor: AuthUser) {
    const note = await this.prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } });
    if (note.authorId !== actor.id && actor.role !== 'SUPER_ADMIN') throw new ForbiddenException('Only the author can edit this note');
    if (note.signedAt) {
      throw new ConflictException('Signed notes cannot be edited. Add an addendum instead.');
    }
    const { sign, ...soap } = input;
    return this.prisma.clinicalNote.update({ where: { id: noteId }, data: { ...soap, signedAt: sign ? new Date() : null } });
  }

  async addAddendum(noteId: string, input: z.infer<typeof clinicalNoteSchema>, actor: AuthUser) {
    const note = await this.prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } });
    const { sign, ...soap } = input;
    return this.prisma.clinicalNote.create({
      data: { patientId: note.patientId, appointmentId: note.appointmentId, authorId: actor.id, addendumToId: note.id, ...soap, signedAt: sign ? new Date() : null },
    });
  }

  addDiagnosis(patientId: string, input: z.infer<typeof diagnosisSchema>, actor: AuthUser) {
    return this.prisma.diagnosis.create({ data: { patientId, diagnosedById: actor.id, ...input } });
  }

  addChartEntry(patientId: string, input: z.infer<typeof dentalChartEntrySchema>, actor: AuthUser) {
    return this.prisma.dentalChartEntry.create({ data: { patientId, recordedById: actor.id, ...input } });
  }

  /** Current odontogram: latest entry per tooth. */
  async currentChart(patientId: string) {
    const entries = await this.prisma.dentalChartEntry.findMany({
      where: { patientId },
      orderBy: { createdAt: 'desc' },
    });
    const latest = new Map<number, (typeof entries)[number]>();
    for (const e of entries) if (!latest.has(e.tooth)) latest.set(e.tooth, e);
    return { teeth: [...latest.values()].sort((a, b) => a.tooth - b.tooth), history: entries.slice(0, 200) };
  }

  /**
   * "Everything searchable": one query box across patients, SOAP notes,
   * diagnoses, prescriptions and files — ranked and grouped.
   */
  async globalSearch(q: string, limit = 10) {
    const like = `%${escapeLike(q)}%`;
    const [notes, diagnoses, prescriptions, files] = await Promise.all([
      this.prisma.$queryRaw<{ id: string; patientId: string; snippet: string; createdAt: Date }[]>`
        SELECT id, "patientId", ts_headline('english', coalesce(subjective,'') || ' ' || coalesce(assessment,'') || ' ' || coalesce(plan,''),
               websearch_to_tsquery('english', ${q}), 'MaxWords=18,MinWords=6') AS snippet, "createdAt"
        FROM clinical_notes
        WHERE "searchVector" @@ websearch_to_tsquery('english', ${q})
        ORDER BY ts_rank("searchVector", websearch_to_tsquery('english', ${q})) DESC
        LIMIT ${limit}`,
      this.prisma.diagnosis.findMany({
        where: { OR: [{ description: { contains: q, mode: 'insensitive' } }, { code: { startsWith: q.toUpperCase() } }] },
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: { id: true, patientId: true, code: true, description: true, teeth: true, createdAt: true },
      }),
      this.prisma.prescriptionItem.findMany({
        where: { drug: { contains: q, mode: 'insensitive' } },
        take: limit,
        select: { id: true, drug: true, dosage: true, prescription: { select: { patientId: true, issuedAt: true } } },
      }),
      this.prisma.$queryRaw<{ id: string; patientId: string; fileName: string; kind: string }[]>`
        SELECT id, "patientId", "fileName", kind::text AS kind FROM medical_files
        WHERE "deletedAt" IS NULL AND ("fileName" ILIKE ${like} OR description ILIKE ${like})
        ORDER BY "createdAt" DESC LIMIT ${limit}`,
    ]);
    return { notes, diagnoses, prescriptions, files };
  }
}
