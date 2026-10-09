/**
 * Smart scheduling engine.
 *
 * A pure function of (clinic calendar, doctor calendars, request) → ranked slots.
 * It is deterministic and side-effect free, so it runs identically in the API
 * (authoritative) and in the web demo mode, and is fully unit-tested.
 *
 * Pipeline per doctor per day:
 *   1. skip clinic holidays and doctor leave days
 *   2. open   = clinic opening hours ∩ doctor working hours
 *   3. busy   = recurring breaks (lunch) ∪ clinic/doctor blocks (emergency, meetings)
 *              ∪ existing bookings (each including its own turnover buffer)
 *   4. free   = open − busy
 *   5. walk free intervals on a fixed grid, enforce minimum lead time
 *   6. score every candidate (idle-gap minimisation, fragmentation, workload
 *      balance across doctors, patient time preference, nearness)
 */
import { addDaysISO, dayOfWeekISO, localToUtc, minutesToHHMM } from '../time';
import { Interval, intersect, normalize, subtract, totalLength } from './intervals';

export interface WeeklyWindow {
  /** 0 = Sunday … 6 = Saturday */
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
  label?: string;
}

export interface AbsoluteRange {
  start: Date;
  end: Date;
  label?: string;
}

export interface ClinicCalendar {
  timeZone: string;
  openingHours: WeeklyWindow[];
  /** Clinic-wide closures, YYYY-MM-DD in clinic time. */
  holidays: string[];
  /** Clinic-wide blocks: emergency chair reservations, maintenance, events. */
  blocks: AbsoluteRange[];
}

export interface DoctorCalendar {
  doctorId: string;
  workingHours: WeeklyWindow[];
  /** Recurring breaks such as lunch. */
  breaks: WeeklyWindow[];
  /** Leave days, YYYY-MM-DD in clinic time. */
  leaves: string[];
  /** One-off blocks for this doctor (emergency slot, CME, surgery prep). */
  blocks: AbsoluteRange[];
  /**
   * Occupied ranges: active appointments *including their own chair-turnover
   * buffer* (start → end + buffer), plus live slot holds.
   */
  bookings: AbsoluteRange[];
}

export type TimePreference = 'ANY' | 'MORNING' | 'AFTERNOON' | 'EVENING';

export interface SlotRequest {
  now: Date;
  /** First clinic-local date to search, YYYY-MM-DD. */
  fromDate: string;
  days: number;
  durationMinutes: number;
  /** Chair turnover / sterilisation time required after each appointment. */
  bufferMinutes: number;
  granularityMinutes?: number;
  minLeadMinutes?: number;
  preference?: TimePreference;
  recommendations?: number;
}

export interface ScoredSlot {
  doctorId: string;
  date: string;
  start: Date;
  end: Date;
  /** Clinic-local HH:MM — handy for display without re-converting. */
  localTime: string;
  score: number;
  reasons: string[];
}

export interface SlotSearchResult {
  slots: ScoredSlot[];
  recommended: ScoredSlot[];
  nearest: ScoredSlot | null;
  /** Number of open slots per date, for calendar availability dots. */
  availabilityByDate: Record<string, number>;
}

export type UnavailableReason =
  | 'CLINIC_HOLIDAY'
  | 'DOCTOR_LEAVE'
  | 'OUTSIDE_HOURS'
  | 'BREAK'
  | 'BLOCKED'
  | 'DOUBLE_BOOKING'
  | 'LEAD_TIME';

const MIN_USEFUL_GAP = 30;
const PREFERENCE_WINDOWS: Record<Exclude<TimePreference, 'ANY'>, Interval> = {
  MORNING: { start: 0, end: 12 * 60 },
  AFTERNOON: { start: 12 * 60, end: 16 * 60 },
  EVENING: { start: 16 * 60, end: 24 * 60 },
};

function windowsFor(windows: WeeklyWindow[], dow: number): Interval[] {
  return windows
    .filter((w) => w.dayOfWeek === dow)
    .map((w) => ({ start: w.startMinute, end: w.endMinute }));
}

/** Project absolute ranges onto a clinic-local day as minute intervals (clipped to 0–1440). */
function toLocalMinutes(ranges: AbsoluteRange[], date: string, timeZone: string): Interval[] {
  const dayStart = localToUtc(date, 0, timeZone).getTime();
  const dayEnd = localToUtc(date, 1440, timeZone).getTime();
  const out: Interval[] = [];
  for (const r of ranges) {
    const s = r.start.getTime();
    const e = r.end.getTime();
    if (e <= dayStart || s >= dayEnd) continue;
    out.push({
      start: Math.max(0, Math.floor((s - dayStart) / 60000)),
      end: Math.min(1440, Math.ceil((e - dayStart) / 60000)),
    });
  }
  return out;
}

interface DayModel {
  open: Interval[];
  breaks: Interval[];
  blocks: Interval[];
  bookings: Interval[];
  free: Interval[];
  utilization: number;
}

function buildDay(clinic: ClinicCalendar, doctor: DoctorCalendar, date: string): DayModel | { closed: UnavailableReason } {
  if (clinic.holidays.includes(date)) return { closed: 'CLINIC_HOLIDAY' };
  if (doctor.leaves.includes(date)) return { closed: 'DOCTOR_LEAVE' };
  const dow = dayOfWeekISO(date);
  const open = intersect(windowsFor(clinic.openingHours, dow), windowsFor(doctor.workingHours, dow));
  if (open.length === 0) return { closed: 'OUTSIDE_HOURS' };

  const breaks = normalize(windowsFor(doctor.breaks, dow));
  const blocks = normalize([
    ...toLocalMinutes(clinic.blocks, date, clinic.timeZone),
    ...toLocalMinutes(doctor.blocks, date, clinic.timeZone),
  ]);
  const bookings = normalize(toLocalMinutes(doctor.bookings, date, clinic.timeZone));
  const free = subtract(open, [...breaks, ...blocks, ...bookings]);

  const workable = totalLength(subtract(open, [...breaks, ...blocks]));
  const booked = totalLength(intersect(open, bookings));
  return { open, breaks, blocks, bookings, free, utilization: workable > 0 ? booked / workable : 1 };
}

/** True when `end` is the end of an opening window (closing time / shift end), so no buffer is needed after it. */
function endsAtClose(open: Interval[], minute: number): boolean {
  return open.some((o) => o.end === minute);
}

export function findSlots(
  clinic: ClinicCalendar,
  doctors: DoctorCalendar[],
  req: SlotRequest,
): SlotSearchResult {
  const granularity = req.granularityMinutes ?? 15;
  const minLead = req.minLeadMinutes ?? 120;
  const preference = req.preference ?? 'ANY';
  const earliest = req.now.getTime() + minLead * 60000;
  const slots: ScoredSlot[] = [];
  const availabilityByDate: Record<string, number> = {};

  for (let d = 0; d < req.days; d++) {
    const date = addDaysISO(req.fromDate, d);
    const models = new Map<string, DayModel>();
    for (const doc of doctors) {
      const m = buildDay(clinic, doc, date);
      if (!('closed' in m)) models.set(doc.doctorId, m);
    }
    if (models.size === 0) {
      availabilityByDate[date] = 0;
      continue;
    }
    const avgUtilization =
      [...models.values()].reduce((s, m) => s + m.utilization, 0) / models.size;

    let count = 0;
    for (const [doctorId, m] of models) {
      for (const f of m.free) {
        const closesAfter = endsAtClose(m.open, f.end);
        const first = Math.ceil(f.start / granularity) * granularity;
        for (let s = first; ; s += granularity) {
          const appointmentEnd = s + req.durationMinutes;
          const occupiedEnd = closesAfter ? appointmentEnd : appointmentEnd + req.bufferMinutes;
          if (appointmentEnd > f.end || occupiedEnd > f.end) break;

          const start = localToUtc(date, s, clinic.timeZone);
          if (start.getTime() < earliest) continue;

          const { score, reasons } = scoreCandidate({
            s,
            occupiedEnd,
            free: f,
            open: m.open,
            utilization: m.utilization,
            avgUtilization,
            multiDoctor: models.size > 1,
            preference,
            daysAhead: d,
          });
          slots.push({
            doctorId,
            date,
            start,
            end: localToUtc(date, appointmentEnd, clinic.timeZone),
            localTime: minutesToHHMM(s),
            score,
            reasons,
          });
          count++;
        }
      }
    }
    availabilityByDate[date] = count;
  }

  slots.sort((a, b) => a.start.getTime() - b.start.getTime() || b.score - a.score);
  return {
    slots,
    recommended: pickRecommendations(slots, req.recommendations ?? 6),
    nearest: slots[0] ?? null,
    availabilityByDate,
  };
}

interface ScoreInput {
  s: number;
  occupiedEnd: number;
  free: Interval;
  open: Interval[];
  utilization: number;
  avgUtilization: number;
  multiDoctor: boolean;
  preference: TimePreference;
  daysAhead: number;
}

function scoreCandidate(i: ScoreInput): { score: number; reasons: string[] } {
  let score = 50;
  const reasons: string[] = [];

  // 1. Idle-time minimisation: prefer slots that butt up against existing work.
  const gapBefore = i.s - i.free.start;
  const gapAfter = i.free.end - i.occupiedEnd;
  const startsSession = i.open.some((o) => o.start === i.free.start);
  if (gapBefore === 0) {
    score += startsSession ? 8 : 15;
    reasons.push(startsSession ? 'First slot of the session' : 'No idle chair time before this slot');
  }
  if (gapAfter === 0) {
    const endsSession = i.open.some((o) => o.end === i.free.end);
    score += endsSession ? 8 : 12;
    reasons.push(endsSession ? 'Last slot of the session' : 'Fills the gap exactly before the next booking');
  }

  // 2. Fragmentation: avoid leaving slivers no treatment can use.
  for (const gap of [gapBefore, gapAfter]) {
    if (gap > 0 && gap < MIN_USEFUL_GAP) {
      score -= 15;
      reasons.push(`Would leave an unusable ${gap}-minute gap`);
    }
  }

  // 3. Workload balance between doctors.
  if (i.multiDoctor) {
    const delta = Math.max(-10, Math.min(10, (i.avgUtilization - i.utilization) * 30));
    score += delta;
    if (delta >= 3) reasons.push('Balances workload — this doctor has a lighter day');
  }

  // 4. Patient preference.
  if (i.preference !== 'ANY') {
    const w = PREFERENCE_WINDOWS[i.preference];
    if (i.s >= w.start && i.s < w.end) {
      score += 12;
      reasons.push(`Matches your ${i.preference.toLowerCase()} preference`);
    } else {
      score -= 6;
    }
  }

  // 5. Nearness: patients generally want the soonest good option.
  score -= Math.min(15, i.daysAhead * 1.5);

  return { score: Math.round(Math.max(0, Math.min(100, score))), reasons };
}

function pickRecommendations(slots: ScoredSlot[], n: number): ScoredSlot[] {
  const ranked = [...slots].sort(
    (a, b) => b.score - a.score || a.start.getTime() - b.start.getTime(),
  );
  const out: ScoredSlot[] = [];
  const perDay = new Map<string, number>();
  const seenTimes = new Set<number>();
  for (const s of ranked) {
    if (out.length >= n) break;
    if (seenTimes.has(s.start.getTime())) continue;
    const used = perDay.get(s.date) ?? 0;
    if (used >= 2) continue; // spread suggestions across days
    out.push(s);
    perDay.set(s.date, used + 1);
    seenTimes.add(s.start.getTime());
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}

/**
 * Collapse slots offered by several doctors at the same start time into the
 * single best-scoring one — used for "any available doctor" bookings.
 */
export function collapseByTime(slots: ScoredSlot[]): ScoredSlot[] {
  const best = new Map<number, ScoredSlot>();
  for (const s of slots) {
    const k = s.start.getTime();
    const cur = best.get(k);
    if (!cur || s.score > cur.score) best.set(k, s);
  }
  return [...best.values()].sort((a, b) => a.start.getTime() - b.start.getTime());
}

export interface SlotCheck {
  ok: boolean;
  reason?: UnavailableReason;
}

/**
 * Authoritative availability check for one proposed appointment. Used by the API
 * right before insert (inside the slot lock) so stale UI state can never
 * double-book. Staff may book off-grid times; patients must use offered slots.
 */
export function checkSlot(
  clinic: ClinicCalendar,
  doctor: DoctorCalendar,
  start: Date,
  durationMinutes: number,
  bufferMinutes: number,
  opts: { now: Date; minLeadMinutes?: number; date: string; startMinute: number },
): SlotCheck {
  if (start.getTime() < opts.now.getTime() + (opts.minLeadMinutes ?? 0) * 60000) {
    return { ok: false, reason: 'LEAD_TIME' };
  }
  const m = buildDay(clinic, doctor, opts.date);
  if ('closed' in m) return { ok: false, reason: m.closed };

  const s = opts.startMinute;
  const e = s + durationMinutes;
  const inOpen = m.open.some((o) => s >= o.start && e <= o.end);
  if (!inOpen) return { ok: false, reason: 'OUTSIDE_HOURS' };

  const occupiedEnd = endsAtClose(m.open, e) ? e : e + bufferMinutes;
  const hit = (list: Interval[]) => list.some((x) => s < x.end && x.start < occupiedEnd);
  if (hit(m.breaks)) return { ok: false, reason: 'BREAK' };
  if (hit(m.blocks)) return { ok: false, reason: 'BLOCKED' };
  if (hit(m.bookings)) return { ok: false, reason: 'DOUBLE_BOOKING' };
  return { ok: true };
}

export interface IdleGap {
  doctorId: string;
  startMinute: number;
  endMinute: number;
  minutes: number;
}

/** Idle gaps in a doctor's day — powers the "fill the gaps" optimiser in the admin. */
export function idleGaps(
  clinic: ClinicCalendar,
  doctor: DoctorCalendar,
  date: string,
): { gaps: IdleGap[]; utilization: number } {
  const m = buildDay(clinic, doctor, date);
  if ('closed' in m) return { gaps: [], utilization: 0 };
  return {
    utilization: m.utilization,
    gaps: m.free.map((f) => ({
      doctorId: doctor.doctorId,
      startMinute: f.start,
      endMinute: f.end,
      minutes: f.end - f.start,
    })),
  };
}
