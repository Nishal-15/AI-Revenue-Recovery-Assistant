import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Permission } from '@aesthetiq/shared';
import type { Request } from 'express';
import type { AuthUser, RequestMeta } from './auth-user';

export const IS_PUBLIC = 'isPublic';
/** Route needs no authentication (public website endpoints, webhooks). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ALLOW_MFA_PENDING = 'allowMfaPending';
/** Route is reachable by staff who still have to enrol in MFA. */
export const AllowMfaPending = () => SetMetadata(ALLOW_MFA_PENDING, true);

export const PERMISSIONS_KEY = 'permissions';
/** All listed permissions are required. */
export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

export interface AuditSpec {
  action: string;
  entityType?: string;
  /** route param holding the entity id */
  idParam?: string;
  /** route param holding the patient id (for PHI access reports) */
  patientParam?: string;
}
export const AUDIT_KEY = 'audit';
/** Write an audit-log row after the handler succeeds. Use on every PHI read and every mutation. */
export const Audit = (spec: AuditSpec) => SetMetadata(AUDIT_KEY, spec);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest<Request & { user: AuthUser }>().user;
});

export const ReqMeta = createParamDecorator((_: unknown, ctx: ExecutionContext): RequestMeta => {
  const req = ctx.switchToHttp().getRequest<Request>();
  return {
    ip: req.ip,
    userAgent: req.get('user-agent')?.slice(0, 300),
    requestId: req.get('x-request-id'),
  };
});
