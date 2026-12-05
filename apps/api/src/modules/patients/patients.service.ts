import { Injectable, NotFoundException } from '@nestjs/common';
import { normalizePhone, type PatientCreateInput } from '@aesthetiq/shared';
import { Prisma, type Gender } from '@prisma/client';
import { escapeLike } from '../../common/access';
import { PrismaService } from '../../prisma/prisma.service';
import { PatientCodeService } from './patient-code.service';

const toDate = (d?: string) => (d ? new Date(`${d}T00:00:00Z`) : undefined);

export interface PatientSearchHit {
  id: string;
  patientCode: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string | null;
  dateOfBirth: Date | null;
  score: number;
}

const LOOKUP_SELECT = {
  id: true, patientCode: true, firstName: true, lastName: true, phone: true, email: true, dateOfBirth: true, gender: true, city: true, createdAt: true,
} as const;

@Injectable()
export class PatientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: PatientCodeService,
  ) {}

  async create(input: PatientCreateInput, actorId?: string, tx?: Prisma.TransactionClient) {
    const run = async (t: Prisma.TransactionClient) =>
      t.patient.create({
        data: {
          patientCode: await this.codes.next(t),
          firstName: input.firstName,
          lastName: input.lastName,
          email: input.email,
          phone: normalizePhone(input.phone) ?? input.phone,
          phoneE164: normalizePhone(input.phone),
          dateOfBirth: toDate(input.dateOfBirth),
          gender: input.gender,
          addressLine: input.addressLine,
          city: input.city,
          stateCode: input.stateCode,
          postalCode: input.postalCode,
          emergencyContactName: input.emergencyContactName,
          emergencyContactPhone: input.emergencyContactPhone,
          bloodGroup: input.bloodGroup,
          referralSource: input.referralSource ?? (actorId ? 'front-desk' : undefined),
        },
      });
    return tx ? run(tx) : this.prisma.$transaction(run);
  }

  /** Find by phone/email, or create — used by guest bookings and the AI receptionist. */
  async findOrCreate(
    tx: Prisma.TransactionClient,
    input: { firstName: string; lastName: string; email?: string; phone: string; dateOfBirth?: string },
  ) {
    const e164 = normalizePhone(input.phone);
    const existing = await tx.patient.findFirst({
      where: { deletedAt: null, OR: [{ phone: input.phone }, ...(e164 ? [{ phoneE164: e164 }] : []), ...(input.email ? [{ email: input.email }] : [])] },
      orderBy: { createdAt: 'asc' },
    });
    if (existing) return { patient: existing, created: false };
    const patient = await this.create(
      { ...input, gender: 'UNDISCLOSED' },
      undefined,
      tx,
    );
    return { patient, created: true };
  }

  async get(id: string) {
    const p = await this.prisma.patient.findFirst({
      where: { id, deletedAt: null },
      include: {
        medicalHistory: true,
        dentalHistory: true,
        allergies: { orderBy: { createdAt: 'desc' } },
        medications: { orderBy: [{ active: 'desc' }, { createdAt: 'desc' }] },
        user: { select: { id: true, email: true, lastLoginAt: true } },
      },
    });
    if (!p) throw new NotFoundException('Patient not found');
    const [upcoming, outstanding] = await Promise.all([
      this.prisma.appointment.findFirst({
        where: { patientId: id, startsAt: { gte: new Date() }, status: { in: ['PENDING', 'CONFIRMED'] } },
        orderBy: { startsAt: 'asc' },
        include: { service: { select: { name: true } }, doctor: { select: { displayName: true } } },
      }),
      this.prisma.invoice.aggregate({
        where: { patientId: id, status: { in: ['ISSUED', 'PARTIALLY_PAID'] } },
        _sum: { totalPaise: true, amountPaidPaise: true },
      }),
    ]);
    return {
      ...p,
      upcomingAppointment: upcoming,
      outstandingPaise: (outstanding._sum.totalPaise ?? 0) - (outstanding._sum.amountPaidPaise ?? 0),
    };
  }

  update(id: string, input: Partial<PatientCreateInput>) {
    const phone = input.phone ? { phone: normalizePhone(input.phone) ?? input.phone, phoneE164: normalizePhone(input.phone) } : {};
    return this.prisma.patient.update({
      where: { id },
      data: { ...input, ...phone, dateOfBirth: toDate(input.dateOfBirth) },
    });
  }

  /**
   * Exact phone lookup for Super Admin / Doctor (normalised E.164, indexed). Falls back to the
   * last 10 digits when the country code differs. Bounded results; never merges records —
   * family members may share a number and each keeps their own Patient ID and history.
   */
  async lookupByPhone(raw: string) {
    const e164 = normalizePhone(raw);
    if (!e164) return { query: null, patients: [] };
    let rows = await this.prisma.patient.findMany({ where: { deletedAt: null, phoneE164: e164 }, select: LOOKUP_SELECT, orderBy: { createdAt: 'asc' }, take: 20 });
    if (!rows.length) {
      const last10 = e164.replace(/\D/g, '').slice(-10);
      if (last10.length === 10) rows = await this.prisma.patient.findMany({ where: { deletedAt: null, phoneE164: { endsWith: last10 } }, select: LOOKUP_SELECT, orderBy: { createdAt: 'asc' }, take: 20 });
    }
    const now = new Date();
    const patients = await Promise.all(
      rows.map(async (p) => {
        const [upcoming, lastVisit, visits] = await Promise.all([
          this.prisma.appointment.findFirst({ where: { patientId: p.id, startsAt: { gte: now }, status: { in: ['PENDING', 'CONFIRMED'] } }, orderBy: { startsAt: 'asc' }, select: { id: true, startsAt: true, status: true, service: { select: { name: true } }, doctor: { select: { displayName: true, title: true } } } }),
          this.prisma.appointment.findFirst({ where: { patientId: p.id, startsAt: { lt: now }, status: { in: ['COMPLETED', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'] } }, orderBy: { startsAt: 'desc' }, select: { startsAt: true, service: { select: { name: true } } } }),
          this.prisma.appointment.count({ where: { patientId: p.id } }),
        ]);
        return { ...p, upcoming, lastVisit, visits };
      }),
    );
    return { query: e164, patients };
  }

  async list(q: { page: number; pageSize: number; gender?: Gender; city?: string; registeredFrom?: string; registeredTo?: string; hasUpcoming?: boolean }, scope: Prisma.PatientWhereInput = {}) {
    const where: Prisma.PatientWhereInput = {
      ...scope,
      deletedAt: null,
      gender: q.gender,
      city: q.city ? { equals: q.city, mode: 'insensitive' } : undefined,
      createdAt: {
        gte: q.registeredFrom ? new Date(`${q.registeredFrom}T00:00:00Z`) : undefined,
        lt: q.registeredTo ? new Date(new Date(`${q.registeredTo}T00:00:00Z`).getTime() + 86_400_000) : undefined,
      },
      appointments: q.hasUpcoming ? { some: { startsAt: { gte: new Date() }, status: { in: ['PENDING', 'CONFIRMED'] } } } : undefined,
    };
    const [items, total] = await Promise.all([
      this.prisma.patient.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        select: { id: true, patientCode: true, firstName: true, lastName: true, phone: true, email: true, createdAt: true, dateOfBirth: true, gender: true, city: true },
      }),
      this.prisma.patient.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  /**
   * Fuzzy patient lookup: exact code prefix, phone digits, full-text on the
   * generated tsvector and trigram similarity on the name (typo tolerant).
   */
  search(q: string, limit: number): Promise<PatientSearchHit[]> {
    const like = `${escapeLike(q.toUpperCase())}%`;
    const digits = q.replace(/\D/g, '');
    const phoneLike = digits.length >= 4 ? `%${escapeLike(digits)}%` : '__never__';
    return this.prisma.$queryRaw<PatientSearchHit[]>`
      SELECT id, "patientCode", "firstName", "lastName", phone, email::text AS email, "dateOfBirth",
        GREATEST(
          similarity("firstName" || ' ' || "lastName", ${q}),
          ts_rank("searchVector", plainto_tsquery('simple', ${q})),
          CASE WHEN "patientCode" LIKE ${like} THEN 1 ELSE 0 END
        )::float AS score
      FROM patients
      WHERE "deletedAt" IS NULL AND (
        "patientCode" LIKE ${like}
        OR phone LIKE ${phoneLike}
        OR "searchVector" @@ plainto_tsquery('simple', ${q})
        OR ("firstName" || ' ' || "lastName") % ${q}
      )
      ORDER BY score DESC, "createdAt" DESC
      LIMIT ${limit}`;
  }

  /**
   * Chronological clinical timeline for the EHR view.
   * `includeFiles` = false for roles without file:read (e.g. nurses), who must not see patient files.
   */
  async timeline(patientId: string, includeFiles = true) {
    const [appointments, notes, diagnoses, plans, prescriptions, files] = await Promise.all([
      this.prisma.appointment.findMany({
        where: { patientId },
        orderBy: { startsAt: 'desc' },
        take: 100,
        include: { service: { select: { name: true } }, doctor: { select: { displayName: true } } },
      }),
      this.prisma.clinicalNote.findMany({
        where: { patientId },
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: { author: { select: { firstName: true, lastName: true } } },
      }),
      this.prisma.diagnosis.findMany({ where: { patientId }, orderBy: { createdAt: 'desc' } }),
      this.prisma.treatmentPlan.findMany({ where: { patientId }, orderBy: { createdAt: 'desc' }, include: { items: { include: { service: { select: { name: true } } } } } }),
      this.prisma.prescription.findMany({ where: { patientId }, orderBy: { issuedAt: 'desc' }, include: { items: true, doctor: { select: { displayName: true } } } }),
      includeFiles ? this.prisma.medicalFile.findMany({
        where: { patientId, deletedAt: null },
        orderBy: { createdAt: 'desc' },
        select: { id: true, kind: true, fileName: true, mimeType: true, sizeBytes: true, scanStatus: true, description: true, teeth: true, createdAt: true },
      }) : Promise.resolve([]),
    ]);
    return { appointments, notes, diagnoses, plans, prescriptions, files };
  }

  /** Complete machine-readable export (DPDP Act right to access / portability). */
  async exportRecords(patientId: string) {
    const [profile, timeline, invoices, consents] = await Promise.all([
      this.get(patientId),
      this.timeline(patientId),
      this.prisma.invoice.findMany({ where: { patientId }, include: { items: true, payments: true } }),
      this.prisma.consentRecord.findMany({ where: { patientId }, include: { template: { select: { code: true, version: true, title: true } } } }),
    ]);
    return { exportedAt: new Date().toISOString(), format: 'aesthetiq-ehr-export/v1', profile, ...timeline, invoices, consents };
  }
}
