import type { RedisOptions } from 'ioredis';
import { env } from './env';

/** BullMQ connection options from REDIS_URL (supports rediss:// TLS for ElastiCache in-transit encryption). */
export function bullConnection(): RedisOptions {
  const u = new URL(env().REDIS_URL ?? 'redis://localhost:6379');
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    username: u.username || undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined,
    db: u.pathname && u.pathname !== '/' ? Number(u.pathname.slice(1)) : undefined,
    tls: u.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}
