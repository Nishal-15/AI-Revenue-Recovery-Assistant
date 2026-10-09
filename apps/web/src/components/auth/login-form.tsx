'use client';

import { loginSchema } from '@aesthetiq/shared';
import { KeyRound, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/primitives';
import { api, ApiError, refreshSession } from '@/lib/api/client';
import type { LoginResult, SessionPayload } from '@/lib/api/types';
import { isDemo } from '@/lib/site-config';
import { homeFor, useAuth } from '@/stores/auth-store';

const DEMO_LOGINS = [
  ['admin@demo.aesthetiq', 'Super Admin'],
  ['ananya@demo.aesthetiq', 'Doctor'],
  ['frontdesk@demo.aesthetiq', 'Receptionist'],
  ['finance@demo.aesthetiq', 'Finance'],
  ['asha@demo.aesthetiq', 'Patient'],
] as const;

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const setSession = useAuth((s) => s.setSession);
  const [stage, setStage] = useState<'password' | 'mfa' | 'forgot' | 'forgot-sent'>('password');
  const [mfaToken, setMfaToken] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  // Already signed in (valid refresh cookie)? Skip the form and go to the right dashboard.
  useEffect(() => {
    let active = true;
    void refreshSession().then((s) => {
      if (active && s) finish(s);
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finish = (s: SessionPayload) => {
    setSession(s);
    const next = params.get('next');
    // only same-site relative redirects (prevents open-redirects)
    const safeNext = next && next.startsWith('/') && !next.startsWith('//') ? next : null;
    router.replace(s.user.mfaEnrollmentRequired ? '/admin/security' : (safeNext ?? homeFor(s.user)));
  };

  async function login(email: string, password: string) {
    setError(undefined);
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) return setError('Enter your email and password');
    setBusy(true);
    try {
      const r = await api.post<LoginResult>('/auth/login', parsed.data);
      if ('mfaRequired' in r) {
        setMfaToken(r.mfaToken);
        setStage('mfa');
      } else finish(r);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not sign in. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function verify(code: string) {
    setError(undefined);
    setBusy(true);
    try {
      finish(await api.post<SessionPayload>('/auth/mfa/verify', { mfaToken, code: code.trim() }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That code did not work');
    } finally {
      setBusy(false);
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
          <p className="eyebrow text-champagne-700">Dental OS</p>
          <h1 className="mt-3 text-5xl text-ink-900">Sign in</h1>
          <p className="mt-3 text-ink-500">Clinic staff and patients sign in here. You’ll be taken to your dashboard.</p>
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
              <Input id="password" name="password" type="password" autoComplete="current-password" required />
            </Field>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <Button type="submit" variant="ink" size="lg" className="w-full" loading={busy}>
              Sign in
            </Button>
          </form>
          <div className="mt-6 flex justify-between text-sm">
            <button type="button" onClick={() => setStage('forgot')} className="text-ink-500 hover:text-ink-900">
              Forgot password?
            </button>
            <Link href="/register" className="font-semibold text-champagne-700">
              New patient? Create account
            </Link>
          </div>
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

      {stage === 'mfa' && (
        <>
          <span className="grid size-14 place-items-center rounded-2xl bg-ink-900 text-champagne-300">
            <ShieldCheck className="size-6" />
          </span>
          <h1 className="mt-6 text-5xl text-ink-900">Two-step verification</h1>
          <p className="mt-3 text-ink-500">Enter the 6-digit code from your authenticator app, or one of your recovery codes.</p>
          <form
            className="mt-10 space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              void verify(String(new FormData(e.currentTarget).get('code')));
            }}
          >
            <Field label="Verification code" htmlFor="code">
              <Input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={10} className="text-center font-mono text-2xl tracking-[0.5em]" required />
            </Field>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <Button type="submit" variant="ink" size="lg" className="w-full" loading={busy}>
              Verify
            </Button>
          </form>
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
