import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  can,
  allergySchema,
  clinicalNoteSchema,
  dentalChartEntrySchema,
  dentalHistorySchema,
  diagnosisSchema,
  medicalHistorySchema,
  medicationSchema,
  patientCreateSchema,
  patientSearchSchema,
  patientUpdateSchema,
  type PatientCreateInput,
} from '@aesthetiq/shared';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { Audit, CurrentUser, RequirePermissions } from '../../common/decorators';
import { PatientAccessService } from '../../common/patient-access';
import { ZodPipe } from '../../common/zod.pipe';
import { AuditService } from '../audit/audit.service';
import { PatientsService } from './patients.service';
import { RecordsService } from './records.service';

const lookupQuery = z.object({ phone: z.string().trim().min(4).max(32) });

const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  gender: z.enum(['FEMALE', 'MALE', 'OTHER', 'UNDISCLOSED']).optional(),
  city: z.string().trim().max(80).optional(),
  registeredFrom: z.iso.date().optional(),
  registeredTo: z.iso.date().optional(),
  hasUpcoming: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
});

@ApiTags('patients')
@ApiBearerAuth()
@Controller('patients')
export class PatientsController {
  constructor(
    private readonly patients: PatientsService,
    private readonly records: RecordsService,
    private readonly audit: AuditService,
    private readonly access: PatientAccessService,
  ) {}

  @Get()
  @RequirePermissions('patient:search')
  list(@Query(new ZodPipe(pageQuery)) q: z.infer<typeof pageQuery>, @CurrentUser() user: AuthUser) {
    return this.patients.list(q, this.access.where(user));
  }

  /**
   * Identify a patient with minimum data (name, Patient ID, birth year, last 4 phone digits).
   * Used by nurses to pick the right patient for an upload — no clinical or contact data.
   */
  @Get('identify')
  @RequirePermissions('patient:identify')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Audit({ action: 'patient.identify', entityType: 'Patient' })
  async identify(@Query(new ZodPipe(patientSearchSchema)) q: z.infer<typeof patientSearchSchema>) {
    const hits = await this.patients.search(q.q, Math.min(q.limit, 10));
    return hits.map((h) => ({
      id: h.id,
      patientCode: h.patientCode,
      firstName: h.firstName,
      lastName: h.lastName,
      birthYear: h.dateOfBirth ? new Date(h.dateOfBirth).getUTCFullYear() : null,
      phoneLast4: h.phone ? h.phone.slice(-4) : null,
    }));
  }

  /**
   * Fast phone-number lookup that opens the clinical profile — Super Admin and Doctor only.
   * Searches the clinic's own database (no external services), rate limited, audited
   * (the audit stores a masked number, never the full one).
   */
  @Get('lookup')
  @RequirePermissions('patient:lookup')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async lookup(@Query(new ZodPipe(lookupQuery)) q: z.infer<typeof lookupQuery>, @CurrentUser() user: AuthUser) {
    const found = await this.patients.lookupByPhone(q.phone);
    // Doctors see only patients assigned to them; anyone else stays hidden (not even "exists").
    const result = { ...found, patients: await this.access.filter(user, found.patients) };
    await this.audit.record({
      actorId: user.id,
      actorRole: user.role,
      action: 'patient.lookup.phone',
      entityType: 'Patient',
      metadata: { phone: result.query ? `••••${result.query.slice(-4)}` : 'invalid', results: result.patients.length },
    });
    return result;
  }

  @Get('search')
  @RequirePermissions('patient:search')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Audit({ action: 'patient.search', entityType: 'Patient' })
  async search(@Query(new ZodPipe(patientSearchSchema)) q: z.infer<typeof patientSearchSchema>, @CurrentUser() user: AuthUser) {
    return this.access.filter(user, await this.patients.search(q.q, q.limit));
  }

  @Post()
  @RequirePermissions('patient:create')
  @Audit({ action: 'patient.create', entityType: 'Patient' })
  create(@Body(new ZodPipe(patientCreateSchema)) body: PatientCreateInput, @CurrentUser() user: AuthUser) {
    return this.patients.create(body, user.id);
  }

  @Get(':id')
  @RequirePermissions('patient:read')
  @Audit({ action: 'patient.read', entityType: 'Patient', idParam: 'id', patientParam: 'id' })
  get(@Param('id') id: string) {
    return this.patients.get(id);
  }

  @Patch(':id')
  @RequirePermissions('patient:update')
  @Audit({ action: 'patient.update', entityType: 'Patient', idParam: 'id', patientParam: 'id' })
  update(@Param('id') id: string, @Body(new ZodPipe(patientUpdateSchema)) body: Partial<PatientCreateInput>) {
    return this.patients.update(id, body);
  }

  @Get(':id/timeline')
  @RequirePermissions('record:read')
  @Audit({ action: 'record.read', entityType: 'Patient', idParam: 'id', patientParam: 'id' })
  timeline(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.patients.timeline(id, can(user.role, 'file:read'));
  }

  @Get(':id/export')
  @RequirePermissions('record:read')
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @Audit({ action: 'record.export', entityType: 'Patient', idParam: 'id', patientParam: 'id' })
  export(@Param('id') id: string) {
    return this.patients.exportRecords(id);
  }

  @Put(':id/medical-history')
  @RequirePermissions('record:write')
  @Audit({ action: 'record.medical_history.update', entityType: 'MedicalHistory', patientParam: 'id' })
  medicalHistory(@Param('id') id: string, @Body(new ZodPipe(medicalHistorySchema)) body: z.infer<typeof medicalHistorySchema>, @CurrentUser() user: AuthUser) {
    return this.records.upsertMedicalHistory(id, body, user);
  }

  @Put(':id/dental-history')
  @RequirePermissions('record:write')
  @Audit({ action: 'record.dental_history.update', entityType: 'DentalHistory', patientParam: 'id' })
  dentalHistory(@Param('id') id: string, @Body(new ZodPipe(dentalHistorySchema)) body: z.infer<typeof dentalHistorySchema>, @CurrentUser() user: AuthUser) {
    return this.records.upsertDentalHistory(id, body, user);
  }

  @Post(':id/allergies')
  @RequirePermissions('record:write')
  @Audit({ action: 'record.allergy.add', entityType: 'Allergy', patientParam: 'id' })
  addAllergy(@Param('id') id: string, @Body(new ZodPipe(allergySchema)) body: z.infer<typeof allergySchema>) {
    return this.records.addAllergy(id, body);
  }

  @Delete(':id/allergies/:allergyId')
  @RequirePermissions('record:write')
  @Audit({ action: 'record.allergy.remove', entityType: 'Allergy', idParam: 'allergyId', patientParam: 'id' })
  removeAllergy(@Param('id') id: string, @Param('allergyId') allergyId: string) {
    return this.records.removeAllergy(id, allergyId);
  }

  @Post(':id/medications')
  @RequirePermissions('record:write')
  @Audit({ action: 'record.medication.add', entityType: 'Medication', patientParam: 'id' })
  addMedication(@Param('id') id: string, @Body(new ZodPipe(medicationSchema)) body: z.infer<typeof medicationSchema>) {
    return this.records.addMedication(id, body);
  }

  @Patch(':id/medications/:medicationId')
  @RequirePermissions('record:write')
  @Audit({ action: 'record.medication.update', entityType: 'Medication', idParam: 'medicationId', patientParam: 'id' })
  setMedication(@Param('id') id: string, @Param('medicationId') mid: string, @Body(new ZodPipe(z.object({ active: z.boolean() }))) body: { active: boolean }) {
    return this.records.setMedicationActive(id, mid, body.active);
  }

  @Post(':id/notes')
  @RequirePermissions('clinical-note:write')
  @Audit({ action: 'record.note.create', entityType: 'ClinicalNote', patientParam: 'id' })
  addNote(@Param('id') id: string, @Body(new ZodPipe(clinicalNoteSchema)) body: z.infer<typeof clinicalNoteSchema>, @CurrentUser() user: AuthUser) {
    return this.records.addNote(id, body, user);
  }

  @Patch(':id/notes/:noteId')
  @RequirePermissions('clinical-note:write')
  @Audit({ action: 'record.note.update', entityType: 'ClinicalNote', idParam: 'noteId', patientParam: 'id' })
  updateNote(@Param('noteId') noteId: string, @Body(new ZodPipe(clinicalNoteSchema)) body: z.infer<typeof clinicalNoteSchema>, @CurrentUser() user: AuthUser) {
    return this.records.updateNote(noteId, body, user);
  }

  @Post(':id/notes/:noteId/addendum')
  @RequirePermissions('clinical-note:write')
  @Audit({ action: 'record.note.addendum', entityType: 'ClinicalNote', idParam: 'noteId', patientParam: 'id' })
  addendum(@Param('noteId') noteId: string, @Body(new ZodPipe(clinicalNoteSchema)) body: z.infer<typeof clinicalNoteSchema>, @CurrentUser() user: AuthUser) {
    return this.records.addAddendum(noteId, body, user);
  }

  @Post(':id/diagnoses')
  @RequirePermissions('diagnosis:write')
  @Audit({ action: 'record.diagnosis.create', entityType: 'Diagnosis', patientParam: 'id' })
  addDiagnosis(@Param('id') id: string, @Body(new ZodPipe(diagnosisSchema)) body: z.infer<typeof diagnosisSchema>, @CurrentUser() user: AuthUser) {
    return this.records.addDiagnosis(id, body, user);
  }

  @Get(':id/chart')
  @RequirePermissions('record:read')
  @Audit({ action: 'record.chart.read', entityType: 'DentalChart', patientParam: 'id' })
  chart(@Param('id') id: string) {
    return this.records.currentChart(id);
  }

  @Post(':id/chart')
  @RequirePermissions('record:write')
  @Audit({ action: 'record.chart.update', entityType: 'DentalChart', patientParam: 'id' })
  addChart(@Param('id') id: string, @Body(new ZodPipe(dentalChartEntrySchema)) body: z.infer<typeof dentalChartEntrySchema>, @CurrentUser() user: AuthUser) {
    return this.records.addChartEntry(id, body, user);
  }
}

@ApiTags('search')
@ApiBearerAuth()
@Controller('search')
export class SearchController {
  constructor(
    private readonly patients: PatientsService,
    private readonly records: RecordsService,
    private readonly access: PatientAccessService,
  ) {}

  @Get()
  @RequirePermissions('patient:search', 'record:read')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Audit({ action: 'record.search' })
  async search(@Query(new ZodPipe(patientSearchSchema)) q: z.infer<typeof patientSearchSchema>, @CurrentUser() user: AuthUser) {
    const [found, clinical] = await Promise.all([this.patients.search(q.q, q.limit), this.records.globalSearch(q.q)]);
    const patients = await this.access.filter(user, found);
    if (user.role !== 'DOCTOR') return { patients, ...clinical };
    // Clinical hits (notes, diagnoses, prescriptions, files) only for the doctor's own patients.
    const allowed = new Set((await this.access.filter(user, Object.values(clinical).flat().map((h) => ({ id: (h as { patientId: string }).patientId })))).map((p) => p.id));
    const scoped = Object.fromEntries(Object.entries(clinical).map(([k, hits]) => [k, (hits as { patientId: string }[]).filter((h) => allowed.has(h.patientId))]));
    return { patients, ...scoped };
  }
}
