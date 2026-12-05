import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ThrottlerGuard } from '@nestjs/throttler';
import { JwtService } from '@nestjs/jwt';
import { canAll, mfaRequiredFor, type Permission } from '@aesthetiq/shared';
import type { Request } from 'express';
import type Redis from 'ioredis';
import { env } from '../config/env';
import type { AccessTokenClaims, AuthUser } from './auth-user';
import { ALLOW_MFA_PENDING, IS_PUBLIC, PERMISSIONS_KEY } from './decorators';
import { REDIS } from '../redis/redis.module';

/** Redis key: access tokens issued at or before this time (ms) are no longer accepted for the user. */
export const revokedBeforeKey = (userId: string) => `auth:revoked-before:${userId}`;
/** A signed-out (or stolen-and-revoked) session: its access tokens stop working at once. */
export const revokedSessionKey = (sessionId: string) => `auth:revoked-session:${sessionId}`;

/**
 * Global authentication guard. Verifies the bearer access token (HS256, 15 min)
 * and blocks staff who haven't satisfied MFA from everything except enrolment.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    @Optional() @Inject(REDIS) private readonly redis?: Redis,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets);
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const header = req.get('authorization');
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;

    if (!token) {
      if (isPublic) return true;
      throw new UnauthorizedException('Authentication required');
    }

    let claims: AccessTokenClaims;
    try {
      claims = await this.jwt.verifyAsync<AccessTokenClaims>(token, {
        secret: env().JWT_ACCESS_SECRET,
        algorithms: ['HS256'],
        issuer: 'aesthetiq-api',
        audience: 'aesthetiq',
      });
    } catch {
      if (isPublic) return true; // public routes ignore stale tokens
      throw new UnauthorizedException('Session expired');
    }

    // Role change, suspension, password reset or "sign out everywhere": tokens issued before it stop working at once.
    if (this.redis) {
      const cut = Number(await this.redis.get(revokedBeforeKey(claims.sub)).catch(() => null));
      const issuedMs = claims.ims ?? ((claims as AccessTokenClaims & { iat?: number }).iat ?? 0) * 1000;
      if (cut && issuedMs <= cut) {
        if (isPublic) return true;
        throw new UnauthorizedException('Your access has changed. Please sign in again.');
      }
      if (claims.sid && (await this.redis.exists(revokedSessionKey(claims.sid)).catch(() => 0))) {
        if (isPublic) return true;
        throw new UnauthorizedException('You have signed out. Please sign in again.');
      }
    }

    req.user = {
      id: claims.sub,
      role: claims.role,
      patientId: claims.pid,
      doctorId: claims.did,
      sessionId: claims.sid,
      mfaSatisfied: claims.mfa,
    };

    if (!isPublic && mfaRequiredFor(claims.role) && !claims.mfa) {
      const allowPending = this.reflector.getAllAndOverride<boolean>(ALLOW_MFA_PENDING, targets);
      if (!allowPending) throw new ForbiddenException({ code: 'MFA_ENROLLMENT_REQUIRED', message: 'Set up two-factor authentication to continue' });
    }
    return true;
  }
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Permission[]>(PERMISSIONS_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!required?.length) return true;
    const user = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>().user;
    if (!user) throw new UnauthorizedException();
    if (!canAll(user.role, required)) {
      throw new ForbiddenException('You do not have permission to perform this action');
    }
    return true;
  }
}

/**
 * Rate limits per signed-in user, or per IP address for anonymous requests. Runs after
 * JwtAuthGuard so the user id comes from a verified token: a forged token can neither borrow
 * another person's quota nor escape the IP limit. Route limits are set with @Throttle; the store is
 * Redis (Upstash in production), so limits hold across every API instance.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const user = (req as { user?: AuthUser }).user;
    return user ? `user:${user.id}` : `ip:${(req as { ip?: string }).ip ?? 'unknown'}`;
  }
}
