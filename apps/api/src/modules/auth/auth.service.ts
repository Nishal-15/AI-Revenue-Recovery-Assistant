import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { mfaRequiredFor, ROLE_PERMISSIONS, type RegisterPatientInput, type Role } from '@aesthetiq/shared';
import * as argon2 from 'argon2';
import type Redis from 'ioredis';
import { createHash, randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import type { AuthUser, RequestMeta } from '../../common/auth-user';
import { decryptField, encryptField } from '../../common/field-encryption';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { REDIS } from '../../redis/redis.module';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PatientCodeService } from '../patients/patient-code.service';
import { TokenService, type TokenSubject } from './token.service';
import { generateRecoveryCodes, generateTotpSecret, otpauthUrl, verifyTotp } from './totp';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const ARGON = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export interface SessionResult {
  accessToken: string;
  refreshToken: string;
  user: PublicUser;
}

export interface PublicUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  patientId?: string;
  patientCode?: string;
  doctorId?: string;
  mfaEnabled: boolean;
  mfaEnrollmentRequired: boolean;
  permissions: string[];
}

@Injectable()
export class AuthService {
  /** Hash of a random secret, verified against for unknown emails so response timing never reveals which emails exist. */
  private readonly dummyHash: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly patientCodes: PatientCodeService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {
    this.dummyHash = this.hashPassword(randomBytes(16).toString('hex'));
  }

  hashPassword(password: string) {
    return argon2.hash(password, ARGON);
  }

  private async loadUser(id: string) {
    return this.prisma.user.findUniqueOrThrow({
      where: { id },
      include: { patient: { select: { id: true, patientCode: true } }, doctor: { select: { id: true } } },
    });
  }

  private toPublic(u: Awaited<ReturnType<AuthService['loadUser']>>): PublicUser {
    return {
      id: u.id,
      email: u.email,
      firstName: u.firstName,
      lastName: u.lastName,
      role: u.role,
      patientId: u.patient?.id,
      patientCode: u.patient?.patientCode,
      doctorId: u.doctor?.id,
      mfaEnabled: u.mfaEnabled,
      mfaEnrollmentRequired: mfaRequiredFor(u.role) && !u.mfaEnabled,
      permissions: [...ROLE_PERMISSIONS[u.role]],
    };
  }

  private async issue(userId: string, meta: RequestMeta, mfa: boolean): Promise<SessionResult> {
    const user = await this.loadUser(userId);
    const { session, refreshToken } = await this.tokens.createSession(user.id, meta);
    const subject: TokenSubject = { id: user.id, role: user.role, patientId: user.patient?.id, doctorId: user.doctor?.id };
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date(), lastLoginIp: meta.ip, failedLoginCount: 0, lockedUntil: null },
    });
    return { accessToken: this.tokens.signAccess(subject, session.familyId, mfa), refreshToken, user: this.toPublic(user) };
  }

  async login(email: string, password: string, meta: RequestMeta): Promise<SessionResult | { mfaRequired: true; mfaToken: string }> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      await argon2.verify(await this.dummyHash, password).catch(() => false);
      await this.audit.record({ action: 'auth.login.failed', metadata: { reason: 'unknown_email' }, ip: meta.ip, userAgent: meta.userAgent });
      throw new UnauthorizedException('Incorrect email or password');
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new HttpException(
        { code: 'ACCOUNT_LOCKED', message: `Too many attempts. Try again after ${LOCK_MINUTES} minutes or reset your password.` },
        HttpStatus.LOCKED,
      );
    }
    const ok = await argon2.verify(user.passwordHash, password).catch(() => false);
    if (!ok) {
      const failed = user.failedLoginCount + 1;
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: failed,
          lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
        },
      });
      await this.audit.record({ actorId: user.id, actorRole: user.role, action: 'auth.login.failed', metadata: { failed }, ip: meta.ip, userAgent: meta.userAgent });
      throw new UnauthorizedException('Incorrect email or password');
    }
    if (user.status !== 'ACTIVE') throw new ForbiddenException('This account is not active. Contact the clinic.');

    // Transparently upgrade hashes when parameters change.
    if (argon2.needsRehash(user.passwordHash, ARGON)) {
      await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await this.hashPassword(password) } });
    }

    if (user.mfaEnabled) {
      return { mfaRequired: true, mfaToken: this.tokens.signMfaChallenge(user.id) };
    }
    await this.audit.record({ actorId: user.id, actorRole: user.role, action: 'auth.login', ip: meta.ip, userAgent: meta.userAgent });
    // Staff without MFA get a restricted token that only reaches MFA enrolment.
    return this.issue(user.id, meta, !mfaRequiredFor(user.role));
  }

  async verifyMfa(mfaToken: string, code: string, meta: RequestMeta): Promise<SessionResult> {
    const userId = await this.tokens.verifyMfaChallenge(mfaToken);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.mfaEnabled || !user.mfaSecretEnc) throw new UnauthorizedException();

    // Brute-force guard: 5 wrong codes per challenge window.
    const attemptsKey = `mfa-attempts:${user.id}`;
    const attempts = await this.redis.incr(attemptsKey);
    if (attempts === 1) await this.redis.expire(attemptsKey, 300);
    if (attempts > 5) throw new HttpException({ code: 'MFA_LOCKED', message: 'Too many codes. Sign in again in 5 minutes.' }, HttpStatus.TOO_MANY_REQUESTS);

    let ok = false;
    if (/^\d{6}$/.test(code)) {
      const counter = verifyTotp(decryptField(user.mfaSecretEnc), code);
      // Replay protection: a code is usable once.
      if (counter !== null) ok = (await this.redis.set(`totp-used:${user.id}:${counter}`, '1', 'EX', 120, 'NX')) === 'OK';
    } else {
      const upper = code.toUpperCase();
      for (const h of user.mfaRecoveryHashes) {
        if (await argon2.verify(h, upper).catch(() => false)) {
          ok = true;
          await this.prisma.user.update({
            where: { id: user.id },
            data: { mfaRecoveryHashes: user.mfaRecoveryHashes.filter((x) => x !== h) },
          });
          await this.audit.record({ actorId: user.id, actorRole: user.role, action: 'auth.mfa.recovery_code_used', ip: meta.ip });
          break;
        }
      }
    }
    if (!ok) {
      await this.audit.record({ actorId: user.id, actorRole: user.role, action: 'auth.mfa.failed', ip: meta.ip, userAgent: meta.userAgent });
      throw new UnauthorizedException('That code did not work');
    }
    await this.redis.del(attemptsKey);
    await this.audit.record({ actorId: user.id, actorRole: user.role, action: 'auth.login', metadata: { mfa: true }, ip: meta.ip, userAgent: meta.userAgent });
    return this.issue(user.id, meta, true);
  }

  async beginMfaSetup(actor: AuthUser) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: actor.id } });
    if (user.mfaEnabled) throw new ConflictException('Two-factor authentication is already enabled');
    const secret = generateTotpSecret();
    await this.prisma.user.update({ where: { id: user.id }, data: { mfaSecretEnc: encryptField(secret) } });
    const url = otpauthUrl(secret, user.email, 'aesthetiq foundation');
    return { otpauthUrl: url, qrDataUrl: await QRCode.toDataURL(url, { margin: 1, width: 240 }), secret };
  }

  async enableMfa(actor: AuthUser, code: string, meta: RequestMeta) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: actor.id } });
    if (!user.mfaSecretEnc) throw new ConflictException('Start setup first');
    if (verifyTotp(decryptField(user.mfaSecretEnc), code) === null) throw new UnauthorizedException('That code did not work');
    const recoveryCodes = generateRecoveryCodes();
    await this.prisma.user.update({
      where: { id: user.id },
      data: { mfaEnabled: true, mfaRecoveryHashes: await Promise.all(recoveryCodes.map((c) => argon2.hash(c, ARGON))) },
    });
    await this.audit.record({ actorId: user.id, actorRole: user.role, action: 'auth.mfa.enabled', ip: meta.ip, userAgent: meta.userAgent });
    await this.notifications.dispatch({
      template: 'security_mfa_enabled',
      recipients: { email: user.email },
      data: { firstName: user.firstName, when: new Date().toUTCString(), ip: meta.ip ?? 'unknown' },
      userId: user.id,
    });
    // Upgrade the current session to a fully-authenticated token.
    const subject = await this.loadUser(user.id);
    const accessToken = this.tokens.signAccess(
      { id: subject.id, role: subject.role, patientId: subject.patient?.id, doctorId: subject.doctor?.id },
      actor.sessionId,
      true,
    );
    return { recoveryCodes, accessToken, user: this.toPublic(subject) };
  }

  async registerPatient(input: RegisterPatientInput, meta: RequestMeta): Promise<SessionResult> {
    const exists = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (exists) throw new ConflictException('An account with this email already exists. Try signing in.');
    const passwordHash = await this.hashPassword(input.password);

    const userId = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: input.email,
          phone: input.phone,
          passwordHash,
          role: 'PATIENT',
          firstName: input.firstName,
          lastName: input.lastName,
        },
      });
      // Link a record created earlier by a guest booking or the front desk instead of duplicating it.
      const existingPatient = await tx.patient.findFirst({
        where: { userId: null, deletedAt: null, OR: [{ email: input.email }, { phone: input.phone }] },
        orderBy: { createdAt: 'asc' },
      });
      const patient = existingPatient
        ? await tx.patient.update({ where: { id: existingPatient.id }, data: { userId: user.id, marketingOptIn: input.marketingOptIn } })
        : await tx.patient.create({
            data: {
              patientCode: await this.patientCodes.next(tx),
              userId: user.id,
              firstName: input.firstName,
              lastName: input.lastName,
              email: input.email,
              phone: input.phone,
              dateOfBirth: new Date(`${input.dateOfBirth}T00:00:00Z`),
              gender: input.gender,
              marketingOptIn: input.marketingOptIn,
            },
          });
      const privacy = await tx.consentTemplate.findFirst({ where: { code: 'PRIVACY', isActive: true }, orderBy: { version: 'desc' } });
      if (privacy) {
        await tx.consentRecord.create({
          data: {
            patientId: patient.id,
            templateId: privacy.id,
            signatureName: `${input.firstName} ${input.lastName}`,
            ip: meta.ip,
            userAgent: meta.userAgent,
            bodyHash: createHash('sha256').update(privacy.body).digest('hex'),
          },
        });
      }
      return user.id;
    });

    await this.audit.record({ actorId: userId, actorRole: 'PATIENT', action: 'auth.register', ip: meta.ip, userAgent: meta.userAgent });
    return this.issue(userId, meta, true);
  }

  async me(userId: string): Promise<PublicUser> {
    return this.toPublic(await this.loadUser(userId));
  }

  async forgotPassword(email: string, meta: RequestMeta) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    // Always the same response — never reveal whether an email is registered.
    if (!user || user.status !== 'ACTIVE') return;
    const token = randomBytes(32).toString('base64url');
    await this.prisma.passwordReset.create({
      data: {
        userId: user.id,
        tokenHash: createHash('sha256').update(token).digest('hex'),
        expiresAt: new Date(Date.now() + 30 * 60_000),
      },
    });
    await this.notifications.dispatch({
      template: 'password_reset',
      recipients: { email: user.email },
      data: { firstName: user.firstName, link: `${env().APP_URL}/reset-password?token=${token}` },
      userId: user.id,
    });
    await this.audit.record({ actorId: user.id, actorRole: user.role, action: 'auth.password.reset_requested', ip: meta.ip });
  }

  async resetPassword(token: string, password: string, meta: RequestMeta) {
    const reset = await this.prisma.passwordReset.findUnique({
      where: { tokenHash: createHash('sha256').update(token).digest('hex') },
    });
    if (!reset || reset.usedAt || reset.expiresAt < new Date()) {
      throw new UnauthorizedException('This reset link is invalid or has expired');
    }
    await this.prisma.$transaction([
      this.prisma.passwordReset.update({ where: { id: reset.id }, data: { usedAt: new Date() } }),
      this.prisma.user.update({
        where: { id: reset.userId },
        data: { passwordHash: await this.hashPassword(password), passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null },
      }),
    ]);
    await this.tokens.revokeAllForUser(reset.userId);
    await this.audit.record({ actorId: reset.userId, action: 'auth.password.reset', ip: meta.ip });
  }

  async logout(actor: AuthUser, meta: RequestMeta) {
    await this.tokens.revokeFamily(actor.sessionId);
    await this.audit.record({ actorId: actor.id, actorRole: actor.role, action: 'auth.logout', ip: meta.ip });
  }
}
