import { Controller, ForbiddenException, Get, Module, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../common/auth-user';
import { Audit, CurrentUser, Public, RequirePermissions } from '../../common/decorators';
import { PrismaService } from '../../prisma/prisma.service';
import { AppointmentsModule } from '../appointments/appointments.module';
import { AppointmentsService } from '../appointments/appointments.service';
import { ReviewsModule, ReviewsService } from '../reviews/reviews.module';

function patientId(user: AuthUser): string {
  if (user.role !== 'PATIENT' || !user.patientId) throw new ForbiddenException('Patient portal only');
  return user.patientId;
}

/**
 * Patient self-service ("/me/…"). Every query is scoped to the caller's own patient id.
 * Deliberately small: visits, visit requests (/me/visit-requests), reviews (/me/reviews) and
 * notifications (/inbox). No documents, profile editing, consent forms or record exports —
 * those go through the clinic.
 */
@ApiTags('patient-portal')
@ApiBearerAuth()
@Controller('me')
export class PortalController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly appointments: AppointmentsService,
    private readonly reviews: ReviewsService,
  ) {}

  @Get('dashboard')
  @RequirePermissions('self:read')
  async dashboard(@CurrentUser() user: AuthUser) {
    const id = patientId(user);
    const now = new Date();
    // The patient portal shows visits, requests, reviews and reminders only; clinical files,
    // consent forms, treatment plans, prescriptions and invoices are managed by the clinic.
    const [patient, upcoming, openRequests, nextReview] = await Promise.all([
      this.prisma.patient.findUniqueOrThrow({ where: { id }, select: { patientCode: true, firstName: true, lastName: true, createdAt: true } }),
      this.prisma.appointment.findMany({
        where: { patientId: id, startsAt: { gte: now }, status: { in: ['PENDING', 'CONFIRMED'] } },
        orderBy: { startsAt: 'asc' },
        take: 5,
        include: { service: { select: { name: true, durationMinutes: true } }, doctor: { select: { displayName: true, title: true } } },
      }),
      this.prisma.visitRequest.count({ where: { patientId: id, status: { in: ['PENDING', 'ALTERNATIVES_OFFERED'] } } }),
      this.reviews.nextForPatient(id),
    ]);
    return { patient, upcoming, openRequests, nextReview };
  }

  @Get('appointments')
  @RequirePermissions('self:read')
  myAppointments(@CurrentUser() user: AuthUser) {
    return this.appointments.forPatient(patientId(user));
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
  imports: [AppointmentsModule, ReviewsModule],
  controllers: [PortalController, ConsentTemplatesController],
})
export class PortalModule {}
