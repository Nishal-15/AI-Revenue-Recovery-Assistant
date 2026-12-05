/**
 * Role-based access control.
 *
 * Permissions are fine-grained `resource:action` strings. Roles are bundles of
 * permissions. The API enforces them with the @RequirePermissions() decorator
 * and the web app uses the same map to hide navigation the user cannot use.
 * Patients get "own" permissions only — ownership is enforced in the services.
 */

export const ROLES = ['SUPER_ADMIN', 'CLINIC_ADMIN', 'DOCTOR', 'RECEPTIONIST', 'NURSE', 'FINANCE', 'PATIENT'] as const;
export type Role = (typeof ROLES)[number];

export const STAFF_ROLES: readonly Role[] = ['SUPER_ADMIN', 'CLINIC_ADMIN', 'DOCTOR', 'RECEPTIONIST', 'NURSE', 'FINANCE'];

/**
 * The roles this clinic uses for new staff and role changes. Clinic Admin, Nurse and Finance are no
 * longer offered; they stay in ROLES / STAFF_ROLES only so any existing account keeps working (and
 * keeps its sign-in code) until a Super Admin deactivates it or moves it to one of these roles.
 */
export const ASSIGNABLE_STAFF_ROLES = ['SUPER_ADMIN', 'DOCTOR', 'RECEPTIONIST'] as const satisfies readonly Role[];
export type AssignableStaffRole = (typeof ASSIGNABLE_STAFF_ROLES)[number];
export const isAssignableStaffRole = (role: Role): role is AssignableStaffRole => (ASSIGNABLE_STAFF_ROLES as readonly Role[]).includes(role);

/** Administrator roles may only be granted or changed by a Super Admin. */
export const ADMIN_ROLES: readonly Role[] = ['SUPER_ADMIN', 'CLINIC_ADMIN'];

export const ROLE_LABELS: Record<Role, string> = {
  SUPER_ADMIN: 'Super Admin',
  CLINIC_ADMIN: 'Clinic Admin',
  DOCTOR: 'Doctor',
  RECEPTIONIST: 'Receptionist',
  NURSE: 'Nurse',
  FINANCE: 'Finance',
  PATIENT: 'Patient',
};

export const PERMISSIONS = [
  // Patients & records
  'patient:create',
  'patient:read',
  'patient:update',
  'patient:search',
  /** Minimal identification (name, Patient ID, birth year, masked phone) — e.g. a nurse picking the right patient for an upload. */
  'patient:identify',
  /** Exact phone-number lookup that opens the full clinical profile (Super Admin, Doctor). */
  'patient:lookup',
  'record:read',
  'record:write',
  'clinical-note:write',
  'diagnosis:write',
  'treatment-plan:read',
  'treatment-plan:write',
  'prescription:write',
  'file:upload',
  'file:read',
  /** Archive a document (retention — no hard deletes). Patients never see clinical files. */
  'document:release',
  // Scheduling
  'appointment:read',
  'appointment:create',
  'appointment:approve',
  'appointment:reschedule',
  'appointment:cancel',
  'appointment:check-in',
  'waiting-room:manage',
  'schedule:manage',
  /** Follow-up review dates: see them, and schedule / reschedule / complete / cancel them. */
  'review:read',
  'review:manage',
  // Billing
  'billing:read',
  'billing:write',
  /** Create and issue GST invoices (front desk included). Voiding, refunds and EMI stay with billing:write / refund:issue. */
  'invoice:create',
  'payment:record',
  'refund:issue',
  'finance:report',
  /** Revenue Recovery: missed enquiries, patients who haven't returned, overdue follow-ups (Super Admin, Doctor, Receptionist). */
  'recovery:use',
  // Administration
  'user:manage',
  'service:manage',
  'doctor:manage',
  'analytics:read',
  'audit:read',
  'content:manage',
  'marketing:ai',
  'settings:manage',
  'notification:send',
  // Patient self-service
  'self:read',
  'self:book',
  'self:pay',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const RECEPTIONIST: Permission[] = [
  'patient:create',
  'patient:read',
  'patient:update',
  'patient:search',
  'appointment:read',
  'appointment:create',
  'appointment:approve',
  'appointment:reschedule',
  'appointment:cancel',
  'appointment:check-in',
  'waiting-room:manage',
  'billing:read',
  'invoice:create',
  'payment:record',
  // No Communications (message log / resend): Super Admin only (clinic decision).
  'patient:identify',
  // Front desk can add documents (scanned forms, reports patients bring in) but, like nurses, not open them.
  'file:upload',
  // ...and schedules follow-up reviews (the Nurse role is no longer offered).
  'review:read',
  'review:manage',
  // No Revenue Recovery: Super Admin and Doctors only (clinic decision).
];

/**
 * Nurse: identify the right patient, upload documents and schedule follow-up reviews — nothing more.
 * No record/treatment-plan reading, no file viewing or downloading, no appointment data.
 * Any extra nurse access must be granted here explicitly, never by accident.
 */
const NURSE: Permission[] = ['patient:identify', 'file:upload', 'review:read', 'review:manage'];

const DOCTOR: Permission[] = [
  'patient:identify',
  'patient:lookup',
  'document:release',
  'patient:read',
  'patient:update',
  'patient:search',
  'record:read',
  'record:write',
  'clinical-note:write',
  'diagnosis:write',
  'treatment-plan:read',
  'treatment-plan:write',
  'prescription:write',
  'file:upload',
  'file:read',
  'appointment:read',
  // Doctors book, confirm, decline, reschedule and cancel in their own diary (enforced per appointment in the API).
  'appointment:create',
  'appointment:approve',
  'appointment:cancel',
  'appointment:reschedule',
  'appointment:check-in',
  'waiting-room:manage',
  'review:read',
  'review:manage',
  'billing:read',
  // No Revenue Recovery: Super Admin only (clinic decision).
];

const FINANCE: Permission[] = [
  'patient:read',
  'patient:search',
  'billing:read',
  'billing:write',
  'invoice:create',
  'payment:record',
  'refund:issue',
  'finance:report',
  'analytics:read',
  'treatment-plan:read',
];

/** Patients: their visits, requests, reviews (with their own reminders) and notifications — nothing else. */
const PATIENT: Permission[] = ['self:read', 'self:book'];

/**
 * Patient files (X-rays, lab reports, records, photos): uploaded by Super Admin,
 * Doctor and Nurse; opened/downloaded only by Super Admin and Doctor.
 */
const FILE_PERMISSIONS: readonly Permission[] = ['file:upload', 'file:read', 'document:release', 'patient:lookup'];

/** Clinic Admin runs the clinic: everything except platform-level settings, patient files, clinical phone lookup and Revenue Recovery. */
const CLINIC_ADMIN: Permission[] = PERMISSIONS.filter(
  (p) => !p.startsWith('self:') && p !== 'settings:manage' && p !== 'recovery:use' && !FILE_PERMISSIONS.includes(p),
);

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  SUPER_ADMIN: new Set(PERMISSIONS.filter((p) => !p.startsWith('self:'))),
  CLINIC_ADMIN: new Set(CLINIC_ADMIN),
  DOCTOR: new Set(DOCTOR),
  RECEPTIONIST: new Set(RECEPTIONIST),
  NURSE: new Set(NURSE),
  FINANCE: new Set(FINANCE),
  PATIENT: new Set(PATIENT),
};

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

export function canAll(role: Role, permissions: readonly Permission[]): boolean {
  return permissions.every((p) => can(role, p));
}

/** Whether `actor` may create, modify or assign an account with `target` role. */
export function canManageRole(actor: Role, target: Role): boolean {
  if (!can(actor, 'user:manage') || target === 'PATIENT') return false;
  return actor === 'SUPER_ADMIN' || !ADMIN_ROLES.includes(target);
}

export function isStaff(role: Role): boolean {
  return STAFF_ROLES.includes(role);
}

/** Staff sign in with password + a one-time code sent to them (email / SMS); tokens without it are refused. */
/**
 * Emailed sign-in code (second factor): administrators only, as the clinic decided. Receptionists,
 * doctors and patients sign in with their password (or Google). Keep strong, unique passwords.
 */
export function mfaRequiredFor(role: Role): boolean {
  return role === 'SUPER_ADMIN' || role === 'CLINIC_ADMIN';
}

/** Which interface a role signs in to. The API enforces permissions; this only routes people. */
export type Portal = 'admin' | 'reception' | 'doctor' | 'nurse' | 'patient';
export function portalFor(role: Role): Portal {
  if (role === 'PATIENT') return 'patient';
  if (role === 'DOCTOR') return 'doctor';
  if (role === 'RECEPTIONIST') return 'reception';
  if (role === 'NURSE') return 'nurse';
  return 'admin';
}
/** Home path of each portal in the web app. */
export const PORTAL_HOME: Record<Portal, string> = { admin: '/admin', reception: '/reception', doctor: '/doctor', nurse: '/nurse', patient: '/portal' };
