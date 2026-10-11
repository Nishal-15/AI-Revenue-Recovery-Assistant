import { Controller, Get, Inject, Injectable, Logger, MessageEvent, NotFoundException, OnModuleDestroy, Param, Post, Query, Sse } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Role } from '@prisma/client';
import type Redis from 'ioredis';
import { filter, interval, map, merge, Observable, Subject, takeUntil, timer } from 'rxjs';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { CurrentUser } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { PrismaService } from '../../prisma/prisma.service';
import { REDIS } from '../../redis/redis.module';

export interface InboxItem {
  type: string;
  title: string;
  body?: string;
  link?: string;
  /** one notification per (event, user): the user id is appended */
  dedupeKey?: string;
}

const CHANNEL = (userId: string) => `inbox:${userId}`;

/**
 * Persistent in-app notifications. The database row is written FIRST; the live stream is
 * only a nudge, so nothing is lost when a user is offline. Titles/bodies avoid clinical detail
 * (no diagnoses or notes) because they may be shown on shared screens.
 */
@Injectable()
export class InboxService {
  private readonly logger = new Logger(InboxService.name);
  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async notifyUser(userId: string | null | undefined, item: InboxItem) {
    if (!userId) return null;
    try {
      const data = { userId, type: item.type, title: item.title, body: item.body, link: item.link, dedupeKey: item.dedupeKey ? `${item.dedupeKey}:${userId}` : undefined };
      let row;
      if (data.dedupeKey) {
        // ON CONFLICT DO NOTHING: the same event never creates a second notification.
        const res = await this.prisma.inAppNotification.createMany({ data: [data], skipDuplicates: true });
        if (!res.count) return null;
        row = await this.prisma.inAppNotification.findUniqueOrThrow({ where: { dedupeKey: data.dedupeKey } });
      } else {
        row = await this.prisma.inAppNotification.create({ data });
      }
      await this.redis.publish(CHANNEL(userId), JSON.stringify({ id: row.id, type: row.type, title: row.title, createdAt: row.createdAt })).catch(() => undefined);
      return row;
    } catch (err) {
      this.logger.error(`In-app notification failed for ${userId}: ${String(err)}`);
      return null;
    }
  }

  /** Notify every ACTIVE user holding one of the roles (e.g. Super Admins). */
  async notifyRoles(roles: Role[], item: InboxItem) {
    const users = await this.prisma.user.findMany({ where: { role: { in: roles }, status: 'ACTIVE' }, select: { id: true } });
    await Promise.all(users.map((u) => this.notifyUser(u.id, item)));
  }

  list(userId: string, take: number, before?: string) {
    return this.prisma.inAppNotification.findMany({
      where: { userId, ...(before ? { createdAt: { lt: new Date(before) } } : {}) },
      orderBy: { createdAt: 'desc' },
      take,
      select: { id: true, type: true, title: true, body: true, link: true, readAt: true, createdAt: true },
    });
  }

  unread(userId: string) {
    return this.prisma.inAppNotification.count({ where: { userId, readAt: null } });
  }

  async markRead(userId: string, id: string) {
    // Scoped by user id: another user's notification id simply isn't found.
    const res = await this.prisma.inAppNotification.updateMany({ where: { id, userId, readAt: null }, data: { readAt: new Date() } });
    if (!res.count && !(await this.prisma.inAppNotification.count({ where: { id, userId } }))) throw new NotFoundException();
    return { ok: true };
  }

  async markAllRead(userId: string) {
    const res = await this.prisma.inAppNotification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
    return { updated: res.count };
  }
}

const listQuery = z.object({ take: z.coerce.number().int().min(1).max(100).default(30), before: z.iso.datetime().optional() });

/** Any signed-in user: their own notifications only (user id from the session, never from the request). */
@ApiTags('inbox')
@ApiBearerAuth()
@Controller('inbox')
export class InboxController implements OnModuleDestroy {
  private readonly events = new Subject<{ userId: string; payload: unknown }>();
  private readonly sub: Redis;

  constructor(
    private readonly inbox: InboxService,
    @Inject(REDIS) redis: Redis,
  ) {
    this.sub = redis.duplicate();
    void this.sub.psubscribe('inbox:*');
    this.sub.on('pmessage', (_pattern, channel: string, message: string) => {
      try {
        this.events.next({ userId: channel.slice('inbox:'.length), payload: JSON.parse(message) });
      } catch {
        /* ignore malformed */
      }
    });
  }

  @Get()
  list(@Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>, @CurrentUser() user: AuthUser) {
    return this.inbox.list(user.id, q.take, q.before);
  }

  @Get('unread-count')
  @SkipThrottle()
  async unread(@CurrentUser() user: AuthUser) {
    return { unread: await this.inbox.unread(user.id) };
  }

  @Post('read-all')
  readAll(@CurrentUser() user: AuthUser) {
    return this.inbox.markAllRead(user.id);
  }

  @Post(':id/read')
  read(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.inbox.markRead(user.id, id);
  }

  /**
   * Live stream for the signed-in user only. Closes after 14 minutes so the client reconnects
   * with a fresh access token (a revoked user stops receiving events within minutes).
   */
  @Sse('stream')
  @SkipThrottle()
  stream(@CurrentUser() user: AuthUser): Observable<MessageEvent> {
    const own = this.events.pipe(
      filter((e) => e.userId === user.id),
      map((e) => ({ type: 'inbox', data: e.payload }) as MessageEvent),
    );
    const heartbeat = interval(25_000).pipe(map(() => ({ type: 'ping', data: {} }) as MessageEvent));
    return merge(own, heartbeat).pipe(takeUntil(timer(14 * 60_000)));
  }

  async onModuleDestroy() {
    await this.sub.quit().catch(() => undefined);
  }
}
