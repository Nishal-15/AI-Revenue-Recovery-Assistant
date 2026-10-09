import { Body, ConflictException, Controller, Delete, Get, Module, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createStaffSchema } from '@aesthetiq/shared';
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

const updateStaffSchema = z.object({
  role: z.enum(['SUPER_ADMIN', 'DOCTOR', 'RECEPTIONIST', 'NURSE', 'FINANCE']).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'DEACTIVATED']).optional(),
  firstName: z.string().trim().min(1).max(80).optional(),
  lastName: z.string().trim().min(1).max(80).optional(),
  phone: z.string().optional(),
  department: z.string().max(80).optional(),
  designation: z.string().max(80).optional(),
});

const listQuery = z.object({ role: z.enum(['SUPER_ADMIN', 'DOCTOR', 'RECEPTIONIST', 'NURSE', 'FINANCE']).optional() });

const shiftSchema = z.object({ startsAt: z.iso.datetime(), endsAt: z.iso.datetime(), note: z.string().max(200).optional() });

const staffSelect = {
  id: true, email: true, phone: true, firstName: true, lastName: true, role: true, status: true,
  mfaEnabled: true, lastLoginAt: true, createdAt: true,
  staffProfile: { select: { department: true, designation: true, employeeCode: true } },
  doctor: { select: { id: true, slug: true } },
} as const;

/** Staff management: invite, change role, suspend (revokes sessions instantly), shifts. */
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

  @Get()
  @RequirePermissions('user:manage')
  list(@Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.prisma.user.findMany({
      where: { role: q.role ?? { not: 'PATIENT' } },
      select: staffSelect,
      orderBy: [{ role: 'asc' }, { firstName: 'asc' }],
    });
  }

  /** Invite: creates the account with an unusable password and emails a set-password link. */
  @Post()
  @RequirePermissions('user:manage')
  @Audit({ action: 'staff.invite', entityType: 'User' })
  async invite(@Body(new ZodPipe(createStaffSchema)) body: z.infer<typeof createStaffSchema>) {
    if (await this.prisma.user.findUnique({ where: { email: body.email } })) throw new ConflictException('A user with this email exists');
    const user = await this.prisma.user.create({
      data: {
        ...body,
        status: 'ACTIVE',
        passwordHash: await this.auth.hashPassword(randomBytes(32).toString('hex')),
        staffProfile: { create: {} },
      },
      select: staffSelect,
    });
    const token = randomBytes(32).toString('base64url');
    await this.prisma.passwordReset.create({
      data: { userId: user.id, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 72 * 3_600_000) },
    });
    await this.notifications.dispatch({
      template: 'password_reset',
      recipients: { email: user.email },
      data: { firstName: user.firstName, link: `${env().APP_URL}/reset-password?token=${token}&welcome=1` },
      userId: user.id,
    });
    return user;
  }

  @Patch(':id')
  @RequirePermissions('user:manage')
  @Audit({ action: 'staff.update', entityType: 'User', idParam: 'id' })
  async update(@Param('id') id: string, @Body(new ZodPipe(updateStaffSchema)) body: z.infer<typeof updateStaffSchema>, @CurrentUser() actor: AuthUser) {
    if (id === actor.id && (body.role || body.status)) throw new ConflictException('You cannot change your own role or status');
    const { department, designation, ...userFields } = body;
    const user = await this.prisma.user.update({
      where: { id },
      data: {
        ...userFields,
        staffProfile: department || designation ? { upsert: { create: { department, designation }, update: { department, designation } } } : undefined,
      },
      select: staffSelect,
    });
    if (body.status && body.status !== 'ACTIVE') await this.tokens.revokeAllForUser(id);
    if (body.role) await this.tokens.revokeAllForUser(id); // force re-login with new permissions
    return user;
  }

  /** Lost authenticator: admin resets MFA; the user must enrol again at next sign-in. */
  @Post(':id/reset-mfa')
  @RequirePermissions('user:manage')
  @Audit({ action: 'staff.mfa.reset', entityType: 'User', idParam: 'id' })
  async resetMfa(@Param('id') id: string) {
    await this.prisma.user.update({ where: { id }, data: { mfaEnabled: false, mfaSecretEnc: null, mfaRecoveryHashes: [] } });
    await this.tokens.revokeAllForUser(id);
    return { ok: true };
  }

  @Get(':id/shifts')
  @RequirePermissions('user:manage')
  shifts(@Param('id') id: string) {
    return this.prisma.staffShift.findMany({ where: { staffProfile: { userId: id }, endsAt: { gte: new Date() } }, orderBy: { startsAt: 'asc' } });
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
