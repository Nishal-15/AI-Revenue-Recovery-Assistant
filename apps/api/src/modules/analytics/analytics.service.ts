import { Injectable } from '@nestjs/common';
import { addDaysISO, dayOfWeekISO, localDateISO, localToUtc } from '@aesthetiq/shared';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';

const n = (v: bigint | number | null | undefined) => Number(v ?? 0);
const pct = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 1000) / 10 : 0);

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async dashboard(fromDate: string, toDate: string) {
    const tz = env().CLINIC_TIMEZONE;
    const from = localToUtc(fromDate, 0, tz);
    const to = localToUtc(addDaysISO(toDate, 1), 0, tz);
    const periodDays = Math.round((to.getTime() - from.getTime()) / 86_400_000);
    const prevFrom = new Date(from.getTime() - periodDays * 86_400_000);

    const [daily, revenue, funnel, leads, utilization, patientsMix, treatments, marketing, kpis] = await Promise.all([
      this.dailyAppointments(from, to, tz),
      this.monthlyRevenue(tz),
      this.bookingFunnel(from, to),
      this.leadConversion(from, to),
      this.doctorUtilization(fromDate, toDate, from, to),
      this.newVsReturning(from, to),
      this.treatmentPerformance(from, to),
      this.marketingRoi(from, to),
      this.kpis(from, to, prevFrom, tz),
    ]);
    return { range: { from: fromDate, to: toDate, timeZone: tz }, kpis, daily, revenue, funnel, leads, utilization, patientsMix, treatments, marketing };
  }

  private async kpis(from: Date, to: Date, prevFrom: Date, tz: string) {
    const period = async (a: Date, b: Date) => {
      const [appts, rev, newPatients, noShow] = await Promise.all([
        this.prisma.appointment.count({ where: { startsAt: { gte: a, lt: b }, status: { notIn: ['REJECTED', 'CANCELLED'] } } }),
        this.prisma.payment.aggregate({ where: { status: 'SUCCEEDED', paidAt: { gte: a, lt: b } }, _sum: { amountPaise: true } }),
        this.prisma.patient.count({ where: { createdAt: { gte: a, lt: b }, deletedAt: null } }),
        this.prisma.appointment.groupBy({ by: ['status'], where: { startsAt: { gte: a, lt: b }, status: { in: ['COMPLETED', 'NO_SHOW'] } }, _count: true }),
      ]);
      const completed = noShow.find((s) => s.status === 'COMPLETED')?._count ?? 0;
      const missed = noShow.find((s) => s.status === 'NO_SHOW')?._count ?? 0;
      return { appointments: appts, revenuePaise: rev._sum.amountPaise ?? 0, newPatients, noShowRate: pct(missed, completed + missed) };
    };
    const todayStart = localToUtc(localDateISO(new Date(), tz), 0, tz);
    const tomorrowStart = new Date(todayStart.getTime() + 86_400_000);
    const [current, previous, pending, totalPatients, today, outstanding, pendingRequests] = await Promise.all([
      period(from, to),
      period(prevFrom, from),
      this.prisma.appointment.count({ where: { status: 'PENDING', startsAt: { gte: new Date() } } }),
      this.prisma.patient.count({ where: { deletedAt: null } }),
      this.prisma.appointment.count({ where: { startsAt: { gte: todayStart, lt: tomorrowStart }, status: { notIn: ['REJECTED', 'CANCELLED'] } } }),
      this.prisma.invoice.aggregate({ where: { status: { in: ['ISSUED', 'PARTIALLY_PAID'] } }, _sum: { totalPaise: true, amountPaidPaise: true } }),
      this.prisma.visitRequest.count({ where: { status: 'PENDING' } }),
    ]);
    const delta = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 1000) / 10 : null);
    return {
      ...current,
      /** appointment requests at an exact time + day/part-of-day visit requests */
      pendingApprovals: pending + pendingRequests,
      pendingVisitRequests: pendingRequests,
      totalPatients,
      appointmentsToday: today,
      outstandingPaise: (outstanding._sum.totalPaise ?? 0) - (outstanding._sum.amountPaidPaise ?? 0),
      change: {
        appointments: delta(current.appointments, previous.appointments),
        revenue: delta(current.revenuePaise, previous.revenuePaise),
        newPatients: delta(current.newPatients, previous.newPatients),
        noShowRate: Math.round((current.noShowRate - previous.noShowRate) * 10) / 10,
      },
      timeZone: tz,
    };
  }

  private async dailyAppointments(from: Date, to: Date, tz: string) {
    const rows = await this.prisma.$queryRaw<{ day: Date; status: string; count: bigint }[]>`
      SELECT date_trunc('day', "startsAt" AT TIME ZONE ${tz})::date AS day, status::text AS status, COUNT(*) AS count
      FROM appointments WHERE "startsAt" >= ${from} AND "startsAt" < ${to}
      GROUP BY 1, 2 ORDER BY 1`;
    const byDay = new Map<string, Record<string, number>>();
    for (const r of rows) {
      const k = r.day.toISOString().slice(0, 10);
      const entry = byDay.get(k) ?? {};
      entry[r.status] = n(r.count);
      byDay.set(k, entry);
    }
    return [...byDay.entries()].map(([date, s]) => ({
      date,
      total: Object.values(s).reduce((a, b) => a + b, 0),
      completed: s.COMPLETED ?? 0,
      confirmed: (s.CONFIRMED ?? 0) + (s.CHECKED_IN ?? 0) + (s.IN_PROGRESS ?? 0),
      pending: s.PENDING ?? 0,
      cancelled: (s.CANCELLED ?? 0) + (s.REJECTED ?? 0),
      noShow: s.NO_SHOW ?? 0,
    }));
  }

  private async monthlyRevenue(tz: string) {
    const since = new Date(Date.now() - 365 * 86_400_000);
    const rows = await this.prisma.$queryRaw<{ month: Date; collected: bigint; refunded: bigint }[]>`
      WITH p AS (
        SELECT date_trunc('month', "paidAt" AT TIME ZONE ${tz}) AS month, SUM("amountPaise") AS collected
        FROM payments WHERE status = 'SUCCEEDED' AND "paidAt" >= ${since} GROUP BY 1
      ), r AS (
        SELECT date_trunc('month', "processedAt" AT TIME ZONE ${tz}) AS month, SUM("amountPaise") AS refunded
        FROM refunds WHERE status = 'PROCESSED' AND "processedAt" >= ${since} GROUP BY 1
      )
      SELECT COALESCE(p.month, r.month) AS month, COALESCE(p.collected, 0)::bigint AS collected, COALESCE(r.refunded, 0)::bigint AS refunded
      FROM p FULL OUTER JOIN r ON p.month = r.month ORDER BY 1`;
    return rows.map((r) => ({
      month: r.month.toISOString().slice(0, 7),
      collectedPaise: n(r.collected),
      refundedPaise: n(r.refunded),
      netPaise: n(r.collected) - n(r.refunded),
    }));
  }

  /** Booking-request funnel: requested → confirmed → attended. */
  private async bookingFunnel(from: Date, to: Date) {
    const grouped = await this.prisma.appointment.groupBy({ by: ['status'], where: { createdAt: { gte: from, lt: to } }, _count: true });
    const c = (...s: string[]) => grouped.filter((g) => s.includes(g.status)).reduce((a, g) => a + g._count, 0);
    const requested = c('PENDING', 'CONFIRMED', 'REJECTED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'NO_SHOW');
    const confirmed = c('CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED', 'NO_SHOW');
    const attended = c('COMPLETED', 'CHECKED_IN', 'IN_PROGRESS');
    return { requested, confirmed, attended, confirmationRate: pct(confirmed, requested), attendanceRate: pct(attended, confirmed) };
  }

  private async leadConversion(from: Date, to: Date) {
    const grouped = await this.prisma.lead.groupBy({ by: ['status', 'source'], where: { createdAt: { gte: from, lt: to } }, _count: true });
    const total = grouped.reduce((s, g) => s + g._count, 0);
    const converted = grouped.filter((g) => g.status === 'BOOKED' || g.status === 'CONVERTED').reduce((s, g) => s + g._count, 0);
    const bySource = new Map<string, { leads: number; converted: number }>();
    for (const g of grouped) {
      const e = bySource.get(g.source) ?? { leads: 0, converted: 0 };
      e.leads += g._count;
      if (g.status === 'BOOKED' || g.status === 'CONVERTED') e.converted += g._count;
      bySource.set(g.source, e);
    }
    return {
      total,
      converted,
      conversionRate: pct(converted, total),
      bySource: [...bySource.entries()].map(([source, v]) => ({ source, ...v, rate: pct(v.converted, v.leads) })).sort((a, b) => b.leads - a.leads),
    };
  }

  /** Booked chair minutes ÷ available minutes (working windows − breaks − leave − holidays). */
  private async doctorUtilization(fromDate: string, toDate: string, from: Date, to: Date) {
    const [doctors, windows, holidays, booked] = await Promise.all([
      this.prisma.doctor.findMany({ select: { id: true, displayName: true, colorHex: true } }),
      this.prisma.scheduleWindow.findMany(),
      this.prisma.holiday.findMany({ where: { date: { gte: new Date(`${fromDate}T00:00:00Z`), lte: new Date(`${toDate}T00:00:00Z`) } } }),
      this.prisma.$queryRaw<{ doctorId: string; minutes: bigint; completed: bigint }[]>`
        SELECT "doctorId", SUM(EXTRACT(EPOCH FROM ("endsAt" - "startsAt")) / 60)::bigint AS minutes,
               COUNT(*) FILTER (WHERE status = 'COMPLETED') AS completed
        FROM appointments
        WHERE "startsAt" >= ${from} AND "startsAt" < ${to} AND status::text IN ('CONFIRMED','CHECKED_IN','IN_PROGRESS','COMPLETED','NO_SHOW')
        GROUP BY 1`,
    ]);
    const clinicHolidays = new Set(holidays.filter((h) => !h.doctorId).map((h) => h.date.toISOString().slice(0, 10)));
    return doctors.map((d) => {
      const leave = new Set(holidays.filter((h) => h.doctorId === d.id).map((h) => h.date.toISOString().slice(0, 10)));
      let available = 0;
      for (let day = fromDate; day <= toDate; day = addDaysISO(day, 1)) {
        if (clinicHolidays.has(day) || leave.has(day)) continue;
        const dow = dayOfWeekISO(day);
        for (const w of windows) {
          if (w.doctorId !== d.id || w.dayOfWeek !== dow) continue;
          available += (w.kind === 'WORK' ? 1 : -1) * (w.endMinute - w.startMinute);
        }
      }
      const b = booked.find((x) => x.doctorId === d.id);
      const bookedMinutes = n(b?.minutes);
      return {
        doctorId: d.id,
        name: d.displayName,
        color: d.colorHex,
        availableMinutes: available,
        bookedMinutes,
        completed: n(b?.completed),
        utilization: pct(bookedMinutes, available),
      };
    });
  }

  private async newVsReturning(from: Date, to: Date) {
    const rows = await this.prisma.$queryRaw<{ kind: string; count: bigint }[]>`
      WITH visits AS (
        SELECT DISTINCT "patientId" FROM appointments
        WHERE "startsAt" >= ${from} AND "startsAt" < ${to} AND status = 'COMPLETED'
      ), firsts AS (
        SELECT "patientId", MIN("startsAt") AS first_visit FROM appointments WHERE status = 'COMPLETED' GROUP BY 1
      )
      SELECT CASE WHEN f.first_visit >= ${from} THEN 'new' ELSE 'returning' END AS kind, COUNT(*) AS count
      FROM visits v JOIN firsts f USING ("patientId") GROUP BY 1`;
    const newCount = n(rows.find((r) => r.kind === 'new')?.count);
    const returning = n(rows.find((r) => r.kind === 'returning')?.count);
    return { new: newCount, returning, returningShare: pct(returning, newCount + returning) };
  }

  private async treatmentPerformance(from: Date, to: Date) {
    const rows = await this.prisma.$queryRaw<
      { serviceId: string; name: string; category: string; booked: bigint; completed: bigint; revenue: bigint; proposed: bigint; accepted: bigint }[]
    >`
      SELECT s.id AS "serviceId", s.name, s.category::text AS category,
        (SELECT COUNT(*) FROM appointments a WHERE a."serviceId" = s.id AND a."startsAt" >= ${from} AND a."startsAt" < ${to}) AS booked,
        (SELECT COUNT(*) FROM appointments a WHERE a."serviceId" = s.id AND a."startsAt" >= ${from} AND a."startsAt" < ${to} AND a.status = 'COMPLETED') AS completed,
        COALESCE((SELECT SUM(ii."totalPaise") FROM invoice_items ii JOIN invoices i ON i.id = ii."invoiceId"
                  WHERE ii."serviceId" = s.id AND i."issuedAt" >= ${from} AND i."issuedAt" < ${to} AND i.status::text NOT IN ('DRAFT','VOID')), 0) AS revenue,
        (SELECT COUNT(*) FROM treatment_plan_items ti JOIN treatment_plans tp ON tp.id = ti."planId"
          WHERE ti."serviceId" = s.id AND tp."proposedAt" >= ${from} AND tp."proposedAt" < ${to}) AS proposed,
        (SELECT COUNT(*) FROM treatment_plan_items ti JOIN treatment_plans tp ON tp.id = ti."planId"
          WHERE ti."serviceId" = s.id AND tp."proposedAt" >= ${from} AND tp."proposedAt" < ${to}
            AND tp.status::text IN ('ACCEPTED','IN_PROGRESS','COMPLETED')) AS accepted
      FROM services s WHERE s."isActive" = true`;
    return rows
      .map((r) => ({
        serviceId: r.serviceId,
        name: r.name,
        category: r.category,
        booked: n(r.booked),
        completed: n(r.completed),
        revenuePaise: n(r.revenue),
        planAcceptanceRate: pct(n(r.accepted), n(r.proposed)),
      }))
      .sort((a, b) => b.revenuePaise - a.revenuePaise || b.booked - a.booked);
  }

  /** Revenue attributed to campaign-sourced patients vs. spend. */
  private async marketingRoi(from: Date, to: Date) {
    const rows = await this.prisma.$queryRaw<{ id: string; name: string; channel: string; spend: number; leads: bigint; converted: bigint; revenue: bigint }[]>`
      SELECT c.id, c.name, c.channel, c."spendPaise" AS spend,
        COUNT(DISTINCT l.id) AS leads,
        COUNT(DISTINCT p.id) FILTER (WHERE EXISTS (SELECT 1 FROM appointments a WHERE a."patientId" = p.id AND a.status = 'COMPLETED')) AS converted,
        COALESCE(SUM(pay."amountPaise") FILTER (WHERE pay.status = 'SUCCEEDED'), 0) AS revenue
      FROM campaigns c
      LEFT JOIN leads l ON l."campaignId" = c.id AND l."createdAt" >= ${from} AND l."createdAt" < ${to}
      LEFT JOIN patients p ON p."leadId" = l.id
      LEFT JOIN invoices i ON i."patientId" = p.id
      LEFT JOIN payments pay ON pay."invoiceId" = i.id
      WHERE c."startsOn" < ${to} AND (c."endsOn" IS NULL OR c."endsOn" >= ${from})
      GROUP BY c.id`;
    return rows.map((r) => {
      const revenue = n(r.revenue);
      const spend = n(r.spend);
      return {
        campaignId: r.id,
        name: r.name,
        channel: r.channel,
        spendPaise: spend,
        leads: n(r.leads),
        converted: n(r.converted),
        revenuePaise: revenue,
        costPerLeadPaise: n(r.leads) ? Math.round(spend / n(r.leads)) : null,
        roi: spend ? Math.round(((revenue - spend) / spend) * 1000) / 10 : null,
      };
    });
  }
}
