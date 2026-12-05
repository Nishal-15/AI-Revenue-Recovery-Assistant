import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { bookingRequestSchema } from '@aesthetiq/shared';
import { randomBytes } from 'node:crypto';

process.env.DATABASE_URL = 'postgresql://test';
process.env.JWT_ACCESS_SECRET = 'a'.repeat(48);
process.env.JWT_MFA_SECRET = 'b'.repeat(48);
process.env.FIELD_ENCRYPTION_KEY = randomBytes(32).toString('base64');

import { AuditService } from '../modules/audit/audit.service';
import { sniffMime } from '../modules/files/malware-scanner';
import { CHANNEL_MATRIX, TEMPLATES, TEMPLATE_KEYS } from '../modules/notifications/templates';
import { ALLOW_MFA_PENDING, IS_PUBLIC, PERMISSIONS_KEY } from './decorators';
import { decryptField, encryptField } from './field-encryption';
import { JwtAuthGuard, PermissionsGuard, revokedBeforeKey, revokedSessionKey } from './guards';
import { ZodPipe } from './zod.pipe';

const jwt = new JwtService();
const sign = (claims: object) =>
  jwt.sign(claims, { secret: process.env.JWT_ACCESS_SECRET, algorithm: 'HS256', issuer: 'aesthetiq-api', audience: 'aesthetiq', expiresIn: 60 });

function ctx(headers: Record<string, string>, meta: Record<string, unknown> = {}) {
  const req: Record<string, unknown> = { get: (h: string) => headers[h.toLowerCase()] };
  const handler = () => undefined;
  Reflect.defineMetadata(IS_PUBLIC, meta[IS_PUBLIC], handler);
  Reflect.defineMetadata(ALLOW_MFA_PENDING, meta[ALLOW_MFA_PENDING], handler);
  Reflect.defineMetadata(PERMISSIONS_KEY, meta[PERMISSIONS_KEY], handler);
  const context = {
    getHandler: () => handler,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
  return { context, req };
}

describe('JwtAuthGuard', () => {
  const guard = new JwtAuthGuard(new Reflector(), jwt);

  it('rejects anonymous calls to protected routes but allows public ones', async () => {
    await expect(guard.canActivate(ctx({}).context)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(guard.canActivate(ctx({}, { [IS_PUBLIC]: true }).context)).resolves.toBe(true);
  });

  it('rejects tokens signed with another secret', async () => {
    const forged = jwt.sign({ sub: 'u1', role: 'SUPER_ADMIN', sid: 's', mfa: true }, { secret: 'x'.repeat(48), issuer: 'aesthetiq-api', audience: 'aesthetiq' });
    await expect(guard.canActivate(ctx({ authorization: `Bearer ${forged}` }).context)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('blocks an administrator without the sign-in code except on enrolment routes', async () => {
    const token = sign({ sub: 'u1', role: 'SUPER_ADMIN', sid: 's', mfa: false });
    await expect(guard.canActivate(ctx({ authorization: `Bearer ${token}` }).context)).rejects.toBeInstanceOf(ForbiddenException);
    const { context, req } = ctx({ authorization: `Bearer ${token}` }, { [ALLOW_MFA_PENDING]: true });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.user).toMatchObject({ id: 'u1', role: 'SUPER_ADMIN', mfaSatisfied: false });
  });

  it('lets receptionists and doctors in with the password alone (clinic decision: code for admins only)', async () => {
    for (const role of ['RECEPTIONIST', 'DOCTOR'] as const) {
      const token = sign({ sub: 'u2', role, sid: 's', mfa: false });
      await expect(guard.canActivate(ctx({ authorization: `Bearer ${token}` }).context)).resolves.toBe(true);
    }
  });

  it('refuses tokens issued before a role change / revocation, accepts newer ones', async () => {
    const store = new Map<string, string>();
    const redis = { get: async (k: string) => store.get(k) ?? null, exists: async (k: string) => (store.has(k) ? 1 : 0) } as never;
    const g = new JwtAuthGuard(new Reflector(), jwt, redis);
    const old = sign({ sub: 'u9', role: 'SUPER_ADMIN', sid: 's', mfa: true, iat: Math.floor(Date.now() / 1000) - 120 });
    store.set(revokedBeforeKey('u9'), String(Date.now() - 60_000));
    await expect(g.canActivate(ctx({ authorization: `Bearer ${old}` }).context)).rejects.toBeInstanceOf(UnauthorizedException);
    const fresh = sign({ sub: 'u9', role: 'DOCTOR', sid: 's2', mfa: true });
    await expect(g.canActivate(ctx({ authorization: `Bearer ${fresh}` }).context)).resolves.toBe(true);
  });

  it('refuses the access token of a signed-out session straight away', async () => {
    const store = new Map<string, string>();
    const redis = { get: async (k: string) => store.get(k) ?? null, exists: async (k: string) => (store.has(k) ? 1 : 0) } as never;
    const g = new JwtAuthGuard(new Reflector(), jwt, redis);
    const token = sign({ sub: 'u7', role: 'RECEPTIONIST', sid: 'family-1', mfa: true });
    await expect(g.canActivate(ctx({ authorization: `Bearer ${token}` }).context)).resolves.toBe(true);
    store.set(revokedSessionKey('family-1'), '1');
    await expect(g.canActivate(ctx({ authorization: `Bearer ${token}` }).context)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('lets patients through without MFA', async () => {
    const token = sign({ sub: 'p1', role: 'PATIENT', pid: 'pat1', sid: 's', mfa: true });
    const { context, req } = ctx({ authorization: `Bearer ${token}` });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.user).toMatchObject({ patientId: 'pat1' });
  });
});

describe('PermissionsGuard', () => {
  const guard = new PermissionsGuard(new Reflector());
  const withUser = (role: string, perms: string[]) => {
    const { context, req } = ctx({}, { [PERMISSIONS_KEY]: perms });
    req.user = { id: 'u', role };
    return context;
  };

  it('enforces the role → permission map', () => {
    expect(guard.canActivate(withUser('RECEPTIONIST', ['appointment:approve']))).toBe(true);
    expect(() => guard.canActivate(withUser('RECEPTIONIST', ['prescription:write']))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(withUser('PATIENT', ['patient:read']))).toThrow(ForbiddenException);
    expect(guard.canActivate(withUser('FINANCE', ['refund:issue', 'finance:report']))).toBe(true);
  });
});

describe('field encryption', () => {
  it('round-trips and is non-deterministic', () => {
    const a = encryptField('JBSWY3DPEHPK3PXP');
    const b = encryptField('JBSWY3DPEHPK3PXP');
    expect(a).not.toEqual(b);
    expect(decryptField(a)).toBe('JBSWY3DPEHPK3PXP');
  });

  it('detects tampering via the GCM tag', () => {
    const [v, iv, tag, ct] = encryptField('secret').split('.');
    const flipped = Buffer.from(ct, 'base64');
    flipped[0] ^= 1;
    expect(() => decryptField([v, iv, tag, flipped.toString('base64')].join('.'))).toThrow();
  });
});

describe('AuditService hash chain', () => {
  type Row = Record<string, unknown> & { id: bigint; hash: string; prevHash: string; createdAt: Date };
  const rows: Row[] = [];
  const tx = {
    $executeRaw: async () => 0,
    auditLog: {
      findFirst: async () => rows[rows.length - 1] ?? null,
      create: async ({ data }: { data: Omit<Row, 'id'> }) => rows.push({ ...data, id: BigInt(rows.length + 1) } as Row),
    },
  };
  const prisma = {
    $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    auditLog: {
      findMany: async ({ cursor }: { cursor?: { id: bigint } }) => (cursor ? [] : rows),
    },
  };
  const audit = new AuditService(prisma as never);

  it('verifies an intact chain and detects an edited row', async () => {
    await audit.record({ actorId: 'u1', actorRole: 'DOCTOR', action: 'patient.read', patientId: 'p1' });
    await audit.record({ actorId: 'u2', actorRole: 'RECEPTIONIST', action: 'appointment.approve', entityId: 'a1' });
    await audit.record({ action: 'auth.login.failed', metadata: { reason: 'unknown_email' } });
    expect(rows[1].prevHash).toBe(rows[0].hash);
    await expect(audit.verify()).resolves.toEqual({ ok: true, checked: 3 });

    rows[1].action = 'patient.read'; // simulate a superuser rewriting history
    const result = await audit.verify();
    expect(result.ok).toBe(false);
    expect(result.brokenAtId).toBe('2');
  });
});

describe('upload signature sniffing', () => {
  it('recognises real file types and rejects disguised executables', () => {
    expect(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffMime(Buffer.from('%PDF-1.7\n'))).toBe('application/pdf');
    expect(sniffMime(Buffer.concat([Buffer.alloc(128), Buffer.from('DICM')]))).toBe('application/dicom');
    expect(sniffMime(Buffer.from('MZ\x90\x00'))).toBeNull(); // Windows PE
  });
});

describe('ZodPipe', () => {
  it('strips unknown keys and reports field errors', () => {
    const pipe = new ZodPipe(bookingRequestSchema);
    expect(() => pipe.transform({ serviceId: 'x' })).toThrow();
    const ok = pipe.transform({
      serviceId: 'svc_12345678',
      doctorId: 'doc_12345678',
      start: '2026-10-12T04:30:00.000Z',
      consentToContact: true,
      isAdmin: true,
    }) as Record<string, unknown>;
    expect(ok.isAdmin).toBeUndefined();
    expect(ok.source).toBe('WEBSITE');
  });
});

describe('notification templates', () => {
  it('defines every channel a template is routed to', () => {
    for (const key of TEMPLATE_KEYS) {
      for (const ch of CHANNEL_MATRIX[key]) {
        if (ch === 'IN_APP') continue;
        const t = TEMPLATES[key];
        const has = ch === 'EMAIL' ? !!t.email : ch === 'SMS' ? !!t.sms : !!t.whatsapp;
        expect({ key, ch, has }).toEqual({ key, ch, has: true });
      }
    }
  });

  it('keeps clinical detail out of prescription emails', () => {
    const text = TEMPLATES.prescription_issued.email!.text({ firstName: 'Asha', doctor: 'Dr. Iyer', link: 'https://x/portal' });
    expect(text).toMatch(/isn't sent by email/);
    expect(text).not.toMatch(/mg|tablet|dose/i);
  });
});
