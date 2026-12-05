import { HttpException, HttpStatus, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type Redis from 'ioredis';
import { revokedBeforeKey, revokedSessionKey } from '../../common/guards';
import { REDIS } from '../../redis/redis.module';
import { JwtService } from '@nestjs/jwt';
import type { Role } from '@aesthetiq/shared';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { env } from '../../config/env';
import type { AccessTokenClaims, RequestMeta } from '../../common/auth-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export interface TokenSubject {
  id: string;
  role: Role;
  patientId?: string | null;
  doctorId?: string | null;
}

/**
 * Access tokens: HS256 JWT, 15 minutes, held in memory by the browser.
 * Refresh tokens: 384-bit opaque random, stored only as sha256, delivered in an
 * HttpOnly+Secure+SameSite=Strict cookie scoped to /api/v1/auth. Every refresh
 * rotates the token; presenting an already-rotated token revokes the whole
 * family (stolen-token reuse detection).
 */
@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  signAccess(subject: TokenSubject, sessionId: string, mfa: boolean): string {
    const claims: AccessTokenClaims = {
      sub: subject.id,
      role: subject.role,
      pid: subject.patientId ?? undefined,
      did: subject.doctorId ?? undefined,
      sid: sessionId,
      mfa,
      ims: Date.now(),
    };
    return this.jwt.sign(claims, {
      secret: env().JWT_ACCESS_SECRET,
      expiresIn: env().JWT_ACCESS_TTL_SECONDS,
      algorithm: 'HS256',
      issuer: 'aesthetiq-api',
      audience: 'aesthetiq',
    });
  }

  /** Short-lived token identifying a pending sign-in (password OK, one-time code not yet verified). */
  signMfaChallenge(userId: string, challengeId: string): string {
    return this.jwt.sign(
      { sub: userId, cid: challengeId, purpose: 'otp' },
      { secret: env().JWT_MFA_SECRET, expiresIn: 600, algorithm: 'HS256', issuer: 'aesthetiq-api' },
    );
  }

  async verifyMfaChallenge(token: string): Promise<{ userId: string; challengeId: string }> {
    try {
      const p = await this.jwt.verifyAsync<{ sub: string; cid: string; purpose: string }>(token, {
        secret: env().JWT_MFA_SECRET,
        algorithms: ['HS256'],
        issuer: 'aesthetiq-api',
      });
      if (p.purpose !== 'otp' || !p.cid) throw new Error();
      return { userId: p.sub, challengeId: p.cid };
    } catch {
      throw new UnauthorizedException('Your sign-in attempt expired. Please sign in again.');
    }
  }

  /** Absolute session lifetime from sign-in: shorter for staff. */
  sessionLifetimeMs(role: string) {
    const e = env();
    return role === 'PATIENT' ? e.REFRESH_TTL_DAYS * 86_400_000 : e.STAFF_SESSION_HOURS * 3_600_000;
  }

  async createSession(userId: string, meta: RequestMeta, familyId: string = randomUUID(), mfaVerified = false, expiresAt?: Date) {
    if (!expiresAt) {
      const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true } });
      expiresAt = new Date(Date.now() + this.sessionLifetimeMs(user.role));
    }
    const refreshToken = randomBytes(48).toString('base64url');
    const session = await this.prisma.session.create({
      data: {
        userId,
        familyId,
        tokenHash: sha256(refreshToken),
        ip: meta.ip,
        userAgent: meta.userAgent,
        mfaVerified,
        expiresAt,
      },
    });
    return { session, refreshToken };
  }

  async rotate(refreshToken: string, meta: RequestMeta) {
    const existing = await this.prisma.session.findUnique({
      where: { tokenHash: sha256(refreshToken) },
      include: { user: { include: { patient: { select: { id: true } }, doctor: { select: { id: true } } } } },
    });
    if (!existing || existing.expiresAt < new Date()) throw new UnauthorizedException('Session expired');

    if (existing.revokedAt) throw new UnauthorizedException('Session ended');

    if (existing.rotatedAt) {
      // Two tabs refreshing at once → benign race; tell the client to retry with the new cookie.
      if (Date.now() - existing.rotatedAt.getTime() < 15_000) {
        throw new HttpException({ code: 'REFRESH_RACE', message: 'Retry' }, HttpStatus.CONFLICT);
      }
      await this.revokeFamily(existing.familyId);
      await this.audit.record({
        actorId: existing.userId,
        action: 'auth.refresh.reuse_detected',
        entityType: 'Session',
        entityId: existing.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      throw new UnauthorizedException('Session ended for your security. Please sign in again.');
    }

    const user = existing.user;
    if (user.status !== 'ACTIVE') throw new UnauthorizedException('Account disabled');

    await this.prisma.session.update({ where: { id: existing.id }, data: { rotatedAt: new Date() } });
    // Rotation keeps the original expiry: refreshing never extends a session beyond its absolute lifetime.
    const { session, refreshToken: next } = await this.createSession(user.id, meta, existing.familyId, existing.mfaVerified, existing.expiresAt);
    const subject: TokenSubject = { id: user.id, role: user.role, patientId: user.patient?.id, doctorId: user.doctor?.id };
    const mfaOk = user.role === 'PATIENT' || existing.mfaVerified;
    return { accessToken: this.signAccess(subject, session.familyId, mfaOk), refreshToken: next, user, expiresAt: session.expiresAt };
  }

  async revokeFamily(familyId: string) {
    await this.prisma.session.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });
    // The session's access tokens (sid = family id) stop working now, not when they expire.
    await this.redis.set(revokedSessionKey(familyId), '1', 'EX', env().JWT_ACCESS_TTL_SECONDS + 60);
  }

  async revokeAllForUser(userId: string) {
    await this.prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    // Also cut off access tokens already issued (they would otherwise live up to JWT_ACCESS_TTL_SECONDS).
    await this.redis.set(revokedBeforeKey(userId), String(Date.now()), 'EX', env().JWT_ACCESS_TTL_SECONDS + 60);
  }
}
