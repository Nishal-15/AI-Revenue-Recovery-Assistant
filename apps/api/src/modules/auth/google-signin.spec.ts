import { randomBytes } from 'node:crypto';

process.env.DATABASE_URL = 'postgresql://test';
process.env.JWT_ACCESS_SECRET = 'a'.repeat(48);
process.env.JWT_MFA_SECRET = 'b'.repeat(48);
process.env.FIELD_ENCRYPTION_KEY = randomBytes(32).toString('base64');
process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';

import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';

type Payload = { email?: string; email_verified?: boolean; iss?: string } | undefined;

function setup(payload: Payload, user: Record<string, unknown> | null, verifyFails = false) {
  const svc = Object.create(AuthService.prototype) as AuthService & Record<string, unknown>;
  const audit = { record: jest.fn(async () => undefined) };
  const verifyIdToken = jest.fn(async () => {
    if (verifyFails) throw new Error('Wrong recipient, payload audience != requiredAudience');
    return { getPayload: () => payload };
  });
  Object.assign(svc, {
    audit,
    prisma: { user: { findUnique: jest.fn(async () => user) } },
    googleClient: { verifyIdToken },
  });
  const after = jest.spyOn(svc as unknown as { afterFirstFactor: () => Promise<unknown> }, 'afterFirstFactor').mockResolvedValue({ ok: true });
  return { svc, audit, verifyIdToken, after };
}

const google = { email: 'Front.Desk@Gmail.com', email_verified: true, iss: 'https://accounts.google.com' };
const active = { id: 'u1', role: 'RECEPTIONIST', status: 'ACTIVE', email: 'front.desk@gmail.com', firstName: 'Priya', phone: null, lockedUntil: null };
const meta = { ip: '1.2.3.4' };

describe('Sign in with Google', () => {
  it('verifies the token against our client id and continues like a password sign-in', async () => {
    const { svc, verifyIdToken, after } = setup(google, active);
    await expect(svc.loginWithGoogle('x'.repeat(200), meta)).resolves.toEqual({ ok: true });
    expect(verifyIdToken).toHaveBeenCalledWith({ idToken: 'x'.repeat(200), audience: process.env.GOOGLE_CLIENT_ID });
    expect(after).toHaveBeenCalledWith(active, meta, 'google'); // staff still get the emailed code there
  });

  it('refuses a token Google did not sign for this app', async () => {
    const { svc, after, audit } = setup(google, active, true);
    await expect(svc.loginWithGoogle('forged', meta)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(after).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'auth.login.failed', metadata: expect.objectContaining({ reason: 'invalid_google_token' }) }));
  });

  it('refuses an unverified Google email address', async () => {
    const { svc, after } = setup({ ...google, email_verified: false }, active);
    await expect(svc.loginWithGoogle('t', meta)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(after).not.toHaveBeenCalled();
  });

  it('never creates an account', async () => {
    const { svc, after } = setup(google, null);
    await expect(svc.loginWithGoogle('t', meta)).rejects.toThrow(/No account uses this Google address/);
    expect(after).not.toHaveBeenCalled();
  });

  it('respects lockouts and inactive accounts', async () => {
    const locked = setup(google, { ...active, lockedUntil: new Date(Date.now() + 600_000) });
    await expect(locked.svc.loginWithGoogle('t', meta)).rejects.toMatchObject({ status: 423 });
    const suspended = setup(google, { ...active, status: 'SUSPENDED' });
    await expect(suspended.svc.loginWithGoogle('t', meta)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('is off until GOOGLE_CLIENT_ID is set', async () => {
    const saved = process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_ID;
    let fresh!: typeof AuthService;
    jest.isolateModules(() => {
      fresh = (require('./auth.service') as typeof import('./auth.service')).AuthService;
    });
    const svc = Object.create(fresh.prototype) as AuthService;
    // (a freshly loaded module has its own HttpException class, so match on status and code)
    await expect(svc.loginWithGoogle('t', meta)).rejects.toMatchObject({ status: 503, response: { code: 'GOOGLE_NOT_CONFIGURED' } });
    process.env.GOOGLE_CLIENT_ID = saved;
  });
});

describe('Sign up with Google (patients)', () => {
  const details = { firstName: 'Asha', lastName: 'Raman', phone: '+919800000001', dateOfBirth: '1990-05-17', gender: 'FEMALE' as const, acceptPrivacyPolicy: true as const, marketingOptIn: false };

  function signupSetup(existing: { role: string } | null) {
    const { svc } = setup(google, existing ? { ...active, ...existing } : null);
    const register = jest.spyOn(svc as unknown as { registerPatient: () => Promise<unknown> }, 'registerPatient').mockResolvedValue({ created: true });
    const login = jest.spyOn(svc, 'loginWithGoogle').mockResolvedValue({ signedIn: true } as never);
    return { svc, register, login };
  }

  it('creates the patient with the email Google verified, never one from the form', async () => {
    const { svc, register } = signupSetup(null);
    await expect(svc.registerPatientWithGoogle({ ...details, credential: 'c'.repeat(150), email: 'attacker@evil.test' } as never, meta)).resolves.toEqual({ created: true });
    const input = (register.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(input.email).toBe('front.desk@gmail.com');
    expect(input.credential).toBeUndefined();
    expect(String(input.password)).toMatch(/^.{30,}Aa1$/); // unusable random password
  });

  it('simply signs in a patient who already has an account', async () => {
    const { svc, register, login } = signupSetup({ role: 'PATIENT' });
    await expect(svc.registerPatientWithGoogle({ ...details, credential: 'c'.repeat(150) }, meta)).resolves.toEqual({ signedIn: true });
    expect(login).toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it('sends staff to the staff sign-in instead of creating a patient', async () => {
    const { svc, register } = signupSetup({ role: 'DOCTOR' });
    await expect(svc.registerPatientWithGoogle({ ...details, credential: 'c'.repeat(150) }, meta)).rejects.toThrow(/staff account/);
    expect(register).not.toHaveBeenCalled();
  });
});
