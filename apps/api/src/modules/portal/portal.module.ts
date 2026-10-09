import { Body, Controller, ForbiddenException, Get, Module, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { consentSignSchema } from '@aesthetiq/shared';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { AuthUser, RequestMeta } from '../../common/auth-user';
import { Audit, CurrentUser, Public, ReqMeta, RequirePermissions } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { PrismaService } from '../../prisma/prisma.service';
import { AppointmentsModule } from '../appointments/appointments.module';
import { AppointmentsService } from '../appointments/appointments.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PatientsModule } from '../patients/patients.module';
import { PatientsService } from '../patients/patients.service';

const profileUpdate = z.object({
  phone: z.string().regex(/^\+?[1-9]\d{7,14}$/).optional(),
  addressLine: z.string().max(200).optional(),
  city: z.string().max(80).optional(),
  stateCode: z.string().length(2).optional(),
  postalCode: z.string().max(10).optional(),
  emergencyContactName: z.string().max(120).optional(),
  emergencyContactPhone: z.string().max(20).optional(),
  whatsappOptIn: z.boolean().optional(),
  smsOptIn: z.boolean().optional(),
  emailOptIn: z.boolean().optional(),
  marketingOptIn: z.boolean().optional(),
});

function patientId(user: AuthUser): string {
  if (user.role !== 'PATIENT' || !user.patientId) throw new ForbiddenException('Patient portal only');
  return user.patientId;
}

/** Patient self-service ("/me/…"). Every query is scoped to the caller's own patient id. */
@ApiTags('patient-portal')
@ApiBearerAuth()
@Controller('me')
export class PortalController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly patients: PatientsService,
    private readonly appointments: AppointmentsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  @Get('dashboard')
  @RequirePermissions('self:read')
  async dashboard(@CurrentUser() user: AuthUser) {
    const id = patientId(user);
    const now = new Date();
    const [patient, upcoming, plans, invoices, prescriptions, files, pendingConsents] = await Promise.all([
      this.prisma.patient.findUniqueOrThrow({ where: { id }, select: { patientCode: true, firstName: true, lastName: true, createdAt: true } }),
      this.prisma.appointment.findMany({
        where: { patientId: id, startsAt: { gte: now }, status: { in: ['PENDING', 'CONFIRMED'] } },
        orderBy: { startsAt: 'asc' },
        take: 5,
        include: { service: { select: { name: true, durationMinutes: true } }, doctor: { select: { displayName: true, title: true } } },
      }),
      this.prisma.treatmentPlan.findMany({ where: { patientId: id, status: { in: ['PROPOSED', 'ACCEPTED', 'IN_PROGRESS'] } }, include: { items: true } }),
      this.prisma.invoice.findMany({ where: { patientId: id, status: { in: ['ISSUED', 'PARTIALLY_PAID'] } }, select: { id: true, number: true, totalPaise: true, amountPaidPaise: true, dueDate: true } }),
      this.prisma.prescription.count({ where: { patientId: id } }),
      this.prisma.medicalFile.count({ where: { patientId: id, deletedAt: null, visibleToPatient: true, scanStatus: 'CLEAN' } }),
      this.pendingConsents(id),
    ]);
    return {
      patient,
      upcoming,
      activePlans: plans.map((p) => ({
        id: p.id,
        title: p.title,
        status: p.status,
        estimateTotalPaise: p.estimateTotalPaise,
        progress: p.items.length ? Math.round((p.items.filter((i) => i.status === 'DONE').length / p.items.length) * 100) : 0,
      })),
      outstandingPaise: invoices.reduce((s, i) => s + i.totalPaise - i.amountPaidPaise, 0),
      openInvoices: invoices,
      counts: { prescriptions, files },
      pendingConsents,
    };
  }

  @Get('profile')
  @RequirePermissions('self:read')
  @Audit({ action: 'portal.profile.read', entityType: 'Patient' })
  profile(@CurrentUser() user: AuthUser) {
    return this.patients.get(patientId(user));
  }

  @Patch('profile')
  @RequirePermissions('self:read')
  @Audit({ action: 'portal.profile.update', entityType: 'Patient' })
  updateProfile(@CurrentUser() user: AuthUser, @Body(new ZodPipe(profileUpdate)) body: z.infer<typeof profileUpdate>) {
    return this.prisma.patient.update({ where: { id: patientId(user) }, data: body });
  }

  @Get('appointments')
  @RequirePermissions('self:read')
  myAppointments(@CurrentUser() user: AuthUser) {
    return this.appointments.forPatient(patientId(user));
  }

  /** Download all my records (DPDP Act 2023 — right to access). */
  @Get('export')
  @RequirePermissions('self:read')
  @Audit({ action: 'portal.records.export', entityType: 'Patient' })
  export(@CurrentUser() user: AuthUser) {
    return this.patients.exportRecords(patientId(user));
  }

  private async pendingConsents(id: string) {
    const [templates, signed] = await Promise.all([
      this.prisma.consentTemplate.findMany({ where: { isActive: true }, orderBy: [{ code: 'asc' }, { version: 'desc' }] }),
      this.prisma.consentRecord.findMany({ where: { patientId: id, withdrawnAt: null }, select: { templateId: true } }),
    ]);
    const latest = new Map<string, (typeof templates)[number]>();
    for (const t of templates) if (!latest.has(t.code)) latest.set(t.code, t);
    const signedIds = new Set(signed.map((s) => s.templateId));
    return [...latest.values()].filter((t) => !signedIds.has(t.id)).map((t) => ({ id: t.id, code: t.code, title: t.title, required: t.required }));
  }

  @Get('consents')
  @RequirePermissions('self:consent')
  async consents(@CurrentUser() user: AuthUser) {
    const id = patientId(user);
    const [signed, pending] = await Promise.all([
      this.prisma.consentRecord.findMany({ where: { patientId: id }, include: { template: { select: { code: true, title: true, version: true } } }, orderBy: { signedAt: 'desc' } }),
      this.pendingConsents(id),
    ]);
    return { signed, pending };
  }

  @Post('consents')
  @RequirePermissions('self:consent')
  @Audit({ action: 'consent.sign', entityType: 'ConsentRecord' })
  async sign(@CurrentUser() user: AuthUser, @Body(new ZodPipe(consentSignSchema)) body: z.infer<typeof consentSignSchema>, @ReqMeta() meta: RequestMeta) {
    const tpl = await this.prisma.consentTemplate.findFirstOrThrow({ where: { id: body.templateId, isActive: true } });
    return this.prisma.consentRecord.create({
      data: {
        patientId: patientId(user),
        templateId: tpl.id,
        signatureName: body.signatureName,
        ip: meta.ip,
        userAgent: meta.userAgent,
        bodyHash: createHash('sha256').update(tpl.body).digest('hex'),
      },
    });
  }

  @Post('consents/:id/withdraw')
  @RequirePermissions('self:consent')
  @Audit({ action: 'consent.withdraw', entityType: 'ConsentRecord', idParam: 'id' })
  async withdraw(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const r = await this.prisma.consentRecord.updateMany({ where: { id, patientId: patientId(user), withdrawnAt: null }, data: { withdrawnAt: new Date() } });
    return { ok: r.count > 0 };
  }

  /** Right to erasure request — reviewed by an admin because clinical records have statutory retention. */
  @Post('erasure-request')
  @RequirePermissions('self:read')
  async erasure(@CurrentUser() user: AuthUser, @ReqMeta() meta: RequestMeta) {
    await this.audit.record({ actorId: user.id, actorRole: user.role, action: 'privacy.erasure_requested', patientId: patientId(user), ip: meta.ip });
    await this.notifications.publishAdminEvent({ type: 'privacy.erasure', title: 'Data erasure request', body: 'A patient asked for their data to be erased — review within 30 days.', link: `/admin/patients/${user.patientId}` });
    return { message: 'We’ve received your request and will respond within 30 days. Clinical records we’re legally required to keep will be retained securely until the retention period ends.' };
  }
}

@ApiTags('consent')
@Controller('consents')
export class ConsentTemplatesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('templates')
  @Public()
  templates() {
    return this.prisma.consentTemplate.findMany({ where: { isActive: true }, orderBy: [{ code: 'asc' }, { version: 'desc' }] });
  }

  @Get('patients/:patientId')
  @ApiBearerAuth()
  @RequirePermissions('record:read')
  @Audit({ action: 'consent.read', entityType: 'ConsentRecord', patientParam: 'patientId' })
  forPatient(@Param('patientId') patientId: string) {
    return this.prisma.consentRecord.findMany({ where: { patientId }, include: { template: { select: { code: true, title: true, version: true } } } });
  }
}

@Module({
  imports: [PatientsModule, AppointmentsModule],
  controllers: [PortalController, ConsentTemplatesController],
})
export class PortalModule {}
