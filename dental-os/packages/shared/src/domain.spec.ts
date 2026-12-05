import { normalizePhone } from './identifiers';
import { assertTransition, canTransition, generateBookingReference } from './appointments';
import { computeInvoice, emiSchedule } from './billing';
import { financialYearLabel, formatInvoiceNumber, formatPatientCode, parsePatientCode } from './identifiers';
import { ASSIGNABLE_STAFF_ROLES, can, canManageRole, isAssignableStaffRole, mfaRequiredFor, portalFor, ROLE_PERMISSIONS } from './rbac';
import { reviewCreateSchema, reviewReminderAt, reviewReminderProblem, reviewUpdateSchema } from './reviews';
import { predictNoShow, trainNoShowModel } from './scheduling/no-show';
import { bookingRequestSchema, createStaffSchema, registerPatientSchema } from './schemas';

describe('identifiers', () => {
  it('formats and parses patient codes', () => {
    expect(formatPatientCode(2026, 1)).toBe('AF-2026-000001');
    expect(parsePatientCode('af-2026-000042')).toEqual({ year: 2026, sequence: 42 });
    expect(parsePatientCode('AF-26-1')).toBeNull();
    expect(() => formatPatientCode(2026, 1_000_000)).toThrow();
  });

  it('computes Indian financial years and invoice numbers', () => {
    expect(financialYearLabel(new Date('2026-10-08T06:00:00Z'))).toBe('2627');
    expect(financialYearLabel(new Date('2027-03-31T10:00:00Z'))).toBe('2627');
    expect(financialYearLabel(new Date('2027-03-31T19:00:00Z'))).toBe('2728'); // already 1 Apr in IST
    expect(formatInvoiceNumber('2627', 123)).toBe('AF/2627/000123');
    expect(formatInvoiceNumber('2627', 123).length).toBeLessThanOrEqual(16);
  });

  it('generates unambiguous booking references', () => {
    const ref = generateBookingReference();
    expect(ref).toMatch(/^AQ-[A-HJ-NP-Z2-9]{6}$/);
  });
});

describe('appointment state machine', () => {
  it('allows the approval flow and blocks illegal jumps', () => {
    expect(canTransition('PENDING', 'CONFIRMED')).toBe(true);
    expect(canTransition('CONFIRMED', 'CHECKED_IN')).toBe(true);
    expect(canTransition('COMPLETED', 'PENDING')).toBe(false);
    expect(() => assertTransition('REJECTED', 'CONFIRMED')).toThrow();
  });
});

describe('rbac', () => {
  it('maps roles to permissions', () => {
    expect(can('RECEPTIONIST', 'appointment:approve')).toBe(true);
    expect(can('RECEPTIONIST', 'clinical-note:write')).toBe(false);
    expect(can('DOCTOR', 'prescription:write')).toBe(true);
    expect(can('FINANCE', 'refund:issue')).toBe(true);
    expect(can('NURSE', 'billing:write')).toBe(false);
    expect(can('PATIENT', 'patient:read')).toBe(false);
    expect(can('SUPER_ADMIN', 'audit:read')).toBe(true);
    // Sign-in code for administrators only (clinic decision); everyone else signs in with a password.
    expect(mfaRequiredFor('SUPER_ADMIN')).toBe(true);
    expect(mfaRequiredFor('DOCTOR')).toBe(false);
    expect(mfaRequiredFor('RECEPTIONIST')).toBe(false);
    expect(mfaRequiredFor('CLINIC_ADMIN')).toBe(true);
    expect(can('CLINIC_ADMIN', 'user:manage')).toBe(true);
    expect(can('CLINIC_ADMIN', 'settings:manage')).toBe(false);
    expect(canManageRole('CLINIC_ADMIN', 'RECEPTIONIST')).toBe(true);
    expect(canManageRole('CLINIC_ADMIN', 'SUPER_ADMIN')).toBe(false);
    expect(canManageRole('CLINIC_ADMIN', 'CLINIC_ADMIN')).toBe(false);
    expect(canManageRole('SUPER_ADMIN', 'CLINIC_ADMIN')).toBe(true);
    expect(canManageRole('RECEPTIONIST', 'NURSE')).toBe(false);
    expect(mfaRequiredFor('PATIENT')).toBe(false);
  });

  it('restricts patient files: upload by admin/doctor/nurse/receptionist, view by admin/doctor only', () => {
    expect(can('SUPER_ADMIN', 'file:upload') && can('SUPER_ADMIN', 'file:read')).toBe(true);
    expect(can('DOCTOR', 'file:upload') && can('DOCTOR', 'file:read')).toBe(true);
    for (const r of ['NURSE', 'RECEPTIONIST'] as const) {
      expect(can(r, 'file:upload')).toBe(true);
      expect(can(r, 'file:read')).toBe(false);
    }
    for (const r of ['CLINIC_ADMIN', 'FINANCE', 'PATIENT'] as const) {
      expect(can(r, 'file:upload')).toBe(false);
      expect(can(r, 'file:read')).toBe(false);
    }
  });

  it('lets the front desk create invoices but not void them or refund', () => {
    for (const r of ['SUPER_ADMIN', 'CLINIC_ADMIN', 'FINANCE', 'RECEPTIONIST'] as const) expect(can(r, 'invoice:create')).toBe(true);
    for (const r of ['DOCTOR', 'NURSE', 'PATIENT'] as const) expect(can(r, 'invoice:create')).toBe(false);
    expect(can('RECEPTIONIST', 'billing:write')).toBe(false);
    expect(can('RECEPTIONIST', 'refund:issue')).toBe(false);
  });

  it('offers only Super Admin, Doctor and Receptionist for new staff', () => {
    expect([...ASSIGNABLE_STAFF_ROLES]).toEqual(['SUPER_ADMIN', 'DOCTOR', 'RECEPTIONIST']);
    for (const role of ['CLINIC_ADMIN', 'NURSE', 'FINANCE', 'PATIENT'] as const) {
      expect(isAssignableStaffRole(role)).toBe(false);
      expect(createStaffSchema.safeParse({ email: 'x@clinic.test', firstName: 'A', lastName: 'B', role }).success).toBe(false);
    }
    expect(createStaffSchema.safeParse({ email: 'x@clinic.test', firstName: 'A', lastName: 'B', role: 'RECEPTIONIST' }).success).toBe(true);
    // Existing accounts with an older role still count as staff; like other non-admins they sign in with a password.
    expect(mfaRequiredFor('NURSE')).toBe(false);
  });

  it('opens Revenue Recovery to Super Admin, Doctor and Receptionist only', () => {
    expect(can('SUPER_ADMIN', 'recovery:use')).toBe(true);
    // Communications (the message log and resend) is for the Super Admin only.
    expect(can('SUPER_ADMIN', 'notification:send')).toBe(true);
    for (const r of ['RECEPTIONIST', 'DOCTOR'] as const) expect(can(r, 'notification:send')).toBe(false);
    for (const r of ['DOCTOR', 'RECEPTIONIST', 'CLINIC_ADMIN', 'NURSE', 'FINANCE', 'PATIENT'] as const) expect(can(r, 'recovery:use')).toBe(false);
  });

  it('limits nurses to identifying patients, uploading and scheduling reviews', () => {
    expect([...ROLE_PERMISSIONS.NURSE].sort()).toEqual(['file:upload', 'patient:identify', 'review:manage', 'review:read']);
    for (const p of ['patient:read', 'record:read', 'treatment-plan:read', 'file:read', 'patient:search', 'patient:lookup', 'appointment:read'] as const) expect(can('NURSE', p)).toBe(false);
  });

  it('lets Super Admin, Clinic Admin, Doctor, Receptionist and Nurse schedule reviews — and nobody else', () => {
    for (const r of ['SUPER_ADMIN', 'CLINIC_ADMIN', 'DOCTOR', 'RECEPTIONIST', 'NURSE'] as const) expect(can(r, 'review:read') && can(r, 'review:manage')).toBe(true);
    for (const r of ['FINANCE', 'PATIENT'] as const) expect(can(r, 'review:manage')).toBe(false);
  });

  it('keeps the patient portal to visits, requests, reviews and reminders', () => {
    expect([...ROLE_PERMISSIONS.PATIENT].sort()).toEqual(['self:book', 'self:read']);
  });

  it('computes review reminders in clinic time and rejects ones after the review day', () => {
    const tz = 'Asia/Kolkata';
    // 1 day before a 20 Oct review at 09:00 IST = 19 Oct 03:30 UTC
    expect(reviewReminderAt('2026-10-20', 1, '09:00', tz).toISOString()).toBe('2026-10-19T03:30:00.000Z');
    const now = new Date('2026-10-15T00:00:00Z');
    expect(reviewReminderProblem(new Date('2026-10-19T03:30:00Z'), '2026-10-20', now, tz)).toBeNull();
    // 23:59 IST on the review day is fine; midnight after it is not
    expect(reviewReminderProblem(new Date('2026-10-20T18:29:00Z'), '2026-10-20', now, tz)).toBeNull();
    expect(reviewReminderProblem(new Date('2026-10-20T18:30:00Z'), '2026-10-20', now, tz)).toMatch(/on or before/);
    expect(reviewReminderProblem(new Date('2026-10-14T00:00:00Z'), '2026-10-20', now, tz)).toMatch(/still ahead/);
  });

  it('validates review input', () => {
    expect(reviewCreateSchema.safeParse({ patientId: 'p1', reviewDate: '2026-10-20', period: 'MORNING', purpose: 'Healing check' }).success).toBe(true);
    expect(reviewCreateSchema.safeParse({ patientId: 'p1', reviewDate: '20/10/2026' }).success).toBe(false);
    expect(reviewUpdateSchema.safeParse({}).success).toBe(false);
    expect(reviewUpdateSchema.safeParse({ doctorId: null }).success).toBe(true);
  });

  it('routes each role to its own portal', () => {
    expect(portalFor('SUPER_ADMIN')).toBe('admin');
    expect(portalFor('CLINIC_ADMIN')).toBe('admin');
    expect(portalFor('RECEPTIONIST')).toBe('reception');
    expect(portalFor('DOCTOR')).toBe('doctor');
    expect(portalFor('NURSE')).toBe('nurse');
    expect(portalFor('PATIENT')).toBe('patient');
  });

  it('keeps clinical phone lookup and document release to Super Admin and Doctor', () => {
    for (const p of ['patient:lookup', 'document:release'] as const) {
      expect(can('SUPER_ADMIN', p)).toBe(true);
      expect(can('DOCTOR', p)).toBe(true);
      for (const r of ['CLINIC_ADMIN', 'RECEPTIONIST', 'NURSE', 'FINANCE', 'PATIENT'] as const) expect(can(r, p)).toBe(false);
    }
  });

  it('lets doctors book, approve and reschedule', () => {
    expect(can('DOCTOR', 'appointment:create')).toBe(true);
    expect(can('DOCTOR', 'appointment:approve')).toBe(true);
    expect(can('DOCTOR', 'appointment:reschedule')).toBe(true);
  });
});

describe('GST invoice maths', () => {
  const lines = [
    { description: 'Root canal (molar)', quantity: 1, unitPricePaise: 850000, gstRate: 0 },
    { description: 'In-office whitening', quantity: 1, unitPricePaise: 1800000, discountPaise: 100000, gstRate: 18 },
  ];

  it('splits CGST/SGST for intra-state supply', () => {
    const t = computeInvoice(lines, { clinicStateCode: '27', placeOfSupplyStateCode: '27' });
    expect(t.taxablePaise).toBe(850000 + 1700000);
    expect(t.cgstPaise).toBe(153000);
    expect(t.sgstPaise).toBe(153000);
    expect(t.igstPaise).toBe(0);
    expect(t.grandTotalPaise).toBe(2550000 + 306000);
    expect(t.grandTotalPaise % 100).toBe(0);
  });

  it('uses IGST for inter-state supply', () => {
    const t = computeInvoice(lines, { clinicStateCode: '27', placeOfSupplyStateCode: '29' });
    expect(t.igstPaise).toBe(306000);
    expect(t.cgstPaise + t.sgstPaise).toBe(0);
    expect(t.interState).toBe(true);
  });

  it('builds EMI schedules that sum to the principal', () => {
    const plan = emiSchedule(10000001, 6, new Date('2026-11-05T00:00:00Z'));
    expect(plan).toHaveLength(6);
    expect(plan.reduce((s, p) => s + p.amountPaise, 0)).toBe(10000001);
    expect(plan[5].dueDate.toISOString().slice(0, 10)).toBe('2027-04-05');
  });
});

describe('no-show model', () => {
  const base = {
    priorAppointments: 6,
    priorNoShows: 0,
    priorLateCancellations: 0,
    leadTimeDays: 2,
    isNewPatient: false,
    hour: 11,
    dayOfWeek: 3,
    confirmedReminder: true,
    depositPaid: false,
    bookedOnline: false,
  };

  it('ranks a reliable patient below a habitual no-show', () => {
    const low = predictNoShow(base);
    const high = predictNoShow({ ...base, priorNoShows: 4, confirmedReminder: false, leadTimeDays: 40 });
    expect(low.band).toBe('LOW');
    expect(high.probability).toBeGreaterThan(low.probability);
    expect(high.drivers[0]).toBe('History of missed appointments');
  });

  it('trains toward the observed signal', () => {
    const samples = Array.from({ length: 400 }, (_, i) => {
      const noShow = i % 4 === 0;
      return {
        noShow,
        features: { ...base, priorNoShows: noShow ? 3 : 0, confirmedReminder: !noShow },
      };
    });
    const model = trainNoShowModel(samples, { epochs: 300 });
    const p1 = predictNoShow({ ...base, priorNoShows: 3, confirmedReminder: false }, model).probability;
    const p0 = predictNoShow(base, model).probability;
    expect(p1).toBeGreaterThan(0.5);
    expect(p0).toBeLessThan(0.2);
  });
});

describe('schemas', () => {
  it('requires explicit consent on bookings', () => {
    const r = bookingRequestSchema.safeParse({
      serviceId: 'svc_12345678',
      doctorId: 'doc_12345678',
      start: '2026-10-12T04:30:00.000Z',
      consentToContact: false,
    });
    expect(r.success).toBe(false);
  });

  it('enforces strong patient passwords', () => {
    const r = registerPatientSchema.safeParse({
      firstName: 'Asha',
      lastName: 'Rao',
      email: 'asha@example.com',
      phone: '+919800000000',
      dateOfBirth: '1990-01-01',
      gender: 'FEMALE',
      password: 'weak',
      acceptPrivacyPolicy: true,
    });
    expect(r.success).toBe(false);
  });
});

describe('normalizePhone', () => {
  it('normalises Indian numbers in every common format to the same E.164 value', () => {
    for (const v of ['9820012345', '98200 12345', '098200-12345', '919820012345', '+91 98200 12345', '+91-9820012345', '00919820012345']) {
      expect(normalizePhone(v)).toBe('+919820012345');
    }
  });
  it('keeps foreign numbers that carry a country code', () => {
    expect(normalizePhone('+44 20 7946 0958')).toBe('+442079460958');
    expect(normalizePhone('0044 20 7946 0958')).toBe('+442079460958');
  });
  it('rejects things that are not phone numbers', () => {
    for (const v of ['', '   ', 'abc', '12', '+123', '1234567890123456789']) expect(normalizePhone(v)).toBeNull();
  });
});
