import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { REMINDER_OFFSETS_HOURS } from '@aesthetiq/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from './notifications.service';

const HOUR = 3_600_000;

/**
 * Reminder delivery without Redis (local development): every 5 minutes, finds
 * CONFIRMED appointments inside a reminder window and sends that reminder once
 * (dedupeKey makes repeats no-ops). With Redis, BullMQ delayed jobs do this instead.
 *
 * Window for offset h: [start − h, start − next smaller offset). An appointment
 * confirmed late simply gets the reminders whose windows are still open.
 */
@Injectable()
export class ReminderSweeper {
  private readonly logger = new Logger(ReminderSweeper.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async sweep(now = Date.now()) {
    if (this.running) return 0;
    this.running = true;
    let sent = 0;
    try {
      const offsets = [...REMINDER_OFFSETS_HOURS].sort((a, b) => b - a); // 48, 24, 2
      const due = await this.prisma.appointment.findMany({
        where: { status: 'CONFIRMED', startsAt: { gt: new Date(now), lte: new Date(now + offsets[0]! * HOUR) } },
        select: { id: true, startsAt: true },
      });
      for (const a of due) {
        const start = a.startsAt.getTime();
        for (let i = 0; i < offsets.length; i++) {
          const opens = start - offsets[i]! * HOUR;
          const closes = start - (offsets[i + 1] ?? 0) * HOUR;
          if (now >= opens && now < closes && (await this.notifications.sendReminder(a.id, offsets[i]!, a.startsAt.toISOString()))) sent++;
        }
      }
      if (sent) this.logger.log(`Reminder sweep: ${sent} reminder(s) dispatched`);
      return sent;
    } finally {
      this.running = false;
    }
  }
}
