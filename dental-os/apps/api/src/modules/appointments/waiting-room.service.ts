import { Injectable } from '@nestjs/common';
import { localDateISO, localToUtc } from '@aesthetiq/shared';
import type { WaitingStatus } from '@prisma/client';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class WaitingRoomService {
  constructor(private readonly prisma: PrismaService) {}

  private todayStart() {
    const tz = env().CLINIC_TIMEZONE;
    return localToUtc(localDateISO(new Date(), tz), 0, tz);
  }

  /** Front-desk view: full detail for staff. */
  async board() {
    const entries = await this.prisma.waitingRoomEntry.findMany({
      where: { checkedInAt: { gte: this.todayStart() } },
      orderBy: { token: 'asc' },
      include: {
        patient: { select: { id: true, firstName: true, lastName: true, patientCode: true } },
        appointment: {
          select: { id: true, startsAt: true, reference: true, doctor: { select: { displayName: true } }, service: { select: { name: true } } },
        },
      },
    });
    const now = Date.now();
    return entries.map((e) => ({
      ...e,
      waitingMinutes: Math.round(((e.seatedAt?.getTime() ?? now) - e.checkedInAt.getTime()) / 60_000),
    }));
  }

  /** Lobby display: token numbers only — no names on a public screen. */
  async display() {
    const entries = await this.prisma.waitingRoomEntry.findMany({
      where: { checkedInAt: { gte: this.todayStart() }, status: { in: ['WAITING', 'CALLED'] } },
      orderBy: { token: 'asc' },
      select: { token: true, status: true, chair: true },
    });
    return { nowCalling: entries.filter((e) => e.status === 'CALLED'), waiting: entries.filter((e) => e.status === 'WAITING').map((e) => e.token) };
  }

  update(id: string, status: WaitingStatus, chair?: string) {
    const stamp =
      status === 'CALLED' ? { calledAt: new Date() } : status === 'IN_CHAIR' ? { seatedAt: new Date() } : status === 'DONE' || status === 'LEFT' ? { doneAt: new Date() } : {};
    return this.prisma.waitingRoomEntry.update({ where: { id }, data: { status, chair, ...stamp } });
  }
}
