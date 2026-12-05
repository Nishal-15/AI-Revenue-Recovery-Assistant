import { CanActivate, ExecutionContext, ForbiddenException, Global, Injectable, Module } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../modules/audit/audit.service';
import type { AuthUser } from './auth-user';
import { AUDIT_KEY, type AuditSpec } from './decorators';

/**
 * Object-level access to a patient's records, on top of role permissions:
 *  - a patient reaches only their own records;
 *  - a doctor reaches only patients assigned to them: anyone with an appointment, a visit request,
 *    a follow-up review or a treatment plan with that doctor, or a clinical note they wrote. Open
 *    visit requests nobody has picked up yet count for every doctor who offers that treatment, so the
 *    request can be looked at before it's accepted. A walk-in becomes "assigned" as soon as the
 *    front desk books them into the doctor's diary;
 *  - other staff roles are limited by their permissions alone (the clinic is one practice).
 * Every refusal is audited as security.access_denied, which the security monitor watches for
 * id-guessing.
 */
@Injectable()
export class PatientAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async canAccess(actor: AuthUser, patientId: string): Promise<boolean> {
    if (actor.role === 'PATIENT') return actor.patientId === patientId;
    if (actor.role !== 'DOCTOR') return true;
    if (!actor.doctorId) return false;
    return (await this.assignedIds(actor, [patientId])).has(patientId);
  }

  async assert(actor: AuthUser, patientId: string, req?: Pick<Request, 'ip' | 'path'>): Promise<void> {
    if (await this.canAccess(actor, patientId)) return;
    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      action: 'security.access_denied',
      entityType: 'Patient',
      entityId: patientId,
      ip: req?.ip,
      metadata: { path: req?.path?.slice(0, 200) },
    });
    // Same message whether the patient exists or not: no enumeration.
    throw new ForbiddenException(actor.role === 'PATIENT' ? 'You can only access your own records' : 'This patient isn’t assigned to you');
  }

  /** Keeps only the rows a doctor may open (search and phone lookup results); other roles get everything. */
  async filter<T extends { id: string }>(actor: AuthUser, rows: T[]): Promise<T[]> {
    if (actor.role === 'PATIENT') return rows.filter((r) => r.id === actor.patientId);
    if (actor.role !== 'DOCTOR') return rows;
    if (!actor.doctorId || rows.length === 0) return [];
    const allowed = await this.assignedIds(actor, rows.map((r) => r.id));
    return rows.filter((r) => allowed.has(r.id));
  }

  /** Prisma filter for patient lists (doctor → assigned patients only). */
  where(actor: AuthUser): Prisma.PatientWhereInput {
    if (actor.role === 'PATIENT') return { id: actor.patientId ?? '__none__' };
    if (actor.role !== 'DOCTOR') return {};
    const doctorId = actor.doctorId ?? '__none__';
    return {
      OR: [
        { appointments: { some: { doctorId } } },
        { visitRequests: { some: { OR: [{ doctorId }, { doctorId: null, status: { in: ['PENDING', 'ALTERNATIVES_OFFERED'] }, service: { doctors: { some: { doctorId } } } }] } } },
        { reviews: { some: { doctorId } } },
        { treatmentPlans: { some: { doctorId } } },
        { clinicalNotes: { some: { authorId: actor.id } } },
      ],
    };
  }

  private async assignedIds(actor: AuthUser, ids: string[]): Promise<Set<string>> {
    const rows = await this.prisma.patient.findMany({ where: { id: { in: ids }, ...this.where(actor) }, select: { id: true } });
    return new Set(rows.map((r) => r.id));
  }
}

/**
 * Applies PatientAccessService to every route whose @Audit names the patient route parameter
 * (patients/:id/…, patients/:patientId/treatment-plans, …). Runs after PermissionsGuard.
 * Routes that start from another record (a file, a plan, an invoice) check in their service.
 */
@Injectable()
export class PatientScopeGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: PatientAccessService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const spec = this.reflector.get<AuditSpec | undefined>(AUDIT_KEY, ctx.getHandler());
    if (!spec?.patientParam) return true;
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const patientId = req.params?.[spec.patientParam];
    if (!req.user || typeof patientId !== 'string') return true;
    await this.access.assert(req.user, patientId, req);
    return true;
  }
}

@Global()
@Module({ providers: [PatientAccessService, PatientScopeGuard], exports: [PatientAccessService, PatientScopeGuard] })
export class PatientAccessModule {}
