import { randomBytes } from 'node:crypto';

process.env.DATABASE_URL = 'postgresql://test';
process.env.JWT_ACCESS_SECRET = 'a'.repeat(48);
process.env.JWT_MFA_SECRET = 'b'.repeat(48);
process.env.FIELD_ENCRYPTION_KEY = randomBytes(32).toString('base64');

import { ArgumentsHost, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import RedisMock from 'ioredis-mock';
import { z } from 'zod';
import type { Env } from '../config/env';
import { productionProblems } from '../config/env';
import { SecurityMonitor, SECURITY_THRESHOLDS } from '../modules/notifications/security-monitor';
import { WebhookReplayGuard } from '../redis/redis.module';
import type { AuthUser } from './auth-user';
import { AUDIT_KEY } from './decorators';
import { AppThrottlerGuard } from './guards';
import { HttpExceptionFilter } from './http-exception.filter';
import { PatientAccessService, PatientScopeGuard } from './patient-access';
import { redact } from './redact';
import { sanitizeInput } from './sanitize';
import { ZodPipe } from './zod.pipe';

const user = (role: AuthUser['role'], extra: Partial<AuthUser> = {}): AuthUser => ({ id: `u-${role}`, role, sessionId: 's', mfaSatisfied: true, ...extra });

describe('Input sanitisation', () => {
  it('removes control and bidi-override characters but keeps scripts, emoji joiners and newlines', () => {
    const input = { name: 'Asha\u0000 R‮aman', note: 'line 1\nline 2', tamil: 'சுப்ரமணியம்', family: '👨‍👩‍👧' };
    expect(sanitizeInput(input)).toEqual({ name: 'Asha Raman', note: 'line 1\nline 2', tamil: 'சுப்ரமணியம்', family: '👨‍👩‍👧' });
  });

  it('drops prototype-pollution keys', () => {
    const out = sanitizeInput(JSON.parse('{"a":1,"__proto__":{"admin":true},"constructor":{"x":1}}')) as Record<string, unknown>;
    expect(out).toEqual({ a: 1 });
    expect(({} as { admin?: boolean }).admin).toBeUndefined();
  });

  it('runs in ZodPipe before validation and unknown keys are stripped', () => {
    const pipe = new ZodPipe(z.object({ name: z.string().max(5) }));
    expect(pipe.transform({ name: 'Ab\u0007cde', role: 'SUPER_ADMIN' })).toEqual({ name: 'Abcde' });
  });
});

describe('Log and error redaction', () => {
  it('removes emails, phone numbers, tokens, keys and database passwords', () => {
    const out = redact(
      'patient asha@example.com +91 98765 43210 Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop postgresql://postgres:S3cret!@db.host:6543/x password=hunter2 AIzaSyA1234567890abcdefghijklmnop',
    );
    for (const leaked of ['asha@example.com', '98765 43210', 'eyJhbGciOiJIUzI1NiJ9', 'S3cret!', 'hunter2', 'AIzaSyA1234567890']) expect(out).not.toContain(leaked);
    expect(out).toContain('postgresql://postgres:[redacted]@db.host');
  });

  it('never sends internal error details to the client', () => {
    const json = jest.fn();
    const res = { status: jest.fn(() => ({ json })) };
    const host = {
      switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ method: 'GET', path: '/x', get: () => 'rid-1', route: { path: '/x' } }) }),
    } as unknown as ArgumentsHost;
    new HttpExceptionFilter().catch(new Error('connect ECONNREFUSED postgresql://admin:pw@10.0.0.5 at Pool.connect (/app/node_modules/pg/x.js:1:1)'), host);
    expect(res.status).toHaveBeenCalledWith(500);
    const body = json.mock.calls[0]![0];
    expect(body).toEqual({ statusCode: 500, requestId: 'rid-1', code: 'INTERNAL_ERROR', message: 'Something went wrong' });
    expect(JSON.stringify(body)).not.toMatch(/stack|postgresql|node_modules/);
  });

  it('keeps 4xx messages but adds no stack', () => {
    const json = jest.fn();
    const res = { status: jest.fn(() => ({ json })) };
    const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ get: () => undefined }) }) } as unknown as ArgumentsHost;
    new HttpExceptionFilter().catch(new ForbiddenException('nope'), host);
    expect(JSON.stringify(json.mock.calls[0]![0])).not.toContain('stack');
  });
});

describe('Rate limits per verified user', () => {
  const guard = Object.create(AppThrottlerGuard.prototype) as AppThrottlerGuard & { getTracker(req: unknown): Promise<string> };
  it('keys on the signed-in user, or the IP address when signed out', async () => {
    await expect(guard.getTracker({ user: user('DOCTOR'), ip: '1.1.1.1' })).resolves.toBe('user:u-DOCTOR');
    await expect(guard.getTracker({ ip: '1.1.1.1' })).resolves.toBe('ip:1.1.1.1');
  });
});

describe('Webhook replay protection', () => {
  it('acts on each provider event once', async () => {
    const replay = new WebhookReplayGuard(new RedisMock() as never);
    await expect(replay.firstDelivery('razorpay', 'evt_1')).resolves.toBe(true);
    await expect(replay.firstDelivery('razorpay', 'evt_1')).resolves.toBe(false);
    await expect(replay.firstDelivery('razorpay', 'evt_2')).resolves.toBe(true);
  });
});

describe('Patient-level access', () => {
  const setup = (assigned: string[] = []) => {
    const prisma = { patient: { findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.filter((id) => assigned.includes(id)).map((id) => ({ id }))) } };
    const audit = { record: jest.fn(async () => undefined) };
    return { access: new PatientAccessService(prisma as never, audit as never), audit, prisma };
  };

  it('patients reach only their own record; a manipulated id is refused and audited', async () => {
    const { access, audit } = setup();
    await expect(access.assert(user('PATIENT', { patientId: 'pA' }), 'pA')).resolves.toBeUndefined();
    await expect(access.assert(user('PATIENT', { patientId: 'pA' }), 'pB')).rejects.toBeInstanceOf(ForbiddenException);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'security.access_denied', entityId: 'pB' }));
  });

  it('doctors reach only patients assigned to them', async () => {
    const { access } = setup(['mine']);
    const doctor = user('DOCTOR', { doctorId: 'd1' });
    await expect(access.assert(doctor, 'mine')).resolves.toBeUndefined();
    await expect(access.assert(doctor, 'not-mine')).rejects.toThrow('isn’t assigned to you');
    await expect(access.filter(doctor, [{ id: 'mine' }, { id: 'not-mine' }])).resolves.toEqual([{ id: 'mine' }]);
    await expect(access.assert(user('DOCTOR'), 'mine')).rejects.toBeInstanceOf(ForbiddenException); // no doctor profile
  });

  it('other staff are limited by their role permissions only', async () => {
    const { access, prisma } = setup();
    await expect(access.assert(user('RECEPTIONIST'), 'any')).resolves.toBeUndefined();
    expect(prisma.patient.findMany).not.toHaveBeenCalled();
  });

  it('the global guard checks the patient named by the route', async () => {
    const { access } = setup([]);
    const reflector = new Reflector();
    const handler = () => undefined;
    Reflect.defineMetadata(AUDIT_KEY, { action: 'record.read', patientParam: 'id' }, handler);
    const ctx = (params: Record<string, string>, u?: AuthUser) =>
      ({ getHandler: () => handler, switchToHttp: () => ({ getRequest: () => ({ params, user: u, path: '/patients/x' }) }) }) as unknown as ExecutionContext;
    const guard = new PatientScopeGuard(reflector, access);
    await expect(guard.canActivate(ctx({ id: 'pB' }, user('DOCTOR', { doctorId: 'd1' })))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(guard.canActivate(ctx({ id: 'pB' }, user('SUPER_ADMIN')))).resolves.toBe(true);
  });
});

describe('Security monitor', () => {
  const setup = () => {
    const notifications = { publishAdminEvent: jest.fn(async () => undefined) };
    const inbox = { notifyUser: jest.fn(async () => null), notifyRoles: jest.fn(async () => undefined) };
    const audit = { record: jest.fn(async () => undefined) };
    const monitor = new SecurityMonitor(new RedisMock() as never, notifications as never, inbox as never, audit as never);
    return { monitor, notifications, inbox, audit };
  };

  it('alerts once on a bulk download', async () => {
    const { monitor, notifications, audit } = setup();
    for (let i = 0; i <= SECURITY_THRESHOLDS.downloadsPerHour + 5; i++) await monitor.onAudit({ actorId: 'u1', actorRole: 'DOCTOR', action: 'file.download', patientId: 'p1' });
    expect(notifications.publishAdminEvent).toHaveBeenCalledTimes(1);
    expect(notifications.publishAdminEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'security.bulk_download' }));
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'security.alert' }));
  });

  it('alerts when one person opens many different patients', async () => {
    const { monitor, notifications } = setup();
    for (let i = 0; i <= SECURITY_THRESHOLDS.distinctPatientsPerHour; i++) await monitor.onAudit({ actorId: 'u2', actorRole: 'RECEPTIONIST', action: 'patient.read', patientId: `p${i}` });
    expect(notifications.publishAdminEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'security.unusual_access' }));
  });

  it('tells the person about a sign-in from a new network (not the first one)', async () => {
    const { monitor, inbox } = setup();
    await monitor.onAudit({ actorId: 'u3', actorRole: 'PATIENT', action: 'auth.login', ip: '10.0.0.1' });
    await monitor.onAudit({ actorId: 'u3', actorRole: 'PATIENT', action: 'auth.login', ip: '10.0.0.1' });
    expect(inbox.notifyUser).not.toHaveBeenCalled();
    await monitor.onAudit({ actorId: 'u3', actorRole: 'PATIENT', action: 'auth.login', ip: '203.0.113.9' });
    expect(inbox.notifyUser).toHaveBeenCalledWith('u3', expect.objectContaining({ type: 'security.new_sign_in' }));
  });

  it('flags id guessing (repeated refusals)', async () => {
    const { monitor, notifications } = setup();
    for (let i = 0; i < SECURITY_THRESHOLDS.deniedPer10Min; i++) await monitor.onAudit({ actorId: 'u4', actorRole: 'PATIENT', action: 'security.access_denied', entityId: `p${i}` });
    expect(notifications.publishAdminEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'security.probing' }));
  });
});

describe('Production configuration', () => {
  const base = {
    NODE_ENV: 'production', REDIS_URL: 'rediss://default:x@eu1.upstash.io:6379', EMAIL_PROVIDER: 'smtp', NOTIFICATIONS_DRY_RUN: false, STORAGE_DRIVER: 's3',
    MALWARE_SCAN_MODE: 'clamav', CLAMAV_HOST: 'clamav', APP_URL: 'https://app.clinic.in', CORS_ORIGINS: 'https://app.clinic.in',
    JWT_ACCESS_SECRET: 'a'.repeat(48), JWT_MFA_SECRET: 'b'.repeat(48), DATABASE_URL: 'postgresql://u:p@h/db?sslmode=require',
  } as unknown as Env;

  it('refuses AI patient chats until the data-processing terms are confirmed', () => {
    const ai = { ...base, GEMINI_API_KEY: 'k', AI_PORTAL_ASSISTANT_ENABLED: true } as Env;
    expect(productionProblems(ai).join()).toMatch(/AI_DATA_PROCESSING_AGREEMENT/);
    expect(productionProblems({ ...ai, AI_DATA_PROCESSING_AGREEMENT: true } as Env)).toEqual([]);
  });

  it('requires TLS to Redis', () => {
    expect(productionProblems({ ...base, REDIS_URL: 'redis://red-x:6379' } as Env).join()).toMatch(/rediss/);
  });
});

describe('Audit log under load', () => {
  it('writes one entry at a time per process, so it never holds more than one database connection', async () => {
    const { AuditService } = await import('../modules/audit/audit.service');
    let active = 0;
    let peak = 0;
    const rows: string[] = [];
    const tx = {
      $executeRaw: async () => 1,
      auditLog: {
        findFirst: async () => (rows.length ? { hash: rows[rows.length - 1] } : null),
        create: async ({ data }: { data: { hash: string } }) => {
          rows.push(data.hash);
        },
      },
    };
    const prisma = {
      $transaction: async (fn: (t: typeof tx) => Promise<void>) => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        await fn(tx);
        active--;
      },
    };
    const audit = new AuditService(prisma as never);
    await Promise.all(Array.from({ length: 20 }, (_, i) => audit.record({ action: `test.${i}` })));
    expect(peak).toBe(1);
    expect(rows).toHaveLength(20);
    expect(new Set(rows).size).toBe(20); // each entry chained onto the previous one
  });
});
