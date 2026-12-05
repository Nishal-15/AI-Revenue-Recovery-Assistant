import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { canManageRole, createStaffSchema, isAssignableStaffRole, STAFF_ROLES, type Role } from '@aesthetiq/shared';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { Audit, CurrentUser, RequirePermissions } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { TokenService } from '../auth/token.service';
import { NotificationsService } from '../notifications/notifications.service';

const staffRole = z.enum(STAFF_ROLES as [Role, ...Role[]]);

const updateStaffSchema = z.object({
  role: staffRole.optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'DEACTIVATED']).optional(),
  firstName: z.string().trim().min(1).max(80).optional(),
  lastName: z.string().trim().min(1).max(80).optional(),
  phone: z.string().regex(/^\+?[1-9]\d{7,14}$/).optional(),
  department: z.string().max(80).optional(),
  designation: z.string().max(80).optional(),
});

const listQuery = z.object({ role: staffRole.optional() });
const shiftSchema = z.object({ startsAt: z.iso.datetime(), endsAt: z.iso.datetime(), note: z.string().max(200).optional() });

const staffSelect = {
  id: true, email: true, phone: true, firstName: true, lastName: true, role: true, status: true,
  mfaEnabled: true, lastLoginAt: true, createdAt: true, lockedUntil: true, failedLoginCount: true,
  staffProfile: { select: { department: true, designation: true, employeeCode: true } },
  doctor: { select: { id: true, slug: true, specialization: true } },
} as const;

/** Default consulting week for a newly invited doctor: Mon–Sat 10:00–18:00, lunch 13:00–14:00. Editable later. */
const DEFAULT_WINDOWS = [1, 2, 3, 4, 5, 6].flatMap((dayOfWeek) => [
  { dayOfWeek, startMinute: 600, endMinute: 1080, kind: 'WORK' as const },
  { dayOfWeek, startMinute: 780, endMinute: 840, kind: 'BREAK' as const, label: 'Lunch' },
]);

const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

/**
 * Staff management: invite, change role, suspend (revokes sessions instantly), MFA reset, shifts.
 * Hierarchy: only a Super Admin may create or modify Super Admin / Clinic Admin accounts.
 */
@ApiTags('staff')
@ApiBearerAuth()
@Controller('staff')
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly tokens: TokenService,
    private readonly notifications: NotificationsService,
  ) {}

  private assertManageable(actor: AuthUser, targetRole: Role) {
    if (!canManageRole(actor.role, targetRole)) {
      throw new ForbiddenException('Only a Super Admin can create or change administrator accounts');
    }
  }

  @Get()
  @RequirePermissions('user:manage')
  list(@Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.prisma.user.findMany({
      where: { role: q.role ?? { not: 'PATIENT' } },
      select: staffSelect,
      orderBy: [{ role: 'asc' }, { firstName: 'asc' }],
    });
  }

  /** Invite: creates the account with an unusable password and sends a single-use set-password link. */
  @Post()
  @RequirePermissions('user:manage')
  @Audit({ action: 'staff.invite', entityType: 'User' })
  async invite(@Body(new ZodPipe(createStaffSchema)) body: z.infer<typeof createStaffSchema>, @CurrentUser() actor: AuthUser) {
    this.assertManageable(actor, body.role);
    if (body.role === 'DOCTOR' && !body.doctor) throw new BadRequestException('Specialisation and registration number are required for doctors');
    if (await this.prisma.user.findUnique({ where: { email: body.email } })) throw new ConflictException('A user with this email exists');
    const { doctor, ...userData } = body;
    const passwordHash = await this.auth.hashPassword(randomBytes(32).toString('hex'));
    const token = randomBytes(32).toString('base64url');

    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: { ...userData, status: 'ACTIVE', passwordHash, staffProfile: { create: { designation: doctor?.specialization } } },
      });
      if (body.role === 'DOCTOR' && doctor) {
        const base = slugify(`dr ${body.firstName} ${body.lastName}`);
        const taken = await tx.doctor.count({ where: { slug: { startsWith: base } } });
        await tx.doctor.create({
          data: {
            userId: created.id,
            slug: taken ? `${base}-${taken + 1}` : base,
            displayName: `${body.firstName} ${body.lastName}`,
            specialization: doctor.specialization,
            registrationNumber: doctor.registrationNumber,
            qualifications: [],
            bio: '',
            services: { create: doctor.serviceIds.map((serviceId) => ({ serviceId })) },
            scheduleWindows: { create: DEFAULT_WINDOWS },
          },
        });
      }
      await tx.passwordReset.create({
        data: { userId: created.id, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 72 * 3_600_000) },
      });
      return tx.user.findUniqueOrThrow({ where: { id: created.id }, select: staffSelect });
    });

    const link = `${env().APP_URL}/reset-password?token=${token}&welcome=1`;
    await this.notifications.dispatch({ template: 'password_reset', recipients: { email: user.email }, data: { firstName: user.firstName, link }, userId: user.id });
    // Without an email provider (local development) the link is handed to the inviting
    // administrator to pass on securely. In production it is only ever emailed.
    return { ...user, setupLink: env().EMAIL_PROVIDER === 'console' ? link : undefined };
  }

  @Patch(':id')
  @RequirePermissions('user:manage')
  @Audit({ action: 'staff.update', entityType: 'User', idParam: 'id' })
  async update(@Param('id') id: string, @Body(new ZodPipe(updateStaffSchema)) body: z.infer<typeof updateStaffSchema>, @CurrentUser() actor: AuthUser) {
    if (id === actor.id && ((body.role && body.role !== actor.role) || (body.status && body.status !== 'ACTIVE'))) throw new ConflictException('You cannot change your own role or status');
    const target = await this.prisma.user.findUnique({ where: { id }, select: { role: true, status: true } });
    if (!target || target.role === 'PATIENT') throw new NotFoundException('Staff member not found');
    this.assertManageable(actor, target.role);
    const roleChanged = !!body.role && body.role !== target.role;
    const statusChanged = !!body.status && body.status !== target.status;
    if (roleChanged) {
      this.assertManageable(actor, body.role!);
      if (!isAssignableStaffRole(body.role!)) throw new BadRequestException('Staff can be Super Admin, Doctor or Receptionist');
      // A doctor's clinical profile, schedule and appointments hang off the role.
      if (target.role === 'DOCTOR' || body.role === 'DOCTOR') throw new ConflictException('Doctor accounts are created by invitation and cannot change role; deactivate instead');
    }
    const { department, designation, ...userFields } = body;
    const user = await this.prisma.user.update({
      where: { id },
      data: {
        ...userFields,
        staffProfile: department || designation ? { upsert: { create: { department, designation }, update: { department, designation } } } : undefined,
      },
      select: staffSelect,
    });
    // Role or status changes take effect immediately: existing sessions are revoked.
    if (roleChanged || (statusChanged && body.status !== 'ACTIVE')) await this.tokens.revokeAllForUser(id);
    return user;
  }

  @Get(':id/shifts')
  @RequirePermissions('user:manage')
  shifts(@Param('id') id: string) {
    return this.prisma.staffShift.findMany({ where: { staffProfile: { userId: id }, endsAt: { gte: new Date() } }, orderBy: { startsAt: 'asc' } });
  }

  /**
   * Super Admin help for a staff member who forgot their password: a single-use set-password link
   * (24 hours), emailed to them. Without an email service (development) the link is returned to the
   * administrator to pass on securely, like an invite. Existing sessions end.
   */
  @Post(':id/password-reset')
  @RequirePermissions('user:manage')
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @Audit({ action: 'staff.password_reset_sent', entityType: 'User', idParam: 'id' })
  async sendPasswordReset(@Param('id') id: string, @CurrentUser() actor: AuthUser) {
    const target = await this.prisma.user.findUnique({ where: { id }, select: { id: true, role: true, status: true, email: true, firstName: true } });
    if (!target || target.role === 'PATIENT') throw new NotFoundException('Staff member not found');
    this.assertManageable(actor, target.role);
    if (target.status !== 'ACTIVE') throw new ConflictException('Activate the account first');
    const token = randomBytes(32).toString('base64url');
    await this.prisma.passwordReset.create({
      data: { userId: target.id, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 24 * 3_600_000) },
    });
    const link = `${env().APP_URL}/reset-password?token=${token}`;
    await this.notifications.dispatch({ template: 'password_reset', recipients: { email: target.email }, data: { firstName: target.firstName, link }, userId: target.id });
    await this.tokens.revokeAllForUser(target.id);
    return { sent: true, setupLink: env().EMAIL_PROVIDER === 'console' || env().NOTIFICATIONS_DRY_RUN ? link : undefined };
  }

  /** Clears a lockout after too many wrong passwords (the person can try again at once). */
  @Post(':id/unlock')
  @RequirePermissions('user:manage')
  @Audit({ action: 'staff.unlock', entityType: 'User', idParam: 'id' })
  async unlock(@Param('id') id: string, @CurrentUser() actor: AuthUser) {
    const target = await this.prisma.user.findUnique({ where: { id }, select: { role: true } });
    if (!target || target.role === 'PATIENT') throw new NotFoundException('Staff member not found');
    this.assertManageable(actor, target.role);
    return this.prisma.user.update({ where: { id }, data: { failedLoginCount: 0, lockedUntil: null }, select: staffSelect });
  }

  @Post(':id/shifts')
  @RequirePermissions('user:manage')
  @Audit({ action: 'staff.shift.create', entityType: 'StaffShift' })
  async addShift(@Param('id') id: string, @Body(new ZodPipe(shiftSchema)) body: z.infer<typeof shiftSchema>) {
    const profile = await this.prisma.staffProfile.upsert({ where: { userId: id }, create: { userId: id }, update: {} });
    return this.prisma.staffShift.create({ data: { staffProfileId: profile.id, startsAt: new Date(body.startsAt), endsAt: new Date(body.endsAt), note: body.note } });
  }

  @Delete('shifts/:shiftId')
  @RequirePermissions('user:manage')
  @Audit({ action: 'staff.shift.delete', entityType: 'StaffShift', idParam: 'shiftId' })
  deleteShift(@Param('shiftId') shiftId: string) {
    return this.prisma.staffShift.delete({ where: { id: shiftId } });
  }
}

@Module({ controllers: [UsersController] })
export class UsersModule {}
