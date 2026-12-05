import { Global, Injectable, Logger, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

/** Hide credentials when echoing a connection string in logs. */
export function maskDatabaseUrl(url = process.env.DATABASE_URL ?? ''): string {
  try {
    const u = new URL(url);
    if (u.password) u.password = '****';
    return `${u.protocol}//${u.username}${u.password ? ':****' : ''}@${u.host}${u.pathname}`;
  } catch {
    return '(unparseable DATABASE_URL)';
  }
}

/**
 * Supabase's pooler allows only a fixed number of clients (15 on small projects). Prisma's default
 * pool (CPU count × 2 + 1) can exceed that and make requests wait until they time out
 * ("Timed out fetching a new connection from the connection pool").
 */
export function poolAdvice(url: string): string | null {
  try {
    const u = new URL(url);
    if (!u.hostname.endsWith('pooler.supabase.com')) return null;
    const tips: string[] = [];
    if (!u.searchParams.get('connection_limit')) tips.push('add connection_limit=5');
    if (u.port === '6543') tips.push('use the session pooler (port 5432, without pgbouncer=true) for this long-running server');
    return tips.length ? `DATABASE_URL: ${tips.join('; ')} (docs/07-setup-windows.md → Database connection)` : null;
  } catch {
    return null;
  }
}

/** Human-readable cause for the most common connection failures. */
function explain(err: unknown): string {
  if (err instanceof Prisma.PrismaClientInitializationError) {
    switch (err.errorCode) {
      case 'P1000':
        return 'authentication failed — check the username/password in DATABASE_URL';
      case 'P1001':
        return 'database server unreachable — check host/port, internet access, and that the database is running';
      case 'P1003':
        return 'database does not exist — create it or fix the database name in DATABASE_URL';
      case 'P1011':
        return 'TLS error — hosted databases need ?sslmode=require at the end of DATABASE_URL';
      case 'P1013':
        return 'DATABASE_URL is not a valid PostgreSQL connection string';
    }
  }
  return err instanceof Error ? err.message.split('\n').filter(Boolean).pop() ?? err.message : String(err);
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Database');

  constructor() {
    super({
      log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
      // Prisma's 2-second default for getting a connection is too tight over a hosted pooler.
      transactionOptions: { maxWait: 10_000, timeout: 15_000 },
    });
  }

  /** Connects with a few retries (hosted databases may be waking from auto-suspend). */
  async onModuleInit() {
    const attempts = 4;
    for (let i = 1; i <= attempts; i++) {
      try {
        await this.$connect();
        await this.$queryRaw`SELECT 1`;
        this.logger.log(`Connected to ${maskDatabaseUrl()}`);
        const advice = poolAdvice(process.env.DATABASE_URL ?? '');
        if (advice) this.logger.warn(advice);
        return;
      } catch (err) {
        const reason = explain(err);
        if (i === attempts) {
          this.logger.error(`Could not connect to ${maskDatabaseUrl()}: ${reason}`);
          throw new Error(`Database connection failed: ${reason}`);
        }
        this.logger.warn(`Database connection attempt ${i}/${attempts} failed (${reason}); retrying…`);
        await new Promise((r) => setTimeout(r, 1500 * i));
      }
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}

@Global()
@Module({ providers: [PrismaService], exports: [PrismaService] })
export class PrismaModule {}
