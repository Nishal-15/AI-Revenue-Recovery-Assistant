import type { Role } from '@aesthetiq/shared';

/** Claims carried in the short-lived access JWT. */
export interface AccessTokenClaims {
  sub: string;
  role: Role;
  /** patient id, for PATIENT role */
  pid?: string;
  /** doctor id, for DOCTOR role */
  did?: string;
  /** session id (refresh-token family) */
  sid: string;
  /** true once the user passed (or doesn't need) a second factor */
  mfa: boolean;
  /** issued-at in milliseconds (JWT iat is only whole seconds) — used for instant revocation */
  ims?: number;
}

export interface AuthUser {
  id: string;
  role: Role;
  patientId?: string;
  doctorId?: string;
  sessionId: string;
  mfaSatisfied: boolean;
}

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}
