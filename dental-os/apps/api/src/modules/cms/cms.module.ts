import { Body, Controller, Delete, Get, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { contactSchema } from '@aesthetiq/shared';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { Audit, CurrentUser, Public, RequirePermissions } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

const contentStatus = z.enum(['DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED']);
const blogSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/).max(120),
  title: z.string().min(3).max(200),
  excerpt: z.string().max(400),
  body: z.string().max(100_000),
  coverImageUrl: z.url().optional(),
  authorDoctorId: z.string().optional(),
  tags: z.array(z.string().max(40)).max(10).default([]),
  status: contentStatus.default('DRAFT'),
  seoTitle: z.string().max(70).optional(),
  seoDescription: z.string().max(160).optional(),
});
const testimonialSchema = z.object({
  patientName: z.string().max(120),
  consentRecordId: z.string(),
  quote: z.string().max(1200),
  treatment: z.string().max(120).optional(),
  status: contentStatus.default('DRAFT'),
});
const gallerySchema = z.object({
  title: z.string().max(160),
  treatment: z.string().max(120),
  description: z.string().max(1000).optional(),
  beforeImageUrl: z.url(),
  afterImageUrl: z.url(),
  consentRecordId: z.string(),
  status: contentStatus.default('DRAFT'),
  sortOrder: z.number().int().default(0),
});
const campaignSchema = z.object({
  name: z.string().max(160),
  channel: z.string().max(60),
  utmCampaign: z.string().regex(/^[a-z0-9-_]+$/).max(80),
  spendPaise: z.number().int().min(0),
  startsOn: z.iso.date(),
  endsOn: z.iso.date().optional(),
  notes: z.string().max(1000).optional(),
});

@ApiTags('content')
@Controller()
export class CmsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ─────────── Public content ───────────
  @Get('blog')
  @Public()
  blog(@Query('tag') tag?: string) {
    return this.prisma.blogPost.findMany({
      where: { status: 'PUBLISHED', ...(tag ? { tags: { has: tag } } : {}) },
      orderBy: { publishedAt: 'desc' },
      select: { slug: true, title: true, excerpt: true, coverImageUrl: true, tags: true, publishedAt: true },
    });
  }

  @Get('blog/:slug')
  @Public()
  async post(@Param('slug') slug: string) {
    const p = await this.prisma.blogPost.findFirst({ where: { slug, status: 'PUBLISHED' } });
    if (!p) throw new NotFoundException();
    return p;
  }

  @Get('testimonials')
  @Public()
  testimonials() {
    return this.prisma.testimonial.findMany({ where: { status: 'PUBLISHED' }, select: { patientName: true, quote: true, treatment: true } });
  }

  @Get('gallery')
  @Public()
  gallery() {
    return this.prisma.galleryCase.findMany({ where: { status: 'PUBLISHED' }, orderBy: { sortOrder: 'asc' } });
  }

  /** Contact / virtual-consultation / emergency enquiries → lead + staff alert. */
  @Post('contact')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  async contact(@Body(new ZodPipe(contactSchema)) body: z.infer<typeof contactSchema>) {
    const msg = await this.prisma.contactMessage.create({
      data: { name: body.name, phone: body.phone, email: body.email, topic: body.topic, message: body.message },
    });
    await this.prisma.lead.create({
      data: {
        name: body.name,
        phone: body.phone,
        email: body.email,
        source: body.utm?.source ?? 'website-contact',
        utmSource: body.utm?.source,
        utmMedium: body.utm?.medium,
        utmCampaign: body.utm?.campaign,
        interest: body.topic,
        message: body.message.slice(0, 1000),
      },
    });
    await this.notifications.publishAdminEvent({
      type: body.topic === 'EMERGENCY' ? 'contact.emergency' : 'contact.new',
      title: body.topic === 'EMERGENCY' ? '⚠ Emergency enquiry — call back now' : `New enquiry · ${body.topic.toLowerCase().replace('_', ' ')}`,
      body: `${body.name} · ${body.phone}`,
      link: '/admin/leads',
    });
    return { id: msg.id, message: 'Thank you — our concierge team will be in touch shortly.' };
  }

  // ─────────── Admin: CMS ───────────
  @Get('admin/blog')
  @ApiBearerAuth()
  @RequirePermissions('content:manage')
  allPosts() {
    return this.prisma.blogPost.findMany({ orderBy: { updatedAt: 'desc' } });
  }

  @Post('admin/blog')
  @ApiBearerAuth()
  @RequirePermissions('content:manage')
  @Audit({ action: 'content.blog.create', entityType: 'BlogPost' })
  createPost(@Body(new ZodPipe(blogSchema)) body: z.infer<typeof blogSchema>, @CurrentUser() user: AuthUser) {
    return this.prisma.blogPost.create({
      data: { ...body, publishedAt: body.status === 'PUBLISHED' ? new Date() : null, reviewedById: body.status === 'PUBLISHED' ? user.id : null },
    });
  }

  /** Publishing records the reviewer — AI-generated drafts always pass a human. */
  @Patch('admin/blog/:id')
  @ApiBearerAuth()
  @RequirePermissions('content:manage')
  @Audit({ action: 'content.blog.update', entityType: 'BlogPost', idParam: 'id' })
  async updatePost(@Param('id') id: string, @Body(new ZodPipe(blogSchema.partial())) body: Partial<z.infer<typeof blogSchema>>, @CurrentUser() user: AuthUser) {
    const publishing = body.status === 'PUBLISHED';
    return this.prisma.blogPost.update({
      where: { id },
      data: { ...body, ...(publishing ? { publishedAt: new Date(), reviewedById: user.id } : {}) },
    });
  }

  @Delete('admin/blog/:id')
  @ApiBearerAuth()
  @RequirePermissions('content:manage')
  @Audit({ action: 'content.blog.delete', entityType: 'BlogPost', idParam: 'id' })
  deletePost(@Param('id') id: string) {
    return this.prisma.blogPost.delete({ where: { id } });
  }

  @Post('admin/testimonials')
  @ApiBearerAuth()
  @RequirePermissions('content:manage')
  @Audit({ action: 'content.testimonial.create', entityType: 'Testimonial' })
  async createTestimonial(@Body(new ZodPipe(testimonialSchema)) body: z.infer<typeof testimonialSchema>) {
    await this.prisma.consentRecord.findFirstOrThrow({ where: { id: body.consentRecordId, withdrawnAt: null } });
    return this.prisma.testimonial.create({ data: body });
  }

  @Post('admin/gallery')
  @ApiBearerAuth()
  @RequirePermissions('content:manage')
  @Audit({ action: 'content.gallery.create', entityType: 'GalleryCase' })
  async createCase(@Body(new ZodPipe(gallerySchema)) body: z.infer<typeof gallerySchema>) {
    await this.prisma.consentRecord.findFirstOrThrow({ where: { id: body.consentRecordId, withdrawnAt: null } });
    return this.prisma.galleryCase.create({ data: body });
  }

  // ─────────── Admin: leads & campaigns ───────────
  @Get('admin/leads')
  @ApiBearerAuth()
  @RequirePermissions('patient:read')
  leads(@Query('status') status?: string) {
    const s = z.enum(['NEW', 'CONTACTED', 'BOOKED', 'CONVERTED', 'LOST']).optional().parse(status || undefined);
    return this.prisma.lead.findMany({ where: { status: s }, orderBy: { createdAt: 'desc' }, take: 200, include: { campaign: { select: { name: true } } } });
  }

  @Patch('admin/leads/:id')
  @ApiBearerAuth()
  @RequirePermissions('patient:update')
  @Audit({ action: 'lead.update', entityType: 'Lead', idParam: 'id' })
  updateLead(@Param('id') id: string, @Body(new ZodPipe(z.object({ status: z.enum(['NEW', 'CONTACTED', 'BOOKED', 'CONVERTED', 'LOST']) }))) body: { status: 'NEW' | 'CONTACTED' | 'BOOKED' | 'CONVERTED' | 'LOST' }) {
    return this.prisma.lead.update({ where: { id }, data: body });
  }

  @Get('admin/campaigns')
  @ApiBearerAuth()
  @RequirePermissions('analytics:read')
  campaigns() {
    return this.prisma.campaign.findMany({ orderBy: { startsOn: 'desc' } });
  }

  @Post('admin/campaigns')
  @ApiBearerAuth()
  @RequirePermissions('marketing:ai')
  @Audit({ action: 'campaign.create', entityType: 'Campaign' })
  createCampaign(@Body(new ZodPipe(campaignSchema)) body: z.infer<typeof campaignSchema>) {
    return this.prisma.campaign.create({
      data: { ...body, startsOn: new Date(`${body.startsOn}T00:00:00Z`), endsOn: body.endsOn ? new Date(`${body.endsOn}T00:00:00Z`) : null },
    });
  }
}

@Module({ controllers: [CmsController] })
export class CmsModule {}
