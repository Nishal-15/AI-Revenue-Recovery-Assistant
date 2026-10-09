import { z } from 'zod';

/**
 * Visit requests: the patient asks for a day and a part of the day; the clinic
 * (front desk or the doctor) fixes the exact time, or offers alternatives.
 */
export const DAY_PERIODS = ['MORNING', 'AFTERNOON', 'EVENING'] as const;
export type DayPeriod = (typeof DAY_PERIODS)[number];

/** Minutes after local midnight, [start, end). Matches the slot engine's preference windows. */
export const DAY_PERIOD_WINDOWS: Record<DayPeriod, { start: number; end: number }> = {
  MORNING: { start: 0, end: 12 * 60 },
  AFTERNOON: { start: 12 * 60, end: 16 * 60 },
  EVENING: { start: 16 * 60, end: 24 * 60 },
};

export const DAY_PERIOD_LABELS: Record<DayPeriod, { label: string; hint: string }> = {
  MORNING: { label: 'Morning', hint: 'before 12 pm' },
  AFTERNOON: { label: 'Afternoon', hint: '12 – 4 pm' },
  EVENING: { label: 'Evening', hint: 'after 4 pm' },
};

export function periodOfMinute(minuteOfDay: number): DayPeriod {
  if (minuteOfDay < DAY_PERIOD_WINDOWS.MORNING.end) return 'MORNING';
  if (minuteOfDay < DAY_PERIOD_WINDOWS.AFTERNOON.end) return 'AFTERNOON';
  return 'EVENING';
}

export const VISIT_REQUEST_STATUSES = ['PENDING', 'ALTERNATIVES_OFFERED', 'SCHEDULED', 'DECLINED', 'CANCELLED'] as const;
export type VisitRequestStatus = (typeof VISIT_REQUEST_STATUSES)[number];

/** How far ahead a patient may request a visit. */
export const VISIT_REQUEST_MAX_DAYS_AHEAD = 60;
/** Open (pending / alternatives offered) requests a patient may have at once. */
export const VISIT_REQUEST_MAX_OPEN = 3;

const isoDate = z.iso.date();
const id = z.string().min(1).max(40);

export const visitRequestCreateSchema = z.object({
  serviceId: id,
  doctorId: id.optional(),
  date: isoDate,
  period: z.enum(DAY_PERIODS),
  notes: z.string().trim().max(500).optional(),
});
export type VisitRequestCreate = z.infer<typeof visitRequestCreateSchema>;

const slotRef = z.object({ doctorId: id, start: z.iso.datetime() });

/** Staff confirm the request at an exact time. */
export const visitRequestScheduleSchema = slotRef;

/** Staff offer 1–3 alternative times with an optional personal note. */
export const visitRequestOfferSchema = z.object({
  options: z.array(slotRef).min(1).max(3),
  message: z.string().trim().max(500).optional(),
});

export const visitRequestDeclineSchema = z.object({ reason: z.string().trim().min(3).max(500) });

/** Patient picks one of the offered times. */
export const visitRequestAcceptSchema = slotRef;

/** Patient asks for different times. */
export const visitRequestReopenSchema = z.object({ note: z.string().trim().max(500).optional() });

/** "Dr. Ananya Rao" — without doubling the title when the name already starts with "Dr". */
export function doctorName(d: { title?: string | null; displayName: string }): string {
  const name = d.displayName.trim();
  if (/^dr\.?\s/i.test(name)) return name.replace(/^dr\.?\s+/i, 'Dr. ');
  return `${d.title?.trim() || 'Dr.'} ${name}`;
}
