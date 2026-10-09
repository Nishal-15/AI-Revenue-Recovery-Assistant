import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Observable, tap } from 'rxjs';
import type { AuthUser } from '../../common/auth-user';
import { AUDIT_KEY, type AuditSpec } from '../../common/decorators';
import { AuditService } from './audit.service';

/** Writes an audit row for every handler decorated with @Audit once it succeeds. */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const spec = this.reflector.get<AuditSpec | undefined>(AUDIT_KEY, ctx.getHandler());
    if (!spec) return next.handle();
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();

    return next.handle().pipe(
      tap((result) => {
        const r = (result ?? {}) as { id?: unknown; patientId?: unknown };
        const params = req.params as Record<string, string | undefined>;
        void this.audit.record({
          actorId: req.user?.id,
          actorRole: req.user?.role,
          action: spec.action,
          entityType: spec.entityType,
          entityId: (spec.idParam && params[spec.idParam]) || (typeof r.id === 'string' ? r.id : undefined),
          patientId:
            (spec.patientParam && params[spec.patientParam]) ||
            (typeof r.patientId === 'string' ? r.patientId : undefined) ||
            req.user?.patientId,
          ip: req.ip,
          userAgent: req.get('user-agent')?.slice(0, 300),
          requestId: req.get('x-request-id'),
          metadata: { method: req.method, path: req.route?.path },
        });
      }),
    );
  }
}
