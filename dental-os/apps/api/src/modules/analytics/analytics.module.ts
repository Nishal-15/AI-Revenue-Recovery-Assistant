import { Controller, Get, Inject, Module, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { addDaysISO, localDateISO } from '@aesthetiq/shared';
import type Redis from 'ioredis';
import { z } from 'zod';
import { RequirePermissions } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { env } from '../../config/env';
import { REDIS } from '../../redis/redis.module';
import { AnalyticsService } from './analytics.service';

const query = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional(), fresh: z.coerce.boolean().default(false) });

@ApiTags('analytics')
@ApiBearerAuth()
@Controller('analytics')
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  @Get('dashboard')
  @RequirePermissions('analytics:read')
  async dashboard(@Query(new ZodPipe(query)) q: z.infer<typeof query>) {
    const today = localDateISO(new Date(), env().CLINIC_TIMEZONE);
    const to = q.to ?? today;
    const from = q.from ?? addDaysISO(to, -29);
    const key = `analytics:dashboard:${from}:${to}`;
    if (!q.fresh) {
      const cached = await this.redis.get(key);
      if (cached) return JSON.parse(cached);
    }
    const data = await this.analytics.dashboard(from, to);
    // Short TTL: the dashboard also carries live counters (today, pending, outstanding).
    await this.redis.set(key, JSON.stringify(data), 'EX', 60);
    return data;
  }
}

@Module({ controllers: [AnalyticsController], providers: [AnalyticsService] })
export class AnalyticsModule {}
