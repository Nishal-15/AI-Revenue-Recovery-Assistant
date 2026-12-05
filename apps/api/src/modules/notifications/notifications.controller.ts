import {
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Logger,
  MessageEvent,
  OnModuleDestroy,
  Param,
  Post,
  Query,
  Req,
  Sse,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import type Redis from 'ioredis';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Observable, Subject, filter, map } from 'rxjs';
import { z } from 'zod';
import { env } from '../../config/env';
import { Audit, Public, RequirePermissions } from '../../common/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { PrismaService } from '../../prisma/prisma.service';
import { REDIS, WebhookReplayGuard } from '../../redis/redis.module';
import { ADMIN_EVENTS_CHANNEL } from './notifications.constants';
import { NotificationsService, type AdminEvent } from './notifications.service';

const listQuery = z.object({
  status: z.enum(['QUEUED', 'SENDING', 'RETRY_SCHEDULED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'SKIPPED']).optional(),
  channel: z.enum(['WHATSAPP', 'SMS', 'EMAIL', 'IN_APP']).optional(),
  patientId: z.string().optional(),
  take: z.coerce.number().int().min(1).max(200).default(50),
});

@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  @Get()
  @RequirePermissions('notification:send')
  list(@Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.prisma.notification.findMany({
      where: { status: q.status, channel: q.channel, patientId: q.patientId },
      orderBy: { createdAt: 'desc' },
      take: q.take,
      select: {
        id: true, channel: true, template: true, status: true, provider: true, error: true,
        attempts: true, createdAt: true, sentAt: true, deliveredAt: true, patientId: true, appointmentId: true,
      },
    });
  }

  @Post(':id/retry')
  @RequirePermissions('notification:send')
  @Audit({ action: 'notification.retry', entityType: 'Notification', idParam: 'id' })
  retry(@Param('id') id: string) {
    return this.notifications.retry(id);
  }
}

/**
 * WhatsApp Cloud API webhook: delivery receipts and quick-reply buttons
 * ("Confirm" on reminders sets reminderConfirmedAt — a strong no-show signal).
 */
@ApiTags('webhooks')
@Controller('webhooks/whatsapp')
export class WhatsAppWebhookController {
  private readonly logger = new Logger('WhatsAppWebhook');

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly replay: WebhookReplayGuard,
  ) {}

  @Get()
  @Public()
  verify(@Query('hub.mode') mode: string, @Query('hub.verify_token') token: string, @Query('hub.challenge') challenge: string) {
    const expected = env().WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    if (mode === 'subscribe' && expected && token === expected) return challenge;
    throw new ForbiddenException();
  }

  @Post()
  @Public()
  @HttpCode(200)
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  async receive(@Req() req: RawBodyRequest<Request>) {
    const secret = env().WHATSAPP_APP_SECRET;
    const sig = req.get('x-hub-signature-256') ?? '';
    if (!secret || !req.rawBody) throw new ForbiddenException();
    const expected = `sha256=${createHmac('sha256', secret).update(req.rawBody).digest('hex')}`;
    if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      throw new ForbiddenException('Bad signature');
    }

    const body = req.body as WhatsAppWebhook;
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        for (const s of change.value?.statuses ?? []) {
          const status = s.status === 'delivered' ? 'DELIVERED' : s.status === 'read' ? 'READ' : s.status === 'failed' ? 'FAILED' : null;
          if (!status) continue;
          // Each status of a message is applied once, however often Meta (or anyone replaying it) sends it.
          if (!(await this.replay.firstDelivery('whatsapp-status', `${s.id}:${s.status}`))) continue;
          await this.prisma.notification.updateMany({
            where: { providerMessageId: s.id },
            data: {
              status,
              deliveredAt: status === 'DELIVERED' ? new Date(Number(s.timestamp) * 1000) : undefined,
              error: s.errors?.[0]?.title,
            },
          });
        }
        for (const m of change.value?.messages ?? []) {
          const payload = m.button?.payload ?? m.interactive?.button_reply?.id;
          if (!payload) continue;
          if (!(await this.replay.firstDelivery('whatsapp-message', m.id ?? ''))) continue;
          const [action, appointmentId] = payload.split(':');
          if (action === 'CONFIRM' && appointmentId) {
            await this.prisma.appointment.updateMany({
              where: { id: appointmentId, status: 'CONFIRMED' },
              data: { reminderConfirmedAt: new Date() },
            });
          } else if (action === 'RESCHEDULE' && appointmentId) {
            await this.notifications.publishAdminEvent({
              type: 'appointment.reschedule-requested',
              title: 'Patient asked to reschedule via WhatsApp',
              link: `/admin/appointments?focus=${appointmentId}`,
            });
          }
        }
      }
    }
    return { ok: true };
  }
}

interface WhatsAppWebhook {
  entry?: {
    changes?: {
      value?: {
        statuses?: { id: string; status: string; timestamp: string; errors?: { title: string }[] }[];
        messages?: { id?: string; from: string; button?: { payload: string }; interactive?: { button_reply?: { id: string } } }[];
      };
    }[];
  }[];
}

/** Server-sent events feed for the admin dashboard bell (new bookings, reschedule requests…). */
@ApiTags('realtime')
@ApiBearerAuth()
@Controller('admin/events')
export class AdminEventsController implements OnModuleDestroy {
  private readonly subject = new Subject<AdminEvent>();
  private readonly sub: Redis;

  constructor(@Inject(REDIS) redis: Redis) {
    this.sub = redis.duplicate();
    void this.sub.subscribe(ADMIN_EVENTS_CHANNEL);
    this.sub.on('message', (_channel, message) => {
      try {
        this.subject.next(JSON.parse(message) as AdminEvent);
      } catch {
        // ignore malformed messages on the channel
      }
    });
  }

  @Sse()
  @RequirePermissions('appointment:read')
  stream(): Observable<MessageEvent> {
    return this.subject.asObservable().pipe(
      filter(Boolean),
      map((event) => ({ data: event, type: 'admin' })),
    );
  }

  async onModuleDestroy() {
    await this.sub.quit();
  }
}
