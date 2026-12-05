import { ForbiddenException } from '@nestjs/common';
import type { AuthUser } from './auth-user';

/**
 * Object-level authorisation. RBAC answers "may this role read records?";
 * this answers "may this *user* read *this patient's* records?" — patients only
 * ever reach their own data, even if they guess another id.
 */
export function assertPatientAccess(user: AuthUser, patientId: string): void {
  if (user.role === 'PATIENT' && user.patientId !== patientId) {
    throw new ForbiddenException('You can only access your own records');
  }
}

export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}
