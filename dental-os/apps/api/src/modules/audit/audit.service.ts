import { Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma, Role } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';

export interface AuditEntry {
  actorId?: string | null;
  actorRole?: Role | null;
  action: string;
  entityType?: string;
  entityId?: string;
  patientId?: string;
  ip?: string;
  userAgent?: string;
  requestId?: string;
  metadata?: Record<string, unknown>;
}

const GENESIS = 'GENESIS';

/** Emitted after every audit entry is written (the security monitor listens). */
export const AUDIT_RECORDED = 'audit.recorded';

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`)
    .join(',')}}`;
}

/**
 * Append-only, hash-chained audit trail.
 * hash_n = sha256(hash_{n-1} ‖ canonical(entry_n)). A Postgres trigger rejects
 * UPDATE/DELETE, and verify() re-walks the chain to detect any tampering
 * performed with superuser access.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private digest(prevHash: string, entry: AuditEntry, createdAt: Date): string {
    return createHash('sha256')
      .update(prevHash)
      .update(canonical({ ...entry, createdAt: createdAt.toISOString() }))
      .digest('hex');
  }

  /**
   * Appends go one at a time within this process. Each append waits for the cluster-wide chain lock
   * inside a transaction; letting every request do that at once made each waiting request hold a
   * database connection, which on a slow link drained the pool for everything else (sign-ins timed
   * out). Queued here, the audit log never uses more than one connection per API instance.
   */
  private queue: Promise<void> = Promise.resolve();

  record(entry: AuditEntry): Promise<void> {
    const next = this.queue.then(() => this.append(entry));
    this.queue = next;
    return next;
  }

  private async append(entry: AuditEntry): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        // Serialise chain appends cluster-wide. The previous hash must be read in a NEW statement after
        // the lock is held: a statement's snapshot is taken before it waits, so reading it in the same
        // statement could miss a row another instance committed meanwhile and fork the chain.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(724001)`;
        const last = await tx.auditLog.findFirst({ orderBy: { id: 'desc' }, select: { hash: true } });
        const prevHash = last?.hash ?? GENESIS;
        const createdAt = new Date();
        const normalized: AuditEntry = { ...entry, actorId: entry.actorId ?? null, actorRole: entry.actorRole ?? null };
        await tx.auditLog.create({
          data: {
            actorId: normalized.actorId,
            actorRole: normalized.actorRole,
            action: entry.action,
            entityType: entry.entityType,
            entityId: entry.entityId,
            patientId: entry.patientId,
            ip: entry.ip,
            userAgent: entry.userAgent,
            requestId: entry.requestId,
            metadata: (entry.metadata as Prisma.InputJsonValue) ?? undefined,
            prevHash,
            hash: this.digest(prevHash, normalized, createdAt),
            createdAt,
          },
        });
        // Generous limits: another API instance may hold the chain lock briefly, and the link may be slow.
      }, { maxWait: 15_000, timeout: 20_000 });
      this.events?.emit(AUDIT_RECORDED, entry);
    } catch (err) {
      // Never swallow silently: an audit failure is an operational alert.
      this.logger.error(`AUDIT WRITE FAILED action=${entry.action}`, err instanceof Error ? err.stack : String(err));
    }
  }

  async verify(batchSize = 2000): Promise<{ ok: boolean; checked: number; brokenAtId?: string }> {
    let prevHash = GENESIS;
    let cursor: bigint | undefined;
    let checked = 0;
    for (;;) {
      const rows = await this.prisma.auditLog.findMany({
        take: batchSize,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        orderBy: { id: 'asc' },
      });
      if (rows.length === 0) break;
      for (const r of rows) {
        const entry: AuditEntry = {
          actorId: r.actorId,
          actorRole: r.actorRole,
          action: r.action,
          entityType: r.entityType ?? undefined,
          entityId: r.entityId ?? undefined,
          patientId: r.patientId ?? undefined,
          ip: r.ip ?? undefined,
          userAgent: r.userAgent ?? undefined,
          requestId: r.requestId ?? undefined,
          metadata: (r.metadata as Record<string, unknown>) ?? undefined,
        };
        if (r.prevHash !== prevHash || this.digest(prevHash, entry, r.createdAt) !== r.hash) {
          return { ok: false, checked, brokenAtId: r.id.toString() };
        }
        prevHash = r.hash;
        checked++;
      }
      cursor = rows[rows.length - 1].id;
    }
    return { ok: true, checked };
  }

  async list(filter: { patientId?: string; actorId?: string; action?: string; page: number; pageSize: number }) {
    const where: Prisma.AuditLogWhereInput = {
      patientId: filter.patientId,
      actorId: filter.actorId,
      action: filter.action ? { startsWith: filter.action } : undefined,
    };
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (filter.page - 1) * filter.pageSize,
        take: filter.pageSize,
        include: { actor: { select: { firstName: true, lastName: true, email: true } } },
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return { items: items.map((i) => ({ ...i, id: i.id.toString() })), total };
  }
}
