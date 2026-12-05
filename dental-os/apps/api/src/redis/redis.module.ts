import { Global, Inject, Injectable, Logger, Module, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { env, redisEnabled } from '../config/env';

export const REDIS = Symbol('REDIS');

/**
 * Webhook replay protection. Signatures prove a call came from the provider; this proves each
 * delivery is acted on once. The provider's own event/message id is remembered (SET NX) for longer
 * than the provider retries, so a captured and re-sent request, or a provider retry, changes nothing
 * the second time.
 */
@Injectable()
export class WebhookReplayGuard {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** True the first time `source:id` is seen within `ttlSeconds`; false for any repeat. */
  async firstDelivery(source: string, id: string, ttlSeconds = 7 * 86_400): Promise<boolean> {
    if (!id) return true; // nothing to key on: the handler's own idempotency applies
    const fresh = await this.redis.set(`webhook:${source}:${id.slice(0, 200)}`, '1', 'EX', ttlSeconds, 'NX');
    return fresh === 'OK';
  }
}

/**
 * Short distributed locks (SET NX PX) — used to serialise booking writes for a
 * doctor/day so two patients racing for the same slot can't both pass the
 * availability check. Postgres' exclusion constraint is the final backstop.
 */
@Injectable()
export class LockService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async withLock<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
    const token = randomUUID();
    const lockKey = `lock:${key}`;
    const deadline = Date.now() + ttlMs;
    while (!(await this.redis.set(lockKey, token, 'PX', ttlMs, 'NX'))) {
      if (Date.now() > deadline) throw new Error(`Timed out acquiring lock ${key}`);
      await new Promise((r) => setTimeout(r, 50));
    }
    try {
      return await fn();
    } finally {
      // release only if we still own it
      await this.redis.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
        1,
        lockKey,
        token,
      );
    }
  }
}

@Injectable()
class RedisLifecycle implements OnModuleDestroy {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}
  async onModuleDestroy() {
    await this.redis.quit();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: REDIS,
      useFactory: (): Redis => {
        if (redisEnabled()) return new Redis(env().REDIS_URL!, { maxRetriesPerRequest: null, lazyConnect: false });
        new Logger('Redis').warn(
          'REDIS_URL is not set — using an in-memory Redis. Fine for local development on one process; ' +
            'rate limits, slot holds and locks are not shared and the delayed-job queue is disabled.',
        );
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const RedisMock = require('ioredis-mock') as typeof Redis;
        return new RedisMock();
      },
    },
    LockService,
    WebhookReplayGuard,
    RedisLifecycle,
  ],
  exports: [REDIS, LockService, WebhookReplayGuard],
})
export class RedisModule {}
