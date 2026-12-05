import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { mfaRequiredFor, normalizePhone, ROLE_PERMISSIONS, type GoogleRegisterInput, type RegisterPatientInput, type Role } from '@aesthetiq/shared';
import * as argon2 from 'argon2';
import { OAuth2Client } from 'google-auth-library';
import type Redis from 'ioredis';
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { AuthUser, RequestMeta } from '../../common/auth-user';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { REDIS } from '../../redis/redis.module';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { EmailProvider, SmsProvider } from '../notifications/providers';
import { PatientCodeService } from '../patients/patient-code.service';
import { TokenService, type TokenSubject } from './token.service';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const OTP_TTL_SECONDS = 600;
const OTP_RESEND_SECONDS = 30;
const OTP_MAX_ATTEMPTS = 5;
const maskEmail = (e: string) => e.replace(/^(.)(.*)(@.*)$/, (_m, a: string, b: string, c: string) => `${a}${'•'.repeat(Math.min(b.length, 6))}${c}`);
const maskPhone = (p: string) => `•••• ${p.slice(-4)}`;
const ARGON = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export interface SessionResult {
  accessToken: string;
  refreshToken: string;
  /** absolute end of this sign-in session */
  expiresAt?: Date;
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
  private readonly logger = new Logger(AuthService.name);
  /** Hash of a random secret, verified against for unknown emails so response timing never reveals which emails exist. */
  private readonly dummyHash: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly patientCodes: PatientCodeService,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly emailProvider: EmailProvider,
    private readonly smsProvider: SmsProvider,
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
      // Sign-in codes replace authenticator apps: there is nothing to enrol.
      mfaEnrollmentRequired: false,
      permissions: [...ROLE_PERMISSIONS[u.role]],
    };
  }

  private async issue(userId: string, meta: RequestMeta, mfa: boolean): Promise<SessionResult> {
    const user = await this.loadUser(userId);
    const { session, refreshToken } = await this.tokens.createSession(user.id, meta, undefined, mfa);
    const subject: TokenSubject = { id: user.id, role: user.role, patientId: user.patient?.id, doctorId: user.doctor?.id };
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date(), lastLoginIp: meta.ip, failedLoginCount: 0, lockedUntil: null },
    });
    return { accessToken: this.tokens.signAccess(subject, session.familyId, mfa), refreshToken, expiresAt: session.expiresAt, user: this.toPublic(user) };
  }

  async login(email: string, password: string, meta: RequestMeta) {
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

    return this.afterFirstFactor(user, meta, 'password');
  }

  /**
   * After the first factor (password or Google): administrators get the emailed one-time code (the
   * second factor); receptionists, doctors and patients are signed in (mfaRequiredFor).
   */
  private async afterFirstFactor(user: { id: string; role: Role; email: string; firstName: string; phone: string | null }, meta: RequestMeta, method: 'password' | 'google') {
    if (mfaRequiredFor(user.role)) {
      // Administrators: second step is a one-time code sent to their email (and phone, when SMS is configured).
      return this.startOtp(user, meta);
    }
    await this.audit.record({ actorId: user.id, actorRole: user.role, action: 'auth.login', metadata: { method }, ip: meta.ip, userAgent: meta.userAgent });
    return this.issue(user.id, meta, true);
  }

  private googleClient?: OAuth2Client;

  /**
   * "Sign in with Google" — first factor instead of the password, for an EXISTING account only
   * (it never creates one). Google's ID token is verified here: signature, audience (our client id),
   * issuer, expiry, and a verified email address. The account is matched on that email. Lockouts and
   * account status apply exactly as for a password; administrators still need the emailed code afterwards.
   */
  /**
   * Verifies a Google Identity Services ID token: signature, audience (our client id), issuer, expiry
   * and a verified email address. Returns the (lower-cased) email and the names Google holds.
   */
  private async verifyGoogle(credential: string, meta: RequestMeta) {
    const clientId = env().GOOGLE_CLIENT_ID;
    if (!clientId) throw new HttpException({ code: 'GOOGLE_NOT_CONFIGURED', message: 'Google sign-in isn’t set up for this clinic.' }, HttpStatus.SERVICE_UNAVAILABLE);
    this.googleClient ??= new OAuth2Client(clientId);
    try {
      const ticket = await this.googleClient.verifyIdToken({ idToken: credential, audience: clientId });
      const p = ticket.getPayload();
      if (p?.email && p.email_verified && (p.iss === 'accounts.google.com' || p.iss === 'https://accounts.google.com')) {
        return { email: p.email.toLowerCase(), givenName: p.given_name, familyName: p.family_name };
      }
    } catch {
      // fall through
    }
    await this.audit.record({ action: 'auth.login.failed', metadata: { method: 'google', reason: 'invalid_google_token' }, ip: meta.ip, userAgent: meta.userAgent });
    throw new UnauthorizedException('Google sign-in didn’t work. Please try again.');
  }

  async loginWithGoogle(credential: string, meta: RequestMeta) {
    const { email } = await this.verifyGoogle(credential, meta);
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      await this.audit.record({ action: 'auth.login.failed', metadata: { method: 'google', reason: 'no_account' }, ip: meta.ip, userAgent: meta.userAgent });
      throw new HttpException(
        { code: 'GOOGLE_NO_ACCOUNT', message: 'No account uses this Google address. New patients can create one with “Sign up with Google”; staff, ask the clinic to invite this address.' },
        HttpStatus.UNAUTHORIZED,
      );
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new HttpException({ code: 'ACCOUNT_LOCKED', message: `Too many attempts. Try again after ${LOCK_MINUTES} minutes or ask the clinic to unlock your account.` }, HttpStatus.LOCKED);
    }
    if (user.status !== 'ACTIVE') throw new ForbiddenException('This account is not active. Contact the clinic.');
    return this.afterFirstFactor(user, meta, 'google');
  }

  // ── One-time sign-in codes ───────────────────────────────────────────────

  private otpKey(challengeId: string) {
    return `otp:${challengeId}`;
  }
  private otpHash(challengeId: string, code: string) {
    return createHash('sha256').update(`${challengeId}:${code}`).digest('hex');
  }

  /**
   * Generate a 6-digit code (stored only as a hash, 10 minutes, single use) and send it.
   * Development without an email provider: the code is printed in the API console,
   * clearly labelled — never in production.
   */
  private async sendOtp(user: { id: string; email: string; phone: string | null; firstName: string; role: Role }, challengeId: string, meta: RequestMeta) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.redis.set(this.otpKey(challengeId), JSON.stringify({ uid: user.id, hash: this.otpHash(challengeId, code), attempts: 0 }), 'EX', OTP_TTL_SECONDS);

    const data = { firstName: user.firstName, code, minutes: String(OTP_TTL_SECONDS / 60) };
    const sentTo: string[] = [];
    const attempts: Promise<void>[] = [
      this.emailProvider.send(user.email, 'login_code', data).then((r) => {
        if (!r.skipped) sentTo.push(maskEmail(user.email));
      }),
    ];
    if (user.phone) {
      attempts.push(
        this.smsProvider.send(user.phone, 'login_code', data).then((r) => {
          if (!r.skipped) sentTo.push(maskPhone(user.phone!));
        }),
      );
    }
    const results = await Promise.allSettled(attempts);
    for (const r of results) if (r.status === 'rejected') this.logger.warn(`Sign-in code delivery failed: ${String(r.reason)}`);

    const e = env();
    if (!sentTo.length) {
      if (e.NODE_ENV === 'production') {
        await this.redis.del(this.otpKey(challengeId));
        throw new HttpException({ code: 'OTP_NOT_SENT', message: 'We couldn’t send your sign-in code. Please contact your administrator.' }, HttpStatus.SERVICE_UNAVAILABLE);
      }
      this.logger.warn(`[DEV ONLY — no email/SMS provider configured] Sign-in code for ${maskEmail(user.email)}: ${code}`);
      sentTo.push('the API console (development mode)');
    }
    await this.audit.record({ actorId: user.id, actorRole: user.role, action: 'auth.otp.sent', metadata: { channels: sentTo.length }, ip: meta.ip, userAgent: meta.userAgent });
    return sentTo;
  }

  private async startOtp(user: { id: string; email: string; phone: string | null; firstName: string; role: Role }, meta: RequestMeta) {
    const challengeId = randomUUID();
    const sentTo = await this.sendOtp(user, challengeId, meta);
    await this.redis.set(`otp-cooldown:${user.id}`, '1', 'EX', OTP_RESEND_SECONDS);
    return { mfaRequired: true as const, method: 'otp' as const, mfaToken: this.tokens.signMfaChallenge(user.id, challengeId), sentTo, expiresInSeconds: OTP_TTL_SECONDS };
  }

  async resendOtp(mfaToken: string, meta: RequestMeta) {
    const { userId, challengeId } = await this.tokens.verifyMfaChallenge(mfaToken);
    if (!(await this.redis.get(this.otpKey(challengeId)))) throw new UnauthorizedException('Your sign-in attempt expired. Please sign in again.');
    const free = await this.redis.set(`otp-cooldown:${userId}`, '1', 'EX', OTP_RESEND_SECONDS, 'NX');
    if (free !== 'OK') throw new HttpException({ code: 'OTP_COOLDOWN', message: `Please wait ${OTP_RESEND_SECONDS} seconds before requesting a new code.` }, HttpStatus.TOO_MANY_REQUESTS);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const sentTo = await this.sendOtp(user, challengeId, meta);
    return { sentTo, expiresInSeconds: OTP_TTL_SECONDS };
  }

  async verifyMfa(mfaToken: string, code: string, meta: RequestMeta): Promise<SessionResult> {
    const { userId, challengeId } = await this.tokens.verifyMfaChallenge(mfaToken);
    const key = this.otpKey(challengeId);
    const raw = await this.redis.get(key);
    if (!raw) throw new UnauthorizedException('This code has expired. Please sign in again.');
    const state = JSON.parse(raw) as { uid: string; hash: string; attempts: number };
    if (state.uid !== userId) throw new UnauthorizedException();

    const attempts = state.attempts + 1;
    const clean = code.replace(/\s/g, '');
    const ok = /^\d{6}$/.test(clean) && timingSafeEqual(Buffer.from(this.otpHash(challengeId, clean)), Buffer.from(state.hash));
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!ok) {
      await this.audit.record({ actorId: user.id, actorRole: user.role, action: 'auth.otp.failed', metadata: { attempts }, ip: meta.ip, userAgent: meta.userAgent });
      if (attempts >= OTP_MAX_ATTEMPTS) {
        await this.redis.del(key);
        throw new HttpException({ code: 'OTP_LOCKED', message: 'Too many incorrect codes. Please sign in again.' }, HttpStatus.TOO_MANY_REQUESTS);
      }
      const ttl = await this.redis.pttl(key);
      if (ttl > 0) await this.redis.set(key, JSON.stringify({ ...state, attempts }), 'PX', ttl);
      throw new UnauthorizedException(`That code didn’t match. ${OTP_MAX_ATTEMPTS - attempts} attempt${OTP_MAX_ATTEMPTS - attempts === 1 ? '' : 's'} left.`);
    }
    await this.redis.del(key); // single use
    if (user.status !== 'ACTIVE') throw new ForbiddenException('This account is not active. Contact the clinic.');
    await this.audit.record({ actorId: user.id, actorRole: user.role, action: 'auth.login', metadata: { otp: true }, ip: meta.ip, userAgent: meta.userAgent });
    return this.issue(user.id, meta, true);
  }

  /**
   * "Sign up with Google": a new patient account whose email is the one Google verified. If that
   * email already belongs to a patient, they are simply signed in; staff accounts are pointed to the
   * staff sign-in. The account gets an unusable random password: the patient signs in with Google
   * (or sets a password later with "Forgot password?").
   */
  async registerPatientWithGoogle(input: GoogleRegisterInput, meta: RequestMeta) {
    const { email } = await this.verifyGoogle(input.credential, meta);
    const existing = await this.prisma.user.findUnique({ where: { email }, select: { role: true } });
    if (existing) {
      if (existing.role !== 'PATIENT') throw new ConflictException('This Google address belongs to a staff account. Please sign in on the staff sign-in page.');
      return this.loginWithGoogle(input.credential, meta);
    }
    const { credential: _credential, ...details } = input;
    return this.registerPatient({ ...details, email, password: `${randomBytes(24).toString('base64url')}Aa1` }, meta);
  }

  async registerPatient(input: RegisterPatientInput, meta: RequestMeta): Promise<SessionResult> {
    const exists = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (exists) throw new ConflictException('We couldn’t create an account with these details. If you already have one, sign in or reset your password.');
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
        where: { userId: null, deletedAt: null, OR: [{ email: input.email }, { phone: input.phone }, ...(normalizePhone(input.phone) ? [{ phoneE164: normalizePhone(input.phone) }] : [])] },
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
              phone: normalizePhone(input.phone) ?? input.phone,
              phoneE164: normalizePhone(input.phone),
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
