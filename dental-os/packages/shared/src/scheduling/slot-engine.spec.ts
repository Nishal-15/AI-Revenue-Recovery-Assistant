import { localToUtc } from '../time';
import {
  checkSlot,
  ClinicCalendar,
  collapseByTime,
  DoctorCalendar,
  findSlots,
  idleGaps,
} from './slot-engine';

const TZ = 'Asia/Kolkata';
// 2026-10-12 is a Monday.
const MONDAY = '2026-10-12';
const at = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return localToUtc(date, h * 60 + m, TZ);
};

const weekdays = (start: number, end: number) =>
  [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, startMinute: start, endMinute: end }));

const clinic: ClinicCalendar = {
  timeZone: TZ,
  openingHours: weekdays(9 * 60, 20 * 60),
  holidays: [],
  blocks: [],
};

const doctor = (over: Partial<DoctorCalendar> = {}): DoctorCalendar => ({
  doctorId: 'doc_a',
  workingHours: weekdays(10 * 60, 18 * 60),
  breaks: [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, startMinute: 13 * 60, endMinute: 14 * 60, label: 'Lunch' })),
  leaves: [],
  blocks: [],
  bookings: [],
  ...over,
});

const now = at('2026-10-11', '09:00');
const base = { now, fromDate: MONDAY, days: 1, durationMinutes: 60, bufferMinutes: 15 };

describe('localToUtc', () => {
  it('converts IST wall-clock to UTC', () => {
    expect(at(MONDAY, '10:00').toISOString()).toBe('2026-10-12T04:30:00.000Z');
  });
});

describe('findSlots', () => {
  it('respects doctor hours inside clinic hours and the lunch break', () => {
    const { slots } = findSlots(clinic, [doctor()], base);
    const times = slots.map((s) => s.localTime);
    expect(times[0]).toBe('10:00');
    // 60 min + 15 buffer must end before lunch at 13:00 → last morning start 11:45
    expect(times).toContain('11:45');
    expect(times).not.toContain('12:00');
    expect(times).not.toContain('13:00');
    expect(times).toContain('14:00');
    // closing at 18:00 needs no buffer after → 17:00 is valid
    expect(times[times.length - 1]).toBe('17:00');
  });

  it('never offers a slot overlapping an existing booking plus buffer', () => {
    // 11:00–12:00 appointment + 15 min turnover → occupied until 12:15
    const booking = { start: at(MONDAY, '11:00'), end: at(MONDAY, '12:15') };
    const { slots } = findSlots(clinic, [doctor({ bookings: [booking] })], base);
    for (const s of slots) {
      const blockedUntil = booking.end.getTime();
      const occupiedEnd = s.end.getTime() + 15 * 60000;
      const overlap = s.start.getTime() < blockedUntil && booking.start.getTime() < occupiedEnd;
      expect(overlap).toBe(false);
    }
    // 10:00–11:00 can't fit 60 + 15 min, and 12:15 would run into lunch.
    expect(slots[0].localTime).toBe('14:00');
  });

  it('skips clinic holidays, doctor leave and closed Sundays', () => {
    expect(findSlots({ ...clinic, holidays: [MONDAY] }, [doctor()], base).slots).toHaveLength(0);
    expect(findSlots(clinic, [doctor({ leaves: [MONDAY] })], base).slots).toHaveLength(0);
    expect(findSlots(clinic, [doctor()], { ...base, fromDate: '2026-10-11' }).slots).toHaveLength(0);
  });

  it('honours emergency blocks', () => {
    const block = { start: at(MONDAY, '10:00'), end: at(MONDAY, '12:00'), label: 'Emergency chair' };
    const { slots } = findSlots({ ...clinic, blocks: [block] }, [doctor()], base);
    expect(slots[0].localTime).toBe('14:00');
  });

  it('enforces minimum lead time', () => {
    const { slots } = findSlots(clinic, [doctor()], { ...base, now: at(MONDAY, '10:30'), minLeadMinutes: 120 });
    // earliest is 12:30, but a 75-minute footprint from 12:30 hits lunch
    expect(slots[0].localTime).toBe('14:00');
  });

  it('prefers back-to-back slots over ones that fragment the day', () => {
    const booking = { start: at(MONDAY, '10:00'), end: at(MONDAY, '11:15') }; // incl. turnover
    const { slots } = findSlots(clinic, [doctor({ bookings: [booking] })], base);
    const snug = slots.find((s) => s.localTime === '11:15')!;
    const sliver = slots.find((s) => s.localTime === '11:30')!;
    expect(snug.score).toBeGreaterThan(sliver.score);
    expect(sliver.reasons.join(' ')).toMatch(/unusable 15-minute gap/);
  });

  it('balances workload toward the lighter doctor', () => {
    const busy = doctor({
      doctorId: 'busy',
      bookings: [
        { start: at(MONDAY, '10:00'), end: at(MONDAY, '13:00') },
        { start: at(MONDAY, '14:00'), end: at(MONDAY, '16:45') },
      ],
    });
    const free = doctor({ doctorId: 'free' });
    const { slots } = findSlots(clinic, [busy, free], base);
    const collapsed = collapseByTime(slots);
    // at 16:45 both doctors are free; the collapsed view keeps the lighter-loaded one
    const at1645 = collapsed.find((s) => s.localTime === '16:45');
    expect(at1645?.doctorId).toBe('free');
    const freeSlot = slots.find((s) => s.doctorId === 'free' && s.localTime === '15:00')!;
    expect(freeSlot.reasons.join(' ')).toMatch(/lighter day/);
  });

  it('matches time-of-day preferences and spreads recommendations across days', () => {
    const res = findSlots(clinic, [doctor()], { ...base, days: 5, preference: 'AFTERNOON' });
    expect(res.recommended.length).toBeGreaterThan(0);
    const perDay = new Map<string, number>();
    for (const r of res.recommended) perDay.set(r.date, (perDay.get(r.date) ?? 0) + 1);
    for (const n of perDay.values()) expect(n).toBeLessThanOrEqual(2);
    expect(res.recommended.every((r) => r.reasons.some((x) => x.includes('afternoon')))).toBe(true);
    expect(res.nearest?.localTime).toBe('10:00');
    expect(res.availabilityByDate[MONDAY]).toBeGreaterThan(0);
  });
});

describe('checkSlot', () => {
  const opts = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return { now, date: MONDAY, startMinute: h * 60 + m };
  };

  it('accepts a free slot and rejects double bookings with a reason', () => {
    const booked = doctor({ bookings: [{ start: at(MONDAY, '10:00'), end: at(MONDAY, '11:15') }] });
    expect(checkSlot(clinic, booked, at(MONDAY, '15:00'), 60, 15, opts('15:00'))).toEqual({ ok: true });
    expect(checkSlot(clinic, booked, at(MONDAY, '10:30'), 60, 15, opts('10:30'))).toEqual({
      ok: false,
      reason: 'DOUBLE_BOOKING',
    });
  });

  it('rejects lunch, out-of-hours and past slots', () => {
    expect(checkSlot(clinic, doctor(), at(MONDAY, '12:30'), 60, 15, opts('12:30')).reason).toBe('BREAK');
    expect(checkSlot(clinic, doctor(), at(MONDAY, '17:30'), 60, 15, opts('17:30')).reason).toBe('OUTSIDE_HOURS');
    expect(
      checkSlot(clinic, doctor(), at(MONDAY, '10:00'), 60, 15, { ...opts('10:00'), now: at(MONDAY, '11:00') }).reason,
    ).toBe('LEAD_TIME');
  });
});

describe('idleGaps', () => {
  it('reports free windows and utilisation', () => {
    const d = doctor({ bookings: [{ start: at(MONDAY, '10:00'), end: at(MONDAY, '12:00') }] });
    const { gaps, utilization } = idleGaps(clinic, d, MONDAY);
    expect(gaps[0]).toMatchObject({ startMinute: 12 * 60, endMinute: 13 * 60 });
    expect(utilization).toBeCloseTo(120 / 420, 3);
  });
});
