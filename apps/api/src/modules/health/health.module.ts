import { Controller, Get, Headers, Inject, Module, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type Redis from 'ioredis';
import { Public } from '../../common/decorators';
import { timingSafeEqual } from 'node:crypto';
import { env, redisEnabled } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { REDIS } from '../../redis/redis.module';

const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

@ApiTags('health')
@Controller('health')
@SkipThrottle()
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Liveness: the process is up (used by the container orchestrator). */
  @Get('live')
  @Public()
  live() {
    return { status: 'ok' };
  }

  /**
   * Readiness: database reachable and migrated, Redis reachable (or in-memory in dev).
   * Returns 503 with details when anything is wrong. Never exposes credentials.
   */
  @Get('ready')
  @Public()
  async ready(@Headers('x-health-token') token?: string) {
    const started = Date.now();
    const db = await this.prisma.$queryRaw<{ version: string }[]>`SELECT current_setting('server_version') AS version`
      .then((r) => ({ ok: true, latencyMs: Date.now() - started, postgres: r[0]?.version }))
      .catch(() => ({ ok: false as const }));
    const migrations = db.ok
      ? await this.prisma
          .$queryRaw<{ applied: bigint; failed: bigint }[]>`
            SELECT count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) AS applied,
                   count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL) AS failed
            FROM _prisma_migrations`
          .then((r) => ({ applied: Number(r[0]?.applied ?? 0), failed: Number(r[0]?.failed ?? 0) }))
          .catch(() => ({ applied: 0, failed: 0, error: 'migrations table missing — run npm run db:migrate' }))
      : undefined;
    const redisOk = await this.redis.ping().then(() => true).catch(() => false);
    const body = {
      status: db.ok && redisOk && !migrations?.failed && !('error' in (migrations ?? {})) ? 'ok' : 'degraded',
      database: { ...db, migrations },
      redis: { ok: redisOk, mode: redisEnabled() ? 'redis' : 'in-memory (development)' },
      version: process.env.APP_VERSION ?? 'dev',
    };
    // Production: anonymous callers (load balancers, uptime monitors) only learn ok/degraded.
    const e = env();
    const detailed = e.NODE_ENV !== 'production' || (!!e.HEALTH_TOKEN && !!token && safeEqual(token, e.HEALTH_TOKEN));
    const out = detailed ? body : { status: body.status };
    if (body.status !== 'ok') throw new ServiceUnavailableException(out);
    return out;
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
