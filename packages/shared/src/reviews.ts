import { z } from 'zod';
import { addDaysISO, hhmmToMinutes, localToUtc } from './time';
import { DAY_PERIODS } from './visits';

/**
 * Follow-up reviews: the clinic (Super Admin, Doctor or Nurse) schedules a review date for a
 * patient. The patient sees it once a doctor is assigned and can choose when to be reminded.
 */
export const REVIEW_STATUSES = ['SCHEDULED', 'COMPLETED', 'CANCELLED'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  SCHEDULED: 'Scheduled',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

/** How far ahead a review may be scheduled. */
export const REVIEW_MAX_DAYS_AHEAD = 730;

const isoDate = z.iso.date();
const id = z.string().min(1).max(40);
/** Shown to the patient — a short label such as "Post-treatment review", never clinical notes. */
const purpose = z.string().trim().min(2).max(120);

export const reviewCreateSchema = z.object({
  patientId: id,
  doctorId: id.optional(),
  reviewDate: isoDate,
  period: z.enum(DAY_PERIODS).optional(),
  purpose: purpose.optional(),
});
export type ReviewCreate = z.infer<typeof reviewCreateSchema>;

/** Reschedule, (re)assign the doctor or change the label. `null` clears an optional field. */
export const reviewUpdateSchema = z
  .object({
    doctorId: id.nullable().optional(),
    reviewDate: isoDate.optional(),
    period: z.enum(DAY_PERIODS).nullable().optional(),
    purpose: purpose.nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });
export type ReviewUpdate = z.infer<typeof reviewUpdateSchema>;

export const reviewCancelSchema = z.object({ reason: z.string().trim().max(300).optional() });

/** Set (ISO date-time) or clear (null) the reminder for a review. */
export const reviewReminderSchema = z.object({ remindAt: z.iso.datetime().nullable() });

export const reviewListQuerySchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  status: z.enum(REVIEW_STATUSES).optional(),
  doctorId: id.optional(),
  patientId: id.optional(),
});
export type ReviewListQuery = z.infer<typeof reviewListQuerySchema>;

/** Quick choices offered to the patient; the time of day is theirs to pick (default 9 am). */
export const REVIEW_REMINDER_PRESETS = [
  { key: 'WEEK', label: '1 week before', daysBefore: 7 },
  { key: 'TWO_DAYS', label: '2 days before', daysBefore: 2 },
  { key: 'DAY', label: '1 day before', daysBefore: 1 },
  { key: 'SAME_DAY', label: 'On the day', daysBefore: 0 },
] as const;
export const REVIEW_REMINDER_DEFAULT_TIME = '09:00';

/** The instant "N days before the review at HH:MM", in clinic time. */
export function reviewReminderAt(reviewDateISO: string, daysBefore: number, hhmm: string, timeZone: string): Date {
  return localToUtc(addDaysISO(reviewDateISO, -daysBefore), hhmmToMinutes(hhmm), timeZone);
}

/** A reminder must be in the future and no later than the end of the review day (clinic time). */
export function reviewReminderProblem(remindAt: Date, reviewDateISO: string, now: Date, timeZone: string): string | null {
  if (remindAt.getTime() <= now.getTime()) return 'Choose a reminder time that is still ahead.';
  if (remindAt.getTime() >= localToUtc(addDaysISO(reviewDateISO, 1), 0, timeZone).getTime()) return 'The reminder must be on or before the day of your review.';
  return null;
}
