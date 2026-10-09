/**
 * Role-based access control.
 *
 * Permissions are fine-grained `resource:action` strings. Roles are bundles of
 * permissions. The API enforces them with the @RequirePermissions() decorator
 * and the web app uses the same map to hide navigation the user cannot use.
 * Patients get "own" permissions only — ownership is enforced in the services.
 */

export const ROLES = ['SUPER_ADMIN', 'DOCTOR', 'RECEPTIONIST', 'NURSE', 'FINANCE', 'PATIENT'] as const;
export type Role = (typeof ROLES)[number];

export const STAFF_ROLES: readonly Role[] = ['SUPER_ADMIN', 'DOCTOR', 'RECEPTIONIST', 'NURSE', 'FINANCE'];

export const PERMISSIONS = [
  // Patients & records
  'patient:create',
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
  // Scheduling
  'appointment:read',
  'appointment:create',
  'appointment:approve',
  'appointment:reschedule',
  'appointment:cancel',
  'appointment:check-in',
  'waiting-room:manage',
  'schedule:manage',
  // Billing
  'billing:read',
  'billing:write',
  'payment:record',
  'refund:issue',
  'finance:report',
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
  'self:consent',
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
  'payment:record',
  'notification:send',
  'file:upload',
];

const NURSE: Permission[] = [
  'patient:read',
  'patient:search',
  'record:read',
  'treatment-plan:read',
  'file:upload',
  'file:read',
  'appointment:read',
  'appointment:check-in',
  'waiting-room:manage',
];

const DOCTOR: Permission[] = [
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
  'appointment:reschedule',
  'appointment:check-in',
  'waiting-room:manage',
  'billing:read',
];

const FINANCE: Permission[] = [
  'patient:read',
  'patient:search',
  'billing:read',
  'billing:write',
  'payment:record',
  'refund:issue',
  'finance:report',
  'analytics:read',
  'treatment-plan:read',
];

const PATIENT: Permission[] = ['self:read', 'self:book', 'self:pay', 'self:consent'];

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  SUPER_ADMIN: new Set(PERMISSIONS.filter((p) => !p.startsWith('self:'))),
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

export function isStaff(role: Role): boolean {
  return STAFF_ROLES.includes(role);
}

/** Staff accounts must enrol in TOTP MFA before they can use anything but the enrolment endpoints. */
export function mfaRequiredFor(role: Role): boolean {
  return isStaff(role);
}
