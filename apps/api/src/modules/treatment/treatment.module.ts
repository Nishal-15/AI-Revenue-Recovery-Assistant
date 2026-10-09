import { Body, Controller, ForbiddenException, Get, Module, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { can, prescriptionSchema, treatmentPlanSchema } from '@aesthetiq/shared';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { Audit, CurrentUser, RequirePermissions } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { TreatmentService } from './treatment.service';

const planBody = treatmentPlanSchema.extend({ doctorId: z.string().optional() });
const rxBody = prescriptionSchema.extend({ doctorId: z.string().optional() });
const acceptBody = z.object({ signature: z.string().trim().min(2).max(120) });
const itemStatusBody = z.object({ status: z.enum(['PLANNED', 'SCHEDULED', 'DONE', 'CANCELLED']) });

function assertReadable(user: AuthUser) {
  if (user.role === 'PATIENT' || !can(user.role, 'treatment-plan:read')) throw new ForbiddenException();
}

@ApiTags('treatment')
@ApiBearerAuth()
@Controller()
export class TreatmentController {
  constructor(private readonly treatment: TreatmentService) {}

  @Post('patients/:patientId/treatment-plans')
  @RequirePermissions('treatment-plan:write')
  @Audit({ action: 'treatment_plan.create', entityType: 'TreatmentPlan', patientParam: 'patientId' })
  createPlan(@Param('patientId') patientId: string, @Body(new ZodPipe(planBody)) body: z.infer<typeof planBody>, @CurrentUser() user: AuthUser) {
    return this.treatment.createPlan(patientId, body, user);
  }

  @Get('patients/:patientId/treatment-plans')
  @Audit({ action: 'treatment_plan.read', entityType: 'TreatmentPlan', patientParam: 'patientId' })
  plans(@Param('patientId') patientId: string, @CurrentUser() user: AuthUser) {
    assertReadable(user);
    return this.treatment.listPlans(patientId, user);
  }

  @Post('treatment-plans/:id/propose')
  @RequirePermissions('treatment-plan:write')
  @Audit({ action: 'treatment_plan.propose', entityType: 'TreatmentPlan', idParam: 'id' })
  propose(@Param('id') id: string) {
    return this.treatment.propose(id);
  }

  @Post('treatment-plans/:id/accept')
  @Audit({ action: 'treatment_plan.accept', entityType: 'TreatmentPlan', idParam: 'id' })
  accept(@Param('id') id: string, @Body(new ZodPipe(acceptBody)) body: z.infer<typeof acceptBody>, @CurrentUser() user: AuthUser) {
    if (user.role === 'PATIENT' || !can(user.role, 'treatment-plan:write')) throw new ForbiddenException();
    return this.treatment.accept(id, body.signature, user);
  }

  @Post('treatment-plans/:id/decline')
  @Audit({ action: 'treatment_plan.decline', entityType: 'TreatmentPlan', idParam: 'id' })
  decline(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    if (user.role === 'PATIENT' || !can(user.role, 'treatment-plan:write')) throw new ForbiddenException();
    return this.treatment.decline(id, user);
  }

  @Patch('treatment-plans/:id/items/:itemId')
  @RequirePermissions('treatment-plan:write')
  @Audit({ action: 'treatment_plan.item.update', entityType: 'TreatmentPlanItem', idParam: 'itemId' })
  item(@Param('id') id: string, @Param('itemId') itemId: string, @Body(new ZodPipe(itemStatusBody)) body: z.infer<typeof itemStatusBody>) {
    return this.treatment.setItemStatus(id, itemId, body.status);
  }

  @Post('patients/:patientId/prescriptions')
  @RequirePermissions('prescription:write')
  @Audit({ action: 'prescription.create', entityType: 'Prescription', patientParam: 'patientId' })
  prescribe(@Param('patientId') patientId: string, @Body(new ZodPipe(rxBody)) body: z.infer<typeof rxBody>, @CurrentUser() user: AuthUser) {
    return this.treatment.prescribe(patientId, body, user, body.doctorId);
  }

  @Get('patients/:patientId/prescriptions')
  @Audit({ action: 'prescription.read', entityType: 'Prescription', patientParam: 'patientId' })
  prescriptions(@Param('patientId') patientId: string, @CurrentUser() user: AuthUser) {
    if (user.role === 'PATIENT' || !can(user.role, 'record:read')) throw new ForbiddenException();
    return this.treatment.listPrescriptions(patientId, user);
  }
}

@Module({ controllers: [TreatmentController], providers: [TreatmentService] })
export class TreatmentModule {}
