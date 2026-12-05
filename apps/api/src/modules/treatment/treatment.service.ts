import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { computeInvoice, doctorName, prescriptionSchema, treatmentPlanSchema } from '@aesthetiq/shared';
import type { TreatmentItemStatus } from '@prisma/client';
import type { z } from 'zod';
import { PatientAccessService } from '../../common/patient-access';
import type { AuthUser } from '../../common/auth-user';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { PdfService } from '../documents/pdf.service';
import { FilesService } from '../files/files.service';
import { Events } from '../notifications/notifications.constants';

type PlanInput = z.infer<typeof treatmentPlanSchema> & { doctorId?: string };
type RxInput = z.infer<typeof prescriptionSchema>;

const planInclude = {
  items: { include: { service: { select: { id: true, name: true, category: true } } }, orderBy: [{ phase: 'asc' as const }] },
  doctor: { select: { id: true, displayName: true, title: true } },
};

@Injectable()
export class TreatmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pdf: PdfService,
    private readonly files: FilesService,
    private readonly events: EventEmitter2,
    private readonly access: PatientAccessService,
  ) {}

  private resolveDoctor(actor: AuthUser, doctorId?: string): string {
    const id = actor.doctorId ?? doctorId;
    if (!id) throw new BadRequestException('doctorId is required');
    return id;
  }

  /** Builds the plan and a GST-correct estimate from service prices (overridable per item). */
  async createPlan(patientId: string, input: PlanInput, actor: AuthUser) {
    const doctorId = this.resolveDoctor(actor, input.doctorId);
    const services = await this.prisma.service.findMany({ where: { id: { in: input.items.map((i) => i.serviceId) } } });
    const byId = new Map(services.map((s) => [s.id, s]));
    const items = input.items.map((i) => {
      const s = byId.get(i.serviceId);
      if (!s) throw new BadRequestException(`Unknown service ${i.serviceId}`);
      return { ...i, unitPricePaise: i.unitPricePaise ?? s.basePricePaise, gstRate: Number(s.gstRate), name: s.name, sacCode: s.sacCode };
    });
    const totals = computeInvoice(
      items.map((i) => ({ description: i.name, quantity: i.quantity, unitPricePaise: i.unitPricePaise, discountPaise: i.discountPaise, gstRate: i.gstRate })),
      { clinicStateCode: env().CLINIC_STATE_CODE },
    );
    return this.prisma.treatmentPlan.create({
      data: {
        patientId,
        doctorId,
        title: input.title,
        notes: input.notes,
        estimateTotalPaise: totals.grandTotalPaise,
        items: {
          create: items.map((i) => ({
            serviceId: i.serviceId,
            teeth: i.teeth,
            phase: i.phase,
            quantity: i.quantity,
            unitPricePaise: i.unitPricePaise,
            discountPaise: i.discountPaise,
            gstRate: i.gstRate,
            notes: i.notes,
          })),
        },
      },
      include: planInclude,
    });
  }

  async listPlans(patientId: string, actor: AuthUser) {
    await this.access.assert(actor, patientId);
    return this.prisma.treatmentPlan.findMany({
      where: { patientId, ...(actor.role === 'PATIENT' ? { status: { not: 'DRAFT' } } : {}) },
      orderBy: { createdAt: 'desc' },
      include: planInclude,
    });
  }

  async propose(id: string) {
    const plan = await this.prisma.treatmentPlan.findUniqueOrThrow({ where: { id } });
    if (plan.status !== 'DRAFT') throw new ConflictException('Only draft plans can be proposed');
    return this.prisma.treatmentPlan.update({ where: { id }, data: { status: 'PROPOSED', proposedAt: new Date() }, include: planInclude });
  }

  /** Patient (or staff on their behalf) accepts the estimate — e-signature captured. */
  async accept(id: string, signature: string, actor: AuthUser) {
    const plan = await this.prisma.treatmentPlan.findUnique({ where: { id } });
    if (!plan) throw new NotFoundException();
    await this.access.assert(actor, plan.patientId);
    if (plan.status !== 'PROPOSED') throw new ConflictException('This plan is not awaiting acceptance');
    return this.prisma.treatmentPlan.update({
      where: { id },
      data: { status: 'ACCEPTED', acceptedAt: new Date(), acceptedSignature: signature },
      include: planInclude,
    });
  }

  async decline(id: string, actor: AuthUser) {
    const plan = await this.prisma.treatmentPlan.findUniqueOrThrow({ where: { id } });
    await this.access.assert(actor, plan.patientId);
    return this.prisma.treatmentPlan.update({ where: { id }, data: { status: 'DECLINED' } });
  }

  async setItemStatus(planId: string, itemId: string, status: TreatmentItemStatus) {
    await this.prisma.treatmentPlanItem.updateMany({ where: { id: itemId, planId }, data: { status } });
    const items = await this.prisma.treatmentPlanItem.findMany({ where: { planId } });
    const open = items.filter((i) => i.status !== 'CANCELLED');
    const planStatus = open.length && open.every((i) => i.status === 'DONE') ? 'COMPLETED' : open.some((i) => i.status === 'DONE') ? 'IN_PROGRESS' : undefined;
    if (planStatus) await this.prisma.treatmentPlan.update({ where: { id: planId }, data: { status: planStatus } });
    return this.prisma.treatmentPlan.findUniqueOrThrow({ where: { id: planId }, include: planInclude });
  }

  /** Creates the prescription, renders a signed-style PDF into encrypted storage, and notifies the patient. */
  async prescribe(patientId: string, input: RxInput, actor: AuthUser, doctorIdOverride?: string) {
    const doctorId = this.resolveDoctor(actor, doctorIdOverride);
    const [patient, doctor, allergies] = await Promise.all([
      this.prisma.patient.findUniqueOrThrow({ where: { id: patientId } }),
      this.prisma.doctor.findUniqueOrThrow({ where: { id: doctorId } }),
      this.prisma.allergy.findMany({ where: { patientId } }),
    ]);
    const rx = await this.prisma.prescription.create({
      data: { patientId, doctorId, appointmentId: input.appointmentId, notes: input.notes, items: { create: input.items } },
      include: { items: true },
    });
    const age = patient.dateOfBirth ? Math.floor((Date.now() - patient.dateOfBirth.getTime()) / 31_557_600_000) : undefined;
    const body = await this.pdf.prescription({
      issuedAt: rx.issuedAt,
      patient: { name: `${patient.firstName} ${patient.lastName}`, code: patient.patientCode, age, gender: patient.gender },
      doctor: { name: `${doctorName(doctor)}`, qualifications: doctor.qualifications, registrationNumber: doctor.registrationNumber },
      allergies: allergies.map((a) => `${a.substance} (${a.severity.toLowerCase()})`),
      items: rx.items,
      notes: rx.notes,
    });
    const file = await this.files.storeGenerated({
      patientId,
      kind: 'PRESCRIPTION',
      fileName: `prescription-${rx.issuedAt.toISOString().slice(0, 10)}.pdf`,
      body,
      uploadedById: actor.id,
      appointmentId: input.appointmentId,
    });
    const updated = await this.prisma.prescription.update({ where: { id: rx.id }, data: { fileId: file.id }, include: { items: true } });
    this.events.emit(Events.PrescriptionIssued, { prescriptionId: rx.id, patientId, doctorName: `${doctorName(doctor)}` });
    return updated;
  }

  async listPrescriptions(patientId: string, actor: AuthUser) {
    await this.access.assert(actor, patientId);
    return this.prisma.prescription.findMany({
      where: { patientId },
      orderBy: { issuedAt: 'desc' },
      include: { items: true, doctor: { select: { displayName: true, title: true } } },
    });
  }
}
