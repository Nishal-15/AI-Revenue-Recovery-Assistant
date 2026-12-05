'use client';

import { loginSchema, portalFor, ROLE_LABELS, type Portal, type Role } from '@aesthetiq/shared';
import { KeyRound, MailCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { GoogleSignIn } from '@/components/auth/google-sign-in';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/primitives';
import { PasswordInput } from '@/components/ui/password-input';
import { api, ApiError, refreshSession } from '@/lib/api/client';
import type { LoginResult, OtpChallenge, SessionPayload } from '@/lib/api/types';
import { isDemo } from '@/lib/site-config';
import { homeFor, loginPathFor, useAuth } from '@/stores/auth-store';

const DEMO_LOGINS = [
  ['admin@demo.aesthetiq', 'Super Admin'],
  ['ananya@demo.aesthetiq', 'Doctor'],
  ['frontdesk@demo.aesthetiq', 'Receptionist'],
  ['asha@demo.aesthetiq', 'Patient'],
] as const;

const PAGE_NAME: Record<Portal, string> = { admin: 'Admin', reception: 'Reception', doctor: 'Doctor', nurse: 'Nurse', patient: 'Patient' };

/** Which accounts a sign-in page accepts: its own portal's roles only ('any' = the general page, every role). */
const fitsPage = (page: keyof typeof PORTAL_COPY, role: Role) => page === 'any' || portalFor(role) === page;

/** Shown when an account is used on another portal's sign-in page; nothing is opened. */
function wrongPageMessage(role: Role) {
  const own = portalFor(role);
  return role === 'PATIENT'
    ? 'This is a patient account. Patients sign in on the patient sign-in page.'
    : `This is a ${ROLE_LABELS[role]} account, so it can’t be used here. Use the ${PAGE_NAME[own]} sign-in page.`;
}

const PORTAL_COPY = {
  admin: { eyebrow: 'Dental OS · Administration', title: 'Admin sign in', sub: 'For the Super Admin. A sign-in code is emailed after your password.' },
  reception: { eyebrow: 'Dental OS · Reception', title: 'Reception sign in', sub: 'Appointments, visit requests, patients, billing and the waiting room.' },
  doctor: { eyebrow: 'Dental OS · Doctors', title: 'Doctor sign in', sub: 'Your schedule, requests, reviews and patient records.' },
  nurse: { eyebrow: 'Dental OS · Nursing', title: 'Nurse sign in', sub: 'Upload X-rays, lab reports and case sheets, and schedule patient reviews.' },
  patient: { eyebrow: 'Patient portal', title: 'Patient sign in', sub: 'Request a visit, see your confirmed appointments, follow your reviews and set reminders.' },
  any: { eyebrow: 'Dental OS', title: 'Sign in', sub: 'Clinic staff and patients sign in here. You’ll be taken to your dashboard.' },
} as const;

/**
 * One sign-in form for every portal (one authentication system). After sign-in the user
 * is always sent to the dashboard of their ACTUAL role — the portal they started from is
 * only a starting point and grants nothing.
 */
export function LoginForm({ portal = 'any' }: { portal?: keyof typeof PORTAL_COPY }) {
  const copy = PORTAL_COPY[portal];
  const router = useRouter();
  const params = useSearchParams();
  const setSession = useAuth((s) => s.setSession);
  const [stage, setStage] = useState<'password' | 'mfa' | 'forgot' | 'forgot-sent'>('password');
  const [challenge, setChallenge] = useState<OtpChallenge>();
  const [resendIn, setResendIn] = useState(0);
  const [notice, setNotice] = useState<string>();
  const devConsole = !!challenge?.sentTo.some((t) => t.includes('API console'));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** Where a wrong-page account should sign in instead. */
  const [ownPage, setOwnPage] = useState<string>();

  // Already signed in (valid refresh cookie)? If that account belongs on this page, go straight to its
  // dashboard. If it belongs elsewhere (e.g. the Super Admin on the Reception page), just show the form:
  // signing in here replaces that session, and other tabs reload into the new account.
  useEffect(() => {
    let active = true;
    void refreshSession().then((s) => {
      if (!active || !s) return;
      if (fitsPage(portal, s.user.role)) finish(s);
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finish = (s: SessionPayload) => {
    // Each sign-in page opens only its own kind of account (Admin: office staff, Doctor, Patient).
    if (!fitsPage(portal, s.user.role)) {
      useAuth.getState().setSession(s);
      void api.post('/auth/logout').catch(() => undefined).finally(() => useAuth.getState().clear());
      setStage('password');
      setChallenge(undefined);
      setOwnPage(loginPathFor(portalFor(s.user.role)));
      setError(wrongPageMessage(s.user.role));
      return;
    }
    setSession(s);
    const next = params.get('next');
    // only same-site relative redirects (prevents open-redirects)
    const home = homeFor(s.user);
    // Only follow ?next= inside the user's own portal; never into another role's interface.
    const safeNext = next && next.startsWith('/') && !next.startsWith('//') && (next === home || next.startsWith(`${home}/`)) ? next : null;
    router.replace(safeNext ?? home);
  };

  /**
   * Patient page: a staff password result (a code challenge) is refused before any code is sent
   * further; only patients sign in without a code. Other pages check the role in finish().
   */
  function refuseStaffOnPatientPage(r: LoginResult): boolean {
    if (portal !== 'patient' || !('mfaRequired' in r)) return false;
    setOwnPage('/login');
    setError('This is a staff account, so it can’t be used in the patient portal. Staff sign in on the staff sign-in page.');
    return true;
  }


  async function login(email: string, password: string) {
    setError(undefined);
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) return setError('Enter your email and password');
    setBusy(true);
    try {
      setOwnPage(undefined);
      const r = await api.post<LoginResult>('/auth/login', parsed.data);
      if (refuseStaffOnPatientPage(r)) return;
      if ('mfaRequired' in r) {
        setChallenge(r);
        setResendIn(30);
        setStage('mfa');
      } else finish(r);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not sign in. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  /** Google is the first factor instead of the password; staff then get the emailed code as usual. */
  async function loginWithGoogle(credential: string) {
    setError(undefined);
    setBusy(true);
    try {
      setOwnPage(undefined);
      const r = await api.post<LoginResult>('/auth/google', { credential });
      if (refuseStaffOnPatientPage(r)) return;
      if ('mfaRequired' in r) {
        setChallenge(r);
        setResendIn(30);
        setStage('mfa');
      } else finish(r);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Google sign-in didn’t work. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function verify(code: string) {
    setError(undefined);
    setBusy(true);
    try {
      finish(await api.post<SessionPayload>('/auth/mfa/verify', { mfaToken: challenge?.mfaToken, code: code.replace(/\s/g, '') }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That code did not work');
    } finally {
      setBusy(false);
    }
  }

  // Countdown before a new code can be requested.
  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  async function resend() {
    if (!challenge || resendIn > 0) return;
    setError(undefined);
    setNotice(undefined);
    try {
      const r = await api.post<{ sentTo: string[] }>('/auth/otp/resend', { mfaToken: challenge.mfaToken });
      setChallenge({ ...challenge, sentTo: r.sentTo });
      setNotice('A new code is on its way.');
      setResendIn(30);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send a new code');
    }
  }

  async function forgot(email: string) {
    setBusy(true);
    try {
      await api.post('/auth/password/forgot', { email });
    } finally {
      setBusy(false);
      setStage('forgot-sent');
    }
  }

  return (
    <div>
      {stage === 'password' && (
        <>
          <p className="eyebrow text-champagne-700">{copy.eyebrow}</p>
          <h1 className="mt-3 text-5xl text-ink-900">{copy.title}</h1>
          <p className="mt-3 text-ink-500">{copy.sub}</p>
          <form
            className="mt-10 space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              void login(String(fd.get('email')), String(fd.get('password')));
            }}
          >
            <Field label="Email" htmlFor="email">
              <Input id="email" name="email" type="email" autoComplete="username" required />
            </Field>
            <Field label="Password" htmlFor="password">
              <PasswordInput id="password" name="password" autoComplete="current-password" required />
            </Field>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
                {ownPage && (
                  <>
                    {' '}
                    <Link href={ownPage} className="font-semibold underline underline-offset-2">
                      Go to that sign-in page
                    </Link>
                  </>
                )}
              </p>
            )}
            <Button type="submit" variant="ink" size="lg" className="w-full" loading={busy}>
              Sign in
            </Button>
          </form>
          {!isDemo && <GoogleSignIn onCredential={(c) => void loginWithGoogle(c)} disabled={busy} />}
          <div className="mt-6 flex justify-between text-sm">
            <button type="button" onClick={() => setStage('forgot')} className="text-ink-500 hover:text-ink-900">
              Forgot password?
            </button>
            {(portal === 'patient' || portal === 'any') && (
              <Link href="/register" className="font-semibold text-champagne-700">
                New patient? Create account
              </Link>
            )}
          </div>
          {portal === 'any' && (
            <p className="mt-6 border-t border-ink-900/8 pt-5 text-sm text-ink-500">
              Clinic staff:{' '}
              <Link href="/admin/login" className="font-medium text-ink-800 hover:underline">
                Admin
              </Link>
              {' · '}
              <Link href="/reception/login" className="font-medium text-ink-800 hover:underline">
                Reception
              </Link>
              {' · '}
              <Link href="/doctor/login" className="font-medium text-ink-800 hover:underline">
                Doctor
              </Link>{' '}
              sign-in
            </p>
          )}
          {isDemo && (
            <div className="mt-10 rounded-2xl border border-dashed border-champagne-500/50 bg-champagne-200/20 p-5">
              <p className="text-xs font-semibold tracking-wider text-champagne-700 uppercase">Demo mode · one-click sign-in</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {DEMO_LOGINS.map(([email, label]) => (
                  <Button key={email} type="button" size="sm" variant="outline" onClick={() => login(email, 'demo')}>
                    {label}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {stage === 'mfa' && challenge && (
        <>
          <span className="grid size-14 place-items-center rounded-2xl bg-ink-900 text-champagne-300">
            <MailCheck className="size-6" />
          </span>
          <h1 className="mt-6 text-5xl text-ink-900">{devConsole ? 'Enter your code' : 'Check your email'}</h1>
          {devConsole ? (
            <p className="mt-3 text-ink-500">
              <span className="font-medium text-ink-800">Development mode:</span> no email provider is set up yet, so the 6-digit code is printed in the terminal running <code className="rounded bg-porcelain-200 px-1">npm run dev:api</code>, on a line starting “Sign-in code for…”. It expires in {Math.round(challenge.expiresInSeconds / 60)} minutes.
            </p>
          ) : (
            <p className="mt-3 text-ink-500">
              We’ve sent a 6-digit sign-in code to <span className="font-medium text-ink-800">{challenge.sentTo.join(' and ')}</span>. It expires in {Math.round(challenge.expiresInSeconds / 60)} minutes.
            </p>
          )}
          <form
            className="mt-10 space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              void verify(String(new FormData(e.currentTarget).get('code')));
            }}
          >
            <Field label="Sign-in code" htmlFor="code">
              <Input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" autoFocus maxLength={6} onChange={(e) => (e.currentTarget.value = e.currentTarget.value.replace(/\D/g, '').slice(0, 6))} className="text-center font-mono text-2xl tracking-[0.5em]" required />
            </Field>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            {notice && !error && (
              <p role="status" className="text-sm text-[#006300]">
                {notice}
              </p>
            )}
            <Button type="submit" variant="ink" size="lg" className="w-full" loading={busy}>
              Verify and sign in
            </Button>
          </form>
          <div className="mt-6 flex justify-between text-sm">
            <button
              type="button"
              onClick={() => {
                setStage('password');
                setChallenge(undefined);
                setError(undefined);
                setNotice(undefined);
              }}
              className="text-ink-500 hover:text-ink-900"
            >
              ← Use a different account
            </button>
            <button type="button" onClick={() => void resend()} disabled={resendIn > 0} className="font-semibold text-champagne-700 disabled:font-normal disabled:text-ink-400">
              {resendIn > 0 ? `Resend code in ${resendIn}s` : 'Resend code'}
            </button>
          </div>
          <p className="mt-6 text-xs text-ink-400">Didn’t get it? Check your spam folder. Never share this code — the clinic will never ask for it.</p>
        </>
      )}

      {stage === 'forgot' && (
        <>
          <span className="grid size-14 place-items-center rounded-2xl bg-porcelain-200 text-champagne-700">
            <KeyRound className="size-6" />
          </span>
          <h1 className="mt-6 text-5xl text-ink-900">Reset your password</h1>
          <p className="mt-3 text-ink-500">We’ll email you a secure link valid for 30 minutes.</p>
          <form
            className="mt-10 space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              void forgot(String(new FormData(e.currentTarget).get('email')));
            }}
          >
            <Field label="Email" htmlFor="forgot-email">
              <Input id="forgot-email" name="email" type="email" autoComplete="email" required />
            </Field>
            <Button type="submit" variant="ink" size="lg" className="w-full" loading={busy}>
              Send reset link
            </Button>
            <button type="button" onClick={() => setStage('password')} className="w-full text-sm text-ink-500">
              Back to sign in
            </button>
          </form>
        </>
      )}

      {stage === 'forgot-sent' && (
        <div role="status">
          <h1 className="text-5xl text-ink-900">Check your inbox</h1>
          <p className="mt-3 text-ink-500">If that email is registered, a reset link is on its way.</p>
          <Button className="mt-8" variant="outline" onClick={() => setStage('password')}>
            Back to sign in
          </Button>
        </div>
      )}
    </div>
  );
}
