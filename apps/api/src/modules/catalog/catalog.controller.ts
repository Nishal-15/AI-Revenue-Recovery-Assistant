import { Body, Controller, Get, Module, NotFoundException, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Audit, Public, RequirePermissions } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { PrismaService } from '../../prisma/prisma.service';

const serviceSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/).max(80),
  name: z.string().trim().min(2).max(120),
  category: z.enum([
    'CONSULTATION', 'GENERAL', 'COSMETIC', 'ORTHODONTICS', 'IMPLANTOLOGY', 'ENDODONTICS',
    'PEDIATRIC', 'PERIODONTICS', 'PROSTHODONTICS', 'ORAL_SURGERY', 'EMERGENCY',
  ]),
  shortDescription: z.string().max(300),
  description: z.string().max(10_000),
  durationMinutes: z.number().int().min(10).max(480),
  bufferMinutes: z.number().int().min(0).max(120).default(15),
  basePricePaise: z.number().int().min(0),
  gstRate: z.number().min(0).max(28).default(0),
  sacCode: z.string().max(8).default('999312'),
  isBookableOnline: z.boolean().default(true),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
  seoTitle: z.string().max(70).optional(),
  seoDescription: z.string().max(160).optional(),
});

const doctorSchema = z.object({
  userId: z.string(),
  slug: z.string().regex(/^[a-z0-9-]+$/).max(80),
  title: z.string().max(10).default('Dr.'),
  displayName: z.string().trim().min(2).max(120),
  specialization: z.string().max(120),
  qualifications: z.array(z.string().max(80)).max(12),
  registrationNumber: z.string().max(40),
  yearsOfExperience: z.number().int().min(0).max(70).default(0),
  bio: z.string().max(5000),
  photoUrl: z.url().optional(),
  languages: z.array(z.string().max(30)).max(10).default(['English']),
  isPublic: z.boolean().default(true),
  acceptsOnlineBooking: z.boolean().default(true),
  colorHex: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#B8935A'),
});

const publicDoctorSelect = {
  id: true, slug: true, title: true, displayName: true, specialization: true, qualifications: true,
  yearsOfExperience: true, bio: true, photoUrl: true, languages: true, acceptsOnlineBooking: true,
  services: { select: { service: { select: { id: true, slug: true, name: true } } } },
} as const;

@ApiTags('catalog')
@Controller()
export class CatalogController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('services')
  @Public()
  services() {
    return this.prisma.service.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  }

  @Get('services/:slug')
  @Public()
  async service(@Param('slug') slug: string) {
    const s = await this.prisma.service.findFirst({
      where: { slug, isActive: true },
      include: { doctors: { select: { doctor: { select: { id: true, slug: true, displayName: true, title: true, photoUrl: true, specialization: true } } } } },
    });
    if (!s) throw new NotFoundException();
    return s;
  }

  @Post('services')
  @ApiBearerAuth()
  @RequirePermissions('service:manage')
  @Audit({ action: 'service.create', entityType: 'Service' })
  createService(@Body(new ZodPipe(serviceSchema)) body: z.infer<typeof serviceSchema>) {
    return this.prisma.service.create({ data: body });
  }

  @Patch('services/:id')
  @ApiBearerAuth()
  @RequirePermissions('service:manage')
  @Audit({ action: 'service.update', entityType: 'Service', idParam: 'id' })
  updateService(@Param('id') id: string, @Body(new ZodPipe(serviceSchema.partial())) body: Partial<z.infer<typeof serviceSchema>>) {
    return this.prisma.service.update({ where: { id }, data: body });
  }

  @Get('doctors')
  @Public()
  doctors() {
    return this.prisma.doctor.findMany({ where: { isPublic: true, user: { status: 'ACTIVE' } }, select: publicDoctorSelect, orderBy: { yearsOfExperience: 'desc' } });
  }

  @Get('doctors/:slug')
  @Public()
  async doctor(@Param('slug') slug: string) {
    const d = await this.prisma.doctor.findFirst({ where: { slug, isPublic: true }, select: publicDoctorSelect });
    if (!d) throw new NotFoundException();
    return d;
  }

  @Post('doctors')
  @ApiBearerAuth()
  @RequirePermissions('doctor:manage')
  @Audit({ action: 'doctor.create', entityType: 'Doctor' })
  createDoctor(@Body(new ZodPipe(doctorSchema)) body: z.infer<typeof doctorSchema>) {
    return this.prisma.doctor.create({ data: body });
  }

  @Patch('doctors/:id')
  @ApiBearerAuth()
  @RequirePermissions('doctor:manage')
  @Audit({ action: 'doctor.update', entityType: 'Doctor', idParam: 'id' })
  updateDoctor(@Param('id') id: string, @Body(new ZodPipe(doctorSchema.omit({ userId: true }).partial())) body: Partial<z.infer<typeof doctorSchema>>) {
    return this.prisma.doctor.update({ where: { id }, data: body });
  }

  @Put('doctors/:id/services')
  @ApiBearerAuth()
  @RequirePermissions('doctor:manage')
  @Audit({ action: 'doctor.services.update', entityType: 'Doctor', idParam: 'id' })
  async setDoctorServices(@Param('id') id: string, @Body(new ZodPipe(z.object({ serviceIds: z.array(z.string()).max(100) }))) body: { serviceIds: string[] }) {
    await this.prisma.$transaction([
      this.prisma.doctorService.deleteMany({ where: { doctorId: id } }),
      this.prisma.doctorService.createMany({ data: body.serviceIds.map((serviceId) => ({ doctorId: id, serviceId })) }),
    ]);
    return { ok: true };
  }
}

@Module({ controllers: [CatalogController] })
export class CatalogModule {}
