import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Sentry } from '../instrument';
import { redact } from './redact';
import type { Request, Response } from 'express';

/**
 * Uniform error envelope. Never leaks stack traces, SQL or PHI to clients;
 * maps database constraint errors to meaningful HTTP codes.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();
    const requestId = req.get('x-request-id');

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let body: Record<string, unknown> = { code: 'INTERNAL_ERROR', message: 'Something went wrong' };

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const r = exception.getResponse();
      body =
        typeof r === 'string'
          ? { code: HttpStatus[status] ?? 'ERROR', message: r }
          : { code: HttpStatus[status] ?? 'ERROR', ...(r as object) };
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      const mapped = mapPrisma(exception);
      status = mapped.status;
      body = mapped.body;
    } else if (isExclusionViolation(exception)) {
      status = HttpStatus.CONFLICT;
      body = { code: 'SLOT_TAKEN', message: 'That time was just booked. Please pick another slot.' };
    }

    if (status >= 500) {
      // Logs and Sentry get the request id and a redacted stack: never PHI, tokens or keys.
      this.logger.error(`${req.method} ${req.route?.path ?? 'unknown-route'} ${status} rid=${requestId}`, redact(exception instanceof Error ? (exception.stack ?? exception.message) : String(exception)));
      Sentry.withScope((scope) => {
        scope.setTag('request_id', requestId ?? 'none');
        scope.setTag('route', `${req.method} ${req.route?.path ?? 'unknown'}`);
        const user = (req as Request & { user?: { id: string; role: string } }).user;
        if (user) scope.setUser({ id: user.id }).setTag('role', user.role);
        Sentry.captureException(exception);
      });
    }
    res.status(status).json({ statusCode: status, requestId, ...body });
  }
}

function mapPrisma(e: Prisma.PrismaClientKnownRequestError) {
  switch (e.code) {
    case 'P2002':
      return { status: 409, body: { code: 'ALREADY_EXISTS', message: 'A record with these details already exists' } };
    case 'P2025':
      return { status: 404, body: { code: 'NOT_FOUND', message: 'Record not found' } };
    case 'P2034':
      return { status: 409, body: { code: 'CONFLICT_RETRY', message: 'Please retry — the record changed meanwhile' } };
    case 'P2010':
      if (String(e.meta?.code) === '23P01') {
        return { status: 409, body: { code: 'SLOT_TAKEN', message: 'That time was just booked. Please pick another slot.' } };
      }
      break;
  }
  return { status: 500, body: { code: 'DATABASE_ERROR', message: 'Something went wrong' } };
}

function isExclusionViolation(e: unknown): boolean {
  return (
    e instanceof Prisma.PrismaClientUnknownRequestError &&
    /23P01|appointments_no_overlap/.test(e.message)
  );
}
