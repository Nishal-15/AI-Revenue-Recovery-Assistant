import { Controller, Get, Inject, Module, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type Redis from 'ioredis';
import { Public } from '../../common/decorators';
import { PrismaService } from '../../prisma/prisma.service';
import { REDIS } from '../../redis/redis.module';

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

  /** Readiness: dependencies reachable (used by the load balancer). */
  @Get('ready')
  @Public()
  async ready() {
    const checks = await Promise.allSettled([this.prisma.$queryRaw`SELECT 1`, this.redis.ping()]);
    const [db, cache] = checks.map((c) => c.status === 'fulfilled');
    if (!db || !cache) throw new ServiceUnavailableException({ db, redis: cache });
    return { status: 'ok', db, redis: cache, version: process.env.APP_VERSION ?? 'dev' };
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
