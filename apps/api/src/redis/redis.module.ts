import { Global, Inject, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { env } from '../config/env';

export const REDIS = Symbol('REDIS');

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
      useFactory: () => new Redis(env().REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: false }),
    },
    LockService,
    RedisLifecycle,
  ],
  exports: [REDIS, LockService],
})
export class RedisModule {}
